// The public site can also run on static hosting with the files in public/data.
import { CATALOG_FORMAT, COLLECTIONS, normalizeCatalog } from './catalog-format.js';
import { catalogMemories } from './memories.js';

async function local(path) {
  const response = await fetch(`/data/${path}`);
  if (!response.ok) throw new Error(`Catalogue indisponible (${response.status}).`);
  return response.json();
}

export async function shippedContent() {
  const [events, places, cards] = await Promise.all([
    local('events.json'), local('postcards.geojson'), local('cards.json'),
  ]);
  const catalog = normalizeCatalog({
    events: events.events,
    places: places.features.map((feature) => ({ ...feature.properties, place: feature.geometry.coordinates })),
    cards: cards.cards,
  }, cards.cards, { recoverMissingTargets: true });
  return { ...catalog, memories: catalogMemories(catalog) };
}

export async function adaptCatalog(data) {
  if (data.format === CATALOG_FORMAT && COLLECTIONS.every((key) => Array.isArray(data[key]))) {
    return { ...data, memories: catalogMemories(data) };
  }
  const defaults = await shippedContent();
  const lists = Object.fromEntries(COLLECTIONS.map((key) => [key, Array.isArray(data[key]) ? data[key] : defaults[key]]));
  const catalog = normalizeCatalog(lists, defaults.cards, { recoverMissingTargets: true });
  return { ...catalog, memories: catalogMemories({ ...catalog, memories: data.memories }) };
}

async function fetchContent() {
  try {
    const response = await fetch('/api/events');
    if (response.ok && response.headers.get('content-type')?.includes('application/json')) {
      const data = await response.json();
      if (Array.isArray(data.events)) return await adaptCatalog(data);
    }
  } catch { /* use the shipped collection */ }
  return shippedContent();
}

let content;
export const loadContent = () => (content ??= fetchContent());
