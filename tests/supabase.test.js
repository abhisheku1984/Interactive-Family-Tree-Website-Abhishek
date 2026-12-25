/**
 * The Supabase backend, tested against a stand-in for PostgREST.
 *
 * The point of this backend is that the archive outlives the server, so the
 * tests are written around the failure modes that would break that promise: a
 * paused project, a wrong key, a missing table, a row that vanished under an
 * edit, and an import that must never half-empty the family's records.
 */
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { createSupabaseAdapter, PEOPLE_COLUMNS, RELATIONSHIP_COLUMNS } from '../src/server/data/adapters/supabase.js';
import { createFakeSupabase, FAKE_SERVICE_KEY } from './fakeSupabase.js';
import { validateConfig } from '../src/server/config.js';
import { PEOPLE_HEADERS, RELATIONSHIP_HEADERS } from '../src/server/data/schema.js';

const SERVICE_KEY = FAKE_SERVICE_KEY;
const ROOT = path.resolve(import.meta.dirname, '..');
const sql = fs.readFileSync(path.join(ROOT, 'docs/supabase-schema.sql'), 'utf8');

const fake = createFakeSupabase();
let url;
let adapter;

before(async () => {
  url = await fake.start();
  adapter = createSupabaseAdapter({ url, serviceRoleKey: SERVICE_KEY });
  fake.state.people.push(
    { id: 2, full_name: 'Moti Upadhyay', person_id: 'FAM-1', privacy: 'public', date_of_birth: '1918' },
    { id: 3, full_name: 'Sona Devi', person_id: 'FAM-2', privacy: 'public', spouse_id: 'FAM-1' },
  );
});

after(async () => {
  await fake.stop();
});

test('the schema file matches the columns the adapter writes', () => {
  // The SQL is what a person pastes into Supabase; a column the adapter writes
  // and the SQL does not have is an archive that silently drops a field.
  for (const [header, column] of PEOPLE_COLUMNS) {
    assert.ok(sql.includes(`  ${column} text not null default ''`), `people.${column} (${header}) exists in the schema`);
  }
  for (const [header, column] of RELATIONSHIP_COLUMNS) {
    assert.ok(sql.includes(`  ${column} text not null default ''`), `relationships.${column} (${header}) exists in the schema`);
  }

  // Every canonical header has a column, in the same order.
  assert.deepEqual(PEOPLE_COLUMNS.map(([header]) => header), [...PEOPLE_HEADERS]);
  assert.deepEqual(RELATIONSHIP_COLUMNS.map(([header]) => header), [...RELATIONSHIP_HEADERS]);

  // The dangerous bits of the schema: the import function must be atomic, the
  // tables must be closed to the public keys, and the function must not be
  // callable by them either (Postgres grants EXECUTE to PUBLIC by default).
  assert.match(sql, /create or replace function public\.replace_archive/);
  assert.match(sql, /security definer/);
  assert.match(sql, /alter table public\.people enable row level security/);
  assert.match(sql, /revoke all on public\.people from anon, authenticated/);
  assert.match(sql, /revoke all on function public\.replace_archive\(jsonb, jsonb\) from public, anon, authenticated/);
  assert.match(sql, /raise exception 'An archive with no people in it is refused\.'/);
});

test('reading returns rows in the order the site expects', async () => {
  const raw = await adapter.readAll();

  assert.deepEqual(raw.people.headers, [...PEOPLE_HEADERS]);
  assert.equal(raw.people.rows.length, 2);
  assert.equal(raw.people.rows[0].rowNumber, 2, 'the database id is the row number');
  const cells = raw.people.rows[0].cells;
  assert.equal(cells[PEOPLE_HEADERS.indexOf('Full Name')], 'Moti Upadhyay');
  assert.equal(cells[PEOPLE_HEADERS.indexOf('Person ID')], 'FAM-1');
  assert.equal(cells[PEOPLE_HEADERS.indexOf('Date of Birth')], '1918');
  // A column with no value is an empty string, never null or undefined.
  assert.equal(cells[PEOPLE_HEADERS.indexOf('Email')], '');
  assert.equal(raw.meta.source, 'supabase');
  assert.deepEqual(raw.relationships.headers, [...RELATIONSHIP_HEADERS]);
});

test('adding a person inserts only the mapped columns and returns the new row numbers', async () => {
  const cells = new Array(PEOPLE_HEADERS.length).fill('');
  cells[PEOPLE_HEADERS.indexOf('Full Name')] = 'Ram Upadhyay';
  cells[PEOPLE_HEADERS.indexOf('Person ID')] = 'FAM-3';

  const result = await adapter.appendRows('People', [cells]);

  assert.equal(result.count, 1);
  assert.ok(result.startRow >= 2, 'a row number the caller can write to afterwards');

  const inserted = fake.state.people.find((row) => row.full_name === 'Ram Upadhyay');
  assert.ok(inserted, 'the person reached the database');
  assert.equal(inserted.person_id, 'FAM-3');
  assert.equal(inserted.email, '', 'unset fields are empty strings, so the NOT NULL default holds');
});

