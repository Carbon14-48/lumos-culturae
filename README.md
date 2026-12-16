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
| Travel in time (1716 → today, year by year) | slider, mouse wheel over the timeline (1 year per notch), or ← → to jump between maps and events | slide the block / hand along the edge |
| Jump to a historical period | click a coloured band under the slider | — |
| Open an event | year pin on the map, dot on the slider (hover = preview), or the "▶" chip | token on the pin |
| Guided tour | "▶ Visite"; previous and next buttons (← → when the tour controls have focus), Esc quits | — |
| Browse photos in a memory | **Photos annexes** on the front, then select an image | — |
| Adjust Avant / Après | ← → when comparing, Home / End on the handle | — |
| Magnifier | "Loupe" button or `L`, then move the mouse | move the magnifier object |
| Epoch inside the magnifier | `E` | (choose a fixed one, or a 2nd marker) |
| Open a memory | map marker, timeline dot or **Souvenirs** | put the token on the spot |
| Switch the basemap | **Calque** when aerial photography is available | — |
| View a photo or comparison full screen | **Plein écran** on the front | — |
| 3D relief + buildings on/off | "3D" button or `3` | (off if the laptop is too slow) |
| Table mode (fullscreen, no UI) | `T` | always on |
| Rotate / tilt the camera | right-drag or Ctrl+drag | fixed view |

Test URLs: `?event=centenaire-cuvier-1911`, `?y=1926`, `?epoch=1&lens=640,330&le=0` (1812, lens showing 1716), `?flat` (2D).

## How it is built

- `src/epochs.js`: the historical maps and available aerial photography. **Edit this first.**
- `src/state.js`: one shared state (time, lens, token). Mouse and camera both write to it.
- `src/tracker.js`: websocket client for the camera tracker (`ws://localhost:8765`), message format documented inside.
- `src/main.js`: MapLibre GL map with terrain and 3D buildings, crossfade, postcard cards, narration.
  The lens is a second, synced MapLibre map on top, cut to a circle with CSS `clip-path`.
- `src/viewer.js`: the shared memory viewer, with photos, films, narration and front/back views.
- `public/data/events.json`: dated events (year, date, place, photos with archive reference, text).
  An event pin appears within 12 years of its date by default.
- `public/data/postcards.geojson`: places with their postcards. Their pins are visible at every date by default.
- `public/archives/`: downloaded archive images (see Rights).

### Adding an event

Copy an entry in `events.json`. For each photo give `src`, `caption`, `cote`, `credit` and the source `url`.
Set `placeVerified: false` (dashed pin + warning) until someone confirms the location.

## Hand control (webcam, MediaPipe)

Press **✋ Mains** (or `H`) and allow the camera. MediaPipe's pretrained Gesture Recognizer
runs in the browser; the video never leaves the computer. Hold your hand 40–80 cm from the webcam.

| Gesture | Action |
|---|---|
| ✋ open hand, moving | move the map |
| ☝ index up, left / right | travel in time (whole arm ≈ 300 years) |
| ✌ victory, up / down | zoom in / out |
| ✊ fist | rest: reposition your hand without moving anything |
| 👍 thumb up (hold ~0.7 s) | open the nearest event |
| 👎 thumb down (hold) | close the panel |
| 👌 OK sign: thumb and index in a ring, other fingers up (hold) | start / stop the guided tour |

Typical use: ☝ to move in time, ✊ to bring the hand back, ☝ again, like turning a crank.
Tuning constants (sensitivity, hold time) are at the top of `src/hands.js`.
The model (`public/mediapipe/gesture_recognizer.task`) is committed; the WASM runtime is copied
from `node_modules` by `scripts/copy-mediapipe.mjs` on `npm run dev` / `npm run build`.
Without a camera: `lumos.hands.feed('Open_Palm', 0.5, 0.5)` in the console simulates a gesture.

## Voices (team recordings)

1. Open **`/studio.html`** (on the Netlify site or `npm run dev`). It lists the 15 guided-tour stops
   (tabs: guided tour and all memories) with the text to read. Record, listen, re-record; takes are kept in
   the browser. Then **⬇ Tout télécharger**: files are named `<id>.webm` (or `.m4a` on Safari).
2. Convert and add them: `scripts/add-voices.sh ~/Downloads/*.webm` → `public/audio/<id>.mp3`
   (mono 64 kbit/s, volume normalised, silences trimmed). Commit and push.
Synthetic narration (until real voices exist): `scripts/generate-voices.py` makes
`public/audio/<id>.mp3` for every event (voice Rémy) and place (Vivienne) with Microsoft's neural
voices via `edge-tts` (`pip install edge-tts`; unofficial access to Edge's read-aloud service: fine
for a prototype, use an Azure Speech account for a real installation). It only regenerates changed
texts, and never overwrites team recordings (those are not listed in `public/audio/generated.json`;
`add-voices.sh` removes an id from that list). The viewer labels which kind of voice is playing.

3. The site plays `/audio/<id>.mp3` for the tour and the 🔊 button, and falls back to the computer
   voice when a recording is missing. The tour waits for the whole recording before moving on.

## Design

- Opening screen over the 18th-century map; skipped for links with parameters (`?event=…`).
- Six historical periods in `src/eras.js` colour the whole interface and the timeline;
  a title card appears when you cross into a new one.
