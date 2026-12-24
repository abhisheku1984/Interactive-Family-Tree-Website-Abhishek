/**
 * Person ID handling.
 *
 * Identity is never derived from a name alone. When a submission arrives
 * without an explicit Person ID we derive one from the *identity tuple*
 * (name + date of birth + parents). Two genuinely different people who share a
 * name will therefore get different IDs, while a re-submission of the same
 * person reproduces the same ID and collapses into one record.
 */
import crypto from 'node:crypto';
import { clean } from './text.js';

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'; // Crockford base32 (no I/L/O/U)
const ID_PATTERN = /^[A-Z0-9][A-Z0-9_-]{1,39}$/;

/** Normalise an ID coming from a sheet cell or an admin edit. */
export function normalizePersonId(value) {
  const raw = clean(value).toUpperCase().replace(/\s+/g, '');
  if (!raw) return '';
  return raw.slice(0, 40);
}

export function isValidPersonId(value) {
  return ID_PATTERN.test(value);
}

function base32(bytes, length) {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
      if (out.length === length) return out;
    }
  }
  return out.padEnd(length, ALPHABET[0]);
}

export function hashString(input, length = 6) {
  return base32(crypto.createHash('sha256').update(input, 'utf8').digest(), length);
}

/**
 * Build the identity tuple used both for ID derivation and duplicate grouping.
 * `weak` means we know too little to be confident two rows are the same person.
 */
export function identityTuple(record) {
  const name = clean(record.fullName).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const dob = clean(record.dateOfBirth);
  const father = clean(record.fatherId).toUpperCase();
  const mother = clean(record.motherId).toUpperCase();
  const discriminating = [dob, father, mother].filter(Boolean).length;
  return { name, dob, father, mother, weak: discriminating === 0 };
}

/**
 * Deterministic ID for a submission that has none.
 * @param {object} record normalised record
 * @param {string} [rowKey] row-scoped salt, used only when the tuple is weak
 */
export function derivePersonId(record, rowKey = '') {
  const t = identityTuple(record);
  const parts = [t.name, t.dob, t.father, t.mother];
  if (t.weak) parts.push(`row:${rowKey}`);
  const digest = parts.join('|');
  return `FAM-${hashString(digest, 6)}`;
}

/** True when the recorded ID looks auto-derived rather than human-assigned. */
export function looksGenerated(personId) {
  return /^FAM-[0-9A-HJKMNP-TV-Z]{6}$/.test(personId);
}
