import '@fontsource/cormorant-garamond/700.css';
import '@fontsource/source-sans-3/400.css';
import '@fontsource/source-sans-3/600.css';
import 'maplibre-gl/dist/maplibre-gl.css';
import './admin.css';
import { EPOCHS } from './epochs.js';
import { adaptCatalog, shippedContent } from './content.js';
import { CATALOG_FORMAT, COLLECTIONS } from './catalog-format.js';
import { comparisonPair } from './comparison.js';
import { icon } from './icons.js';
import { mediaLayout } from './media-layout.js';
import { createMediaEditor } from './admin-media.js';
import { choosePosition } from './admin-position.js';
import { DEFAULT_YEAR_RADIUS } from './map-visibility.js';

const $ = (id) => document.getElementById(id);
const PW_KEY = 'lumos-admin-password';
const SECTIONS = {
  events: { add: 'Nouvel événement', singular: 'Événement' },
  places: { add: 'Nouveau lieu', singular: 'Lieu' },
  cards: { add: 'Nouvelle carte', singular: 'Carte à collectionner' },
};

let content = { events: [], places: [], cards: [] };
let writable = new Set();
let version = 0;
let section = 'events';
let selected = null;   // null when the editor is closed, '' for a new entry
let draft = null;
let dirty = false;
let busy = false;
const form = $('form');
const field = (name) => form.elements[name];
const isCard = () => section === 'cards';
const itemKind = () => section === 'places' ? 'place' : 'event';
const items = (kind) => content[kind === 'place' ? 'places' : 'events'];
const linkedItem = (target) => target && items(target.kind).find((entry) => entry.id === target.id);
const mediaEditor = createMediaEditor({
  layout: () => draft.layout, isCard, api, run, changed: setDirty, report: uploadStatus, usedFiles,
});

function usedFiles() {
  const files = new Map();
  const addFile = (src, kind, name) => {
    if (src) files.set(src, { kind, name: name || files.get(src)?.name });
  };
  const add = (image) => {
    addFile(image?.src, 'photo', image?.caption);
    addFile(image?.video?.src, 'video', image?.caption);
    addFile(image?.after?.src, 'photo', image?.after?.caption);
  };
  for (const entry of [...content.events, ...content.places]) (entry.images ?? []).forEach(add);
  for (const card of content.cards) {
    add(card.media);
    card.annexes?.forEach(add);
  }
  if (draft?.layout) {
    const { main, annexes } = draft.layout;
    [main, ...annexes].forEach(add);
  }
  return files;
}

function uploadStatus(text, error = false) {
  $('upload-status').textContent = text;
  $('upload-status').classList.toggle('error', error);
}

// ---------------------------------------------------------------- API
const password = () => sessionStorage.getItem(PW_KEY) ?? '';
async function api(path, opts = {}) {
  const r = await fetch(path, {
    ...opts,
    headers: { 'x-admin-password': password(), ...(opts.headers ?? {}) },
  });
  const body = (r.headers.get('content-type') ?? '').includes('json') ? await r.json() : null;
  if (!r.ok || !body) {
    const err = new Error(body?.error ?? (r.ok
      ? 'Le serveur a renvoyé une page à la place des données de l’administration.'
      : `Le serveur a répondu avec une erreur ${r.status}.`));
    err.status = r.status;
    throw err;
  }
  return body;
}

// ---------------------------------------------------------------- login
async function tryLogin(pw) {
  sessionStorage.setItem(PW_KEY, pw);
  try {
    await api('/api/admin/check');
    return true;
  } catch (e) {
    sessionStorage.removeItem(PW_KEY);
    $('login-error').textContent = e.status === 404
      ? "L'API admin est introuvable (le site doit tourner sur Netlify ou avec npm run dev)."
      : e.message;
    return false;
  }
}

$('login-form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  if (await tryLogin($('password').value)) await start();
});
$('logout').addEventListener('click', () => {
  if (!canLeave()) return;
  sessionStorage.removeItem(PW_KEY);
  location.reload();
});

(async () => {
  if (password() && await tryLogin(password())) await start();
  else $('login').hidden = false;
})();

async function start() {
  $('login').hidden = true;
  $('app').hidden = false;
  status('Chargement du catalogue…');
  await reload();
}

