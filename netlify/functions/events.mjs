// /api/events
//   GET     the events shown on the site: the admin-edited list if there is one,
//           otherwise the file shipped with the site (public/data/events.json).
//   PUT     (admin) save the whole list. Body: { events, baseVersion }.
//           Refused with 409 if someone else saved in the meantime.
//   DELETE  (admin) forget the edited list: back to the shipped file.

import { stores } from './lib/store.mjs';
import { json, requireAdmin } from './lib/auth.mjs';

export const config = { path: '/api/events' };

const KEY = 'events';

async function shippedEvents(req) {
  const r = await fetch(new URL('/data/events.json', req.url));
  if (!r.ok) throw new Error(`events.json: ${r.status}`);
  return (await r.json()).events;
}

export default async function handler(req) {
  const { data } = stores();

  if (req.method === 'GET') {
    const saved = await data.get(KEY, { type: 'json' });
    if (saved) return json({ events: saved.events, version: saved.version, updated: saved.updated, source: 'admin' });
    return json({ events: await shippedEvents(req), version: 0, source: 'file' });
  }

  const denied = requireAdmin(req);
  if (denied) return denied;

  if (req.method === 'PUT') {
    let body;
    try { body = await req.json(); } catch { return json({ error: 'JSON invalide.' }, 400); }
    let events;
    try { events = validateEvents(body.events); } catch (e) { return json({ error: e.message }, 400); }
    const saved = await data.get(KEY, { type: 'json' });
    const current = saved?.version ?? 0;
    if (body.baseVersion !== current) {
      return json({ error: "Quelqu'un d'autre a modifié les événements entre-temps. Rechargez la page.", version: current }, 409);
    }
    const next = { events, version: current + 1, updated: new Date().toISOString() };
    await data.setJSON(KEY, next);
    return json({ ok: true, version: next.version, updated: next.updated });
  }

  if (req.method === 'DELETE') {
    await data.delete(KEY);
    return json({ ok: true, version: 0 });
  }

  return json({ error: 'Méthode non permise.' }, 405);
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
    src: mediaUrl(img.src, `${where}, image`),
    caption: str(img.caption, 300, `${where}, légende`),
    desc: str(img.desc, 2000, `${where}, description`),
    year: num(img.year, `${where}, année`),
    approx: img.approx ? true : undefined,
    credit: str(img.credit, 500, `${where}, crédit`),
    url: linkUrl(img.url, `${where}, lien`),
    cote: str(img.cote, 60, `${where}, cote`),
    ai: img.ai ? true : undefined,
  };
  if (img.video) {
    out.video = {
      src: mediaUrl(img.video.src, `${where}, vidéo`),
      start: num(img.video.start, `${where}, début`),
      end: num(img.video.end, `${where}, fin`),
      repeat: num(img.video.repeat, `${where}, répétitions`),
    };
  }
  return JSON.parse(JSON.stringify(out));   // drop undefined fields
}

export function validateEvents(list) {
  if (!Array.isArray(list)) throw new Error('Liste d’événements attendue.');
  if (list.length > 500) throw new Error('Trop d’événements (500 maximum).');
  const ids = new Set();
  return list.map((e, i) => {
    const where = `Événement ${i + 1}`;
    if (!e || typeof e !== 'object') throw new Error(`${where} : invalide.`);
    const id = str(e.id, 80, `${where}, identifiant`);
    if (!id || !/^[a-z0-9-]+$/.test(id)) throw new Error(`${where} : identifiant invalide.`);
    if (ids.has(id)) throw new Error(`${where} : identifiant « ${id} » en double.`);
    ids.add(id);
    const title = str(e.title, 200, `${where}, titre`);
    if (!title) throw new Error(`${where} : titre obligatoire.`);
    const year = num(e.year, `${where}, année`);
    if (year == null || year < 1000 || year > 2100) throw new Error(`« ${title} » : année entre 1000 et 2100 obligatoire.`);
    let place = null;
    if (Array.isArray(e.place)) {
      const [lon, lat] = e.place.map(Number);
      if (!(lon > 5 && lon < 8 && lat > 46 && lat < 49)) throw new Error(`« ${title} » : position hors de la région.`);
      place = [Math.round(lon * 1e5) / 1e5, Math.round(lat * 1e5) / 1e5];
    }
    const out = {
      id,
      year,
      date: str(e.date, 120, `« ${title} », date`),
      title,
      text: str(e.text, 6000, `« ${title} », texte`),
      sources: (Array.isArray(e.sources) ? e.sources : []).slice(0, 20).map((s, k) => ({
        label: str(s?.label, 300, `« ${title} », source ${k + 1}`) ?? 'Source',
        url: linkUrl(s?.url, `« ${title} », source ${k + 1}`),
      })),
      place,
      placeVerified: place && e.placeVerified === false ? false : undefined,
      placeNote: place ? str(e.placeNote, 300, `« ${title} », note de position`) : undefined,
      highlight: e.highlight ? true : undefined,
      images: (Array.isArray(e.images) ? e.images : []).slice(0, 40).map((img, k) => validateImage(img, `« ${title} », média ${k + 1}`)),
      audio: e.audio === false ? false : undefined,
    };
    if (!out.images.length) delete out.images;
    if (!out.sources.length) delete out.sources;
    return JSON.parse(JSON.stringify(out));
  });
}
