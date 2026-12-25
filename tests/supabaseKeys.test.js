/**
 * Which header carries which key.
 *
 * Supabase's new `sb_secret_…` keys are opaque strings, not JWTs. Sent on
 * `Authorization: Bearer` the platform tries to read them as a JWT and answers
 * 401 — while the key itself is perfectly good. That looks identical to a wrong
 * key on the site, so the rule is pinned here: `apikey` always, `Bearer` only for
 * a legacy `eyJ…` key.
 */
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';

import { createSupabaseAdapter } from '../src/server/data/adapters/supabase.js';
import { createSupabaseMediaStore } from '../src/server/mediaSupabase.js';
import { serviceRoleHeaders } from '../src/server/lib/supabaseAuth.js';
import { createFakeSupabase } from './fakeSupabase.js';

const LEGACY_KEY = `eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.${'a'.repeat(40)}.${'b'.repeat(20)}`;
const SECRET_KEY = `sb_secret_${'c'.repeat(40)}`;
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9]);

test('a legacy service_role JWT travels on both headers', () => {
  const headers = serviceRoleHeaders(LEGACY_KEY);
  assert.equal(headers.apikey, LEGACY_KEY);
  assert.equal(headers.authorization, `Bearer ${LEGACY_KEY}`);
});

test('a new secret key travels on the apikey header only', () => {
  const headers = serviceRoleHeaders(SECRET_KEY);
  assert.equal(headers.apikey, SECRET_KEY);
  assert.equal(headers.authorization, undefined, 'a bearer token would be read as a JWT and refused');
});

test('a key pasted with stray whitespace is trimmed', () => {
  const headers = serviceRoleHeaders(`  ${SECRET_KEY}\n`);
  assert.equal(headers.apikey, SECRET_KEY);
});

/** Every request the adapter makes, so the headers can be inspected. */
function captureFetch(realFetch) {
  const seen = [];
  const fetchImpl = (url, options = {}) => {
    seen.push({ url: String(url), headers: options.headers || {} });
    return realFetch(url, options);
  };
  return { seen, fetchImpl };
}

let fake;
let url;

before(async () => {
  fake = createFakeSupabase({ serviceKey: SECRET_KEY });
  url = await fake.start();
});

after(async () => {
  await fake.stop();
});

test('the records adapter reads and writes with a new secret key', async () => {
  const { seen, fetchImpl } = captureFetch((...args) => globalThis.fetch(...args));
  const adapter = createSupabaseAdapter({ url, serviceRoleKey: SECRET_KEY, fetchImpl });

  const data = await adapter.readAll();
  assert.equal(data.meta.source, 'supabase');
  assert.ok(seen.length > 0);
  for (const call of seen) {
    assert.equal(call.headers.apikey, SECRET_KEY);
    assert.equal(call.headers.authorization, undefined, `${call.url} must not carry a bearer token`);
  }
});

test('the photograph store uploads with a new secret key', async () => {
  const { seen, fetchImpl } = captureFetch((...args) => globalThis.fetch(...args));
  const store = createSupabaseMediaStore({
    url,
    serviceRoleKey: SECRET_KEY,
    bucket: 'family-media',
    fetchImpl,
  });

  const item = await store.add({ filename: 'founder.jpg', mimeType: 'image/jpeg', data: JPEG, caption: 'Moti Upadhyay' });
  assert.match(item.file, /\.jpg$/);

  const upload = seen.find((call) => call.url.includes('/storage/v1/object/'));
  assert.ok(upload, 'the photograph went to Storage');
  assert.equal(upload.headers.apikey, SECRET_KEY);
  assert.equal(upload.headers.authorization, undefined, 'a bearer token would make the upload 401');

  // And it reads back through the site, still without a bearer token.
  const served = await store.readFile(item.file);
  assert.deepEqual([...served.body], [...JPEG]);
});

test('an opaque key sent as a bearer token is refused, which is why the rule exists', async () => {
  // The stand-in behaves like the real gateway here: it tries to read the bearer
  // value as a JWT. This is the bug that broke the live site; keep it caught.
  const response = await fetch(`${url}/rest/v1/people?select=*`, {
    headers: { apikey: SECRET_KEY, authorization: `Bearer ${SECRET_KEY}` },
  });
  assert.equal(response.status, 401);
  assert.match((await response.json()).message, /Invalid JWT/);
});
