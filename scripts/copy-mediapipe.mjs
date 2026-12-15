// Copies MediaPipe's WASM runtime (≈15 MB, not committed) into public/
// so the site serves it itself: works offline on the table, no CDN.
import { copyFileSync, mkdirSync } from 'node:fs';

const from = 'node_modules/@mediapipe/tasks-vision/wasm';
const to = 'public/mediapipe/wasm';
mkdirSync(to, { recursive: true });
for (const f of ['vision_wasm_internal.js', 'vision_wasm_internal.wasm']) {
  copyFileSync(`${from}/${f}`, `${to}/${f}`);
}
