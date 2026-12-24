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
  'Tree Order',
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
// These suites cover the publish-immediately path; approval has its own file.
process.env.CONTRIBUTIONS_AUTO_VERIFY = 'true';
process.env.EMULATOR_DATA_FILE = dataFile;
process.env.ADMIN_PASSWORD = 'test-admin-password-123';
process.env.FAMILY_ACCESS_CODE = 'test-family-code';
process.env.SITE_NAME = 'The Rampur Family';
process.env.SESSION_SECRET = 'test-session-secret-that-is-long-enough';
process.env.SECURE_COOKIES = 'false';
process.env.SHEETS_CACHE_TTL_SECONDS = '0';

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

// ---- contributions (the website's own update page) ------------------------

async function loginFamily() {
  const response = await call('/api/auth/family', { method: 'POST', body: { code: 'test-family-code' }, useCookie: false });
  assert.equal(response.status, 200);
  cookie = response.headers.get('set-cookie').split(';')[0];
  csrf = response.json.csrfToken;
}

test('a visitor cannot contribute without the family code', async () => {
  const saved = cookie;
  cookie = '';
  const response = await call('/api/contribute', {
    method: 'POST',
    body: { kind: 'update', personId: 'FAM-000001', fields: { profession: 'Hacker' } },
    useCookie: false,
    headers: { 'x-csrf-token': 'irrelevant' },
  });
  cookie = saved;

  assert.equal(response.status, 401);
  assert.equal(response.json.error.code, 'auth_required');
});

test('contribute capabilities tell the page whether editing is possible', async () => {
  const anonymous = await call('/api/contribute/capabilities', { useCookie: false });
  assert.equal(anonymous.status, 200);
  assert.equal(anonymous.json.canEdit, false);

  await loginFamily();
  const family = await call('/api/contribute/capabilities');
  assert.equal(family.json.canEdit, true);
  assert.equal(family.json.requiresFamilyCode, true);
});

test('a family member can correct a record and it is visible immediately', async () => {
  const response = await call('/api/contribute', {
    method: 'POST',
    headers: { 'x-csrf-token': csrf },
    body: { kind: 'update', personId: 'FAM-000001', fields: { profession: 'Carpenter of Rampur', birthplace: 'Rampur' } },
  });

  assert.equal(response.status, 200);
  assert.equal(response.json.kind, 'update');
  assert.deepEqual(response.json.fields, ['profession']);
  // This test sheet has no Birthplace column: that must be reported, not dropped.
  assert.deepEqual(response.json.skipped, ['birthplace']);

  // No sync step: the very next read reflects the change.
  const after = await call('/api/person/FAM-000001');
  assert.equal(after.json.person.profession, 'Carpenter of Rampur');

  // And it really is on the sheet row, not just in the cache.
  const store = readStore();
  const row = store.people.rows.find((entry) => entry.cells[4] === 'FAM-000001');
  assert.equal(row.cells[store.people.headers.indexOf('Profession')], 'Carpenter of Rampur');
});

test('the write lands on the contributor\'s row and leaves other rows alone', async () => {
  const store = readStore();
  const rowOf = (id) => store.people.rows.find((row) => row.cells[4] === id).rowNumber;
  const before = cellOf(store, rowOf('FAM-000002'), 'Profession');

  await call('/api/contribute', {
    method: 'POST',
    headers: { 'x-csrf-token': csrf },
    body: { kind: 'update', personId: 'FAM-000001', fields: { profession: 'Carpenter' } },
  });

  const after = readStore();
  assert.equal(cellOf(after, rowOf('FAM-000001'), 'Profession'), 'Carpenter');
  assert.equal(cellOf(after, rowOf('FAM-000002'), 'Profession'), before, 'an unrelated row must not change');
});

test('attempting to change who someone is gets a clear refusal', async () => {
  const response = await call('/api/contribute', {
    method: 'POST',
    headers: { 'x-csrf-token': csrf },
    body: { kind: 'update', personId: 'FAM-000001', fields: { personId: 'FAM-999999', status: 'Rejected' } },
  });

  assert.equal(response.status, 400);
  assert.equal(response.json.error.code, 'invalid_contribution');
  assert.match(response.json.error.message, /cannot be edited from the website/);

  const stillThere = await call('/api/person/FAM-000001');
  assert.equal(stillThere.status, 200);
});

