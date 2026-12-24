/**
 * The gallery: who may add a photo, what the site accepts, and what it refuses.
 * The store and the HTTP routes are exercised together because the interesting
 * behaviour — the allowlist, the size limit, serving only known files — lives on
 * the line between them.
 */
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'family-tree-media-'));
const dataFile = path.join(tmpDir, 'emulator.json');
const mediaDir = path.join(tmpDir, 'media');

process.env.NODE_ENV = 'test';
process.env.SHEETS_MODE = 'emulator';
process.env.EMULATOR_DATA_FILE = dataFile;
process.env.ADMIN_PASSWORD = 'test-admin-password-123';
process.env.FAMILY_ACCESS_CODE = 'test-family-code';
process.env.SESSION_SECRET = 'test-session-secret-that-is-long-enough';
process.env.SECURE_COOKIES = 'false';
process.env.SHEETS_CACHE_TTL_SECONDS = '0';
process.env.MEDIA_DIR = mediaDir;
process.env.MEDIA_MAX_KB = '1024'; // 1 MB, the smallest the config allows
process.env.MEDIA_MAX_ITEMS = '2'; // small enough to reach in a test

const HEADERS = ['Full Name', 'Person ID', 'Status', 'Privacy Setting', 'Consent to Publish'];
const SEED = {
  people: {
    headers: HEADERS,
    rows: [
      {
        rowNumber: 2,
        cells: ['Ravi Kumar', 'FAM-000001', 'Verified', 'public', 'Yes'],
      },
    ],
  },
  relationships: { headers: ['Type'], rows: [] },
};

// A 1x1 PNG and a stub MP4: the server never decodes them, it only checks the
// declared type and the size, which is exactly what these tests are about.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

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
  return response;
}

async function json(response) {
  return { status: response.status, json: await response.json() };
}

