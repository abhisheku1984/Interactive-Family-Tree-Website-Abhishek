/**
 * The family album in Supabase Storage.
 *
 * Photographs were the last thing still living on the server's disk, so a deploy
 * kept emptying the gallery even after the records moved into Postgres. This is
 * the same store the local one is — same interface, same validation, same
 * limits — with two changes:
 *
 *   1. The bytes go to a Supabase Storage bucket instead of `data/media/`.
 *   2. The manifest is a `media_items` table instead of `manifest.json`.
 *
 * The bucket stays private. Nothing in the browser talks to Supabase; the site
 * fetches the bytes with the service key and streams them back, so a photo URL
 * is still `/media/<name>` and still only serves files the manifest lists.
 *
 * Order of operations on an upload is deliberate: the bytes are stored first and
 * the row second, and the bytes are deleted again if the row cannot be written.
 * The reverse order would list a photograph that does not exist yet.
 */
import crypto from 'node:crypto';
import path from 'node:path';
import { serviceRoleHeaders } from './lib/supabaseAuth.js';
import { upstream } from './lib/errors.js';
import { logger } from './lib/logger.js';
import { MediaError } from './media.js';

const IMAGE_TYPES = new Map([
  ['image/jpeg', '.jpg'],
  ['image/png', '.png'],
  ['image/webp', '.webp'],
  ['image/gif', '.gif'],
]);

const VIDEO_TYPES = new Map([
  ['video/mp4', '.mp4'],
  ['video/webm', '.webm'],
]);

const MIME_BY_EXTENSION = new Map([...IMAGE_TYPES, ...VIDEO_TYPES].map(([mime, extension]) => [extension, mime]));

const SERVABLE_EXTENSIONS = new Set(MIME_BY_EXTENSION.keys());
const NAME_PATTERN = /^[a-z0-9-]{6,64}\.[a-z0-9]{3,4}$/;

function itemFromRow(row) {
  const file = String(row.file || '');
  return {
    id: String(row.id),
    file,
    kind: row.kind === 'video' ? 'video' : 'photo',
    mimeType: MIME_BY_EXTENSION.get(path.extname(file).toLowerCase()) || 'application/octet-stream',
    caption: String(row.caption ?? ''),
    year: String(row.year ?? ''),
    addedAt: new Date(row.added_at || 0).toISOString(),
  };
}

