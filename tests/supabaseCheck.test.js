/**
 * The connection check, which exists because one error message was doing the
 * work of six.
 *
 * The live site answered "Supabase rejected the key" for a key that was fine,
 * and the failure named whichever of two parallel requests happened to lose
 * first. These tests pin the replacement: each endpoint asked separately, the
 * answer in Supabase's own words, and a verdict that points at the right fix.
 */
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';

import { checkSupabase, describeKey, projectRefOf } from '../src/server/supabaseCheck.js';
import { createFakeSupabase, FAKE_SERVICE_KEY } from './fakeSupabase.js';

const fake = createFakeSupabase();
let url;

before(async () => {
  url = await fake.start();
});

after(async () => {
  await fake.stop();
});

const run = (extra = {}) =>
  checkSupabase({
    url,
    serviceRoleKey: FAKE_SERVICE_KEY,
    peopleTable: 'people',
    relationshipsTable: 'relationships',
    bucket: 'family-media',
    ...extra,
  });

test('the project reference is read out of the URL', () => {
  assert.equal(projectRefOf('https://adpochyercacqgllxuyf.supabase.co'), 'adpochyercacqgllxuyf');
  assert.equal(projectRefOf('https://adpochyercacqgllxuyf.supabase.co/'), 'adpochyercacqgllxuyf');
  assert.equal(projectRefOf(''), '');
  assert.equal(projectRefOf('not a url'), '');
});

test('the key is described by shape, never by value', () => {
  const secret = describeKey('sb_secret_abcdefghij');
  assert.equal(secret.shape, 'secret');
  assert.equal(secret.usable, true);
  assert.equal(secret.length, 20);
  assert.equal(JSON.stringify(secret).includes('abcdefghij'), false, 'the value must not travel with the report');

  assert.equal(describeKey('sb_publishable_abc').shape, 'publishable');
  assert.equal(describeKey('sb_publishable_abc').usable, false, 'a publishable key cannot be used by the server');
  assert.equal(describeKey(`eyJhbGciOiJIUzI1NiJ9.${'x'.repeat(10)}.sig`).shape, 'legacy-jwt');
  assert.equal(describeKey('').shape, 'missing');
  assert.equal(describeKey('nonsense').shape, 'unknown');
});

test('a working setup reports every endpoint, including the bucket', async () => {
  const report = await run();
  assert.equal(report.verdict, 'ok');
  assert.equal(report.configured, true);
  assert.equal(report.url.projectRef, projectRefOf(url));
  assert.deepEqual(
    report.checks.map((check) => check.id),
    ['people', 'relationships', 'bucket'],
    'each endpoint is asked on its own, so the answer can name the broken one',
  );
  assert.ok(report.checks.every((check) => check.ok));
  assert.match(report.advice, /Every request succeeded/);
});

test('a wrong key is reported as a key problem, with what to copy', async () => {
  fake.state.mode = 'unauthorised';
  const report = await run();
  fake.state.mode = 'ok';

  assert.equal(report.verdict, 'key-refused');
  assert.equal(report.checks[0].status, 401);
  assert.match(report.advice, /secret key again from Project Settings/);
});

test('a permission refusal is not blamed on the key', async () => {
  // This is the case that sent a reader hunting for a new key while the key was
  // perfect and the table was the problem.
  fake.state.mode = 'forbidden';
  const report = await run();
  fake.state.mode = 'ok';

  assert.equal(report.verdict, 'permission-denied');
  assert.equal(report.checks[0].status, 403);
  assert.match(report.advice, /not a key problem/);
  assert.match(report.advice, /docs\/supabase-schema\.sql/);
  assert.match(report.checks[0].message, /permission denied/);
});

test('missing tables point at the SQL to run', async () => {
  fake.state.mode = 'missing-table';
  const report = await run();
  fake.state.mode = 'ok';

  assert.equal(report.verdict, 'missing-table');
  assert.match(report.advice, /SQL Editor/);
});

test('a paused project says paused, and says nothing was lost', async () => {
  fake.state.mode = 'paused';
  const report = await run();
  fake.state.mode = 'ok';

  assert.equal(report.verdict, 'paused');
  assert.match(report.advice, /Nothing has been lost/);
});

test('an unreachable project does not pretend to be a key problem', async () => {
  const report = await run({ url: 'http://127.0.0.1:1' });
  assert.equal(report.verdict, 'unreachable');
  assert.ok(report.checks.every((check) => check.status === 0));
  assert.match(report.advice, /could not reach Supabase/);
});

test('a half-configured server is told which two values are missing', async () => {
  const report = await run({ serviceRoleKey: '' });
  assert.equal(report.configured, false);
  assert.equal(report.verdict, 'not-configured');
  assert.equal(report.key.shape, 'missing');
  assert.match(report.advice, /SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY/);
});
