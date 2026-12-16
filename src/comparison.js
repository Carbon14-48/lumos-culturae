export function comparisonPair(before, { includeDisabled = false } = {}) {
  if (before?.comparisonEnabled === false && !includeDisabled) return null;
  const after = before?.after;
  return before?.src && after?.src && before.src !== after.src && (!after.hidden || includeDisabled) ? { before, after } : null;
}
