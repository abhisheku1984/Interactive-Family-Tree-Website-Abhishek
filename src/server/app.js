import express from 'express';
import path from 'node:path';
import { ROOT_DIR, config } from './config.js';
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

/**
 * Build the Express application. Kept separate from server.js so tests can
 * mount it without binding a port.
 */
export function createApp({ repo }) {
  const app = express();

  app.disable('x-powered-by');
  // Behind the preview proxy / a load balancer, so rate limiting sees real IPs.
  app.set('trust proxy', 1);

  app.use(securityHeaders());
  app.use(express.json({ limit: config.limits.jsonBodyLimit }));

  app.get('/healthz', (req, res) => {
    res.json({ ok: true, mode: repo.mode, uptimeSeconds: Math.round(process.uptime()) });
  });

  app.use('/api', apiNoStore(), attachSession());

  app.use('/api/auth', createAuthRouter());
  app.use('/api', createPublicRouter(repo));
  app.use('/api', createContributeRouter(repo));
  app.use('/api/admin', createAdminRouter(repo));

  app.use('/api', notFoundHandler());

  // ---- static SPA ---------------------------------------------------------
  const webRoot = path.join(ROOT_DIR, 'web');
  app.use(
    express.static(webRoot, {
      index: false,
      etag: true,
      maxAge: config.isProduction ? '1h' : 0,
      setHeaders(res, filePath) {
        if (filePath.endsWith('.html')) res.setHeader('Cache-Control', 'no-cache');
      },
    }),
  );

  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api/')) return next();
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(path.join(webRoot, 'index.html'), (error) => {
      if (error) next(error);
    });
  });

  app.use(errorHandler());

  return app;
}
