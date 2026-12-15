import '@fontsource/cormorant-garamond/700.css';
import '@fontsource/source-sans-3/400.css';
import '@fontsource/source-sans-3/600.css';
import 'maplibre-gl/dist/maplibre-gl.css';
import './admin.css';
import maplibregl from 'maplibre-gl';
import { EPOCHS, CAMERA_BOUNDS } from './epochs.js';
import { shippedContent } from './content.js';

const $ = (id) => document.getElementById(id);
const PW_KEY = 'lumos-admin-password';
const MAX_IMAGE_SIDE = 1600;
const MAX_UPLOAD = 5.8 * 1024 * 1024;
const TOWN = [6.7985, 47.5082];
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
let picker = null;
let pin = null;
const form = $('form');
const field = (name) => form.elements[name];
const isCard = () => section === 'cards';
const itemKind = () => section === 'places' ? 'place' : 'event';
const items = (kind) => content[kind === 'place' ? 'places' : 'events'];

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
    if (Array.isArray(r.places) && Array.isArray(r.cards)) {
      content = { events: r.events, places: r.places, cards: r.cards };
      writable = new Set(Object.keys(SECTIONS));
      status(r.source === 'admin' && r.updated
        ? `Dernière publication le ${new Date(r.updated).toLocaleString('fr-FR')}`
        : 'Contenus d’origine du site');
    } else {
      content = { ...await shippedContent(), events: r.events };
      writable.add('events');
      status('Cette version du serveur permet de modifier les événements. Déployez la version actuelle pour enregistrer les lieux et les cartes.');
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
  return isCard() && !items(item.target.kind).some((entry) => entry.id === item.target.id && !entry.hidden);
}

