// Hand control with MediaPipe's pretrained Gesture Recognizer.
// Runs entirely in the browser: the webcam image never leaves the computer.
//
//   open hand, moving         → move the map
//   index up, left / right    → travel in time
//   victory, up / down        → zoom in / out
//   fist                      → rest (reposition the hand, nothing moves)
//   thumb up (hold)           → open the nearest event
//   thumb down (hold)         → close the panel
//   OK sign (hold)            → start / stop the guided tour
//     (thumb and index in a ring, other fingers up; detected from the
//      hand landmarks, more reliable than the model's "I love you" class)
//
// Loaded on demand (dynamic import) so visitors who don't use it don't download it.

import { FilesetResolver, GestureRecognizer, DrawingUtils } from '@mediapipe/tasks-vision';
import { icon } from './icons.js';

export const GESTURES = [
  { id: 'Open_Palm', icon: 'hand', label: 'Déplacer la carte', kind: 'move' },
  { id: 'Pointing_Up', icon: 'pointing', turn: 'up', label: 'Voyager dans le temps ←→', kind: 'move' },
  { id: 'Victory', icon: 'fingers-crossed', turn: 'up', label: 'Zoomer ↑ / dézoomer ↓', kind: 'move' },
  { id: 'Closed_Fist', icon: 'fist', label: 'Pause (repositionner la main)', kind: 'rest' },
  { id: 'Thumb_Up', icon: 'thumb-up', label: 'Ouvrir l’événement (maintenir)', kind: 'hold' },
  { id: 'Thumb_Down', icon: 'thumb-down', label: 'Fermer le panneau (maintenir)', kind: 'hold' },
  { id: 'OK_Sign', icon: 'hand-ok', label: 'Visite guidée : signe OK (maintenir)', kind: 'hold' },
];
const BY_ID = Object.fromEntries(GESTURES.map((g) => [g.id, g]));

// Tuning
const STABLE_FRAMES = 3;     // same gesture this many frames before switching mode
const MIN_SCORE = 0.55;      // gesture confidence
const SMOOTH = 0.45;         // 0 = frozen, 1 = raw (exponential smoothing of the hand position)
const DEADZONE = 0.0025;     // ignore tiny jitter (normalised units)
const PAN_GAIN = 1.6;        // hand across the frame ≈ 1.6 screens
const YEARS_GAIN = 420;      // hand across the frame ≈ 420 years
const ZOOM_GAIN = 8;         // hand from top to bottom ≈ 8 zoom levels
const HOLD_MS = 650;         // hold time for thumb up / down and the OK sign
const COOLDOWN_MS = 1500;

/**
 * @param actions { pan(dxPx, dyPx), time(dYears), zoom(dz), open(), close(), tour(), cursor?(x, y) }
 * @returns { stop(), feed(gestureId, x, y, now) }
 */
