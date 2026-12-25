/**
 * The administrator's editable page text.
 *
 * The point of these tests is the promise made to a non-technical owner: change
 * a heading and it appears for everyone, immediately, without a redeploy — and
 * nothing they can type breaks the page, blanks it, or survives a deploy in a
 * place that gets wiped.
 */
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  createContentStore,
  effectiveValues,
  validateContent,
  ContentError,
} from '../src/server/content.js';
import { CONTENT_DEFAULTS, CONTENT_GROUPS, CONTENT_KEYS } from '../web/js/content-defaults.js';
import { createFakeSupabase, FAKE_SERVICE_KEY } from './fakeSupabase.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'family-content-'));

const fake = createFakeSupabase();
let supabaseUrl;

before(async () => {
  supabaseUrl = await fake.start();
});

after(async () => {
  await fake.stop();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('every editable field has a built-in default, and vice versa', () => {
  for (const key of CONTENT_KEYS) {
    assert.ok(key in CONTENT_DEFAULTS, `${key} has a default`);
  }
  for (const key of Object.keys(CONTENT_DEFAULTS)) {
    assert.ok(CONTENT_KEYS.includes(key), `${key} is offered in the editor`);
  }
  // The ticker is the one thing that must never be blank: it is a legal-ish
  // notice shown on every page.
  assert.match(CONTENT_DEFAULTS['ticker.en'], /family/i);
  assert.ok(CONTENT_DEFAULTS['ticker.hi'].length > 20, 'the Hindi notice has real text');
});

test('each field is labelled for a person, not for a programmer', () => {
  for (const group of CONTENT_GROUPS) {
    assert.ok(group.title, 'the group has a title');
    for (const field of group.fields) {
      assert.match(field.label, /[a-z]/i);
      assert.ok(!/^[a-z.]+$/.test(field.label), `${field.key} is labelled in words`);
      assert.ok(field.maxLength > 0);
    }
  }
});

test('a value is cleaned, and anything the site does not read is refused', () => {
  assert.deepEqual(validateContent({ 'gallery.title': '  Our family  ' }), { 'gallery.title': 'Our family' });
  assert.equal(validateContent({ 'ticker.en': 'line one\r\nline two' })['ticker.en'], 'line one\nline two');

  assert.throws(() => validateContent({ 'gallery.titel': 'typo' }), ContentError);
  assert.throws(() => validateContent({ 'gallery.title': 42 }), /must be text/);
  assert.throws(() => validateContent({}), /nothing to save/i);
  assert.throws(() => validateContent(null), /object of key and value/);
  assert.throws(() => validateContent({ 'ticker.hi': 'x'.repeat(601) }), /limit/);
});

test('blank means "the built-in wording", never an empty page', () => {
  const values = effectiveValues({ 'gallery.title': '', 'gallery.eyebrow': '  ', 'tree.title': 'Our vansh' });
  assert.equal(values['gallery.title'], CONTENT_DEFAULTS['gallery.title']);
  assert.equal(values['gallery.eyebrow'], CONTENT_DEFAULTS['gallery.eyebrow']);
  assert.equal(values['tree.title'], 'Our vansh');
});

test('the text is kept in Supabase, where a deploy cannot reach it', async () => {
  const store = createContentStore({ url: supabaseUrl, serviceRoleKey: FAKE_SERVICE_KEY });
  assert.equal(store.backend, 'supabase');

  const before = await store.read({ fresh: true });
  assert.equal(before.values['gallery.title'], CONTENT_DEFAULTS['gallery.title'], 'nothing edited yet');

  await store.save({ 'gallery.title': 'The Upadhyay vansh in pictures' });
  const after = await store.read({ fresh: true });
  assert.equal(after.values['gallery.title'], 'The Upadhyay vansh in pictures');
  assert.equal(fake.state.site_content.length, 1, 'one row per field');

  // Saving the same field again edits that row rather than adding another.
  await store.save({ 'gallery.title': 'The Upadhyay family in pictures' });
  assert.equal(fake.state.site_content.length, 1, 'still one row');
  assert.equal((await store.read({ fresh: true })).values['gallery.title'], 'The Upadhyay family in pictures');
});

test('emptying a field restores the built-in wording', async () => {
  const store = createContentStore({ url: supabaseUrl, serviceRoleKey: FAKE_SERVICE_KEY });
  await store.save({ 'tree.title': 'Our family tree' });
  assert.equal((await store.read({ fresh: true })).values['tree.title'], 'Our family tree');

  await store.save({ 'tree.title': '' });
  const restored = await store.read({ fresh: true });
  assert.equal(restored.values['tree.title'], CONTENT_DEFAULTS['tree.title']);
  assert.equal('tree.title' in restored.overrides, false, 'nothing is stored as an override');
});

test('a deployment without Supabase keeps the text in a file, as before', async () => {
  const file = path.join(tmpDir, 'content.json');
  const store = createContentStore({ file });
  assert.equal(store.backend, 'file');

  const empty = await store.read();
  assert.equal(empty.values['members.title'], CONTENT_DEFAULTS['members.title']);

  await store.save({ 'members.title': 'Our people' });
  assert.equal((await store.read({ fresh: true })).values['members.title'], 'Our people');

  // A second store over the same file sees the saved value: it is on disk, not
  // in a variable that dies with the process.
  const reopened = createContentStore({ file });
  assert.equal((await reopened.read()).values['members.title'], 'Our people');
});

test('an unreachable database falls back to the built-in wording instead of blanking the site', async () => {
  const store = createContentStore({ url: 'http://127.0.0.1:1', serviceRoleKey: FAKE_SERVICE_KEY });
  const state = await store.read();
  assert.equal(state.degraded, true);
  assert.equal(state.values['gallery.title'], CONTENT_DEFAULTS['gallery.title']);
});

test('every page that shows editable text reads it from this module', () => {
  // A field offered in the editor but never read by a page is a lie, and the
  // reverse (a page with hardcoded words) is what this change set out to fix.
  const pageFor = {
    gallery: ['gallery.eyebrow', 'gallery.title', 'gallery.lede'],
    tree: ['tree.eyebrow', 'tree.title', 'tree.hint'],
    members: ['members.eyebrow', 'members.title', 'members.description'],
    history: ['history.eyebrow', 'history.title', 'history.description'],
    update: ['update.eyebrow', 'update.title', 'update.note'],
  };

  for (const [page, keys] of Object.entries(pageFor)) {
    const source = fs.readFileSync(path.join(ROOT, 'web/js/pages', `${page}.js`), 'utf8');
    for (const key of keys) {
      // The call may be wrapped over several lines, so allow whitespace after
      // the parenthesis.
      assert.match(source, new RegExp(`content\\(\\s*'${key.replace('.', '\\.')}'`), `${page}.js reads ${key}`);
    }
  }

  const app = fs.readFileSync(path.join(ROOT, 'web/js/content.js'), 'utf8');
  assert.match(app, /content\('ticker\.en'/, 'the notice is editable');
  assert.match(app, /content\('ticker\.hi'/, 'the Hindi notice is editable');
});
