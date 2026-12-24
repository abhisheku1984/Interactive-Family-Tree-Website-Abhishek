/** Text helpers shared by normalisation, search and ID derivation. */

/** Collapse whitespace, trim, and strip zero-width/control characters. */
export function clean(value) {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Header/field key comparison form: "Father's Person ID" -> "fatherspersonid". */
export function normalizeKey(value) {
  return clean(value)
    .toLowerCase()
    .replace(/['’`]/g, '')
    .replace(/[^a-z0-9]+/g, '');
}

/** ASCII-ish slug used in URLs and as a fallback identifier. */
export function slugify(value) {
  return clean(value)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}

/** Title-case a name for display without destroying intentional casing. */
export function displayName(value) {
  const name = clean(value);
  if (!name) return '';
  return name;
}

/** Truncate for log/preview output. */
export function truncate(value, max = 120) {
  const s = clean(value);
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

/** Split a multi-value cell ("A, B ; C") into clean parts. */
export function splitList(value) {
  const s = clean(value);
  if (!s) return [];
  return s
    .split(/[,;|\n]+/)
    .map((part) => clean(part))
    .filter(Boolean);
}
