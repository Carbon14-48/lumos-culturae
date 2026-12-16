// Collectible postcards with a manually opened verso and an optional quiz.
// Printed cards carry a QR code to /?card=<id>, which opens the card here.

import './cards.css';
import { icon } from './icons.js';
import { loadContent } from './content.js';
import { keepTabIn } from './keyboard.js';
import { clipPlayer } from './clip.js';
import { comparisonPair } from './comparison.js';

const KEY = 'lumos-cards';

let cards = [];
let current = null;
let onShow = () => {};
let cardTrigger = null;
let albumTrigger = null;
const collected = new Set(JSON.parse(localStorage.getItem(KEY) ?? '[]'));
const save = () => localStorage.setItem(KEY, JSON.stringify([...collected]));

export const ready = loadContent().then((d) => {
  cards = d.cards;
  updateCount();
});

// show(target, card): called by "Voir sur la carte"; target is { kind, id }.
export function initCards({ show }) { onShow = show; }
export const cardById = (id) => cards.find((c) => c.id === id);
export const cardFor = (item) => cards.find((c) => c.target?.kind === item.kind && c.target.id === item.id);

// ---------------------------------------------------------------- markup
const el = (tag, cls, html = '') => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  e.innerHTML = html;
  return e;
};

const modal = el('div', 'ui', `
  <div class="pc-scene">
    <div class="pc">
      <div class="pc-face pc-front">
        <img class="pc-photo" alt="" />
        <div class="pc-comparison" hidden>
          <img class="pc-after" alt="" />
          <img class="pc-before" alt="" />
          <span class="pc-before-label">Avant</span><span class="pc-after-label">Après</span>
          <input class="pc-split" type="range" min="0" max="100" value="50" aria-label="Part de la photo avant" />
        </div>
        <video class="pc-video" controls playsinline muted preload="none" hidden></video>
        <span class="pc-year"></span>
        <span class="pc-title"></span>
      </div>
      <div class="pc-face pc-back">
        <div class="pc-text"></div>
        <div class="pc-side">
          <div class="pc-stamp"><img alt="" /></div>
          <div class="pc-postmark"><span>Montbéliard</span><b></b></div>
          <div class="pc-lines"><i></i><i></i><i></i></div>
        </div>
        <div class="pc-seal">${icon('wax-seal')}<span>Collectée</span></div>
      </div>
    </div>
  </div>
  <div class="pc-panel">
    <div class="quiz-slot"></div>
    <div class="pc-actions pc-gallery" hidden>
      <button class="pc-prev" aria-label="Photo précédente">‹</button>
      <span class="pc-photo-count" role="status"></span>
      <button class="pc-next" aria-label="Photo suivante">›</button>
    </div>
    <div class="pc-actions pc-media-actions" hidden>
      <button class="pc-watch" aria-pressed="false">${icon('film-projector')} Vidéo</button>
      <button class="pc-compare" aria-pressed="false">${icon('hourglass')} Avant / Après</button>
    </div>
    <div class="pc-actions">
      <button class="pc-flip">${icon('vertical-flip')} Lire le verso</button>
      <button class="pc-collect" hidden>${icon('wax-seal')} Ajouter à ma collection</button>
      <button class="pc-go">${icon('treasure-map')} Voir sur la carte</button>
      <button class="pc-album">${icon('card-pick')} Ma collection</button>
    </div>
  </div>
  <button class="pc-close" aria-label="Fermer">${icon('cancel')}</button>`);
modal.id = 'card-modal';
modal.hidden = true;
modal.setAttribute('role', 'dialog');
modal.setAttribute('aria-modal', 'true');

const album = el('div', 'ui', `
  <div class="album-box">
    <header>
      <h2 id="album-title">${icon('card-pick')} Ma collection</h2>
      <p class="album-count"></p>
      <button class="pc-close" aria-label="Fermer">${icon('cancel')}</button>
    </header>
    <p class="album-help">Ouvrez une carte pour lire son verso et l’ajouter à votre collection.</p>
    <div class="album-grid"></div>
    <footer><a href="/print.html" target="_blank" rel="noopener">${icon('tied-scroll')} Imprimer les cartes</a>
      <button class="album-reset">Tout recommencer</button></footer>
  </div>`);
album.id = 'album';
album.hidden = true;
album.setAttribute('role', 'dialog');
album.setAttribute('aria-modal', 'true');
album.setAttribute('aria-labelledby', 'album-title');
document.body.append(modal, album);

const $m = (s) => modal.querySelector(s);
const cardVideo = $m('.pc-video');
const player = clipPlayer(cardVideo);
let mediaMode = 'photo';
let gallery = [];
let photoIndex = 0;

