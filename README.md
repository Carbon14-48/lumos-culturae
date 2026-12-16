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
| Guided tour (14 key moments, narrated) | "▶ Visite" button; ← → skip, Esc quits | — |
| Browse photos in the viewer | slideshow plays by itself; ‹ › or Shift+← →, ⏸ to pause | — |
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
   (tabs: all events, places) with the text to read. Record, listen, re-record; takes are kept in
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

## Maps (16 layers, all IGN Géoplateforme, checked to cover Montbéliard)

| Year on slider | Layer |
|---|---|
| 1716 (XVIIIe s.) | Carte de Cassini |
| 1840 (1820–1866) | Carte de l'état-major |
| 1950 | Carte topographique SCAN 50 |
| 1951 | Photographie aérienne Belfort-Montbéliard 1951 |
| 1960 (1950–1965) | Photographies aériennes 1950–1965 |
| 1972 (1965–1980) | Photographies aériennes 1965–1980 |
| 1973 | Carte Belfort-Montbéliard 1973 |
| 2001, 2006, 2010, 2013, 2017, 2020, 2023 | Photographies aériennes (only these years cover the Doubs) |
| 2026 | Plan IGN |

Each map is fully visible for the first half of its period, then crossfades into the next one,
so most single-year steps change the image. Neighbouring maps are preloaded.
Relief: AWS Terrain Tiles. 3D buildings for today: OpenFreeMap.

Still to add once georeferenced in QGIS (see the comment at the top of `src/epochs.js`):
the Hittel plans (1716, AM Montbéliard II 9), the cadastre napoléonien (1812) and the Pawlowski plan (1859).

## Events (44, all sourced) and places (10, 66 photos)

`public/data/events.json`. Mostly from the Archives municipales' "Nos petites histoires" issues
and their industry timeline, plus the Collège de France (Cuvier) and Wikipedia (battle of the Lisaine).
Every event lists its sources, shown as links in the viewer. `place: null` = no map pin (timeline only).

Places (`postcards.geojson`) each have dated archive postcards (series 20Fi) and a photo of today
(Wikimedia Commons, CC BY-SA 4.0, author credited in the viewer). The viewer opens on the postcard
closest to the year shown on the map; the year buttons go through the place's history.

