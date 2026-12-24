/**
 * The standing disclaimer is the first thing on every page, so it is checked
 * twice: as written in the shell (it must not depend on the application
 * booting) and as actually served over HTTP (the server rewrites the shell for
 * the build id and the site name, and must not lose it on the way).
 */
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { JSDOM } from 'jsdom';

const ROOT = path.resolve(import.meta.dirname, '..');
const shellHtml = fs.readFileSync(path.join(ROOT, 'web/index.html'), 'utf8');
const css = fs.readFileSync(path.join(ROOT, 'web/css/styles.css'), 'utf8');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'family-disclaimer-'));

process.env.NODE_ENV = 'test';
process.env.SHEETS_MODE = 'local';
process.env.CONTRIBUTIONS_AUTO_VERIFY = 'true';
process.env.REVIEW_FILE = path.join(tmpDir, 'pending.json');
process.env.LOCAL_DATA_FILE = path.join(tmpDir, 'family.json');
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

/** Parse the shell as a browser would, with no scripts run at all. */
function parseShell(html) {
  return new JSDOM(html, { url: 'http://localhost/' }).window.document;
}

test('the disclaimer is in the document before the header and before any script runs', () => {
  const document = parseShell(shellHtml);
  const strip = document.getElementById('disclaimer-strip');

  assert.ok(strip, 'the shell carries a disclaimer strip');

  // Above the header, and above the content: the first thing a visitor meets.
  const header = document.getElementById('site-header');
  const main = document.getElementById('main');
  assert.equal(strip.compareDocumentPosition(header) & 4, 4, 'strip precedes the site header');
  assert.equal(strip.compareDocumentPosition(main) & 4, 4, 'strip precedes the main content');

  // No application code is needed for the words to appear.
  const text = strip.textContent.replace(/\s+/g, ' ').trim();
  assert.match(text, /preserve information about our family members/i);
  assert.match(text, /share correct and complete details/i);
  assert.match(text, /coming generations/i);
});

test('the words are given in English and in Hindi, and each is tagged with its language', () => {
  const document = parseShell(shellHtml);
  const strip = document.getElementById('disclaimer-strip');

  const english = strip.querySelector('.disclaimer-strip__text[lang="en"]');
  const hindi = strip.querySelector('.disclaimer-strip__text[lang="hi"]');

  assert.ok(english, 'English wording present and tagged lang="en"');
  assert.ok(hindi, 'Hindi wording present and tagged lang="hi"');

  // Devanagari, not a transliteration — check the block actually carries the script.
  assert.match(hindi.textContent, /[\u0900-\u097F]{4,}/, 'Hindi line is written in Devanagari');
  assert.match(hindi.textContent, /सही और पूरी जानकारी/, 'the Hindi line asks for correct and complete details');
  assert.match(english.textContent, /keep us all united/i);

  // The Hindi half needs its own font fallbacks or Windows renders boxes.
  assert.match(css, /\.disclaimer-strip__text--hi\s*\{[\s\S]*?Noto Sans Devanagari[\s\S]*?\}/, 'Devanagari font stack');
});

test('the loop is announced once and cannot be closed', () => {
  const document = parseShell(shellHtml);
  const strip = document.getElementById('disclaimer-strip');

  const copies = strip.querySelectorAll('.disclaimer-strip__copy');
  assert.equal(copies.length, 2, 'two copies, for a seamless scroll');
  assert.equal(copies[0].hasAttribute('aria-hidden'), false, 'the first copy is read out');
  assert.equal(copies[1].getAttribute('aria-hidden'), 'true', 'the repeated copy stays silent');

  assert.equal(strip.querySelectorAll('button').length, 0, 'no close button — it is permanent');
  assert.equal(strip.querySelector('[role="note"]'), null);
  assert.equal(strip.getAttribute('role'), 'note', 'the strip is a note, not a landmark');
  assert.ok(strip.getAttribute('aria-label'), 'the note has a name');
});

test('the strip moves slowly, stops under a finger, and is still for reduced motion', () => {
  const track = /\.disclaimer-strip__track\s*\{([\s\S]*?)\}/.exec(css);
  assert.ok(track, 'the track has rules');
  const animation = /animation:\s*disclaimer-scroll\s+(\d+)s\s+linear\s+infinite/.exec(track[1]);
  assert.ok(animation, 'the track scrolls in a linear infinite loop');
  assert.ok(
    Number(animation[1]) >= 60,
    `a slow crawl, not a blur (got ${animation ? animation[1] : '?'}s)`,
  );

  assert.match(css, /\.disclaimer-strip:hover \.disclaimer-strip__track[\s\S]*?animation-play-state:\s*paused/, 'hovering pauses it');
  assert.match(css, /\.disclaimer-strip:focus-within \.disclaimer-strip__track[\s\S]*?animation-play-state:\s*paused/, 'keyboard focus pauses it');

  assert.match(
    css,
    /@keyframes disclaimer-scroll\s*\{[\s\S]*?translateX\(0\)[\s\S]*?translateX\(-50%\)[\s\S]*?\}/,
    'it slides by exactly one copy, so the loop has no seam',
  );

  // Reduced motion: no animation, and the repeated half must not be left over.
  const reduced = /@media \(prefers-reduced-motion: reduce\) \{([\s\S]*?)\n\}/.exec(
    css.slice(css.indexOf('.disclaimer-strip')),
  );
  assert.ok(reduced, 'the strip has a reduced-motion block');
  assert.match(reduced[1], /\.disclaimer-strip__track\s*\{[\s\S]*?animation:\s*none/, 'motion is switched off');
  assert.match(reduced[1], /\.disclaimer-strip__copy\[aria-hidden="true"\]\s*\{\s*display:\s*none/, 'the duplicate is hidden when still');
  assert.match(reduced[1], /white-space:\s*normal/, 'the words wrap instead of running off screen');
});

test('the strip is kept off printed pages', () => {
  const printBlock = css.slice(css.indexOf('@media print'));
  assert.match(printBlock, /\.disclaimer-strip[^{}]*\{\s*display:\s*none/, 'print hides the strip');
});

test('the server serves the disclaimer to the browser', async () => {
  const response = await fetch(`${base}/`);
  assert.equal(response.status, 200);
  const html = await response.text();

  assert.match(html, /class="disclaimer-strip"/, 'the served page carries the strip');

  const document = parseShell(html);
  const strip = document.getElementById('disclaimer-strip');
  assert.ok(strip, 'and it parses as the same element');
  assert.match(strip.textContent, /preserve information about our family members/i);
  assert.match(strip.textContent, /[\u0900-\u097F]{4,}/, 'the Hindi line survives the server rewrite');

  // The server versions the stylesheet; the versioned copy must be the styled one.
  assert.match(html, /href="\/css\/styles\.css\?v=/, 'stylesheet is versioned for the build');
});
