import express from 'express';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT_DIR, config } from './config.js';
import { logger } from './lib/logger.js';
import {
  apiNoStore,
  attachSession,
  errorHandler,
  notFoundHandler,
  securityHeaders,
} from './middleware.js';
import { createAuthRouter } from './routes/auth.js';
import { createPublicRouter } from './routes/public.js';
import { createAdminRouter } from './routes/admin.js';
import { createContributeRouter } from './routes/contribute.js';
import { createStatusRouter } from './routes/status.js';
import { createClientLogRouter } from './routes/clientLog.js';
import { createGithubBackup, createBackupScheduler } from './lib/github.js';
import { createContentStore } from './content.js';
import { createMediaStore } from './media.js';
import { createSupabaseMediaStore } from './mediaSupabase.js';
import { createReviewStore } from './review.js';
import { createMediaAdminRouter, createMediaFileRouter, createMediaPublicRouter } from './routes/media.js';
import { createReviewAdminRouter } from './routes/review.js';

/**
 * Build the Express application. Kept separate from server.js so tests can
 * mount it without binding a port.
 */
/**
 * A short identifier for the running code. Used to bust module caches and to
 * tell the client when a newer build is deployed.
 */
function detectBuildId() {
  if (process.env.APP_BUILD) return process.env.APP_BUILD;
  try {
    return execFileSync('git', ['rev-parse', '--short', 'HEAD'], {
      cwd: ROOT_DIR,
      stdio: ['ignore', 'pipe', 'ignore'],
    })
      .toString()
      .trim();
  } catch {
    return 'dev';
  }
}

const BUILD_ID = detectBuildId();

