/**
 * The family album in Supabase Storage.
 *
 * The gallery was the last thing a deploy still erased, and the point of these
 * tests is that the bytes really leave the server: stored in a bucket, listed
 * from a table, streamed back through /media/<name>, and refused when they are
 * not the kind of file the gallery can show.
 */
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { createSupabaseMediaStore } from '../src/server/mediaSupabase.js';
import { createFakeSupabase, FAKE_SERVICE_KEY } from './fakeSupabase.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const sql = fs.readFileSync(path.join(ROOT, 'docs/supabase-schema.sql'), 'utf8');

/** The smallest thing a browser would still treat as a JPEG. */
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9]);

const fake = createFakeSupabase();
let store;
let url;

before(async () => {
  url = await fake.start();
  store = createSupabaseMediaStore({
    url,
    serviceRoleKey: FAKE_SERVICE_KEY,
    bucket: 'family-media',
    maxBytes: 1024 * 1024,
    maxItems: 3,
  });
});

after(async () => {
  await fake.stop();
});

test('the schema creates the album table and a private bucket', () => {
  assert.match(sql, /create table if not exists public\.media_items/);
  assert.match(sql, /alter table public\.media_items enable row level security/);
  assert.match(sql, /revoke all on public\.media_items from anon, authenticated/);
  // The bucket must not be public: the site serves the bytes itself.
  assert.match(sql, /insert into storage\.buckets[\s\S]*family-media[\s\S]*false/);
});

test('a photograph is stored in the bucket and listed from the table', async () => {
  const item = await store.add({ filename: 'founder.jpg', mimeType: 'image/jpeg', data: JPEG, caption: 'Moti Upadhyay', year: '1950' });

  assert.match(item.id, /^[a-z0-9]{12}$/);
  assert.match(item.file, /\.jpg$/);
  assert.equal(item.kind, 'photo');
  assert.equal(item.caption, 'Moti Upadhyay', 'the caption is kept');
  assert.equal(item.year, '1950');

  // The bytes are in the bucket, byte for byte.
  const stored = fake.state.objects.get(item.file);
  assert.ok(stored, 'the photograph left the server');
  assert.deepEqual([...stored.body], [...JPEG], 'and arrived unchanged');
  assert.equal(stored.contentType, 'image/jpeg');

  // And the album knows about it.
  assert.equal(fake.state.media_items.length, 1);
  assert.equal(fake.state.media_items[0].file, item.file);

  const listed = await store.list();
  assert.equal(listed.length, 1);
  assert.equal(listed[0].caption, 'Moti Upadhyay');
});

test('the gallery streams the bytes back through the site, not the bucket', async () => {
  const [item] = await store.list();

  assert.equal(await store.pathFor(item.file), null, 'there is no file on this disk to send');

  const served = await store.readFile(item.file);
  assert.ok(served, 'the file is served from storage');
  assert.equal(served.contentType, 'image/jpeg');
  assert.deepEqual([...served.body], [...JPEG]);
});

test('a file the album does not list is not served, whatever the name looks like', async () => {
  assert.equal(await store.readFile('abcdef123456.jpg'), null, 'not in the album');
  assert.equal(await store.readFile('../manifest.json'), null, 'not a photo name at all');
  assert.equal(await store.readFile('abcdef123456.txt'), null, 'not a servable type');
});

test('only photos and video are accepted, and an oversized file never reaches storage', async () => {
  await assert.rejects(
    () => store.add({ filename: 'notes.pdf', mimeType: 'application/pdf', data: JPEG }),
    /Only JPG, PNG, WebP and GIF photos, or MP4 and WebM video/,
  );

  const big = Buffer.alloc(1024 * 1024 + 1, 1);
  await assert.rejects(() => store.add({ filename: 'huge.jpg', mimeType: 'image/jpeg', data: big }), /the limit is 1 MB/);

  assert.equal(fake.state.objects.size, 1, 'nothing extra was stored');
});

test('the album refuses more than the configured number of items', async () => {
  await store.add({ filename: 'second.png', mimeType: 'image/png', data: JPEG });
  await store.add({ filename: 'third.webp', mimeType: 'image/webp', data: JPEG });

  await assert.rejects(
    () => store.add({ filename: 'fourth.jpg', mimeType: 'image/jpeg', data: JPEG }),
    /The album is full \(3 items\)/,
  );
});

test('removing an item deletes the row and the bytes', async () => {
  const [first] = await store.list();
  const file = first.file;
  assert.ok(fake.state.objects.has(file));

  const removed = await store.remove(first.id);
  assert.equal(removed.file, file);

  assert.equal(fake.state.media_items.length, 2, 'the album no longer lists it');
  assert.equal(fake.state.objects.has(file), false, 'and the bytes are gone');

  await assert.rejects(() => store.remove(first.id), /no longer in the gallery/);
});

test('a missing bucket explains exactly what to create', async () => {
  fake.state.mode = 'no-bucket';
  await assert.rejects(() => store.add({ filename: 'x.jpg', mimeType: 'image/jpeg', data: JPEG }), (error) => {
    assert.match(error.message, /bucket "family-media" does not exist/);
    assert.match(error.message, /Storage → New bucket/);
    return true;
  });
  fake.state.mode = 'ok';
});

test('a paused project does not tell the family their photographs are gone', async () => {
  fake.state.mode = 'paused';
  await assert.rejects(() => store.list(), /paused[\s\S]*photographs are still there/);
  fake.state.mode = 'ok';
});
