/**
 * Approval before publishing — the default.
 *
 * A relative's edit must not touch the archive and must not take the record off
 * the site while it waits; the administrator sees the before → after and either
 * applies it or throws it away. This file covers that whole path over HTTP.
 */
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'family-tree-review-'));
const dataFile = path.join(tmpDir, 'emulator.json');
const reviewFile = path.join(tmpDir, 'pending.json');

process.env.NODE_ENV = 'test';
process.env.SHEETS_MODE = 'emulator';
process.env.EMULATOR_DATA_FILE = dataFile;
process.env.ADMIN_PASSWORD = 'test-admin-password-123';
process.env.FAMILY_ACCESS_CODE = 'test-family-code';
process.env.SESSION_SECRET = 'test-session-secret-that-is-long-enough';
process.env.SECURE_COOKIES = 'false';
process.env.SHEETS_CACHE_TTL_SECONDS = '0';
process.env.REVIEW_FILE = reviewFile;
// Deliberately not set: approval before publishing is the default.

const HEADERS = ['Full Name', "Father's Person ID", 'Person ID', 'Status', 'Privacy Setting', 'Consent to Publish', 'Date of Birth', 'Profession'];

const SEED = {
  people: {
    headers: HEADERS,
    rows: [
      { rowNumber: 2, cells: ['Moti Upadhyay', '', 'FAM-000001', 'Verified', 'public', 'Yes', '1920', 'Farmer'] },
      { rowNumber: 3, cells: ['Suresh Upadhyay', 'FAM-000001', 'FAM-000002', 'Verified', 'public', 'Yes', '1950', 'Teacher'] },
    ],
  },
  relationships: { headers: ['Type'], rows: [] },
};

let server;
let base;
let familyCookie = '';
let familyCsrf = '';
let adminCookie = '';
let adminCsrf = '';

const { createApp } = await import('../src/server/app.js');
const { createRepository } = await import('../src/server/data/repository.js');
const { config } = await import('../src/server/config.js');

async function call(pathname, { method = 'GET', body, cookie = '', csrf = '', headers = {} } = {}) {
  const init = { method, headers: { accept: 'application/json', ...headers } };
  if (body !== undefined) {
    init.headers['content-type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  if (cookie) init.headers.cookie = cookie;
  if (csrf) init.headers['x-csrf-token'] = csrf;
  const response = await fetch(`${base}${pathname}`, init);
  const text = await response.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  return { status: response.status, json, text };
}

before(async () => {
  fs.writeFileSync(dataFile, JSON.stringify(SEED, null, 2));
  const app = createApp({ repo: createRepository({ cfg: config }) });
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', resolve);
  });
  base = `http://127.0.0.1:${server.address().port}`;

  const familyResponse = await fetch(`${base}/api/auth/family`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code: 'test-family-code' }),
  });
  const family = await familyResponse.json();
  familyCookie = familyResponse.headers.get('set-cookie').split(';')[0];
  familyCsrf = family.csrfToken;

  const adminResponse = await fetch(`${base}/api/auth/admin`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ password: 'test-admin-password-123' }),
  });
  const admin = await adminResponse.json();
  adminCookie = adminResponse.headers.get('set-cookie').split(';')[0];
  adminCsrf = admin.csrfToken;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('approval is the default, and the form is told so', async () => {
  const caps = await call('/api/contribute/capabilities', { cookie: familyCookie });
  assert.equal(caps.json.autoVerify, false);
  assert.equal(caps.json.askName, true, 'the form asks who is sending the change');
});

test('a relative edit waits instead of publishing, and the record is untouched', async () => {
  const before = await call('/api/person/FAM-000002');
  assert.equal(before.json.person.profession, 'Teacher');

  const submitted = await call('/api/contribute', {
    method: 'POST',
    cookie: familyCookie,
    csrf: familyCsrf,
    body: { kind: 'update', personId: 'FAM-000002', fields: { profession: 'Headmaster' }, submittedBy: 'Mohan Upadhyay' },
  });

  assert.equal(submitted.status, 200);
  assert.equal(submitted.json.staged, true, 'nothing was written');
  assert.equal(submitted.json.verification, 'pending');
  assert.deepEqual(submitted.json.changes, [{ field: 'profession', from: 'Teacher', to: 'Headmaster' }]);
  assert.ok(submitted.json.pendingId);
  assert.match(submitted.json.message, /administrator/i);

  // The site still shows the old value, and the person is still public.
  const afterSubmit = await call('/api/person/FAM-000002');
  assert.equal(afterSubmit.json.person.profession, 'Teacher');
  const tree = await call('/api/tree');
  assert.ok(tree.json.nodes.some((node) => node.personId === 'FAM-000002'), 'the person never disappears while waiting');
});

test('the queue is invisible to relatives and readable by the administrator', async () => {
  const denied = await call('/api/admin/pending', { cookie: familyCookie });
  assert.ok([401, 403].includes(denied.status), 'a family session cannot read the queue');

  const list = await call('/api/admin/pending', { cookie: adminCookie });
  assert.equal(list.status, 200);
  assert.equal(list.json.count, 1);
  const item = list.json.items[0];
  assert.equal(item.personId, 'FAM-000002');
  assert.equal(item.submittedBy, 'Mohan Upadhyay');
  assert.deepEqual(item.changes, [{ field: 'profession', from: 'Teacher', to: 'Headmaster' }]);
});

