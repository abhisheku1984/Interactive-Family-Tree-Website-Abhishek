/**
 * Date parsing for values that come out of Google Sheets.
 *
 * Sheets can hand back a formatted string ("5 Jan 1952"), an ISO string, a
 * serial number (1900 date system), a year only ("1948") or a hedged value
 * ("circa 1940"). Genealogical data is frequently partial, so we preserve the
 * precision we actually know instead of inventing a day and month.
 */

const MS_PER_DAY = 86400000;
const SHEETS_EPOCH_UTC = Date.UTC(1899, 11, 30); // Google Sheets / Excel 1900 system
const MAX_SERIAL = 2958465; // 9999-12-31

const MONTHS = new Map(
  [
    ['jan', 1], ['january', 1],
    ['feb', 2], ['february', 2],
    ['mar', 3], ['march', 3],
    ['apr', 4], ['april', 4],
    ['may', 5],
    ['jun', 6], ['june', 6],
    ['jul', 7], ['july', 7],
    ['aug', 8], ['august', 8],
    ['sep', 9], ['sept', 9], ['september', 9],
    ['oct', 10], ['october', 10],
    ['nov', 11], ['november', 11],
    ['dec', 12], ['december', 12],
  ],
);

export function isValidISODate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const probe = new Date(Date.UTC(y, m - 1, d));
  return probe.getUTCFullYear() === y && probe.getUTCMonth() === m - 1 && probe.getUTCDate() === d;
}

function isoFromParts(year, month, day) {
  const y = String(year).padStart(4, '0');
  const m = String(month).padStart(2, '0');
  const d = String(day).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function fromSerial(serial) {
  const ms = SHEETS_EPOCH_UTC + Math.round(serial) * MS_PER_DAY;
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) return null;
  return isoFromParts(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
}

/**
 * @returns {{ value: string|null, precision: 'day'|'year'|null, circa: boolean, warning?: string }}
 */
export function parseSheetDate(input) {
  const empty = { value: null, precision: null, circa: false };
  if (input === null || input === undefined) return empty;

  if (typeof input === 'number' && Number.isFinite(input)) {
    if (input > 0 && input < MAX_SERIAL) {
      const iso = fromSerial(input);
      if (iso) return { value: iso, precision: 'day', circa: false };
    }
    return empty;
  }

  let raw = String(input).trim();
  if (!raw) return empty;
  if (/^(unknown|na|n\/a|not known|-|–|—|\?)$/i.test(raw)) return empty;

  let circa = false;
  if (/^(c\.?|ca\.?|circa|about|approx\.?|around)\s+/i.test(raw)) {
    circa = true;
    raw = raw.replace(/^(c\.?|ca\.?|circa|about|approx\.?|around)\s+/i, '');
  }
  if (/^(c\.?|circa)$/i.test(raw)) raw = raw.replace(/^(c\.?|circa)$/i, '').trim();

  // Pure serial number delivered as text (Sheets sometimes does this).
  if (/^\d{5}(\.\d+)?$/.test(raw)) {
    const serial = Number(raw);
    if (serial > 0 && serial < MAX_SERIAL) {
      const iso = fromSerial(serial);
      if (iso) return { value: iso, precision: 'day', circa };
    }
  }

  // ISO: 1952-01-05 or 1952/01/05
  let m = raw.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  if (m) {
    const [, y, mo, d] = m;
    const iso = isoFromParts(+y, +mo, +d);
    if (isValidISODate(iso)) return { value: iso, precision: 'day', circa };
    return { ...empty, warning: `Unrecognised date "${raw}"` };
  }

  // Year only, optionally with a qualifier: "1948", "1948?" -> year precision
  m = raw.match(/^(\d{3,4})(\s*\?)?$/);
  if (m) {
    const year = Number(m[1]);
    if (year >= 1200 && year <= 2200) {
      return { value: String(year), precision: 'year', circa: circa || Boolean(m[2]) };
    }
    return { ...empty, warning: `Implausible year "${raw}"` };
  }

  // "5 Jan 1952", "5 January 1952", "Jan 5, 1952", "5-Jan-52"
  m = raw.match(/^(\d{1,2})[\s\-/.]+([A-Za-z]{3,9})[\s\-/.,]+(\d{2,4})$/);
  if (m) {
    const day = Number(m[1]);
    const month = MONTHS.get(m[2].toLowerCase());
    const year = normalizeYear(m[3]);
    if (month && year) {
      const iso = isoFromParts(year, month, day);
      if (isValidISODate(iso)) return { value: iso, precision: 'day', circa };
    }
  }

  m = raw.match(/^([A-Za-z]{3,9})[\s\-/.]*(\d{1,2})[\s\-/.,]+(\d{2,4})$/);
  if (m) {
    const month = MONTHS.get(m[1].toLowerCase());
    const day = Number(m[2]);
    const year = normalizeYear(m[3]);
    if (month && year) {
      const iso = isoFromParts(year, month, day);
      if (isValidISODate(iso)) return { value: iso, precision: 'day', circa };
    }
  }

  // "Jan 1952" -> month precision, stored as year with a note
  m = raw.match(/^([A-Za-z]{3,9})[\s\-/.,]+(\d{4})$/);
  if (m) {
    const month = MONTHS.get(m[1].toLowerCase());
    const year = normalizeYear(m[2]);
    if (month && year) {
      return { value: String(year), precision: 'year', circa: true, warning: `Month-only date "${raw}" reduced to year` };
    }
  }

  // Ambiguous numeric D/M/Y or M/D/Y. Indian families usually write D/M/Y, so
  // prefer that, but flag anything that could be read either way.
  m = raw.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/);
  if (m) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    const year = normalizeYear(m[3]);
    if (year) {
      let day;
      let month;
      if (a > 12 && b <= 12) {
        day = a;
        month = b;
      } else if (b > 12 && a <= 12) {
        day = b;
        month = a;
      } else {
        // Both ≤ 12: assume D/M/Y (regional convention) and warn.
        day = a;
        month = b;
        const iso = isoFromParts(year, month, day);
        if (isValidISODate(iso)) {
          return {
            value: iso,
            precision: 'day',
            circa,
            warning: `Ambiguous date "${raw}" read as day/month/year`,
          };
        }
      }
      const iso = isoFromParts(year, month, day);
      if (isValidISODate(iso)) return { value: iso, precision: 'day', circa };
    }
  }

  return { ...empty, warning: `Unrecognised date "${raw}"` };
}

