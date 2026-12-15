// /api/admin/check  GET (admin): 200 if the password is right. Used by the
// admin page's login screen.

import { json, requireAdmin } from './lib/auth.mjs';

export const config = { path: '/api/admin/check' };

export default async function handler(req) {
  return requireAdmin(req) ?? json({ ok: true });
}
