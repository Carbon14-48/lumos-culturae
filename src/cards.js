import { icon } from './icons.js';
import { mediaLayout } from './media-layout.js';

const $ = (id) => document.getElementById(id);
const key = 'lumos-cards';
let saved;
try { saved = JSON.parse(localStorage.getItem(key) ?? '[]'); } catch { saved = []; }
const collected = new Set(Array.isArray(saved) ? saved : []);
let memories = [];
let openMemory;
let onlyCollected = false;

export const isCollected = (memory) => collected.has('memory:' + memory.id)
  || memory.aliases?.some((alias) => alias.startsWith('card:') && collected.has(alias.slice(5)));

export function addCollected(memory) {
  collected.add('memory:' + memory.id);
  saveCollection();
}

const saveCollection = () => localStorage.setItem(key, JSON.stringify([...collected]));

export function buildQuiz(memory, question, onSolved) {
  const index = question ?? Math.floor(Math.random() * memory.quiz.length);
  const quiz = memory.quiz[index] ?? memory.quiz[0];
  const box = document.createElement('div');
  box.className = 'quiz';
  box.innerHTML = '<p class="quiz-intro"></p><p class="quiz-q"></p>'
    + '<div class="quiz-choices"></div><p class="quiz-feedback" aria-live="polite"></p>';
  box.querySelector('.quiz-intro').textContent = quiz.intro ?? '';
  box.querySelector('.quiz-q').textContent = quiz.question;
  const choices = box.querySelector('.quiz-choices');
  const feedback = box.querySelector('.quiz-feedback');
  const open = quiz.answer == null;
  for (const [i, text] of quiz.choices.entries()) {
    const button = document.createElement('button');
    const label = document.createElement('span');
    label.textContent = 'ABCDEFGH'[i];
    button.append(label, text);
    button.onclick = () => {
      if (!open && i !== quiz.answer) {
        button.classList.add('wrong');
        button.disabled = true;
        feedback.textContent = 'Pas tout à fait… essayez encore !';
        choices.querySelector('button:not(:disabled)')?.focus();
        return;
      }
      for (const choice of choices.children) choice.disabled = true;
      button.classList.add('right');
      feedback.textContent = `${open ? 'Souvenir collecté.' : 'Bravo !'} ${quiz.explain ?? ''}`.trim();
      feedback.tabIndex = -1;
      feedback.focus();
      onSolved();
    };
    choices.append(button);
  }
  return box;
}

const album = document.createElement('dialog');
album.id = 'album';
album.setAttribute('aria-labelledby', 'album-title');
album.innerHTML = '<header><h2 id="album-title">Souvenirs</h2>'
  + '<button type="button" id="album-collected" aria-pressed="false">Ma collection</button>'
  + '<button type="button" id="album-close" aria-label="Fermer les souvenirs" autofocus>×</button></header>'
  + '<div id="album-grid"></div>'
  + '<footer id="album-footer"><a href="/print.html" target="_blank" rel="noopener">' + icon('post-stamp') + ' Imprimer les cartes</a>'
  + '<button type="button" id="album-reset" hidden>Vider ma collection</button></footer>';
document.body.append(album);

export function initAlbum(items, open) {
  memories = items;
  openMemory = open;
}

function renderAlbum() {
  $('album-collected').setAttribute('aria-pressed', String(onlyCollected));
  $('album-reset').hidden = !onlyCollected || !collected.size;
  const buttons = memories.filter((memory) => !onlyCollected || isCollected(memory)).map((memory) => {
    const button = document.createElement('button');
    const saved = isCollected(memory);
    button.classList.toggle('got', !!saved);
    const { main, annexes } = mediaLayout(memory);
    const photo = main ?? annexes.find((image) => image.src);
    const preview = document.createElement('span');
    preview.className = 'v-gallery-preview';
    if (photo?.src) {
      const image = document.createElement('img');
      image.src = photo.src;
      image.alt = '';
      image.loading = 'lazy';
      preview.append(image);
    } else preview.innerHTML = icon('open-book');
    const title = document.createElement('span');
    title.className = 'album-card-title';
    title.textContent = memory.title;
    button.append(preview, title);
    if (Number.isFinite(memory.year)) {
      const year = document.createElement('span');
      year.className = 'album-card-year';
      year.textContent = Math.floor(memory.year);
      button.append(year);
    }
    const status = document.createElement('span');
    status.className = 'album-card-status';
    status.innerHTML = icon(saved ? 'wax-seal' : 'post-stamp');
    status.append(saved ? 'Collecté' : 'À découvrir');
    button.append(status);
    button.onclick = () => {
      album.close();
      openMemory(memory);
    };
    return button;
  });
  const grid = $('album-grid');
  grid.replaceChildren(...buttons);
  if (!buttons.length) grid.textContent = onlyCollected ? 'Aucun souvenir dans votre collection.' : 'Aucun souvenir disponible.';
}

$('btn-album').onclick = () => {
  renderAlbum();
  album.showModal();
};
$('album-collected').onclick = () => {
  onlyCollected = !onlyCollected;
  renderAlbum();
};
$('album-close').onclick = () => album.close();
$('album-reset').onclick = () => {
  if (!confirm('Effacer les souvenirs collectés sur cet appareil ?')) return;
  collected.clear();
  saveCollection();
  renderAlbum();
  $('album-collected').focus();
};
export const isAlbumOpen = () => album.open;
