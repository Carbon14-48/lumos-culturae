// The four epochs of the project, oldest first.
//
// `source` is a MapLibre source. Right now the old epochs use free historical
// maps from IGN's Géoplateforme as PLACEHOLDERS. When a plan from the Archives
// municipales has been georeferenced in QGIS and tiled with
//   gdal2tiles.py --xyz -z 13-19 plan_1859_georef.tif public/tiles/1859
// replace that epoch's source with:   local('1859')
//
// Or, for one georeferenced image without tiling (corners: NW, NE, SE, SW as [lng, lat]):
//   source: { type: 'image', url: '/plans/1859.png', coordinates: [[..],[..],[..],[..]] }
//
// `from` is the year the map represents; the slider crossfades into it just before.
// `view` is where the camera flies when the visitor lands on that epoch.

const IGN = 'https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&STYLE=normal'
  + '&TILEMATRIXSET=PM&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}';

const ign = (layer, format, maxzoom) => ({
  type: 'raster',
  tiles: [`${IGN}&LAYER=${layer}&FORMAT=${format}`],
  tileSize: 256,
  maxzoom,
});

// eslint-disable-next-line no-unused-vars
const local = (dir, maxzoom = 19) => ({
  type: 'raster',
  tiles: [`/tiles/${dir}/{z}/{x}/{y}.png`],
  tileSize: 256,
  minzoom: 13,
  maxzoom,
});

export const EPOCHS = [
  {
    year: '1716',
    from: 1716,
    name: 'Plans parcellaires de Hittel',
    cote: 'AM Montbéliard, II 9',
    placeholder: 'Carte de Cassini (XVIIIe s.) en attendant le plan de Hittel géoréférencé',
    source: ign('BNF-IGNF_GEOGRAPHICALGRIDSYSTEMS.CASSINI', 'image/png', 14),
    view: { center: [6.7985, 47.5080], zoom: 14.6, pitch: 50, bearing: -15 },
  },
  {
    year: '1812',
    from: 1812,
    name: 'Cadastre napoléonien (Gramm)',
    cote: 'AM Montbéliard',
    placeholder: "Carte d'état-major (1820–1866) en attendant le cadastre géoréférencé",
    source: ign('GEOGRAPHICALGRIDSYSTEMS.ETATMAJOR40', 'image/jpeg', 15),
    view: { center: [6.7990, 47.5088], zoom: 15.3, pitch: 55, bearing: -25 },
  },
  {
    year: '1859',
    from: 1859,
    name: 'Plan parcellaire de Pawlowski',
    cote: 'AM Montbéliard',
    placeholder: "Carte d'état-major (1820–1866) en attendant le plan de Pawlowski géoréférencé",
    source: ign('GEOGRAPHICALGRIDSYSTEMS.ETATMAJOR40', 'image/jpeg', 15),
    view: { center: [6.8000, 47.5090], zoom: 15.6, pitch: 58, bearing: 10 },
  },
  {
    year: '1950',
    from: 1950,
    name: 'Photographies aériennes 1950–1965 (IGN)',
    cote: null,
    placeholder: null,
    source: ign('ORTHOIMAGERY.ORTHOPHOTOS.1950-1965', 'image/png', 18),
    view: { center: [6.7990, 47.5092], zoom: 16.0, pitch: 55, bearing: -10 },
  },
  {
    year: "Aujourd'hui",
    from: 2026,
    name: 'Plan IGN',
    cote: null,
    placeholder: null,
    source: ign('GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2', 'image/png', 19),
    view: { center: [6.7995, 47.5092], zoom: 16.2, pitch: 62, bearing: -30 },
  },
];

// Relief (free, no key) — draped under every epoch.
export const TERRAIN_SOURCE = {
  type: 'raster-dem',
  tiles: ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'],
  encoding: 'terrarium',
  tileSize: 256,
  maxzoom: 15,
};
export const TERRAIN_EXAGGERATION = 1.6;

// 3D buildings for "today" (OpenMapTiles schema, free, no key).
export const BUILDINGS_SOURCE = {
  type: 'vector',
  url: 'https://tiles.openfreemap.org/planet',
};

export const ATTRIBUTION =
  'Fonds : <a href="https://geoservices.ign.fr/" target="_blank" rel="noopener">IGN Géoplateforme</a> '
  + '(Cassini © BnF/IGN, État-major, photographies aériennes 1950–1965, Plan IGN) · Relief : Terrain Tiles (AWS) · '
  + 'Bâtiments : <a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a> '
  + '© OpenMapTiles © contributeurs OpenStreetMap · Archives municipales de Montbéliard';

export const YEAR_MIN = EPOCHS[0].from;
export const YEAR_MAX = EPOCHS[EPOCHS.length - 1].from;
const FADE_YEARS = 15;

// Year → continuous epoch index (0 … LAST). Each map stays fully visible
// until the FADE_YEARS before the next map's date, then crossfades.
export function yearToT(year) {
  const last = EPOCHS.length - 1;
  if (year <= YEAR_MIN) return 0;
  for (let i = 0; i < last; i++) {
    const next = EPOCHS[i + 1].from;
    if (year < next) {
      const w = Math.min(FADE_YEARS, (next - EPOCHS[i].from) * 0.4);
      return i + Math.min(1, Math.max(0, (year - (next - w)) / w));
    }
  }
  return last;
}
