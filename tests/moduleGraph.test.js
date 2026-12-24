/**
 * The browser's linking rules, tested.
 *
 * A module graph that does not link fails as a whole: one import that names an
 * export the target no longer has, and the page stays blank with nothing on the
 * server to show for it. jsdom cannot reproduce that, because the tests import
 * files directly — so this test walks the graph the way a browser does, over
 * HTTP, from the versioned entry point.
 */
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { config } from '../src/server/config.js';
import { createRepository } from '../src/server/data/repository.js';
import { createApp } from '../src/server/app.js';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'family-graph-test-'));
process.env.LOCAL_DATA_FILE = path.join(tmpDir, 'graph.json');

let server;
let base;
let build;

before(async () => {
  const repo = createRepository({ cfg: config });
  const app = createApp({ repo });
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', resolve);
  });
  base = `http://127.0.0.1:${server.address().port}`;
  const html = await (await fetch(`${base}/`)).text();
  build = (html.match(/name="app-build" content="([^"]+)"/) || [])[1];
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

/** Named and default imports, plus dynamic imports, from one module's source. */
function importsOf(source) {
  const found = [];
  const staticRe = /import\s+([\s\S]*?)\s+from\s+['"]([^'"]+)['"]/g;
  let match;
  while ((match = staticRe.exec(source))) {
    found.push({ clause: match[1], specifier: match[2], dynamic: false });
  }
  const bareRe = /import\s+['"]([^'"]+)['"]/g;
  while ((match = bareRe.exec(source))) {
    found.push({ clause: '', specifier: match[1], dynamic: false });
  }
  const dynamicRe = /import\(\s*['"]([^'"]+)['"]\s*\)/g;
  while ((match = dynamicRe.exec(source))) {
    found.push({ clause: '', specifier: match[1], dynamic: true });
  }
  return found;
}

/** Every name a module makes available to importers. */
function exportsOf(source) {
  const names = new Set();
  const declarationRe = /export\s+(?:async\s+)?(?:function|class|const|let|var)\s+([A-Za-z_$][\w$]*)/g;
  let match;
  while ((match = declarationRe.exec(source))) names.add(match[1]);

  const listRe = /export\s*\{([^}]*)\}/g;
  while ((match = listRe.exec(source))) {
    for (const part of match[1].split(',')) {
      const piece = part.trim();
      if (!piece) continue;
      const alias = piece.split(/\s+as\s+/);
      names.add((alias[1] || alias[0]).trim());
    }
  }

  if (/export\s+default\b/.test(source)) names.add('default');
  return names;
}

function requiredNames(clause) {
  const names = [];
  const braces = /\{([^}]*)\}/.exec(clause);
  if (braces) {
    for (const part of braces[1].split(',')) {
      const piece = part.trim().replace(/^type\s+/, '');
      if (!piece) continue;
      names.push(piece.split(/\s+as\s+/)[0].trim());
    }
  }
  if (/^\s*\*\s+as\s+/.test(clause)) return names;
  const namespaceOrDefault = /^\s*\*\s+as\s+([A-Za-z_$][\w$]*)/.exec(clause);
  if (namespaceOrDefault) names.push('*');
  else if (/^\s*([A-Za-z_$][\w$]*)\s*(,|$)/.test(clause) && !braces) {
    names.push('default');
  }
  return names;
}

test('the shell points the browser at a build-versioned entry module', async () => {
  const html = await (await fetch(`${base}/`)).text();
  assert.ok(build, 'the shell carries a build id');
  assert.match(html, new RegExp(`src="/jsb/${build}/app\\.js"`), 'the entry module is versioned');
  assert.match(html, /src="\/js\/alive\.js\?v=/, 'the watchdog is versioned too');
});

test('the versioned module graph links, exactly as a browser would resolve it', async () => {
  const entry = `${base}/jsb/${build}/app.js`;
  const response = await fetch(entry);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type') || '', /javascript/);

  const seen = new Map();
  const queue = [entry];
  const problems = [];

  while (queue.length) {
    const url = queue.shift();
    if (seen.has(url)) continue;

    const res = await fetch(url);
    const source = await res.text();
    if (res.status !== 200) {
      problems.push(`${url} answered ${res.status}`);
      seen.set(url, '');
      continue;
    }
    seen.set(url, source);

    for (const { clause, specifier } of importsOf(source)) {
      if (!specifier.startsWith('.')) {
        problems.push(`${url} imports a bare specifier "${specifier}", which browsers cannot resolve`);
        continue;
      }
      const target = new URL(specifier, url).href;
      queue.push(target);

      const targetRes = await fetch(target);
      if (targetRes.status !== 200) {
        problems.push(`${url} imports ${specifier}, which answers ${targetRes.status}`);
        continue;
      }
      const available = exportsOf(await targetRes.text());
      for (const name of requiredNames(clause)) {
        if (name === '*') continue;
        if (!available.has(name)) {
          problems.push(`${url} imports "${name}" from ${specifier}, which does not export it`);
        }
      }
    }
  }

  assert.deepEqual(problems, [], `module graph problems:\n${problems.join('\n')}`);
  assert.ok(seen.size >= 10, `expected a real graph, walked ${seen.size} modules`);
});

test('a build-versioned path only serves modules, and cannot escape the folder', async () => {
  const missing = await fetch(`${base}/jsb/${build}/nope.js`);
  assert.equal(missing.status, 404);
  assert.match(missing.headers.get('content-type') || '', /text\/plain/);

  const notAModule = await fetch(`${base}/jsb/${build}/../../package.json`);
  assert.notEqual(notAModule.status, 200);

  const shell = await fetch(`${base}/jsb/${build}/file.html`);
  assert.equal(shell.status, 404, 'no HTML is served from the module path');
});
