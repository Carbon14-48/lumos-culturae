# Lumos Culturae

Montbéliard, 1716 → aujourd'hui: an interactive map for the Hackathon PSM 2026.
Step 1 is a web page you control with a mouse. Step 2 projects the same page onto
a table and swaps the mouse for objects tracked by a camera.

## Deploy

Netlify builds from this repo using `netlify.toml` (`npm run build` → `dist/`).

## Run

```bash
npm install
npm run dev        # http://localhost:5173
```

## Controls (web version)

| Action | Mouse / keyboard | On the table (later) |
|---|---|---|
| Travel in time (1716 → today, year by year) | slider, or ← → to jump between maps and events | slide the block / hand along the edge |
| Open an event | gold year pin, gold dot on the slider, or the red "▶" chip | token on the pin |
| Browse photos in the viewer | ‹ › or Shift+← → | — |
| Magnifier | "Loupe" button or `L`, then move the mouse | move the magnifier object |
| Epoch inside the magnifier | `E` | (choose a fixed one, or a 2nd marker) |
| Place / postcards | click a red pin | put the token on the spot |
| 3D relief + buildings on/off | "3D" button or `3` | (off if the laptop is too slow) |
| Table mode (fullscreen, no UI) | `T` | always on |
| Rotate / tilt the camera | right-drag or Ctrl+drag | fixed view |

Test URLs: `?event=centenaire-cuvier-1911`, `?y=1926`, `?epoch=1&lens=640,330&le=0` (1812, lens showing 1716), `?flat` (2D).

## How it is built

- `src/epochs.js`: the 4 epochs and where each map comes from. **Edit this first.**
- `src/state.js`: one shared state (time, lens, token). Mouse and camera both write to it.
- `src/tracker.js`: websocket client for the camera tracker (`ws://localhost:8765`), message format documented inside.
- `src/main.js`: MapLibre GL map with terrain and 3D buildings, crossfade, postcard cards, narration.
  The lens is a second, synced MapLibre map on top, cut to a circle with CSS `clip-path`.
- `src/viewer.js`: the photo viewer shared by events and places.
- `public/data/events.json`: dated events (year, date, place, photos with archive reference, text).
  An event pin appears ±12 years around its date.
- `public/data/postcards.geojson`: places with their postcards, visible at every date.
- `public/archives/`: downloaded archive images (see Rights).

### Adding an event

Copy an entry in `events.json`. For each photo give `src`, `caption`, `cote`, `credit` and the source `url`.
Set `placeVerified: false` (dashed pin + warning) until someone confirms the location.

## Placeholder maps

Until the archive plans are georeferenced, the old epochs use free IGN Géoplateforme maps:
Relief comes from AWS Terrain Tiles and modern 3D buildings from OpenFreeMap (no API keys).
1950 uses IGN's real 1950–1965 aerial photos.
1716 uses the Cassini map (18th c.), and 1812 and 1859 both use the État-major map (1820–1866).
The UI marks these as "fond provisoire".

To use a real archive plan:
1. Georeference the scan in QGIS (Georeferencer, ≥ 10 points on stable landmarks, EPSG:3857 output).
2. Tile it: `gdal2tiles.py --xyz -z 13-19 plan_1859.tif public/tiles/1859`
3. In `src/epochs.js`, set that epoch's `source: local('1859')`.

## Rights

- Archives municipales de Montbéliard images (20Fi…) are marked "Tous droits réservés": local prototype only,
  cote always shown, ask the Archives before any public display.
- Racines Comtoises postcards belong to the association's collection: ask them before public use.
- These images are committed and published on the Netlify site at the team's decision; remove them
  from `public/archives/` if the Archives or Racines Comtoises ask.
