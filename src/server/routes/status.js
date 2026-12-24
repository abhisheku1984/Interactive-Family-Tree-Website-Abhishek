/**
 * Server-rendered status page.
 *
 * Deliberately plain: no JavaScript, no SPA, no cache. If the application shell
 * is broken or a browser is holding an old build, this page still shows which
 * server answered and what it holds — which is exactly what you need to tell a
 * stale preview apart from a real failure.
 */
import express from 'express';
import { config } from '../config.js';

function escapeHtml(value) {
  return String(value).replace(/[&<>"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char]);
}

function row(label, value) {
  return `<tr><th>${escapeHtml(label)}</th><td>${escapeHtml(value)}</td></tr>`;
}

export function createStatusRouter(repo) {
  const router = express.Router();

  router.get('/status', async (req, res) => {
    const tier = req.tier || 'public';
    const isAdmin = tier === 'admin';
    let snapshot = null;
    let error = null;
    try {
      snapshot = await repo.getSnapshot();
    } catch (caught) {
      error = caught?.message || String(caught);
    }

    const rows = [
      row('Build', req.app.locals.buildId || 'dev'),
      row('Storage mode', config.sheets.mode),
      isAdmin ? row('Data file', config.sheets.localFile) : row('Data file', 'on the server'),
      row('People', snapshot ? String(snapshot.records.length) : '—'),
      row('Parent links', snapshot ? String([...snapshot.graph.parentIdsOf.values()].reduce((total, set) => total + set.size, 0)) : '—'),
      row('Last read', snapshot ? new Date(snapshot.meta.fetchedAt).toISOString() : '—'),
      row('Revision', snapshot ? snapshot.meta.revision : '—'),
      row('Editing from the website', config.contributions.enabled ? 'enabled' : 'disabled'),
      row('GitHub backup', req.app.locals.backup?.configured ? config.github.backupRepo : 'not configured'),
      row('Your access', tier),
    ].join('');

    res.setHeader('Cache-Control', 'no-store');
    res.type('html').send(`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="app-build" content="${escapeHtml(req.app.locals.buildId || 'dev')}" />
  <title>Status · ${escapeHtml(config.site.name)}</title>
  <style>
    :root { color-scheme: light; }
    body { margin: 0; padding: 40px 20px; background: #F7F3EA; color: #1D3350;
      font-family: ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
    main { max-width: 720px; margin: 0 auto; }
    .eyebrow { font-size: 11px; letter-spacing: .18em; text-transform: uppercase; color: #8A7B5F; margin-bottom: 6px; }
    h1 { font-family: Georgia, "Times New Roman", serif; font-size: 30px; margin: 0 0 6px; font-weight: 600; }
    p.lede { color: #55637A; margin: 0 0 24px; }
    .card { background: #FFFDF8; border: 1px solid #E4DAC5; border-radius: 12px; padding: 18px 20px; }
    table { width: 100%; border-collapse: collapse; font-size: 14px; }
    th { text-align: left; font-weight: 600; color: #55637A; padding: 7px 12px 7px 0; white-space: nowrap; vertical-align: top; }
    td { padding: 7px 0; font-variant-numeric: tabular-nums; }
    tr + tr th, tr + tr td { border-top: 1px solid #F0E9DA; }
    .ok { color: #2F6B4F; font-weight: 600; }
    .bad { color: #9C4A4A; font-weight: 600; }
    .links { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 22px; }
    .links a { background: #1D3350; color: #FFFDF8; text-decoration: none; padding: 9px 16px;
      border-radius: 999px; font-size: 14px; }
    .links a.ghost { background: transparent; color: #1D3350; border: 1px solid #D8CBB0; }
    code { background: #F2EBDB; padding: 1px 5px; border-radius: 4px; font-size: 13px; }
    .note { margin-top: 22px; font-size: 13px; color: #55637A; line-height: 1.6; }
  </style>
</head>
<body>
  <main>
    <div class="eyebrow">Server check</div>
    <h1>${escapeHtml(config.site.name)}</h1>
    <p class="lede">This page is rendered by the server, not the app. If it loads, the server is up and reachable.</p>

    ${
      error
        ? `<div class="card"><p class="bad">The archive could not be read: ${escapeHtml(error)}</p></div>`
        : `<div class="card"><table>${rows}</table></div>`
    }

    <div class="links">
      <a href="/">Open the site</a>
      <a class="ghost" href="/update">Add or update a record</a>
      <a class="ghost" href="/admin">Admin</a>
      <a class="ghost" href="/status">Refresh</a>
    </div>

    <p class="note">
      If the main site looks blank or shows an old layout, this server is fine and the browser is holding a
      cached copy — reload with <code>Ctrl</code>+<code>Shift</code>+<code>R</code> (or <code>Cmd</code>+<code>Shift</code>+<code>R</code>).
      The footer of the site shows the same build id as above.
    </p>
  </main>
</body>
</html>`);
  });

  return router;
}
