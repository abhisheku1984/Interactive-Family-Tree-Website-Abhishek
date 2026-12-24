/**
 * Importing an archive over HTTP — the route that lets a host without a shell
 * (Render, Fly, a fresh container) be filled with the family's records.
 *
 * The rules under test are the ones that protect the archive: only an
 * administrator, only a real archive, never an empty one, and whatever was
 * there is kept as a file beside the new one.
 */
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'family-tree-import-'));
const dataFile = path.join(tmpDir, 'archive.json');

const HEADERS = ['Full Name', "Father's Person ID", "Mother's Person ID", 'Person ID', 'Status', 'Privacy Setting', 'Consent to Publish', 'Date of Birth'];

function person(values) {
  return { rowNumber: 0, cells: HEADERS.map((header) => values[header] ?? '') };
}

const SEED = {
  people: {
    headers: HEADERS,
    rows: [
      { rowNumber: 2, cells: HEADERS.map((header) => ({ 'Full Name': 'Ravi Kumar', 'Person ID': 'FAM-000001', Status: 'Verified', 'Privacy Setting': 'public', 'Consent to Publish': 'Yes', 'Date of Birth': '1950' })[header] ?? '') },
      { rowNumber: 3, cells: HEADERS.map((header) => ({ 'Full Name': 'Suresh Kumar', "Father's Person ID": 'FAM-000001', 'Person ID': 'FAM-000002', Status: 'Verified', 'Privacy Setting': 'public', 'Consent to Publish': 'Yes', 'Date of Birth': '1980' })[header] ?? '') },
    ],
  },
  relationships: { headers: ['Type', 'From Person ID', 'To Person ID'], rows: [] },
};

// What a backup from another server looks like: its own IDs, three generations.
const INCOMING = {
  people: {
    headers: HEADERS,
    rows: [
      { rowNumber: 2, cells: HEADERS.map((header) => ({ 'Full Name': 'Moti Upadhyay', 'Person ID': 'FAM-MOTI01', Status: 'Verified', 'Privacy Setting': 'public', 'Consent to Publish': 'Yes', 'Date of Birth': '1880' })[header] ?? '') },
      { rowNumber: 3, cells: HEADERS.map((header) => ({ 'Full Name': 'Ramyad Upadhyay', "Father's Person ID": 'FAM-MOTI01', 'Person ID': 'FAM-RAMY01', Status: 'Verified', 'Privacy Setting': 'public', 'Consent to Publish': 'Yes', 'Date of Birth': '1910' })[header] ?? '') },
      { rowNumber: 4, cells: HEADERS.map((header) => ({ 'Full Name': 'Nand Jee Upadhyay', "Father's Person ID": 'FAM-RAMY01', 'Person ID': 'FAM-NAND01', Status: 'Verified', 'Privacy Setting': 'public', 'Consent to Publish': 'Yes', 'Date of Birth': '1940' })[header] ?? '') },
    ],
  },
  relationships: { headers: ['Type', 'From Person ID', 'To Person ID'], rows: [] },
};

process.env.NODE_ENV = 'test';
process.env.SHEETS_MODE = 'emulator';
process.env.EMULATOR_DATA_FILE = dataFile;
process.env.ADMIN_PASSWORD = 'test-admin-password-123';
process.env.FAMILY_ACCESS_CODE = 'test-family-code';
process.env.SESSION_SECRET = 'test-session-secret-that-is-long-enough';
process.env.SECURE_COOKIES = 'false';
process.env.SHEETS_CACHE_TTL_SECONDS = '0';

let server;
let base;
let cookie = '';
let csrf = '';

const { createApp } = await import('../src/server/app.js');
const { createRepository } = await import('../src/server/data/repository.js');
const { config } = await import('../src/server/config.js');

