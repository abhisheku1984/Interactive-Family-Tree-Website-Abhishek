/**
 * A brand-new install has no records at all. Every endpoint must answer
 * gracefully so the first-run screen renders instead of an error.
 */
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'family-empty-'));
const dataFile = path.join(tmpDir, 'family.json');

process.env.NODE_ENV = 'test';
process.env.SHEETS_MODE = 'local';
// This file covers a first-run site publishing straight away.
process.env.CONTRIBUTIONS_AUTO_VERIFY = 'true';
process.env.REVIEW_FILE = path.join(tmpDir, 'pending.json');
process.env.LOCAL_DATA_FILE = dataFile;
process.env.ADMIN_PASSWORD = 'test-admin-password-123';
process.env.FAMILY_ACCESS_CODE = 'test-family-code';
process.env.SESSION_SECRET = 'test-session-secret-that-is-long-enough';
process.env.SECURE_COOKIES = 'false';

let server;
let base;

const { createApp } = await import('../src/server/app.js');
const { createRepository } = await import('../src/server/data/repository.js');
const { config } = await import('../src/server/config.js');

before(async () => {
  const app = createApp({ repo: createRepository({ cfg: config }) });
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', resolve);
  });
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

const get = async (path) => {
  const response = await fetch(`${base}${path}`);
  return { status: response.status, json: await response.json() };
};

test('the data file is created empty on first use', async () => {
  assert.equal(fs.existsSync(dataFile), false, 'nothing is written before the first request');
  await get('/api/overview');
  assert.ok(fs.existsSync(dataFile));
  const store = JSON.parse(fs.readFileSync(dataFile, 'utf8'));
  assert.deepEqual(store.people.rows, []);
  assert.deepEqual(store.relationships.rows, []);
  assert.ok(store.people.headers.includes('Full Name'));
});

test('the overview reports zeroes rather than failing', async () => {
  const { status, json } = await get('/api/overview');
  assert.equal(status, 200);
  assert.equal(json.stats.people, 0);
  assert.equal(json.stats.totalRecords, 0);
  assert.equal(json.stats.generations, 0);
  assert.equal(json.stats.oldestYear, null);
  assert.equal(json.meta.isLocalStore, true);
});

test('the tree, directory and history pages are empty but valid', async () => {
  const tree = await get('/api/tree');
  assert.equal(tree.status, 200);
  assert.deepEqual(tree.json.nodes, []);
  assert.deepEqual(tree.json.edges, []);

  const members = await get('/api/members');
  assert.equal(members.status, 200);
  assert.deepEqual(members.json.people, []);
  assert.equal(members.json.total, 0);
  assert.equal(members.json.pages, 1);

  const history = await get('/api/history');
  assert.equal(history.status, 200);
  assert.deepEqual(history.json.stories, []);
});

test('the first person added from the website appears on the public tree', async () => {
  const login = await fetch(`${base}/api/auth/family`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code: 'test-family-code' }),
  });
  const session = await login.json();
  const cookie = login.headers.get('set-cookie').split(';')[0];

  const created = await fetch(`${base}/api/contribute`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      cookie,
      'x-csrf-token': session.csrfToken,
    },
    body: JSON.stringify({
      kind: 'create',
      fields: { fullName: 'First Ancestor', dateOfBirth: '1901', visibility: 'public', consentGiven: 'Yes' },
    }),
  });

  assert.equal(created.status, 201);
  const result = await created.json();

  const tree = await get('/api/tree');
  assert.equal(tree.json.nodes.length, 1);
  assert.equal(tree.json.nodes[0].fullName, 'First Ancestor');
  assert.equal(tree.json.nodes[0].personId, result.personId);
  assert.equal(tree.json.stats.generations, 1);
});