export function createApp({ repo }) {
  const app = express();
  app.locals.buildId = BUILD_ID;

  const backup = createGithubBackup({
    repo: config.github.backupRepo,
    token: config.github.backupToken,
    branch: config.github.backupBranch,
    filePath: config.github.backupPath,
  });
  const backups = createBackupScheduler(backup, {
    readContent: async () => JSON.stringify(await repo.exportData(), null, 2),
  });
  app.locals.backups = backups;
  app.locals.backup = backup;

  // Editable page text. Reads through a small cache, so a busy page does not ask
  // Supabase for the same sentences on every request.
  const contentStore = createContentStore({
    url: config.sheets.mode === 'supabase' ? config.supabase.url : '',
    serviceRoleKey: config.sheets.mode === 'supabase' ? config.supabase.serviceRoleKey : '',
    file: config.content.file,
    table: config.content.table,
  });
  app.locals.content = contentStore;

  // Photographs go to Supabase Storage when a bucket is configured for the
  // project, and to the local folder otherwise. The gallery does not care which:
  // both stores answer the same four calls.
  const media = !config.media.enabled
    ? null
    : config.media.backend === 'supabase'
      ? createSupabaseMediaStore({
          url: config.supabase.url,
          serviceRoleKey: config.supabase.serviceRoleKey,
          bucket: config.supabase.mediaBucket,
          maxBytes: config.media.maxBytes,
          maxItems: config.media.maxItems,
        })
      : createMediaStore({ dir: config.media.dir, maxBytes: config.media.maxBytes, maxItems: config.media.maxItems });

  // Held changes, when approval is switched on. Without the queue a relative's
  // edit would either publish itself or vanish, so the store always exists.
  const review = config.contributions.enabled
    ? createReviewStore({ file: config.contributions.reviewFile, maxItems: config.contributions.reviewLimit })
    : null;
  app.locals.review = review;

  app.disable('x-powered-by');
  // Behind the preview proxy / a load balancer, so rate limiting sees real IPs.
  app.set('trust proxy', 1);

  app.use(securityHeaders());
  // Access log: enough to answer "did that browser even reach us?".
  app.use((req, res, next) => {
    const started = Date.now();
    res.on('finish', () => {
      const line = {
        method: req.method,
        path: req.originalUrl.split('?')[0],
        status: res.statusCode,
        ms: Date.now() - started,
        build: BUILD_ID,
      };
      if (res.statusCode >= 500) logger.error('Request failed', line);
      else if (res.statusCode >= 400) logger.warn('Request rejected', line);
      else logger.debug('Request', line);
    });
    next();
  });
  // One JSON parser, with a larger limit on the single route that carries a
  // photo or a video. Everything else keeps the small limit.
  const smallJson = express.json({ limit: config.limits.jsonBodyLimit });
  const bigJson = express.json({ limit: config.media.bodyLimit });
  app.use((req, res, next) => {
    const isUpload = req.method === 'POST' && req.path === '/api/admin/media';
    return (isUpload ? bigJson : smallJson)(req, res, next);
  });

  app.get('/healthz', (req, res) => {
    res.json({ ok: true, mode: repo.mode, build: BUILD_ID, uptimeSeconds: Math.round(process.uptime()) });
  });

  app.use('/api', apiNoStore(), attachSession());
  app.use('/api', createClientLogRouter());

  app.use('/api/auth', createAuthRouter());
  app.use('/api', createPublicRouter(repo));
  app.use('/api', createMediaPublicRouter(media));
  app.use('/api/admin', createMediaAdminRouter(media));
  app.use('/api/admin', createReviewAdminRouter(repo, review));
  app.use('/api', createContributeRouter(repo, { backups, review }));
  app.use('/api/admin', createAdminRouter(repo));

  app.use('/api', notFoundHandler());

  // A plain, server-rendered page that works even if the SPA cannot start.
  app.use(createStatusRouter(repo));

  // /media/<file> — the photos and video themselves.
  app.use('/', createMediaFileRouter(media));


  // ---- versioned module graph --------------------------------------------
  // A module's relative imports resolve against its own URL, so serving the whole
  // graph under /jsb/<build>/ versions every file at once: a browser cannot mix a
  // module cached from an older build with a fresh one, which fails at link time
  // ("does not provide an export named …") and leaves the page blank.
  const webRoot = path.join(ROOT_DIR, 'web');
  const jsRoot = path.join(webRoot, 'js');
  const versionedJs = express.static(jsRoot, {
    index: false,
    etag: config.isProduction,
    lastModified: config.isProduction,
    setHeaders(res) {
      res.setHeader(
        'Cache-Control',
        config.isProduction ? 'public, max-age=31536000, immutable' : 'no-store',
      );
      res.setHeader('X-App-Build', BUILD_ID);
    },
  });

  app.use('/jsb/:build', (req, res, next) => {
    if (!req.path.endsWith('.js')) return next();
    versionedJs(req, res, next);
  });

  // ---- static SPA ---------------------------------------------------------
  app.use(
    express.static(webRoot, {
      index: false,
      etag: true,
      maxAge: config.isProduction ? '1h' : 0,
      setHeaders(res, filePath) {
        if (filePath.endsWith('.html')) {
          res.setHeader('Cache-Control', 'no-cache');
        } else if (!config.isProduction) {
          // During development a cached module can outlive the file it imports,
          // and then the browser requests something that no longer exists.
          // Never let that happen while iterating.
          res.setHeader('Cache-Control', 'no-store');
        }
      },
    }),
  );

  // Serve the SPA shell with the configured site name already in <title>, so
  // the tab, bookmarks and link previews are right before any script runs.
  const shellPath = path.join(webRoot, 'index.html');
  let shellCache = null;
  const shellHtml = () => {
    if (shellCache === null) {
      const escape = (value) => String(value).replace(/[&<>"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char]);
      shellCache = fs
        .readFileSync(shellPath, 'utf8')
        // The site name and the build id are known server-side, so put them in
        // the HTML rather than waiting for a round trip.
        .replace(/<title>[^<]*<\/title>/, `<title>${escape(config.site.name)}</title>`)
        .replace('</head>', `    <meta name="app-build" content="${escape(BUILD_ID)}" />\n  </head>`)
        // The entry module carries the build in its path, and every relative
        // import inside it inherits that path.
        .replace('src="/js/app.js"', `src="/jsb/${escape(BUILD_ID)}/app.js"`)
        .replace('src="/js/alive.js"', `src="/js/alive.js?v=${escape(BUILD_ID)}"`)
        // The stylesheet changes with the markup it styles; version it too, or a
        // cached copy will style a new page.
        .replace('href="/css/styles.css"', `href="/css/styles.css?v=${escape(BUILD_ID)}"`);
    }
    return shellCache;
  };

  /**
   * Anything that looks like a file must 404 when it is missing. Serving the SPA
   * shell for a missing module returns HTML where JavaScript is expected, which
   * fails in a confusing way (and hid a stale-cache problem in the past).
   */
  function isAssetRequest(pathname) {
    if (path.extname(pathname)) return true;
    return /^\/(js|jsb|css|img|fonts|assets)\//.test(pathname);
  }

  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api/')) return next();
    if (isAssetRequest(req.path)) {
      return res.status(404).type('text/plain').send(`Not found: ${req.path}`);
    }
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('X-App-Build', BUILD_ID);
    res.type('html').send(shellHtml());
  });

  app.use(errorHandler());

  return app;
}
