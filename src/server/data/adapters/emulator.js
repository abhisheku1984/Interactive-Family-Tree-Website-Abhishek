/**
 * DEVELOPMENT ONLY adapter.
 *
 * Implements the same read/write contract as the Google Sheets adapters against
 * a local JSON file, so the app can be developed and demoed without credentials.
 * The UI labels this mode clearly, and config validation refuses to start with
 * SHEETS_MODE=emulator when NODE_ENV=production.
 */
import fs from 'node:fs';
import path from 'node:path';
import { buildSeed } from '../../fixtures/emulatorSeed.js';
import { logger } from '../../lib/logger.js';

export function createEmulatorAdapter({ file }) {
  let state = null;

  function load() {
    if (state) return state;
    try {
      if (fs.existsSync(file)) {
        const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
        if (parsed && parsed.people && parsed.relationships) {
          state = parsed;
          return state;
        }
      }
    } catch (error) {
      logger.warn('Emulator data file could not be read; reseeding.', { error: String(error) });
    }
    state = buildSeed();
    persist();
    return state;
  }

  function persist() {
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, `${JSON.stringify(state, null, 2)}\n`, 'utf8');
    } catch (error) {
      logger.warn('Emulator data file could not be written.', { error: String(error) });
    }
  }

  return {
    mode: 'emulator',
    capabilities: { writeBack: true, createPerson: true },

    async readAll() {
      const data = load();
      return {
        people: data.people,
        relationships: data.relationships,
        meta: {
          spreadsheetId: 'emulator',
          source: 'emulator',
          fetchedAt: new Date().toISOString(),
          sheets: ['People', 'Relationships'],
        },
      };
    },

    async updateCells(sheetName, updates) {
      const data = load();
      const sheet = sheetName === 'Relationships' ? data.relationships : data.people;
      if (!sheet) throw new Error(`Unknown sheet "${sheetName}"`);

      // Look rows up by their spreadsheet row number (1 = header row, so data
      // starts at 2). Never derive the index arithmetically: row numbers and
      // array positions drift apart as rows are appended or skipped.
      const byRowNumber = new Map(sheet.rows.map((row) => [row.rowNumber, row]));

      for (const update of updates) {
        let row = byRowNumber.get(update.rowNumber);
        if (!row) {
          row = { rowNumber: update.rowNumber, cells: [] };
          sheet.rows.push(row);
          byRowNumber.set(update.rowNumber, row);
        }
        while (row.cells.length <= update.columnIndex) row.cells.push('');
        row.cells[update.columnIndex] = update.value;
      }

      sheet.rows.sort((a, b) => a.rowNumber - b.rowNumber);
      persist();
      return { updatedRows: new Set(updates.map((u) => u.rowNumber)).size };
    },

    async appendRows(sheetName, rows) {
      const data = load();
      const sheet = sheetName === 'Relationships' ? data.relationships : data.people;
      for (const cells of rows) {
        const nextRowNumber = sheet.rows.length ? sheet.rows[sheet.rows.length - 1].rowNumber + 1 : 2;
        sheet.rows.push({ rowNumber: nextRowNumber, cells });
      }
      persist();
      return { appended: rows.length };
    },

    async describe() {
      return { spreadsheetId: 'emulator', title: 'Emulator (local fixture data)', sheets: ['People', 'Relationships'] };
    },

    reset() {
      state = null;
    },
  };
}