test('bad values are refused with the field named', async () => {
  const cases = [
    [{ dateOfBirth: 'not a date' }, 'dateOfBirth'],
    [{ email: 'not-an-email' }, 'email'],
    [{ photoUrl: 'http://insecure.example/photo.jpg' }, 'photoUrl'],
    [{ fatherId: 'FAM-DOES-NOT-EXIST' }, 'fatherId'],
    [{ visibility: 'sekrit' }, 'visibility'],
  ];

  for (const [fields, field] of cases) {
    const response = await call('/api/contribute', {
      method: 'POST',
      headers: { 'x-csrf-token': csrf },
      body: { kind: 'update', personId: 'FAM-000002', fields },
    });
    assert.equal(response.status, 400, `${field} should be rejected`);
    assert.equal(response.json.error.code, 'invalid_contribution');
    assert.equal(response.json.error.details?.field, field);
  }
});

test('a family member can add a person, who appears for family but not for visitors', async () => {
  const response = await call('/api/contribute', {
    method: 'POST',
    headers: { 'x-csrf-token': csrf },
    body: {
      kind: 'create',
      fields: {
        fullName: 'Meera Rao',
        gender: 'female',
        dateOfBirth: '1994',
        profession: 'Architect',
        fatherId: 'FAM-000001',
        privacyNote: undefined,
        visibility: 'family',
        consentGiven: 'No',
      },
    },
  });

  assert.equal(response.status, 201);
  assert.equal(response.json.kind, 'create');
  assert.match(response.json.personId, /^FAM-/);

  const id = response.json.personId;
  const asFamily = await call(`/api/person/${id}`);
  assert.equal(asFamily.status, 200);
  assert.equal(asFamily.json.person.fullName, 'Meera Rao');
  assert.equal(asFamily.json.family.father?.personId, 'FAM-000001', 'the parent link is recorded');

  const saved = cookie;
  cookie = '';
  const asVisitor = await call(`/api/person/${id}`, { useCookie: false });
  const visitorTree = await call('/api/tree', { useCookie: false });
  cookie = saved;

  assert.equal(asVisitor.status, 403, 'a family-only record stays hidden from visitors');
  assert.ok(!visitorTree.json.nodes.some((node) => node.personId === id));
});

test('editing a field with no column fails instead of pretending to save', async () => {
  const response = await call('/api/contribute', {
    method: 'POST',
    headers: { 'x-csrf-token': csrf },
    body: { kind: 'update', personId: 'FAM-000002', fields: { birthplace: 'Rampur' } },
  });

  assert.equal(response.status, 400);
  assert.equal(response.json.error.code, 'no_matching_columns');
  assert.match(response.json.error.message, /no column for birthplace/i);
});

test('creating without a name is refused', async () => {
  const response = await call('/api/contribute', {
    method: 'POST',
    headers: { 'x-csrf-token': csrf },
    body: { kind: 'create', fields: { profession: 'Nobody' } },
  });

  assert.equal(response.status, 400);
  assert.match(response.json.error.message, /name is required/i);
});

test('a contribution without a CSRF token is refused', async () => {
  const response = await call('/api/contribute', {
    method: 'POST',
    body: { kind: 'update', personId: 'FAM-000001', fields: { profession: 'Nope' } },
  });
  assert.equal(response.status, 403);
  assert.equal(response.json.error.code, 'csrf_failed');
});

test('the merged duplicate stays retired even after a contribution', async () => {
  const tree = await call('/api/tree');
  const duplicates = tree.json.nodes.filter((node) => node.personId === 'FAM-000009');
  assert.equal(duplicates.length, 0);
});

test('a session works without cookies when the token is sent as a header', async () => {
  // Some embedded contexts block cookies entirely. The SPA then keeps the
  // token in memory and sends it explicitly.
  const login = await fetch(`${base}/api/auth/family`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code: 'test-family-code' }),
  });
  const payload = await login.json();
  assert.ok(payload.sessionToken, 'the sign-in response carries the token');
  assert.equal(payload.tier, 'family');

  const capabilities = await fetch(`${base}/api/contribute/capabilities`, {
    headers: { 'x-session-token': payload.sessionToken },
  });
  assert.equal((await capabilities.json()).canEdit, true);

  const write = await fetch(`${base}/api/contribute`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-session-token': payload.sessionToken,
      'x-csrf-token': payload.csrfToken,
    },
    body: JSON.stringify({ kind: 'update', personId: 'FAM-000002', fields: { profession: 'Teacher' } }),
  });
  assert.equal(write.status, 200);

  const after = await fetch(`${base}/api/person/FAM-000002`, {
    headers: { 'x-session-token': payload.sessionToken },
  });
  assert.equal((await after.json()).person.profession, 'Teacher');

  // A forged token is simply ignored: the request falls back to visitor.
  const forged = await fetch(`${base}/api/contribute/capabilities`, {
    headers: { 'x-session-token': 'not.a.real.token' },
  });
  assert.equal((await forged.json()).canEdit, false);
});