async function reload() {
  writable = new Set();
  try {
    const r = await api('/api/events?view=admin');
    if (!Array.isArray(r.events) || !Number.isInteger(r.version)) {
      throw new Error('Le catalogue renvoyé par le serveur est incomplet.');
    }
    version = r.version;
    content = await adaptCatalog(r);
    if (r.format === CATALOG_FORMAT && COLLECTIONS.every((key) => Array.isArray(r[key]))) {
      writable = new Set(Object.keys(SECTIONS));
      status(r.source === 'admin' && r.updated
        ? `Dernière publication le ${new Date(r.updated).toLocaleString('fr-FR')}`
        : 'Contenus d’origine du site');
    } else {
      status('Le serveur utilise un ancien format. Le catalogue est en consultation jusqu’à sa mise à jour.');
    }
  } catch (error) {
    try {
      content = await shippedContent();
      status(`Le serveur de publication est indisponible. Le catalogue d’origine est en consultation. ${error.message}`);
    } catch {
      status(`Le catalogue est indisponible. ${error.message}`);
    }
  }
  $('retry-catalog').hidden = writable.size === 3;
  $('reset-all').disabled = writable.size !== 3;
  renderList();
}

function status(text) { $('status').textContent = text; }
$('retry-catalog').addEventListener('click', () => {
  if (!canLeave()) return;
  closeEditor();
  run(reload);
});

// ---------------------------------------------------------------- list
const searchable = (text) => text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
$('sort-items').value = 'oldest';

function isHidden(item) {
  if (item.hidden) return true;
  if (!isCard() || !item.target) return false;
  const linked = linkedItem(item.target);
  return !linked || !!linked.hidden;
}

function renderList() {
  $('new-item').disabled = !writable.has(section);
  const words = searchable($('search').value.trim()).split(/\s+/).filter(Boolean);
  const filter = $('visibility-filter').value;
  const mediaFilter = $('media-filter').value;
  const order = $('sort-items').value;
  const sorted = [...content[section]].sort((a, b) => {
    const title = a.title.localeCompare(b.title, 'fr');
    if (order === 'az') return title;
    if (a.year == null || b.year == null) return Number(a.year == null) - Number(b.year == null) || title;
    return (order === 'newest' ? b.year - a.year : a.year - b.year) || title;
  });
  const list = sorted
    .map((entry) => {
      const target = entry.target && items(entry.target.kind).find((item) => item.id === entry.target.id);
      const item = target ?? entry;
      const photos = isCard() ? [entry.media, ...(entry.annexes ?? [])] : item.images ?? [];
      const hasVideo = photos.some((image) => image?.video);
      const hasComparison = photos.some((image) => comparisonPair(image, { includeDisabled: true }));
      return { entry, target, hasVideo, hasComparison };
    })
    .filter(({ entry: e, target, hasVideo, hasComparison }) => {
      if (filter !== 'all' && isHidden(e) !== (filter === 'hidden')) return false;
      if (mediaFilter === 'video' && !hasVideo) return false;
      if (mediaFilter === 'comparison' && !hasComparison) return false;
      const index = searchable([e.title, e.id, e.date, e.year, target?.title,
        ...(e.images ?? []).flatMap((image) => [image.caption, image.year, image.cote])].join(' '));
      return words.every((word) => index.includes(word));
    })
    .map(({ entry: e, hasVideo, hasComparison }) => {
      const li = document.createElement('li');
      const b = document.createElement('button');
      b.className = e.id === selected ? 'entry-open on' : 'entry-open';
      const photos = (e.images ?? []).filter((i) => !i.video).length;
      const videos = (e.images ?? []).filter((i) => i.video).length;
      b.innerHTML = `<span class="y"></span><span class="entry-title"><span class="t"></span>
        ${hasVideo ? `<span class="entry-icon" role="img" aria-label="Vidéo" title="Vidéo">${icon('film-projector')}</span>` : ''}
        ${hasComparison ? `<span class="entry-icon" role="img" aria-label="Avant / Après" title="Avant / Après">${icon('hourglass')}</span>` : ''}
        </span><span class="badges"></span>`;
      b.querySelector('.y').textContent = e.year == null ? '—' : Math.floor(e.year);
      b.querySelector('.t').textContent = e.title;
      const questions = e.quiz?.length ?? 0;
      const details = isCard() ? [questions ? (e.quizEnabled === false ? 'Quiz masqué' : `${questions} question(s)`) : 'Sans quiz'] : [
        photos && `${photos} photo${photos > 1 ? 's' : ''}`,
        videos && `${videos} vidéo${videos > 1 ? 's' : ''}`,
        section === 'events' && !e.place && 'sur la frise',
        e.highlight && 'visite',
      ];
      if (isHidden(e)) details.unshift(e.hidden ? 'Masqué' : 'Fiche liée masquée');
      b.querySelector('.badges').textContent = details.filter(Boolean).join(' · ');
      b.addEventListener('click', () => { if (selected !== e.id && canLeave()) edit(e.id); });
      li.append(b);
      if (writable.has(section)) {
        const toggle = document.createElement('button');
        toggle.className = 'entry-visibility ghost';
        toggle.textContent = e.hidden ? 'Réafficher' : 'Masquer';
        toggle.setAttribute('aria-label', `${toggle.textContent} ${e.title}`);
        toggle.addEventListener('click', () => toggleVisibility(e));
        li.append(toggle);
      }
      return li;
    });
  $('list-count').textContent = `${list.length} / ${sorted.length}`;
  if (!list.length) {
    const empty = document.createElement('li');
    empty.className = 'empty-list';
    empty.textContent = sorted.length ? 'Aucun résultat.' : 'Aucun contenu dans cette rubrique.';
    list.push(empty);
  }
  $('list').replaceChildren(...list);
}
$('search').addEventListener('input', renderList);
for (const name of ['visibility-filter', 'media-filter', 'sort-items']) $(name).addEventListener('change', renderList);
$('new-item').addEventListener('click', () => { if (canLeave()) edit(''); });
$('sections').addEventListener('click', (event) => {
  const name = event.target.closest('button')?.dataset.section;
  if (name && name !== section && canLeave()) openSection(name);
});

