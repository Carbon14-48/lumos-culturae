import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import '@fontsource/cormorant-garamond/600.css';
import '@fontsource/cormorant-garamond/700.css';
import '@fontsource/cormorant-garamond/600-italic.css';
import '@fontsource/source-sans-3/400.css';
import '@fontsource/source-sans-3/600.css';
import './style.css';

import {
  EPOCHS, ATTRIBUTION, TERRAIN_SOURCE, TERRAIN_EXAGGERATION, BUILDINGS_SOURCE,
  YEAR_MIN, YEAR_MAX, yearToT, CAMERA_BOUNDS,
} from './epochs.js';
import { state, set, subscribe } from './state.js';
import { connectTracker } from './tracker.js';
import { openViewer, closeViewer, handleViewerKey, isOpen, speak, stopSpeaking, setCardHook } from './viewer.js';
import { initCards, openCard, cardFor, cardById, handleCardsKey, ready as cardsReady } from './cards.js';
import { ERAS, eraAt } from './eras.js';
import { icon, decorate } from './icons.js';
import { loadContent as loadCatalog } from './content.js';
import { keepTabIn } from './keyboard.js';
import { mediaLayout } from './media-layout.js';
import { markerOpacity } from './map-visibility.js';

decorate();

const $ = (id) => document.getElementById(id);
const LAST = EPOCHS.length - 1;
const LENS_RADIUS = 140;     // px
const TOKEN_SNAP = 60;       // px: how close the token must be to a pin
const EVENT_NEAR = 3;        // years: "nearby event" chip in the timebar
const clamp01 = (v) => Math.min(1, Math.max(0, v));
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
// Skip the opening screen for demo/test links (?event=…, ?y=…) and on the table.
const showIntro = location.search.length <= 1;
if (showIntro) state.year = YEAR_MIN;

// ---------------------------------------------------------------- styles
// Main map: every epoch stacked, oldest on top, so fading an old map out
// reveals the next one underneath. Today is the bottom layer, always opaque.
const epochLayer = (i) => ({
  id: `epoch-${i}`,
  type: 'raster',
  source: `epoch-${i}`,
  paint: { 'raster-fade-duration': 0, 'raster-opacity': 1 },
});

const mainStyle = {
  version: 8,
  sources: {
    ...Object.fromEntries(EPOCHS.map((e, i) => [`epoch-${i}`, e.source])),
    dem: TERRAIN_SOURCE,
    buildings: BUILDINGS_SOURCE,
  },
  layers: [
    { id: 'bg', type: 'background', paint: { 'background-color': '#ece2cf' } },
    // Start on "today": old epochs hidden until the state says otherwise.
    ...EPOCHS.map((_, i) => (i === LAST ? epochLayer(i)
      : { ...epochLayer(i), layout: { visibility: 'none' } })).reverse(),
    {
      id: 'buildings',
      type: 'fill-extrusion',
      source: 'buildings',
      'source-layer': 'building',
      minzoom: 14,
      paint: {
        'fill-extrusion-color': '#e9dfcc',
        'fill-extrusion-height': ['coalesce', ['get', 'render_height'], 8],
        'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0],
        'fill-extrusion-opacity': 0.85,
        'fill-extrusion-vertical-gradient': true,
      },
    },
  ],
};

// Lens map: only the old epochs (one visible at a time) on the same terrain,
// so it lines up pixel for pixel with the main map underneath.
const lensStyle = {
  version: 8,
  sources: {
    ...Object.fromEntries(EPOCHS.slice(0, LAST).map((e, i) => [`epoch-${i}`, e.source])),
    dem: TERRAIN_SOURCE,
  },
  layers: [
    { id: 'bg', type: 'background', paint: { 'background-color': '#ece2cf' } },
    ...EPOCHS.slice(0, LAST).map((_, i) => ({ ...epochLayer(i), layout: { visibility: 'none' } })),
  ],
};

// ---------------------------------------------------------------- maps
const start = showIntro
  ? { ...EPOCHS[0].view, zoom: 13.8, pitch: 45 }
  : EPOCHS[LAST].view;
const map = new maplibregl.Map({
  container: 'map',
  style: mainStyle,
  ...start,
  minZoom: 12.5,
  maxZoom: 19,
  maxPitch: 70,
  maxBounds: CAMERA_BOUNDS,
  attributionControl: false,
  // Performance: rendering a 3D map at full Retina/4K resolution with MSAA
  // is very heavy; 1.5× still looks sharp.
  pixelRatio: Math.min(devicePixelRatio, 1.5),
  canvasContextAttributes: { antialias: false },
});
map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'top-right');

