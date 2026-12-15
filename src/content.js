// The public site can also run on static hosting with the files in public/data.
async function local(path) {
  const response = await fetch(`/data/${path}`);
  if (!response.ok) throw new Error(`Catalogue indisponible (${response.status}).`);
  return response.json();
}

export async function shippedContent() {
  const [events, places, cards] = await Promise.all([
    local('events.json'), local('postcards.geojson'), local('cards.json'),
  ]);
  return {
    events: events.events,
    places: places.features.map((feature) => ({ ...feature.properties, place: feature.geometry.coordinates })),
    cards: cards.cards,
  };
}

async function fetchContent() {
  try {
    const response = await fetch('/api/events');
    if (response.ok && response.headers.get('content-type')?.includes('application/json')) {
      const data = await response.json();
      if (Array.isArray(data.events)) {
        if (Array.isArray(data.places) && Array.isArray(data.cards)) return data;
        const defaults = await shippedContent();
        return { ...defaults, events: data.events };
      }
    }
  } catch { /* use the shipped collection */ }
  return shippedContent();
}

let content;
export const loadContent = () => (content ??= fetchContent());
