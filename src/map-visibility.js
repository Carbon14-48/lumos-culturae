export const DEFAULT_YEAR_RADIUS = 12;

export function markerVisibility(entry) {
  const mode = entry.mapVisibility ?? (entry.kind === 'place' ? 'always' : 'around');
  return mode === 'around' && Number.isFinite(entry.year) ? 'around' : 'always';
}

export function markerOpacity(entry, year) {
  if (markerVisibility(entry) === 'always') return 1;
  const radius = entry.mapYearRadius ?? DEFAULT_YEAR_RADIUS;
  const distance = Math.abs(Math.floor(year) - Math.floor(entry.year));
  if (distance > radius) return 0;
  if (!radius) return 1;
  return Math.min(1, 0.35 + 0.65 * (radius - distance) / Math.min(4, radius));
}
