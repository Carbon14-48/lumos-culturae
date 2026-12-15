// One viewer for events and postcards: photos shown as a slow "film"
// (zoom-and-pan slideshow), archive reference, title, date, text, sources
// and narration.

import { eraAt } from './eras.js';
import { icon } from './icons.js';

const thumbOf = (src) => src.replace(/^\/(archives|photos)\//, '/thumbs/');

const $ = (id) => document.getElementById(id);
const SLIDE_MS = 7000;
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

let current = null;
let index = 0;
let playing = true;
let slideTimer = null;

export const isOpen = () => !$('viewer').hidden;

// Photo year as shown to visitors: "vers 1908" when the archive date is approximate.
const yearLabel = (img) => (img.year == null ? ''
  : img.year >= 2026 ? "Aujourd'hui" : `${img.approx ? 'vers ' : ''}${img.year}`);

// opts.year: open on the photo closest to the year being viewed on the map.
export function openViewer(item, opts = {}) {
  current = item;
  index = 0;
  playing = true;
  const imgs = item.images ?? [];
  if (opts.year != null && imgs.some((i) => i.year != null)) {
    let best = Infinity;
    imgs.forEach((img, i) => {
      const d = img.year == null ? Infinity : Math.abs(img.year - opts.year);
      if (d < best) { best = d; index = i; }
    });
  }
  // Places with photos from several years get a row of year buttons:
  // the place through time.
  const years = new Set(imgs.map((i) => i.year));
  $('v-strip').hidden = item.kind !== 'place' || years.size < 2;
  $('v-strip').innerHTML = $('v-strip').hidden ? '' : imgs.map((img, i) =>
    `<button data-i="${i}" aria-label="${img.caption ?? ''}"><img src="${thumbOf(img.src)}" alt="" loading="lazy">`
    + `<span>${img.year == null ? '—' : img.year >= 2026 ? 'Auj.' : img.year}</span></button>`).join('');
  $('v-date').textContent = item.date ?? '';
  $('v-title').textContent = item.title;
  $('v-text').textContent = item.text ?? '';
  const note = item.placeVerified === false ? (item.placeNote ?? 'Position approximative, à vérifier.') : '';
  $('v-note').innerHTML = note ? icon('compass') : '';
  if (note) $('v-note').append(note);
  const v = $('viewer');
  v.classList.toggle('is-event', item.kind === 'event');
  v.style.setProperty('--ev', item.kind === 'event' ? eraAt(item.year).color : '#a2361f');
  $('v-figure').hidden = !item.images?.length && item.kind === 'event';
  const src = item.sources ?? [];
  $('v-sources').innerHTML = src.length
    ? 'Source' + (src.length > 1 ? 's' : '') + ' : ' + src.map((x) =>
      `<a href="${x.url}" target="_blank" rel="noopener">${x.label}</a>`).join(' · ')
    : '';
  // Replay the entrance animation for each new item.
  v.hidden = false;
  v.classList.remove('enter');
  void v.offsetWidth;
  v.classList.add('enter');
  $('v-body').scrollTop = 0;
  showImage();
}

export function closeViewer() {
  current = null;
  clearTimeout(slideTimer);
  $('viewer').hidden = true;
  stopSpeaking();
}

function showImage() {
  const imgs = current.images ?? [];
  const img = imgs[index];
  $('v-img').hidden = $('v-bg').hidden = !img;
  $('v-missing').hidden = !!img;
  $('v-prev').hidden = $('v-next').hidden = $('v-play').hidden = imgs.length < 2;
  $('v-count').textContent = imgs.length > 1 ? `${index + 1} / ${imgs.length}` : '';
  if (img) {
    const el = $('v-img');
    el.src = $('v-bg').src = img.src;
    el.alt = img.caption ?? current.title;
    // Each photo drifts in a different direction ("Ken Burns" effect).
    el.style.setProperty('--kx', `${(Math.random() - 0.5) * 8}%`);
    el.style.setProperty('--ky', `${(Math.random() - 0.5) * 6}%`);
    el.classList.remove('kb');
    void el.offsetWidth;
    if (!reducedMotion) el.classList.add('kb');
  }
  $('v-caption').textContent = img?.caption ?? '';
  $('v-desc').textContent = img?.desc ?? '';
  $('v-year').textContent = img ? yearLabel(img) : '';
  [...$('v-strip').children].forEach((b, i) => b.classList.toggle('on', i === index));
  $('v-strip').querySelector('.on')?.scrollIntoView({ block: 'nearest', inline: 'center' });
  const credit = img ? [img.credit, img.cote && `cote ${img.cote}`].filter(Boolean).join(', ') : '';
  $('v-credit').innerHTML = credit
    ? (img.url ? `<a href="${img.url}" target="_blank" rel="noopener">${credit}</a>` : credit) : '';
  scheduleSlide();
}

function scheduleSlide() {
  clearTimeout(slideTimer);
  $('v-play').innerHTML = icon(playing ? 'pause-button' : 'play-button');
  $('v-play').setAttribute('aria-label', playing ? 'Pause du diaporama' : 'Lire le diaporama');
  if (playing && (current?.images?.length ?? 0) > 1) slideTimer = setTimeout(() => go(1), SLIDE_MS);
}

function go(d) {
  const n = current?.images?.length ?? 0;
  if (n < 2) return;
  index = (index + d + n) % n;
  showImage();
}

$('v-strip').addEventListener('click', (ev) => {
  const i = ev.target.closest('button')?.dataset.i;
  if (i === undefined) return;
  playing = false;
  index = Number(i);
  showImage();
});
$('v-prev').addEventListener('click', () => go(-1));
$('v-next').addEventListener('click', () => go(1));
$('v-play').addEventListener('click', () => { playing = !playing; scheduleSlide(); });
$('v-close').addEventListener('click', closeViewer);
window.addEventListener('keydown', (ev) => {
  if (!isOpen() || !ev.shiftKey) return;
  if (ev.key === 'ArrowLeft') go(-1);
  if (ev.key === 'ArrowRight') go(1);
});

// ---------------------------------------------------------------- narration
// The team's recordings live in public/audio/<id>.mp3 (made with /studio.html).
// When there is none, the browser's French voice reads the text instead.
let audio = null;

// Which recordings are synthetic (made by scripts/generate-voices.py).
let generated = null;
const loadGenerated = () => (generated ??= fetch('/audio/generated.json')
  .then((r) => (r.ok ? r.json() : {})).catch(() => ({})));

export function stopSpeaking() {
  window.speechSynthesis?.cancel();
  if (audio) {
    audio.onended = audio.onerror = null;
    audio.pause();
    audio = null;
  }
  setSpeakButton(false);
}

/**
 * Narrates an item. onEnd fires when it's done.
 * opts.onAudio(seconds) fires when a real recording starts (with its length).
 */
export function speak(item, onEnd, opts = {}) {
  stopSpeaking();
  setSpeakButton(true);
  const done = () => { setSpeakButton(false); onEnd?.(); };
  const a = new Audio(`/audio/${item.id}.mp3`);
  audio = a;
  let fellBack = false;
  const fallback = () => {
    if (audio !== a || fellBack) return;
    fellBack = true;
    audio = null;
    speakWithBrowserVoice(item, done);
  };
  a.onerror = fallback;
  a.onended = () => { if (audio === a) { audio = null; done(); } };
  a.onloadedmetadata = () => {
    if (audio !== a) return;
    opts.onAudio?.(a.duration);
    loadGenerated().then((g) => {
      if (audio === a) $('v-voice').textContent = g[item.id] ? 'voix de synthèse' : 'voix enregistrée';
    });
  };
  a.play().catch(fallback);
}

function speakWithBrowserVoice(item, onEnd) {
  const synth = window.speechSynthesis;
  if (!synth) { onEnd(); return; }
  synth.cancel();
  const u = new SpeechSynthesisUtterance(`${item.title}. ${item.date ?? ''}. ${item.text ?? ''}`);
  u.lang = 'fr-FR';
  u.rate = 0.95;
  const fr = synth.getVoices().find((v) => v.lang?.startsWith('fr'));
  if (fr) u.voice = fr;
  u.onend = u.onerror = () => onEnd();
  $('v-voice').textContent = 'voix du navigateur';
  synth.speak(u);
}

let speaking = false;
function setSpeakButton(on) {
  speaking = on;
  $('v-speak').innerHTML = icon(on ? 'plain-square' : 'hunting-horn') + (on ? 'Arrêter' : 'Écouter');
  if (!on) $('v-voice').textContent = '';
}

$('v-speak').addEventListener('click', () => {
  if (speaking) stopSpeaking();
  else if (current) speak(current);
});

setSpeakButton(false);