// The magnifier is a second map. It's only created the first time the lens is
// used, and only follows the main map while the lens is visible: a hidden
// second 3D map would otherwise double the work on every frame.
let lensMap = null;
let lensReady = false;
const lensQueue = [];
function ensureLensMap() {
  if (lensMap) return;
  lensMap = new maplibregl.Map({
    container: 'lens-map',
    style: lensStyle,
    center: map.getCenter(), zoom: map.getZoom(), pitch: map.getPitch(), bearing: map.getBearing(),
    maxPitch: 75,
    interactive: false,
    attributionControl: false,
    pixelRatio: Math.min(devicePixelRatio, 1.5),
  });
  lensMap.on('load', () => {
    lensReady = true;
    lensMap.setTerrain(is3D ? { source: 'dem', exaggeration: TERRAIN_EXAGGERATION } : null);
    lensQueue.splice(0).forEach((fn) => fn());
  });
  applyLensEpoch();
}

// MapLibre's isStyleLoaded() is false while any tile is loading, so track readiness ourselves.
let mapReady = false;

const syncLens = () => {
  if (!lensMap || !state.lens) return;
  lensMap.jumpTo({
    center: map.getCenter(), zoom: map.getZoom(), pitch: map.getPitch(), bearing: map.getBearing(),
  });
};
map.on('move', syncLens);

// ---------------------------------------------------------------- 3D on/off
let is3D = true;
function apply3D() {
  const terrain = is3D ? { source: 'dem', exaggeration: TERRAIN_EXAGGERATION } : null;
  map.setTerrain(terrain);
  if (lensReady) lensMap.setTerrain(terrain);
  if (!is3D) map.easeTo({ pitch: 0, bearing: 0, duration: 800 });
  applyYear(state.year);
  $('btn-3d').classList.toggle('on', is3D);
}
$('btn-3d').addEventListener('click', () => { is3D = !is3D; apply3D(); });

$('credits').innerHTML = ATTRIBUTION;

// ---------------------------------------------------------------- content
let events = [];   // { kind, id, year, date, title, place, images, ..., el, marker }
let places = [];
const markers = [];

const pct = (y) => ((y - YEAR_MIN) / (YEAR_MAX - YEAR_MIN)) * 100;
// Keep tick positions in line with the range thumb (16px wide).
const trackPos = (y) => `calc(${pct(y)}% + ${8 - (pct(y) * 16) / 100}px)`;

