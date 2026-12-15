// Connection to the camera tracker (Python + OpenCV, coming next).
// The tracker sends JSON messages over a websocket. Positions are normalised
// 0..1 across the projected image, so they don't depend on screen size:
//
//   { "type": "time",  "value": 0.42 }            // slider block / hand, 0 = 1716, 1 = today
//   { "type": "lens",  "x": 0.31, "y": 0.55 }     // magnifier object
//   { "type": "lens",  "visible": false }         // magnifier lifted off the table
//   { "type": "token", "x": 0.70, "y": 0.20 }     // postcard token
//   { "type": "token", "visible": false }

import { set } from './state.js';
import { YEAR_MIN, YEAR_MAX } from './epochs.js';

const URL = import.meta.env.VITE_TRACKER_URL ?? 'ws://localhost:8765';

export function connectTracker(mapEl, onStatus) {
  let ws;
  const toPx = (m) => ({ x: m.x * mapEl.clientWidth, y: m.y * mapEl.clientHeight });

  function open() {
    ws = new WebSocket(URL);
    ws.onopen = () => onStatus('connectée');
    ws.onclose = () => { onStatus('—'); setTimeout(open, 3000); };
    ws.onerror = () => ws.close();
    ws.onmessage = (ev) => {
      let m;
      try { m = JSON.parse(ev.data); } catch { return; }
      if (m.type === 'time') set({ year: YEAR_MIN + m.value * (YEAR_MAX - YEAR_MIN) });
      if (m.type === 'lens') set({ lens: m.visible === false ? null : toPx(m) });
      if (m.type === 'token') set({ token: m.visible === false ? null : toPx(m) });
    };
  }
  open();
}
