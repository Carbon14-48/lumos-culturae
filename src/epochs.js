// Every dated map layer that covers Montbéliard, oldest first.
// All come from IGN's Géoplateforme (free, no key) and were checked to
// actually contain Montbéliard (many yearly aerial campaigns skip the Doubs).
//
// `from`  year the layer stands for (crossfade happens just before it)
// `year`  label shown to visitors (a range when the layer is a mosaic)
// `tick`  show its label under the slider (others are small marks)
//
// Archive plans to add once georeferenced in QGIS and tiled with
//   gdal2tiles.py --xyz -z 13-19 plan_georef.tif public/tiles/<dir>
// (then add an entry with source: local('<dir>')):
//   1716  Plans parcellaires de Hittel  (AM Montbéliard, II 9)
//   1812  Cadastre napoléonien (Gramm)
//   1859  Plan parcellaire de Pawlowski

const IGN = 'https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0'
  + '&TILEMATRIXSET=PM&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}';

// The project is about Montbéliard: maps are only fetched inside this box
// (the town and its edges, about 8 × 7 km). A tilted 3D view would otherwise
// download tiles all the way to the horizon, tens of km away.
export const AREA = [6.745, 47.478, 6.855, 47.540];          // west, south, east, north
// The camera can't wander much further than the maps go.
export const CAMERA_BOUNDS = [[6.715, 47.462], [6.885, 47.556]];

const ign = (layer, format, maxzoom, style = 'normal') => ({
  type: 'raster',
  bounds: AREA,
  tiles: [`${IGN}&LAYER=${layer}&STYLE=${style}&FORMAT=${format}`],
  tileSize: 256,
  maxzoom,
});
const photo = (y) => ign(`ORTHOIMAGERY.ORTHOPHOTOS${y}`, 'image/jpeg', 18);

// eslint-disable-next-line no-unused-vars
const local = (dir, maxzoom = 19) => ({
  type: 'raster',
  tiles: [`/tiles/${dir}/{z}/{x}/{y}.png`],
  tileSize: 256,
  minzoom: 13,
  maxzoom,
});

const MAP_VIEW = { center: [6.7985, 47.5082], zoom: 14.6, pitch: 50, bearing: -15 };
const TOWN_VIEW = { center: [6.7995, 47.5092], zoom: 15.6, pitch: 58, bearing: -20 };
const CLOSE_VIEW = { center: [6.7995, 47.5092], zoom: 16.2, pitch: 62, bearing: -30 };

export const EPOCHS = [
  {
    from: 1716, year: 'XVIIIe s.', tick: true,
    name: 'Carte de Cassini',
    placeholder: 'Date exacte de la feuille non vérifiée. Le plan de Hittel (1716) reste à géoréférencer.',
    source: ign('BNF-IGNF_GEOGRAPHICALGRIDSYSTEMS.CASSINI', 'image/png', 14),
    view: MAP_VIEW,
  },
  {
    from: 1840, year: '1820–1866', tick: true,
    name: "Carte de l'état-major",
    placeholder: 'Levée entre 1820 et 1866 : date exacte de la feuille non vérifiée.',
    source: ign('GEOGRAPHICALGRIDSYSTEMS.ETATMAJOR40', 'image/jpeg', 15),
    view: { ...TOWN_VIEW, zoom: 15.2 },
  },
  {
    from: 1950, year: '1950', tick: true,
    name: 'Carte topographique 1950 (SCAN 50)',
    source: ign('GEOGRAPHICALGRIDSYSTEMS.MAPS.SCAN50.1950', 'image/jpeg', 15),
    view: { ...TOWN_VIEW, zoom: 15.2 },
  },
  {
    from: 1951, year: '1951',
    name: 'Photographie aérienne Belfort-Montbéliard 1951',
    source: ign('ORTHOIMAGERY.EDUGEO.BELFORT-MONTBELLIARD1951', 'image/png', 16),
    view: TOWN_VIEW,
  },
  {
    from: 1960, year: '1950–1965',
    name: 'Photographies aériennes 1950–1965',
    source: ign('ORTHOIMAGERY.ORTHOPHOTOS.1950-1965', 'image/png', 18),
    view: TOWN_VIEW,
  },
  {
    from: 1972, year: '1965–1980',
    name: 'Photographies aériennes 1965–1980',
    source: ign('ORTHOIMAGERY.ORTHOPHOTOS.1965-1980', 'image/png', 18, 'BDORTHOHISTORIQUE'),
    view: TOWN_VIEW,
  },
  {
    from: 1973, year: '1973', tick: true,
    name: 'Carte Belfort-Montbéliard 1973',
    source: ign('GEOGRAPHICALGRIDSYSTEMS.EDUGEO.BELFORT-MONTBELLIARD1973', 'image/png', 16),
    view: TOWN_VIEW,
  },
  ...[2001, 2006, 2010, 2013, 2017, 2020, 2023].map((y) => ({
    from: y, year: String(y), tick: false,
    name: `Photographie aérienne ${y}`,
    source: photo(y),
    view: TOWN_VIEW,
  })),
  {
    from: 2026, year: "Aujourd'hui", tick: true,
    name: 'Plan IGN',
    source: ign('GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2', 'image/png', 19),
    view: CLOSE_VIEW,
  },
];

