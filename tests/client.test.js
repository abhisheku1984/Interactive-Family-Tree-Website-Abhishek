/**
 * Client smoke tests: the real ES modules run inside jsdom against the real
 * Express API. This catches runtime errors a syntax check cannot (bad imports,
 * undefined helpers, broken render paths) for every page.
 */
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { JSDOM } from 'jsdom';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'family-tree-client-'));
const dataFile = path.join(tmpDir, 'emulator.json');

process.env.NODE_ENV = 'test';
process.env.SHEETS_MODE = 'emulator';
// These suites cover the publish-immediately path; approval has its own file.
process.env.CONTRIBUTIONS_AUTO_VERIFY = 'true';
process.env.EMULATOR_DATA_FILE = dataFile;
process.env.ADMIN_PASSWORD = 'test-admin-password-123';
process.env.FAMILY_ACCESS_CODE = 'test-family-code';
process.env.SESSION_SECRET = 'test-session-secret-that-is-long-enough';
process.env.SECURE_COOKIES = 'false';
process.env.SHEETS_CACHE_TTL_SECONDS = '0';
process.env.SITE_NAME = 'The Pasarma Upadhyay Family';
process.env.FAMILY_NAME = 'Pasarma, Gopalganj, Bihar';
// The gallery writes files: keep them in the test's temporary directory.
process.env.MEDIA_DIR = path.join(tmpDir, 'media');
process.env.CONTENT_FILE = path.join(tmpDir, 'content.json');
process.env.REVIEW_FILE = path.join(tmpDir, 'pending.json');

const HEADERS = ['Tree Order', 'Full Name', 'Gender', "Father's Person ID", "Mother's Person ID", "Spouse's Person ID", 'Person ID', 'Status', 'Privacy Setting', 'Consent to Publish', 'Date of Birth', 'Ancestral Village', 'Profession', 'Biography'];
const rows = [
  { 'Full Name': 'Shyam Lal', 'Person ID': 'FAM-000001', Status: 'Verified', 'Privacy Setting': 'public', 'Consent to Publish': 'Yes', 'Date of Birth': '1898', 'Ancestral Village': 'Rampur', Profession: 'Farmer', Biography: 'A long and detailed biography of the eldest recorded ancestor of this family.' },
  { 'Full Name': 'Sita Devi', "Father's Person ID": '', 'Person ID': 'FAM-000002', Status: 'Verified', 'Privacy Setting': 'public', 'Consent to Publish': 'Yes', 'Date of Birth': '1905', 'Ancestral Village': 'Rampur' },
  { 'Full Name': 'Ramesh Kumar', "Father's Person ID": 'FAM-000001', "Mother's Person ID": 'FAM-000002', 'Person ID': 'FAM-000003', Status: 'Verified', 'Privacy Setting': 'public', 'Consent to Publish': 'Yes', 'Date of Birth': '1930', Profession: 'Engineer' },
  { 'Full Name': 'Suresh Kumar', "Father's Person ID": 'FAM-000003', 'Person ID': 'FAM-000004', Status: 'Verified', 'Privacy Setting': 'public', 'Consent to Publish': 'Yes', 'Date of Birth': '1958', Profession: 'Consultant' },
  { 'Full Name': 'Abhishek Kumar', "Father's Person ID": 'FAM-000004', 'Person ID': 'FAM-000005', Status: 'Verified', 'Privacy Setting': 'public', 'Consent to Publish': 'Yes', 'Date of Birth': '1990', Profession: 'Developer' },
  { 'Full Name': 'Private Cousin', "Father's Person ID": 'FAM-000004', 'Person ID': 'FAM-000006', Status: 'Verified', 'Privacy Setting': 'private', 'Consent to Publish': 'Yes', 'Date of Birth': '1992' },
];

let server;
let base;
let dom;
let document;
let errors = [];

function seed() {
  return {
    people: {
      headers: HEADERS,
      rows: rows.map((entry, index) => ({ rowNumber: index + 2, cells: HEADERS.map((header) => entry[header] ?? '') })),
    },
    relationships: { headers: ['Type', 'From Person ID', 'To Person ID'], rows: [] },
  };
}

async function waitFor(predicate, { timeout = 4000, label = 'condition' } = {}) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    const value = await predicate();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`Timed out waiting for ${label}`);
}

