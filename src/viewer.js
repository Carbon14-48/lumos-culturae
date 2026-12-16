import { icon } from './icons.js';
import { addCollected, buildQuiz, isCollected } from './cards.js';
import { keepTabIn } from './keyboard.js';
import { comparisonPair } from './comparison.js';
import { mediaLayout } from './media-layout.js';
import { hasQuiz, readDescription, splitSpoilers } from './memory-description.js';
import { clipPlayer } from './clip.js';
import './memory.css';

const $ = (id) => document.getElementById(id);
const viewer = $('viewer');
const figure = $('v-figure');
const galleryDialog = $('v-gallery');
const fullscreenDialog = $('v-fullscreen');
let current = null;
let annexes = [];
let annexIndex = 0;
let returnFocus;
let fullscreenMedia = null;
let wasFullscreen = false;
let showOnMap;

export const isOpen = () => !viewer.hidden;
export const viewerOverlayOpen = () => galleryDialog.open || fullscreenDialog.open;
export const setMemoryMapHook = (show) => { showOnMap = show; };

function yearLabel(media) {
  return Number.isFinite(media?.year) ? String(Math.floor(media.year)) : '';
}

const spoilersLocked = (memory) => hasQuiz(memory) && !isCollected(memory);

export function narrationText(memory) {
  return readDescription(memory.text, spoilersLocked(memory) ? 'passage masqué' : null);
}

function renderDescription(memory) {
  const parts = splitSpoilers(memory.text);
  const masked = parts.length > 1 && spoilersLocked(memory);
  $('v-text').replaceChildren(...parts.map((part, index) => {
    if (!masked || index % 2 === 0) return part;
    const mask = document.createElement('span');
    mask.className = 'memory-spoiler';
    mask.setAttribute('role', 'img');
    mask.setAttribute('aria-label', 'Passage masqué');
    return mask;
  }));
  $('v-spoiler-help').hidden = !masked;
}

function sourceLink(text, url) {
  if (!url) return text;
  const link = document.createElement('a');
  link.href = url;
  link.target = '_blank';
  link.rel = 'noopener';
  link.textContent = text;
  return link;
}

function renderSources(memory, media) {
  const sources = [...(memory.sources ?? [])];
  for (const image of media.filter(Boolean).flatMap((item) => [item, comparisonPair(item)?.after])) {
    if (!image) continue;
    const label = [image.credit, image.cote && 'cote ' + image.cote].filter(Boolean).join(', ');
    if (label || image.url) sources.push({ label: label || 'Archive', url: image.url });
  }
  $('v-sources').replaceChildren();
  const shown = new Set();
  for (const { label, url } of sources) {
    const key = JSON.stringify([label, url]);
    if (shown.has(key)) continue;
    $('v-sources').append(shown.size ? ' · ' : 'Sources · ', sourceLink(label, url));
    shown.add(key);
  }
}

function createMediaStage(stage, compareButton, fullscreenButton) {
  const photo = stage.querySelector('.memory-photo');
  const video = stage.querySelector('.memory-video');
  const play = stage.querySelector('.memory-play');
  const year = stage.querySelector('.memory-year');
  const title = stage.querySelector('#v-front-title');
  const comparison = stage.querySelector('.memory-comparison');
  const handle = comparison.querySelector('.memory-split');
  let image;
  let pair;
  let comparing = false;
  const player = clipPlayer(video, stopVideo);

  function render() {
    photo.hidden = !image?.src || comparing || !video.hidden;
    play.hidden = !image?.video || !video.hidden || comparing;
    year.hidden = !video.hidden || comparing;
    if (title) title.hidden = year.hidden;
    compareButton.hidden = !pair;
    compareButton.setAttribute('aria-pressed', String(comparing));
    fullscreenButton.hidden = !image?.src && !image?.video;
    comparison.hidden = !comparing;
  }

  function show(media, memory) {
    player.clear();
    image = media;
    pair = comparisonPair(image);
    comparing = false;
    if (image?.src) {
      photo.src = image.src;
      photo.alt = image.caption || memory.title;
    } else photo.removeAttribute('src');
    year.textContent = yearLabel(image) || yearLabel(memory);
    if (title) title.textContent = memory.title;
    render();
  }

  function stopVideo() {
    if (video.hidden) return;
    const focus = document.activeElement === video;
    player.clear();
    render();
    if (focus && !play.hidden && play.getClientRects().length) play.focus({ preventScroll: true });
  }

  function setSplit(value) {
    const percent = Math.max(0, Math.min(100, value));
    comparison.style.setProperty('--pos', percent + '%');
    handle.setAttribute('aria-valuenow', Math.round(percent));
    handle.setAttribute('aria-valuetext', Math.round(percent) + ' % de la photo avant');
  }

  play.onclick = () => {
    player.play(image);
    render();
    video.focus({ preventScroll: true });
  };
  compareButton.onclick = () => {
    player.clear();
    comparing = !comparing;
    if (comparing) {
      for (const [name, media, label] of [['before', pair.before, 'Avant'], ['after', pair.after, 'Après']]) {
        const side = comparison.querySelector('.memory-' + name);
        side.src = media.src;
        side.alt = media.caption || label;
        comparison.querySelector('.memory-' + name + '-year').textContent = yearLabel(media) || label;
      }
      setSplit(50);
    }
    render();
  };
  fullscreenButton.onclick = () => openFullscreen(stage, fullscreenButton);

  const splitAt = (event) => {
    const bounds = comparison.getBoundingClientRect();
    setSplit((event.clientX - bounds.left) / bounds.width * 100);
  };
  comparison.addEventListener('pointerdown', (event) => {
    comparison.setPointerCapture(event.pointerId);
    splitAt(event);
  });
  comparison.addEventListener('pointermove', (event) => {
    if (comparison.hasPointerCapture(event.pointerId)) splitAt(event);
  });

  function handleKey(event, target) {
    if (!comparing || (target !== compareButton && !comparison.contains(target))) return false;
    const now = Number(handle.getAttribute('aria-valuenow'));
    const keys = { ArrowLeft: now - 5, ArrowRight: now + 5, Home: 0, End: 100 };
    if (!Object.hasOwn(keys, event.key)) return false;
    event.preventDefault();
    setSplit(keys[event.key]);
    return true;
  }

  return { show, stopVideo, handleKey, split: (value) => { if (comparing) setSplit(value); } };
}