- The older the year, the more the map looks like aged paper (`#paper` overlay).
- No emoji: engraved woodcut-style icons from game-icons.net (CC BY 3.0, credited in the footer).
  Only the icons used are copied into `src/icons.js` by `node scripts/build-icons.mjs`; use them with
  `data-icon="name"` in HTML or `icon('name')` in JS.
- Fonts: Cormorant Garamond (titles) and Source Sans 3 (text), bundled with the site (no Google request).
- Events marked `"highlight": true` in `events.json` make up the guided tour.
- The camera tracker only connects on `localhost` or with `?table` in the URL.

## Cartes et photographies aériennes

La frise affiche Cassini, l’état-major, le SCAN 50 de 1950, la carte de 1973 et le Plan IGN actuel. Chaque année affiche le fond cartographique correspondant. Le fondu se joue brièvement lors d’un changement de fond.

Le menu **Calque** propose le fond cartographique et la photographie aérienne aux années couvertes. Les fonds aériens conservés comprennent les campagnes historiques de 1951, 1950–1965 et 1965–1980, puis les prises de vue de 2001, 2013 et 2023.

Still to add once georeferenced in QGIS (see the comment at the top of `src/epochs.js`):
the Hittel plans (1716, AM Montbéliard II 9), the cadastre napoléonien (1812) and the Pawlowski plan (1859).

## Souvenirs

La frise, les repères et l’album ouvrent la même fiche. Le recto affiche les médias et le verso contient le récit, les sources et la narration. **Photos annexes** ouvre la galerie lorsque des annexes sont disponibles. Chaque photo et le comparatif **Avant / Après** s’affichent en plein écran. Le bouton de lecture sur la miniature lance le film ou l’animation et applique les bornes de l’extrait quand elles sont renseignées.

L’album **Souvenirs** donne accès à toutes les fiches et à **Ma collection** sur cet appareil. Un souvenir qui propose un quiz rejoint la collection après une bonne réponse. Les nouveaux liens utilisent `?souvenir=<id>`. Les liens historiques `?event=<id>` et `?card=<id>`, y compris les QR codes déjà imprimés, ouvrent la fiche correspondante. `/print.html` imprime les cartes d’origine et leur QR code. Lorsque le quiz est activé, ce code ouvre la question imprimée.

## Administration

`/admin.html` gère les souvenirs dans une seule liste. Chaque fiche peut avoir une année, une place sur la frise, un repère géographique, un récit, des sources, une photo principale, des annexes et un quiz facultatif. Une photo peut porter une vidéo et une deuxième image pour la comparaison.

Les anciennes données de `events.json`, `postcards.geojson`, `cards.json` et celles enregistrées dans l’administration alimentent le catalogue unifié. Le premier enregistrement depuis l’éditeur publie ce catalogue via `/api/events`. Le serveur contrôle aussi la version pour éviter d’écraser une modification simultanée.

L’administration locale tourne avec `npm run dev` et stocke ses données dans `.admin-data/`. Sur Netlify, configurez `ADMIN_PASSWORD` dans les variables du site. La médiathèque liste les fichiers du dépôt et ceux importés. Les photos sont redimensionnées en JPEG à 1600 px, et les vidéos MP4 ou WebM sont acceptées jusqu’à 5,8 Mo. Après une modification du récit, la narration reprend le nouveau texte via la voix du navigateur jusqu’au remplacement de l’enregistrement.

## Performance notes

- **Maps only cover Montbéliard** (`AREA` in `src/epochs.js`, ~8 × 7 km): every IGN layer and the relief
  carry `bounds`, so a tilted 3D view no longer downloads tiles to the horizon; outside is plain paper.
  The camera is kept nearby (`CAMERA_BOUNDS`, `minZoom` 12.5, `maxPitch` 70).
- The incoming layer loads beneath the current map and fades in when it is ready or when the short loading interval expires.
- `netlify.toml` sets cache headers: hashed `/assets/` forever, photos/voices/videos for a day.

- Only the two map layers actually on screen are loaded and drawn (the others are hidden under
  them or faded out). This alone cut a page load from ~700 tiles / 45 MB to ~190 tiles.
- The magnifier's second map is created on first use and only follows the main map while visible.
- One elevation source at zoom 13, no hillshade pass; pixel ratio capped at 1.5, no MSAA.
- No `backdrop-filter` or blend modes over the map (they force a full repaint every frame).
- Photos are resized to 1100 px (`mogrify -resize '1100x1100>' -quality 78`).

## Rights

- Archives municipales de Montbéliard images (20Fi…) are marked "Tous droits réservés": local prototype only,
  cote always shown, ask the Archives before any public display.
- Racines Comtoises postcards belong to the association's collection: ask them before public use.
- Wikimedia Commons images: public domain, except Cuvier's portrait (Wellcome Collection, CC BY 4.0).
- The 1944 newsreel is the NFB's viewing copy (burnt-in timecode), streamed, not copied: for public
  use, license a clean copy from the NFB stock-shot library (archives.nfb.ca).
- These images are committed and published on the Netlify site at the team's decision; remove them
  from `public/archives/` if the Archives or Racines Comtoises ask.