// ---------------------------------------------------------------- one card
// opts.q: index of the question to ask (the printed card shows question 0).
export function openCard(id, opts = {}) {
  const c = cardById(id);
  if (!c) return;
  if (modal.hidden) cardTrigger = document.activeElement;
  current = c;
  album.hidden = true;
  modal.hidden = false;
  $m('.pc-go').hidden = !c.place && !c.target;
  modal.setAttribute('aria-label', c.title);
  gallery = [c.media, ...(c.annexes ?? [])];
  photoIndex = 0;
  $m('.pc-stamp img').src = c.media.src;
  $m('.pc-title').textContent = c.title;
  $m('.pc-year').textContent = c.year;
  $m('.pc-postmark b').textContent = c.year;
  $m('.pc-text').replaceChildren(...c.back.split('\n\n').map((text) => {
    const p = el('p');
    p.textContent = text;
    return p;
  }));
  const got = collected.has(c.id);
  modal.classList.toggle('got', got);
  flipCard(false);
  selectPhoto(0);
  const hasQuiz = !!c.quiz?.length;
  $m('.pc-collect').hidden = got || hasQuiz;
  $m('.quiz-slot').replaceChildren(...(hasQuiz && (!got || opts.q !== undefined) ? [buildQuiz(c, {
    q: opts.q,
    onSolved: () => modal.classList.add('got'),
  })] : []));
  $m('.pc-flip').focus();
}

function flipCard(back) {
  modal.classList.toggle('flipped', back);
  $m('.pc-front').inert = back;
  $m('.pc-back').inert = !back;
  $m('.pc-gallery').hidden = back || gallery.length < 2;
  if (back) showMedia('photo');
  $m('.pc-flip').innerHTML = icon('vertical-flip');
  $m('.pc-flip').append(back ? ' Revoir le recto' : ' Lire le verso');
}

function selectPhoto(offset) {
  photoIndex = (photoIndex + offset + gallery.length) % gallery.length;
  const image = gallery[photoIndex];
  if (image.src) $m('.pc-photo').src = image.src;
  else $m('.pc-photo').removeAttribute('src');
  $m('.pc-photo').alt = image.caption ?? current.title;
  $m('.pc-year').textContent = image.year ?? (photoIndex === 0 ? current.year : '');
  $m('.pc-year').hidden = !$m('.pc-year').textContent;
  $m('.pc-photo-count').textContent = `${photoIndex === 0 ? 'Photo principale' : 'Annexe'} · ${photoIndex + 1} / ${gallery.length}`;
  const pair = comparisonPair(image);
  $m('.pc-watch').hidden = !image.video;
  $m('.pc-compare').hidden = !pair;
  $m('.pc-media-actions').hidden = !image.video && !pair;
  if (pair) {
    $m('.pc-before').src = image.src;
    $m('.pc-before').alt = image.caption || 'Avant';
    $m('.pc-after').src = pair.after.src;
    $m('.pc-after').alt = pair.after.caption || 'Après';
    $m('.pc-before-label').textContent = image.year ?? 'Avant';
    $m('.pc-after-label').textContent = pair.after.year ?? 'Après';
    $m('.pc-split').value = 50;
    resizeComparison();
  }
  showMedia('photo');
}

$m('.pc-prev').addEventListener('click', () => selectPhoto(-1));
$m('.pc-next').addEventListener('click', () => selectPhoto(1));

function resizeComparison() {
  $m('.pc-comparison').style.setProperty('--pos', `${$m('.pc-split').value}%`);
}

function showMedia(mode) {
  mediaMode = mode;
  modal.dataset.media = mode;
  $m('.pc-photo').hidden = mode !== 'photo' || !gallery[photoIndex]?.src;
  $m('.pc-comparison').hidden = mode !== 'compare';
  $m('.pc-watch').setAttribute('aria-pressed', mode === 'video');
  $m('.pc-compare').setAttribute('aria-pressed', mode === 'compare');
  if (mode === 'video') {
    player.show(gallery[photoIndex]);
    cardVideo.play().catch(() => {});
  } else player.clear();
}

$m('.pc-split').addEventListener('input', resizeComparison);
for (const [mode, selector] of [['video', '.pc-watch'], ['compare', '.pc-compare']]) {
  $m(selector).addEventListener('click', () => {
    flipCard(false);
    showMedia(mediaMode === mode ? 'photo' : mode);
  });
}
// A quiz block for one card (also used by the map viewer). opts.q picks the
// question; onSolved runs once the right (or an open) answer is given and the
// card is collected.
export function buildQuiz(card, { q, onSolved } = {}) {
  const quiz = card.quiz[q ?? Math.floor(Math.random() * card.quiz.length)] ?? card.quiz[0];
  const box = el('div', 'quiz', `<p class="quiz-intro"></p><p class="quiz-q"></p>
    <div class="quiz-choices"></div><p class="quiz-feedback" aria-live="polite"></p>`);
  const $q = (sel) => box.querySelector(sel);
  $q('.quiz-intro').textContent = quiz.intro ?? '';
  $q('.quiz-q').textContent = quiz.question;
  const open = quiz.answer == null;
  $q('.quiz-choices').replaceChildren(...quiz.choices.map((text, i) => {
    const b = el('button', '', `<span>${'ABCDEFGH'[i]}</span>`);
    b.append(text);
    b.addEventListener('click', () => {
      if (!open && i !== quiz.answer) {
        b.classList.remove('wrong');
        void b.offsetWidth;
        b.classList.add('wrong');
        b.disabled = true;
        $q('.quiz-feedback').textContent = 'Pas tout à fait… essayez encore !';
        return;
      }
      for (const x of $q('.quiz-choices').children) x.disabled = true;
      b.classList.add('right');
      $q('.quiz-feedback').textContent = `${open ? 'Carte collectée.' : 'Bravo !'} ${quiz.explain ?? ''}`.trim();
      collect(card.id);
      onSolved?.();
    });
    return b;
  }));
  return box;
}