test('several field changes in one row travel as a single PATCH', async () => {
  const before = fake.state.calls.length;
  const rowNumber = fake.state.people.find((row) => row.full_name === 'Ram Upadhyay').id;

  await adapter.updateCells('People', [
    { rowNumber, columnIndex: PEOPLE_HEADERS.indexOf('Profession'), value: 'Teacher' },
    { rowNumber, columnIndex: PEOPLE_HEADERS.indexOf('Email'), value: 'ram@example.com' },
    { rowNumber, columnIndex: PEOPLE_HEADERS.indexOf('Branch'), value: 'Pasarma' },
  ]);

  const patches = fake.state.calls.slice(before).filter((call) => call.method === 'PATCH');
  assert.equal(patches.length, 1, 'three cells, one request');
  assert.deepEqual(JSON.parse(patches[0].body), { profession: 'Teacher', email: 'ram@example.com', branch: 'Pasarma' });

  const record = fake.state.people.find((row) => row.id === rowNumber);
  assert.equal(record.profession, 'Teacher');
});

test('an edit aimed at a row that is no longer there is reported, not swallowed', async () => {
  await assert.rejects(
    () => adapter.updateCells('People', [{ rowNumber: 9999, columnIndex: 1, value: 'Ghost' }]),
    /no longer in the people table, so the change was not saved/,
  );
});

test('an import replaces both tables in one call and refuses an empty archive', async () => {
  const peopleCells = new Array(PEOPLE_HEADERS.length).fill('');
  peopleCells[PEOPLE_HEADERS.indexOf('Full Name')] = 'Imported Person';
  peopleCells[PEOPLE_HEADERS.indexOf('Person ID')] = 'FAM-9';

  const callsBefore = fake.state.calls.length;
  await adapter.replaceAll({
    people: { headers: [...PEOPLE_HEADERS], rows: [{ rowNumber: 2, cells: peopleCells }] },
    relationships: { headers: [...RELATIONSHIP_HEADERS], rows: [] },
  });

  const rpcCalls = fake.state.calls.slice(callsBefore).filter((call) => call.path === '/rest/v1/rpc/replace_archive');
  assert.equal(rpcCalls.length, 1, 'one transaction, not two tables written separately');
  assert.equal(fake.state.people.length, 1);
  assert.equal(fake.state.people[0].full_name, 'Imported Person');

  const callsBeforeEmpty = fake.state.calls.length;
  await assert.rejects(
    () => adapter.replaceAll({ people: { headers: [], rows: [] }, relationships: { headers: [], rows: [] } }),
    /holds no people/,
  );
  assert.equal(fake.state.calls.length, callsBeforeEmpty, 'nothing was sent to the server');
});

test('a paused project says it is paused, and never says "fetch failed"', async () => {
  fake.state.mode = 'paused';
  await assert.rejects(() => adapter.readAll(), (error) => {
    assert.match(error.message, /paused/i);
    assert.match(error.message, /restore it/i);
    assert.match(error.message, /records are still there/i);
    return true;
  });
  fake.state.mode = 'ok';
});

test('a rejected key names the variable to check, and never echoes the key', async () => {
  fake.state.mode = 'unauthorised';
  await assert.rejects(() => adapter.readAll(), (error) => {
    assert.match(error.message, /SUPABASE_SERVICE_ROLE_KEY/);
    assert.ok(!error.message.includes(SERVICE_KEY), 'the master key must not appear in an error');
    assert.ok(!JSON.stringify(error.details || {}).includes(SERVICE_KEY));
    return true;
  });
  fake.state.mode = 'ok';
});

test('a missing table points at the SQL to paste', async () => {
  fake.state.mode = 'missing-table';
  await assert.rejects(() => adapter.readAll(), /docs\/supabase-schema\.sql/);
  fake.state.mode = 'ok';
});

test('an unreachable project is explained, not dumped as a stack trace', async () => {
  const offline = createSupabaseAdapter({ url: 'http://127.0.0.1:1', serviceRoleKey: SERVICE_KEY });
  await assert.rejects(() => offline.readAll(), /Could not reach Supabase\. The project may be paused/);
});

test('the adapter reports itself as writable, so the site enables editing', () => {
  assert.equal(adapter.mode, 'supabase');
  assert.equal(adapter.capabilities.writeBack, true);
  assert.equal(adapter.capabilities.createPerson, true);
});

test('a half-configured Supabase refuses to start, and says which variable is missing', () => {
  const base = {
    sheets: { mode: 'supabase' },
    supabase: { url: '', serviceRoleKey: '' },
    auth: { adminPassword: 'a-long-enough-password' },
  };

  const missing = validateConfig({ ...base, sheets: { mode: 'supabase' }, supabase: { url: '', serviceRoleKey: '' } });
  assert.ok(missing.some((problem) => /SUPABASE_URL/.test(problem)));
  assert.ok(missing.some((problem) => /SUPABASE_SERVICE_ROLE_KEY/.test(problem)));

  const configured = validateConfig({
    ...base,
    supabase: { url: 'https://example.supabase.co', serviceRoleKey: 'key' },
  });
  assert.deepEqual(configured.filter((problem) => /SUPABASE/.test(problem)), []);

  const insecure = validateConfig({ ...base, supabase: { url: 'example.supabase.co', serviceRoleKey: 'key' } });
  assert.ok(insecure.some((problem) => /must start with https:\/\//.test(problem)));
});