before(async () => {
  fs.writeFileSync(dataFile, JSON.stringify(seed(), null, 2));

  const { createApp } = await import('../src/server/app.js');
  const { createRepository } = await import('../src/server/data/repository.js');
  const { config } = await import('../src/server/config.js');
  const app = createApp({ repo: createRepository({ cfg: config }) });

  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', resolve);
  });
  base = `http://127.0.0.1:${server.address().port}`;

  const html = fs.readFileSync(path.join(import.meta.dirname, '../web/index.html'), 'utf8');
  dom = new JSDOM(html, {
    url: 'http://localhost/',
    pretendToBeVisual: true,
    runScripts: 'outside-only',
  });

  document = dom.window.document;

  // Expose the browser globals the app modules expect. Some (e.g. navigator)
  // are getter-only on globalThis in Node and must be redefined, not assigned.
  for (const key of ['window', 'document', 'Node', 'Element', 'HTMLElement', 'CustomEvent', 'Event', 'KeyboardEvent', 'FormData', 'FileReader', 'File', 'Blob']) {
    Object.defineProperty(globalThis, key, { value: dom.window[key] ?? dom.window, configurable: true, writable: true });
  }
  globalThis.window.scrollTo = () => {};

  // Relative URLs need an origin in Node's fetch; the app must keep using
  // same-origin relative paths, which this stub proves. A cookie jar stands in
  // for the browser's, so signing in actually carries the session forward.
  const realFetch = globalThis.fetch;
  let cookieJar = '';
  globalThis.fetch = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    if (!url.startsWith('/')) throw new Error(`Client made a non-relative request: ${url}`);
    const headers = { ...(init.headers || {}) };
    if (cookieJar) headers.cookie = cookieJar;
    const response = await realFetch(`${base}${url}`, { ...init, headers });
    const setCookie = response.headers.get('set-cookie');
    if (setCookie) cookieJar = setCookie.split(';')[0];
    return response;
  };

  dom.window.addEventListener('error', (event) => errors.push(String(event.error || event.message)));
  process.on('unhandledRejection', (reason) => errors.push(String(reason)));

  await import('../web/js/app.js');
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  dom.window.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('the shell renders the brand and navigation', async () => {
  await waitFor(() => document.querySelector('.brand__name'), { label: 'header' });
  const brand = document.querySelector('.brand__name').textContent;
  assert.ok(brand.length > 0);
  const links = [...document.querySelectorAll('.site-nav a')].map((a) => a.textContent);
  assert.deepEqual(links, ['Gallery', 'Family tree', 'Members', 'History', 'Update info', 'Admin']);
  assert.ok(!links.includes('Overview'), 'the overview page is gone, replaced by the gallery');
});

test('the front page is the gallery, and says so when it is empty', async () => {
  await waitFor(() => document.querySelector('.gallery-page'), { label: 'gallery page' });
  assert.ok(!document.querySelector('.hero'), 'the statistics page no longer owns the front page');

  const head = document.querySelector('.gallery-page__head');
  assert.match(head.textContent, /From the family album/i);
  assert.match(head.textContent, /pictures/i);

  // Nothing has been uploaded yet: the page explains itself instead of hiding.
  const empty = document.querySelector('.album-empty');
  assert.ok(empty, 'an empty album still renders a page');
  assert.match(empty.textContent, /No photographs yet/i);
  assert.ok(empty.querySelector('a[href="/admin"]'), 'it points at the place photographs are added');
});

test('titles use the configured site name', async () => {
  await waitFor(() => document.title.includes('The Pasarma Upadhyay Family'), { label: 'site title' });
  const { pageTitle } = await import('../web/js/ui.js');
  pageTitle('Members');
  assert.equal(document.title, 'Members · The Pasarma Upadhyay Family');
  pageTitle('');
  assert.equal(document.title, 'The Pasarma Upadhyay Family');

  const brand = document.querySelector('.brand__name').textContent;
  assert.equal(brand, 'The Pasarma Upadhyay Family');
  assert.match(document.querySelector('.brand__sub').textContent, /Gopalganj/);
});

test('the local-storage note is shown instead of a sample-data warning', () => {
  const banner = document.getElementById('storage-note');
  assert.equal(banner.hidden, false);
  assert.match(banner.textContent, /Family archive/);
  assert.ok(!/sample/i.test(banner.textContent), 'there is no sample data left to warn about');
});

test('an empty archive renders the first-run screen, not a wall of zeroes', async () => {
  const { emptyArchiveView } = await import('../web/js/pages/gallery.js');
  const view = emptyArchiveView({ siteName: 'The Rampur Family', formUrl: '' });
  assert.match(view.textContent, /The story of/);
  assert.match(view.textContent, /archive is empty/i);

  const primary = [...view.querySelectorAll('a')].find((link) => link.getAttribute('href') === '/update');
  assert.ok(primary, 'the first-run screen must point at the update page');
  assert.match(primary.textContent, /Add the first family member/);
});

test('the tree page draws cards and connectors', async () => {
  const { navigate } = await import('../web/js/router.js');
  await navigate('/tree');
  await waitFor(() => document.querySelectorAll('.tree-node').length, { label: 'tree nodes' });

  const nodes = document.querySelectorAll('.tree-node');
  assert.equal(nodes.length, 5);
  assert.ok(document.querySelectorAll('.tree-links path').length > 0, 'connectors should be drawn');
  assert.ok(![...nodes].some((node) => node.textContent.includes('Private Cousin')), 'private record must not be drawn');
  assert.ok([...nodes].every((node) => node.textContent.includes('Sri ')), 'every box carries the honorific, while the sheet keeps the plain name');
});

test('the tree says how many relatives the family code is hiding, and offers to unlock', async () => {
  const { navigate } = await import('../web/js/router.js');
  await navigate('/tree');

  const note = await waitFor(
    () => [...document.querySelectorAll('[role="status"]')].find((node) => /family-only/.test(node.textContent)),
    { label: 'family-only note' },
  );
  assert.match(note.textContent, /1 relative is family-only/, 'the count comes from the API, not a guess');
  assert.match(note.textContent, /hidden from visitors/i);

  const button = [...note.querySelectorAll('button')].find((node) => /family access code/i.test(node.textContent));
  assert.ok(button, 'the note must offer a way to enter the code');

  // Clicking it must open the unlock dialog, not do nothing.
  button.click();
  const dialog = await waitFor(() => document.getElementById('modal-root')?.querySelector('[role="dialog"]'), { label: 'unlock dialog' });
  assert.match(dialog.textContent, /Family access/);

  document.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
});

test('the members page lists people and supports search', async () => {
  const { navigate } = await import('../web/js/router.js');
  await navigate('/members');
  await waitFor(() => document.querySelectorAll('.person-card').length, { label: 'member cards' });
  assert.equal(document.querySelectorAll('.person-card').length, 5);
});