export async function startHands(actions) {
  const ui = buildPanel();
  ui.status.textContent = 'Chargement du modèle…';

  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: { width: 640, height: 480, facingMode: 'user' }, audio: false,
    });
  } catch (err) {
    ui.status.textContent = 'Caméra indisponible ou refusée : autorisez la caméra dans le navigateur.';
    ui.panel.classList.add('error');
    throw err;
  }
  ui.video.srcObject = stream;
  await ui.video.play();

  const fileset = await FilesetResolver.forVisionTasks('/mediapipe/wasm');
  const make = (delegate) => GestureRecognizer.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: '/mediapipe/gesture_recognizer.task', delegate },
    runningMode: 'VIDEO',
    numHands: 1,
    minHandDetectionConfidence: 0.6,
    minTrackingConfidence: 0.5,
  });
  let recognizer;
  try { recognizer = await make('GPU'); } catch { recognizer = await make('CPU'); }

  const ctx = ui.canvas.getContext('2d');
  const draw = new DrawingUtils(ctx);
  ui.status.textContent = 'Montrez votre main à la caméra.';

  // ------------------------------------------------------------ gesture logic
  let mode = null;            // current gesture id
  let candidate = null, candidateCount = 0;
  let pos = null, last = null;
  let holdStart = 0, fired = false, cooldownUntil = 0;
  let simulated = false;      // tests drive feed() instead of the camera

  function handle(gestureId, score, pt, now) {
    if (!pt) { setMode(null, now); showCursor(null); return; }

    // Debounce: only switch mode when the gesture is stable.
    const g = score >= MIN_SCORE && BY_ID[gestureId] ? gestureId : 'Closed_Fist';
    if (g === candidate) candidateCount++;
    else { candidate = g; candidateCount = 1; }
    if (candidateCount >= STABLE_FRAMES && g !== mode) setMode(g, now);

    pos = pos ? { x: pos.x + (pt.x - pos.x) * SMOOTH, y: pos.y + (pt.y - pos.y) * SMOOTH } : pt;
    showCursor(pos);
    const info = BY_ID[mode];
    if (!info) return;

    if (info.kind === 'move') {
      if (last) {
        let dx = pos.x - last.x, dy = pos.y - last.y;
        if (Math.abs(dx) < DEADZONE) dx = 0;
        if (Math.abs(dy) < DEADZONE) dy = 0;
        if (mode === 'Open_Palm' && (dx || dy)) {
          actions.pan(-dx * innerWidth * PAN_GAIN, -dy * innerHeight * PAN_GAIN);
        }
        if (mode === 'Pointing_Up' && dx) actions.time(dx * YEARS_GAIN);
        if (mode === 'Victory' && dy) actions.zoom(-dy * ZOOM_GAIN);
      }
      last = pos;
    }

    if (info.kind === 'hold') {
      const k = Math.min(1, (now - holdStart) / HOLD_MS);
      ui.rows[mode].style.setProperty('--hold', `${k * 100}%`);
      if (k >= 1 && !fired && now >= cooldownUntil) {
        fired = true;
        cooldownUntil = now + COOLDOWN_MS;
        ui.rows[mode].classList.add('fired');
        if (mode === 'Thumb_Up') actions.open();
        if (mode === 'Thumb_Down') actions.close();
        if (mode === 'OK_Sign') actions.tour();
      }
    }
  }

  function setMode(g, now) {
    if (mode && ui.rows[mode]) {
      ui.rows[mode].classList.remove('on', 'fired');
      ui.rows[mode].style.removeProperty('--hold');
    }
    mode = g;
    last = null;            // movement restarts from the new position: no jump
    holdStart = now;
    fired = false;
    if (g) ui.rows[g].classList.add('on');
    ui.cursor.innerHTML = g ? icon(BY_ID[g].icon, BY_ID[g].turn ?? '') : '';
    ui.status.textContent = g ? BY_ID[g].label : 'Montrez votre main à la caméra.';
  }

  function showCursor(p) {
    ui.cursor.hidden = !p;
    if (p) {
      ui.cursor.style.transform = `translate(${p.x * innerWidth}px, ${p.y * innerHeight}px)`;
      actions.cursor?.(p.x * innerWidth, p.y * innerHeight);
    }
  }

  // ------------------------------------------------------------ camera loop
  let raf = null, lastTime = -1;
  function loop() {
    raf = requestAnimationFrame(loop);
    const v = ui.video;
    if (simulated || v.readyState < 2 || v.currentTime === lastTime) return;
    lastTime = v.currentTime;
    const now = performance.now();
    const r = recognizer.recognizeForVideo(v, now);

    ui.canvas.width = v.videoWidth;
    ui.canvas.height = v.videoHeight;
    ctx.clearRect(0, 0, ui.canvas.width, ui.canvas.height);
    const lm = r.landmarks?.[0];
    if (lm) {
      draw.drawConnectors(lm, GestureRecognizer.HAND_CONNECTIONS, { color: '#fbf6ea', lineWidth: 3 });
      draw.drawLandmarks(lm, { color: '#c9a45c', radius: 3 });
    }
    let top = r.gestures?.[0]?.[0];
    // The OK sign isn't one of the model's classes: recognise it from the landmarks.
    if (lm && isOkSign(lm)) top = { categoryName: 'OK_Sign', score: 1 };
    ui.seen.textContent = top && lm ? `vu : ${SEEN[top.categoryName] ?? '—'} (${Math.round(top.score * 100)} %)` : '';
    // Palm centre (landmark 9) for most gestures, index tip (8) when pointing.
    // The preview is mirrored, so x is flipped to match what the visitor sees.
    const ref = lm && (top?.categoryName === 'Pointing_Up' ? lm[8] : lm[9]);
    handle(top?.categoryName, top?.score ?? 0, ref ? { x: 1 - ref.x, y: ref.y } : null, now);
  }
  raf = requestAnimationFrame(loop);

  return {
    stop() {
      cancelAnimationFrame(raf);
      stream.getTracks().forEach((t) => t.stop());
      recognizer.close();
      ui.panel.remove();
      ui.cursor.remove();
    },
    // For tests and demos without a camera: lumos.hands.feed('Open_Palm', 0.5, 0.5)
    feed(gestureId, x, y, now = performance.now()) {
      simulated = true;
      handle(gestureId, 1, x == null ? null : { x, y }, now);
    },
    get mode() { return mode; },
  };
}

// -------------------------------------------------------------- OK sign
const SEEN = {
  Open_Palm: 'main ouverte', Pointing_Up: 'index levé', Victory: 'V', Closed_Fist: 'poing',
  Thumb_Up: 'pouce levé', Thumb_Down: 'pouce baissé', ILoveYou: '« je t\u2019aime »',
  OK_Sign: 'signe OK', None: 'rien de précis',
};
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, (a.z ?? 0) - (b.z ?? 0));

// Thumb tip touching index tip, middle / ring / little fingers stretched out.
// Distances are relative to the palm size, so it works near or far from the camera.
export function isOkSign(lm) {
  const palm = dist(lm[0], lm[9]);                    // wrist → middle-finger base
  if (palm < 1e-3) return false;
  const pinch = dist(lm[4], lm[8]) / palm < 0.35;
  const extended = [[12, 10], [16, 14], [20, 18]]     // [tip, middle joint]
    .every(([tip, pip]) => dist(lm[0], lm[tip]) > dist(lm[0], lm[pip]) * 1.12);
  return pinch && extended;
}

// -------------------------------------------------------------- panel
function buildPanel() {
  const panel = document.createElement('div');
  panel.id = 'hands';
  panel.className = 'ui';
  panel.innerHTML = `
    <div class="cam">
      <video playsinline muted></video>
      <canvas></canvas>
      <span class="live">caméra locale</span>
    </div>
    <p class="status"></p>
    <p class="seen"></p>
    <ul>${GESTURES.map((g) => `<li data-g="${g.id}" class="${g.kind}"><span>${icon(g.icon, g.turn ?? '')}</span>${g.label}</li>`).join('')}</ul>`;
  document.body.append(panel);

  const cursor = document.createElement('div');
  cursor.id = 'hand-cursor';
  cursor.hidden = true;
  document.body.append(cursor);

  return {
    panel,
    cursor,
    video: panel.querySelector('video'),
    canvas: panel.querySelector('canvas'),
    status: panel.querySelector('.status'),
    seen: panel.querySelector('.seen'),
    rows: Object.fromEntries([...panel.querySelectorAll('li')].map((li) => [li.dataset.g, li])),
  };
}