function upload(overrides = {}) {
  return {
    filename: 'house.png',
    mimeType: 'image/png',
    data: PNG.toString('base64'),
    caption: 'The old house at Pasarma',
    year: '1974',
    ...overrides,
  };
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

test('the gallery starts empty and is readable without signing in', async () => {
  const response = await call('/api/media', { useCookie: false });
  const payload = await json(response);
  assert.equal(payload.status, 200);
  assert.equal(payload.json.enabled, true);
  assert.deepEqual(payload.json.items, []);
  assert.equal(payload.json.maxBytes, 1024 * 1024);
});

test('a family visitor cannot upload, and an anonymous visitor cannot either', async () => {
  const anonymous = await json(await call('/api/admin/media', { method: 'POST', body: upload(), useCookie: false }));
  assert.equal(anonymous.status, 401);

  // Sign in as a family member (right code, wrong tier) and try again.
  const signIn = await json(
    await call('/api/auth/family', { method: 'POST', body: { code: 'test-family-code' }, useCookie: false }),
  );
  assert.equal(signIn.status, 200);
  const familyCookie = cookie;
  const savedCookie = cookie;
  const denied = await json(await call('/api/admin/media', { method: 'POST', body: upload() }));
  assert.ok([401, 403].includes(denied.status), `expected the family tier to be refused, got ${denied.status}`);
  cookie = savedCookie;
  assert.ok(familyCookie);
});

test('an administrator can add a photo and see it on the public list', async () => {
  cookie = '';
  const login = await json(
    await call('/api/auth/admin', { method: 'POST', body: { password: 'test-admin-password-123' }, useCookie: false }),
  );
  assert.equal(login.status, 200);
  csrf = login.json.csrfToken;
  assert.ok(csrf, 'administrators get a CSRF token');

  // Without the token the request is refused.
  const noToken = await json(await call('/api/admin/media', { method: 'POST', body: upload() }));
  assert.equal(noToken.status, 403);
  assert.equal(noToken.json.error.code, 'csrf_failed');

  const added = await json(
    await call('/api/admin/media', { method: 'POST', body: upload(), headers: { 'x-csrf-token': csrf } }),
  );
  assert.equal(added.status, 201);
  assert.equal(added.json.item.kind, 'photo');
  assert.match(added.json.item.url, /^\/media\/[a-z0-9-]+\.png$/);
  assert.equal(added.json.item.caption, 'The old house at Pasarma');
  assert.equal(added.json.item.year, '1974');

  const list = await json(await call('/api/media', { useCookie: false }));
  assert.equal(list.json.items.length, 1);
  assert.equal(list.json.items[0].id, added.json.item.id);

  // The file really is on disk and served back byte for byte.
  const file = added.json.item.url;
  const fetched = await call(file, { useCookie: false });
  assert.equal(fetched.status, 200);
  const bytes = Buffer.from(await fetched.arrayBuffer());
  assert.deepEqual(bytes, PNG);
  assert.match(fetched.headers.get('cache-control') || '', /max-age=86400/);
});

test('a video is accepted and marked as one', async () => {
  const added = await json(
    await call('/api/admin/media', {
      method: 'POST',
      body: upload({ filename: 'village.mp4', mimeType: 'video/mp4', data: Buffer.from('stub').toString('base64'), caption: 'The village fair' }),
      headers: { 'x-csrf-token': csrf },
    }),
  );
  assert.equal(added.status, 201);
  assert.equal(added.json.item.kind, 'video');
  assert.match(added.json.item.url, /\.mp4$/);
});

test('the album refuses more than the configured number of items', async () => {
  const response = await json(
    await call('/api/admin/media', {
      method: 'POST',
      body: upload({ filename: 'second-house.png' }),
      headers: { 'x-csrf-token': csrf },
    }),
  );
  assert.equal(response.status, 400);
  assert.match(response.json.error.message, /album is full/i);
});

test('anything that is not a photo or a video is refused', async () => {
  const text = await json(
    await call('/api/admin/media', {
      method: 'POST',
      body: upload({ filename: 'notes.pdf', mimeType: 'application/pdf' }),
      headers: { 'x-csrf-token': csrf },
    }),
  );
  assert.equal(text.status, 400);
  assert.equal(text.json.error.code, 'invalid_media');

  // A trustworthy-looking filename does not make an unknown type acceptable.
  const disguised = await json(
    await call('/api/admin/media', {
      method: 'POST',
      body: upload({ filename: 'photo.png', mimeType: 'text/html' }),
      headers: { 'x-csrf-token': csrf },
    }),
  );
  assert.equal(disguised.status, 400);
});

test('a file over the size limit is refused with a readable message', async () => {
  const big = Buffer.alloc(1200 * 1024, 1);
  const response = await json(
    await call('/api/admin/media', {
      method: 'POST',
      body: upload({ data: big.toString('base64') }),
      headers: { 'x-csrf-token': csrf },
    }),
  );
  assert.equal(response.status, 413);
  assert.equal(response.json.error.code, 'file_too_large');
  assert.match(response.json.error.message, /MB|too large/i);
});

test('the file route refuses names that are not in the manifest', async () => {
  const missing = await call('/media/made-up-photo.png', { useCookie: false });
  assert.equal(missing.status, 404);

  // Path traversal is pointless even if attempted: the name pattern rejects it.
  const traversal = await call('/media/..%2F..%2Fdata%2Ffamily.json', { useCookie: false });
  assert.ok([400, 404].includes(traversal.status));

  const manifest = await call('/media/manifest.json', { useCookie: false });
  assert.equal(manifest.status, 404, 'the manifest is not served');
});

test('a photo can be removed, and the file goes with it', async () => {
  const before = await json(await call('/api/media', { useCookie: false }));
  const target = before.json.items.find((item) => item.kind === 'photo');

  const removed = await json(await call(`/api/admin/media/${target.id}`, { method: 'DELETE', headers: { 'x-csrf-token': csrf } }));
  assert.equal(removed.status, 200);

  const after = await json(await call('/api/media', { useCookie: false }));
  assert.ok(!after.json.items.some((item) => item.id === target.id));

  const gone = await call(target.url, { useCookie: false });
  assert.equal(gone.status, 404);
  assert.ok(!fs.existsSync(path.join(mediaDir, path.basename(target.url))), 'the bytes are deleted, not just unlisted');
});