const mainStage = $('v-stage');
const annexStage = mainStage.cloneNode(true);
annexStage.removeAttribute('id');
annexStage.querySelector('#v-front-title').remove();
annexStage.querySelectorAll('[id]').forEach((element) => element.removeAttribute('id'));
$('v-gallery-media').append(annexStage);

const frontMedia = createMediaStage(mainStage, $('v-compare-btn'), $('v-fullscreen-btn'));
const galleryCompare = $('gallery-compare');
const galleryMedia = createMediaStage(annexStage, galleryCompare, $('gallery-fullscreen'));

export function openViewer(memory, { question } = {}) {
  if (!memory) return;
  if (!isOpen()) returnFocus = document.activeElement;
  closeMediaDialogs();
  current = memory;
  const { main, annexes: images } = mediaLayout(memory);
  annexes = images;
  const cover = main ?? annexes[0];
  $('v-date').textContent = memory.date ?? yearLabel(memory);
  $('v-title').textContent = memory.title;
  renderDescription(memory);
  const note = memory.placeVerified === false ? (memory.placeNote ?? 'Position approximative, à vérifier.') : '';
  $('v-note').innerHTML = note ? icon('compass') : '';
  if (note) $('v-note').append(note);
  renderSources(memory, [main, ...annexes]);
  viewer.setAttribute('aria-label', memory.title);
  $('v-stamp').hidden = !cover?.src;
  if (cover?.src) $('v-stamp').querySelector('img').src = cover.src;
  $('v-postmark').querySelector('b').textContent = yearLabel(memory) || yearLabel(cover);
  figure.hidden = !cover;
  $('v-turn-back').hidden = figure.hidden;
  $('v-annexes').hidden = !annexes.length;
  $('v-map').hidden = !memory.place;
  $('v-speak').hidden = !memory.text;
  const collected = isCollected(memory);
  const quizAvailable = hasQuiz(memory);
  const showQuiz = quizAvailable && (!collected || question !== undefined);
  $('v-quiz').replaceChildren(...(showQuiz ? [buildQuiz(memory, question, updateCollection)] : []));
  $('v-quiz').hidden = !showQuiz;
  $('v-collect').hidden = collected || quizAvailable;
  $('v-seal').hidden = !collected;
  viewer.hidden = false;
  viewer.classList.add('instant');
  frontMedia.show(cover, memory);
  flip(figure.hidden);
  requestAnimationFrame(() => requestAnimationFrame(() => viewer.classList.remove('instant')));
  if (!document.activeElement?.closest('dialog[open]')) $('v-close').focus({ preventScroll: true });
}

function flip(back, focus = false) {
  viewer.classList.toggle('flipped', back);
  $('v-actions').hidden = back;
  $('v-story-actions').hidden = !back;
  figure.inert = back;
  $('v-body').inert = !back;
  if (back) frontMedia.stopVideo();
  $('v-main').scrollTop = 0;
  if (focus) $(back ? 'v-title' : 'v-turn').focus({ preventScroll: true });
}
$('v-turn').onclick = () => flip(true, true);
$('v-turn-back').onclick = () => flip(false, true);