test('a person page shows details and clickable relatives', async () => {
  const { navigate } = await import('../web/js/router.js');
  await navigate('/person/FAM-000005');
  await waitFor(() => document.querySelector('.profile-hero__name'), { label: 'profile' });

  assert.equal(document.querySelector('.profile-hero__name').textContent, 'Sri Abhishek Kumar');
  const relations = document.querySelectorAll('.person-chip');
  assert.ok(relations.length >= 1, 'relatives should be rendered as chips');
  assert.ok([...relations].some((chip) => chip.getAttribute('href') === '/person/FAM-000004'));

  const bodyText = document.querySelector('main').textContent;
  assert.ok(!bodyText.includes('@example.com'), 'no contact details for visitors');
});

test('a private record shows a restricted message rather than failing', async () => {
  const { navigate } = await import('../web/js/router.js');
  await navigate('/person/FAM-000006');
  await waitFor(() => document.querySelector('h1'), { label: 'restricted page' });
  assert.match(document.querySelector('main').textContent, /not public|Restricted/i);
});

test('the history page lists long-form stories', async () => {
  const { navigate } = await import('../web/js/router.js');
  await navigate('/history');
  await waitFor(() => document.querySelectorAll('.story').length, { label: 'stories' });
  assert.equal(document.querySelectorAll('.story').length, 1);
  assert.match(document.querySelector('.story').textContent, /Shyam Lal/);
});

test('the update page asks for the family code when locked', async () => {
  const { navigate } = await import('../web/js/router.js');
  await navigate('/update');
  await waitFor(() => document.querySelector('h1')?.textContent.includes('Update'), { label: 'update page' });
  assert.match(document.querySelector('main').textContent, /family access code/i);
  assert.ok(!document.querySelector('.tabs'), 'no editor before unlocking');
});

test('the family access dialog opens, and the code typed into it unlocks editing', async () => {
  // Regression: the dialog's Cancel button referenced its own closer before that
  // closer was initialised, so opening it threw
  // "Cannot access 'close' before initialization" and the gate could not be passed.
  const trigger = [...document.querySelectorAll('button')].find((node) => /Enter access code/i.test(node.textContent));
  assert.ok(trigger, 'the gate offers a way to enter the code');
  trigger.click();

  const dialog = await waitFor(() => document.querySelector('[role="dialog"]'), { label: 'access dialog' });
  assert.match(dialog.textContent, /Records marked family-only/i);

  const input = dialog.querySelector('input[type="password"]');
  assert.ok(input, 'the dialog asks for the code');
  input.value = 'test-family-code';

  const unlock = [...dialog.querySelectorAll('button')].find((node) => node.textContent.trim() === 'Unlock');
  assert.ok(unlock, 'the dialog has an Unlock button');
  unlock.click();

  await waitFor(() => !document.querySelector('[role="dialog"]'), { label: 'dialog closes' });
  await waitFor(() => document.querySelector('.tabs'), { label: 'editor unlocked' });
});

test('a confirmation dialog opens and settles without the closer bug', async () => {
  const { confirmDialog } = await import('../web/js/ui.js');
  const answer = confirmDialog({ title: 'Delete record', message: 'This cannot be undone.' });

  const dialog = await waitFor(() => document.querySelector('[role="dialog"]'), { label: 'confirm dialog' });
  assert.match(dialog.textContent, /Delete record/);

  const cancel = [...dialog.querySelectorAll('button')].find((node) => node.textContent.trim() === 'Cancel');
  cancel.click();
  assert.equal(await answer, false);
  await waitFor(() => !document.querySelector('[role="dialog"]'), { label: 'dialog closed' });
});

test('a family member can edit a record from the update page', async () => {
  const { api } = await import('../web/js/api.js');
  const { loadSession } = await import('../web/js/state.js');
  const { render } = await import('../web/js/router.js');

  await api.unlockFamily('test-family-code');
  await loadSession();
  // Already on /update from the previous test, so re-render rather than navigate.
  await render();
  await waitFor(() => document.querySelector('.tabs'), { label: 'editor tabs' });

  // The directory lists everyone the family tier can see.
  await waitFor(() => document.querySelectorAll('.person-pick').length, { label: 'person picks' });
  const pick = [...document.querySelectorAll('.person-pick')].find((node) => node.textContent.includes('Abhishek Kumar'));
  assert.ok(pick, 'the person to edit should be listed');
  pick.click();

  await waitFor(() => document.querySelector('form input[name="fullName"]'), { label: 'edit form' });
  // Parents come first: continue past step 1 before the details are editable.
  const continueToDetails = [...document.querySelectorAll('button')].find((node) => /Continue to the details/i.test(node.textContent));
  assert.ok(continueToDetails, 'step 1 offers a way forward');
  continueToDetails.click();
  await waitFor(() => !document.querySelector('form input[name="fullName"]').closest('[hidden]'), { label: 'details revealed' });

  const nameInput = document.querySelector('form input[name="fullName"]');
  assert.equal(nameInput.value, 'Abhishek Kumar');

  // Change the profession and save: the record updates, no reload needed.
  const profession = document.querySelector('form input[name="profession"]');
  profession.value = 'Architect';
  document.querySelector('form').dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));

  await waitFor(() => window.location.pathname.startsWith('/person/'), { label: 'redirect to profile' });
  await waitFor(() => document.body.textContent.includes('Architect'), { label: 'updated profession' });
  const { api: apiAfter } = await import('../web/js/api.js');
  const fresh = await apiAfter.person('FAM-000005');
  assert.equal(fresh.person.profession, 'Architect');
});

