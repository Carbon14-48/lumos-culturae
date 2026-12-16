import maplibregl from 'maplibre-gl';
import { EPOCHS, CAMERA_BOUNDS } from './epochs.js';

const $ = (id) => document.getElementById(id);
const dialog = $('position-dialog');
const town = [6.7985, 47.5082];
const key = (item) => item ? `${item.kind}:${item.id}` : '';
let map, pin, pending, complete;
let candidateMarkers = [];

function coordinates() {
  const lon = $('position-lon').valueAsNumber;
  const lat = $('position-lat').valueAsNumber;
  return lon > 5 && lon < 8 && lat > 46 && lat < 49 ? [lon, lat] : null;
}

function candidate() {
  return pending.candidates?.find((item) => key(item) === key(pending.target));
}

function refresh(center = false) {
  const linked = candidate();
  const point = pending.place ?? linked?.place;
  const selected = $('position-selection');
  selected.textContent = pending.invalid ? 'Vérifiez les deux coordonnées.' : [
    pending.place ? `Repère propre · ${pending.place[1].toFixed(5)}, ${pending.place[0].toFixed(5)}` : '',
    linked ? `Fiche associée · ${linked.title}` : '',
  ].filter(Boolean).join(' · ') || 'Aucun repère sélectionné.';
  $('apply-position').disabled = !!pending.invalid || (pending.required && !pending.place);
  $('clear-position').disabled = pending.required || !pending.place;
  $('unlink-position').hidden = !pending.target;
  if (pin && point) {
    pin.setLngLat(point).addTo(map);
    pin.setDraggable(!!pending.place);
    if (center) map.jumpTo({ center: point, zoom: Math.max(map.getZoom(), 15) });
  } else pin?.remove();
}

function setPosition(coords) {
  pending.place = coords;
  pending.invalid = false;
  $('position-lon').value = coords?.[0] ?? '';
  $('position-lat').value = coords?.[1] ?? '';
  refresh();
}

function ensureMap() {
  if (map) return;
  const today = EPOCHS.at(-1).source;
  map = new maplibregl.Map({
    container: 'picker',
    style: {
      version: 8,
      sources: { plan: today },
      layers: [
        { id: 'bg', type: 'background', paint: { 'background-color': '#ece2cf' } },
        { id: 'plan', type: 'raster', source: 'plan' },
      ],
    },
    center: town,
    zoom: 14.5,
    maxBounds: CAMERA_BOUNDS,
    attributionControl: { compact: true, customAttribution: 'IGN Géoplateforme' },
  });
  map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
  new ResizeObserver(() => map.resize()).observe($('picker'));
  pin = new maplibregl.Marker({ color: '#a2361f', draggable: true });
  const place = ({ lng, lat }) => setPosition([Number(lng.toFixed(5)), Number(lat.toFixed(5))]);
  map.on('click', (event) => place(event.lngLat));
  pin.on('dragend', () => place(pin.getLngLat()));
}

function chooseCandidate(item) {
  pending.target = { kind: item.kind, id: item.id };
  setPosition(null);
  renderCandidates();
  refresh(true);
}

function renderCandidates() {
  const search = (text) => text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
  const query = search($('position-search').value.trim());
  const entries = (pending.candidates ?? []).filter((item) => search(`${item.title} ${item.year ?? ''}`).includes(query));
  const buttons = entries.map((item) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'ghost';
    button.textContent = `${item.title}${item.year == null ? '' : ` · ${Math.floor(item.year)}`}${item.hidden ? ' · masqué' : ''}`;
    button.setAttribute('aria-pressed', key(item) === key(pending.target));
    button.onclick = () => chooseCandidate(item);
    return button;
  });
  $('position-candidates').replaceChildren(...buttons);
  candidateMarkers.forEach((marker) => marker.remove());
  candidateMarkers = [];
  if (!map) return;
  for (const item of entries.filter((entry) => entry.place)) {
    const dot = document.createElement('button');
    dot.type = 'button';
    dot.className = 'position-dot';
    dot.setAttribute('aria-label', `Associer ${item.title}`);
    dot.title = item.title;
    dot.onclick = (event) => { event.stopPropagation(); chooseCandidate(item); };
    candidateMarkers.push(new maplibregl.Marker({ element: dot }).setLngLat(item.place).addTo(map));
  }
}

for (const id of ['position-lon', 'position-lat']) {
  $(id).addEventListener('input', () => {
    const place = coordinates();
    pending.invalid = !place;
    if (place) pending.place = place;
    refresh();
  });
  $(id).addEventListener('change', () => refresh(true));
}
$('position-search').addEventListener('input', renderCandidates);
$('clear-position').onclick = () => setPosition(null);
$('unlink-position').onclick = () => {
  pending.target = undefined;
  renderCandidates();
  refresh();
};
function finish(value) {
  const resolve = complete;
  complete = undefined;
  dialog.close();
  resolve?.(value);
}
$('cancel-position').onclick = () => finish();
$('apply-position').onclick = () => finish({ place: pending.place, target: pending.target });
dialog.addEventListener('cancel', (event) => {
  event.preventDefault();
  finish();
});

export function choosePosition({ place, required, target, candidates }) {
  pending = { place: place ?? null, required, target, candidates };
  $('position-links').hidden = !candidates;
  $('position-search').value = '';
  $('position-lon').value = pending.place?.[0] ?? '';
  $('position-lat').value = pending.place?.[1] ?? '';
  dialog.showModal();
  try { ensureMap(); }
  catch { $('picker').hidden = true; }
  renderCandidates();
  refresh(true);
  requestAnimationFrame(() => { if (dialog.open) map?.resize(); });
  return new Promise((resolve) => { complete = resolve; });
}
