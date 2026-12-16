// One shared state for the whole installation.
// The mouse/keyboard (web version) and the camera tracker (table version)
// both write here; the map only reads from here. That way the table is just
// another input — nothing in the map code changes.

const listeners = new Set();

export const state = {
  year: 2026,         // current year on the timeline (continuous)
  lens: null,         // { x, y } in map-container pixels, or null when hidden
  lensEpoch: 0,       // which epoch is shown inside the lens (the last one = today)
  lensRadius: 160,    // px
  token: null,        // { x, y } of the postcard token, or null
  tableMode: false,   // fullscreen, no on-screen UI
};

export function set(patch) {
  Object.assign(state, patch);
  for (const fn of listeners) fn(state, patch);
}

export function subscribe(fn) {
  listeners.add(fn);
  fn(state, state);
  return () => listeners.delete(fn);
}
