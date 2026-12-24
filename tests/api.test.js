/**
 * End-to-end HTTP tests against the real Express app, using a temporary
 * emulator store so the developer's sample data is never modified.
 */
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'family-tree-test-'));
const dataFile = path.join(tmpDir, 'emulator.json');

const HEADERS = [
  'Timestamp',
  'Full Name',
  "Father's Person ID",
  "Spouse's Person ID",
  'Person ID',
  'Status',
  'Privacy Setting',
  'Consent to Publish',
  'Date of Birth',
  'Profession',
];

function row(values) {
  return HEADERS.map((header) => values[header] ?? '');
}

const SEED = {
  people: {
    headers: HEADERS,
    rows: [
      // FAM-1 and FAM-9 are the same man: FAM-9 is the duplicate that will be merged.
      { rowNumber: 2, cells: row({ 'Full Name': 'Ravi Kumar', 'Person ID': 'FAM-000001', Status: 'Verified', 'Privacy Setting': 'public', 'Consent to Publish': 'Yes', 'Date of Birth': '1950', Profession: 'Carpenter' }) },
      { rowNumber: 3, cells: row({ 'Full Name': 'Asha Devi', "Spouse's Person ID": 'FAM-000001', 'Person ID': 'FAM-000002', Status: 'Verified', 'Privacy Setting': 'public', 'Consent to Publish': 'Yes', 'Date of Birth': '1952' }) },
      { rowNumber: 4, cells: row({ 'Full Name': 'Suresh Kumar', "Father's Person ID": 'FAM-000009', 'Person ID': 'FAM-000003', Status: 'Verified', 'Privacy Setting': 'public', 'Consent to Publish': 'Yes', 'Date of Birth': '1980' }) },
      { rowNumber: 5, cells: row({ 'Full Name': 'Ravi Kumar', 'Person ID': 'FAM-000009', Status: 'Pending', 'Privacy Setting': 'family', 'Consent to Publish': 'Yes', 'Date of Birth': '1950', Profession: 'Carpenter (duplicate submission)' }) },
      // A private record and a consent-withheld living record.
      { rowNumber: 6, cells: row({ 'Full Name': 'Private Person', "Father's Person ID": 'FAM-000001', 'Person ID': 'FAM-000004', Status: 'Verified', 'Privacy Setting': 'private', 'Consent to Publish': 'Yes', 'Date of Birth': '1985' }) },
      { rowNumber: 7, cells: row({ 'Full Name': 'No Consent', "Father's Person ID": 'FAM-000001', 'Person ID': 'FAM-000005', Status: 'Verified', 'Privacy Setting': 'public', 'Consent to Publish': 'No', 'Date of Birth': '1987' }) },
    ],
  },
  relationships: { headers: ['Type', 'From Person ID', 'To Person ID', 'Status'], rows: [] },
};

process.env.NODE_ENV = 'test';
process.env.SHEETS_MODE = 'emulator';
process.env.EMULATOR_DATA_FILE = dataFile;
process.env.ADMIN_PASSWORD = 'test-admin-password-123';
process.env.FAMILY_ACCESS_CODE = 'test-family-code';
process.env.SESSION_SECRET = 'test-session-secret-that-is-long-enough';
process.env.SECURE_COOKIES = 'false';
process.env.SHEETS_CACHE_TTL_SECONDS = '0';
process.env.GOOGLE_FORM_URL = 'https://forms.example.com/family';

let server;
let base;
let cookie = '';

const { createApp } = await import('../src/server/app.js');
const { createRepository } = await import('../src/server/data/repository.js');
const { config } = await import('../src/server/config.js');

function readStore() {
  return JSON.parse(fs.readFileSync(dataFile, 'utf8'));
}

function cellOf(store, rowNumber, header) {
  const index = store.people.headers.indexOf(header);
  const rowData = store.people.rows.find((entry) => entry.rowNumber === rowNumber);
  return rowData ? rowData.cells[index] : undefined;
}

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

let csrf = '';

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

test('health check responds', async () => {
  const response = await call('/healthz', { useCookie: false });
  assert.equal(response.status, 200);
  assert.equal(response.json.ok, true);
});

test('unknown API routes return JSON 404s', async () => {
  const response = await call('/api/does-not-exist', { useCookie: false });
  assert.equal(response.status, 404);
  assert.equal(response.json.error.code, 'not_found');
});

test('the public tree hides private, unverified and consent-withheld people', async () => {
  const saved = cookie;
  cookie = '';
  const response = await call('/api/tree', { useCookie: false });
  cookie = saved;

  assert.equal(response.status, 200);
  const ids = response.json.nodes.map((node) => node.personId);
  assert.ok(ids.includes('FAM-000001'));
  assert.ok(!ids.includes('FAM-000004'), 'private record must not appear');
  assert.ok(!ids.includes('FAM-000005'), 'living person without consent must not appear');
  assert.ok(!ids.includes('FAM-000009'), 'unverified submissions are never published publicly');
});

test('public records never leak contact details', async () => {
  const response = await call('/api/person/FAM-000001');
  assert.equal(response.status, 200);
  assert.equal(response.json.person.email, undefined);
  assert.equal(response.json.person.phone, undefined);
});

test('a private record is refused with 403, not 404', async () => {
  const response = await call('/api/person/FAM-000004');
  assert.equal(response.status, 403);
  assert.equal(response.json.error.code, 'hidden_person');
});

