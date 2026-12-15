// One viewer for events and postcards: photos shown as a slow "film"
// (zoom-and-pan slideshow), archive reference, title, date, text, sources
// and narration.

import { eraAt } from './eras.js';

const $ = (id) => document.getElementById(id);
const SLIDE_MS = 7000;
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

let current = null;
let index = 0;
let playing = true;
let slideTimer = null;

export const isOpen = () => !$('viewer').hidden;

export function openViewer(item) {
  current = item;
  index = 0;
  $('v-date').textContent = item.date ?? '';
  $('v-title').textContent = item.title;
  $('v-text').textContent = item.text ?? '';
  $('v-note').textContent = item.placeVerified === false
    ? (item.placeNote ?? 'Position approximative, à vérifier.') : '';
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
  const credit = img ? [img.credit, img.cote && `cote ${img.cote}`].filter(Boolean).join(', ') : '';
  $('v-credit').innerHTML = credit
    ? (img.url ? `<a href="${img.url}" target="_blank" rel="noopener">${credit}</a>` : credit) : '';
  scheduleSlide();
}

function scheduleSlide() {
  clearTimeout(slideTimer);
  $('v-play').textContent = playing ? '⏸' : '▶';
  $('v-play').setAttribute('aria-label', playing ? 'Pause du diaporama' : 'Lire le diaporama');
  if (playing && (current?.images?.length ?? 0) > 1) slideTimer = setTimeout(() => go(1), SLIDE_MS);
}

function go(d) {
  const n = current?.images?.length ?? 0;
  if (n < 2) return;
  index = (index + d + n) % n;
  showImage();
}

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
export function stopSpeaking() {
  window.speechSynthesis?.cancel();
}

// Reads an item aloud in French; onEnd fires when done (or on error).
export function speak(item, onEnd) {
  const synth = window.speechSynthesis;
  if (!synth) return;
  synth.cancel();
  const u = new SpeechSynthesisUtterance(`${item.title}. ${item.date ?? ''}. ${item.text ?? ''}`);
  u.lang = 'fr-FR';
  u.rate = 0.95;
  const fr = synth.getVoices().find((v) => v.lang?.startsWith('fr'));
  if (fr) u.voice = fr;
  u.onend = u.onerror = () => onEnd?.();
  synth.speak(u);
}

$('v-speak').addEventListener('click', () => { if (current) speak(current); });
