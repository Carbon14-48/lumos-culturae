// /api/media        POST (admin): upload one photo or video. Raw file in the
//                   body, its type in Content-Type. Answers { src }.
// /api/media/:key   GET: the file (cached for a year: keys are never reused).
//                   DELETE (admin): remove it.

import { randomUUID } from 'node:crypto';
import { stores } from './lib/store.mjs';
import { json, requireAdmin } from './lib/auth.mjs';

export const config = { path: ['/api/media', '/api/media/:key'] };

const TYPES = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp',
  'video/mp4': 'mp4', 'video/webm': 'webm',
};
// Netlify functions accept request bodies up to 6 MB.
const MAX_BYTES = 5.8 * 1024 * 1024;

export default async function handler(req, context) {
  const { media } = stores();
  const key = context?.params?.key;

  if (req.method === 'GET' && key) {
    const meta = await media.getMetadata(key);
    const file = meta && await media.get(key, { type: 'arrayBuffer' });
    if (!file) return new Response('Introuvable', { status: 404 });
    return new Response(file, {
      headers: {
        'content-type': meta.metadata?.contentType ?? 'application/octet-stream',
        'cache-control': 'public, max-age=31536000, immutable',
        'x-content-type-options': 'nosniff',
      },
    });
  }

  const denied = requireAdmin(req);
  if (denied) return denied;

  if (req.method === 'POST' && !key) {
    const type = (req.headers.get('content-type') ?? '').split(';')[0].trim();
    const ext = TYPES[type];
    if (!ext) return json({ error: 'Format non accepté : JPEG, PNG, WebP, MP4 ou WebM.' }, 415);
    const body = await req.arrayBuffer();
    if (!body.byteLength) return json({ error: 'Fichier vide.' }, 400);
    if (body.byteLength > MAX_BYTES) {
      return json({ error: `Fichier trop lourd (${(body.byteLength / 1048576).toFixed(1)} Mo, 5,8 Mo maximum).` }, 413);
    }
    const name = `${randomUUID()}.${ext}`;
    await media.set(name, body, { metadata: { contentType: type, uploaded: new Date().toISOString() } });
    return json({ src: `/api/media/${name}` }, 201);
  }

  if (req.method === 'DELETE' && key) {
    await media.delete(key);
    return json({ ok: true });
  }

  return json({ error: 'Méthode non permise.' }, 405);
}