function renderList() {
  $('new-item').disabled = !writable.has(section);
  const words = searchable($('search').value.trim()).split(/\s+/).filter(Boolean);
  const filter = $('visibility-filter').value;
  const order = $('sort-items').value;
  const sorted = [...content[section]].sort((a, b) => {
    const title = a.title.localeCompare(b.title, 'fr');
    if (order === 'az') return title;
    if (a.year == null || b.year == null) return Number(a.year == null) - Number(b.year == null) || title;
    return (order === 'newest' ? b.year - a.year : a.year - b.year) || title;
  });
  const list = sorted
    .filter((e) => {
      if (filter !== 'all' && isHidden(e) !== (filter === 'hidden')) return false;
      const target = e.target && items(e.target.kind).find((item) => item.id === e.target.id);
      const index = searchable([e.title, e.id, e.date, e.year, target?.title,
        ...(e.images ?? []).flatMap((image) => [image.caption, image.year, image.cote])].join(' '));
      return words.every((word) => index.includes(word));
    })
    .map((e) => {
      const li = document.createElement('li');
      const b = document.createElement('button');
      b.className = e.id === selected ? 'entry-open on' : 'entry-open';
      const photos = (e.images ?? []).filter((i) => !i.video).length;
      const videos = (e.images ?? []).filter((i) => i.video).length;
      b.innerHTML = '<span class="y"></span><span class="t"></span><span class="badges"></span>';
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
for (const name of ['visibility-filter', 'sort-items']) $(name).addEventListener('change', renderList);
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
  ['position-fields', 'media-fields', 'comparison-fields', 'source-fields', 'linked-card-fields']
    .forEach((key) => { $(key).hidden = isCard(); });
  $('card-fields').hidden = $('quiz-fields').hidden = !isCard();
  $('date-field').hidden = isCard();
  $('highlight-field').hidden = section !== 'events';
  $('position-mode').hidden = section !== 'events';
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
  form.querySelector(`[name=placeMode][value=${draft.place ? 'map' : 'none'}]`).checked = true;
  if (isCard()) renderCardForm();
  else {
    showPlace();
    renderMedia();
    renderSources();
    renderLinkedCard();
  }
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

// ---------------------------------------------------------------- place
const positioned = () => section === 'places' || field('placeMode').value === 'map';
function showPlace() {
  const onMap = positioned();
  $('place-box').hidden = !onMap;
  if (!onMap) return;
  field('longitude').value = draft.place?.[0] ?? '';
  field('latitude').value = draft.place?.[1] ?? '';
  try {
    ensurePicker();
    if (draft.place) {
      pin.setLngLat(draft.place).addTo(picker);
      picker.jumpTo({ center: draft.place, zoom: Math.max(picker.getZoom(), 15) });
    } else pin.remove();
    requestAnimationFrame(() => picker.resize());
  } catch {
    $('picker').hidden = true;
  }
}
form.querySelectorAll('[name=placeMode]').forEach((r) => r.addEventListener('change', showPlace));

function enteredPosition() {
  const lon = field('longitude').valueAsNumber;
  const lat = field('latitude').valueAsNumber;
  return lon > 5 && lon < 8 && lat > 46 && lat < 49 ? [lon, lat] : null;
}

for (const name of ['longitude', 'latitude']) {
  field(name).addEventListener('change', () => {
    draft.place = enteredPosition();
    if (draft.place) showPlace();
    else pin?.remove();
  });
}

function ensurePicker() {
  if (picker) return;
  const today = EPOCHS[EPOCHS.length - 1].source;
  picker = new maplibregl.Map({
    container: 'picker',
    style: {
      version: 8,
      sources: { plan: today },
      layers: [
        { id: 'bg', type: 'background', paint: { 'background-color': '#ece2cf' } },
        { id: 'plan', type: 'raster', source: 'plan' },
      ],
    },
    center: TOWN,
    zoom: 14.5,
    maxBounds: CAMERA_BOUNDS,
    attributionControl: { compact: true, customAttribution: 'IGN Géoplateforme' },
  });
  picker.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
  // The box may still be laying out when the map starts: follow its size.
  new ResizeObserver(() => picker.resize()).observe($('picker'));
  pin = new maplibregl.Marker({ color: '#a2361f', draggable: true });
  const place = (lngLat) => {
    if (!draft || isCard() || !positioned()) return;
    draft.place = [lngLat.lng, lngLat.lat].map((number) => Number(number.toFixed(5)));
    field('longitude').value = draft.place[0];
    field('latitude').value = draft.place[1];
    pin.setLngLat(draft.place).addTo(picker);
    setDirty();
  };
  picker.on('click', (ev) => place(ev.lngLat));
  pin.on('dragend', () => place(pin.getLngLat()));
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

// ---------------------------------------------------------------- media
function renderMedia() {
  const list = draft.images ?? [];
  renderComparison();
  if (!list.length) {
    $('media').innerHTML = '<p class="none">Aucun média dans cette fiche.</p>';
    return;
  }
  $('media').replaceChildren(...list.map((img, i) => {
    const card = document.createElement('div');
    card.className = 'media-item';
    card.innerHTML = `
      <div class="preview">
        <div class="media-controls">
          <label class="file-button">${img.src ? 'Remplacer la photo' : 'Ajouter une photo'} <input data-file="photo" type="file" accept="image/jpeg,image/png,image/webp" class="file-input" /></label>
          <label class="file-button">${img.video ? 'Remplacer la vidéo' : 'Ajouter une vidéo'} <input data-file="video" type="file" accept="video/mp4,video/webm" class="file-input" /></label>
          ${img.video ? (img.src ? '<button type="button" class="ghost" data-media="remove-video">Garder la photo seule</button>' : '')
    : '<button type="button" class="ghost" data-media="video-link">Associer un lien vidéo</button>'}
        </div>
      </div>
      <div class="fields">
        <span class="kind"></span>
        <label>${img.video ? 'Adresse de la photo (facultative)' : 'Adresse de la photo'} <input data-k="src" maxlength="2000" ${img.video ? '' : 'required'} placeholder="/archives/photo.jpg ou https://…" /></label>
        <label>Légende <input data-k="caption" maxlength="300" /></label>
        <label>Description <textarea data-k="desc" rows="2" maxlength="2000"></textarea></label>
        <div class="row">
          <label>Année <input data-k="year" type="number" step="1" /></label>
          <label class="check"><input data-k="approx" type="checkbox" /> environ</label>
          ${img.video ? '<label class="check"><input data-k="ai" type="checkbox" /> animation IA</label>' : ''}
        </div>
        <label>Cote d’archive <input data-k="cote" maxlength="60" /></label>
        <label>Crédit <input data-k="credit" maxlength="500" placeholder="ex. Archives municipales de Montbéliard" /></label>
        <label>Lien vers l'original <input data-k="url" type="url" maxlength="2000" placeholder="https://…" /></label>
        <label class="check"><input data-k="hidden" type="checkbox" /> Masquer ce média</label>
        ${img.video ? `<details class="media-details"${img.video.src ? '' : ' open'}>
          <summary>Réglages de la vidéo</summary>
          <label>Adresse de la vidéo <input data-video="src" maxlength="2000" required /></label>
          <div class="row">
            <label>Début (s) <input data-video="start" type="number" step="any" min="0" /></label>
            <label>Fin (s) <input data-video="end" type="number" step="any" min="0" /></label>
            <label>Lectures du clip <input data-video="repeat" type="number" step="1" min="1" /></label>
          </div>
        </details>` : ''}
      </div>
      <div class="order">
        <button type="button" data-a="up" aria-label="Monter">↑</button>
        <button type="button" data-a="down" aria-label="Descendre">↓</button>
        <button type="button" data-a="del" class="danger" aria-label="Retirer">×</button>
      </div>`;
    card.querySelector('.kind').textContent = img.video ? (img.src ? 'Vidéo avec photo' : 'Vidéo seule') : 'Photo';
    const preview = card.querySelector('.preview');
    if (img.video) {
      const v = document.createElement('video');
      if (img.video.src) v.src = img.video.src;
      if (img.src) v.poster = img.src;
      v.controls = true; v.muted = true; v.preload = 'none';
      preview.prepend(v);
    } else {
      const im = document.createElement('img');
      im.loading = 'lazy';
      im.alt = img.caption ?? '';
      im.hidden = !img.src;
      if (img.src) im.src = img.src;
      preview.prepend(im);
    }
    preview.querySelector('[data-file=photo]').addEventListener('change', (event) => {
      const file = event.target.files[0];
      event.target.value = '';
      if (!file) return;
      run(async () => {
        uploadStatus('Remplacement de l’image…');
        replaceImage(img, await uploadPhoto(file));
        uploadStatus('Image remplacée. Enregistrez pour la publier.');
      }, true);
    });
    preview.querySelector('[data-file=video]').addEventListener('change', (event) => {
      const file = event.target.files[0];
      event.target.value = '';
      if (!file) return;
      run(async () => {
        img.video = { ...img.video, src: await uploadVideo(file) };
        setDirty();
        renderMedia();
        uploadStatus('Vidéo prête. Enregistrez pour la publier.');
      }, true);
    });
    preview.querySelector('[data-media=video-link]')?.addEventListener('click', () => {
      img.video = {};
      setDirty();
      renderMedia();
      $('media').children[i].querySelector('[data-video=src]').focus();
    });
    preview.querySelector('[data-media=remove-video]')?.addEventListener('click', () => {
      delete img.video;
      delete img.ai;
      setDirty();
      renderMedia();
    });
    card.querySelectorAll('[data-k], [data-video]').forEach((input) => {
      const target = input.dataset.video ? img.video : img;
      const k = input.dataset.k ?? input.dataset.video;
      if (input.type === 'checkbox') {
        input.checked = !!target[k];
        input.addEventListener('change', () => {
          target[k] = input.checked || undefined;
          setDirty();
          if (k === 'hidden') renderComparison();
        });
      } else {
        input.value = target[k] ?? '';
        if (k === 'src') {
          let previous = target.src;
          input.addEventListener('change', () => {
            const image = preview.querySelector('img');
            const video = preview.querySelector('video');
            if (target === img) {
              updateComparisonSource(img, previous, img.src);
              renderComparison();
            }
            previous = target.src;
            if (image) {
              image.hidden = !img.src;
              if (img.src) image.src = img.src;
            }
            if (video && target === img) {
              if (img.src) video.poster = img.src;
              else video.removeAttribute('poster');
            }
            if (video && target === img.video) {
              if (img.video.src) video.src = img.video.src;
              else video.removeAttribute('src');
            }
          });
        }
        input.addEventListener('input', () => {
          const value = input.value.trim();
          target[k] = value === '' ? undefined : (input.type === 'number' ? Number(value) : value);
          if (target === img && ['caption', 'year'].includes(k)) renderComparison();
        });
      }
    });
    card.querySelector('[data-a=up]').disabled = i === 0;
    card.querySelector('[data-a=down]').disabled = i === list.length - 1;
    card.querySelector('.order').addEventListener('click', (ev) => {
      const a = ev.target.closest('button')?.dataset.a;
      if (!a) return;
      if (a === 'del') {
        updateComparisonSource(img, img.src);
        list.splice(i, 1);
      }
      if (a === 'up') [list[i - 1], list[i]] = [list[i], list[i - 1]];
      if (a === 'down') [list[i + 1], list[i]] = [list[i], list[i + 1]];
      setDirty();
      renderMedia();
    });
    return card;
  }));
}

function updateComparisonSource(edited, previous, next) {
  const pair = draft.comparison;
  if (!pair || !previous || draft.images?.some((image) => image !== edited && image.src === previous)) return;
  for (const side of ['before', 'after']) {
    if (pair[side] !== previous) continue;
    pair[side] = next || undefined;
    if (!next) pair.enabled = false;
  }
}

function replaceImage(image, path) {
  updateComparisonSource(image, image.src, path);
  image.src = path;
  setDirty();
  renderMedia();
}

function renderComparison() {
  const mode = draft.comparison ? 'pair' : (draft.comparison === false || section === 'events' ? 'off' : 'auto');
  $('comparison-mode').querySelector('[value=auto]').hidden = section === 'events';
  $('comparison-mode').value = mode;
  $('comparison-photos').hidden = $('comparison-active').hidden = $('swap-comparison').hidden = mode !== 'pair';
  if (mode !== 'pair') return;
  $('show-comparison').checked = draft.comparison.enabled !== false;
  const photos = [...new Map((draft.images ?? []).filter((image) => image.src)
    .map((image) => [image.src, image])).values()];
  $('comparison-photos').replaceChildren(...[
    ['before', 'Photo avant'], ['after', 'Photo après'],
  ].map(([key, title]) => {
    const pane = document.createElement('div');
    pane.className = 'comparison-photo';
    pane.innerHTML = `<label>${title}<select></select></label>
      <img alt="Aperçu de la photo ${key === 'before' ? 'avant' : 'après'}" hidden />
      <label class="file-button">Importer cette photo<input type="file" accept="image/jpeg,image/png,image/webp" class="file-input" /></label>`;
    const select = pane.querySelector('select');
    select.add(new Option('Choisir une photo', ''));
    photos.forEach((image, index) => select.add(new Option(`${photoLabel(image, index)}${image.hidden ? ' · masquée' : ''}`, image.src)));
    select.value = draft.comparison[key] ?? '';
    select.addEventListener('change', () => { draft.comparison[key] = select.value; setDirty(); });
    const preview = pane.querySelector('img');
    const show = () => {
      preview.hidden = !select.value;
      if (select.value) preview.src = select.value;
    };
    show();
    select.addEventListener('change', show);
    pane.querySelector('[type=file]').addEventListener('change', (event) => {
      const file = event.target.files[0];
      event.target.value = '';
      if (!file) return;
      run(async () => {
        uploadStatus('Import de la photo du comparatif…');
        const src = await uploadPhoto(file);
        (draft.images ??= []).push({ src, caption: file.name.replace(/\.[^.]+$/, '') });
        draft.comparison[key] = src;
        setDirty();
        renderMedia();
        uploadStatus('Photo du comparatif prête. Enregistrez pour la publier.');
      }, true);
    });
    return pane;
  }));
}

$('show-comparison').addEventListener('change', (event) => {
  draft.comparison.enabled = event.target.checked ? undefined : false;
  setDirty();
});

$('swap-comparison').addEventListener('click', () => {
  const pair = draft.comparison;
  [pair.before, pair.after] = [pair.after, pair.before];
  setDirty();
  renderComparison();
});

function photoLabel(image, index) {
  return `${index + 1}. ${image.caption || 'Photo'}${image.year == null ? '' : ` · ${image.year}`}`;
}

$('comparison-mode').addEventListener('change', (event) => {
  const mode = event.target.value;
  draft.comparison = mode === 'pair' ? {} : (mode === 'off' ? false : undefined);
  setDirty();
  renderComparison();
});

function uploadStatus(text, error = false) {
  $('upload-status').textContent = text;
  $('upload-status').classList.toggle('error', error);
}

async function upload(blob, type) {
  if (blob.size > MAX_UPLOAD) throw new Error(`Fichier trop lourd (${(blob.size / 1048576).toFixed(1)} Mo, 5,8 Mo maximum).`);
  const r = await api('/api/media', { method: 'POST', headers: { 'content-type': type }, body: blob });
  return r.src;
}

// Photos are shrunk in the browser (longest side 1600 px, JPEG) before upload.
async function shrinkImage(file) {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, MAX_IMAGE_SIDE / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * k);
  c.height = Math.round(bmp.height * k);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close();
  return canvasBlob(c);
}

function canvasBlob(canvas) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error('Impossible de préparer cette image.')), 'image/jpeg', 0.86);
  });
}

