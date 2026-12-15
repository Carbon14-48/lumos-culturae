// Admin panel: add, modify and delete events, with photos / videos (or none).
// Talks to /api/events and /api/media (netlify/functions/). The password is
// kept for the browser tab only (sessionStorage).

import '@fontsource/cormorant-garamond/700.css';
import '@fontsource/source-sans-3/400.css';
import '@fontsource/source-sans-3/600.css';
import 'maplibre-gl/dist/maplibre-gl.css';
import './admin.css';
import maplibregl from 'maplibre-gl';
import { EPOCHS, CAMERA_BOUNDS } from './epochs.js';

const $ = (id) => document.getElementById(id);
const PW_KEY = 'lumos-admin-password';
const MAX_IMAGE_SIDE = 1600;
const MAX_UPLOAD = 5.8 * 1024 * 1024;
const TOWN = [6.7985, 47.5082];

let events = [];
let version = 0;
let selected = null;   // id being edited, or '' for a new event
let draft = null;      // the event being edited (a copy)
let picker = null;
let pin = null;

// ---------------------------------------------------------------- API
const password = () => sessionStorage.getItem(PW_KEY) ?? '';
async function api(path, opts = {}) {
  const r = await fetch(path, {
    ...opts,
    headers: { 'x-admin-password': password(), ...(opts.headers ?? {}) },
  });
  const body = (r.headers.get('content-type') ?? '').includes('json') ? await r.json() : null;
  if (!r.ok) {
    const err = new Error(body?.error ?? `Erreur ${r.status}`);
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
  if (await tryLogin($('password').value)) start();
});
$('logout').addEventListener('click', () => { sessionStorage.removeItem(PW_KEY); location.reload(); });

(async () => {
  if (password() && await tryLogin(password())) start();
  else $('login').hidden = false;
})();

async function start() {
  $('login').hidden = true;
  $('app').hidden = false;
  await reload();
}

async function reload() {
  const r = await fetch('/api/events').then((x) => x.json());
  events = r.events;
  version = r.version;
  status(r.source === 'admin'
    ? `Liste modifiée dans l'admin · ${events.length} événements · enregistrée le ${new Date(r.updated).toLocaleString('fr-FR')}`
    : `Liste d'origine du site · ${events.length} événements`);
  renderList();
}

function status(text) { $('status').textContent = text; }

// ---------------------------------------------------------------- list
function renderList() {
  const q = $('search').value.trim().toLowerCase();
  const sorted = [...events].sort((a, b) => a.year - b.year);
  $('list').replaceChildren(...sorted
    .filter((e) => !q || `${e.title} ${e.date ?? ''} ${e.year}`.toLowerCase().includes(q))
    .map((e) => {
      const li = document.createElement('li');
      const b = document.createElement('button');
      b.className = e.id === selected ? 'on' : '';
      const photos = (e.images ?? []).filter((i) => !i.video).length;
      const videos = (e.images ?? []).filter((i) => i.video).length;
      b.innerHTML = '<span class="y"></span><span class="t"></span><span class="badges"></span>';
      b.querySelector('.y').textContent = Math.floor(e.year);
      b.querySelector('.t').textContent = e.title;
      b.querySelector('.badges').textContent = [
        photos && `${photos} photo${photos > 1 ? 's' : ''}`,
        videos && `${videos} vidéo${videos > 1 ? 's' : ''}`,
        !e.place && 'sans position',
        e.highlight && 'visite',
      ].filter(Boolean).join(' · ');
      b.addEventListener('click', () => select(e.id));
      li.append(b);
      return li;
    }));
}
$('search').addEventListener('input', renderList);
$('new-event').addEventListener('click', () => select(''));

// ---------------------------------------------------------------- form
const form = $('form');
const field = (name) => form.elements[name];

function select(id) {
  selected = id;
  const original = id ? events.find((e) => e.id === id) : null;
  draft = original ? structuredClone(original) : { id: '', title: '', year: '', images: [], sources: [], place: null };
  $('empty-editor').hidden = true;
  form.hidden = false;
  $('form-error').textContent = '';
  $('form-title').textContent = original ? original.title : 'Nouvel événement';
  $('form-id').textContent = original ? `identifiant : ${original.id}` : '';
  $('delete').hidden = !original;
  field('title').value = draft.title ?? '';
  field('year').value = draft.year ?? '';
  field('date').value = draft.date ?? '';
  field('text').value = draft.text ?? '';
  field('highlight').checked = !!draft.highlight;
  field('approx').checked = draft.placeVerified === false;
  field('placeNote').value = draft.placeNote ?? '';
  form.querySelector(`[name=placeMode][value=${draft.place ? 'map' : 'none'}]`).checked = true;
  showPlace();
  renderMedia();
  renderSources();
  renderList();
  form.scrollIntoView({ block: 'start' });
}

$('cancel').addEventListener('click', () => select(selected));

