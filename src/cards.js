// Collectible postcards: answer a one-question quiz to turn the card over,
// read its story on the back, and keep it in the album (saved in the browser).
// Printed cards carry a QR code to /?card=<id>, which opens the card here.

import './cards.css';
import { icon } from './icons.js';
import { loadContent } from './content.js';

const KEY = 'lumos-cards';

let cards = [];
let current = null;
let onShow = () => {};
const collected = new Set(JSON.parse(localStorage.getItem(KEY) ?? '[]'));
const save = () => localStorage.setItem(KEY, JSON.stringify([...collected]));

export const ready = loadContent().then((d) => {
  cards = d.cards;
  updateCount();
});

// show(target, card): called by "Voir sur la carte"; target is { kind, id }.
export function initCards({ show }) { onShow = show; }
export const cardById = (id) => cards.find((c) => c.id === id);
export const cardFor = (item) => cards.find((c) => c.target.kind === item.kind && c.target.id === item.id);
export const isCardOpen = () => !modal.hidden;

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
        <img alt="" />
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

const album = el('div', 'ui', `
  <div class="album-box">
    <header>
      <h2>${icon('card-pick')} Ma collection</h2>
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
document.body.append(modal, album);

const $m = (s) => modal.querySelector(s);

// ---------------------------------------------------------------- one card
// opts.q: index of the question to ask (the printed card shows question 0).
export function openCard(id, opts = {}) {
  const c = cardById(id);
  if (!c) return;
  current = c;
  album.hidden = true;
  modal.hidden = false;
  $m('.pc-front img').src = c.front;
  $m('.pc-stamp img').src = c.front;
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
  $m('.pc-flip').innerHTML = icon('vertical-flip');
  $m('.pc-flip').append(back ? ' Revoir le recto' : ' Lire le verso');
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

function closeCard() {
  modal.hidden = true;
  current = null;
}

$m('.pc-flip').addEventListener('click', () => flipCard(!modal.classList.contains('flipped')));
$m('.pc-collect').addEventListener('click', () => {
  collect(current.id);
  modal.classList.add('got');
  $m('.pc-collect').hidden = true;
  $m('.pc-flip').focus();
});
$m('.pc-go').addEventListener('click', () => { const c = current; closeCard(); onShow(c.target, c); });
$m('.pc-album').addEventListener('click', () => { closeCard(); openAlbum(); });
$m('.pc-close').addEventListener('click', closeCard);
modal.addEventListener('click', (ev) => { if (ev.target === modal) closeCard(); });

// ---------------------------------------------------------------- album
export function openAlbum() {
  album.querySelector('.album-grid').replaceChildren(...cards.map((c) => {
    const got = collected.has(c.id);
    const b = el('button', got ? 'got' : '', `<img alt="" loading="lazy" />
      <span class="t"></span><span class="y">${c.year}</span>
      <span class="lock">${icon(got ? 'wax-seal' : 'post-stamp')}${got ? 'Collectée' : 'À découvrir'}</span>`);
    b.querySelector('img').src = c.front;
    b.querySelector('.t').textContent = c.title;
    b.addEventListener('click', () => openCard(c.id));
    return b;
  }));
  updateCount();
  album.hidden = false;
}

function updateCount() {
  const text = `${cards.filter((card) => collected.has(card.id)).length} / ${cards.length}`;
  album.querySelector('.album-count').textContent = `${text} cartes`;
  const btn = document.getElementById('btn-album');
  if (btn) btn.querySelector('span').textContent = `Collection ${text}`;
}

album.querySelector('.pc-close').addEventListener('click', () => { album.hidden = true; });
album.addEventListener('click', (ev) => { if (ev.target === album) album.hidden = true; });
album.querySelector('.album-reset').addEventListener('click', () => {
  if (!confirm('Effacer toutes les cartes collectées sur cet appareil ?')) return;
  collected.clear();
  save();
  openAlbum();
});
document.getElementById('btn-album')?.addEventListener('click', openAlbum);
window.addEventListener('keydown', (ev) => {
  if (ev.key !== 'Escape') return;
  if (!modal.hidden) closeCard();
  else album.hidden = true;
});
