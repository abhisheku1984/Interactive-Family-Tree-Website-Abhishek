/**
 * Client-side failure reporting.
 *
 * A blank page is the hardest kind of bug to work on: nothing on the server
 * knows it happened. The shell therefore loads a tiny classic script that
 * reports page-load failures here, so "it is blank" becomes a line in the log
 * with the message, the file and the build.
 *
 * Public by design (a visitor's broken page cannot present a CSRF token), so it
 * accepts no state, stores nothing, and is rate limited and size limited.
 */
import express from 'express';
import { logger } from '../lib/logger.js';

const WINDOW_MS = 60_000;
const MAX_PER_WINDOW = 30;
const recent = new Map();

function allowed(ip) {
  const now = Date.now();
  const hits = (recent.get(ip) || []).filter((time) => now - time < WINDOW_MS);
  hits.push(now);
  recent.set(ip, hits);
  if (recent.size > 500) {
    for (const [key, times] of recent) {
      if (!times.some((time) => now - time < WINDOW_MS)) recent.delete(key);
    }
  }
  return hits.length <= MAX_PER_WINDOW;
}

function clip(value, max = 400) {
  if (value === undefined || value === null) return undefined;
  return String(value).slice(0, max);
}

/** A 1x1 transparent GIF: the smallest thing a browser will always fetch. */
const PIXEL = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');

export function createClientLogRouter() {
  const router = express.Router();

  router.post('/client-log', (req, res) => {
    if (!allowed(req.ip || 'unknown')) {
      res.status(429).json({ error: { code: 'too_many_reports', message: 'Too many reports.' } });
      return;
    }

    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const report = {
      kind: clip(body.kind, 40) || 'unknown',
      message: clip(body.message),
      source: clip(body.source, 200),
      line: Number.isFinite(body.line) ? body.line : undefined,
      column: Number.isFinite(body.column) ? body.column : undefined,
      page: clip(body.page, 200),
      build: clip(body.build, 40),
      userAgent: clip(req.get('user-agent'), 200),
    };

    // Booting and blank-page reports are the interesting ones; keep them at warn
    // so they are visible without turning on debug logging.
    logger.warn('Client report', report);
    res.status(204).end();
  });

  /**
   * Image beacons. A page that cannot run scripts, cannot POST and cannot use
   * sendBeacon will still request a one-pixel image, so these two endpoints say
   * whether a document was rendered at all — the one question a blank page can
   * never answer for itself.
   */
  router.get('/client-log/load', (req, res) => {
    const headers = req.headers;
    logger.info('Page load', {
      path: clip(req.query.path, 200) || req.get('referer'),
      build: clip(req.query.build, 40),
      lang: clip(headers['accept-language'], 60),
      userAgent: clip(headers['user-agent'], 200),
      embedded: Boolean(req.get('sec-fetch-dest')) ? clip(req.get('sec-fetch-dest'), 20) : undefined,
    });
    sendPixel(res);
  });

  router.get('/client-log/report', (req, res) => {
    if (allowed(req.ip || 'unknown')) {
      logger.warn('Client report', {
        kind: clip(req.query.kind, 40) || 'unknown',
        message: clip(req.query.message, 400),
        source: clip(req.query.source, 200),
        line: clip(req.query.line, 10),
        page: clip(req.query.page, 200),
        build: clip(req.query.build, 40),
        userAgent: clip(req.get('user-agent'), 200),
      });
    }
    sendPixel(res);
  });

  return router;
}

function sendPixel(res) {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.setHeader('Content-Type', 'image/gif');
  res.status(200).end(PIXEL);
}