test('the family access code unlocks family-only records', async () => {
  const wrong = await call('/api/auth/family', { method: 'POST', body: { code: 'nope' }, useCookie: false });
  assert.equal(wrong.status, 401);

  const right = await call('/api/auth/family', { method: 'POST', body: { code: 'test-family-code' }, useCookie: false });
  assert.equal(right.status, 200);
  assert.equal(right.json.tier, 'family');

  const person = await call('/api/person/FAM-000009');
  assert.equal(person.status, 200);

  const stillPrivate = await call('/api/person/FAM-000004');
  assert.equal(stillPrivate.status, 403, 'family tier must not see private records');
});

test('admin endpoints refuse anonymous callers', async () => {
  const saved = cookie;
  cookie = '';
  const response = await call('/api/admin/overview', { useCookie: false });
  assert.equal(response.status, 401);
  assert.equal(response.json.error.code, 'auth_required');
  cookie = saved;
});

test('admin sign-in works and issues a CSRF token', async () => {
  const bad = await call('/api/auth/admin', { method: 'POST', body: { password: 'wrong-password' }, useCookie: false });
  assert.equal(bad.status, 401);

  const good = await call('/api/auth/admin', { method: 'POST', body: { password: 'test-admin-password-123' }, useCookie: false });
  assert.equal(good.status, 200);
  assert.equal(good.json.tier, 'admin');
  assert.ok(good.json.csrfToken);
  csrf = good.json.csrfToken;
});

test('admin reads the full record set including hidden people', async () => {
  const response = await call('/api/admin/overview');
  assert.equal(response.status, 200);
  assert.equal(response.json.records.length, 6);
  assert.equal(response.json.capabilities.writeBack, true);
});

test('the issue summary counts every issue the dashboard lists', async () => {
  const response = await call('/api/admin/overview');
  assert.equal(response.status, 200);
  const body = response.json;
  assert.equal(
    body.issueSummary.total,
    body.issues.length,
    'the header count must match the issue list, which merges eight sources',
  );
  for (const level of ['error', 'warning', 'info']) {
    assert.equal(
      body.issueSummary[level],
      body.issues.filter((issue) => issue.level === level).length,
      `${level} count should match the listed issues`,
    );
  }
});

test('mutations without a CSRF token are rejected', async () => {
  const response = await call('/api/admin/sync', { method: 'POST' });
  assert.equal(response.status, 403);
  assert.equal(response.json.error.code, 'csrf_failed');
});

test('verifying a person writes to that person\'s row and no other', async () => {
  const response = await call('/api/admin/person/FAM-000003/verify', {
    method: 'POST',
    body: { status: 'verified' },
    headers: { 'x-csrf-token': csrf },
  });
  assert.equal(response.status, 200);

  const store = readStore();
  // FAM-000003 is sheet row 4.
  assert.equal(cellOf(store, 4, 'Status'), 'Verified');
  // Regression: the neighbouring rows must be untouched by the write.
  assert.equal(cellOf(store, 3, 'Full Name'), 'Asha Devi');
  assert.equal(cellOf(store, 5, 'Status'), 'Pending');
});

test('editing a field is persisted and reported', async () => {
  const response = await call('/api/admin/person/FAM-000001', {
    method: 'PATCH',
    body: { patch: { profession: 'Master carpenter' } },
    headers: { 'x-csrf-token': csrf },
  });
  assert.equal(response.status, 200);
  assert.deepEqual(response.json.updated, ['profession']);
  assert.equal(cellOf(readStore(), 2, 'Profession'), 'Master carpenter');
});

test('merging a duplicate rewrites references and retires the duplicate row', async () => {
  const response = await call('/api/admin/merge', {
    method: 'POST',
    body: { primaryId: 'FAM-000001', duplicateId: 'FAM-000009' },
    headers: { 'x-csrf-token': csrf },
  });
  assert.equal(response.status, 200);

  const store = readStore();
  // The child pointed at the duplicate (row 4, father column); it must now point at the survivor.
  assert.equal(cellOf(store, 4, "Father's Person ID"), 'FAM-000001');
  assert.match(cellOf(store, 5, 'Status'), /Rejected \(merged into FAM-000001\)/);
  assert.equal(cellOf(store, 5, 'Privacy Setting'), 'Private');
});

test('the tree reflects the merge immediately after a sync', async () => {
  const saved = cookie;
  cookie = '';
  const response = await call('/api/tree', { useCookie: false });
  cookie = saved;

  assert.equal(response.status, 200);
  const ids = response.json.nodes.map((node) => node.personId);
  assert.ok(!ids.includes('FAM-000009'), 'merged duplicate should no longer be published');
  const child = response.json.nodes.find((node) => node.personId === 'FAM-000003');
  assert.equal(child.generation, 1, 'the child keeps its generation after the parent was merged');
});

test('search filters the member directory', async () => {
  const saved = cookie;
  cookie = '';
  const response = await call('/api/members?q=carpenter', { useCookie: false });
  cookie = saved;

  assert.equal(response.status, 200);
  const names = response.json.people.map((person) => person.fullName);
  assert.deepEqual(names, ['Ravi Kumar'], 'the retired duplicate must not be listed publicly');
});

test('a malformed person id is rejected before hitting the data layer', async () => {
  const response = await call('/api/person/%20%20');
  assert.equal(response.status, 400);
  assert.equal(response.json.error.code, 'bad_request');
});