// ---------------------------------------------------------------- form
function setDirty(value = true) {
  dirty = value;
  $('save').disabled = busy || !value || !writable.has(section);
}

function canLeave() {
  return !busy && (!dirty || confirm('Quitter la fiche et perdre les changements en cours ?'));
}

window.addEventListener('beforeunload', (event) => {
  if (!dirty) return;
  event.preventDefault();
  event.returnValue = '';
});

function openSection(name) {
  section = name;
  $('search').value = '';
  $('visibility-filter').value = 'all';
  $('media-filter').value = 'all';
  $('sort-items').value = name === 'events' ? 'oldest' : 'az';
  $('sections').querySelectorAll('button').forEach((button) => {
    button.setAttribute('aria-pressed', button.dataset.section === section);
  });
  $('new-item').textContent = `+ ${SECTIONS[section].add}`;
  closeEditor();
}

function closeEditor() {
  selected = null;
  draft = null;
  setDirty(false);
  form.hidden = true;
  $('empty-editor').hidden = false;
  $('empty-editor').textContent = 'Sélectionnez une fiche dans la liste ou créez-en une.';
  renderList();
}

function edit(id, seed) {
  selected = id;
  const original = content[section].find((item) => item.id === id);
  draft = structuredClone(original ?? seed ?? (isCard()
    ? { quiz: [], back: '', front: '' }
    : { images: [], sources: [], place: null }));
  draft.layout = structuredClone(isCard()
    ? { main: draft.media, annexes: draft.annexes ?? [] }
    : mediaLayout(draft));
  $('empty-editor').hidden = true;
  form.hidden = false;
  $('form-error').textContent = '';
  $('refresh').hidden = true;
  uploadStatus('');
  $('form-title').textContent = original?.title ?? SECTIONS[section].add;
  $('form-id').textContent = original?.id ?? '';
  $('identity-label').textContent = SECTIONS[section].singular;
  $('delete').hidden = !original;
  $('delete').disabled = !writable.has(section);
  form.querySelectorAll(':scope > fieldset').forEach((set) => { set.disabled = !writable.has(section); });
  ['source-fields', 'linked-card-fields']
    .forEach((key) => { $(key).hidden = isCard(); });
  $('quiz-fields').hidden = !isCard();
  $('date-field').hidden = isCard();
  $('highlight-field').hidden = section !== 'events';
  $('year-hint').textContent = section === 'events' ? 'Une décimale permet d’ordonner deux événements la même année.'
    : section === 'places' ? 'Facultative. Les photos ont chacune leur propre année.' : 'Année affichée sur la carte.';
  field('year').required = section !== 'places';
  field('title').value = draft.title ?? '';
  field('year').value = draft.year ?? '';
  field('date').value = draft.date ?? '';
  field('text').value = (isCard() ? draft.back : draft.text) ?? '';
  field('audio').checked = draft.audio !== false;
  $('audio-field').hidden = isCard();
  field('highlight').checked = !!draft.highlight;
  field('published').checked = !draft.hidden;
  field('approx').checked = draft.placeVerified === false;
  field('placeNote').value = draft.placeNote ?? '';
  field('mapVisibility').value = draft.mapVisibility ?? (section === 'places' ? 'always' : 'around');
  field('mapYearRadius').value = draft.mapYearRadius ?? DEFAULT_YEAR_RADIUS;
  showPosition();
  if (isCard()) {
    $('quiz-enabled').checked = !!draft.quiz?.length && draft.quizEnabled !== false;
    renderQuestions();
  }
  else {
    renderSources();
    renderLinkedCard();
  }
  mediaEditor.render();
  setDirty(!original && writable.has(section));
  renderList();
  form.scrollIntoView({ block: 'start' });
}