async function call(pathname, { method = 'GET', body, headers = {}, useCookie = true } = {}) {
  const init = { method, headers: { accept: 'application/json', ...headers } };
  if (body !== undefined) {
    init.headers['content-type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  if (useCookie && cookie) init.headers.cookie = cookie;
  const response = await fetch(`${base}${pathname}`, init);
  const setCookie = response.headers.get('set-cookie');
  if (setCookie) cookie = setCookie.split(';')[0];
  const text = await response.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  return { status: response.status, json, text, headers: response.headers };
}

const readArchive = () => JSON.parse(fs.readFileSync(dataFile, 'utf8'));
const namesIn = (store) => store.people.rows.map((row) => row.cells[store.people.headers.indexOf('Full Name')]);
const backups = () => fs.readdirSync(tmpDir).filter((name) => name.includes('.before-import-'));

async function loginAdmin() {
  const signedIn = await call('/api/auth/admin', {
    method: 'POST',
    body: { password: 'test-admin-password-123' },
    useCookie: false,
  });
  assert.equal(signedIn.status, 200);
  cookie = signedIn.headers.get('set-cookie').split(';')[0];
  csrf = signedIn.json.csrfToken;
}

before(async () => {
  fs.writeFileSync(dataFile, JSON.stringify(SEED, null, 2));
  const repo = createRepository({ cfg: config });
  const app = createApp({ repo });
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', resolve);
  });
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('importing needs an administrator', async () => {
  const anonymous = await call('/api/admin/import', { method: 'POST', body: { archive: INCOMING }, useCookie: false });
  assert.equal(anonymous.status, 401);
  assert.deepEqual(namesIn(readArchive()), ['Ravi Kumar', 'Suresh Kumar'], 'nothing was written');

  await loginAdmin();
});

test('importing needs the CSRF token that comes with the admin session', async () => {
  const noToken = await call('/api/admin/import', { method: 'POST', body: { archive: INCOMING } });
  assert.equal(noToken.status, 403);
  assert.deepEqual(namesIn(readArchive()), ['Ravi Kumar', 'Suresh Kumar']);
});

test('a file that is not an archive is refused with a reason', async () => {
  const response = await call('/api/admin/import', {
    method: 'POST',
    body: { archive: { sheet: 'People', values: [] } },
    headers: { 'x-csrf-token': csrf },
  });
  assert.equal(response.status, 400);
  assert.equal(response.json.error.code, 'invalid_archive');
  assert.match(response.json.error.message, /no "people" table/i);
  assert.deepEqual(namesIn(readArchive()), ['Ravi Kumar', 'Suresh Kumar']);
});

test('an archive with nobody in it is refused, so an import cannot empty the site', async () => {
  const empty = { people: { headers: HEADERS, rows: [] }, relationships: { headers: [], rows: [] } };
  const response = await call('/api/admin/import', {
    method: 'POST',
    body: { archive: empty },
    headers: { 'x-csrf-token': csrf },
  });
  assert.equal(response.status, 400);
  assert.equal(response.json.error.code, 'empty_archive');
  assert.deepEqual(namesIn(readArchive()), ['Ravi Kumar', 'Suresh Kumar']);
});

test('an administrator can load an archive, and the tree reads from it afterwards', async () => {
  assert.deepEqual(backups(), [], 'no backup before the first import');

  const response = await call('/api/admin/import', {
    method: 'POST',
    body: { archive: INCOMING },
    headers: { 'x-csrf-token': csrf },
  });

  assert.equal(response.status, 200);
  assert.equal(response.json.ok, true);
  assert.equal(response.json.people, 3);

  // The file on disk is the imported one, not a merge with what was there.
  assert.deepEqual(namesIn(readArchive()), ['Moti Upadhyay', 'Ramyad Upadhyay', 'Nand Jee Upadhyay']);

  // Marked Pending so the imported people are visible to the administrator
  // straight away, the API serves what was imported.
  const tree = await call('/api/tree');
  assert.equal(tree.status, 200);
  const treeNames = tree.json.nodes.map((node) => node.fullName);
  assert.ok(treeNames.includes('Moti Upadhyay'), 'the imported founder is in the tree');
  assert.ok(!treeNames.includes('Ravi Kumar'), 'the previous archive is gone');

  // The file that was there is kept beside the new one.
  const saved = backups();
  assert.equal(saved.length, 1, 'exactly one copy of the replaced file');
  const previous = JSON.parse(fs.readFileSync(path.join(tmpDir, saved[0]), 'utf8'));
  assert.deepEqual(namesIn(previous), ['Ravi Kumar', 'Suresh Kumar']);
  assert.equal(response.json.backupFile, path.join(tmpDir, saved[0]));
});

test('a second import keeps the file it replaced as well', async () => {
  const response = await call('/api/admin/import', {
    method: 'POST',
    body: { archive: SEED },
    headers: { 'x-csrf-token': csrf },
  });
  assert.equal(response.status, 200);
  assert.deepEqual(namesIn(readArchive()), ['Ravi Kumar', 'Suresh Kumar']);
});

test('the exported archive can be imported back unchanged', async () => {
  const exported = JSON.parse((await call('/api/admin/export')).text);
  const response = await call('/api/admin/import', {
    method: 'POST',
    body: { archive: exported },
    headers: { 'x-csrf-token': csrf },
  });
  assert.equal(response.status, 200);
  assert.equal(response.json.people, 2);
  assert.deepEqual(namesIn(readArchive()), ['Ravi Kumar', 'Suresh Kumar']);
});