async function uploadPhoto(file) {
  return upload(await shrinkImage(file), 'image/jpeg');
}

function uploadVideo(file) {
  uploadStatus('Envoi de la vidéo…');
  const type = file.type || (/\.webm$/i.test(file.name) ? 'video/webm' : 'video/mp4');
  return upload(file, type);
}

$('add-photo').addEventListener('change', (ev) => {
  const files = [...ev.target.files];
  ev.target.value = '';
  if (!files.length) return;
  run(async () => {
    for (const [n, file] of files.entries()) {
      uploadStatus(`Envoi de la photo ${n + 1} / ${files.length}…`);
      const src = await uploadPhoto(file);
      (draft.images ??= []).push({ src, caption: file.name.replace(/\.[^.]+$/, '') });
      setDirty();
      renderMedia();
    }
    uploadStatus('Photos prêtes. Enregistrez pour les publier.');
  }, true);
});

$('add-video').addEventListener('change', (ev) => {
  const file = ev.target.files[0];
  ev.target.value = '';
  if (!file) return;
  run(async () => {
    const src = await uploadVideo(file);
    (draft.images ??= []).push({ video: { src }, caption: file.name.replace(/\.[^.]+$/, '') });
    setDirty();
    renderMedia();
    uploadStatus('Vidéo ajoutée. Pensez à enregistrer.');
  }, true);
});