$('cancel').addEventListener('click', () => {
  if (busy) return;
  if (selected) edit(selected);
  else closeEditor();
});
form.addEventListener('input', (event) => {
  if (!event.target.matches('[type=file]')) setDirty();
  if (!isCard() && event.target.matches('[name=title], [name=date], [name=text]')) field('audio').checked = false;
});

function showPosition() {
  const linked = linkedItem(draft.target);
  const own = draft.place;
  $('open-position').textContent = own || linked ? 'Modifier sur la carte' : 'Choisir sur la carte';
  $('position-summary').textContent = [
    own ? `${own[1].toFixed(5)}, ${own[0].toFixed(5)}` : '',
    linked ? `${own || !linked.place ? 'Associé à' : 'Repère partagé avec'} ${linked.title}` : '',
  ].filter(Boolean).join(' · ') || (section === 'events' ? 'Frise uniquement' : 'Aucun repère sur la carte');
  $('position-details').hidden = !own;
  $('map-visibility').hidden = !own;
  showVisibility();
}

function showVisibility() {
  const around = field('mapVisibility').value === 'around';
  $('year-radius').hidden = !around;
  const year = Math.floor(field('year').valueAsNumber);
  const radius = field('mapYearRadius').valueAsNumber;
  $('visibility-summary').textContent = !around ? 'Le repère reste visible quand le visiteur change d’année.'
    : Number.isFinite(year) && Number.isFinite(radius)
      ? radius ? `Repère visible de ${year - radius} à ${year + radius}.` : `Repère visible en ${year}.`
      : 'Renseignez l’année de la fiche pour délimiter l’affichage du repère.';
}

for (const name of ['year', 'mapVisibility', 'mapYearRadius']) field(name).addEventListener('input', showVisibility);

$('open-position').addEventListener('click', async () => {
  if (!draft || busy) return;
  const used = new Set(content.cards.filter((card) => card.id !== selected && card.target)
    .map((card) => `${card.target.kind}:${card.target.id}`));
  const candidates = isCard() ? [
    ...content.places.map((item) => ({ ...item, kind: 'place' })),
    ...content.events.map((item) => ({ ...item, kind: 'event' })),
  ].filter((item) => !used.has(`${item.kind}:${item.id}`)) : undefined;
  const chosen = await choosePosition({ place: draft.place, required: section === 'places', target: draft.target, candidates });
  if (!chosen) return;
  draft.place = chosen.place;
  if (isCard()) {
    draft.target = chosen.target;
    const item = linkedItem(chosen.target);
    if (item) fillFromLinkedItem(item, chosen.target.kind);
  }
  showPosition();
  setDirty();
});

function fillFromLinkedItem(item, kind) {
  const { main } = mediaLayout(item);
  field('title').value ||= item.title;
  field('year').value ||= Math.floor(item.year ?? main?.year ?? EPOCHS.at(-1).from);
  field('text').value ||= item.text ?? '';
  if (!draft.layout.main && main?.src) {
    draft.layout.main = structuredClone(main);
    mediaEditor.render();
  }
}

