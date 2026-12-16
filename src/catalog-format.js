import { YEAR_MAX } from './epochs.js';

export const CATALOG_FORMAT = 3;
export const COLLECTIONS = ['events', 'places', 'cards'];

const isModern = (image) => !image.video && !!image.src && (image.src.startsWith('/photos/') || image.year >= YEAR_MAX);

function photo(image) {
  if (!image) return undefined;
  const { role, video, ai, after, comparisonEnabled, ...still } = image;
  return still;
}

function withComparison(image, after, enabled) {
  if (!image) return undefined;
  const second = photo(image.after ?? after);
  return {
    ...image,
    after: second?.src === image.src ? undefined : second,
    comparisonEnabled: (image.comparisonEnabled ?? enabled) === false ? false : undefined,
  };
}

function normalizeGallery(item, kind) {
  const { images = [], comparison, comparisonEnabled, ...entry } = item;
  const assigned = images.some((image) => image.role);
  let before;
  let after;
  if (assigned) {
    before = images.find((image) => image.role === 'primary');
    after = images.find((image) => image.role === 'after');
  } else if (comparison && typeof comparison === 'object') {
    before = images.find((image) => image.src && image.src === comparison.before);
    after = images.find((image) => image.src && image.src === comparison.after && image !== before);
  } else if (comparison == null && kind === 'place') {
    before = images.find((image) => image.src && !image.video && image.year != null && !isModern(image));
    if (before) after = images.find(isModern);
  }
  if (!assigned && !before) before = images.find((image) => image !== after);
  const annexes = images.filter((image) => image !== before && (image !== after || !before || image.video));
  const enabled = comparisonEnabled ?? (comparison === false || comparison?.enabled === false ? false : undefined);
  const gallery = [
    ...(before ? [{ ...withComparison(before, after, enabled), role: 'primary' }] : []),
    ...annexes.map((image) => ({ ...withComparison(image), role: 'annex' })),
  ];
  return { ...entry, images: gallery.length ? gallery : undefined };
}

function normalizeCard(card, target, original, { recoverMissingTargets }) {
  const { front, after, comparisonEnabled, annexes, ...entry } = card;
  if (recoverMissingTargets && !target) delete entry.target;
  // An explicit choice in the editor is authoritative, even without a video
  // or an after-photo. Only older cards still depend on their linked gallery.
  if (entry.media) {
    const { role, ...main } = entry.media;
    return { ...entry, media: withComparison({ ...main, src: main.src ?? front }, after, comparisonEnabled),
      annexes: annexes?.map((image) => withComparison(image)) };
  }

  const images = (target?.images ?? []).filter((image) => !image.hidden);
  const matchingPhoto = images.find((image) => image.src === front);
  const matchingFilm = images.find((image) => image.src === front && image.video);
  const originalMedia = original?.media?.src === front ? original.media : undefined;
  const clip = matchingFilm ?? originalMedia;
  const main = photo(matchingPhoto) ?? {};
  const matchingBefore = matchingPhoto?.after ? matchingPhoto : images.find((image) => image.role === 'primary');
  return {
    ...entry,
    media: front ? withComparison({ ...main, src: front, video: clip?.video, ai: clip?.ai },
      after ?? matchingBefore?.after, comparisonEnabled ?? matchingBefore?.comparisonEnabled) : undefined,
    annexes: annexes?.map((image) => withComparison(image)),
  };
}

export function normalizeCatalog(catalog, originalCards = [], options = {}) {
  const events = catalog.events.map((item) => normalizeGallery(item, 'event'));
  const places = catalog.places.map((item) => normalizeGallery(item, 'place'));
  const targets = new Map([
    ...events.map((item) => [`event:${item.id}`, item]),
    ...places.map((item) => [`place:${item.id}`, item]),
  ]);
  const originals = new Map(originalCards.map((card) => [card.id, card]));
  const cards = catalog.cards.map((card) => {
    const target = card.target && targets.get(`${card.target.kind}:${card.target.id}`);
    return normalizeCard(card, target, originals.get(card.id), options);
  });
  return { events, places, cards };
}