$('add-video-link').addEventListener('click', () => {
  (draft.images ??= []).push({ video: {} });
  setDirty();
  renderMedia();
  $('media').lastElementChild.querySelector('[data-video=src]').focus();
});

$('add-link').addEventListener('click', () => {
  const list = (draft.images ??= []);
  list.push({});
  setDirty();
  renderMedia();
  $('media').lastElementChild.querySelector('[data-k=src]').focus();
});

// ---------------------------------------------------------------- cards and quizzes
function renderLinkedCard() {
  const card = content.cards.find((entry) => entry.target.kind === itemKind() && entry.target.id === selected);
  $('linked-card').disabled = !selected || !writable.has('cards');
  $('linked-card').textContent = card ? 'Modifier la carte et son quiz' : 'Créer une carte ou un quiz';
  $('linked-status').textContent = !selected ? 'Enregistrez d’abord cette fiche.'
    : card?.quiz?.length ? (card.quizEnabled === false ? 'Quiz masqué' : `${card.quiz.length} question(s)`) : 'Sans quiz';
}

$('linked-card').addEventListener('click', () => {
  if (!selected || !writable.has('cards') || !canLeave()) return;
  const target = { kind: itemKind(), id: selected };
  const item = items(target.kind).find((entry) => entry.id === selected);
  const card = content.cards.find((entry) => entry.target.kind === target.kind && entry.target.id === target.id);
  const photo = item.images?.find((image) => image.src && !image.video) ?? item.images?.find((image) => image.src);
  openSection('cards');
  edit(card?.id ?? '', {
    target, title: item.title, year: Math.floor(item.year ?? photo?.year ?? EPOCHS.at(-1).from),
    front: photo?.src ?? '', back: item.text ?? '', quiz: [],
  });
});