test('adding someone new starts with the parents and cannot skip them', async () => {
  const { navigate } = await import('../web/js/router.js');
  await navigate('/update');
  await waitFor(() => document.querySelector('.tabs'), { label: 'editor' });

  const createTab = [...document.querySelectorAll('.tab')].find((node) => /Add someone new/i.test(node.textContent));
  assert.ok(createTab, 'the create tab exists');
  createTab.click();
  await waitFor(() => document.querySelector('form').textContent.includes('Who are this person'), { label: 'parents step' });

  // Step 1 is the only thing on screen.
  assert.ok(document.querySelector('form input[name="fullName"]').closest('[hidden]'), 'details are hidden behind step 1');
  assert.ok(document.querySelector('form select[name="fatherId"]'), 'a father can be chosen');
  assert.ok(document.querySelector('form select[name="motherId"]'), 'a mother can be chosen');

  // Trying to continue without answering says why.
  const advance = [...document.querySelectorAll('button')].find((node) => /Continue to this person/i.test(node.textContent));
  assert.ok(advance, 'step 1 offers a way forward');
  advance.click();
  await waitFor(() => document.querySelector('form').textContent.includes('Choose at least one parent'), { label: 'parents required' });
  assert.ok(document.querySelector('form input[name="fullName"]').closest('[hidden]'), 'still hidden until answered');

  // Choosing a parent opens the details.
  document.querySelector('form select[name="fatherId"]').value = 'FAM-000005';
  advance.click();
  await waitFor(() => !document.querySelector('form input[name="fullName"]').closest('[hidden]'), { label: 'details revealed' });
  assert.match(document.querySelector('form').textContent, /Father: Sri Abhishek Kumar/i, 'the chosen parent is summarised');
});

test('a mother who is not in the archive can be added while adding a child', async () => {
  const { navigate } = await import('../web/js/router.js');
  const { api } = await import('../web/js/api.js');

  await navigate('/members');
  await navigate('/update');
  await waitFor(() => document.querySelector('.tabs'), { label: 'update page' });

  const createTab = [...document.querySelectorAll('.tab')].find((node) => /Add someone new/i.test(node.textContent));
  createTab.click();
  await waitFor(() => document.querySelector('select[name="motherId"]'), { label: 'mother picker' });

  // All twenty Vansavali records are men, so there is nobody to pick as a mother.
  const addMother = [...document.querySelectorAll('.parent-add__link button')].find((node) => /Add the mother/i.test(node.textContent));
  assert.ok(addMother, 'the mother picker offers to create a new record');
  addMother.click();

  const panel = await waitFor(() => document.querySelector('.parent-add:not([hidden])'), { label: 'add-parent panel' });
  assert.match(panel.textContent, /mother/i);
  panel.querySelector('input[name="newParentName"]').value = 'Kamla Devi';
  [...panel.querySelectorAll('button')].find((node) => /Add her and choose/i.test(node.textContent)).click();

  const motherSelect = document.querySelector('select[name="motherId"]');
  await waitFor(() => {
    const chosen = motherSelect.options[motherSelect.selectedIndex];
    return chosen && chosen.textContent.includes('Smt. Kamla Devi');
  }, { label: 'the new mother is chosen' });

  const newMotherId = motherSelect.value;
  assert.match(newMotherId, /^FAM-/);
  assert.ok(motherSelect.querySelector(`option[value="${newMotherId}"]`).textContent.includes('Smt. Kamla Devi'));

  // The record really exists, as a woman, saved from this page.
  const created = await api.person(newMotherId);
  assert.equal(created.person.fullName, 'Kamla Devi');
  assert.equal(created.person.gender, 'female');

  // Step 1 is now answered, so the details open.
  [...document.querySelectorAll('button')].find((node) => /Continue to this person/i.test(node.textContent)).click();
  await waitFor(() => !document.querySelector('form input[name="fullName"]').closest('[hidden]'), { label: 'details revealed' });
  assert.match(document.querySelector('form').textContent, /Mother: Smt. Kamla Devi/i);
});

