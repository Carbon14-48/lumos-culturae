// /api/events
// Public events, places and collectible cards. Each edited list replaces its
// shipped counterpart. All edits share one version so linked changes are saved together.

import { readFile } from 'node:fs/promises';
import { stores } from './lib/store.mjs';
import { json, requireAdmin } from './lib/auth.mjs';

export const config = { path: '/api/events' };

const KEY = 'events';

async function shipped(file) {
  const contents = await readFile(new URL(`../../public/data/${file}`, import.meta.url), 'utf8');
  return JSON.parse(contents);
}

function visibleContent(saved) {
  return Promise.all([
    saved.events ?? shipped('events.json').then((data) => data.events),
    saved.places ?? shipped('postcards.geojson').then((data) => data.features.map((feature) => ({
      ...feature.properties, place: feature.geometry.coordinates,
    }))),
    saved.cards ?? shipped('cards.json').then((data) => data.cards),
  ]);
}

function targetExists(card, events, places) {
  return (card.target.kind === 'event' ? events : places).some((item) => item.id === card.target.id);
}

function publishedItems(items) {
  return items.filter((item) => !item.hidden).map((item) => {
    const images = item.images?.filter((image) => !image.hidden);
    const pair = item.comparison;
    const comparison = pair && (pair.enabled === false
      || ![pair.before, pair.after].every((src) => src && images?.some((image) => image.src === src)))
      ? false : pair;
    return { ...item, images, comparison };
  });
}

export default async function handler(req) {
  const { data } = stores();
  if (req.method === 'GET') {
    const adminView = new URL(req.url).searchParams.get('view') === 'admin';
    const denied = adminView && requireAdmin(req);
    if (denied) return denied;
    const saved = await data.get(KEY, { type: 'json' }) ?? {};
    const [events, places, cards] = await visibleContent(saved);
    const shownEvents = adminView ? events : publishedItems(events);
    const shownPlaces = adminView ? places : publishedItems(places);
    return json({
      events: shownEvents, places: shownPlaces,
      cards: adminView ? cards.filter((card) => targetExists(card, events, places)) : cards
        .filter((card) => !card.hidden && targetExists(card, shownEvents, shownPlaces))
        .map((card) => card.quizEnabled === false ? { ...card, quiz: [] } : card),
      version: saved.version ?? 0, updated: saved.updated,
      source: saved.events || saved.places || saved.cards ? 'admin' : 'file',
    });
  }

  const denied = requireAdmin(req);
  if (denied) return denied;
  if (!['PUT', 'DELETE'].includes(req.method)) return json({ error: 'Méthode non permise.' }, 405);

  const stored = await data.getWithMetadata(KEY, { type: 'json' });
  const saved = stored?.data ?? {};
  const current = saved.version ?? 0;
  const conflict = () => json({
    error: 'Le contenu a changé entre-temps. Rechargez les données avant de recommencer.',
    version: current,
  }, 409);
  const stamp = { version: current + 1, updated: new Date().toISOString() };
  let next = stamp;
  if (req.method === 'PUT') {
    let body;
    try { body = await req.json(); } catch { return json({ error: 'JSON invalide.' }, 400); }
    if (!body || typeof body !== 'object') return json({ error: 'Contenu invalide.' }, 400);
    if (body.baseVersion !== current) return conflict();
    if (!['events', 'places', 'cards'].some((key) => key in body)) {
      return json({ error: 'Aucune liste à enregistrer.' }, 400);
    }
    next = { ...saved, ...stamp };
    try {
      if ('events' in body) next.events = validateEvents(body.events);
      if ('places' in body) next.places = validateItems(body.places, 'place');
      if ('cards' in body) {
        next.cards = validateCards(body.cards);
        const [events, places] = await visibleContent(next);
        const missing = next.cards.find((card) => !targetExists(card, events, places));
        if (missing) throw new Error(`La carte « ${missing.title} » doit être liée à un lieu ou à un événement existant.`);
      }
    } catch (error) {
      return json({ error: error.message }, 400);
    }
  } else {
    const version = new URL(req.url).searchParams.get('version');
    if (version !== null && Number(version) !== current) return conflict();
  }

  const result = await data.setJSON(KEY, next, stored ? { onlyIfMatch: stored.etag } : { onlyIfNew: true });
  return result.modified ? json({ ok: true, ...stamp }) : conflict();
}

