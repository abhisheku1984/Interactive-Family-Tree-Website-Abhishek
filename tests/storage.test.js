/**
 * Where the records live, and whether a redeploy would erase them.
 *
 * This is the test that would have caught the day the family archive vanished:
 * the site was healthy, the admin screen was green, and the records were a file
 * inside the folder Render rebuilds on every deploy.
 */
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { storageReport } from '../src/server/storage.js';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'family-storage-'));
const dataFile = path.join(tmpDir, 'family.json');

process.env.NODE_ENV = 'test';
process.env.SHEETS_MODE = 'local';
process.env.CONTRIBUTIONS_AUTO_VERIFY = 'true';
process.env.REVIEW_FILE = path.join(tmpDir, 'pending.json');
process.env.LOCAL_DATA_FILE = dataFile;
process.env.MEDIA_DIR = path.join(tmpDir, 'media');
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

/** A config shaped like the real one, so the rules can be exercised directly. */
function fakeConfig({ mode = 'local', host = 'Render', override = '', dataOutside = false, mediaOutside = false, reviewsOutside = false } = {}) {
  return {
    sheets: { mode, localFile: dataOutside ? '/var/data/family.json' : '/opt/render/project/src/data/family.json' },
    media: { dir: mediaOutside ? '/var/data/media' : '/opt/render/project/src/data/media' },
    contributions: { reviewFile: reviewsOutside ? '/var/data/pending.json' : '/opt/render/project/src/data/pending.json' },
    storage: {
      hostName: host,
      ephemeralHost: Boolean(host),
      override,
      dataOutsideAppFolder: dataOutside,
      mediaOutsideAppFolder: mediaOutside,
      reviewsOutsideAppFolder: reviewsOutside,
    },
  };
}

test('a file inside the app folder on a temporary-disk host is called perishable', () => {
  const report = storageReport(fakeConfig());

  assert.equal(report.perishable, true, 'this is the situation that lost the archive');
  assert.equal(report.records.safe, false);
  assert.equal(report.photos.safe, false);
  assert.match(report.headline, /Render/);
  assert.match(report.headline, /temporary disk/i);
  // The person reading it needs the consequence and the fix, not a code.
  assert.match(report.detail, /erased|deleted/i);
  assert.match(report.detail, /LOCAL_DATA_FILE/);
  assert.equal(report.fixes.length, 3);
  assert.match(report.fixes[0], /persistent disk/i);
});

test('a file on a mounted disk outside the app folder survives', () => {
  const report = storageReport(fakeConfig({ dataOutside: true, mediaOutside: true, reviewsOutside: true }));

  assert.equal(report.perishable, false, 'a mount is not part of the build');
  assert.equal(report.records.safe, true);
  assert.equal(report.photos.safe, true);
  assert.deepEqual(report.fixes, []);
  assert.match(report.headline, /survive a redeploy/i);
});

test('a disk mounted inside the app folder is recognised as a mount, not as build output', () => {
  // Render accepts a mount at /opt/render/project/src/data. The folder around it
  // is rebuilt, but the mount is a different filesystem and keeps its files.
  const mounted = fakeConfig();
  mounted.storage.dataOnSeparateDisk = true;
  mounted.storage.mediaOnSeparateDisk = true;
  mounted.storage.reviewsOnSeparateDisk = true;

  const report = storageReport(mounted);
  assert.equal(report.records.safe, true, 'a mount survives even when it sits inside the app folder');
  assert.equal(report.perishable, false);
});

test('records in a Google Sheet survive, but local photographs are still reported', () => {
  const report = storageReport(fakeConfig({ mode: 'apps-script' }));

  assert.equal(report.records.safe, true, 'a sheet is not on this disk');
  assert.equal(report.photos.safe, false, 'photographs are always files');
  assert.equal(report.perishable, true);
  // The wording must not claim the records are at risk when they are not.
  assert.match(report.headline, /records are safe/i);
  assert.match(report.detail, /photographs/i);
});

test('a host the code does not recognise is not accused', () => {
  const report = storageReport(fakeConfig({ host: '' }));
  assert.equal(report.perishable, false, 'a laptop or a VPS keeps its files');
});

test('STORAGE_DURABILITY overrides the guess in both directions', () => {
  assert.equal(storageReport(fakeConfig({ override: 'durable' })).records.safe, true);
  assert.equal(storageReport(fakeConfig({ override: 'ephemeral' })).records.safe, false);
  // 'ephemeral' must win even where a mount was detected: the person who set it knows better.
  assert.equal(
    storageReport(fakeConfig({ override: 'ephemeral', dataOutside: true })).records.safe,
    false,
  );
});

test('the running server reports its own storage verdict to the administrator', async () => {
  const login = await fetch(`${base}/api/auth/admin`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ password: 'test-admin-password-123' }),
  });
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const { csrfToken } = await login.json();

  const response = await fetch(`${base}/api/admin/storage`, { headers: { cookie } });
  assert.equal(response.status, 200);
  const report = await response.json();

  assert.equal(typeof report.perishable, 'boolean');
  assert.equal(report.records.where, config.sheets.localFile);
  assert.equal(report.photos.where, config.media.dir);
  assert.equal(report.downloadPath, '/api/admin/export');

  // Same verdict on the dashboard payload the Setup tab renders, so the screen
  // and the endpoint cannot disagree.
  const overview = await fetch(`${base}/api/admin/overview`, { headers: { cookie } });
  const payload = await overview.json();
  assert.ok(payload.storage, 'the dashboard carries the storage verdict');
  assert.equal(payload.storage.perishable, report.perishable);
  assert.ok(csrfToken, 'signed in with a CSRF token');
});

test('a family member cannot read the storage verdict', async () => {
  const login = await fetch(`${base}/api/auth/family`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code: 'test-family-code' }),
  });
  const cookie = login.headers.get('set-cookie').split(';')[0];

  const response = await fetch(`${base}/api/admin/storage`, { headers: { cookie } });
  // 401, not 403: the app answers "sign in as an administrator" for any tier
  // short of admin, and never 200 here.
  assert.equal(response.status, 401, 'where the server keeps its files is not family business');
  const body = await response.json();
  assert.equal(body.error.code, 'auth_required');
  assert.equal(body.error.requiredTier, 'admin');
});
