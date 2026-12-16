// Shared postcard viewer for places and events, with manual navigation.

import { eraAt } from './eras.js';
import { icon } from './icons.js';
import { cardFor, buildQuiz, isCollected } from './cards.js';
import { YEAR_MAX } from './epochs.js';
import { keepTabIn } from './keyboard.js';
import { comparisonPair } from './comparison.js';
import { mediaLayout } from './media-layout.js';
import { clipPlayer } from './clip.js';

// Event texts can come from the admin panel: escape them before building HTML.
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const thumbOf = (src) => src.replace(/^\/(archives|photos)\//, '/thumbs/');

const $ = (id) => document.getElementById(id);
let current = null;
let gallery = [];
let primary;
let index = 0;
let comparing = false;
let returnFocus = null;

export const isOpen = () => !$('viewer').hidden;

// Set by main.js: returns a function opening the item's collectible card, or null.
let cardHook = () => null;
export const setCardHook = (fn) => { cardHook = fn; };
$('v-card').addEventListener('click', () => current && cardHook(current)?.());

// Photo year as shown to visitors: "vers 1908" when the archive date is approximate.
const yearLabel = (img) => (img.year == null ? ''
  : img.year === YEAR_MAX ? "Aujourd'hui" : `${img.approx ? 'vers ' : ''}${img.year}`);

export function openViewer(item) {
  const opening = !isOpen();
  if (opening) returnFocus = document.activeElement === document.body ? null : document.activeElement;
  current = item;
  index = 0;
  const { main, annexes } = mediaLayout(item);
  primary = main;
  gallery = main ? [main, ...annexes] : annexes;
  // Places with photos from several years get a row of year buttons:
  // the place through time.
  const years = new Set(gallery.map((i) => i.year));
  $('v-strip').hidden = item.kind !== 'place' || years.size < 2;
  $('v-strip').innerHTML = $('v-strip').hidden ? '' : gallery.map((img, i) =>
    `<button data-i="${i}" aria-label="${esc(img.caption ?? (img.video ? 'Vidéo' : 'Photo'))}"${img.video ? ' class="vid"' : ''}>`
    + (img.src ? `<img src="${esc(thumbOf(img.src))}" alt="" loading="lazy">` : '<span class="v-strip-video" aria-hidden="true"></span>')
    + (img.video ? `<i>${icon('play-button')}</i>` : '')
    + `<span>${img.year == null ? '—' : img.year === YEAR_MAX ? 'Auj.' : img.year}</span></button>`).join('');
  $('v-date').textContent = item.date ?? (item.year == null ? '' : Math.floor(item.year));
  $('v-title').textContent = item.title;
  $('v-text').textContent = item.text ?? '';
  const note = item.placeVerified === false ? (item.placeNote ?? 'Position approximative, à vérifier.') : '';
  $('v-note').innerHTML = note ? icon('compass') : '';
  if (note) $('v-note').append(note);
  const v = $('viewer');
  v.setAttribute('aria-label', item.title);
  v.classList.toggle('is-event', item.kind === 'event');
  v.style.setProperty('--ev', item.kind === 'event' ? eraAt(item.year).color : '#a2361f');
  $('v-figure').hidden = !gallery.length;
  const src = item.sources ?? [];
  $('v-sources').innerHTML = src.length
    ? 'Source' + (src.length > 1 ? 's' : '') + ' : ' + src.map((x) =>
      (x.url ? `<a href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.label)}</a>` : esc(x.label))).join(' · ')
    : '';
  // Replay the entrance animation for each new item.
  v.hidden = false;
  v.classList.remove('enter');
  void v.offsetWidth;
  v.classList.add('enter');
  $('v-body').scrollTop = $('v-main').scrollTop = 0;
  $('v-card').hidden = !cardHook(item);
  comparing = false;
  setupFlip(item);
  showImage();
  const focused = document.activeElement;
  const activeModal = focused.closest('[aria-modal=true]:not([hidden])');
  if (!activeModal && (opening || focused === document.body || !focused.getClientRects().length || focused.closest('[inert]'))) {
    $('v-close').focus({ preventScroll: true });
  }
}

// ---------------------------------------------------------------- postcard flip
function setupFlip(item) {
  const v = $('viewer');
  // A new item starts on its front without animating the turn back.
  v.classList.add('instant');
  requestAnimationFrame(() => requestAnimationFrame(() => v.classList.remove('instant')));
  v.classList.remove('collected');
  $('v-postmark').querySelector('b').textContent = Math.floor(item.year ?? gallery[0]?.year ?? '') || '';
  $('v-turn-back').hidden = $('v-figure').hidden;
  const card = cardFor(item);
  const quiz = !!card?.quiz?.length && !isCollected(card.id);
  $('v-quiz').hidden = !quiz;
  v.classList.toggle('has-quiz', quiz);
  v.classList.toggle('collected', !!card && isCollected(card.id));
  $('v-quiz').querySelector('.v-quiz-slot').replaceChildren(...(quiz ? [
    buildQuiz(card, { onSolved: () => v.classList.add('collected') }),
  ] : []));
  flip($('v-figure').hidden);
}

function flip(toBack, focus = false) {
  $('viewer').classList.toggle('flipped', toBack);
  $('v-figure').inert = toBack;
  $('v-body').inert = !toBack;
  if (toBack) video.pause();
  if (focus) {
    const scroll = matchMedia('(min-width: 900px)').matches ? 'v-main' : 'v-flip';
    $(scroll).scrollTop = 0;
    $(toBack ? 'v-title' : 'v-close').focus({ preventScroll: true });
  }
}
$('v-turn').addEventListener('click', () => flip(true, true));
$('v-turn-back').addEventListener('click', () => flip(false, true));

export function closeViewer() {
  if (!isOpen()) return;
  const focused = document.activeElement;
  const restoreFocus = $('viewer').contains(focused) || !focused.getClientRects().length;
  player.clear();
  current = null;
  comparing = false;
  $('viewer').hidden = true;
  stopSpeaking();
  if (restoreFocus) (returnFocus?.getClientRects().length ? returnFocus : $('time')).focus({ preventScroll: true });
  returnFocus = null;
}

// Videos play from their own controls, including the configured excerpts.
const video = $('v-video');
const player = clipPlayer(video);

function showImage() {
  const img = gallery[index];
  if (!img?.video) player.clear();
  $('v-img').hidden = !img || !!img.video;
  $('v-bg').hidden = !img?.src;
  $('v-missing').hidden = !!img;
  $('v-prev').hidden = $('v-next').hidden = gallery.length < 2;
  $('v-count').textContent = gallery.length > 1 ? `${img === primary ? 'Photo principale' : 'Annexe'} · ${index + 1} / ${gallery.length}` : '';
  $('viewer').classList.toggle('has-video', !!img?.video);
  if (img?.video) {
    if (img.src) $('v-bg').src = img.src;
    player.show(img);
  } else if (img) {
    const el = $('v-img');
    el.src = $('v-bg').src = img.src;
    el.alt = img.caption ?? current.title;
  }
  $('v-caption').textContent = img?.caption ?? '';
  $('v-desc').textContent = img?.desc ?? '';
  $('v-stamp').hidden = !img?.src;
  if (img?.src) $('v-stamp').querySelector('img').src = thumbOf(img.src);
  $('v-year').innerHTML = !img ? '' : img.video ? `${icon('film-projector')} ${img.ai ? 'Animation IA' : 'Film'}${img.year != null ? ` · ${yearLabel(img)}` : ''}` : yearLabel(img);
  const strip = $('v-strip');
  [...strip.children].forEach((button, i) => {
    button.classList.toggle('on', i === index);
    if (i === index) button.setAttribute('aria-current', 'true');
    else button.removeAttribute('aria-current');
  });
  if (!strip.hidden) {
    const active = strip.children[index];
    const stripBox = strip.getBoundingClientRect();
    const activeBox = active.getBoundingClientRect();
    if (activeBox.left < stripBox.left) strip.scrollLeft += activeBox.left - stripBox.left;
    if (activeBox.right > stripBox.right) strip.scrollLeft += activeBox.right - stripBox.right;
  }
  const credit = img ? [img.credit, img.cote && `cote ${img.cote}`].filter(Boolean).join(', ') : '';
  $('v-credit').innerHTML = credit
    ? (img.url ? `<a href="${esc(img.url)}" target="_blank" rel="noopener">${esc(credit)}</a>` : esc(credit)) : '';
  const pair = comparisonPair(img);
  $('v-compare-btn').hidden = !pair;
  comparing = comparing && !!pair;
  showCompare(pair);
}

// ---------------------------------------------------------------- avant / après
function showCompare(pair) {
  const box = $('v-compare');
  $('viewer').classList.toggle('comparing', comparing);
  $('v-compare-btn').classList.toggle('on', comparing);
  $('v-compare-btn').setAttribute('aria-pressed', comparing);
  box.hidden = !comparing;
  if (!comparing) return;
  const { before, after } = pair;
  video.pause();
  $('vc-before').src = before.src;
  $('vc-before').alt = before.caption ?? 'Avant';
  $('vc-after').src = after.src;
  $('vc-after').alt = after.caption ?? 'Après';
  $('vc-label-before').textContent = yearLabel(before) || 'Avant';
  $('vc-label-after').textContent = yearLabel(after) || 'Après';
  $('v-caption').textContent = [before.caption, after.caption].filter(Boolean).join(' / ');
  $('v-desc').textContent = 'Faites glisser la poignée pour passer d\u2019une époque à l\u2019autre.';
  const link = (img) => {
    const text = [img.credit, img.cote && `cote ${img.cote}`].filter(Boolean).join(', ');
    return img.url ? `<a href="${esc(img.url)}" target="_blank" rel="noopener">${esc(text)}</a>` : esc(text);
  };
  $('v-credit').innerHTML = `Avant : ${link(before)} · Après : ${link(after)}`;
}

function setSplit(pct) {
  const p = Math.min(100, Math.max(0, pct));
  $('v-compare').style.setProperty('--pos', `${p}%`);
  $('vc-handle').setAttribute('aria-valuenow', Math.round(p));
  $('vc-handle').setAttribute('aria-valuetext', `${Math.round(p)} % de la photo avant`);
}

function toggleCompare() {
  comparing = !comparing;
  showImage();
  if (comparing) setSplit(50);
}
$('v-compare-btn').addEventListener('click', toggleCompare);

// Drag anywhere on the picture (mouse, finger, pen).
const box = $('v-compare');
const fromEvent = (ev) => {
  const r = box.getBoundingClientRect();
  setSplit(((ev.clientX - r.left) / r.width) * 100);
};
box.addEventListener('pointerdown', (ev) => { box.setPointerCapture(ev.pointerId); fromEvent(ev); });
box.addEventListener('pointermove', (ev) => { if (box.hasPointerCapture(ev.pointerId)) fromEvent(ev); });

// The value is the percentage of the before image revealed by the handle.
export const compareSplit = (pct) => comparing && setSplit(pct);

function go(d) {
  const n = gallery.length;
  if (n < 2 || $('viewer').classList.contains('flipped')) return;
  comparing = false;
  index = (index + d + n) % n;
  showImage();
}

$('v-strip').addEventListener('click', (ev) => {
  const i = ev.target.closest('button')?.dataset.i;
  if (i === undefined) return;
  index = Number(i);
  comparing = false;
  showImage();
});
$('v-prev').addEventListener('click', () => go(-1));
$('v-next').addEventListener('click', () => go(1));
$('v-close').addEventListener('click', closeViewer);
$('v-backdrop').addEventListener('click', closeViewer);
export function handleViewerKey(event) {
  const { key } = event;
  const target = event.target instanceof Element ? event.target : document.activeElement;
  if (key === 'Tab') {
    keepTabIn(event, $('viewer'), $('tour'));
    return;
  }
  if (target.closest('video, input, select, textarea, [contenteditable]')) return;
  if (comparing && !$('viewer').classList.contains('flipped')) {
    const now = Number($('vc-handle').getAttribute('aria-valuenow'));
    const positions = { ArrowLeft: now - 5, ArrowRight: now + 5 };
    if (target === $('vc-handle')) {
      Object.assign(positions, { Home: 0, End: 100, ArrowDown: now - 5, ArrowUp: now + 5 });
    }
    if (Object.hasOwn(positions, key)) {
      event.preventDefault();
      event.stopPropagation();
      setSplit(positions[key]);
    }
    return;
  }
  if (key !== 'ArrowLeft' && key !== 'ArrowRight') return;
  event.preventDefault();
  event.stopPropagation();
  go(key === 'ArrowLeft' ? -1 : 1);
}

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
  // audio: false — the text was changed in the admin panel, so the recorded
  // voice no longer matches it: read it with the browser's voice.
  if (item.audio === false) { speakWithBrowserVoice(item, done); return; }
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