// ---------------------------------------------------------------- place
function showPlace() {
  const onMap = form.querySelector('[name=placeMode]:checked').value === 'map';
  $('place-box').hidden = !onMap;
  if (!onMap) return;
  ensurePicker();
  const at = draft.place ?? null;
  if (at) {
    pin.setLngLat(at).addTo(picker);
    picker.jumpTo({ center: at, zoom: Math.max(picker.getZoom(), 15) });
  } else {
    pin.remove();
  }
  $('coords').textContent = at ? `Position : ${at[1].toFixed(5)}, ${at[0].toFixed(5)}` : 'Pas encore placé.';
  requestAnimationFrame(() => picker.resize());
}
form.querySelectorAll('[name=placeMode]').forEach((r) => r.addEventListener('change', showPlace));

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
    draft.place = [Math.round(lngLat.lng * 1e5) / 1e5, Math.round(lngLat.lat * 1e5) / 1e5];
    pin.setLngLat(draft.place).addTo(picker);
    $('coords').textContent = `Position : ${draft.place[1].toFixed(5)}, ${draft.place[0].toFixed(5)}`;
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
    row.querySelector('button').addEventListener('click', () => { draft.sources.splice(i, 1); renderSources(); });
    return row;
  }));
}
$('add-source').addEventListener('click', () => {
  (draft.sources ??= []).push({ label: '', url: '' });
  renderSources();
});

// ---------------------------------------------------------------- media
function renderMedia() {
  const list = draft.images ?? [];
  if (!list.length) {
    $('media').innerHTML = '<p class="none">Aucun média : l\'événement s\'ouvrira directement sur son texte.</p>';
    return;
  }
  $('media').replaceChildren(...list.map((img, i) => {
    const card = document.createElement('div');
    card.className = 'media-item';
    card.innerHTML = `
      <div class="preview"></div>
      <div class="fields">
        <span class="kind"></span>
        <label>Légende <input data-k="caption" maxlength="300" /></label>
        <label>Description <input data-k="desc" maxlength="2000" /></label>
        <div class="row">
          <label>Année <input data-k="year" type="number" step="1" /></label>
          <label class="check"><input data-k="approx" type="checkbox" /> environ</label>
          ${img.video ? '<label class="check"><input data-k="ai" type="checkbox" /> animation IA</label>' : ''}
        </div>
        <label>Crédit <input data-k="credit" maxlength="500" placeholder="ex. Archives municipales de Montbéliard" /></label>
        <label>Lien vers l'original <input data-k="url" type="url" maxlength="2000" placeholder="https://…" /></label>
      </div>
      <div class="order">
        <button type="button" data-a="up" aria-label="Monter">↑</button>
        <button type="button" data-a="down" aria-label="Descendre">↓</button>
        <button type="button" data-a="del" class="danger" aria-label="Retirer">×</button>
      </div>`;
    card.querySelector('.kind').textContent = img.video ? 'Vidéo' : 'Photo';
    const preview = card.querySelector('.preview');
    if (img.video) {
      const v = document.createElement('video');
      v.src = img.video.src; v.poster = img.src; v.controls = true; v.muted = true; v.preload = 'none';
      preview.append(v);
    } else {
      const im = document.createElement('img');
      im.src = img.src; im.alt = '';
      preview.append(im);
    }
    card.querySelectorAll('[data-k]').forEach((input) => {
      const k = input.dataset.k;
      if (input.type === 'checkbox') {
        input.checked = !!img[k];
        input.addEventListener('change', () => { img[k] = input.checked || undefined; });
      } else {
        input.value = img[k] ?? '';
        input.addEventListener('input', () => {
          img[k] = input.value === '' ? undefined : (input.type === 'number' ? Number(input.value) : input.value);
        });
      }
    });
    card.querySelector('[data-a=up]').disabled = i === 0;
    card.querySelector('[data-a=down]').disabled = i === list.length - 1;
    card.querySelector('.order').addEventListener('click', (ev) => {
      const a = ev.target.closest('button')?.dataset.a;
      if (!a) return;
      if (a === 'del') list.splice(i, 1);
      if (a === 'up') [list[i - 1], list[i]] = [list[i], list[i - 1]];
      if (a === 'down') [list[i + 1], list[i]] = [list[i], list[i + 1]];
      renderMedia();
    });
    return card;
  }));
}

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
  return new Promise((res) => c.toBlob(res, 'image/jpeg', 0.86));
}

// A video also needs a still picture (poster / bubble on the map): taken from
// its first second.
function videoPoster(file) {
  return new Promise((resolve, reject) => {
    const v = document.createElement('video');
    v.muted = true; v.preload = 'auto'; v.playsInline = true;
    v.src = URL.createObjectURL(file);
    v.onloadeddata = () => { v.currentTime = Math.min(0.5, (v.duration || 1) / 2); };
    v.onseeked = () => {
      const k = Math.min(1, MAX_IMAGE_SIDE / Math.max(v.videoWidth, v.videoHeight));
      const c = document.createElement('canvas');
      c.width = Math.round(v.videoWidth * k);
      c.height = Math.round(v.videoHeight * k);
      c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
      URL.revokeObjectURL(v.src);
      c.toBlob(resolve, 'image/jpeg', 0.85);
    };
    v.onerror = () => reject(new Error('Vidéo illisible par le navigateur.'));
  });
}

