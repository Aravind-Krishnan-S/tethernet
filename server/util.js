/**
 * PowerShell unwraps one-item lists, so a list of rows can arrive as a single bare row.
 * Normalise to a list of rows and drop anything else, rather than failing the whole tick.
 */
export function listOf(v) {
  if (!Array.isArray(v)) return [];
  if (v.length && !Array.isArray(v[0])) return [v];
  return v.filter(Array.isArray);
}