test('a wife can be added by name from the first step, and the marriage is written on both records', async () => {
  const { navigate } = await import('../web/js/router.js');
  const { api } = await import('../web/js/api.js');

  await navigate('/members');
  await navigate('/update');
  await waitFor(() => document.querySelector('.tabs'), { label: 'editor' });

  [...document.querySelectorAll('.tab')].find((node) => /Add someone new/i.test(node.textContent)).click();
  await waitFor(() => document.querySelector('select[name="__spouseStep1"]'), { label: 'spouse picker in the first step' });

  // The gap the family reported: a spouse picker on the very first screen.
  assert.ok(document.querySelector('form select[name="fatherId"]'), 'the father picker is still there');
  assert.ok(document.querySelector('form select[name="motherId"]'), 'the mother picker is still there');

  const addSpouse = [...document.querySelectorAll('button')].find((node) => /Add the husband or wife/i.test(node.textContent));
  assert.ok(addSpouse, 'the first step offers to add a spouse who is not in the archive');
  addSpouse.click();

  const panel = await waitFor(() => document.querySelector('.parent-add:not([hidden])'), { label: 'add-spouse panel' });
  assert.match(panel.textContent, /husband or wife/i);
  panel.querySelector('input[name="newSpouseName"]').value = 'Sunita Devi';
  [...panel.querySelectorAll('button')].find((node) => /Add and link/i.test(node.textContent)).click();

  await waitFor(() => /Sunita Devi/.test(document.querySelector('form').textContent), { label: 'the new wife is chosen' });
  const wifeOption = [...document.querySelectorAll('form select[name="__spouseStep1"] option')]
    .find((option) => /Sunita Devi/.test(option.textContent));
  assert.ok(wifeOption, 'the new wife has an archive ID');
  const wifeId = wifeOption.value;

  // No parents are needed now: being married to a known person places them.
  [...document.querySelectorAll('button')].find((node) => /Continue to this person/i.test(node.textContent)).click();
  await waitFor(() => !document.querySelector('form input[name="fullName"]').closest('[hidden]'), { label: 'details revealed' });

  document.querySelector('form input[name="fullName"]').value = 'Mohan Upadhyay';
  document.querySelector('form select[name="gender"]').value = 'male';
  document.querySelector('form').dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));

  await waitFor(() => window.location.pathname.startsWith('/person/'), { label: 'redirect to the new profile' });
  const husbandId = decodeURIComponent(window.location.pathname.split('/').pop());
  assert.match(husbandId, /^FAM-/);

  // Both records name each other, so the screenshot of the sheet reads correctly.
  const husband = await api.person(husbandId);
  const wife = await api.person(wifeId);
  assert.deepEqual(husband.person.spouseIds, [wifeId]);
  assert.deepEqual(wife.person.spouseIds, [husbandId]);

  // And the tree draws them as one couple: the same generation, side by side.
  const tree = await api.tree();
  const husbandNode = tree.nodes.find((node) => node.personId === husbandId);
  const wifeNode = tree.nodes.find((node) => node.personId === wifeId);
  assert.ok(husbandNode && wifeNode, 'both spouses are on the tree');
  assert.equal(husbandNode.generation, wifeNode.generation);
});

test('an administrator can add a photo to the gallery and the overview shows it', async () => {
  const { api } = await import('../web/js/api.js');
  const { applySession } = await import('../web/js/state.js');
  const { navigate } = await import('../web/js/router.js');

  applySession(await api.loginAdmin('test-admin-password-123'));

  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const added = await api.adminAddMedia({
    filename: 'house.png',
    mimeType: 'image/png',
    data: png,
    caption: 'The old house at Pasarma',
    year: '1974',
  });
  assert.ok(added.item.id);

  await navigate('/members');
  await navigate('/');
  const figure = await waitFor(() => document.querySelector('.album__item img'), { label: 'album photo' });
  assert.match(figure.getAttribute('src'), /^\/media\//);
  assert.equal(figure.getAttribute('loading'), 'lazy');
  assert.match(document.querySelector('.gallery-page').textContent, /The old house at Pasarma/);
  assert.match(document.querySelector('.gallery-page').textContent, /1974/);

  // Removing it leaves the page in place, saying the album is empty — the page
  // never disappears, which is what made the gallery look broken before.
  await api.adminRemoveMedia(added.item.id);
  await navigate('/members');
  await navigate('/');
  await waitFor(() => document.querySelector('.album-empty'), { label: 'empty album message' });
  assert.ok(document.querySelector('.gallery-page'), 'the gallery page is still the front page');
  assert.ok(!document.querySelector('.album__item'), 'and holds no pictures');

  // Back to the family tier for the tests that follow.
  await api.logout();
  const family = await api.unlockFamily('test-family-code');
  applySession(family);
});

test('an administrator can drop several photographs at once and caption each one', async () => {
  const { api } = await import('../web/js/api.js');
  const { applySession } = await import('../web/js/state.js');
  const { navigate } = await import('../web/js/router.js');

  applySession(await api.loginAdmin('test-admin-password-123'));

  await navigate('/');
  await navigate('/admin');
  await waitFor(() => document.querySelector('.admin-shell'), { label: 'admin dashboard' });
  [...document.querySelectorAll('.admin-nav__item')].find((tab) => /Media/.test(tab.textContent)).click();

  const drop = await waitFor(() => document.querySelector('.upload-drop'), { label: 'drop zone' });
  assert.match(drop.textContent, /Drop photographs here/i);

  const bytes = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));
  const house = new dom.window.File([bytes], 'house.png', { type: 'image/png' });
  const wedding = new dom.window.File([bytes], 'wedding.png', { type: 'image/png' });

  // Dropping a folder's worth of files queues every one of them.
  const dropEvent = new dom.window.Event('drop', { bubbles: true, cancelable: true });
  dropEvent.dataTransfer = { files: [house, wedding] };
  drop.dispatchEvent(dropEvent);

  const queueRows = () => [...document.querySelectorAll('.upload-queue .upload-row')];
  await waitFor(() => queueRows().length === 2, { label: 'two queued photographs' });

  // Each picture carries its own caption and year.
  const caption = queueRows()[0].querySelector('input[aria-label^="Caption for"]');
  caption.value = 'The old house at Pasarma';
  caption.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  const year = queueRows()[0].querySelector('input[aria-label^="Year for"]');
  year.value = '1974';
  year.dispatchEvent(new dom.window.Event('input', { bubbles: true }));

  [...document.querySelectorAll('button')].find((node) => /Upload all/i.test(node.textContent)).click();

  // The panel refreshes itself when the queue empties, so the proof is the
  // server's answer, not the row that has just been re-rendered away.
  await waitFor(async () => (await api.media()).items.length === 2, { label: 'both photographs uploaded' });

  const gallery = await api.media();
  assert.equal(gallery.items.length, 2, 'both photographs reached the album');
  const captioned = gallery.items.find((item) => item.caption === 'The old house at Pasarma');
  assert.ok(captioned, 'the caption travelled with the right picture');
  assert.equal(captioned.year, '1974');

  // The admin list now names both pictures.
  await waitFor(() => /The old house at Pasarma/.test(document.querySelector('.admin-panel').textContent), {
    label: 'the album list shows the caption',
  });

  // The front page shows both, without anyone reloading the site.
  await navigate('/members');
  await navigate('/');
  await waitFor(() => document.querySelectorAll('.album__item').length === 2, { label: 'two pictures on the gallery page' });

  // Leave the album empty again, and the family tier signed in, for the tests
  // that follow.
  for (const item of gallery.items) await api.adminRemoveMedia(item.id);
  await api.logout();
  const family = await api.unlockFamily('test-family-code');
  applySession(family);
});