function targetValue(target) {
  return target ? `${target.kind}:${target.id}` : '';
}

function renderCardForm() {
  const target = $('card-target');
  target.replaceChildren(new Option('Choisir une fiche', ''));
  const used = new Set(content.cards.filter((card) => card.id !== selected).map((card) => targetValue(card.target)));
  for (const [kind, label] of [['event', 'Événements'], ['place', 'Lieux']]) {
    const group = document.createElement('optgroup');
    group.label = label;
    [...items(kind)].sort((a, b) => a.title.localeCompare(b.title, 'fr')).forEach((item) => {
      const value = targetValue({ kind, id: item.id });
      if (!used.has(value)) group.append(new Option(item.title, value));
    });
    target.append(group);
  }
  target.value = targetValue(draft.target);
  $('card-front').value = draft.front ?? '';
  renderFrontOptions();
  $('quiz-enabled').checked = !!draft.quiz?.length && draft.quizEnabled !== false;
  renderQuestions();
}

function renderFrontOptions() {
  const item = draft.target && items(draft.target.kind).find((entry) => entry.id === draft.target.id);
  const choices = $('card-photo');
  choices.replaceChildren(new Option('Choisir parmi les photos de la fiche', ''));
  (item?.images ?? []).filter((image) => image.src).forEach((image, index) => {
    choices.add(new Option(photoLabel(image, index), image.src));
  });
  choices.disabled = choices.options.length < 2;
  renderFront();
}