export function createSupabaseMediaStore({
  url = '',
  serviceRoleKey = '',
  bucket = '',
  table = 'media_items',
  maxBytes = 8 * 1024 * 1024,
  maxItems = 300,
  fetchImpl = (...args) => globalThis.fetch(...args),
} = {}) {
  if (!bucket) throw new Error('createSupabaseMediaStore needs a bucket name.');

  const base = String(url || '').replace(/\/+$/, '');
  const configured = Boolean(base && serviceRoleKey);

  function requireConfigured() {
    if (!configured) {
      throw upstream('The photograph store is not configured. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY, then restart.');
    }
  }

  // Same rule as the records adapter: an `sb_secret_…` key goes on `apikey` only.
  const authHeaders = () => serviceRoleHeaders(serviceRoleKey);

  /** Turn a Supabase refusal into something the administrator can act on. */
  async function explain(response, what) {
    let detail = '';
    try {
      detail = (await response.text()).slice(0, 300);
    } catch {
      /* not text */
    }
    if (response.status === 540 || /paused/i.test(detail)) {
      throw upstream(
        'The Supabase project is paused (the free plan pauses a project after a week without use). Restore it in the Supabase dashboard — the photographs are still there.',
      );
    }
    // A 404 here is not always the bucket: the album's own table can be the
    // missing thing, and saying "the bucket does not exist" sent the reader to
    // create a bucket that was already there.
    if (/bucket not found/i.test(detail)) {
      throw upstream(
        `The storage bucket "${bucket}" does not exist. In Supabase: Storage → New bucket → name it ${bucket} → leave "Public bucket" off. The SQL in docs/supabase-schema.sql also creates it.`,
        { detail },
      );
    }
    if (response.status === 404) {
      throw upstream(
        `Supabase could not find what the album needed while ${what}. Run the SQL in docs/supabase-schema.sql in the Supabase SQL Editor: it creates the media_items table and the ${bucket} bucket.`,
        { status: response.status, detail },
      );
    }
    if (response.status === 401 || response.status === 403) {
      throw upstream(
        'Supabase refused the photograph request. Check SUPABASE_SERVICE_ROLE_KEY is the service_role key for this project.',
        { status: response.status, detail },
      );
    }
    throw upstream(`Supabase refused the photograph request while ${what} (HTTP ${response.status}). ${detail}`.trim(), {
      status: response.status,
    });
  }

  async function storageRequest(objectPath, { method = 'GET', body, contentType, what = 'serving a photograph' } = {}) {
    requireConfigured();
    const target = `${base}/storage/v1/object/${encodeURIComponent(bucket)}/${objectPath
      .split('/')
      .map(encodeURIComponent)
      .join('/')}`;
    let response;
    try {
      response = await fetchImpl(target, {
        method,
        headers: {
          ...authHeaders(),
          ...(contentType ? { 'content-type': contentType } : {}),
          ...(method === 'POST' ? { 'x-upsert': 'true' } : {}),
        },
        body,
        signal: AbortSignal.timeout(25_000),
      });
    } catch (error) {
      throw upstream('Could not reach Supabase Storage. The project may be paused, or the server has no internet access.', {
        error: String(error),
      });
    }
    if (!response.ok) await explain(response, what);
    return response;
  }

  async function dbRequest(pathAndQuery, { method = 'GET', body, prefer, what = 'reading the album' } = {}) {
    requireConfigured();
    let response;
    try {
      response = await fetchImpl(`${base}/rest/v1/${pathAndQuery}`, {
        method,
        headers: {
          ...authHeaders(),
          accept: 'application/json',
          'content-type': 'application/json',
          ...(prefer ? { prefer } : {}),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(20_000),
      });
    } catch (error) {
      throw upstream('Could not reach Supabase. The project may be paused, or the server has no internet access.', {
        error: String(error),
      });
    }
    if (!response.ok) await explain(response, what);
    return response;
  }

  let queue = Promise.resolve();
  function serialise(task) {
    const run = queue.then(task, task);
    queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  async function list() {
    const response = await dbRequest(`${table}?select=*&order=added_at.asc`, { what: 'listing the album' });
    const rows = await response.json();
    return (Array.isArray(rows) ? rows : []).map(itemFromRow).sort((a, b) => a.addedAt.localeCompare(b.addedAt));
  }

  async function add({ filename = '', mimeType = '', data, caption = '', year = '' } = {}) {
    if (!Buffer.isBuffer(data) || !data.length) {
      throw new MediaError('That file arrived empty. Try choosing it again.');
    }
    if (data.length > maxBytes) {
      throw new MediaError(
        `That file is ${(data.length / 1024 / 1024).toFixed(1)} MB; the limit is ${(maxBytes / 1024 / 1024).toFixed(0)} MB.`,
        { status: 413, code: 'file_too_large' },
      );
    }

    const type = String(mimeType).toLowerCase().split(';')[0].trim();
    const extension = IMAGE_TYPES.get(type) || VIDEO_TYPES.get(type);
    if (!extension) {
      throw new MediaError('Only JPG, PNG, WebP and GIF photos, or MP4 and WebM video, can be added.');
    }
    const kind = IMAGE_TYPES.has(type) ? 'photo' : 'video';

    return serialise(async () => {
      const existing = await list();
      if (existing.length >= maxItems) {
        throw new MediaError(`The album is full (${maxItems} items). Remove something first.`);
      }

      const id = crypto.randomBytes(6).toString('hex');
      const file = `${id}${extension}`;

      // Bytes first, then the row: a row with no bytes would be a broken tile in
      // the gallery, while bytes with no row are invisible and cheap.
      await storageRequest(file, { method: 'POST', body: data, contentType: type, what: `storing ${filename || file}` });

      const record = {
        id,
        file,
        kind,
        caption: String(caption).trim().slice(0, 200),
        year: String(year).trim().slice(0, 20),
        added_at: new Date().toISOString(),
      };

      try {
        await dbRequest(table, { method: 'POST', body: record, prefer: 'return=minimal', what: 'recording the photograph' });
      } catch (error) {
        // Never leave an invisible orphan taking up the family's storage quota.
        await storageRequest(file, { method: 'DELETE', what: 'cleaning up' }).catch(() => {});
        throw error;
      }

      logger.info('Photograph stored in Supabase Storage', { bucket, file, bytes: data.length });
      return itemFromRow(record);
    });
  }

  async function remove(id) {
    return serialise(async () => {
      const items = await list();
      const item = items.find((candidate) => candidate.id === String(id));
      if (!item) throw new MediaError('That item is no longer in the gallery.', { status: 404, code: 'not_found' });

      await dbRequest(`${table}?id=eq.${encodeURIComponent(item.id)}`, {
        method: 'DELETE',
        prefer: 'return=minimal',
        what: 'removing the photograph',
      });
      // The row is gone, so the photo is off the site. Bin the bytes; a failure
      // here costs storage quota, not a wrong page.
      await storageRequest(item.file, { method: 'DELETE', what: 'deleting the photograph' }).catch((error) => {
        logger.warn('Photograph bytes could not be deleted from storage', { file: item.file, error: error.message });
      });
      return item;
    });
  }

  /** The bytes, for `/media/<name>`. Refused unless the album lists the file. */
  async function readFile(name) {
    const wanted = String(name || '');
    if (!NAME_PATTERN.test(wanted)) return null;
    if (!SERVABLE_EXTENSIONS.has(path.extname(wanted).toLowerCase())) return null;

    const items = await list();
    if (!items.some((item) => item.file === wanted)) return null;

    const response = await storageRequest(wanted, { what: `serving ${wanted}` });
    const buffer = Buffer.from(await response.arrayBuffer());
    return {
      body: buffer,
      contentType: response.headers.get('content-type') || MIME_BY_EXTENSION.get(path.extname(wanted).toLowerCase()) || 'application/octet-stream',
    };
  }

  return {
    dir: `supabase:${bucket}`,
    backend: 'supabase',
    bucket,
    maxBytes,
    list,
    add,
    remove,
    readFile,
    // No file on this disk to send, so the file route uses readFile instead.
    pathFor: async () => null,
  };
}