test('a header session still needs the CSRF token to write', async () => {
  const login = await fetch(`${base}/api/auth/family`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code: 'test-family-code' }),
  });
  const payload = await login.json();

  const write = await fetch(`${base}/api/contribute`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-session-token': payload.sessionToken },
    body: JSON.stringify({ kind: 'update', personId: 'FAM-000002', fields: { profession: 'Nope' } }),
  });
  assert.equal(write.status, 403);
  assert.equal((await write.json()).error.code, 'csrf_failed');
});

test('the served HTML already carries the configured site name', async () => {
  const response = await fetch(`${base}/`);
  const html = await response.text();
  assert.match(html, /<title>The Rampur Family<\/title>/);
  assert.match(html, /id="main"/, 'the SPA shell is still served');
});

test('a missing asset is a real 404, not the SPA shell', async () => {
  // Returning HTML for a missing module makes the browser fail confusingly.
  for (const path of ['/js/pages/does-not-exist.js', '/css/nope.css', '/favicon.ico']) {
    const response = await fetch(`${base}${path}`);
    assert.equal(response.status, 404, `${path} should 404`);
    const type = response.headers.get('content-type') || '';
    assert.ok(!type.includes('html'), `${path} must not answer with HTML`);
  }
});

test('the shell carries the build id and a versioned entry script', async () => {
  const response = await fetch(`${base}/`);
  const html = await response.text();
  assert.match(html, /<meta name="app-build" content="[^"]+" \/>/);
  assert.match(html, /src="\/jsb\/[^"/]+\/app\.js"/, 'the entry module is versioned by path');

  const health = await (await fetch(`${base}/healthz`)).json();
  assert.equal(typeof health.build, 'string');
  const revision = await (await fetch(`${base}/api/revision`)).json();
  assert.equal(revision.build, health.build);
});

// ---- backups --------------------------------------------------------------

test('the archive can be downloaded as JSON by an administrator only', async () => {
  const asFamily = await call('/api/admin/export');
  assert.equal(asFamily.status, 401);

  await loginFamily();
  const asStillFamily = await call('/api/admin/export');
  assert.equal(asStillFamily.status, 401);

  const admin = await call('/api/auth/admin', {
    method: 'POST',
    body: { password: 'test-admin-password-123' },
    useCookie: false,
  });
  cookie = admin.headers.get('set-cookie').split(';')[0];
  csrf = admin.json.csrfToken;

  const response = await call('/api/admin/export');
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-disposition') || '', /attachment; filename="family-archive-/);
  const exported = JSON.parse(response.text);
  assert.ok(Array.isArray(exported.people.rows));
  assert.ok(exported.people.rows.length > 0, 'the backup contains the records');
  assert.equal(typeof exported.exportedAt, 'string');
});

test('GitHub backup reports that it is not configured instead of failing obscurely', async () => {
  const status = await call('/api/admin/backup/status');
  assert.equal(status.status, 200);
  assert.equal(status.json.configured, false);

  const response = await call('/api/admin/backup/github', {
    method: 'POST',
    headers: { 'x-csrf-token': csrf },
  });
  assert.equal(response.status, 501);
  assert.equal(response.json.error.code, 'backup_not_configured');
  assert.match(response.json.error.message, /GITHUB_BACKUP_REPO/);
});

test('the status page is server-rendered and needs no JavaScript', async () => {
  const response = await fetch(`${base}/status`);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type') || '', /text\/html/);
  assert.equal(response.headers.get('cache-control'), 'no-store');

  const html = await response.text();
  assert.match(html, /<meta name="app-build" content="[^"]+" \/>/);
  assert.match(html, /Server check/);
  assert.match(html, /href="\/update"/);
  assert.ok(!html.includes('data:'), 'no inline script or data URI tricks');
  assert.ok(!/<script/i.test(html), 'it must work with scripting disabled');
});

test('the shell loads a classic watchdog before the module script', async () => {
  const html = await (await fetch(`${base}/`)).text();
  const watchdog = html.indexOf('/js/alive.js');
  const module = html.indexOf('/jsb/');
  assert.ok(watchdog > -1, 'the watchdog is part of the shell');
  assert.ok(module > -1, 'the app module is still requested');
  assert.ok(watchdog < module, 'the watchdog must load first, or a broken module leaves a blank page');
  assert.ok(!/type="module"[^>]*alive/.test(html), 'the watchdog must not be a module');
});