export const isCollected = (id) => collected.has(id);
function collect(id) {
  collected.add(id);
  save();
  updateCount();
}

function closeCard(restore = true) {
  const id = current?.id;
  const trigger = cardTrigger;
  modal.hidden = true;
  player.clear();
  current = null;
  cardTrigger = null;
  if (!restore) return;
  if (album.contains(trigger)) showAlbum(albumTrigger, id);
  else (trigger?.getClientRects().length ? trigger : document.getElementById('btn-album')).focus({ preventScroll: true });
}

$m('.pc-flip').addEventListener('click', () => flipCard(!modal.classList.contains('flipped')));
$m('.pc-collect').addEventListener('click', () => {
  collect(current.id);
  modal.classList.add('got');
  $m('.pc-collect').hidden = true;
  $m('.pc-flip').focus();
});
$m('.pc-go').addEventListener('click', () => { const c = current; closeCard(false); onShow(c.target, c); });
$m('.pc-album').addEventListener('click', () => {
  const origin = album.contains(cardTrigger) ? albumTrigger : cardTrigger;
  const id = current.id;
  closeCard(false);
  showAlbum(origin, id);
});
$m('.pc-close').addEventListener('click', () => closeCard());
modal.addEventListener('click', (ev) => { if (ev.target === modal) closeCard(); });

// ---------------------------------------------------------------- album
function showAlbum(origin, cardId) {
  albumTrigger = origin;
  album.querySelector('.album-grid').replaceChildren(...cards.map((c) => {
    const got = collected.has(c.id);
    const b = el('button', got ? 'got' : '', `<img alt="" loading="lazy" />
      <span class="t"></span><span class="y">${c.year}</span>
      <span class="lock">${icon(got ? 'wax-seal' : 'post-stamp')}${got ? 'Collectée' : 'À découvrir'}</span>`);
    b.querySelector('img').src = c.media.src;
    b.dataset.cardId = c.id;
    b.querySelector('.t').textContent = c.title;
    b.addEventListener('click', () => openCard(c.id));
    return b;
  }));
  updateCount();
  album.hidden = false;
  const previous = [...album.querySelectorAll('[data-card-id]')].find((button) => button.dataset.cardId === cardId);
  (previous ?? album.querySelector('.pc-close')).focus();
}

function updateCount() {
  const text = `${cards.filter((card) => collected.has(card.id)).length} / ${cards.length}`;
  album.querySelector('.album-count').textContent = `${text} cartes`;
  const btn = document.getElementById('btn-album');
  if (btn) btn.querySelector('span').textContent = `Collection ${text}`;
}

function closeAlbum() {
  album.hidden = true;
  (albumTrigger?.getClientRects().length ? albumTrigger : document.getElementById('btn-album')).focus({ preventScroll: true });
  albumTrigger = null;
}

album.querySelector('.pc-close').addEventListener('click', closeAlbum);
album.addEventListener('click', (ev) => { if (ev.target === album) closeAlbum(); });
album.querySelector('.album-reset').addEventListener('click', () => {
  if (!confirm('Effacer toutes les cartes collectées sur cet appareil ?')) return;
  collected.clear();
  save();
  showAlbum(albumTrigger);
});
document.getElementById('btn-album')?.addEventListener('click', (event) => showAlbum(event.currentTarget));

export function handleCardsKey(event) {
  const panel = !modal.hidden ? modal : !album.hidden ? album : null;
  if (!panel) return false;
  if (event.key === 'Tab') keepTabIn(event, panel);
  if (panel === modal && gallery.length > 1 && !modal.classList.contains('flipped')
      && !document.activeElement?.closest('input, video') && ['ArrowLeft', 'ArrowRight'].includes(event.key)) {
    event.preventDefault();
    selectPhoto(event.key === 'ArrowLeft' ? -1 : 1);
  }
  if (event.key === 'Escape' && !event.repeat) {
    event.preventDefault();
    if (panel === modal) closeCard();
    else closeAlbum();
  }
  return true;
}