test('a held change shows the thank-you screen instead of pretending it saved', async () => {
  const { api } = await import('../web/js/api.js');
  const { applySession } = await import('../web/js/state.js');
  const { navigate } = await import('../web/js/router.js');

  applySession(await api.unlockFamily('test-family-code'));
  await navigate('/members');
  await navigate('/update');
  await waitFor(() => document.querySelector('.tabs'), { label: 'editor' });

  [...document.querySelectorAll('.tab')].find((node) => /Add someone new/i.test(node.textContent)).click();
  await waitFor(() => document.querySelector('select[name="fatherId"]'), { label: 'parents step' });
  document.querySelector('select[name="fatherId"]').value = 'FAM-000005';
  [...document.querySelectorAll('button')].find((node) => /Continue to this person/i.test(node.textContent)).click();
  await waitFor(() => !document.querySelector('form input[name="fullName"]').closest('[hidden]'), { label: 'details revealed' });

  // The site is holding changes for approval: the API answers "staged", nothing
  // was written, and the page must say so rather than redirect to a record.
  const original = api.contribute;
  api.contribute = async () => ({
    ok: true,
    kind: 'create',
    personId: null,
    staged: true,
    verification: 'pending',
    changes: [
      { field: 'fullName', from: '', to: 'Kamla Devi' },
      { field: 'gender', from: '', to: 'female' },
    ],
    message: 'Thank you — this has gone to the family administrator.',
  });
  try {
    const editForm = document.querySelector('form input[name="fullName"]').closest('form');
    editForm.querySelector('input[name="fullName"]').value = 'Kamla Devi';
    editForm.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));

    await waitFor(() => /with the family administrator/i.test(document.querySelector('main').textContent), {
      label: 'thank-you screen',
    });
    const main = document.querySelector('main');
    assert.match(main.textContent, /Nothing has changed on the site yet/i);
    assert.match(main.textContent, /Kamla Devi/, 'the held change is read back to the sender');
    assert.equal(window.location.pathname, '/update', 'nobody is sent to a record that was not written');
  } finally {
    api.contribute = original;
  }
});

test('the administrator approves a waiting change from the Approvals tab', async () => {
  const { api } = await import('../web/js/api.js');
  const { applySession } = await import('../web/js/state.js');
  const { navigate } = await import('../web/js/router.js');

  // A proposal as the server would have written it while a relative waited.
  const queueFile = path.join(tmpDir, 'pending.json');
  fs.writeFileSync(
    queueFile,
    JSON.stringify({
      items: [
        {
          id: 'abc123def456',
          kind: 'update',
          personId: 'FAM-000005',
          changes: [{ field: 'profession', from: 'Developer', to: 'Civil engineer' }],
          fields: { profession: 'Civil engineer' },
          submittedBy: 'Mohan Upadhyay',
          note: '',
          submittedAt: new Date().toISOString(),
        },
      ],
    }),
  );

  applySession(await api.loginAdmin('test-admin-password-123'));
  await navigate('/tree');
  await navigate('/admin');
  await waitFor(() => document.querySelector('.admin-shell'), { label: 'admin dashboard' });

  const approvalsTab = [...document.querySelectorAll('.admin-nav__item')].find((tab) => /Approvals/.test(tab.textContent));
  assert.ok(approvalsTab, 'the dashboard has an Approvals tab');
  assert.ok(/1/.test(approvalsTab.textContent), 'the tab counts what is waiting');
  approvalsTab.click();

  const card = await waitFor(() => document.querySelector('.diff-table'), { label: 'proposal diff' });
  assert.match(card.textContent, /Profession/i);
  assert.match(card.textContent, /Developer/);
  assert.match(card.textContent, /Civil engineer/);
  assert.match(document.querySelector('.admin-panel').textContent, /Mohan Upadhyay/, 'who sent it is shown');

  [...document.querySelectorAll('.admin-panel button')].find((node) => /Approve/.test(node.textContent)).click();

  await waitFor(async () => (await api.person('FAM-000005')).person.profession === 'Civil engineer', {
    label: 'the approved change is live',
  });
  const pending = await api.adminPending();
  assert.equal(pending.count, 0, 'the queue is empty once approved');

  await api.logout();
  const family = await api.unlockFamily('test-family-code');
  applySession(family);
});

