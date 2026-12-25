/**
 * The page-text editor, through the real application.
 *
 * The store tests prove the text is kept and validated. This proves the two
 * things a family member actually experiences: the public site reads the text
 * without signing in, and only the administrator can change it.
 */
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createFakeSupabase, FAKE_SERVICE_KEY } from './fakeSupabase.js';
import { CONTENT_DEFAULTS } from '../web/js/content-defaults.js';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'family-content-site-'));
const fake = createFakeSupabase();
const supabaseUrl = await fake.start();

process.env.NODE_ENV = 'test';
process.env.SHEETS_MODE = 'supabase';
process.env.SUPABASE_URL = supabaseUrl;
process.env.SUPABASE_SERVICE_ROLE_KEY = FAKE_SERVICE_KEY;
process.env.CONTRIBUTIONS_AUTO_VERIFY = 'true';
process.env.REVIEW_FILE = path.join(tmpDir, 'pending.json');
process.env.MEDIA_DIR = path.join(tmpDir, 'media');
process.env.CONTENT_FILE = path.join(tmpDir, 'content.json');
process.env.LOCAL_DATA_FILE = path.join(tmpDir, 'unused.json');
process.env.ADMIN_PASSWORD = 'test-admin-password-123';
process.env.FAMILY_ACCESS_CODE = 'test-family-code';
process.env.SESSION_SECRET = 'test-session-secret-that-is-long-enough';
process.env.SECURE_COOKIES = 'false';

const { createApp } = await import('../src/server/app.js');
const { createRepository } = await import('../src/server/data/repository.js');
const { config } = await import('../src/server/config.js');

let server;
let base;

before(async () => {
  fake.state.people.push({
    id: 2,
    full_name: 'Moti Upadhyay',
    person_id: 'FAM-1',
    privacy: 'public',
    consent: 'Yes',
    status: 'Verified',
  });

  const app = createApp({ repo: createRepository({ cfg: config }) });
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', resolve);
  });
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await fake.stop();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

const get = async (route) => {
  const response = await fetch(`${base}${route}`);
  return { status: response.status, json: await response.json() };
};

async function signIn(role) {
  const response = await fetch(`${base}/api/auth/${role}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(role === 'admin' ? { password: 'test-admin-password-123' } : { code: 'test-family-code' }),
  });
  const body = await response.json();
  const cookie = response.headers.get('set-cookie').split(';')[0];
  return {
    cookie,
    async put(route, payload, { csrf = true } = {}) {
      const result = await fetch(`${base}${route}`, {
        method: 'PUT',
        headers: {
          'content-type': 'application/json',
          cookie,
          ...(csrf ? { 'x-csrf-token': body.csrfToken } : {}),
        },
        body: JSON.stringify(payload),
      });
      return { status: result.status, json: await result.json() };
    },
    async get(route) {
      const result = await fetch(`${base}${route}`, { headers: { cookie } });
      return { status: result.status, json: await result.json() };
    },
  };
}

test('a visitor reads the page text without signing in', async () => {
  const response = await get('/api/content');
  assert.equal(response.status, 200);
  assert.equal(response.json.values['gallery.eyebrow'], CONTENT_DEFAULTS['gallery.eyebrow']);
  assert.equal(response.json.values['ticker.en'], CONTENT_DEFAULTS['ticker.en']);

  // It is public, so it must never carry anything private — least of all a key.
  assert.equal(JSON.stringify(response.json).includes(FAKE_SERVICE_KEY), false);
  assert.equal(JSON.stringify(response.json).includes('test-admin-password-123'), false);
});

test('the administrator edits a heading and everyone sees it immediately', async () => {
  const admin = await signIn('admin');
  const saved = await admin.put('/api/admin/content', {
    values: { 'gallery.title': 'The Upadhyay vansh in pictures', 'ticker.en': 'Our family archive, kept with care.' },
  });
  assert.equal(saved.status, 200, JSON.stringify(saved.json));
  assert.equal(saved.json.values['gallery.title'], 'The Upadhyay vansh in pictures');

  // A visitor, with no cookie at all, sees the new words on the next request.
  const visitor = await get('/api/content');
  assert.equal(visitor.json.values['gallery.title'], 'The Upadhyay vansh in pictures');
  assert.equal(visitor.json.values['ticker.en'], 'Our family archive, kept with care.');
  // Untouched fields keep their wording.
  assert.equal(visitor.json.values['members.title'], CONTENT_DEFAULTS['members.title']);
});

test('the edit is still there after the next request, because it is stored', async () => {
  assert.equal(fake.state.site_content.length >= 1, true, 'the text is in the database, not a variable');
  const again = await get('/api/content');
  assert.equal(again.json.values['gallery.title'], 'The Upadhyay vansh in pictures');
});

test('only the administrator can change the words', async () => {
  const family = await signIn('family');
  const refused = await family.put('/api/admin/content', { values: { 'gallery.title': 'Hijacked' } });
  assert.equal(refused.status, 401);
  assert.equal((await get('/api/content')).json.values['gallery.title'], 'The Upadhyay vansh in pictures');

  const anonymous = await fetch(`${base}/api/admin/content`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ values: { 'gallery.title': 'Hijacked' } }),
  });
  assert.equal(anonymous.status, 401);
});

test('a save without the CSRF token is refused', async () => {
  const admin = await signIn('admin');
  const refused = await admin.put('/api/admin/content', { values: { 'gallery.title': 'No token' } }, { csrf: false });
  assert.equal(refused.status, 403);
});

test('the editor is offered exactly the fields the site reads', async () => {
  const admin = await signIn('admin');
  const response = await admin.get('/api/admin/content');
  assert.equal(response.status, 200);

  const keys = response.json.groups.flatMap((group) => group.fields.map((field) => field.key));
  assert.deepEqual([...keys].sort(), Object.keys(CONTENT_DEFAULTS).sort());
  assert.equal(response.json.backend, 'supabase');
  assert.equal(JSON.stringify(response.json).includes(FAKE_SERVICE_KEY), false);
});

test('a typo in a field name is refused rather than silently stored', async () => {
  const admin = await signIn('admin');
  const refused = await admin.put('/api/admin/content', { values: { 'gallery.titel': 'typo' } });
  assert.equal(refused.status, 400);
  assert.match(refused.json.error.message, /not a field this site has/);
});

test('the gallery page is unaffected by the text feature, and still lists the family', async () => {
  const tree = await get('/api/tree');
  assert.equal(tree.status, 200);
  assert.equal(tree.json.nodes.length, 1);
});
