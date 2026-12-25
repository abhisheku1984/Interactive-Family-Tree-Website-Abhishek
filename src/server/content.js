/**
 * The words on the site, kept where a deploy cannot reach them.
 *
 * Before this, every heading and sentence was written into the page code, so
 * changing "From the family album" to something in the family's own words meant
 * a code change and a deploy. The text now lives in a `site_content` table in
 * Supabase (or a JSON file when the site runs without it), and the pages read it
 * at boot.
 *
 * Three rules make this safe to hand to a non-technical administrator:
 *
 *  1. **Only known keys can be written.** The list comes from
 *     `web/js/content-defaults.js`, shared with the browser, so a typo cannot
 *     create a setting nothing reads.
 *  2. **An empty value means "use the default".** That is how a field is put
 *     back, and it means a page can never be rendered blank by a half-filled
 *     form.
 *  3. **A failure to read never empties the site.** The pages fall back to the
 *     built-in text, which is the same text the site had before this existed.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { upstream, AppError } from './lib/errors.js';
import { logger } from './lib/logger.js';
import { serviceRoleHeaders } from './lib/supabaseAuth.js';
import { CONTENT_DEFAULTS, CONTENT_GROUPS } from '../../web/js/content-defaults.js';

const TABLE = 'site_content';
const CACHE_MS = 10_000;

/** Longest value accepted, per field; the editor shows the same limit. */
const LIMITS = new Map(
  CONTENT_GROUPS.flatMap((group) => group.fields.map((field) => [field.key, field.maxLength || 4000])),
);

export class ContentError extends AppError {
  constructor(message, details) {
    super(400, 'invalid_content', message, details);
    this.name = 'ContentError';
  }
}

/**
 * Clean one patch, refusing anything the site would not use.
 *
 * Values are stored as plain text and rendered with `textContent`, so markup is
 * inert — but it is stripped of control characters and length-checked anyway,
 * because a 50,000-character ticker would break the page it scrolls across.
 */
export function validateContent(patch) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
    throw new ContentError('Send the page text as an object of key and value.');
  }

  const clean = {};
  for (const [key, rawValue] of Object.entries(patch)) {
    if (!LIMITS.has(key)) {
      throw new ContentError(`“${key}” is not a field this site has. Reload the page and try again.`);
    }
    if (typeof rawValue !== 'string') {
      throw new ContentError(`The text for “${key}” must be text.`);
    }

    // Control characters would break the marquee or the layout; newlines stay,
    // because a paragraph is a legitimate value.
    const value = rawValue.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim();
    const limit = LIMITS.get(key);
    if (value.length > limit) {
      throw new ContentError(`That is ${value.length} characters; the limit for “${key}” is ${limit}.`);
    }
    clean[key] = value;
  }

  if (!Object.keys(clean).length) {
    throw new ContentError('There was nothing to save.');
  }
  return clean;
}

/** Stored overrides merged over the defaults, with blanks treated as "default". */
export function effectiveValues(overrides = {}) {
  const values = { ...CONTENT_DEFAULTS };
  for (const [key, value] of Object.entries(overrides)) {
    if (key in CONTENT_DEFAULTS && typeof value === 'string' && value.trim() !== '') {
      values[key] = value;
    }
  }
  return values;
}

/**
 * The store itself.
 *
 * Supabase when the project is configured — the same condition the records use,
 * so one deployment has one answer — and a JSON file otherwise, which keeps
 * `SHEETS_MODE=local` users working exactly as before.
 */