$('add-photo').addEventListener('change', async (ev) => {
  const files = [...ev.target.files];
  ev.target.value = '';
  for (const [n, file] of files.entries()) {
    try {
      uploadStatus(`Envoi de la photo ${n + 1} / ${files.length}…`);
      const src = await upload(await shrinkImage(file), 'image/jpeg');
      (draft.images ??= []).push({ src, caption: file.name.replace(/\.[^.]+$/, '') });
      renderMedia();
    } catch (e) { uploadStatus(e.message, true); return; }
  }
  uploadStatus(`${files.length > 1 ? 'Photos ajoutées' : 'Photo ajoutée'}. Pensez à enregistrer.`);
});

$('add-video').addEventListener('change', async (ev) => {
  const file = ev.target.files[0];
  ev.target.value = '';
  if (!file) return;
  try {
    if (file.size > MAX_UPLOAD) throw new Error(`Vidéo trop lourde (${(file.size / 1048576).toFixed(1)} Mo, 5,8 Mo maximum). Raccourcissez-la ou réduisez sa qualité.`);
    uploadStatus('Préparation de l\'image de la vidéo…');
    const poster = await upload(await videoPoster(file), 'image/jpeg');
    uploadStatus('Envoi de la vidéo…');
    const src = await upload(file, file.type || 'video/mp4');
    (draft.images ??= []).push({ src: poster, video: { src }, caption: file.name.replace(/\.[^.]+$/, '') });
    renderMedia();
    uploadStatus('Vidéo ajoutée. Pensez à enregistrer.');
  } catch (e) { uploadStatus(e.message, true); }
});

// ---------------------------------------------------------------- save / delete
const slug = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'evenement';

function readForm() {
  const e = structuredClone(draft);
  e.title = field('title').value.trim();
  e.year = Number(field('year').value);
  e.date = field('date').value.trim() || undefined;
  e.text = field('text').value.trim() || undefined;
  e.highlight = field('highlight').checked || undefined;
  const onMap = form.querySelector('[name=placeMode]:checked').value === 'map';
  if (!onMap) e.place = null;
  if (onMap && !e.place) throw new Error('Cliquez sur la carte pour placer l\'événement, ou choisissez « Sans position ».');
  e.placeVerified = onMap && field('approx').checked ? false : undefined;
  e.placeNote = onMap ? field('placeNote').value.trim() || undefined : undefined;
  e.sources = (e.sources ?? []).filter((s) => s.label?.trim() || s.url?.trim());
  if (!e.id) {
    const base = slug(`${e.title}-${Math.floor(e.year)}`);
    let id = base;
    for (let n = 2; events.some((x) => x.id === id); n++) id = `${base}-${n}`;
    e.id = id;
  }
  // The recorded narration reads the old text: once the text changes, the
  // site reads the new one with the browser's voice instead.
  const before = events.find((x) => x.id === e.id);
  if (before && (before.text ?? '') !== (e.text ?? '')) e.audio = false;
  return e;
}

async function saveAll(next, message) {
  const r = await api('/api/events', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ events: next, baseVersion: version }),
  });
  events = next;
  version = r.version;
  status(`${message} · ${events.length} événements · ${new Date(r.updated).toLocaleTimeString('fr-FR')}`);
}

form.addEventListener('submit', async (ev) => {
  ev.preventDefault();
  $('form-error').textContent = '';
  try {
    const e = readForm();
    const next = selected ? events.map((x) => (x.id === selected ? e : x)) : [...events, e];
    await saveAll(next, `« ${e.title} » enregistré, visible sur le site`);
    select(e.id);
  } catch (err) {
    $('form-error').textContent = err.message;
    if (err.status === 409) await reload();
  }
});

$('delete').addEventListener('click', async () => {
  const e = events.find((x) => x.id === selected);
  if (!e || !confirm(`Supprimer « ${e.title} » du site ?`)) return;
  try {
    await saveAll(events.filter((x) => x.id !== selected), `« ${e.title} » supprimé`);
    selected = null;
    form.hidden = true;
    $('empty-editor').hidden = false;
    renderList();
  } catch (err) { $('form-error').textContent = err.message; }
});

$('reset-all').addEventListener('click', async () => {
  if (!confirm('Revenir à la liste d\'origine ? Toutes les modifications faites dans l\'admin seront perdues.')) return;
  try {
    await api('/api/events', { method: 'DELETE' });
    selected = null;
    form.hidden = true;
    $('empty-editor').hidden = false;
    await reload();
  } catch (err) { status(err.message); }
});
