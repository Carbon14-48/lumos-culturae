// One viewer for events and postcards: photos shown as a slow "film"
// (zoom-and-pan slideshow), archive reference, title, date, text, sources
// and narration.

import { eraAt } from './eras.js';
import { icon } from './icons.js';
import { cardFor, buildQuiz, isCollected } from './cards.js';

// Event texts can come from the admin panel: escape them before building HTML.
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const thumbOf = (src) => src.replace(/^\/(archives|photos)\//, '/thumbs/');

const $ = (id) => document.getElementById(id);
const SLIDE_MS = 7000;
const FRONT_MS = 4500;        // photo side shown this long before the card turns over
const SOLVED_FLIP_MS = 1400;  // after a right answer, time to read "Bravo !"
const VIDEO_FRONT_MAX_MS = 16000;
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

let current = null;
let index = 0;
let playing = true;
let slideTimer = null;
let comparing = false;
let flipTimer = null;
let flipWhenClipEnds = false;

// Today's photo of a place (the Wikimedia ones live in /photos/).
const modernOf = (item) => (item?.images ?? []).find((i) => i.src.startsWith('/photos/'));
const isOld = (img) => img && !img.video && !img.src.startsWith('/photos/') && img.year != null;

export const isOpen = () => !$('viewer').hidden;

// Set by main.js: returns a function opening the item's collectible card, or null.
let cardHook = () => null;
export const setCardHook = (fn) => { cardHook = fn; };
$('v-card').addEventListener('click', () => current && cardHook(current)?.());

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
    `<button data-i="${i}" aria-label="${esc(img.caption)}"${img.video ? ' class="vid"' : ''}><img src="${esc(thumbOf(img.src))}" alt="" loading="lazy">`
    + (img.video ? `<i>${icon('play-button')}</i>` : '')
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
      (x.url ? `<a href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.label)}</a>` : esc(x.label))).join(' · ')
    : '';
  // Replay the entrance animation for each new item.
  v.hidden = false;
  v.classList.remove('enter');
  void v.offsetWidth;
  v.classList.add('enter');
  $('v-body').scrollTop = 0;
  $('v-card').hidden = !cardHook(item);
  comparing = false;
  setupFlip(item);
  showImage();
}

// ---------------------------------------------------------------- postcard flip
// Front: the photos. Back: the story, like the back of a postcard. With a quiz,
// the card turns over once it's answered; otherwise after FRONT_MS (or when the
// first film ends).
function setupFlip(item) {
  clearTimeout(flipTimer);
  flipWhenClipEnds = false;
  const v = $('viewer');
  // A new item starts on its front without animating the turn back.
  v.classList.add('instant');
  requestAnimationFrame(() => requestAnimationFrame(() => v.classList.remove('instant')));
  v.classList.remove('flipped', 'just-won', 'has-quiz');
  $('v-postmark').querySelector('b').textContent = Math.floor(item.year ?? item.images?.[0]?.year ?? '') || '';
  $('v-stamp').hidden = !item.images?.length;
  if ($('v-figure').hidden) { v.classList.add('flipped'); return; }
  const card = cardFor(item);
  const quiz = card && !isCollected(card.id);
  $('v-quiz').hidden = !quiz;
  v.classList.toggle('has-quiz', !!quiz);
  if (quiz) {
    $('v-quiz').querySelector('.v-quiz-slot').replaceChildren(buildQuiz(card, {
      onSolved: () => {
        flipTimer = setTimeout(() => {
          if (current !== item) return;
          v.classList.add('just-won');
          flip(true);
        }, SOLVED_FLIP_MS);
      },
    }));
    return;
  }
  const first = (item.images ?? [])[index];
  if (first?.video) {
    flipWhenClipEnds = true;
    flipTimer = setTimeout(() => flip(true), VIDEO_FRONT_MAX_MS);
  } else {
    flipTimer = setTimeout(() => flip(true), FRONT_MS);
  }
}

function flip(toBack) {
  clearTimeout(flipTimer);
  flipWhenClipEnds = false;
  const v = $('viewer');
  if (!current || v.classList.contains('flipped') === toBack) return;
  v.classList.toggle('flipped', toBack);
  if (toBack) {
    // The story side: stop the film and the slideshow behind it.
    v.classList.remove('has-quiz');
    $('v-quiz').hidden = true;
    clearTimeout(slideTimer);
    video.pause();
  } else {
    v.classList.remove('just-won');
    showImage();
  }
}
$('v-turn').addEventListener('click', () => flip(true));
$('v-turn-back').addEventListener('click', () => flip(false));
$('v-skip').addEventListener('click', () => flip(true));

export function closeViewer() {
  clearTimeout(flipTimer);
  stopVideo();
  current = null;
  comparing = false;
  clearTimeout(slideTimer);
  $('viewer').hidden = true;
  stopSpeaking();
}

// Videos: archive films (an excerpt, start → end in seconds) or short clips
// played `repeat` times. Then the slideshow moves on.
const video = $('v-video');
let clipEnd = Infinity;
let clipStart = 0;
let plays = 1;
function stopVideo() {
  video.pause();
  video.removeAttribute('src');
  video.load();
  video.hidden = true;
}
function showVideo(img) {
  const { src, start = 0, end = Infinity, repeat = 1 } = img.video;
  clipEnd = end;
  clipStart = start;
  plays = repeat;
  video.hidden = false;
  video.poster = img.src;
  video.src = src;
  video.preload = 'metadata';
  video.addEventListener('loadedmetadata', () => { video.currentTime = start; }, { once: true });
  // Starts muted (the narration may be speaking); the controls unmute it.
  if (!reducedMotion) video.play().catch(() => {});
}
function clipDone() {
  if (plays <= 0) return;   // already finished (a late timeupdate)
  if (--plays > 0) { video.currentTime = clipStart; video.play().catch(() => {}); return; }
  video.pause();
  if (flipWhenClipEnds) { flip(true); return; }
  if (playing && (current?.images?.length ?? 0) > 1) go(1);
}
video.addEventListener('timeupdate', () => { if (video.currentTime >= clipEnd) clipDone(); });
video.addEventListener('ended', clipDone);