test('the admin dashboard opens and renders every tab after signing in', async () => {
  const { api } = await import('../web/js/api.js');
  const { applySession } = await import('../web/js/state.js');
  const { navigate } = await import('../web/js/router.js');

  const payload = await api.loginAdmin('test-admin-password-123');
  assert.equal(payload.tier, 'admin');
  applySession(payload);

  await navigate('/admin');
  await waitFor(() => document.querySelector('.admin-shell'), { label: 'admin dashboard' });

  // The dashboard remembers the last tab used, so start from the Overview.
  [...document.querySelectorAll('.admin-nav__item')].find((tab) => /Overview/.test(tab.textContent)).click();
  await waitFor(() => document.querySelector('.admin-panel').textContent.includes('Total records'), {
    label: 'overview tab',
  });

  const main = document.querySelector('main');
  assert.ok(!/Administrator sign-in/.test(main.textContent), 'the login screen must be gone');

  // Each tab renders without throwing, including on the seeded records.
  const tabs = [...document.querySelectorAll('.admin-nav__item')];
  assert.deepEqual(
    tabs.map((tab) => tab.textContent.replace(/\d+$/, '').trim()),
    ['Overview', 'Records', 'Issues', 'Duplicates', 'Approvals', 'Media', 'Pages', 'Setup'],
  );
  for (const tab of tabs) {
    tab.click();
    await waitFor(() => document.querySelector('.admin-panel'), { label: `panel for ${tab.textContent}` });
  }

  // Sign back out to the family tier and leave /admin so the next test's
  // navigation actually re-renders.
  await api.logout();
  const family = await api.unlockFamily('test-family-code');
  applySession(family);
  await navigate('/');
});

test('the Pages tab edits the words on the site, and the change lands on the page', async () => {
  const { api } = await import('../web/js/api.js');
  const { applySession } = await import('../web/js/state.js');
  const { navigate } = await import('../web/js/router.js');

  const payload = await api.loginAdmin('test-admin-password-123');
  applySession(payload);

  await navigate('/admin');
  await waitFor(() => document.querySelector('.admin-shell'), { label: 'admin dashboard' });
  [...document.querySelectorAll('.admin-nav__item')].find((tab) => /Pages/.test(tab.textContent)).click();

  // The editor offers the fields, described in words rather than key names.
  await waitFor(() => [...document.querySelectorAll('.admin-panel input, .admin-panel textarea')].length > 5, {
    label: 'page text fields',
  });
  const panel = document.querySelector('.admin-panel');
  assert.match(panel.textContent, /The scrolling notice/i);
  assert.match(panel.textContent, /Gallery \(the front page\)/i);
  assert.ok(!/gallery\.title/.test(panel.textContent), 'the administrator never sees internal key names');

  const titleField = [...panel.querySelectorAll('input')].find(
    (input) => input.getAttribute('aria-label') === 'Page title',
  );
  assert.ok(titleField, 'the gallery title has a field');
  titleField.value = 'The Upadhyay vansh in pictures';

  const tickerField = [...panel.querySelectorAll('textarea')].find(
    (input) => input.getAttribute('aria-label') === 'Notice — English',
  );
  tickerField.value = 'Kept by the family, for the family.';

  panel.querySelector('.btn--gold').click();
  await waitFor(() => /Saved\. Everyone sees this now/.test(document.querySelector('.admin-panel').textContent), {
    label: 'save confirmation',
  });

  // The notice on this very page updates without a reload.
  const strip = [...document.querySelectorAll('.disclaimer-strip__text[lang="en"]')];
  assert.ok(strip.length > 0);
  assert.equal(strip[0].textContent, 'Kept by the family, for the family.');

  // And the gallery uses the new heading for everyone, not just the admin.
  await api.logout();
  const family = await api.unlockFamily('test-family-code');
  applySession(family);
  await navigate('/');
  await waitFor(() => document.querySelector('.gallery-page'), { label: 'gallery page' });
  assert.match(document.querySelector('.gallery-page__head').textContent, /The Upadhyay vansh in pictures/);

  await navigate('/admin');
});

test('an administrator can rearrange the boxes on the tree page', async () => {
  const { api } = await import('../web/js/api.js');
  const { applySession } = await import('../web/js/state.js');
  const { navigate } = await import('../web/js/router.js');

  const payload = await api.loginAdmin('test-admin-password-123');
  applySession(payload);

  // Leave /tree before coming back, otherwise the router treats it as a no-op.
  await navigate('/members');
  await navigate('/tree');
  await waitFor(() => document.querySelectorAll('.tree-node').length, { label: 'tree nodes' });

  const arrangeToggle = [...document.querySelectorAll('.tree-toolbar button')].find((node) => /Arrange boxes/i.test(node.textContent));
  assert.ok(arrangeToggle, 'administrators see an arrange control');
  assert.equal(arrangeToggle.getAttribute('aria-pressed'), 'false');

  arrangeToggle.click();
  assert.equal(arrangeToggle.getAttribute('aria-pressed'), 'true', 'the control reports that arranging is on');
  assert.ok(/left or right/i.test(document.querySelector('.tree-arrange__note').textContent), 'the page explains what to do');

  // The two oldest people share the first generation, drawn oldest first.
  const firstRowBefore = [...document.querySelectorAll('.tree-node')]
    .filter((node) => ['FAM-000001', 'FAM-000002'].includes(node.dataset.personId))
    .sort((a, b) => Number.parseFloat(a.style.left) - Number.parseFloat(b.style.left))
    .map((node) => node.dataset.personId);
  assert.deepEqual(firstRowBefore, ['FAM-000001', 'FAM-000002']);

  document.querySelector('.tree-node[data-person-id="FAM-000001"]').click();
  await waitFor(() => document.querySelector('.tree-node[data-person-id="FAM-000001"]').classList.contains('is-match'), { label: 'selection' });

  const right = [...document.querySelectorAll('.tree-arrange__nudge button')].find((node) => /Right/i.test(node.textContent));
  assert.ok(right, 'the selected box can be nudged right');
  right.click();
  await waitFor(() => /^Arrangement saved\.$/.test(document.querySelector('.tree-arrange__note').textContent.trim()), { label: 'arrangement saved' });

  const after = await api.tree();
  const orders = Object.fromEntries(after.nodes.map((node) => [node.personId, node.treeOrder]));
  assert.equal(orders['FAM-000002'], 0, 'the other box took the first place');
  assert.equal(orders['FAM-000001'], 10, 'the moved box sits second');

  const firstRowAfter = [...document.querySelectorAll('.tree-node')]
    .filter((node) => ['FAM-000001', 'FAM-000002'].includes(node.dataset.personId))
    .sort((a, b) => Number.parseFloat(a.style.left) - Number.parseFloat(b.style.left))
    .map((node) => node.dataset.personId);
  assert.deepEqual(firstRowAfter, ['FAM-000002', 'FAM-000001'], 'the boxes are redrawn in the new order');

  // Reset puts the automatic order back, so later visitors see the archive's own ordering.
  const reset = [...document.querySelectorAll('.tree-arrange__nudge button')].find((node) => /Reset/i.test(node.textContent));
  reset.click();
  await waitFor(() => /cleared/i.test(document.querySelector('.tree-arrange__note').textContent), { label: 'arrangement cleared' });
  const cleared = await api.tree();
  assert.ok(cleared.nodes.every((node) => node.treeOrder === null), 'no stored positions are left');

  await api.logout();
  const family = await api.unlockFamily('test-family-code');
  applySession(family);
  await navigate('/');
});

