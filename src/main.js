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
import { openViewer, closeViewer, isOpen, speak, stopSpeaking, setCardHook } from './viewer.js';
import { initCards, openCard, cardFor, cardById, ready as cardsReady } from './cards.js';
import { ERAS, eraAt } from './eras.js';
import { icon, decorate } from './icons.js';

decorate();

const $ = (id) => document.getElementById(id);
const LAST = EPOCHS.length - 1;
const LENS_MIN_RADIUS = 90;  // px
const LENS_MAX_RADIUS = 380;
const TOKEN_SNAP = 60;       // px: how close the token must be to a pin
const EVENT_WINDOW = 12;     // years: an event pin is visible within ± this of its year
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

// Lens map: every epoch, today included (one visible at a time, crossfading
// when the lens changes time), on the same terrain, so it lines up pixel for
// pixel with the main map underneath. Past → today or today → past.
const LENS_FADE_MS = 450;
const lensStyle = {
  version: 8,
  sources: {
    ...Object.fromEntries(EPOCHS.map((e, i) => [`epoch-${i}`, e.source])),
    dem: TERRAIN_SOURCE,
  },
  layers: [
    { id: 'bg', type: 'background', paint: { 'background-color': '#ece2cf' } },
    ...EPOCHS.map((_, i) => ({
      ...epochLayer(i),
      layout: { visibility: 'none' },
      paint: { 'raster-fade-duration': 0, 'raster-opacity': 0, 'raster-opacity-transition': { duration: LENS_FADE_MS, delay: 0 } },
    })),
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
map.on('move', () => hideUnderLens());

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
let places = [];   // postcards / places, always visible

const pct = (y) => ((y - YEAR_MIN) / (YEAR_MAX - YEAR_MIN)) * 100;
// Keep tick positions in line with the range thumb (16px wide).
const trackPos = (y) => `calc(${pct(y)}% + ${8 - (pct(y) * 16) / 100}px)`;

// Small square thumbnails (public/thumbs, 160 px) for the round photo pins.
const thumbOf = (src) => src.replace(/^\/(archives|photos)\//, '/thumbs/');
// "Film d'archives" (real footage) or "Photo animée" (AI animation of a postcard), or null.
const videoKind = (item) => (!item.images?.some((i) => i.video) ? null
  : item.images.some((i) => i.video && !i.ai) ? "Film d'archives" : 'Photo animée');

// Photo closest to a given year (places show the city as it was that year).
function nearestImage(images, year) {
  let best = images[0], d = Infinity;
  for (const img of images) {
    const k = img.year == null ? 500 : Math.abs(img.year - year);
    if (k < d) { d = k; best = img; }
  }
  return best;
}

// MapLibre sets the marker element's own opacity (terrain occlusion), so the
// year fade goes on an inner button instead.
// Items with photos become round "story" bubbles showing the photo itself.
function makeMarker(item, className, label) {
  const wrap = document.createElement('div');
  const el = document.createElement('button');
  const photo = item.images?.length > 0;
  el.className = (photo ? `bubble ${item.kind}` : className)
    + (item.placeVerified === false ? ' unverified' : '')
    + (item.highlight ? ' hl' : '');
  el.style.setProperty('--c', item.kind === 'event' ? eraAt(item.year).color : 'var(--era)');
  el.title = item.title;
  if (photo) {
    const img = document.createElement('img');
    img.alt = '';
    img.loading = 'lazy';
    img.src = thumbOf(item.images[0].src);
    el.append(img);
    item.bubbleImg = img;
    // Items with a film or an animated photo: gold play badge + pulsing halo.
    const vk = videoKind(item);
    if (vk) {
      el.classList.add('has-video');
      el.title = `${item.title} — ${vk}`;
      const badge = document.createElement('i');
      badge.innerHTML = icon('play-button');
      el.append(badge);
    }
    // Places with an Avant / Après pair: a brass hourglass medallion, bottom left.
    if (item.compare) {
      el.classList.add('has-compare');
      el.title += ' — Avant / Après';
      const portal = document.createElement('b');
      portal.className = 'portal';
      portal.innerHTML = icon('sands-of-time');
      el.append(portal);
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
}

// Events come from the admin panel's API (Netlify). If it isn't there (plain
// static hosting, offline), the file shipped with the site is used.
async function loadEvents() {
  try {
    const r = await fetch('/api/events');
    if (r.ok && (r.headers.get('content-type') ?? '').includes('json')) return await r.json();
  } catch { /* fall back */ }
  return fetch('/data/events.json').then((r) => r.json());
}

async function loadContent() {
  const [ev, pc] = await Promise.all([
    loadEvents(),
    fetch('/data/postcards.geojson').then((r) => r.json()),
  ]);
  events = ev.events.map((e) => ({ kind: 'event', ...e })).sort((a, b) => a.year - b.year);
  places = pc.features.map((f) => ({ kind: 'place', ...f.properties, place: f.geometry.coordinates }));

  events.filter((e) => e.place).forEach((e) => makeMarker(e, 'ev-marker', String(Math.floor(e.year))));
  places.forEach((p) => makeMarker(p, 'pc-marker'));
  updateBubbles(Math.floor(state.year));

  $('event-ticks').innerHTML = events.map((e) =>
    `<button data-id="${e.id}" class="${e.highlight ? 'hl' : ''}${videoKind(e) ? ' has-video' : ''}" aria-label="${e.date} — ${e.title}"
      style="left:${trackPos(e.year)};--c:${eraAt(e.year).color}"></button>`).join('');
  [...$('event-ticks').children].forEach((el, i) => { events[i].tick = el; });
  applyEvents(state.year);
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
  if (e.images?.length) {
    const img = document.createElement('img');
    img.src = thumbOf(e.images[0].src);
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
  openViewer(item, { year: state.year });
  if (item.kind === 'event' && Math.abs(state.year - item.year) > 1) animateYearTo(item.year);
}

// Event pins fade in around their year; the chip offers the nearest one.
function applyEvents(year) {
  let near = null;
  for (const e of events) {
    const d = Math.abs(year - e.year);
    if (e.el) {
      const o = clamp01((EVENT_WINDOW - d) / 4);
      e.el.style.opacity = o;
      e.el.style.pointerEvents = o > 0.3 ? 'auto' : 'none';
    }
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
  updateBubbles(y);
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

// Place bubbles show the photo closest to the year on the timeline.
function updateBubbles(year) {
  for (const p of places) {
    if (!p.bubbleImg) continue;
    const img = nearestImage(p.images, year);
    const src = thumbOf(img.src);
    if (p.bubbleSrc !== src) {
      p.bubbleSrc = src;
      p.bubbleImg.src = src;
      p.el.dataset.year = img.year == null ? '' : img.year >= YEAR_MAX ? 'Auj.' : img.year;
    }
  }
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
  // The lens, when on, sits under the hand.
  cursor: (x, y) => { if (lensOn) moveLens(x, y); },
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
  flyTo(EPOCHS[0].view);
  showEraCard(eraAt(state.year));
});
$('btn-intro-tour').addEventListener('click', () => contentReady.then(tourStart));

// ---------------------------------------------------------------- lens
// A magnifying glass that shows another time: the past over today's map, or
// today over an old one. The wheel over the lens travels through time inside
// it (Shift + wheel or [ ] resize it); it follows the mouse, a finger on a
// touch screen, or the hand in camera mode.
const lensEl = $('lens-map');
const lensRing = $('lens-ring');
const lensYear = (i) => (i === LAST ? "Aujourd'hui" : String(EPOCHS[i].year));

// Dial around the ring: one notch per map, the lens's map highlighted.
const DIAL_FROM = -150, DIAL_TO = -30;   // degrees, along the top of the ring
lensRing.innerHTML = `<svg class="lens-dial" aria-hidden="true"></svg>
  <span class="lens-label"><b></b><small></small></span>
  <span class="lens-hint">molette : changer d'époque</span>`;
function drawDial() {
  const r = state.lensRadius;
  const R = r + 16;
  const svg = lensRing.querySelector('.lens-dial');
  svg.setAttribute('viewBox', `${-R - 14} ${-R - 14} ${2 * R + 28} ${2 * R + 28}`);
  svg.style.width = svg.style.height = `${2 * R + 28}px`;
  const at = (i) => {
    const a = ((DIAL_FROM + (DIAL_TO - DIAL_FROM) * (i / LAST)) * Math.PI) / 180;
    return [R * Math.cos(a), R * Math.sin(a)];
  };
  const [x0, y0] = at(0);
  const [x1, y1] = at(LAST);
  svg.innerHTML = `<path d="M${x0} ${y0} A${R} ${R} 0 0 1 ${x1} ${y1}" class="arc"/>`
    + EPOCHS.map((e, i) => {
      const [x, y] = at(i);
      return `<circle cx="${x}" cy="${y}" r="${i === state.lensEpoch ? 7 : 3.5}" class="${i === state.lensEpoch ? 'on' : ''}"/>`;
    }).join('');
}

// Photo bubbles under the lens are hidden, so the map seen through it stays clear.
function hideUnderLens() {
  const markers = map.getContainer().querySelectorAll('.maplibregl-marker');
  if (!state.lens) { markers.forEach((m) => m.classList.remove('under-lens')); return; }
  const box = map.getContainer().getBoundingClientRect();
  const cx = box.left + state.lens.x, cy = box.top + state.lens.y;
  const r = state.lensRadius + 20;
  markers.forEach((m) => {
    const b = m.getBoundingClientRect();
    const under = Math.hypot(b.left + b.width / 2 - cx, b.top + b.height / 2 - cy) < r;
    m.classList.toggle('under-lens', under);
  });
}

function applyLens() {
  hideUnderLens();
  if (!state.lens) {
    lensEl.classList.remove('on');
    lensRing.style.display = 'none';
    return;
  }
  ensureLensMap();
  if (!lensEl.classList.contains('on')) syncLens();
  const { x, y } = state.lens;
  const r = state.lensRadius;
  lensEl.classList.add('on');
  lensEl.style.clipPath = `circle(${r}px at ${x}px ${y}px)`;
  lensRing.style.display = 'block';
  lensRing.style.setProperty('--r', `${r}px`);
  lensRing.style.transform = `translate(${x}px, ${y}px)`;
}

let lensShown = null;
function applyLensEpoch() {
  const cur = state.lensEpoch;
  const show = () => {
    const prev = lensShown;
    lensShown = cur;
    for (let i = 0; i <= LAST; i++) {
      const id = `epoch-${i}`;
      if (i === cur) {
        lensMap.setLayoutProperty(id, 'visibility', 'visible');
        lensMap.setPaintProperty(id, 'raster-opacity', 1);
      } else if (i === prev) {
        lensMap.setPaintProperty(id, 'raster-opacity', 0);   // fades out, then hidden
        setTimeout(() => { if (lensShown !== i) lensMap.setLayoutProperty(id, 'visibility', 'none'); }, LENS_FADE_MS + 50);
      } else {
        lensMap.setPaintProperty(id, 'raster-opacity', 0);
        lensMap.setLayoutProperty(id, 'visibility', 'none');
      }
    }
  };
  if (lensMap) lensReady ? show() : lensQueue.push(show);
  $('btn-lens-epoch').querySelector('span').textContent = `Loupe : ${lensYear(cur)}`;
  lensRing.querySelector('.lens-label b').textContent = lensYear(cur);
  lensRing.querySelector('.lens-label small').textContent = EPOCHS[cur].name;
  lensRing.style.setProperty('--lens-c', eraAt(cur === LAST ? YEAR_MAX : EPOCHS[cur].year).color);
  drawDial();
}

let lensOn = false;
const mapBox = () => map.getContainer().getBoundingClientRect();
function moveLens(clientX, clientY) {
  const r = mapBox();
  set({ lens: { x: clientX - r.left, y: clientY - r.top } });
}
function toggleLens() {
  lensOn = !lensOn;
  $('btn-lens').classList.toggle('on', lensOn);
  if (!lensOn) { set({ lens: null }); return; }
  // Show the other side of time: today over an old map, the past over today.
  const RECENT = 1990;
  const mainIsPast = state.year < RECENT;
  if (mainIsPast && state.lensEpoch !== LAST) set({ lensEpoch: LAST });
  if (!mainIsPast && EPOCHS[state.lensEpoch].year >= RECENT) set({ lensEpoch: 0 });
  const r = mapBox();
  set({ lens: state.lens ?? { x: r.width / 2, y: r.height / 2 } });
}
const stepLensEpoch = (d) => set({ lensEpoch: (state.lensEpoch + d + EPOCHS.length) % EPOCHS.length });
const cycleLensEpoch = () => stepLensEpoch(1);
const resizeLens = (d) => {
  set({ lensRadius: Math.min(LENS_MAX_RADIUS, Math.max(LENS_MIN_RADIUS, state.lensRadius + d)) });
  drawDial();
};
$('btn-lens').addEventListener('click', toggleLens);
$('btn-lens-epoch').addEventListener('click', cycleLensEpoch);
applyLensEpoch();   // button label and dial

const inLens = (clientX, clientY) => {
  if (!state.lens) return false;
  const r = mapBox();
  return Math.hypot(clientX - r.left - state.lens.x, clientY - r.top - state.lens.y) <= state.lensRadius + 24;
};
// Mouse: the lens follows the pointer.
map.getContainer().addEventListener('mousemove', (ev) => { if (lensOn) moveLens(ev.clientX, ev.clientY); });
// Wheel over the lens: its time (or its size with Shift), not the map's zoom.
let lastLensWheel = 0;
map.getContainer().addEventListener('wheel', (ev) => {
  if (!lensOn || !inLens(ev.clientX, ev.clientY)) return;
  ev.preventDefault();
  ev.stopPropagation();
  if (ev.shiftKey) { resizeLens(ev.deltaY < 0 || ev.deltaX < 0 ? 12 : -12); return; }
  const now = performance.now();
  if (now - lastLensWheel < 160) return;     // one map per notch, even on touchpads
  lastLensWheel = now;
  stepLensEpoch(ev.deltaY > 0 ? 1 : -1);
}, { capture: true, passive: false });
// Touch / pen: drag the lens with a finger (the map stays put).
map.getContainer().addEventListener('pointerdown', (ev) => {
  if (!lensOn || ev.pointerType === 'mouse' || !inLens(ev.clientX, ev.clientY)) return;
  ev.preventDefault();
  ev.stopPropagation();
  const target = ev.currentTarget;
  const id = ev.pointerId;
  const move = (e) => { if (e.pointerId === id) { e.stopPropagation(); moveLens(e.clientX, e.clientY); } };
  const up = (e) => {
    if (e.pointerId !== id) return;
    target.removeEventListener('pointermove', move, true);
    target.removeEventListener('pointerup', up, true);
    target.removeEventListener('pointercancel', up, true);
  };
  target.addEventListener('pointermove', move, true);
  target.addEventListener('pointerup', up, true);
  target.addEventListener('pointercancel', up, true);
}, { capture: true });
map.getContainer().addEventListener('touchstart', (ev) => {
  if (lensOn && [...ev.touches].some((t) => inLens(t.clientX, t.clientY))) ev.stopPropagation();
}, { capture: true });
map.getContainer().addEventListener('touchmove', (ev) => {
  if (!lensOn) return;
  const t = [...ev.touches].find((x) => inLens(x.clientX, x.clientY));
  if (t) { ev.stopPropagation(); ev.preventDefault(); moveLens(t.clientX, t.clientY); }
}, { capture: true, passive: false });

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
  const visible = [...places, ...events.filter((e) => e.el && Number(e.el.style.opacity) > 0.3)];
  for (const item of visible) {
    const pt = map.project(item.place);
    const d = Math.hypot(pt.x - state.token.x, pt.y - state.token.y);
    if (d < bestD) { best = item; bestD = d; }
  }
  if (best && best !== tokenOpened) { tokenOpened = best; openViewer(best, { year: state.year }); }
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
// ← → step through the timeline; Shift+← → browse photos in the viewer.
window.addEventListener('keydown', (ev) => {
  if (ev.target.tagName === 'INPUT' && ev.key.startsWith('Arrow')) return;
  if (ev.shiftKey && isOpen()) return;
  if (!introDone && (ev.key === 'Enter' || ev.key === ' ')) { $('btn-explore').click(); return; }
  if (tour.active && ev.key.startsWith('Arrow')) {
    if (ev.key === 'ArrowRight') tourGo(tour.i + 1);
    if (ev.key === 'ArrowLeft') tourGo(tour.i - 1);
    return;
  }
  switch (ev.key) {
    case 'ArrowLeft': step(-1); break;
    case 'ArrowRight': step(1); break;
    case 'l': case 'L': toggleLens(); break;
    case 'h': case 'H': toggleHands(); break;
    case 'e': stepLensEpoch(1); break;
    case 'E': stepLensEpoch(-1); break;
    case ']': resizeLens(20); break;
    case '[': resizeLens(-20); break;
    case 't': case 'T': setTableMode(!state.tableMode); break;
    case '3': is3D = !is3D; apply3D(); break;
    case 'Escape': tourEnd(); closeViewer(); break;
  }
});

// ---------------------------------------------------------------- wiring
// Show the labels immediately; the map catches up on 'load'.
applyYear(state.year);
applyLensEpoch();
const contentReady = loadContent();

map.on('load', () => {
  mapReady = true;
  syncLens();
  apply3D();
  subscribe((s, patch) => {
    if ('year' in patch) applyYear(s.year);
    if ('lens' in patch || 'lensRadius' in patch) applyLens();
    if ('lensEpoch' in patch) applyLensEpoch();
    if ('token' in patch) applyToken();
  });
  map.on('move', () => { if (state.token) applyToken(); });

  // The camera tracker only exists on the table's computer: on the public
  // website, don't keep retrying a connection that can't succeed.
  const onTable = ['localhost', '127.0.0.1'].includes(location.hostname)
    || new URLSearchParams(location.search).has('table');
  if (onTable) {
    connectTracker(map.getContainer(), (status) => { $('ws-status').textContent = `caméra : ${status}`; });
  } else {
    $('ws-status').hidden = true;
  }

  // URL shortcuts for testing/demo:
  //   ?y=1911  ?epoch=1  ?event=centenaire-cuvier-1911  ?lens=640,330&le=0  ?token=700,200  ?flat
  const q = new URLSearchParams(location.search);
  const xy = (v) => { const [x, y] = v.split(',').map(Number); return { x, y }; };
  if (q.has('flat')) { is3D = false; apply3D(); }
  if (q.has('y')) set({ year: Number(q.get('y')) });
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
  // ?card=gare: printed postcards' QR codes open their card.
  if (q.has('card')) {
    Promise.all([contentReady, cardsReady]).then(() => {
      const c = cardById(q.get('card'));
      if (c) { set({ year: c.year }); openCard(c.id, { q: q.has('q') ? Number(q.get('q')) : undefined }); }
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
    if (target.kind === 'event') {
      const e = eventById(target.id);
      if (e) goToEvent(e);
      return;
    }
    const p = places.find((x) => x.id === target.id);
    if (!p) return;
    animateYearTo(card.year);
    openViewer(p, { year: card.year });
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
  openPlace: (id) => contentReady.then(() => { const p = places.find((x) => x.id === id); if (p) showItem(p); }),
};