// Relief (free, no key) — draped under every epoch.
export const TERRAIN_SOURCE = {
  type: 'raster-dem',
  tiles: ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'],
  encoding: 'terrarium',
  tileSize: 256,
  bounds: AREA,
  // Montbéliard's relief is gentle: zoom-13 elevation is plenty and needs
  // 16× fewer tiles than zoom 15.
  maxzoom: 13,
};
export const TERRAIN_EXAGGERATION = 1.6;

// 3D buildings for "today" (OpenMapTiles schema, free, no key).
export const BUILDINGS_SOURCE = {
  type: 'vector',
  url: 'https://tiles.openfreemap.org/planet',
};

export const ATTRIBUTION =
  'Fonds : <a href="https://geoservices.ign.fr/" target="_blank" rel="noopener">IGN Géoplateforme</a> '
  + '(Cassini © BnF/IGN, État-major, SCAN 50 1950, cartes et photographies aériennes historiques 1951–2023, Plan IGN) · Relief : Terrain Tiles (AWS) · '
  + 'Bâtiments : <a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a> '
  + '© OpenMapTiles © contributeurs OpenStreetMap · Archives municipales de Montbéliard · '
  + 'Gravures et affiches : Wikimedia Commons (domaine public ; Cuvier : Wellcome Collection, CC BY 4.0) · '
  + 'Film de la Libération : Les Actualités olympiques n°212, archives de l’<a href="https://archives.nfb.ca/stockshot/42/" target="_blank" rel="noopener">ONF</a> · '
  + 'Narration : voix de synthèse (Microsoft, Rémy et Vivienne), en attendant des voix enregistrées · '
  + 'Icônes : <a href="https://game-icons.net" target="_blank" rel="noopener">game-icons.net</a> (CC BY 3.0)';

export const YEAR_MIN = EPOCHS[0].from;
export const YEAR_MAX = EPOCHS[EPOCHS.length - 1].from;
const FADE_MAX_YEARS = 40;

// Year → continuous epoch index (0 … LAST). Each map stays fully visible for
// the first half of its period, then crossfades into the next one, so most
// single-year steps visibly change the map.
export function yearToT(year) {
  const last = EPOCHS.length - 1;
  if (year <= YEAR_MIN) return 0;
  for (let i = 0; i < last; i++) {
    const next = EPOCHS[i + 1].from;
    if (year < next) {
      const w = Math.min(FADE_MAX_YEARS, (next - EPOCHS[i].from) * 0.5);
      return i + Math.min(1, Math.max(0, (year - (next - w)) / w));
    }
  }
  return last;
}
