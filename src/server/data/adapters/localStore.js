/**
 * Local file storage: the default backend, and the reason no Google account is
 * needed to run this archive.
 *
 * The whole store is one JSON file holding the same two tables a spreadsheet
 * would:
 *
 *   {
 *     "people":        { "headers": [...], "rows": [{ "rowNumber": 2, "cells": ["", ...] }] },
 *     "relationships": { "headers": [...], "rows": [...] }
 *   }
 *
 * Row numbers are spreadsheet row numbers (the header row is row 1), because
 * the repository, the admin editor and the merge logic all speak in the same
 * coordinates whether the data lives here or in a sheet. A gap in the numbering
 * is kept as a gap: nothing is renumbered behind the caller's back.
 *
 * Three promises this module keeps, because the file is a family's history:
 *
 *  1. **Nothing is lost.** Writes are serialised through one queue, so two
 *     people saving at the same moment cannot overwrite each other, and every
 *     write lands as a whole file (temp file + rename), so a crash mid-write
 *     leaves the previous good file in place.
 *  2. **Nothing is invented.** A file that cannot be parsed is reported, never
 *     replaced. Losing an unreadable file automatically would be worse than
 *     refusing to start.
 *  3. **No surprises.** A fresh file is created with the canonical columns, so
 *     the first person added from the website has a column to land in.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { PEOPLE_HEADERS, RELATIONSHIP_HEADERS } from '../schema.js';
import { upstream } from '../../lib/errors.js';

const TABLE_DEFINITIONS = {
  people: { headers: PEOPLE_HEADERS },
  relationships: { headers: RELATIONSHIP_HEADERS },
};

/** "People" / "people" / "PEOPLE" all mean the people table. */
function tableKey(name) {
  const key = String(name || '').trim().toLowerCase();
  if (key.startsWith('people') || key.startsWith('person')) return 'people';
  if (key.startsWith('relation')) return 'relationships';
  return null;
}

function emptyTable(kind) {
  return { headers: [...TABLE_DEFINITIONS[kind].headers], rows: [] };
}

/** Pad or trim a cells array to the header width, so columns stay aligned. */
function fitCells(cells, width) {
  const out = Array.isArray(cells) ? [...cells] : [];
  while (out.length < width) out.push('');
  return out.slice(0, Math.max(width, 1));
}

/**
 * Turn whatever is in the file into the two tables this store promises: headers
 * as strings, rows as { rowNumber, cells } with cells padded to the header width
 * and ordered by row number. Used when reading, and again when an imported
 * archive is written, so both paths agree on the shape.
 */
function coerceStore(parsed) {
  const store = {};
  for (const kind of Object.keys(TABLE_DEFINITIONS)) {
    const table = parsed?.[kind] || {};
    const headers = Array.isArray(table.headers) && table.headers.length ? [...table.headers] : [...TABLE_DEFINITIONS[kind].headers];
    const rows = Array.isArray(table.rows) ? table.rows : [];
    store[kind] = {
      headers,
      rows: rows
        .map((row, index) => {
          if (Array.isArray(row)) return { rowNumber: index + 2, cells: fitCells(row, headers.length) };
          if (!row || typeof row !== 'object') return null;
          const rowNumber = Number.isFinite(Number(row.rowNumber)) ? Number(row.rowNumber) : index + 2;
          return { rowNumber, cells: fitCells(row.cells, headers.length) };
        })
        .filter(Boolean)
        .sort((a, b) => a.rowNumber - b.rowNumber),
    };
  }
  return store;
}

