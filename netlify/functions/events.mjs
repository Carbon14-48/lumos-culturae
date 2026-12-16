// /api/events
// Public events, places and collectible cards. Each edited list replaces its
// shipped counterpart. All edits share one version so linked changes are saved together.

import { readFile } from 'node:fs/promises';
import { stores } from './lib/store.mjs';
import { json, requireAdmin } from './lib/auth.mjs';
import { CATALOG_FORMAT, COLLECTIONS, normalizeCatalog } from '../../src/catalog-format.js';
import { catalogMemories } from '../../src/memories.js';

export const config = { path: '/api/events' };

const KEY = 'events';

async function shipped(file) {
  const contents = await readFile(new URL(`../../public/data/${file}`, import.meta.url), 'utf8');
  return JSON.parse(contents);
}

async function loadCatalog(saved) {
  const [events, places, cards, originals] = await Promise.all([
    saved.events ?? shipped('events.json').then((data) => data.events),
    saved.places ?? shipped('postcards.geojson').then((data) => data.features.map((feature) => ({
      ...feature.properties, place: feature.geometry.coordinates,
    }))),
    saved.cards,
    shipped('cards.json').then((data) => data.cards),
  ]);
  return normalizeCatalog({ events, places, cards: cards ?? originals }, originals, { recoverMissingTargets: true });
}

function targetExists(card, events, places) {
  return !card.target || (card.target.kind === 'event' ? events : places).some((item) => item.id === card.target.id);
}

function publishedItems(items) {
  return items.filter((item) => !item.hidden).map((item) => ({
    ...item, images: item.images?.filter((image) => !image.hidden),
  }));
}

