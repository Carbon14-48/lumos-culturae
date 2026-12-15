// Storage for the admin panel: Netlify Blobs online, plain files on a laptop.
//
// On Netlify, two blob stores: "lumos-data" (the events list) and
// "lumos-media" (uploaded photos and videos). When LUMOS_LOCAL_STORE is set
// (the Vite dev/preview server does it), the same API writes into that folder
// instead, so the admin panel also works with `npm run dev`.

import { getStore } from '@netlify/blobs';
import { mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';

function fileStore(dir) {
  const path = (key) => join(dir, encodeURIComponent(key));
  return {
    async get(key, opts = {}) {
      try {
        const buf = await readFile(path(key));
        return opts.type === 'json' ? JSON.parse(buf.toString('utf8')) : buf;
      } catch { return null; }
    },
    async getMetadata(key) {
      try { return { metadata: JSON.parse(await readFile(path(key) + '.meta', 'utf8')) }; } catch { return null; }
    },
    async set(key, data, opts = {}) {
      await mkdir(dir, { recursive: true });
      await writeFile(path(key), Buffer.from(data instanceof ArrayBuffer ? new Uint8Array(data) : data));
      await writeFile(path(key) + '.meta', JSON.stringify(opts.metadata ?? {}));
    },
    async setJSON(key, value) {
      await mkdir(dir, { recursive: true });
      await writeFile(path(key), JSON.stringify(value));
    },
    async delete(key) {
      await rm(path(key), { force: true });
      await rm(path(key) + '.meta', { force: true });
    },
  };
}

export function stores() {
  const local = process.env.LUMOS_LOCAL_STORE;
  if (local) {
    return { data: fileStore(join(local, 'data')), media: fileStore(join(local, 'media')) };
  }
  return {
    data: getStore({ name: 'lumos-data', consistency: 'strong' }),
    media: getStore({ name: 'lumos-media', consistency: 'strong' }),
  };
}
