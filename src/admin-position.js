import maplibregl from 'maplibre-gl';
import { EPOCHS, CAMERA_BOUNDS } from './epochs.js';

const $ = (id) => document.getElementById(id);
const dialog = $('position-dialog');
const town = [6.7985, 47.5082];
let map, pin, pending, complete;

function coordinates() {
  const lon = $('position-lon').valueAsNumber;
  const lat = $('position-lat').valueAsNumber;
  return lon > 5 && lon < 8 && lat > 46 && lat < 49 ? [lon, lat] : null;
}

function refresh(center = false) {
  const point = pending.place;
  $('position-selection').textContent = pending.invalid ? 'Vérifiez les deux coordonnées.'
    : point ? point[1].toFixed(5) + ', ' + point[0].toFixed(5) : 'Aucun repère sélectionné.';
  $('apply-position').disabled = !!pending.invalid;
  $('clear-position').disabled = !point;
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

for (const id of ['position-lon', 'position-lat']) {
  $(id).addEventListener('input', () => {
    const place = coordinates();
    pending.invalid = !place;
    if (place) pending.place = place;
    refresh();
  });
  $(id).addEventListener('change', () => refresh(true));
}
$('clear-position').onclick = () => setPosition(null);
function finish(value) {
  const resolve = complete;
  complete = undefined;
  dialog.close();
  resolve?.(value);
}
$('cancel-position').onclick = () => finish();
$('apply-position').onclick = () => finish({ place: pending.place });
dialog.addEventListener('cancel', (event) => {
  event.preventDefault();
  finish();
});

export function choosePosition(place) {
  pending = { place: place ?? null };
  $('position-lon').value = pending.place?.[0] ?? '';
  $('position-lat').value = pending.place?.[1] ?? '';
  dialog.showModal();
  try { ensureMap(); }
  catch { $('picker').hidden = true; }
  refresh(true);
  requestAnimationFrame(() => { if (dialog.open) map?.resize(); });
  return new Promise((resolve) => { complete = resolve; });
}