// ---------------------------------------------------------------- sources
function renderSources() {
  $('sources').replaceChildren(...(draft.sources ?? []).map((s, i) => {
    const row = document.createElement('div');
    row.className = 'source-row';
    row.innerHTML = `<input placeholder="Nom de la source" maxlength="300" />
      <input placeholder="https://…" type="url" maxlength="2000" />
      <button type="button" class="icon" aria-label="Retirer la source">×</button>`;
    const [label, url] = row.querySelectorAll('input');
    label.value = s.label ?? '';
    url.value = s.url ?? '';
    label.addEventListener('input', () => { s.label = label.value; });
    url.addEventListener('input', () => { s.url = url.value; });
    row.querySelector('button').addEventListener('click', () => {
      draft.sources.splice(i, 1);
      setDirty();
      renderSources();
    });
    return row;
  }));
}
$('add-source').addEventListener('click', () => {
  (draft.sources ??= []).push({ label: '', url: '' });
  setDirty();
  renderSources();
});

// ---------------------------------------------------------------- cards and quizzes
function renderLinkedCard() {
  const card = content.cards.find((entry) => entry.target?.kind === itemKind() && entry.target.id === selected);
  $('linked-card').disabled = !selected || !writable.has('cards');
  $('linked-card').textContent = card ? 'Modifier la carte et son quiz' : 'Créer une carte ou un quiz';
  $('linked-status').textContent = !selected ? 'Enregistrez d’abord cette fiche.'
    : card?.quiz?.length ? (card.quizEnabled === false ? 'Quiz masqué' : `${card.quiz.length} question(s)`) : 'Sans quiz';
}

$('linked-card').addEventListener('click', () => {
  if (!selected || !writable.has('cards') || !canLeave()) return;
  const target = { kind: itemKind(), id: selected };
  const item = items(target.kind).find((entry) => entry.id === selected);
  const card = content.cards.find((entry) => entry.target?.kind === target.kind && entry.target.id === target.id);
  const { main } = mediaLayout(item);
  openSection('cards');
  edit(card?.id ?? '', {
    target, title: item.title, year: Math.floor(item.year ?? main?.year ?? EPOCHS.at(-1).from),
    media: main?.src ? main : undefined,
    back: item.text ?? '', quiz: [],
  });
});

function addQuestion() {
  (draft.quiz ??= []).push({ question: '', choices: ['', ''], answer: null });
  setDirty();
  renderQuestions();
}

$('quiz-enabled').addEventListener('change', () => {
  if ($('quiz-enabled').checked && !draft.quiz?.length) addQuestion();
  else renderQuestions();
  setDirty();
});
$('add-question').addEventListener('click', () => {
  addQuestion();
  $('questions').lastElementChild.querySelector('[data-q=question]').focus();
});

