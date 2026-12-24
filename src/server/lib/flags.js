import { clean, normalizeKey } from './text.js';

const TRUTHY = new Set(['true', 'yes', 'y', '1', 'ha', 'haan', 'haan ji', 'हाँ', 'हां', 'on', 'checked']);
const FALSY = new Set(['false', 'no', 'n', '0', 'nahi', 'नहीं', 'off']);

/**
 * Parse the many shapes a Google Forms checkbox/yes-no answer can take.
 * Returns `undefined` when the cell is empty so callers can distinguish
 * "not answered" from "answered no".
 */
export function parseBool(value) {
  const s = clean(value).toLowerCase();
  if (!s) return undefined;
  if (TRUTHY.has(s)) return true;
  if (FALSY.has(s)) return false;
  return undefined;
}

const VISIBILITY_ALIASES = new Map([
  ['public', 'public'],
  ['open', 'public'],
  ['everyone', 'public'],
  ['family', 'family'],
  ['familyonly', 'family'],
  ['familyonlyaccess', 'family'],
  ['relativesonly', 'family'],
  ['private', 'private'],
  ['hidden', 'private'],
  ['confidential', 'private'],
  ['onlyme', 'private'],
]);

export function parseVisibility(value, fallback = 'family') {
  const key = normalizeKey(value);
  if (!key) return fallback;
  return VISIBILITY_ALIASES.get(key) ?? fallback;
}

const GENDERS = new Map([
  ['male', 'male'],
  ['m', 'male'],
  ['man', 'male'],
  ['boy', 'male'],
  ['पुरुष', 'male'],
  ['female', 'female'],
  ['f', 'female'],
  ['woman', 'female'],
  ['girl', 'female'],
  ['स्त्री', 'female'],
  ['महिला', 'female'],
  ['other', 'other'],
  ['nonbinary', 'other'],
  ['unknown', 'unknown'],
  ['', 'unknown'],
]);

export function parseGender(value) {
  const key = normalizeKey(value);
  return GENDERS.get(key) ?? 'unknown';
}

const STATUSES = new Map([
  ['verified', 'verified'],
  ['approved', 'verified'],
  ['confirmed', 'verified'],
  ['pending', 'pending'],
  ['new', 'pending'],
  ['unverified', 'pending'],
  ['needsreview', 'pending'],
  ['rejected', 'rejected'],
  ['duplicate', 'rejected'],
  ['withdrawn', 'rejected'],
]);

export function parseStatus(value, fallback = 'pending') {
  const key = normalizeKey(value);
  if (!key) return fallback;
  const exact = STATUSES.get(key);
  if (exact) return exact;
  // Free-text statuses such as "Rejected (merged into FAM-000020)" should keep
  // their intent instead of silently reverting to pending.
  if (key.startsWith('rejected') || key.startsWith('merged') || key.startsWith('duplicate')) return 'rejected';
  if (key.startsWith('verified') || key.startsWith('approved') || key.startsWith('confirmed')) return 'verified';
  if (key.startsWith('pending') || key.startsWith('awaiting') || key.startsWith('needsreview')) return 'pending';
  return fallback;
}

export function parseEnum(value, allowed, fallback) {
  const key = normalizeKey(value);
  if (!key) return fallback;
  return allowed.includes(key) ? key : fallback;
}