test('an edit that changes nothing is refused rather than queued', async () => {
  const response = await call('/api/contribute', {
    method: 'POST',
    cookie: familyCookie,
    csrf: familyCsrf,
    body: { kind: 'update', personId: 'FAM-000002', fields: { profession: 'Teacher' } },
  });
  assert.equal(response.status, 400);
  assert.equal(response.json.error.code, 'nothing_changed');
});

test('approving publishes the held change and empties the queue', async () => {
  const list = await call('/api/admin/pending', { cookie: adminCookie });
  const item = list.json.items[0];

  const approved = await call(`/api/admin/pending/${item.id}/approve`, {
    method: 'POST',
    cookie: adminCookie,
    csrf: adminCsrf,
  });
  assert.equal(approved.status, 200);
  assert.equal(approved.json.applied.personId, 'FAM-000002');
  assert.equal(approved.json.applied.verification, 'published');

  const person = await call('/api/person/FAM-000002');
  assert.equal(person.json.person.profession, 'Headmaster', 'the approved value is live');

  const after = await call('/api/admin/pending', { cookie: adminCookie });
  assert.equal(after.json.count, 0);

  // Approving the same proposal twice cannot apply it again.
  const again = await call(`/api/admin/pending/${item.id}/approve`, { method: 'POST', cookie: adminCookie, csrf: adminCsrf });
  assert.equal(again.status, 404);
});

test('discarding leaves the record exactly as it was', async () => {
  await call('/api/contribute', {
    method: 'POST',
    cookie: familyCookie,
    csrf: familyCsrf,
    body: { kind: 'update', personId: 'FAM-000002', fields: { profession: 'Retired' } },
  });
  const list = await call('/api/admin/pending', { cookie: adminCookie });
  const item = list.json.items.find((entry) => entry.personId === 'FAM-000002');

  const discarded = await call(`/api/admin/pending/${item.id}/discard`, {
    method: 'POST',
    cookie: adminCookie,
    csrf: adminCsrf,
  });
  assert.equal(discarded.status, 200);

  const person = await call('/api/person/FAM-000002');
  assert.equal(person.json.person.profession, 'Headmaster', 'the earlier approved value survives');
  const after = await call('/api/admin/pending', { cookie: adminCookie });
  assert.equal(after.json.count, 0);
});

test('a new person waits out of sight until the administrator adds them', async () => {
  const submitted = await call('/api/contribute', {
    method: 'POST',
    cookie: familyCookie,
    csrf: familyCsrf,
    body: {
      kind: 'create',
      fields: { fullName: 'Kamla Devi', gender: 'female', fatherId: 'FAM-000001', visibility: 'family' },
      submittedBy: 'Suresh Upadhyay',
    },
  });
  assert.equal(submitted.status, 200);
  assert.equal(submitted.json.staged, true);
  assert.equal(submitted.json.personId, null, 'no record exists yet');

  const search = await call('/api/members?q=Kamla', { cookie: familyCookie });
  assert.equal(search.json.people.length, 0, 'nothing is in the directory while it waits');
  const tree = await call('/api/tree');
  assert.equal(tree.json.nodes.length, 2);

  const list = await call('/api/admin/pending', { cookie: adminCookie });
  const item = list.json.items[0];
  assert.equal(item.kind, 'create');
  assert.ok(item.changes.some((change) => change.field === 'fullName' && change.to === 'Kamla Devi'));

  const approved = await call(`/api/admin/pending/${item.id}/approve`, { method: 'POST', cookie: adminCookie, csrf: adminCsrf });
  assert.equal(approved.status, 200);
  assert.match(approved.json.applied.personId, /^FAM-/);

  const found = await call('/api/members?q=Kamla', { cookie: familyCookie });
  assert.equal(found.json.people.length, 1, 'the approved person now exists');
  assert.equal(found.json.people[0].visibility, 'family');
});

test('an administrator editing the same form publishes immediately', async () => {
  const edited = await call('/api/contribute', {
    method: 'POST',
    cookie: adminCookie,
    csrf: adminCsrf,
    body: { kind: 'update', personId: 'FAM-000001', fields: { profession: 'Landowner' } },
  });
  assert.equal(edited.status, 200);
  assert.equal(edited.json.staged, undefined, 'an administrator is the approver');
  assert.equal(edited.json.verification, 'published');

  const person = await call('/api/person/FAM-000001');
  assert.equal(person.json.person.profession, 'Landowner');
});

test('the queue survives a corrupt file by reading as empty', async () => {
  fs.writeFileSync(reviewFile, '{ this is not json');
  const list = await call('/api/admin/pending', { cookie: adminCookie });
  assert.equal(list.status, 200);
  assert.equal(list.json.count, 0, 'a damaged queue never breaks the page');
});