function renderFront() {
  const image = $('front-preview');
  const path = $('card-front').value.trim();
  image.hidden = !path;
  if (path) image.src = path;
  const choices = $('card-photo');
  choices.value = path;
  if (!choices.value) choices.selectedIndex = 0;
}

$('card-target').addEventListener('change', (event) => {
  const [kind, id] = event.target.value.split(':');
  draft.target = id ? { kind, id } : undefined;
  if (id) {
    const item = items(kind).find((entry) => entry.id === id);
    const photo = item.images?.find((image) => image.src);
    field('title').value ||= item.title;
    field('year').value ||= Math.floor(item.year ?? photo?.year ?? EPOCHS.at(-1).from);
    field('text').value ||= item.text ?? '';
    $('card-front').value ||= photo?.src ?? '';
  }
  renderFrontOptions();
  setDirty();
});
$('card-front').addEventListener('input', renderFront);
$('card-photo').addEventListener('change', (event) => {
  if (event.target.value) $('card-front').value = event.target.value;
  renderFront();
  setDirty();
});
$('upload-front').addEventListener('change', (event) => {
  const file = event.target.files[0];
  event.target.value = '';
  if (!file) return;
  run(async () => {
    uploadStatus('Préparation de la photo du recto…');
    $('card-front').value = await uploadPhoto(file);
    renderFront();
    setDirty();
    uploadStatus('Recto prêt. Enregistrez pour le publier.');
  }, true);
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
  const e = structuredClone(draft);
  e.title = field('title').value.trim();
  if (!e.title) throw new Error('Saisissez un titre.');
  e.year = field('year').value === '' ? undefined : field('year').valueAsNumber;
  e.hidden = field('published').checked ? undefined : true;
  if (!selected) {
    const base = slug(`${e.title}${e.year == null ? '' : `-${Math.floor(e.year)}`}`);
    e.id = base;
    for (let n = 2; content[section].some((item) => item.id === e.id); n++) e.id = `${base}-${n}`;
  }
  if (isCard()) {
    e.back = field('text').value.trim();
    e.front = $('card-front').value.trim();
    e.quizEnabled = $('quiz-enabled').checked ? undefined : false;
    return e;
  }
  e.date = field('date').value.trim() || undefined;
  e.text = field('text').value.trim() || undefined;
  e.audio = field('audio').checked ? undefined : false;
  e.highlight = section === 'events' && field('highlight').checked || undefined;
  e.place = positioned() ? enteredPosition() : null;
  if (positioned() && !e.place) throw new Error('Indiquez une position dans la région de Montbéliard.');
  e.placeVerified = e.place && field('approx').checked ? false : undefined;
  e.placeNote = e.place ? field('placeNote').value.trim() || undefined : undefined;
  e.sources = (e.sources ?? []).filter((s) => s.label?.trim() || s.url?.trim());
  return e;
}

async function saveAll(changes, message) {
  const r = await api('/api/events', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ...changes, baseVersion: version }),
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
  const linked = isCard() ? null : content.cards.find((card) => card.target.kind === itemKind() && card.target.id === e.id);
  if (!confirm(linked
    ? `Supprimer « ${e.title} » et sa carte « ${linked.title} » du site ?`
    : `Supprimer « ${e.title} » du site ?`)) return;
  const changes = { [section]: content[section].filter((item) => item.id !== e.id) };
  if (linked && writable.has('cards')) changes.cards = content.cards.filter((card) => card.id !== linked.id);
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
