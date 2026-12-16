// Studio des voix: lets the team record the narration for each tour stop,
// event or place, in the browser. Takes are kept in IndexedDB (a reload
// doesn't lose them) and downloaded as <id>.<ext>; converted to
// public/audio/<id>.mp3 they replace the computer voice on the site.

import '@fontsource/cormorant-garamond/700.css';
import '@fontsource/source-sans-3/400.css';
import '@fontsource/source-sans-3/600.css';
import './studio.css';
import { icon, decorate } from './icons.js';
import { loadContent } from './content.js';
import { readDescription } from './memory-description.js';

decorate();

const $ = (id) => document.getElementById(id);

// ---------------------------------------------------------------- storage
const db = new Promise((resolve, reject) => {
  const req = indexedDB.open('lumos-studio', 1);
  req.onupgradeneeded = () => req.result.createObjectStore('takes');
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
});
async function store(mode, fn) {
  const tx = (await db).transaction('takes', mode);
  return new Promise((resolve, reject) => {
    const r = fn(tx.objectStore('takes'));
    tx.oncomplete = () => resolve(r?.result);
    tx.onerror = () => reject(tx.error);
  });
}
const saveTake = (id, take) => store('readwrite', (s) => s.put(take, id));
const deleteTake = (id) => store('readwrite', (s) => s.delete(id));
const loadTakes = async () => {
  const keys = await store('readonly', (s) => s.getAllKeys());
  const vals = await store('readonly', (s) => s.getAll());
  return Object.fromEntries(keys.map((k, i) => [k, vals[i]]));
};

// ---------------------------------------------------------------- microphone
const MIME = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus', 'audio/webm']
  .find((m) => window.MediaRecorder?.isTypeSupported(m)) ?? '';
const EXT = MIME.includes('mp4') ? 'm4a' : MIME.includes('ogg') ? 'ogg' : 'webm';

let stream = null;
async function mic() {
  if (stream) return stream;
  stream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
  });
  $('mic-status').textContent = 'Micro : prêt';
  $('mic').classList.add('ok');
  // Level meter, so you can see the microphone hears you.
  const ctx = new AudioContext();
  const an = ctx.createAnalyser();
  an.fftSize = 512;
  ctx.createMediaStreamSource(stream).connect(an);
  const buf = new Uint8Array(an.fftSize);
  const bar = $('meter').querySelector('i');
  (function tick() {
    an.getByteTimeDomainData(buf);
    let peak = 0;
    for (const v of buf) peak = Math.max(peak, Math.abs(v - 128));
    bar.style.width = `${Math.min(100, (peak / 128) * 160)}%`;
    bar.classList.toggle('loud', peak > 120);
    requestAnimationFrame(tick);
  })();
  return stream;
}

// ---------------------------------------------------------------- data
const { memories } = await loadContent();
const voiceIds = new Map(memories.map((item) => [item.id, item.voiceId ?? item.id]));
const LISTS = {
  tour: memories.filter((memory) => memory.highlight).sort((a, b) => a.year - b.year),
  memories,
};
let takes = await loadTakes();

// A recording already on the site? (Vite's dev server answers missing files
// with index.html, so check the content type, not just the status.)
// 'synthetic' (generated voice, waiting for a real one), 'recorded', or null.
const online = {};
const generated = fetch('/audio/generated.json').then((r) => (r.ok ? r.json() : {})).catch(() => ({}));
async function checkOnline(id) {
  if (id in online) return online[id];
  let ok = false;
  try {
    const r = await fetch(`/audio/${id}.mp3`, { method: 'HEAD' });
    ok = r.ok && (r.headers.get('content-type') ?? '').startsWith('audio');
  } catch { /* offline */ }
  online[id] = ok ? ((await generated)[id] ? 'synthetic' : 'recorded') : null;
  return online[id];
}

// ---------------------------------------------------------------- UI
let tab = 'tour';
let recording = null;   // { id, recorder, chunks, t0, timer }

const script = (item) => [item.title, item.date, readDescription(item.text)].filter(Boolean).join('. ');
const fmt = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

function render() {
  const list = LISTS[tab];
  $('list').replaceChildren(...list.map((item, n) => card(item, n)));
  list.forEach((item) => checkOnline(item.voiceId ?? item.id).then((st) => {
    const el = document.querySelector(`[data-id="${item.id}"] .online`);
    if (!el) return;
    el.hidden = !st;
    el.classList.toggle('synthetic', st === 'synthetic');
    el.innerHTML = icon(st === 'synthetic' ? 'cog' : 'wax-seal');
    el.append(st === 'synthetic' ? 'voix de synthèse en ligne' : 'voix enregistrée en ligne');
  }));
  summary();
}