function normalizeYear(text) {
  const n = Number(text);
  if (!Number.isFinite(n)) return null;
  if (text.length === 2) return n > 30 ? 1900 + n : 2000 + n;
  if (n >= 1000 && n <= 2200) return n;
  return null;
}

/** Extract a comparable year from a stored date value. */
export function yearOf(value) {
  if (!value) return null;
  const m = String(value).match(/^(\d{4})/);
  return m ? Number(m[1]) : null;
}

/** Human display: "5 January 1952" or "1952". */
export function formatDate(value) {
  if (!value) return '';
  if (/^\d{4}$/.test(value)) return value;
  const [y, m, d] = String(value).split('-').map(Number);
  if (!y || !m || !d) return String(value);
  const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  return `${d} ${months[m - 1]} ${y}`;
}

/** Age at death, or current age for living people. Null when unknown. */
export function ageFrom(dateOfBirth, dateOfDeath, now = new Date()) {
  const birthYear = yearOf(dateOfBirth);
  if (!birthYear) return null;
  const end = dateOfDeath ? new Date(dateOfDeath) : now;
  const endYear = dateOfDeath ? yearOf(dateOfDeath) : end.getUTCFullYear();
  if (!endYear) return null;
  let age = endYear - birthYear;
  if (dateOfDeath && /^\d{4}-\d{2}-\d{2}$/.test(dateOfBirth) && /^\d{4}-\d{2}-\d{2}$/.test(dateOfDeath)) {
    const b = new Date(dateOfBirth);
    const d = new Date(dateOfDeath);
    let months = d.getUTCMonth() - b.getUTCMonth();
    if (d.getUTCDate() < b.getUTCDate()) months -= 1;
    if (months < 0) age -= 1;
  } else if (!dateOfDeath) {
    const today = new Date();
    const beforeBirthday =
      today.getUTCMonth() + 1 < Number(dateOfBirth.slice(5, 7)) ||
      (today.getUTCMonth() + 1 === Number(dateOfBirth.slice(5, 7)) && today.getUTCDate() < Number(dateOfBirth.slice(8, 10)));
    if (beforeBirthday && /^\d{4}-\d{2}-\d{2}$/.test(dateOfBirth)) age -= 1;
  }
  return age >= 0 && age < 130 ? age : null;
}