// ---------------------------------------------------------------- validation
// Only known fields are kept; text is plain text (the site never renders it as
// HTML); links must be http(s) or files of the site.

const str = (v, max, field) => {
  if (v == null || v === '') return undefined;
  if (typeof v !== 'string') throw new Error(`${field} : texte attendu.`);
  return v.slice(0, max);
};
const num = (v, field) => {
  if (v == null || v === '') return undefined;
  const n = Number(v);
  if (!Number.isFinite(n)) throw new Error(`${field} : nombre attendu.`);
  return n;
};
const isLink = (u) => /^https?:\/\//i.test(u);
const isSiteFile = (u) => /^\/(archives|photos|videos|api\/media)\/[\w.%\-/]+$/.test(u);
const mediaUrl = (u, field) => {
  const s = str(u, 2000, field);
  if (!s || !(isSiteFile(s) || isLink(s))) throw new Error(`${field} : adresse de fichier invalide.`);
  return s;
};
const linkUrl = (u, field) => {
  const s = str(u, 2000, field);
  if (s && !isLink(s)) throw new Error(`${field} : le lien doit commencer par http:// ou https://.`);
  return s;
};

function validateImage(img, where) {
  if (!img || typeof img !== 'object') throw new Error(`${where} : média invalide.`);
  const out = {
    src: img.video && !img.src ? undefined : mediaUrl(img.src, `${where}, image`),
    caption: str(img.caption, 300, `${where}, légende`),
    desc: str(img.desc, 2000, `${where}, description`),
    year: num(img.year, `${where}, année`),
    approx: img.approx ? true : undefined,
    credit: str(img.credit, 500, `${where}, crédit`),
    url: linkUrl(img.url, `${where}, lien`),
    cote: str(img.cote, 60, `${where}, cote`),
    ai: img.video && img.ai ? true : undefined,
    hidden: img.hidden === true ? true : undefined,
  };
  if (img.video) {
    out.video = {
      src: mediaUrl(img.video.src, `${where}, vidéo`),
      start: num(img.video.start, `${where}, début`),
      end: num(img.video.end, `${where}, fin`),
      repeat: num(img.video.repeat, `${where}, répétitions`),
    };
    const { start = 0, end = Infinity, repeat = 1 } = out.video;
    if (start < 0 || end <= start || !Number.isInteger(repeat) || repeat < 1) {
      throw new Error(`${where} : vérifiez la durée de l’extrait et le nombre de lectures.`);
    }
  }
  return JSON.parse(JSON.stringify(out));   // drop undefined fields
}

function validateList(list, label, validate) {
  if (!Array.isArray(list) || list.length > 500) throw new Error(`${label} : liste de 500 entrées maximum attendue.`);
  const ids = new Set();
  return list.map((e, i) => {
    const where = `${label} · entrée ${i + 1}`;
    if (!e || typeof e !== 'object') throw new Error(`${where} : invalide.`);
    const id = str(e.id, 80, `${where}, identifiant`);
    if (!id || !/^[a-z0-9-]+$/.test(id)) throw new Error(`${where} : identifiant invalide.`);
    if (ids.has(id)) throw new Error(`${where} : identifiant « ${id} » en double.`);
    ids.add(id);
    const title = str(e.title, 200, `${where}, titre`);
    if (!title?.trim()) throw new Error(`${where} : titre obligatoire.`);
    return validate(e, { id, title });
  });
}

function yearOf(value, title, required) {
  const year = num(value, `« ${title} », année`);
  if (year == null ? required : year < 1000 || year > 2100) {
    throw new Error(`« ${title} » : indiquez une année entre 1000 et 2100.`);
  }
  return year;
}

