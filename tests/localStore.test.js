/**
 * Local file storage: the default backend. It starts empty, must never lose a
 * write, and must never overwrite a file it cannot parse.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createLocalStoreAdapter } from '../src/server/data/adapters/localStore.js';
import { PEOPLE_HEADERS, RELATIONSHIP_HEADERS } from '../src/server/data/schema.js';

function tempFile() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'family-local-'));
  return path.join(dir, 'family.json');
}

test('a fresh store is created empty, with the canonical columns', async () => {
  const file = tempFile();
  const adapter = createLocalStoreAdapter({ file });
  const data = await adapter.readAll();

  assert.ok(fs.existsSync(file), 'the file is created on first use');
  assert.deepEqual(data.people.headers, PEOPLE_HEADERS);
  assert.deepEqual(data.people.rows, []);
  assert.deepEqual(data.relationships.headers, RELATIONSHIP_HEADERS);
  assert.equal(data.meta.source, 'local');
});

test('appended rows get sequential spreadsheet row numbers starting at 2', async () => {
  const adapter = createLocalStoreAdapter({ file: tempFile() });
  await adapter.appendRows('People', [['a'], ['b'], ['c']]);
  const data = await adapter.readAll();
  assert.deepEqual(data.people.rows.map((row) => row.rowNumber), [2, 3, 4]);
});

test('cells are written to the row number given, not an array index', async () => {
  const file = tempFile();
  const adapter = createLocalStoreAdapter({ file });
  // A sparse file: rows 2 and 7 exist, rows 3-6 do not.
  await adapter.appendRows('People', [['first']]);
  await adapter.updateCells('People', [
    { rowNumber: 7, columnIndex: 1, value: 'seventh' },
    { rowNumber: 2, columnIndex: 1, value: 'second' },
  ]);

  const data = await adapter.readAll();
  const byNumber = new Map(data.people.rows.map((row) => [row.rowNumber, row.cells]));
  assert.equal(byNumber.get(2)[1], 'second');
  assert.equal(byNumber.get(7)[1], 'seventh');
  assert.equal(data.people.rows.length, 2, 'no phantom rows are created for the gap');
});

test('a new row appended after a gap uses the highest row number, not the count', async () => {
  const adapter = createLocalStoreAdapter({ file: tempFile() });
  await adapter.appendRows('People', [['one']]);
  await adapter.updateCells('People', [{ rowNumber: 9, columnIndex: 0, value: 'nine' }]);
  const result = await adapter.appendRows('People', [['ten']]);
  assert.equal(result.startRow, 10);
});

test('writes survive a fresh adapter (they are persisted, not cached)', async () => {
  const file = tempFile();
  const first = createLocalStoreAdapter({ file });
  await first.appendRows('People', [['persisted']]);

  const second = createLocalStoreAdapter({ file });
  const data = await second.readAll();
  assert.equal(data.people.rows[0].cells[0], 'persisted');
});

test('a file that cannot be parsed is never overwritten', async () => {
  const file = tempFile();
  fs.writeFileSync(file, '{ this is not json', 'utf8');
  const adapter = createLocalStoreAdapter({ file });

  await assert.rejects(() => adapter.readAll(), /not valid JSON/);
  assert.equal(fs.readFileSync(file, 'utf8'), '{ this is not json', 'the original bytes are untouched');
});

test('concurrent appends do not lose writes', async () => {
  const adapter = createLocalStoreAdapter({ file: tempFile() });
  await Promise.all([
    adapter.appendRows('People', [['a']]),
    adapter.appendRows('People', [['b']]),
    adapter.appendRows('People', [['c']]),
    adapter.appendRows('People', [['d']]),
  ]);
  const data = await adapter.readAll();
  assert.equal(data.people.rows.length, 4);
  const rowNumbers = data.people.rows.map((row) => row.rowNumber).sort((x, y) => x - y);
  assert.deepEqual(rowNumbers, [2, 3, 4, 5], 'row numbers stay unique and ordered');
});
