/**
 * The boot watchdog is the only thing standing between a broken module graph and
 * a blank screen, so it gets its own test: it must report the failure and show a
 * readable panel even when the application never runs.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { JSDOM } from 'jsdom';

const ROOT = path.resolve(import.meta.dirname, '..');
// The server injects the build id into the shell; do the same here.
const shell = fs
  .readFileSync(path.join(ROOT, 'web/index.html'), 'utf8')
  .replace('</head>', '    <meta name="app-build" content="test-build" />\n  </head>');
const watchdog = fs.readFileSync(path.join(ROOT, 'web/js/alive.js'), 'utf8');

function boot() {
  const dom = new JSDOM(shell, { runScripts: 'outside-only', url: 'http://localhost:3000/' });
  const { window } = dom;
  const reports = [];

  // Reports travel as image beacons; capture them by intercepting Image.src.
  window.Image = class {
    constructor() {
      let src = '';
      Object.defineProperty(this, 'src', {
        get: () => src,
        set: (value) => {
          src = value;
          const query = String(value).split('?')[1] || '';
          reports.push(Object.fromEntries(new URLSearchParams(query)));
        },
      });
    }
  };

  // Let the watchdog's render check run immediately instead of after six seconds.
  const realSetTimeout = window.setTimeout;
  window.setTimeout = (fn, ms) => realSetTimeout(fn, ms >= 5000 ? 0 : ms);

  window.eval(watchdog);
  window.document.dispatchEvent(new window.Event('DOMContentLoaded'));
  return { window, reports, settle: () => new Promise((resolve) => realSetTimeout(resolve, 30)) };
}

test('a shell that never renders is reported and explained', async () => {
  const { window, reports, settle } = boot();
  await settle();

  assert.deepEqual(
    reports.map((report) => report.kind),
    ['boot', 'blank'],
    'a boot report then a blank-page report',
  );
  assert.equal(reports[0].build, 'test-build', 'reports carry the build id');

  const panel = window.document.querySelector('.boot-failure');
  assert.ok(panel, 'the visitor sees an explanation, not an empty page');
  assert.match(panel.querySelector('h1').textContent, /could not load/i);
  assert.deepEqual(
    [...panel.querySelectorAll('.btn')].map((button) => button.textContent),
    ['Reload', 'Server status'],
  );
});

test('a script error is reported with its message and location', async () => {
  const { window, reports, settle } = boot();
  await settle();
  reports.length = 0;

  const error = new window.Event('error');
  error.message = 'Cannot read properties of undefined';
  error.filename = 'http://localhost:3000/js/app.js';
  error.lineno = 42;
  error.colno = 7;
  window.dispatchEvent(error);
  await settle();

  assert.equal(reports.length, 1);
  assert.equal(reports[0].kind, 'error');
  assert.match(reports[0].message, /Cannot read properties/);
  assert.match(reports[0].source, /app\.js/);
  assert.equal(reports[0].line, '42');
});

test('a script or stylesheet that fails to load is reported by URL', async () => {
  const { window, reports, settle } = boot();
  await settle();
  reports.length = 0;

  const resourceError = new window.Event('error');
  Object.defineProperty(resourceError, 'target', {
    value: { src: 'http://localhost:3000/js/api.js' },
  });
  window.dispatchEvent(resourceError);
  await settle();

  assert.equal(reports.length, 1);
  assert.equal(reports[0].kind, 'resource');
  assert.match(reports[0].message, /\/js\/api\.js/);
});

test('a page that does render stays quiet', async () => {
  const dom = new JSDOM(shell, { runScripts: 'outside-only', url: 'http://localhost:3000/' });
  const { window } = dom;
  const reports = [];
  // Reports travel as image beacons; capture them by intercepting Image.src.
  window.Image = class {
    constructor() {
      let src = '';
      Object.defineProperty(this, 'src', {
        get: () => src,
        set: (value) => {
          src = value;
          const query = String(value).split('?')[1] || '';
          reports.push(Object.fromEntries(new URLSearchParams(query)));
        },
      });
    }
  };

  // Simulate the application having rendered before the check fires.
  window.document.getElementById('site-header').append(window.document.createElement('nav'));

  const realSetTimeout = window.setTimeout;
  window.setTimeout = (fn, ms) => realSetTimeout(fn, ms >= 5000 ? 0 : ms);
  window.eval(watchdog);
  window.document.dispatchEvent(new window.Event('DOMContentLoaded'));
  await new Promise((resolve) => realSetTimeout(resolve, 30));

  assert.deepEqual(reports.map((report) => report.kind), ['boot'], 'no blank-page alarm when content is there');
  assert.equal(window.document.querySelector('.boot-failure'), null);
});