function validateItems(list, kind) {
  const event = kind === 'event';
  return validateList(list, event ? 'Événements' : 'Lieux', (e, { id, title }) => {
    let place = null;
    if (Array.isArray(e.place)) {
      const [lon, lat] = e.place.map(Number);
      if (!(lon > 5 && lon < 8 && lat > 46 && lat < 49)) throw new Error(`« ${title} » : position hors de la région.`);
      place = [Math.round(lon * 1e5) / 1e5, Math.round(lat * 1e5) / 1e5];
    }
    if (!event && !place) throw new Error(`« ${title} » : position obligatoire pour un lieu.`);
    const images = Array.isArray(e.images) ? e.images : [];
    const sources = Array.isArray(e.sources) ? e.sources : [];
    if (images.length > 40 || sources.length > 20) {
      throw new Error(`« ${title} » : 40 médias et 20 sources maximum.`);
    }
    const out = {
      id,
      year: yearOf(e.year, title, event),
      date: str(e.date, 120, `« ${title} », date`),
      title,
      text: str(e.text, 6000, `« ${title} », texte`),
      sources: sources.map((s, k) => ({
        label: str(s?.label, 300, `« ${title} », source ${k + 1}`) ?? 'Source',
        url: linkUrl(s?.url, `« ${title} », source ${k + 1}`),
      })),
      place,
      placeVerified: place && e.placeVerified === false ? false : undefined,
      placeNote: place ? str(e.placeNote, 300, `« ${title} », note de position`) : undefined,
      highlight: event && e.highlight ? true : undefined,
      hidden: e.hidden === true ? true : undefined,
      images: images.map((img, k) => validateImage(img, `« ${title} », média ${k + 1}`)),
      audio: e.audio === false ? false : undefined,
    };
    if (e.comparison === false) out.comparison = false;
    else if (e.comparison != null) {
      const { before, after, enabled } = e.comparison;
      const photos = new Set(out.images.map((image) => image.src).filter(Boolean));
      if ((before && (!photos.has(before) || before === after))
        || (after && !photos.has(after)) || (enabled !== false && (!before || !after))) {
        throw new Error(`« ${title} » : sélectionnez deux photos distinctes pour le comparatif.`);
      }
      out.comparison = { before, after, enabled: enabled === false ? false : undefined };
    }
    if (!out.images.length) delete out.images;
    if (!out.sources.length) delete out.sources;
    return JSON.parse(JSON.stringify(out));
  });
}

export const validateEvents = (list) => validateItems(list, 'event');

function validateCards(list) {
  const targets = new Set();
  return validateList(list, 'Cartes à collectionner', (card, { id, title }) => {
    const target = card.target;
    if (!['event', 'place'].includes(target?.kind) || typeof target.id !== 'string' || !/^[a-z0-9-]+$/.test(target.id)) {
      throw new Error(`« ${title} » : choisissez un lieu ou un événement.`);
    }
    const key = `${target.kind}:${target.id}`;
    if (targets.has(key)) throw new Error(`« ${title} » : cette fiche a déjà une carte à collectionner.`);
    targets.add(key);
    const quiz = card.quiz ?? [];
    if (!Array.isArray(quiz) || quiz.length > 20) throw new Error(`« ${title} » : 20 questions maximum.`);
    return {
      id, title, year: yearOf(card.year, title, true),
      front: mediaUrl(card.front, `« ${title} », recto`),
      back: str(card.back, 6000, `« ${title} », verso`) ?? '',
      hidden: card.hidden === true ? true : undefined,
      quizEnabled: card.quizEnabled === false ? false : undefined,
      target: { kind: target.kind, id: target.id },
      quiz: quiz.map((question, index) => {
        const label = `« ${title} », question ${index + 1}`;
        const text = str(question?.question, 500, label)?.trim();
        if (!text) throw new Error(`${label} : saisissez une question.`);
        if (!Array.isArray(question.choices) || question.choices.length < 2 || question.choices.length > 8) {
          throw new Error(`${label} : ajoutez entre 2 et 8 réponses.`);
        }
        const choices = question.choices.map((choice) => str(choice, 500, label)?.trim());
        if (choices.some((choice) => !choice)) throw new Error(`${label} : remplissez toutes les réponses.`);
        const { answer } = question;
        if (answer !== null && (!Number.isInteger(answer) || answer < 0 || answer >= choices.length)) {
          throw new Error(`${label} : indiquez la bonne réponse ou acceptez toutes les réponses.`);
        }
        return { question: text, choices, answer, intro: str(question.intro, 600, label), explain: str(question.explain, 800, label) };
      }),
    };
  });
}
