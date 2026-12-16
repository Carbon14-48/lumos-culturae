import { readdir, writeFile } from 'node:fs/promises';
import { extname } from 'node:path';

const publicDir = new URL('../public/', import.meta.url);
const files = await Promise.all(['archives', 'photos', 'videos'].map(async (folder) => {
  const names = await readdir(new URL(`${folder}/`, publicDir));
  return names.filter((name) => /\.(jpe?g|png|webp|mp4|webm)$/i.test(name)).map((name) => ({
    src: `/${folder}/${encodeURIComponent(name)}`,
    name,
    kind: /^\.(mp4|webm)$/i.test(extname(name)) ? 'video' : 'photo',
  }));
}));
await writeFile(new URL('data/media-library.json', publicDir), JSON.stringify(files.flat()));