function updateCollection() {
  addCollected(current);
  renderDescription(current);
  $('v-collect').hidden = true;
  $('v-seal').hidden = false;
}
$('v-collect').onclick = () => {
  updateCollection();
  $(figure.hidden ? 'v-title' : 'v-turn-back').focus();
};
$('v-map').onclick = () => {
  const memory = current;
  closeViewer();
  showOnMap?.(memory);
};

export function closeViewer() {
  if (!isOpen()) return;
  closeMediaDialogs();
  frontMedia.stopVideo();
  stopSpeaking();
  viewer.hidden = true;
  current = null;
  if (!document.activeElement?.getClientRects().length || viewer.contains(document.activeElement)) {
    (returnFocus?.getClientRects().length ? returnFocus : $('time')).focus({ preventScroll: true });
  }
  returnFocus = null;
}

function showAnnex(index) {
  annexIndex = (index + annexes.length) % annexes.length;
  galleryMedia.show(annexes[annexIndex], current);
  $('gallery-count').textContent = (annexIndex + 1) + ' / ' + annexes.length;
}

$('v-annexes').onclick = () => {
  frontMedia.stopVideo();
  $('gallery-previous').hidden = $('gallery-next').hidden = annexes.length < 2;
  showAnnex(0);
  galleryDialog.showModal();
};
$('gallery-previous').onclick = () => showAnnex(annexIndex - 1);
$('gallery-next').onclick = () => showAnnex(annexIndex + 1);
$('v-gallery-close').onclick = () => galleryDialog.close();
galleryDialog.addEventListener('close', () => {
  if (!galleryDialog.open) galleryMedia.stopVideo();
});

function openFullscreen(stage, trigger) {
  fullscreenMedia = { stage, parent: stage.parentElement, trigger };
  fullscreenDialog.prepend(stage);
  if (stage === annexStage) fullscreenDialog.append(galleryCompare);
  fullscreenDialog.showModal();
  fullscreenDialog.requestFullscreen?.().catch(() => { /* The dialog covers the viewport. */ });
}
$('v-fullscreen-close').onclick = () => fullscreenDialog.close();

function restoreFullscreen(focus = true) {
  if (!fullscreenMedia) return;
  const { stage, parent, trigger } = fullscreenMedia;
  fullscreenMedia = null;
  wasFullscreen = false;
  parent.prepend(stage);
  if (stage === annexStage) trigger.before(galleryCompare);
  if (document.fullscreenElement === fullscreenDialog) document.exitFullscreen().catch(() => {});
  if (focus && trigger.getClientRects().length) trigger.focus({ preventScroll: true });
}
fullscreenDialog.addEventListener('close', () => {
  if (!fullscreenDialog.open) restoreFullscreen();
});
document.addEventListener('fullscreenchange', () => {
  if (document.fullscreenElement === fullscreenDialog) wasFullscreen = true;
  else if (wasFullscreen && fullscreenDialog.open) fullscreenDialog.close();
});

function closeMediaDialogs() {
  if (fullscreenDialog.open) fullscreenDialog.close();
  restoreFullscreen(false);
  if (galleryDialog.open) galleryDialog.close();
  galleryMedia.stopVideo();
}

export const compareSplit = (value) => (galleryDialog.open ? galleryMedia : frontMedia).split(value);
$('v-close').onclick = closeViewer;
$('v-backdrop').onclick = closeViewer;
viewer.addEventListener('click', (event) => { if (event.target === viewer) closeViewer(); });

export function handleViewerKey(event) {
  if (event.key === 'Tab' && !viewerOverlayOpen()) keepTabIn(event, viewer, $('tour'));
  const target = event.target instanceof Element ? event.target : document.activeElement;
  const media = galleryDialog.open ? galleryMedia : frontMedia;
  if (media.handleKey(event, target) || !galleryDialog.open || annexes.length < 2) return;
  if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
    event.preventDefault();
    showAnnex(annexIndex + (event.key === 'ArrowLeft' ? -1 : 1));
  }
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
  const text = narrationText(item);
  const narration = { ...item, text };
  // Recordings can include a passage that is still locked or use an older version of the text.
  if (item.audio === false || (spoilersLocked(item) && text !== (item.text ?? ''))) {
    speakWithBrowserVoice(narration, done);
    return;
  }
  const voiceId = item.voiceId ?? item.id;
  const a = new Audio(`/audio/${voiceId}.mp3`);
  audio = a;
  let fellBack = false;
  const fallback = () => {
    if (audio !== a || fellBack) return;
    fellBack = true;
    audio = null;
    speakWithBrowserVoice(narration, done);
  };
  a.onerror = fallback;
  a.onended = () => { if (audio === a) { audio = null; done(); } };
  a.onloadedmetadata = () => {
    if (audio !== a) return;
    opts.onAudio?.(a.duration);
    loadGenerated().then((g) => {
      if (audio === a) $('v-voice').textContent = g[voiceId] ? 'voix de synthèse' : 'voix enregistrée';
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