export function createLocalStoreAdapter({ file } = {}) {
  if (!file) throw new Error('createLocalStoreAdapter needs a file path.');

  const target = path.resolve(file);
  let queue = Promise.resolve();

  /** Run one write at a time; a rejected task must not wedge the queue. */
  function serialise(task) {
    const run = queue.then(task, task);
    queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  async function ensureFile() {
    try {
      await fs.access(target);
      return;
    } catch {
      // First run: create an empty archive with its canonical columns.
    }
    const empty = { people: emptyTable('people'), relationships: emptyTable('relationships') };
    await writeFileAtomic(empty);
  }

  async function writeFileAtomic(store) {
    await fs.mkdir(path.dirname(target), { recursive: true });
    const temp = `${target}.${process.pid}.${Date.now()}.tmp`;
    await fs.writeFile(temp, `${JSON.stringify(store, null, 2)}\n`, 'utf8');
    await fs.rename(temp, target);
  }

  /**
   * Read and validate the file. Anything unreadable is an error the caller can
   * show; it is never silently rewritten.
   */
  async function readStore() {
    await ensureFile();
    let raw;
    try {
      raw = await fs.readFile(target, 'utf8');
    } catch (error) {
      throw upstream(`The family archive at ${target} could not be read: ${error.message}`);
    }

    if (!raw.trim()) {
      // An empty file is a fresh archive, not a corrupt one.
      return { people: emptyTable('people'), relationships: emptyTable('relationships') };
    }

    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw upstream(
        `The family archive at ${target} is not valid JSON. It has been left exactly as it is — restore a backup or fix the file before editing from the website.`,
      );
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw upstream(`The family archive at ${target} does not contain the expected tables.`);
    }
    return coerceStore(parsed);
  }

  function requireTable(store, name) {
    const key = tableKey(name);
    if (!key) throw new Error(`Unknown table "${name}". Use People or Relationships.`);
    return [key, store[key]];
  }

  return {
    mode: 'local',
    capabilities: { read: true, writeBack: true },
    file: target,

    /** Both tables, with spreadsheet row numbers, for the repository. */
    async readAll() {
      const store = await readStore();
      return {
        people: store.people,
        relationships: store.relationships,
        meta: {
          source: 'local',
          spreadsheetId: 'local',
          sheets: ['People', 'Relationships'],
          file: target,
          fetchedAt: new Date().toISOString(),
        },
      };
    },

    /** Append whole rows; returns the first row number used. */
    async appendRows(tableName, rows) {
      const incoming = Array.isArray(rows) ? rows : [];
      if (!incoming.length) return { startRow: 0, count: 0 };

      return serialise(async () => {
        const store = await readStore();
        const [key, table] = requireTable(store, tableName);
        const highest = table.rows.reduce((max, row) => Math.max(max, row.rowNumber), 1);
        const startRow = highest + 1;
        incoming.forEach((cells, index) => {
          table.rows.push({ rowNumber: startRow + index, cells: fitCells(cells, table.headers.length) });
        });
        store[key] = table;
        await writeFileAtomic(store);
        return { startRow, count: incoming.length, endRow: startRow + incoming.length - 1 };
      });
    },

    /** Write individual cells by spreadsheet row number and column index. */
    async updateCells(tableName, updates) {
      const list = Array.isArray(updates) ? updates : [];
      if (!list.length) return { updated: 0 };

      return serialise(async () => {
        const store = await readStore();
        const [key, table] = requireTable(store, tableName);
        const byRow = new Map(table.rows.map((row) => [row.rowNumber, row]));

        for (const update of list) {
          const rowNumber = Number(update?.rowNumber);
          const columnIndex = Number(update?.columnIndex);
          if (!Number.isFinite(rowNumber) || rowNumber < 2) continue;
          if (!Number.isFinite(columnIndex) || columnIndex < 0) continue;

          let row = byRow.get(rowNumber);
          if (!row) {
            // A row the caller knows about but this file does not have yet
            // (an import writing further down the table).
            row = { rowNumber, cells: fitCells([], table.headers.length) };
            byRow.set(rowNumber, row);
            table.rows.push(row);
          }
          while (row.cells.length <= columnIndex) row.cells.push('');
          row.cells[columnIndex] = update.value === null || update.value === undefined ? '' : String(update.value);
        }

        table.rows.sort((a, b) => a.rowNumber - b.rowNumber);
        store[key] = table;
        await writeFileAtomic(store);
        return { updated: list.length };
      });
    },

    /** Insert a header that an older archive is missing, padding every row. */
    async ensureHeaders(tableName, headers) {
      const wanted = Array.isArray(headers) ? headers : [];
      if (!wanted.length) return { added: [] };

      return serialise(async () => {
        const store = await readStore();
        const [key, table] = requireTable(store, tableName);
        const added = [];
        for (const header of wanted) {
          if (table.headers.includes(header)) continue;
          const index = TABLE_DEFINITIONS[key].headers.indexOf(header);
          const at = index === -1 ? table.headers.length : index;
          table.headers.splice(at, 0, header);
          for (const row of table.rows) row.cells.splice(at, 0, '');
          added.push(header);
        }
        if (added.length) {
          store[key] = table;
          await writeFileAtomic(store);
        }
        return { added };
      });
    },

    /** Raw file text, for the admin export and for backups. */
    async readRawText() {
      await ensureFile();
      return fs.readFile(target, 'utf8');
    },

    /**
     * Replace the whole archive with an imported one.
     *
     * The file that is there now is copied aside first — a mistaken import is
     * one rename away from being undone — and the new tables are written
     * atomically, so a half-written archive never exists on disk.
     */
    async replaceAll(next) {
      return serialise(async () => {
        const store = coerceStore(next);

        let backupFile = null;
        try {
          const existing = await fs.readFile(target, 'utf8');
          if (existing.trim()) {
            // Second precision, plus a counter, so two imports in the same
            // minute never overwrite each other's safety copy.
            const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
            backupFile = `${target}.before-import-${stamp}`;
            let attempt = 2;
            while (await fs.access(backupFile).then(() => true, () => false)) {
              backupFile = `${target}.before-import-${stamp}-${attempt}`;
              attempt += 1;
            }
            await fs.writeFile(backupFile, existing, 'utf8');
          }
        } catch (error) {
          if (error.code !== 'ENOENT') throw error;
        }

        await writeFileAtomic(store);
        return { backupFile };
      });
    },
  };
}