function renderQuestions() {
  const questions = (draft.quiz ??= []);
  $('quiz-editor').hidden = !$('quiz-enabled').checked;
  $('add-question').disabled = questions.length >= 20;
  $('questions').replaceChildren(...questions.map((question, index) => {
    const editor = document.createElement('section');
    editor.className = 'question-editor';
    editor.innerHTML = `
      <div class="question-head">
        <h3>Question ${index + 1}</h3>
        <button type="button" class="ghost" data-q-action="up" aria-label="Monter la question">↑</button>
        <button type="button" class="ghost" data-q-action="down" aria-label="Descendre la question">↓</button>
        <button type="button" class="danger" data-q-action="remove">Retirer</button>
      </div>
      <label>Question <input data-q="question" maxlength="500" required /></label>
      <label>Introduction facultative <input data-q="intro" maxlength="600" /></label>
      <div class="answer-list"></div>
      <button type="button" class="ghost" data-q-action="choice">+ Ajouter une réponse</button>
      <label>Bonne réponse <select class="correct-answer"></select></label>
      <label>Explication affichée après la réponse <textarea data-q="explain" maxlength="800" rows="2"></textarea></label>`;
    editor.querySelectorAll('[data-q]').forEach((input) => {
      const key = input.dataset.q;
      input.value = question[key] ?? '';
      input.addEventListener('input', () => { question[key] = input.value; });
    });
    const answer = editor.querySelector('.correct-answer');
    function updateOptions() {
      answer.replaceChildren(new Option('Toutes les réponses sont acceptées', ''));
      question.choices.forEach((choice, i) => answer.add(new Option(choice.trim() || `Réponse ${i + 1}`, i)));
      answer.value = question.answer ?? '';
    }
    updateOptions();
    answer.addEventListener('change', () => { question.answer = answer.value === '' ? null : Number(answer.value); });
    editor.querySelector('.answer-list').replaceChildren(...question.choices.map((choice, i) => {
      const row = document.createElement('div');
      row.className = 'answer-row';
      row.innerHTML = `<label>Réponse ${i + 1} <input maxlength="500" required /></label>
        <button type="button" class="icon" aria-label="Retirer la réponse ${i + 1}">×</button>`;
      const input = row.querySelector('input');
      input.value = choice;
      input.addEventListener('input', () => { question.choices[i] = input.value; updateOptions(); });
      const remove = row.querySelector('button');
      remove.disabled = question.choices.length <= 2;
      remove.addEventListener('click', () => {
        question.choices.splice(i, 1);
        if (question.answer === i) question.answer = null;
        else if (question.answer > i) question.answer--;
        setDirty();
        renderQuestions();
      });
      return row;
    }));
    editor.querySelector('[data-q-action=up]').disabled = index === 0;
    editor.querySelector('[data-q-action=down]').disabled = index === questions.length - 1;
    editor.querySelector('[data-q-action=choice]').disabled = question.choices.length >= 8;
    editor.addEventListener('click', (event) => {
      const name = event.target.closest('button')?.dataset.qAction;
      if (!name) return;
      if (name === 'remove') {
        questions.splice(index, 1);
        if (!questions.length) $('quiz-enabled').checked = false;
      } else if (name === 'choice') question.choices.push('');
      else {
        const other = index + (name === 'up' ? -1 : 1);
        [questions[index], questions[other]] = [questions[other], questions[index]];
      }
      setDirty();
      renderQuestions();
      if (name === 'choice') $('questions').children[index].querySelector('.answer-row:last-child input').focus();
    });
    return editor;
  }));
}

// ---------------------------------------------------------------- save / delete
const slug = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'evenement';

function readForm() {
  const invalid = [...form.elements].find((input) => !input.closest('[hidden]') && input.validity && !input.validity.valid);
  if (invalid) {
    const details = invalid.closest('details');
    if (details) details.open = true;
    invalid.reportValidity();
    throw new Error('Vérifiez les champs signalés avant d’enregistrer.');
  }
  const { layout, ...e } = structuredClone(draft);
  const { main, annexes } = layout;
  if ([main, ...annexes].some((image) => image?.after && image.src === image.after.src)) {
    throw new Error('Choisissez deux photos différentes pour chaque comparatif.');
  }
  e.title = field('title').value.trim();
  if (!e.title) throw new Error('Saisissez un titre.');
  e.year = field('year').value === '' ? undefined : field('year').valueAsNumber;
  if (section === 'places' && !e.place) throw new Error('Choisissez un emplacement sur la carte.');
  e.placeVerified = e.place && field('approx').checked ? false : undefined;
  e.placeNote = e.place ? field('placeNote').value.trim() || undefined : undefined;
  e.mapVisibility = e.place ? field('mapVisibility').value : undefined;
  e.mapYearRadius = e.mapVisibility === 'around' ? field('mapYearRadius').valueAsNumber : undefined;
  if (e.mapVisibility === 'around' && !Number.isFinite(e.year)) {
    throw new Error('Renseignez une année ou choisissez « À toutes les années » pour le repère.');
  }
  if (e.mapVisibility === 'around' && !Number.isInteger(e.mapYearRadius)) {
    throw new Error('Indiquez le nombre d’années avant et après la date de la fiche.');
  }
  e.hidden = field('published').checked ? undefined : true;
  if (!selected) {
    const base = slug(`${e.title}${e.year == null ? '' : `-${Math.floor(e.year)}`}`);
    e.id = base;
    for (let n = 2; content[section].some((item) => item.id === e.id); n++) e.id = `${base}-${n}`;
  }
  if (isCard()) {
    if (!main?.src) throw new Error('Associez une photo principale à la carte postale.');
    e.back = field('text').value.trim();
    e.media = main;
    e.annexes = annexes.length ? annexes : undefined;
    e.quizEnabled = $('quiz-enabled').checked ? undefined : false;
    return e;
  }
  e.images = [
    ...(main ? [{ ...main, role: 'primary' }] : []),
    ...annexes.map((image) => ({ ...image, role: 'annex' })),
  ];
  e.date = field('date').value.trim() || undefined;
  e.text = field('text').value.trim() || undefined;
  e.audio = field('audio').checked ? undefined : false;
  e.highlight = section === 'events' && field('highlight').checked || undefined;
  e.sources = (e.sources ?? []).filter((s) => s.label?.trim() || s.url?.trim());
  return e;
}