export default async function handler(req) {
  const { data } = stores();
  if (req.method === 'GET') {
    const adminView = new URL(req.url).searchParams.get('view') === 'admin';
    const denied = adminView && requireAdmin(req);
    if (denied) return denied;
    const saved = await data.get(KEY, { type: 'json' }) ?? {};
    const { events, places, cards } = await loadCatalog(saved);
    const memories = catalogMemories({ memories: saved.memories, events, places, cards });
    const shownEvents = adminView ? events : publishedItems(events);
    const shownPlaces = adminView ? places : publishedItems(places);
    return json({
      format: CATALOG_FORMAT, events: shownEvents, places: shownPlaces,
      memories: adminView ? memories : publishedItems(memories).map((memory) =>
        memory.quizEnabled === false ? { ...memory, quiz: [] } : memory),
      cards: adminView ? cards.filter((card) => targetExists(card, events, places)) : cards
        .filter((card) => !card.hidden && targetExists(card, shownEvents, shownPlaces))
        .map((card) => ({
          ...card, annexes: card.annexes?.filter((image) => !image.hidden),
          quiz: card.quizEnabled === false ? [] : card.quiz,
        })),
      version: saved.version ?? 0, updated: saved.updated,
      source: saved.memories || saved.events || saved.places || saved.cards ? 'admin' : 'file',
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
  const stamp = { format: CATALOG_FORMAT, version: current + 1, updated: new Date().toISOString() };
  let next = stamp;
  if (req.method === 'PUT') {
    let body;
    try { body = await req.json(); } catch { return json({ error: 'JSON invalide.' }, 400); }
    if (!body || typeof body !== 'object') return json({ error: 'Contenu invalide.' }, 400);
    if (body.format !== CATALOG_FORMAT) {
      return json({ error: 'Actualisez l’administration avant d’enregistrer dans le nouveau format.' }, 409);
    }
    if (body.baseVersion !== current) return conflict();
    if ('memories' in body) {
      try {
        next = { ...saved, memories: validateMemories(body.memories), ...stamp };
      } catch (error) {
        return json({ error: error.message }, 400);
      }
    } else {
      if (saved.memories) return json({ error: 'Actualisez l’administration pour modifier les souvenirs.' }, 409);
      const edited = COLLECTIONS.filter((key) => key in body);
      if (!edited.length) {
        return json({ error: 'Aucune liste à enregistrer.' }, 400);
      }
      if (edited.some((key) => !Array.isArray(body[key]))) return json({ error: 'Une liste de fiches est attendue.' }, 400);
      try {
        const catalog = await loadCatalog(saved);
        const changes = Object.fromEntries(edited.map((key) => [key, body[key]]));
        const proposed = { ...catalog, ...changes };
        const validators = { events: validateEvents, places: (list) => validateItems(list, 'place'), cards: validateCards };
        for (const key of edited) proposed[key] = validators[key](proposed[key]);
        const missing = proposed.cards.find((card) => !targetExists(card, proposed.events, proposed.places));
        if (missing) throw new Error(`La fiche associée à la carte « ${missing.title} » est introuvable.`);
        // Upgrade existing overrides without freezing the lists still supplied by the files.
        const storedSections = COLLECTIONS.filter((key) => key in saved || edited.includes(key));
        next = { ...Object.fromEntries(storedSections.map((key) => [key, proposed[key]])), ...stamp };
      } catch (error) {
        return json({ error: error.message }, 400);
      }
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

function validateImage(img, where, photoOnly = false) {
  if (!img || typeof img !== 'object') throw new Error(`${where} : média invalide.`);
  if (photoOnly && (img.video || img.after)) throw new Error(`${where} : une photo seule est attendue.`);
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
    role: !photoOnly && ['primary', 'annex'].includes(img.role) ? img.role : undefined,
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
  if (img.after) {
    if (!out.src) throw new Error(`${where} : associez d’abord une photo avant.`);
    out.after = validateImage(img.after, `${where}, photo après`, true);
    if (out.after.src === out.src) throw new Error(`${where} : choisissez deux photos différentes pour le comparatif.`);
    if (img.comparisonEnabled === false) out.comparisonEnabled = false;
  }
  return JSON.parse(JSON.stringify(out));   // drop undefined fields
}

function validateList(list, label, validate, limit = 500) {
  if (!Array.isArray(list) || list.length > limit) throw new Error(`${label} : liste de ${limit} entrées maximum attendue.`);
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

function validateMapPosition(item, title, year, required = false) {
  if (item.place == null) {
    if (required) throw new Error(`« ${title} » : position obligatoire pour un lieu.`);
    return { place: null };
  }
  if (!Array.isArray(item.place) || item.place.length !== 2) throw new Error(`« ${title} » : coordonnées invalides.`);
  const [lon, lat] = item.place.map(Number);
  if (!(lon > 5 && lon < 8 && lat > 46 && lat < 49)) throw new Error(`« ${title} » : position hors de la région.`);
  const mode = item.mapVisibility;
  if (mode != null && !['always', 'around'].includes(mode)) throw new Error(`« ${title} » : visibilité du repère invalide.`);
  const radius = mode === 'around' ? num(item.mapYearRadius, `« ${title} », années autour du repère`) : undefined;
  if (mode === 'around' && year == null) throw new Error(`« ${title} » : une année est requise pour limiter l’affichage du repère.`);
  if (radius != null && (!Number.isInteger(radius) || radius < 0 || radius > 310)) {
    throw new Error(`« ${title} » : fenêtre d’affichage de 0 à 310 ans attendue.`);
  }
  return {
    place: [lon, lat].map((value) => Number(value.toFixed(5))),
    placeVerified: item.placeVerified === false ? false : undefined,
    placeNote: str(item.placeNote, 300, `« ${title} », note de position`),
    mapVisibility: mode ?? undefined,
    mapYearRadius: radius,
  };
}

function validateItems(list, kind) {
  const event = kind === 'event';
  const memory = kind === 'memory';
  const annexLimit = memory ? 81 : 40;
  return validateList(list, memory ? 'Souvenirs' : event ? 'Événements' : 'Lieux', (e, { id, title }) => {
    const year = yearOf(e.year, title, event);
    if (e.images != null && !Array.isArray(e.images)) throw new Error(`« ${title} » : liste de médias attendue.`);
    const images = e.images ?? [];
    const sources = Array.isArray(e.sources) ? e.sources : [];
    if (images.filter((image) => image?.role === 'annex').length > annexLimit || sources.length > 20) {
      throw new Error(`« ${title} » : ${annexLimit} annexes et 20 sources maximum.`);
    }
    const out = {
      id,
      year,
      date: str(e.date, 120, `« ${title} », date`),
      title,
      text: str(e.text, memory ? 12002 : 6000, `« ${title} », texte`),
      sources: sources.map((s, k) => ({
        label: str(s?.label, 300, `« ${title} », source ${k + 1}`) ?? 'Source',
        url: linkUrl(s?.url, `« ${title} », source ${k + 1}`),
      })),
      ...validateMapPosition(e, title, year, kind === 'place'),
      highlight: (event || memory) && year != null && e.highlight ? true : undefined,
      hidden: e.hidden === true ? true : undefined,
      images: images.map((img, k) => validateImage(img, `« ${title} », média ${k + 1}`)),
      audio: e.audio === false ? false : undefined,
    };
    if (memory) {
      out.timeline = year != null && e.timeline !== false;
      out.voiceId = str(e.voiceId, 80, `« ${title} », identifiant de narration`);
      if (out.voiceId && !/^[a-z0-9-]+$/.test(out.voiceId)) throw new Error(`« ${title} » : identifiant de narration invalide.`);
      if (e.aliases != null && (!Array.isArray(e.aliases) || e.aliases.length > 3
          || e.aliases.some((alias) => typeof alias !== 'string' || !/^(event|place|card):[a-z0-9-]{1,80}$/.test(alias)))) {
        throw new Error(`« ${title} » : ancien lien invalide.`);
      }
      out.aliases = e.aliases;
      if (e.quiz != null) out.quiz = validateQuiz(e.quiz, title);
      if (e.quizEnabled === false) out.quizEnabled = false;
    }
    if (out.images.some((image) => !image.role)) throw new Error(`« ${title} » : indiquez le rôle de chaque média.`);
    if (out.images.filter((image) => image.role === 'primary').length > 1) {
      throw new Error(`« ${title} » : une seule photo principale est possible.`);
    }
    if (!out.images.length) delete out.images;
    if (!out.sources.length) delete out.sources;
    return JSON.parse(JSON.stringify(out));
  }, memory ? 1500 : 500);
}

export const validateEvents = (list) => validateItems(list, 'event');

function validateMemories(list) {
  const memories = validateItems(list, 'memory');
  const aliases = memories.flatMap((memory) => memory.aliases ?? []);
  if (new Set(aliases).size !== aliases.length) throw new Error('Un ancien lien est associé à plusieurs souvenirs.');
  return memories;
}

function validateQuiz(quiz, title) {
  if (!Array.isArray(quiz) || quiz.length > 20) throw new Error(`« ${title} » : 20 questions maximum.`);
  return quiz.map((question, index) => {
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
  });
}

function validateCards(list) {
  const targets = new Set();
  return validateList(list, 'Cartes à collectionner', (card, { id, title }) => {
    const target = card.target;
    if (target != null) {
      if (!['event', 'place'].includes(target.kind) || typeof target.id !== 'string' || !/^[a-z0-9-]+$/.test(target.id)) {
        throw new Error(`« ${title} » : fiche associée invalide.`);
      }
      const key = `${target.kind}:${target.id}`;
      if (targets.has(key)) throw new Error(`« ${title} » : cette fiche a déjà une carte à collectionner.`);
      targets.add(key);
    }
    const front = mediaUrl(card.media?.src, `« ${title} », photo principale`);
    const media = validateImage({ ...card.media, src: front }, `« ${title} », photo principale`);
    if (card.annexes != null && (!Array.isArray(card.annexes) || card.annexes.length > 40)) {
      throw new Error(`« ${title} » : 40 annexes maximum.`);
    }
    const annexes = card.annexes?.map((image, index) => validateImage(image, `« ${title} », annexe ${index + 1}`));
    const year = yearOf(card.year, title, true);
    return {
      id, title, year,
      media, annexes,
      back: str(card.back, 6000, `« ${title} », verso`) ?? '',
      hidden: card.hidden === true ? true : undefined,
      quizEnabled: card.quizEnabled === false ? false : undefined,
      target: target ? { kind: target.kind, id: target.id } : undefined,
      ...validateMapPosition(card, title, year),
      quiz: validateQuiz(card.quiz ?? [], title),
    };
  });
}
