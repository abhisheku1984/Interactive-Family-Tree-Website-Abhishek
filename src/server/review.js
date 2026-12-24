/**
 * Changes waiting for the family administrator's approval.
 *
 * With approval switched on (`CONTRIBUTIONS_AUTO_VERIFY=false`) a relative's
 * edit does not touch the archive. It lands here instead — the proposed field
 * values, who sent it, and when — and the live record keeps showing what it
 * always showed. The administrator opens the queue, reads the before → after,
 * and either applies it or throws it away.
 *
 * Deliberately a file of its own (`data/pending.json`), not a column of the
 * archive: a proposal is not family history until it is accepted, and a broken
 * or half-written queue must never put the archive at risk. Losing this file
 * costs waiting edits, never a record.
 */
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { AppError } from './lib/errors.js';

const ID_PATTERN = /^[a-z0-9]{6,32}$/;

function emptyQueue() {
  return { items: [] };
}

export class ReviewError extends AppError {
  constructor(message, { status = 400, code = 'invalid_proposal' } = {}) {
    super(status, code, message);
    this.name = 'ReviewError';
  }
}

export function createReviewStore({ file, maxItems = 500 } = {}) {
  if (!file) throw new Error('createReviewStore needs a file path.');

  const target = path.resolve(file);
  let queue = Promise.resolve();

  function serialise(task) {
    const run = queue.then(task, task);
    queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  async function read() {
    let text;
    try {
      text = await fs.readFile(target, 'utf8');
    } catch (error) {
      if (error.code === 'ENOENT') return emptyQueue();
      throw error;
    }
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      // A damaged queue must not stop the site working: it reads as empty.
      return emptyQueue();
    }
    const items = Array.isArray(parsed?.items) ? parsed.items : [];
    return {
      items: items.filter(
        (item) => item && ID_PATTERN.test(String(item.id)) && (item.kind === 'create' || item.kind === 'update'),
      ),
    };
  }

  async function write(data) {
    await fs.mkdir(path.dirname(target), { recursive: true });
    const temp = `${target}.${process.pid}.${Date.now()}.tmp`;
    await fs.writeFile(temp, JSON.stringify(data, null, 2), 'utf8');
    await fs.rename(temp, target);
  }

  /** Newest first: the administrator sees the most recent request at the top. */
  async function list() {
    const { items } = await read();
    return [...items].sort((a, b) => String(b.submittedAt).localeCompare(String(a.submittedAt)));
  }

  async function count() {
    return (await read()).items.length;
  }

  async function add({ personId = null, kind, changes = [], fields = {}, submittedBy = '', note = '' } = {}) {
    return serialise(async () => {
      const data = await read();
      if (data.items.length >= maxItems) {
        throw new ReviewError(
          `There are already ${data.items.length} changes waiting for approval. Approve or discard some first.`,
          { status: 429, code: 'review_queue_full' },
        );
      }
      const item = {
        id: crypto.randomBytes(6).toString('hex'),
        kind,
        personId: personId ? String(personId).toUpperCase() : null,
        changes: Array.isArray(changes) ? changes.slice(0, 60) : [],
        fields: fields && typeof fields === 'object' ? fields : {},
        submittedBy: String(submittedBy || '').trim().slice(0, 80),
        note: String(note || '').trim().slice(0, 300),
        submittedAt: new Date().toISOString(),
      };
      data.items.push(item);
      await write(data);
      return item;
    });
  }

  async function get(id) {
    const { items } = await read();
    return items.find((item) => item.id === String(id)) || null;
  }

  async function remove(id) {
    return serialise(async () => {
      const data = await read();
      const found = data.items.find((item) => item.id === String(id));
      if (!found) throw new ReviewError('That request is no longer waiting — it may already have been handled.', { status: 404, code: 'proposal_not_found' });
      data.items = data.items.filter((item) => item.id !== found.id);
      await write(data);
      return found;
    });
  }

  return { list, count, add, get, remove, file: target };
}