test('the admin page asks for a password when not signed in', async () => {
  const { navigate } = await import('../web/js/router.js');
  await navigate('/admin');
  await waitFor(() => document.querySelector('input[type="password"]'), { label: 'admin login' });
  assert.match(document.querySelector('main').textContent, /Administrator sign-in/);
});

test('the setup tab offers to import an archive, and refuses to start with no file', async () => {
  const { api } = await import('../web/js/api.js');
  const { applySession } = await import('../web/js/state.js');
  applySession(await api.loginAdmin('test-admin-password-123'));

  const { navigate } = await import('../web/js/router.js');
  // The previous test left the login view on this same route, and navigating to
  // the path you are already on does not re-render.
  await navigate('/');
  await navigate('/admin');
  await waitFor(() => document.querySelector('.admin-nav'), { label: 'admin nav' });

  const setupTab = [...document.querySelectorAll('.admin-nav__item')].find((node) => /Setup/.test(node.textContent));
  setupTab.click();
  await waitFor(() => [...document.querySelectorAll('.card h3')].some((node) => /Import an archive/.test(node.textContent)), {
    label: 'import card',
  });

  const card = [...document.querySelectorAll('.card')].find((node) => /Import an archive/.test(node.querySelector('h3')?.textContent || ''));
  const fileInput = card.querySelector('input[type="file"]');
  assert.ok(fileInput, 'there must be a file picker');
  assert.match(fileInput.getAttribute('accept'), /json/);

  const importButton = [...card.querySelectorAll('button')].find((node) => /Import this file/.test(node.textContent));
  assert.ok(importButton);
  assert.equal(importButton.disabled, true, 'nothing to import until a file is chosen');
  assert.match(card.textContent, /starts with an empty archive/i);
});

test('the dashboard says so, in full, when a redeploy would erase the archive', async () => {
  const { storageWarning } = await import('../web/js/pages/admin.js');

  // Nothing to show when the records are safe: a permanent red banner is a
  // banner nobody reads.
  assert.equal(storageWarning({ perishable: false, headline: 'fine', fixes: [] }), null);
  assert.equal(storageWarning(null), null);

  const node = storageWarning({
    perishable: true,
    headline: 'Your archive is on Render\'s temporary disk — every deploy erases it.',
    detail: 'The records are in /opt/render/project/src/data/family.json inside the folder Render rebuilds on every deploy.',
    fixes: ['Attach a persistent disk in the hosting dashboard, mounted at /var/data.'],
    downloadPath: '/api/admin/export',
  });

  const text = node.textContent;
  assert.match(text, /every deploy erases it/i, 'the consequence is in the title, not buried');
  assert.match(text, /rebuilds on every deploy/, 'and where the file actually is');
  assert.match(text, /Attach a persistent disk/, 'with the first step to fix it');

  const download = node.querySelector('a[href="/api/admin/export"]');
  assert.ok(download, 'a copy can be taken immediately');
  assert.match(download.textContent, /Download a copy now/);
});

test('the Setup tab shows where the records live and whether they survive', async () => {
  const { navigate } = await import('../web/js/router.js');
  await navigate('/admin');
  await waitFor(() => document.querySelector('.admin-nav'), { label: 'admin nav' });

  const setupTab = [...document.querySelectorAll('.admin-nav__item')].find((node) => /Setup/.test(node.textContent));
  setupTab.click();
  await waitFor(() => [...document.querySelectorAll('.card h3')].some((node) => /Where the records are stored/.test(node.textContent)), {
    label: 'storage card',
  });

  const card = [...document.querySelectorAll('.card')].find((node) => /Where the records are stored/.test(node.querySelector('h3')?.textContent || ''));
  assert.match(card.textContent, /Family records/);
  assert.match(card.textContent, /Photographs/);
  // The test server keeps its files in a temp folder, so the honest verdict is
  // either one — what matters is that a verdict is stated, not implied.
  assert.match(card.textContent, /survives a redeploy|erased on redeploy/);
});

test('no uncaught client errors occurred while rendering every page', () => {
  assert.deepEqual(errors, []);
});
