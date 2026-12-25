/**
 * The whole site running on Supabase.
 *
 * The adapter tests prove the requests are right; this proves the application
 * above it works when the records live in a database: the tree renders, an
 * administrator adds and edits a person, a relative's edit is staged, an import
 * replaces the archive in one step, and the storage card reports the truth.
 */
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createFakeSupabase, FAKE_SERVICE_KEY } from './fakeSupabase.js';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'family-supabase-site-'));
const fake = createFakeSupabase();
const supabaseUrl = await fake.start();

process.env.NODE_ENV = 'test';
process.env.SHEETS_MODE = 'supabase';
process.env.SUPABASE_URL = supabaseUrl;
process.env.SUPABASE_SERVICE_ROLE_KEY = FAKE_SERVICE_KEY;
process.env.CONTRIBUTIONS_AUTO_VERIFY = 'true';
process.env.REVIEW_FILE = path.join(tmpDir, 'pending.json');
process.env.MEDIA_DIR = path.join(tmpDir, 'media');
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
  fake.state.people.push(
    { id: 2, full_name: 'Moti Upadhyay', person_id: 'FAM-1', privacy: 'public', consent: 'Yes', date_of_birth: '1918', gender: 'male', status: 'Verified' },
    { id: 3, full_name: 'Sona Devi', person_id: 'FAM-2', privacy: 'public', consent: 'Yes', spouse_id: 'FAM-1', gender: 'female', status: 'Verified' },
    { id: 4, full_name: 'Ram Upadhyay', person_id: 'FAM-3', privacy: 'public', consent: 'Yes', father_id: 'FAM-1', mother_id: 'FAM-2', gender: 'male', status: 'Verified' },
  );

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
    csrf: body.csrfToken,
    async post(route, payload) {
      const result = await fetch(`${base}${route}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie, 'x-csrf-token': body.csrfToken },
        body: JSON.stringify(payload),
      });
      return { status: result.status, json: await result.json() };
    },
    async patch(route, payload) {
      const result = await fetch(`${base}${route}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', cookie, 'x-csrf-token': body.csrfToken },
        body: JSON.stringify(payload),
      });
      return { status: result.status, json: await result.json() };
    },
  };
}

test('the family tree renders from the database', async () => {
  const tree = await get('/api/tree');
  assert.equal(tree.status, 200);
  assert.equal(tree.json.nodes.length, 3);

  const members = await get('/api/members');
  const names = members.json.people.map((record) => record.fullName).sort();
  assert.deepEqual(names, ['Moti Upadhyay', 'Ram Upadhyay', 'Sona Devi']);

  const person = await get('/api/person/FAM-1');
  assert.equal(person.status, 200);
  assert.match(person.json.person.fullName, /Moti Upadhyay/);
});

test('the storage card says the records are safe, because they are not on this disk', async () => {
  const admin = await signIn('admin');
  const response = await fetch(`${base}/api/admin/storage`, { headers: { cookie: admin.cookie } });
  const report = await response.json();

  assert.equal(report.mode, 'supabase');
  assert.equal(report.records.safe, true);
  assert.equal(report.perishable, false);
  assert.match(report.records.where, /Supabase database/);
});

test('the Setup card can ask the database why it is unhappy, and say what to do', async () => {
  const admin = await signIn('admin');
  const response = await fetch(`${base}/api/admin/supabase-check`, { headers: { cookie: admin.cookie } });
  const report = await response.json();

  assert.equal(response.status, 200);
  assert.equal(report.verdict, 'ok');
  assert.equal(report.configured, true);
  assert.deepEqual(report.checks.map((check) => check.id), ['people', 'relationships']);

  // The report is destined for a screenshot in a chat window, so the key itself
  // must never be in it — only its shape and length.
  assert.equal(JSON.stringify(report).includes(FAKE_SERVICE_KEY), false);
});