function summary() {
  const list = LISTS[tab];
  const done = list.filter((i) => takes[i.id]).length;
  $('summary').textContent = `${done} / ${list.length} enregistré${done > 1 ? 's' : ''} dans ce navigateur`;
  $('download-all').disabled = !Object.keys(takes).length;
}

function card(item, n) {
  const el = document.createElement('article');
  el.dataset.id = item.id;
  el.innerHTML = `
    <div class="head">
      <span class="num">${n + 1}</span>
      <div>
        <p class="date"></p>
        <h2></h2>
      </div>
      <span class="online" hidden title="Une voix est déjà en ligne sur le site"></span>
    </div>
    <p class="script"></p>
    <div class="controls">
      <button class="rec" data-icon="microphone"><span>Enregistrer</span></button>
      <span class="time"></span>
      <audio controls hidden></audio>
      <button class="dl" hidden data-icon="tied-scroll">Télécharger</button>
      <button class="del" hidden title="Supprimer la prise" data-icon="trash-can"></button>
    </div>
    <p class="file"></p>`;
  el.querySelector('.date').textContent = item.date ?? '';
  el.querySelector('h2').textContent = item.title;
  el.querySelector('.script').textContent = script(item);
  el.querySelector('.file').textContent = `Fichier : ${voiceIds.get(item.id)}.${EXT}`;
  el.querySelector('.rec').onclick = () => toggleRecord(item, el);
  el.querySelector('.dl').onclick = () => download(item.id);
  el.querySelector('.del').onclick = async () => {
    await deleteTake(item.id);
    delete takes[item.id];
    showTake(item, el);
    summary();
  };
  decorate(el);
  showTake(item, el);
  return el;
}

function showTake(item, el) {
  const t = takes[item.id];
  const player = el.querySelector('audio');
  if (player.src) URL.revokeObjectURL(player.src);
  player.hidden = !t;
  el.querySelector('.dl').hidden = el.querySelector('.del').hidden = !t;
  el.querySelector('.time').textContent = t ? fmt(t.seconds) : '';
  el.classList.toggle('done', !!t);
  if (t) player.src = URL.createObjectURL(t.blob);
  else player.removeAttribute('src');
}

async function toggleRecord(item, el) {
  if (recording) {
    const same = recording.id === item.id;
    recording.recorder.stop();
    if (same) return;
  }
  try {
    await mic();
  } catch {
    $('mic-status').textContent = 'Micro refusé : autorisez-le dans le navigateur, puis réessayez.';
    $('mic').classList.add('error');
    return;
  }
  const recorder = new MediaRecorder(stream, MIME ? { mimeType: MIME, audioBitsPerSecond: 96000 } : {});
  const chunks = [];
  const t0 = performance.now();
  const btn = el.querySelector('.rec');
  const time = el.querySelector('.time');
  recorder.ondataavailable = (ev) => ev.data.size && chunks.push(ev.data);
  recorder.onstop = async () => {
    clearInterval(recording?.timer);
    recording = null;
    el.classList.remove('recording');
    btn.querySelector('span').textContent = 'Réenregistrer';
    btn.querySelector('svg').outerHTML = icon('microphone');
    const take = {
      blob: new Blob(chunks, { type: recorder.mimeType || MIME }),
      seconds: (performance.now() - t0) / 1000,
      ext: EXT,
      date: new Date().toISOString(),
    };
    if (take.seconds < 1) return;     // a mis-click, not a take
    takes[item.id] = take;
    await saveTake(item.id, take);
    showTake(item, el);
    summary();
  };
  recording = { id: item.id, recorder, timer: setInterval(() => {
    time.textContent = fmt((performance.now() - t0) / 1000);
  }, 250) };
  el.classList.add('recording');
  btn.querySelector('span').textContent = 'Arrêter';
  btn.querySelector('svg').outerHTML = icon('plain-square');
  recorder.start(1000);
}

function download(id) {
  const t = takes[id];
  if (!t) return;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(t.blob);
  a.download = `${voiceIds.get(id) ?? id}.${t.ext}`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

$('download-all').onclick = async () => {
  for (const id of Object.keys(takes)) {
    download(id);
    await new Promise((r) => setTimeout(r, 400));   // browsers block bursts of downloads
  }
};

$('tabs').onclick = (ev) => {
  const t = ev.target.dataset.tab;
  if (!t || recording) return;
  tab = t;
  [...$('tabs').children].forEach((b) => b.classList.toggle('on', b.dataset.tab === t));
  render();
};

if (!window.MediaRecorder) {
  $('mic-status').textContent = 'Ce navigateur ne sait pas enregistrer : utilisez Chrome, Firefox ou Safari récent.';
  $('mic').classList.add('error');
}
render();