**Avant / Après**: the hourglass button lays an old postcard over a photo of today **taken from the
same spot**; drag the handle (mouse, finger, or ← → when focused). Four pairs, in `public/compare/`:
la gare (1927 / 2009), rue des Febvres (1905 / 2026), rue des Halles (1916 / 2026), le château
(1911 / 2019). Modern photos from Wikimedia Commons (credits in the viewer and in
`postcards.geojson` → `compare`). Each postcard was scaled and moved (homography for the château)
onto the modern photo using matching points (clock, windows, towers, the street's vanishing point),
then both were cropped to the same frame, so buildings line up under the handle.
On the map these places carry a spinning blue time-portal badge (bottom left of the bubble);
the same vortex icon is on the Avant / Après button. To add a pair:
find a modern photo from the postcard's viewpoint, align it the same way, add
`compare: {from, before, after, afterYear, credit, url}` to the place.

**Period images and film.** Events before photography get period pictures from Wikimedia Commons
(`public/archives/commons-*.jpg`): Cuvier's portrait, prince Frédéric-Eugène, two views of the Lizaine
battle, the 1895 Peugeot bicycle poster, the TVH tramway, André Boulloche. The Liberation (1944) opens
on real newsreel footage of the French army in Montbéliard (Actualités olympiques n°212, NFB/ONF
stock shot 42), streamed from the NFB archive: an image entry with
`"video": { "src", "start", "end" }` plays that excerpt (muted, with controls) then moves on; its
`src` is the poster frame. Events with a film get a projector badge on their bubble.
**Animated postcards (AI).** Three team clips made with Kling from archive postcards
(`public/videos/ia-*.mp4`, re-encoded with faststart, ~600 KB each; originals `kling_*.mp4` are
gitignored): the 1911 Cuvier mammoth float, la Passerelle (Saint-Maimbœuf), a carriage at the station.
Entries carry `"ai": true`: the badge reads "Animation IA" and the credit says it is not period footage.
`"repeat": 2` plays a 5 s clip twice before the slideshow moves on.
Most events are too old to have been filmed (cinema starts in 1895); INA and British Pathé have
nothing indexed for Montbéliard itself.

## The viewer is a postcard

On screens 900 px wide or more, a place or event opens big and centred, as a postcard: the photos
(slideshow, films, Avant / Après) on the front, the story on the back (stamp with the current photo,
postmark with the year, address lines). If the item has a collectible card not yet collected, its quiz
sits next to the photos and answering it turns the card over (wax seal "Collectée"); "Passer la question"
skips it. Otherwise the card turns over by itself after 4.5 s, or when the first film ends.
"Lire l'histoire" / "Revoir les photos" turn it by hand. Events without pictures open on their story.
Small screens keep the side panel (quiz under the photo, no turning).

The team's texts (`cards.json` backs) are also the descriptions and narration of la Gare, les Halles,
le Château, the 1910 flood and the Cuvier centenary.

## Admin panel (`/admin.html`)

For the team: add, modify and delete events, with photos, videos or no media, a position picked on a map
(or none: timeline only), sources, and the guided-tour flag. Protected by a password.

- **Setup on Netlify (once):** Site configuration → Environment variables → add `ADMIN_PASSWORD`
  (choose a strong one), then redeploy. Without it the panel answers "mot de passe non configuré".
- **How it works:** `netlify/functions/` (Netlify Functions) + Netlify Blobs storage.
  `/api/events` returns the edited list, or `public/data/events.json` until the first save;
  "Revenir à la liste d'origine" forgets the edits. Saves send the whole list with a version number:
  if two people save at once, the second is asked to reload instead of overwriting.
- **Media:** photos are shrunk in the browser (1600 px, JPEG) before upload; videos MP4/WebM up to 5.8 MB
  (Netlify's request limit), with a poster frame taken automatically. Served from `/api/media/<id>`.
- Changing an event's text sets `audio: false`: the site then reads the new text with the browser's
  voice instead of the old recording. Regenerate voices with `scripts/generate-voices.py` if needed
  (it reads `public/data/events.json`, so copy the edited list there first).
- Everything is validated on the server (known fields only, http(s) links, plain text); the site
  escapes texts before display.
- **Locally:** `npm run dev` serves the same API, storing in `.admin-data/` (gitignored);
  password `admin` unless `ADMIN_PASSWORD` is set.

## The lens (loupe)

`L` or the Loupe button. A magnifying glass that shows another time over the map:
- **Both ways**: over an old map it opens on today; over today's map, on the 18th century.
- **Wheel over the lens** travels through time inside it (one map per notch, crossfade); a dial of
  notches along the rim shows where it is between 1716 and today, the label gives year and map.
  `E` / `Shift+E` do the same from the keyboard.
- **Size**: Shift + wheel over the lens, or `[` `]` (90–320 px radius).
- Follows the mouse, a **finger** on touch screens (drag it; the map stays put), and the **hand**
  in camera mode.

## Collectible postcards (quiz)

`public/data/cards.json` (texts and quizzes by the team). Each card: an archive picture on the front,
a one-question quiz, and a story on the back. Answer right (or anything, for open questions with
`"answer": null`) and the card turns over, gets a wax-seal "Collectée" and goes into **Ma collection**
(button in the toolbar; saved in the browser's localStorage; "Tout recommencer" resets it for demos).
Several questions per card are allowed: one is picked at random.

- Events and places with a card show **Carte à collectionner** in the viewer; "Voir sur la carte"
  goes from the card to its year and place.
- **Printed cards**: `/print.html` lays out A4 landscape sheets of 4 postcards (148.5 × 105 mm),
  fronts then backs (columns swapped: print double-sided, flip on the short edge). The back has the
  card's first question and a QR code to `/?card=<id>&q=0`, which opens that card and asks that question.
  Print from the deployed site, not localhost, so the QR codes point to the public URL.

## Performance notes

- **Maps only cover Montbéliard** (`AREA` in `src/epochs.js`, ~8 × 7 km): every IGN layer and the relief
  carry `bounds`, so a tilted 3D view no longer downloads tiles to the horizon; outside is plain paper.
  The camera is kept nearby (`CAMERA_BOUNDS`, `minZoom` 12.5, `maxPitch` 70).
- The next map stays preloaded under the current one, so a fade never waits for tiles.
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
