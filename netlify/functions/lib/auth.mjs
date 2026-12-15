// The admin password lives in the ADMIN_PASSWORD environment variable
// (Netlify: Site configuration > Environment variables). Requests send it in
// the "x-admin-password" header.

import { createHash, timingSafeEqual } from 'node:crypto';

const digest = (s) => createHash('sha256').update(String(s)).digest();

export const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), {
  status,
  headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers },
});

// Returns null when allowed, or the error Response to send.
export function requireAdmin(req) {
  const expected = process.env.ADMIN_PASSWORD;
  if (!expected) {
    return json({ error: "Le mot de passe admin n'est pas configuré (variable ADMIN_PASSWORD sur Netlify)." }, 503);
  }
  const given = req.headers.get('x-admin-password') ?? '';
  // Compare hashes so the comparison takes the same time whatever the input.
  if (!timingSafeEqual(digest(given), digest(expected))) {
    return json({ error: 'Mot de passe incorrect.' }, 401);
  }
  return null;
}