function showImage() {
  const imgs = current.images ?? [];
  const img = imgs[index];
  if (!img?.video) stopVideo();
  $('v-img').hidden = !img || !!img.video;
  $('v-bg').hidden = !img;
  $('v-missing').hidden = !!img;
  $('v-prev').hidden = $('v-next').hidden = $('v-play').hidden = imgs.length < 2;
  $('v-count').textContent = imgs.length > 1 ? `${index + 1} / ${imgs.length}` : '';
  $('viewer').classList.toggle('has-video', !!img?.video);
  if (img?.video) {
    $('v-bg').src = img.src;
    showVideo(img);
  } else if (img) {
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
  if (img) $('v-stamp').querySelector('img').src = thumbOf(img.src);
  $('v-year').innerHTML = !img ? '' : img.video ? `${icon('film-projector')} ${img.ai ? 'Animation IA' : 'Film'}${img.year != null ? ` · ${yearLabel(img)}` : ''}` : yearLabel(img);
  [...$('v-strip').children].forEach((b, i) => b.classList.toggle('on', i === index));
  $('v-strip').querySelector('.on')?.scrollIntoView({ block: 'nearest', inline: 'center' });
  const credit = img ? [img.credit, img.cote && `cote ${img.cote}`].filter(Boolean).join(', ') : '';
  $('v-credit').innerHTML = credit
    ? (img.url ? `<a href="${esc(img.url)}" target="_blank" rel="noopener">${esc(credit)}</a>` : esc(credit)) : '';
  // Avant / Après is offered on places that have a photo of today.
  $('v-compare-btn').hidden = current.kind !== 'place' || !modernOf(current)
    || !imgs.some(isOld);
  showCompare();
  scheduleSlide();
}

// ---------------------------------------------------------------- avant / après
function showCompare() {
  const box = $('v-compare');
  $('viewer').classList.toggle('comparing', comparing);
  $('v-compare-btn').classList.toggle('on', comparing);
  box.hidden = !comparing;
  if (!comparing) return;
  const imgs = current.images;
  // Before: the photo being viewed if it's an old one, else the oldest.
  const before = isOld(imgs[index]) ? imgs[index] : imgs.find(isOld);
  const after = modernOf(current);
  $('vc-before').src = before.src;
  $('vc-after').src = after.src;
  $('vc-label-before').textContent = yearLabel(before);
  $('v-caption').textContent = `${before.caption} — ${yearLabel(before)} / aujourd'hui`;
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
}

function toggleCompare() {
  comparing = !comparing;
  if (comparing) {
    playing = false;
    clearTimeout(slideTimer);
    // If today's photo is showing, compare the oldest postcard instead.
    if (!isOld(current.images[index])) index = current.images.findIndex(isOld);
  }
  showImage();
  if (comparing) {
    // The handle sweeps across once, so visitors see what it does.
    if (reducedMotion) { setSplit(50); return; }
    const t0 = performance.now();
    const sweep = (now) => {
      // 100 % (all old) → 15 % (almost all today) → 50 %, eased.
      const k = Math.min(1, (now - t0) / 1800);
      const ease = (x) => 1 - (1 - x) ** 3;
      setSplit(k < 0.5 ? 100 - 85 * ease(k / 0.5) : 15 + 35 * ease((k - 0.5) / 0.5));
      if (k < 1 && comparing) requestAnimationFrame(sweep);
    };
    requestAnimationFrame(sweep);
  }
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
$('vc-handle').addEventListener('keydown', (ev) => {
  const now = Number($('vc-handle').getAttribute('aria-valuenow') ?? 50);
  if (ev.key === 'ArrowLeft') { setSplit(now - 5); ev.preventDefault(); ev.stopPropagation(); }
  if (ev.key === 'ArrowRight') { setSplit(now + 5); ev.preventDefault(); ev.stopPropagation(); }
});

// For the hand control and tests: 0 = all before, 100 = all after.
export const compareSplit = (pct) => comparing && setSplit(pct);

function scheduleSlide() {
  clearTimeout(slideTimer);
  $('v-play').innerHTML = icon(playing ? 'pause-button' : 'play-button');
  $('v-play').setAttribute('aria-label', playing ? 'Pause du diaporama' : 'Lire le diaporama');
  // A film moves on by itself when its excerpt ends (see timeupdate).
  if (current?.images?.[index]?.video) return;
  if ($('viewer').classList.contains('flipped')) return;
  if (playing && !comparing && (current?.images?.length ?? 0) > 1) slideTimer = setTimeout(() => go(1), SLIDE_MS);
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
  // In Avant / Après, picking a year compares that year with today.
  if (comparing && !isOld(current.images[index])) comparing = false;
  showImage();
});
$('v-prev').addEventListener('click', () => { comparing = false; go(-1); });
$('v-next').addEventListener('click', () => { comparing = false; go(1); });
$('v-play').addEventListener('click', () => { playing = !playing; scheduleSlide(); });
$('v-close').addEventListener('click', closeViewer);
$('v-backdrop').addEventListener('click', closeViewer);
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