export function createContentStore({
  url = '',
  serviceRoleKey = '',
  file = '',
  table = TABLE,
  fetchImpl = (...args) => globalThis.fetch(...args),
} = {}) {
  const base = String(url || '').replace(/\/+$/, '');
  const remote = Boolean(base && serviceRoleKey);
  if (!remote && !file) throw new Error('createContentStore needs either Supabase or a file path.');

  let cache = null;
  let cachedAt = 0;

  function invalidate() {
    cache = null;
    cachedAt = 0;
  }

  async function explain(response, what) {
    let detail = '';
    try {
      detail = (await response.text()).slice(0, 300);
    } catch {
      /* not text */
    }
    if (response.status === 404 || /does not exist|schema cache/i.test(detail)) {
      throw upstream(
        'The page text cannot be saved yet because its table does not exist. Run the SQL in docs/supabase-schema.sql in the Supabase SQL Editor, then try again.',
        { status: response.status, detail },
      );
    }
    if (response.status === 401 || response.status === 403) {
      throw upstream(`Supabase refused the page text while ${what}. Check the key and permissions.`, {
        status: response.status,
        detail,
      });
    }
    throw upstream(`Supabase refused the page text while ${what} (HTTP ${response.status}). ${detail}`.trim(), {
      status: response.status,
    });
  }

  async function readRemote() {
    let response;
    try {
      response = await fetchImpl(`${base}/rest/v1/${table}?select=key,value,updated_at`, {
        headers: serviceRoleHeaders(serviceRoleKey, { accept: 'application/json' }),
        signal: AbortSignal.timeout(15_000),
      });
    } catch (error) {
      // A paused project must not blank the site; the defaults are the fallback.
      throw upstream('Could not reach Supabase to read the page text.', { error: String(error) });
    }
    if (!response.ok) await explain(response, 'reading the page text');
    const rows = await response.json();
    const overrides = {};
    let updatedAt = null;
    for (const row of Array.isArray(rows) ? rows : []) {
      if (!row || typeof row.key !== 'string') continue;
      overrides[row.key] = String(row.value ?? '');
      if (row.updated_at && (!updatedAt || String(row.updated_at) > updatedAt)) updatedAt = String(row.updated_at);
    }
    return { overrides, updatedAt };
  }

  async function writeRemote(clean) {
    const now = new Date().toISOString();
    const rows = Object.entries(clean).map(([key, value]) => ({ key, value, updated_at: now }));
    let response;
    try {
      response = await fetchImpl(`${base}/rest/v1/${table}?on_conflict=key`, {
        method: 'POST',
        headers: serviceRoleHeaders(serviceRoleKey, {
          'content-type': 'application/json',
          accept: 'application/json',
          // Upsert: the key is the identity, so saving twice edits one row.
          prefer: 'resolution=merge-duplicates,return=minimal',
        }),
        body: JSON.stringify(rows),
        signal: AbortSignal.timeout(15_000),
      });
    } catch (error) {
      throw upstream('Could not reach Supabase to save the page text.', { error: String(error) });
    }
    if (!response.ok) await explain(response, 'saving the page text');
    return now;
  }

  async function readFileStore() {
    try {
      const raw = await fs.readFile(file, 'utf8');
      const parsed = JSON.parse(raw);
      return {
        overrides: parsed && typeof parsed.values === 'object' && parsed.values ? parsed.values : {},
        updatedAt: parsed?.updatedAt || null,
      };
    } catch (error) {
      if (error.code === 'ENOENT') return { overrides: {}, updatedAt: null };
      throw error;
    }
  }

  async function writeFileStore(clean) {
    const current = await readFileStore();
    const values = { ...current.overrides, ...clean };
    const now = new Date().toISOString();
    await fs.mkdir(path.dirname(file), { recursive: true });
    const temp = `${file}.${process.pid}.${Date.now()}.tmp`;
    await fs.writeFile(temp, `${JSON.stringify({ values, updatedAt: now }, null, 2)}\n`, 'utf8');
    await fs.rename(temp, file);
    return now;
  }

  /** Everything the pages need: merged values, plus what is stored for the editor. */
  async function read({ fresh = false } = {}) {
    if (!fresh && cache && Date.now() - cachedAt < CACHE_MS) return cache;

    let overrides = {};
    let updatedAt = null;
    try {
      ({ overrides, updatedAt } = remote ? await readRemote() : await readFileStore());
    } catch (error) {
      // Reading the text is not worth taking the site down for; say so once and
      // let the pages use their built-in wording.
      logger.warn('Page text could not be read; using the built-in wording', { error: error.message });
      return { values: effectiveValues({}), overrides: {}, updatedAt: null, degraded: true };
    }

    const stored = {};
    for (const [key, value] of Object.entries(overrides)) {
      if (key in CONTENT_DEFAULTS && typeof value === 'string' && value !== '') stored[key] = value;
    }

    cache = { values: effectiveValues(stored), overrides: stored, updatedAt, degraded: false };
    cachedAt = Date.now();
    return cache;
  }

  async function save(patch) {
    const clean = validateContent(patch);
    const updatedAt = remote ? await writeRemote(clean) : await writeFileStore(clean);
    invalidate();
    logger.info('Page text updated', { fields: Object.keys(clean).length, backend: remote ? 'supabase' : 'file' });
    return read({ fresh: true }).then((state) => ({ ...state, updatedAt: updatedAt || state.updatedAt }));
  }

  return { read, save, backend: remote ? 'supabase' : 'file', invalidate };
}
