/**
 * The family's photos and video, stored beside the archive.
 *
 * Two things live in `data/media/`: the files themselves, and a small
 * `manifest.json` that records what each one is (a photo or a video), its
 * caption, and when it was added. The manifest is what the site reads; the
 * files are only ever served by name, checked against the manifest, so a
 * request cannot reach any other file on the server.
 *
 * This is deliberately not a database table: media is presentation, the archive
 * is the family's record. Losing `data/media/` costs the gallery, never a
 * person. `npm run backup` copies the whole directory for that reason.
 */
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { AppError } from './lib/errors.js';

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

const MIME_BY_EXTENSION = new Map([
  ...IMAGE_TYPES,
  ...VIDEO_TYPES,
].map(([mime, extension]) => [extension, mime]));

/** Extensions we are willing to send back to a browser. */
const SERVABLE_EXTENSIONS = new Set(MIME_BY_EXTENSION.keys());

const ID_PATTERN = /^[a-z0-9]{6,32}$/;
const NAME_PATTERN = /^[a-z0-9-]{6,64}\.[a-z0-9]{3,4}$/;

/**
 * A refusal the person can act on ("that file is too big", "only photos and
 * video"), so it travels to the error handler as a normal AppError and comes
 * back as a readable message rather than a 500.
 */
export class MediaError extends AppError {
  constructor(message, { status = 400, code = 'invalid_media' } = {}) {
    super(status, code, message);
    this.name = 'MediaError';
  }
}

function emptyManifest() {
  return { items: [] };
}

export function createMediaStore({ dir, maxBytes = 8 * 1024 * 1024, maxItems = 60 } = {}) {
  if (!dir) throw new Error('createMediaStore needs a directory.');

  const root = path.resolve(dir);
  const manifestPath = path.join(root, 'manifest.json');
  let queue = Promise.resolve();

  /** One write at a time, so two uploads cannot interleave the manifest. */
  function serialise(task) {
    const run = queue.then(task, task);
    queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  async function ensureDir() {
    await fs.mkdir(root, { recursive: true });
  }

  async function readManifest() {
    await ensureDir();
    let raw;
    try {
      raw = await fs.readFile(manifestPath, 'utf8');
    } catch (error) {
      if (error.code === 'ENOENT') return emptyManifest();
      throw error;
    }
    if (!raw.trim()) return emptyManifest();
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch {
      // A corrupt manifest must not take the whole site down: the gallery goes
      // quiet until someone fixes the file, and the photos are still on disk.
      return emptyManifest();
    }
    const items = Array.isArray(parsed?.items) ? parsed.items : [];
    return {
      items: items
        .filter((item) => item && ID_PATTERN.test(String(item.id)) && NAME_PATTERN.test(String(item.file)))
        .map((item) => ({
          id: String(item.id),
          file: String(item.file),
          // One vocabulary everywhere: 'photo' or 'video'.
          kind: item.kind === 'video' ? 'video' : 'photo',
          mimeType: MIME_BY_EXTENSION.get(path.extname(item.file).toLowerCase()) || 'application/octet-stream',
          caption: String(item.caption ?? ''),
          year: String(item.year ?? ''),
          addedAt: String(item.addedAt ?? new Date(0).toISOString()),
        })),
    };
  }

  async function writeManifest(manifest) {
    const temp = `${manifestPath}.${process.pid}.${Date.now()}.tmp`;
    await fs.writeFile(temp, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
    await fs.rename(temp, manifestPath);
  }

  /** What the gallery shows: oldest first, so the story reads in order. */
  async function list() {
    const { items } = await readManifest();
    return items.sort((a, b) => a.addedAt.localeCompare(b.addedAt));
  }

  /**
   * Store one upload. `data` is a Buffer (decoded by the route from base64).
   */
  async function add({ filename = '', mimeType = '', data, caption = '', year = '' }) {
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
      // Falling back on the file name would let anything at all through, so the
      // browser-declared type must be one of the formats the gallery can show.
      throw new MediaError('Only JPG, PNG, WebP and GIF photos, or MP4 and WebM video, can be added.');
    }
    const kind = IMAGE_TYPES.has(type) ? 'photo' : 'video';

    return serialise(async () => {
      const manifest = await readManifest();
      if (manifest.items.length >= maxItems) {
        throw new MediaError(`The gallery is full (${maxItems} items). Remove something first.`);
      }

      const id = crypto.randomBytes(6).toString('hex');
      const file = `${id}${extension}`;
      await fs.writeFile(path.join(root, file), data);

      const item = {
        id,
        file,
        kind,
        caption: String(caption).trim().slice(0, 200),
        year: String(year).trim().slice(0, 20),
        addedAt: new Date().toISOString(),
      };
      manifest.items.push(item);
      try {
        await writeManifest(manifest);
      } catch (error) {
        // Never leave an orphan file behind if the manifest could not be saved.
        await fs.rm(path.join(root, file), { force: true });
        throw error;
      }
      void filename;
      return item;
    });
  }

  async function remove(id) {
    return serialise(async () => {
      const manifest = await readManifest();
      const item = manifest.items.find((candidate) => candidate.id === String(id));
      if (!item) throw new MediaError('That item is no longer in the gallery.', { status: 404, code: 'not_found' });
      manifest.items = manifest.items.filter((candidate) => candidate !== item);
      await writeManifest(manifest);
      await fs.rm(path.join(root, item.file), { force: true });
      return item;
    });
  }

  /**
   * Absolute path for a file the manifest knows about, or null. Anything not
   * listed in the manifest is refused, which is what keeps `/media/<name>` from
   * becoming a way to read the archive file itself.
   */
  async function pathFor(name) {
    const wanted = String(name || '');
    if (!NAME_PATTERN.test(wanted)) return null;
    if (!SERVABLE_EXTENSIONS.has(path.extname(wanted).toLowerCase())) return null;
    const { items } = await readManifest();
    if (!items.some((item) => item.file === wanted)) return null;
    const resolved = path.resolve(root, wanted);
    if (path.dirname(resolved) !== root) return null;
    return resolved;
  }

  return { dir: root, list, add, remove, pathFor, maxBytes };
}
