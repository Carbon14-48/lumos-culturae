import { mediaLayout } from './media-layout.js';

const comparableText = (text) => (text ?? '').normalize('NFC').replace(/[\p{P}\s]+/gu, ' ').trim().toLowerCase();

function mergeImages(item, card) {
  const { main, annexes } = mediaLayout(item);
  const candidates = [main, ...annexes];
  if (card?.media && (!main || (!main.video && card.media.video))) candidates.unshift(card.media);
  else if (card?.media) candidates.push(card.media);
  candidates.push(...(card?.annexes ?? []));

  const images = [];
  for (const candidate of candidates.filter(Boolean)) {
    const same = images.find((image) => image.src === candidate.src
      && image.video?.src === candidate.video?.src && image.video?.start === candidate.video?.start
      && image.video?.end === candidate.video?.end
      && (!image.after || !candidate.after || image.after.src === candidate.after.src));
    if (same) {
      for (const [field, value] of Object.entries(candidate)) same[field] ??= value;
    } else images.push({ ...candidate, role: images.length ? 'annex' : 'primary' });
  }
  return images;
}

export function catalogMemories({ memories, events = [], places = [], cards = [] }) {
  if (Array.isArray(memories)) {
    const cardsByAlias = new Map(cards.map((card) => [`card:${card.id}`, card]));
    return memories.map((memory) => {
      if (Array.isArray(memory.quiz)) return memory;
      const card = memory.aliases?.map((alias) => cardsByAlias.get(alias)).find(Boolean);
      return card ? { ...memory, quiz: card.quiz, quizEnabled: memory.quizEnabled ?? card.quizEnabled } : memory;
    });
  }
  const originals = [
    ...events.map((item) => ({ item, kind: 'event' })),
    ...places.map((item) => ({ item, kind: 'place' })),
  ];
  const byAlias = new Map(originals.map((entry) => [`${entry.kind}:${entry.item.id}`, entry]));
  const independent = [];
  for (const card of cards) {
    const linked = card.target && byAlias.get(`${card.target.kind}:${card.target.id}`);
    const matches = originals.filter(({ item }) => item.id === card.id);
    const original = linked ?? (matches.length === 1 ? matches[0] : undefined);
    const sameSubject = original && (original.item.id === card.id
      || comparableText(original.item.title) === comparableText(card.title));
    if (sameSubject && !card.hidden && !original.card) original.card = card;
    else independent.push({ item: card, kind: 'card', linked });
  }

  const used = new Set();
  return [...originals, ...independent].map(({ item, kind, card, linked }) => {
    let id = item.id;
    for (let suffix = 2; used.has(id); suffix++) id = `${item.id}-${suffix}`;
    used.add(id);
    const standalone = kind === 'card';
    const quizCard = standalone ? item : card;
    const baseText = standalone ? item.back : item.text;
    const supplement = comparableText(baseText) === comparableText(card?.back) ? '' : card?.back;
    const text = [baseText, supplement].filter(Boolean).join('\n\n');
    const position = (card?.place ? card : null) ?? (item.place ? item : linked?.item) ?? item;
    const year = item.year ?? card?.year;
    return {
      id, title: item.title, year, date: item.date, text,
      aliases: [`${kind}:${item.id}`, ...(card ? [`card:${card.id}`] : [])],
      quiz: quizCard?.quiz, quizEnabled: quizCard?.quizEnabled,
      voiceId: item.id,
      audio: standalone || text !== (baseText ?? '') ? false : item.audio,
      images: mergeImages(standalone ? {} : item, standalone ? item : card),
      sources: item.sources, place: position.place ?? null,
      placeVerified: position.placeVerified, placeNote: position.placeNote,
      mapVisibility: !Number.isFinite(year) ? 'always'
        : position.mapVisibility ?? (kind === 'place' || position === linked?.item ? 'always' : 'around'),
      mapYearRadius: position.mapYearRadius,
      timeline: kind !== 'place' && Number.isFinite(year),
      highlight: item.highlight, hidden: item.hidden,
    };
  });
}

export function findMemory(memories, id, type = 'memory') {
  const alias = `${type}:${id}`;
  return type === 'memory'
    ? memories.find((memory) => memory.id === id)
    : memories.find((memory) => memory.aliases?.includes(alias));
}