test('client failures can be reported without a session', async () => {
  const response = await fetch(`${base}/api/client-log`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ kind: 'boot', build: 'test', page: '/' }),
  });
  assert.equal(response.status, 204);
  assert.equal(response.headers.get('content-type') === null || !/json/.test(response.headers.get('content-type')), true);
});

test('the load pixel is served uncached so every visit is recorded', async () => {
  const response = await fetch(`${base}/api/client-log/load?path=%2F&build=test`);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type') || '', /image\/gif/);
  assert.match(response.headers.get('cache-control') || '', /no-store/);
  const bytes = Buffer.from(await response.arrayBuffer());
  assert.equal(bytes.subarray(0, 6).toString('latin1'), 'GIF89a', 'a real 1x1 GIF, not an empty body');
});

test('a report by image beacon is accepted and also answers with the pixel', async () => {
  const response = await fetch(`${base}/api/client-log/report?kind=boot&build=test&page=%2Ftree&message=hello`);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type') || '', /image\/gif/);
});

// ---- arranging the tree ----------------------------------------------------

test('an administrator can arrange the tree, and visitors see the result', async () => {
  // The public tree is the contract: the order the administrator picks must come
  // back on the same endpoints every visitor reads.
  const before = await call('/api/tree');
  assert.equal(before.status, 200);
  const ids = before.json.nodes.map((node) => node.personId);
  assert.ok(ids.length >= 3, 'the seed has people to arrange');

  const signedIn = await call('/api/auth/admin', {
    method: 'POST',
    body: { password: 'test-admin-password-123' },
    useCookie: false,
  });
  assert.equal(signedIn.status, 200);
  cookie = signedIn.headers.get('set-cookie').split(';')[0];
  csrf = signedIn.json.csrfToken;

  // Reverse the order, deliberately.
  const reversed = [...ids].reverse().map((personId, index) => ({ personId, order: index * 10 }));
  const saved = await call('/api/admin/tree/order', {
    method: 'POST',
    body: { entries: reversed },
    headers: { 'x-csrf-token': csrf },
  });
  assert.equal(saved.status, 200, JSON.stringify(saved.json));
  assert.equal(saved.json.updated, ids.length);

  const after = await call('/api/tree');
  for (const entry of reversed) {
    const node = after.json.nodes.find((candidate) => candidate.personId === entry.personId);
    assert.equal(node.treeOrder, entry.order, `${entry.personId} remembers its place`);
  }
  assert.deepEqual(
    after.json.nodes.map((node) => node.personId).sort(),
    [...ids].sort(),
    'arranging changes order, never membership',
  );

  // Clearing it hands the layout back to the automatic rules.
  const cleared = await call('/api/admin/tree/order', {
    method: 'POST',
    body: { entries: ids.map((personId) => ({ personId, order: '' })) },
    headers: { 'x-csrf-token': csrf },
  });
  assert.equal(cleared.status, 200);
  const reset = await call('/api/tree');
  for (const node of reset.json.nodes) assert.equal(node.treeOrder, null);
});

test('arranging needs an administrator and a known person', async () => {
  const anonymous = await call('/api/admin/tree/order', {
    method: 'POST',
    body: { entries: [{ personId: 'FAM-000001', order: 10 }] },
    useCookie: false,
  });
  assert.equal(anonymous.status, 401);

  await loginFamily();
  const family = await call('/api/admin/tree/order', {
    method: 'POST',
    body: { entries: [{ personId: 'FAM-000001', order: 10 }] },
    headers: { 'x-csrf-token': csrf },
  });
  // The admin router treats "signed in, but not an administrator" as unauthorised.
  assert.equal(family.status, 401, 'family members cannot rearrange what everyone sees');

  const admin = await call('/api/auth/admin', {
    method: 'POST',
    body: { password: 'test-admin-password-123' },
    useCookie: false,
  });
  cookie = admin.headers.get('set-cookie').split(';')[0];
  csrf = admin.json.csrfToken;

  const unknown = await call('/api/admin/tree/order', {
    method: 'POST',
    body: { entries: [{ personId: 'FAM-NOSUCH', order: 10 }] },
    headers: { 'x-csrf-token': csrf },
  });
  assert.equal(unknown.status, 404);

  const rubbish = await call('/api/admin/tree/order', {
    method: 'POST',
    body: { entries: [{ personId: 'FAM-000001', order: 'left' }] },
    headers: { 'x-csrf-token': csrf },
  });
  assert.equal(rubbish.status, 400);
});