// Small square thumbnails (public/thumbs, 160 px) for the round photo pins.
const thumbOf = (src) => src.replace(/^\/(archives|photos)\//, '/thumbs/');
// The generic video label also covers clips added by the team.
const videoKind = (item) => (!item.images?.some((i) => i.video) ? null
  : item.images.some((i) => i.video && !i.ai) ? 'Vidéo' : 'Photo animée');

// MapLibre sets the marker element's own opacity (terrain occlusion), so the
// year fade goes on an inner button instead.
// Items with photos become round "story" bubbles showing the photo itself.
function makeMarker(item, className, label) {
  const wrap = document.createElement('div');
  const el = document.createElement('button');
  const photo = item.kind === 'card' ? item.media : mediaLayout(item).main;
  el.className = (photo ? `bubble ${item.kind}` : className)
    + (item.placeVerified === false ? ' unverified' : '')
    + (item.highlight ? ' hl' : '');
  el.style.setProperty('--c', item.kind === 'event' ? eraAt(item.year).color : 'var(--era)');
  el.title = item.title;
  if (photo) {
    const img = document.createElement('img');
    img.alt = '';
    img.loading = 'lazy';
    const src = photo.src && thumbOf(photo.src);
    img.hidden = !src;
    el.classList.toggle('no-poster', img.hidden);
    if (src) img.src = src;
    el.append(img);
    if (item.kind === 'place') el.dataset.year = photo.year == null ? '' : photo.year >= YEAR_MAX ? 'Auj.' : photo.year;
    // Items with a film or an animated photo: gold play badge + pulsing halo.
    const vk = videoKind(item);
    if (vk) {
      el.classList.add('has-video');
      el.title = `${item.title} — ${vk}`;
      const badge = document.createElement('i');
      badge.innerHTML = icon('play-button');
      el.append(badge);
    }
    if (item.kind === 'card') {
      const badge = document.createElement('i');
      badge.innerHTML = icon('post-stamp');
      el.append(badge);
    }
    if (label) {
      const tag = document.createElement('span');
      tag.textContent = label;
      el.append(tag);
    }
  } else if (label) el.textContent = label;
  el.addEventListener('click', (ev) => { ev.stopPropagation(); showItem(item); });
  wrap.appendChild(el);
  item.el = el;
  item.marker = new maplibregl.Marker({ element: wrap }).setLngLat(item.place).addTo(map);
  markers.push(item);
}

async function loadContent() {
  const content = await loadCatalog();
  events = content.events.map((e) => ({ ...e, kind: 'event' })).sort((a, b) => a.year - b.year);
  places = content.places.map((p) => ({ ...p, kind: 'place' }));

  events.filter((e) => e.place).forEach((e) => makeMarker(e, 'ev-marker', String(Math.floor(e.year))));
  places.forEach((p) => makeMarker(p, 'pc-marker'));
  content.cards.filter((card) => card.place).forEach((card) => makeMarker({ ...card, kind: 'card' }, 'pc-marker'));

  $('event-ticks').replaceChildren(...events.map((e) => {
    const button = document.createElement('button');
    button.dataset.id = e.id;
    button.classList.toggle('hl', !!e.highlight);
    button.classList.toggle('has-video', !!videoKind(e));
    button.setAttribute('aria-label', `${e.date ?? Math.floor(e.year)} — ${e.title}`);
    button.style.left = trackPos(e.year);
    button.style.setProperty('--c', eraAt(e.year).color);
    e.tick = button;
    return button;
  }));
  applyEvents(state.year);
  applyMarkerVisibility(state.year);
}

const eventById = (id) => events.find((x) => x.id === id);
$('event-ticks').addEventListener('click', (ev) => {
  const e = eventById(ev.target.dataset.id);
  if (e) { tourPause(); goToEvent(e); }
});

// Hovering a dot previews the event (thumbnail, date, title).
const preview = $('ev-preview');
$('event-ticks').addEventListener('mouseover', (ev) => {
  const e = eventById(ev.target.dataset.id);
  if (!e) return;
  preview.replaceChildren();
  const photo = mediaLayout(e).main;
  if (photo?.src) {
    const img = document.createElement('img');
    img.src = thumbOf(photo.src);
    img.alt = '';
    preview.append(img);
  }
  const txt = document.createElement('div');
  const b = document.createElement('b');
  const t = document.createElement('span');
  b.textContent = e.date;
  t.textContent = e.title;
  txt.append(b, t);
  const vk = videoKind(e);
  if (vk) {
    const v = document.createElement('em');
    v.innerHTML = `${icon('play-button')} ${vk}`;
    txt.append(v);
  }
  preview.append(txt);
  preview.style.left = ev.target.style.left;
  preview.hidden = false;
});
$('event-ticks').addEventListener('mouseout', () => { preview.hidden = true; });

function showItem(item) {
  if (item.kind === 'card') {
    tourPause();
    closeViewer();
    openCard(item.id);
    return;
  }
  openViewer(item);
  if (item.kind === 'event' && Math.abs(state.year - item.year) > 1) animateYearTo(item.year);
}

function applyMarkerVisibility(year) {
  for (const item of markers) {
    const opacity = markerOpacity(item, year);
    item.el.style.opacity = opacity;
    item.el.style.visibility = opacity ? 'visible' : 'hidden';
    item.marker.getElement().style.pointerEvents = opacity ? 'auto' : 'none';
    item.el.tabIndex = opacity ? 0 : -1;
  }
}

// The timeline chip offers the nearest event, regardless of its marker setting.
function applyEvents(year) {
  let near = null;
  for (const e of events) {
    const d = Math.abs(year - e.year);
    e.tick?.classList.toggle('near', d <= 1);
    if (d <= EVENT_NEAR && (!near || d < Math.abs(year - near.year))) near = e;
  }
  const chip = $('event-chip');
  chip.hidden = !near;
  if (near) {
    chip.innerHTML = icon('open-book');
    chip.append(`${near.title} · ${near.date}`);
    chip.onclick = () => { tourPause(); goToEvent(near); };
  }
}

// ---------------------------------------------------------------- time
function applyYear(year) {
  const t = yearToT(year);
  const dominant = EPOCHS[Math.round(t)];
  // Floor, not round: an event on 17 Nov 1944 (1944.88) is still in 1944.
  const y = Math.floor(year + 1e-6);
  $('year').textContent = y >= YEAR_MAX ? "Aujourd'hui" : y;
  $('map-name').textContent = dominant.name.includes(dominant.year) || y >= YEAR_MAX
    ? dominant.name : `${dominant.name} (${dominant.year})`;
  $('epoch-label').title = dominant.placeholder ?? '';
  $('epoch-label').classList.toggle('placeholder', !!dominant.placeholder);
  $('time').value = year;
  $('time').style.setProperty('--p', `${pct(year)}%`);
  if (events.length) applyEvents(year);
  applyMarkerVisibility(year);
  applyEra(y);
  // Older years look like older paper.
  $('paper').style.setProperty('--age', (clamp01((YEAR_MAX - year) / 310) ** 0.7).toFixed(3));

  if (!mapReady) return;
  // Layers are stacked oldest on top. At t = f + k, layer f fades out over
  // layer f+1; every other layer is invisible (faded out, or hidden under an
  // opaque one) and must NOT be drawn or downloaded. Fades are gradual, so
  // the next layer has time to load while the current one fades.
  // The next map stays loaded under the current one, so it's ready the moment
  // the fade starts.
  const f = Math.floor(t);
  for (let i = 0; i <= LAST; i++) {
    setLayer(`epoch-${i}`, i === f || i === f + 1, i === LAST ? 1 : clamp01(i + 1 - t));
  }
  // Modern buildings rise only as we reach today.
  const b = is3D ? clamp01(t - (LAST - 1)) : 0;
  map.setPaintProperty('buildings', 'fill-extrusion-opacity', 0.85 * b);
  map.setLayoutProperty('buildings', 'visibility', b === 0 ? 'none' : 'visible');
}

// Only touch the style when something changed: every set* call makes
// MapLibre re-evaluate the style.
const layerCache = {};
function setLayer(id, visible, opacity) {
  const c = layerCache[id] ?? (layerCache[id] = {});
  const vis = visible ? 'visible' : 'none';
  if (c.vis !== vis) { map.setLayoutProperty(id, 'visibility', vis); c.vis = vis; }
  const o = Math.round(opacity * 1000) / 1000;
  if (visible && c.o !== o) { map.setPaintProperty(id, 'raster-opacity', o); c.o = o; }
}

// ---------------------------------------------------------------- eras
const span = (a, b) => {
  const w = pct(b) - pct(a);
  return `left:${trackPos(a)};width:calc(${w}% - ${(w * 16) / 100}px)`;
};
$('era-band').innerHTML = ERAS.map((e, i) =>
  `<button data-i="${i}" style="${span(e.from, e.to)};--c:${e.color}" title="${e.name} (${e.from}–${e.to})"></button>`).join('');
$('era-band').addEventListener('click', (ev) => {
  const e = ERAS[ev.target.dataset.i];
  if (!e) return;
  tourPause();
  closeViewer();
  animateYearTo(e.from);
});

let currentEra = null;
let introDone = !showIntro;
let firstCard = true;
let cardTimer = null;
function applyEra(y) {
  const era = eraAt(y);
  if (era === currentEra) return;
  currentEra = era;
  document.documentElement.style.setProperty('--era', era.color);
  $('era-name').textContent = era.name;
  [...$('era-band').children].forEach((b, i) => b.classList.toggle('cur', ERAS[i] === era));
  if (introDone) showEraCard(era);
}

// A title card when the visitor crosses into a new period.
function showEraCard(era) {
  const card = $('era-card');
  card.querySelector('.dates').textContent = `${era.from} — ${era.to === YEAR_MAX ? "aujourd'hui" : era.to}`;
  card.querySelector('h3').textContent = era.name;
  const blurb = card.querySelector('.blurb');
  blurb.textContent = era.blurb;
  if (firstCard) {
    const hint = document.createElement('small');
    hint.textContent = 'Faites glisser la frise, ou la molette dessus : une année à la fois.';
    blurb.append(hint);
    firstCard = false;
  }
  card.classList.add('show');
  clearTimeout(cardTimer);
  cardTimer = setTimeout(() => card.classList.remove('show'), 4200);
}

$('time').min = YEAR_MIN;
$('time').max = YEAR_MAX;
// Main maps get a label; the others a small mark (all clickable).
$('ticks').innerHTML = EPOCHS.map((e, i) => (e.tick
  ? `<button data-i="${i}" style="left:${trackPos(e.from)}">${e.year}</button>`
  : `<button data-i="${i}" class="mark" style="left:${trackPos(e.from)}" title="${e.year} — ${e.name}"></button>`)).join('');
$('ticks').addEventListener('click', (ev) => {
  const i = ev.target.dataset.i;
  if (i !== undefined) goToEpoch(Number(i));
});
$('time').addEventListener('input', (ev) => {
  tourPause();
  cancelAnimationFrame(anim);
  set({ year: Number(ev.target.value) });
});

// Mouse wheel over the timeline: one year per notch.
$('timebar').addEventListener('wheel', (ev) => {
  ev.preventDefault();
  const d = Math.sign(ev.deltaY || ev.deltaX);
  if (!d) return;
  tourPause();
  cancelAnimationFrame(anim);
  set({ year: Math.min(YEAR_MAX, Math.max(YEAR_MIN, Math.round(state.year) + d)) });
}, { passive: false });

let anim = null;
function animateYearTo(target) {
  cancelAnimationFrame(anim);
  const from = state.year, t0 = performance.now();
  const dur = Math.min(2500, 700 + Math.abs(target - from) * 8);
  const frame = (now) => {
    const k = Math.min(1, (now - t0) / dur);
    const ease = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2;
    set({ year: from + (target - from) * ease });
    if (k < 1) anim = requestAnimationFrame(frame);
  };
  anim = requestAnimationFrame(frame);
}

// Keep the focus point clear of the viewer panel on the right.
// On large screens the viewer is a centred focus window over a dimmed map: no padding.
const viewerPadding = () => ($('viewer').hidden || innerWidth < 700 || innerWidth >= FOCUS_MIN_WIDTH ? 0
  : $('viewer').offsetWidth + 16);

function flyTo(view) {
  if (state.tableMode) return;           // on the table the view stays fixed
  map.flyTo({
    padding: { right: viewerPadding(), left: 0, top: 0, bottom: 0 },
    ...view,
    pitch: is3D ? view.pitch ?? 60 : 0,
    bearing: is3D ? view.bearing ?? map.getBearing() : 0,
    duration: 2200,
    essential: true,
  });
}

function goToEpoch(i) {
  tourPause();
  closeViewer();
  map.setPadding({ left: 0, right: 0, top: 0, bottom: 0 });
  animateYearTo(EPOCHS[i].from);
  flyTo(EPOCHS[i].view);
}

// Old maps only go to zoom ~15, so events stay a bit further out.
const EVENT_VIEW = { zoom: 15.8, pitch: 58 };
const FOCUS_MIN_WIDTH = 900;   // keep in sync with the focus-window media query in style.css

// Don't zoom past what the maps of that year can show (Cassini stops at 14).
// Floor: during a crossfade the older, less detailed map is still visible.
function eventView(e) {
  const epoch = EPOCHS[Math.floor(yearToT(e.year))];
  return { ...EVENT_VIEW, zoom: Math.min(EVENT_VIEW.zoom, (epoch.source.maxzoom ?? 19) + 1) };
}

function goToEvent(e) {
  animateYearTo(e.year);
  openViewer(e);
  if (e.place) flyTo({ center: e.place, ...eventView(e) });
}

// Arrow keys step through every stop on the timeline: maps and events.
function stops() {
  return [
    ...EPOCHS.map((e, i) => ({ year: e.from, go: () => goToEpoch(i) })),
    ...events.map((e) => ({ year: e.year, go: () => goToEvent(e) })),
  ].sort((a, b) => a.year - b.year);
}
function step(dir) {
  const y = Math.round(state.year);
  const list = stops();
  const next = dir > 0 ? list.find((s) => s.year > y) : list.reverse().find((s) => s.year < y);
  next?.go();
}

// ---------------------------------------------------------------- guided tour
// Goes through the highlighted events in order: flies there, reads the text
// aloud, then moves on. Pauses as soon as the visitor takes the controls.
const tour = { list: [], i: 0, playing: false, active: false, timer: null, token: 0 };
const MIN_STEP_MS = 9000;

function tourStart() {
  closeIntro();
  tour.list = events.filter((e) => e.highlight);
  if (!tour.list.length) return;
  tour.active = true;
  $('tour').hidden = false;
  tourPlay(true);
  tourGo(0);
}

function tourGo(i) {
  if (i >= tour.list.length) { tourEnd(); return; }
  tour.i = Math.max(0, i);
  const e = tour.list[tour.i];
  $('tour-step').textContent = `${tour.i + 1} / ${tour.list.length}`;
  $('tour-progress').style.width = `${((tour.i + 1) / tour.list.length) * 100}%`;
  goToEvent(e);
  if (tour.playing) tourNarrate(2600);   // let the camera arrive first
}

function tourNarrate(delay) {
  const token = ++tour.token;
  clearTimeout(tour.timer);
  stopSpeaking();
  const e = tour.list[tour.i];
  const t0 = performance.now();
  const words = `${e.title} ${e.text ?? ''}`.split(/\s+/).length;
  // Whichever comes first: the narration ends, or a reading-time estimate.
  const next = () => {
    if (token !== tour.token) return;
    tour.token++;
    clearTimeout(tour.timer);
    const wait = Math.max(1800, MIN_STEP_MS - (performance.now() - t0));
    const t = ++tour.token;
    tour.timer = setTimeout(() => { if (t === tour.token) tourGo(tour.i + 1); }, wait);
  };
  tour.timer = setTimeout(() => {
    if (token !== tour.token) return;
    speak(e, next, {
      // A real recording: wait for its whole length instead of the estimate.
      onAudio: (sec) => {
        if (token !== tour.token || !Number.isFinite(sec)) return;
        clearTimeout(tour.timer);
        tour.timer = setTimeout(next, (sec + 4) * 1000);
      },
    });
    tour.timer = setTimeout(next, (words / 2.3 + 4) * 1000);
  }, delay);
}

function tourPlay(on) {
  tour.playing = on;
  $('tour-play').innerHTML = icon(on ? 'pause-button' : 'play-button');
  $('tour-play').setAttribute('aria-label', on ? 'Pause' : 'Reprendre');
}

function tourPause() {
  if (!tour.active || !tour.playing) return;
  tour.token++;
  clearTimeout(tour.timer);
  stopSpeaking();
  tourPlay(false);
}

function tourEnd() {
  tour.active = false;
  tour.token++;
  clearTimeout(tour.timer);
  stopSpeaking();
  tourPlay(false);
  $('tour').hidden = true;
}

$('tour-play').addEventListener('click', () => {
  if (tour.playing) { tourPause(); return; }
  tourPlay(true);
  tourNarrate(300);
});
$('tour-next').addEventListener('click', () => tourGo(tour.i + 1));
$('tour-prev').addEventListener('click', () => tourGo(tour.i - 1));
$('tour-stop').addEventListener('click', tourEnd);
$('btn-tour').addEventListener('click', () => contentReady.then(tourStart));

// ---------------------------------------------------------------- hands
// Webcam gestures (MediaPipe), loaded only when switched on.
let hands = null;
const handActions = {
  pan: (dx, dy) => { tourPause(); map.panBy([dx, dy], { duration: 0 }); },
  time: (d) => {
    tourPause();
    cancelAnimationFrame(anim);
    set({ year: Math.min(YEAR_MAX, Math.max(YEAR_MIN, state.year + d)) });
  },
  zoom: (d) => { tourPause(); map.setZoom(map.getZoom() + d); },
  open: () => { if (!$('event-chip').hidden) $('event-chip').click(); },
  close: () => { tourEnd(); closeViewer(); },
  tour: () => (tour.active ? tourEnd() : contentReady.then(tourStart)),
};
async function toggleHands() {
  const btn = $('btn-hands');
  if (hands) {
    hands.stop();
    hands = null;
    window.lumos.hands = null;
    btn.classList.remove('on');
    btn.querySelector('span').textContent = 'Mains';
    return;
  }
  closeIntro();
  btn.disabled = true;
  btn.querySelector('span').textContent = 'Chargement…';
  try {
    const { startHands } = await import('./hands.js');
    hands = await startHands(handActions);
    window.lumos.hands = hands;
    btn.classList.add('on');
    btn.querySelector('span').textContent = 'Mains : actif';
  } catch (err) {
    console.warn('Hand control unavailable:', err);
    btn.querySelector('span').textContent = 'Mains';
    setTimeout(() => document.getElementById('hands')?.remove(), 6000);
  } finally {
    btn.disabled = false;
  }
}
$('btn-hands').addEventListener('click', toggleHands);

// ---------------------------------------------------------------- intro
// Opening screen over the 18th-century map, turning slowly.
let spin = null;
function spinFrame() {
  map.setBearing(map.getBearing() + 0.025);
  spin = requestAnimationFrame(spinFrame);
}
function closeIntro() {
  if (introDone) return;
  introDone = true;
  cancelAnimationFrame(spin);
  $('intro').classList.add('leaving');
  document.body.classList.remove('intro');
  setTimeout(() => { $('intro').hidden = true; }, 900);
}
if (showIntro) {
  document.body.classList.add('intro');
  if (!reducedMotion) spin = requestAnimationFrame(spinFrame);
} else {
  $('intro').hidden = true;
}
$('btn-explore').addEventListener('click', () => {
  closeIntro();
  $('time').focus({ preventScroll: true });
  flyTo(EPOCHS[0].view);
  showEraCard(eraAt(state.year));
});
$('btn-intro-tour').addEventListener('click', () => contentReady.then(tourStart));

// ---------------------------------------------------------------- lens
const lensEl = $('lens-map');
const lensRing = $('lens-ring');
lensRing.style.setProperty('--r', `${LENS_RADIUS}px`);

function applyLens() {
  if (!state.lens) {
    lensEl.classList.remove('on');
    lensRing.style.display = 'none';
    return;
  }
  ensureLensMap();
  if (!lensEl.classList.contains('on')) syncLens();
  const { x, y } = state.lens;
  lensEl.classList.add('on');
  lensEl.style.clipPath = `circle(${LENS_RADIUS}px at ${x}px ${y}px)`;
  lensRing.style.display = 'block';
  lensRing.style.transform = `translate(${x}px, ${y}px)`;
  lensRing.dataset.year = EPOCHS[state.lensEpoch].year;
}

function applyLensEpoch() {
  const show = () => {
    for (let i = 0; i < LAST; i++) {
      lensMap.setLayoutProperty(`epoch-${i}`, 'visibility', i === state.lensEpoch ? 'visible' : 'none');
    }
  };
  if (lensMap) lensReady ? show() : lensQueue.push(show);
  $('btn-lens-epoch').querySelector('span').textContent = `Loupe : ${EPOCHS[state.lensEpoch].year}`;
  lensRing.dataset.year = EPOCHS[state.lensEpoch].year;
}

let lensFollowsMouse = false;
map.getContainer().addEventListener('mousemove', (ev) => {
  if (!lensFollowsMouse) return;
  const r = map.getContainer().getBoundingClientRect();
  set({ lens: { x: ev.clientX - r.left, y: ev.clientY - r.top } });
});
function toggleLens() {
  lensFollowsMouse = !lensFollowsMouse;
  if (!lensFollowsMouse) set({ lens: null });
  $('btn-lens').classList.toggle('on', lensFollowsMouse);
}
const cycleLensEpoch = () => set({ lensEpoch: (state.lensEpoch + 1) % LAST });
$('btn-lens').addEventListener('click', toggleLens);
$('btn-lens-epoch').addEventListener('click', cycleLensEpoch);

// ---------------------------------------------------------------- token
// Token placed on the table → open the nearest visible pin if close enough.
const tokenDot = $('token-dot');
let tokenOpened = null;
function applyToken() {
  if (!state.token) {
    tokenDot.style.display = 'none';
    tokenOpened = null;
    return;
  }
  tokenDot.style.display = 'block';
  tokenDot.style.transform = `translate(${state.token.x}px, ${state.token.y}px)`;
  let best = null, bestD = TOKEN_SNAP;
  const visible = markers.filter((item) => markerOpacity(item, state.year) > 0);
  for (const item of visible) {
    const pt = map.project(item.place);
    const d = Math.hypot(pt.x - state.token.x, pt.y - state.token.y);
    if (d < bestD) { best = item; bestD = d; }
  }
  if (best && best !== tokenOpened) {
    tokenOpened = best;
    if (best.kind === 'card') showItem(best);
    else openViewer(best);
  }
}

// ---------------------------------------------------------------- table mode
const handlers = ['dragPan', 'scrollZoom', 'boxZoom', 'dragRotate', 'keyboard', 'doubleClickZoom', 'touchZoomRotate'];
function setTableMode(on) {
  set({ tableMode: on });
  document.body.classList.toggle('table', on);
  handlers.forEach((h) => (on ? map[h].disable() : map[h].enable()));
  if (on && !document.fullscreenElement) document.documentElement.requestFullscreen?.().catch(() => {});
  if (!on && document.fullscreenElement) document.exitFullscreen?.();
}
$('btn-table').addEventListener('click', () => setTableMode(!state.tableMode));

// ---------------------------------------------------------------- keyboard
// Route keys to the frontmost panel before MapLibre or the timeline can use them.
window.addEventListener('keydown', (ev) => {
  if (ev.defaultPrevented || ev.altKey || ev.ctrlKey || ev.metaKey || ev.isComposing) return;
  if (handleCardsKey(ev)) return;
  const target = ev.target instanceof Element ? ev.target : document.activeElement;
  if (!introDone) {
    if (ev.key === 'Tab') keepTabIn(ev, $('intro'));
    if ((ev.key === 'Enter' || ev.key === ' ') && !target.closest('button, a[href]')) {
      ev.preventDefault();
      $('btn-explore').click();
    }
    return;
  }
  const direction = ev.key === 'ArrowLeft' ? -1 : ev.key === 'ArrowRight' ? 1 : 0;
  if (ev.key === 'Escape' && (isOpen() || tour.active)) {
    if (ev.repeat) return;
    ev.preventDefault();
    tourEnd();
    closeViewer();
    return;
  }
  if (isOpen() && !(direction && target.closest('#tour'))) {
    handleViewerKey(ev);
    return;
  }
  if (target.closest('input, select, textarea, video, [contenteditable]')) return;
  if (direction) {
    ev.preventDefault();
    ev.stopPropagation();
    if (tour.active) tourGo(tour.i + direction);
    else step(direction);
    return;
  }
  switch (ev.key) {
    case 'l': case 'L': toggleLens(); break;
    case 'h': case 'H': toggleHands(); break;
    case 'e': case 'E': cycleLensEpoch(); break;
    case 't': case 'T': setTableMode(!state.tableMode); break;
    case '3': is3D = !is3D; apply3D(); break;
  }
}, true);

// ---------------------------------------------------------------- wiring
// The content and postcard links work while the map tiles are loading.
subscribe((s, patch) => {
  if ('year' in patch) applyYear(s.year);
  if ('lens' in patch) applyLens();
  if ('lensEpoch' in patch) applyLensEpoch();
  if ('token' in patch) applyToken();
});
const contentReady = loadContent();
const q = new URLSearchParams(location.search);
if (q.has('y')) set({ year: Number(q.get('y')) });
if (q.has('card')) {
  Promise.all([contentReady, cardsReady]).then(() => {
    const c = cardById(q.get('card'));
    if (c) {
      set({ year: c.year });
      openCard(c.id, { q: q.has('q') ? Number(q.get('q')) : undefined });
    }
  });
}

map.on('load', () => {
  mapReady = true;
  syncLens();
  apply3D();
  map.on('move', () => { if (state.token) applyToken(); });

  // The camera tracker only exists on the table's computer: on the public
  // website, don't keep retrying a connection that can't succeed.
  const onTable = ['localhost', '127.0.0.1'].includes(location.hostname) || q.has('table');
  if (onTable) {
    connectTracker(map.getContainer(), (status) => { $('ws-status').textContent = `caméra : ${status}`; });
  } else {
    $('ws-status').hidden = true;
  }

  // URL shortcuts for testing/demo:
  //   ?y=1911  ?epoch=1  ?event=centenaire-cuvier-1911  ?lens=640,330&le=0  ?token=700,200  ?flat
  const xy = (v) => { const [x, y] = v.split(',').map(Number); return { x, y }; };
  if (q.has('flat')) { is3D = false; apply3D(); }
  if (q.has('epoch')) {
    const i = Number(q.get('epoch'));
    set({ year: EPOCHS[i].from });
    map.jumpTo(is3D ? EPOCHS[i].view : { ...EPOCHS[i].view, pitch: 0, bearing: 0 });
  }
  if (q.has('event')) {
    contentReady.then(() => {
      const e = events.find((x) => x.id === q.get('event'));
      if (!e) return;
      set({ year: e.year });
      openViewer(e);
      if (e.place) {
        map.jumpTo({ center: e.place, ...eventView(e), pitch: is3D ? EVENT_VIEW.pitch : 0,
          padding: { right: viewerPadding(), left: 0, top: 0, bottom: 0 } });
      }
    });
  }
  if (q.has('le')) set({ lensEpoch: Number(q.get('le')) });
  if (q.has('lens')) set({ lens: xy(q.get('lens')) });
  if (q.has('token')) setTimeout(() => set({ token: xy(q.get('token')) }), 1500);
});

// ---------------------------------------------------------------- collectible cards
// "Voir sur la carte": travel to the card's year and open its event or place.
initCards({
  show(target, card) {
    if (card.place) {
      closeViewer();
      animateYearTo(card.year);
      flyTo({ center: card.place, ...eventView(card) });
      return;
    }
    if (!target) return;
    if (target.kind === 'event') {
      const e = eventById(target.id);
      if (e) goToEvent(e);
      return;
    }
    const p = places.find((x) => x.id === target.id);
    if (!p) return;
    animateYearTo(card.year);
    openViewer(p);
    flyTo({ center: p.place, ...eventView({ year: card.year }) });
  },
});
setCardHook((item) => {
  const c = cardFor(item);
  return c ? () => openCard(c.id) : null;
});

// Handy in the browser console while developing: lumos.set({ year: 1911 })
window.lumos = {
  map, get lensMap() { return lensMap; }, state, set, goToEpoch, tourStart, tour,
  goToEvent: (id) => goToEvent(events.find((e) => e.id === id)),
};