test('the connection check is administrator-only', async () => {
  const family = await signIn('family');
  const response = await fetch(`${base}/api/admin/supabase-check`, { headers: { cookie: family.cookie } });
  assert.equal(response.status, 401);
  assert.equal((await response.json()).error?.code, 'auth_required');
});

test('an administrator adds a person straight into the database', async () => {
  const admin = await signIn('admin');
  const created = await admin.post('/api/contribute', {
    kind: 'create',
    fields: { fullName: 'Shyam Upadhyay', dateOfBirth: '1949', visibility: 'public', consentGiven: 'Yes' },
  });

  assert.equal(created.status, 201);
  const record = fake.state.people.find((row) => row.full_name === 'Shyam Upadhyay');
  assert.ok(record, 'the row is in the database');
  assert.equal(record.privacy, 'public');
  assert.equal(record.consent, 'Yes', 'the header -> column mapping carried the value across');

  const person = await get(`/api/person/${created.json.personId}`);
  assert.equal(person.json.person.fullName, 'Shyam Upadhyay');
});

test('an edit updates the row in place rather than appending a second one', async () => {
  const admin = await signIn('admin');
  const before = fake.state.people.length;

  const response = await admin.patch('/api/admin/person/FAM-3', { patch: { profession: 'Teacher' } });
  assert.equal(response.status, 200);

  assert.equal(fake.state.people.length, before, 'no duplicate row was created');
  const ram = fake.state.people.find((row) => row.person_id === 'FAM-3');
  assert.equal(ram.profession, 'Teacher', 'the change landed in its own column');
  assert.equal(ram.full_name, 'Ram Upadhyay', 'and touched nothing else');
});

test('a relative can still send a change, and it reaches the database once published', async () => {
  const family = await signIn('family');
  const submitted = await family.post('/api/contribute', {
    kind: 'update',
    personId: 'FAM-2',
    fields: { profession: 'Homemaker' },
    submittedBy: 'Ram Upadhyay',
  });

  assert.equal(submitted.status, 200, 'publishing is on in this configuration');
  const sona = fake.state.people.find((row) => row.person_id === 'FAM-2');
  assert.equal(sona.profession, 'Homemaker');
});

test('an imported archive replaces both tables in one transaction', async () => {
  const admin = await signIn('admin');
  const archive = {
    people: {
      headers: [
        'Timestamp', 'Full Name', 'Nickname', 'Gender', 'Date of Birth', 'Date of Death', 'Deceased',
        'Photograph', 'Birthplace', 'Ancestral Village', 'Education', 'Profession', 'Family Background',
        'Biography', 'Historical Information', "Father's Person ID", "Mother's Person ID",
        "Spouse's Person ID", 'Branch', 'Tree Order', 'Person ID', 'Privacy Setting',
        'Consent to Publish', 'Email', 'Mobile Number', 'Status', 'Last Updated',
      ],
      rows: [
        {
          rowNumber: 2,
          cells: ['', 'Restored Founder', '', 'male', '1900', '', 'Yes', '', '', '', '', '', '', '', '', '', '', '', '', '', 'FAM-R1', 'public', 'Yes', '', '', 'Verified', ''],
        },
      ],
    },
    relationships: { headers: ['Edge ID', 'Type', 'From Person ID', 'To Person ID', 'Role', 'Status', 'Start Date', 'End Date', 'Notes'], rows: [] },
  };

  const callsBefore = fake.state.calls.filter((call) => call.path === '/rest/v1/rpc/replace_archive').length;
  const result = await admin.post('/api/admin/import', { archive });
  assert.equal(result.status, 200, JSON.stringify(result.json));

  const callsAfter = fake.state.calls.filter((call) => call.path === '/rest/v1/rpc/replace_archive').length;
  assert.equal(callsAfter, callsBefore + 1, 'one atomic replace, not a table-by-table rewrite');
  assert.equal(fake.state.people.length, 1);

  const tree = await get('/api/tree');
  assert.equal(tree.json.nodes.length, 1);
  assert.match(tree.json.nodes[0].fullName, /Restored Founder/);
});