async function saveAll(changes, message) {
  const r = await api('/api/events', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ...changes, format: CATALOG_FORMAT, baseVersion: version }),
  });
  Object.assign(content, changes);
  version = r.version;
  status(`${message} · ${new Date(r.updated).toLocaleTimeString('fr-FR')}`);
}

function toggleVisibility(entry) {
  if (!writable.has(section) || !canLeave()) return;
  if (dirty) closeEditor();
  const hidden = entry.hidden ? undefined : true;
  const changes = content[section].map((item) => item.id === entry.id ? { ...item, hidden } : item);
  run(async () => {
    await saveAll({ [section]: changes }, `« ${entry.title} » ${hidden ? 'masqué' : 'réaffiché'}`);
    if (selected === entry.id) {
      draft.hidden = hidden;
      field('published').checked = !hidden;
    }
    renderList();
  });
}

async function run(action, uploading = false) {
  if (busy) return;
  busy = true;
  $('form-error').textContent = '';
  $('refresh').hidden = true;
  $('save').disabled = $('delete').disabled = $('cancel').disabled = true;
  form.querySelectorAll(':scope > fieldset').forEach((set) => { set.disabled = true; });
  try {
    await action();
  } catch (err) {
    if (uploading) uploadStatus(err.message, true);
    else {
      $('form-error').textContent = err.message;
      if (form.hidden) status(err.message);
    }
    $('refresh').hidden = err.status !== 409;
    if (err.status === 409) $('retry-catalog').hidden = false;
  } finally {
    busy = false;
    $('delete').disabled = !writable.has(section);
    $('cancel').disabled = false;
    form.querySelectorAll(':scope > fieldset').forEach((set) => { set.disabled = !writable.has(section); });
    setDirty(dirty);
  }
}

form.addEventListener('submit', (event) => {
  event.preventDefault();
  if (busy || !dirty || !writable.has(section)) return;
  let e;
  try { e = readForm(); }
  catch (error) { $('form-error').textContent = error.message; return; }
  const list = content[section];
  const next = selected ? list.map((item) => item.id === selected ? e : item) : [...list, e];
  run(async () => {
    await saveAll({ [section]: next }, `« ${e.title} » ${e.hidden ? 'enregistré et masqué' : 'publié'}`);
    edit(e.id);
  });
});

$('delete').addEventListener('click', () => {
  const e = content[section].find((item) => item.id === selected);
  if (busy || !e || !writable.has(section)) return;
  const linked = isCard() ? null : content.cards.find((card) => card.target?.kind === itemKind() && card.target.id === e.id);
  if (!confirm(linked
    ? linked.place ? `Supprimer « ${e.title} » ? Sa carte gardera son repère propre.`
      : `Supprimer « ${e.title} » et sa carte « ${linked.title} » du site ?`
    : `Supprimer « ${e.title} » du site ?`)) return;
  const changes = { [section]: content[section].filter((item) => item.id !== e.id) };
  if (linked && writable.has('cards')) changes.cards = linked.place
    ? content.cards.map((card) => card.id === linked.id ? { ...card, target: undefined } : card)
    : content.cards.filter((card) => card.id !== linked.id);
  run(async () => {
    await saveAll(changes, `« ${e.title} » supprimé`);
    closeEditor();
  });
});

$('reset-all').addEventListener('click', () => {
  if (busy || !confirm('Rétablir les contenus d’origine ? Les modifications publiées et le brouillon en cours seront perdus.')) return;
  run(async () => {
    await api(`/api/events?version=${version}`, { method: 'DELETE' });
    closeEditor();
    await reload();
  });
});

$('refresh').addEventListener('click', () => {
  if (!canLeave()) return;
  run(async () => {
    await reload();
    closeEditor();
  });
});
