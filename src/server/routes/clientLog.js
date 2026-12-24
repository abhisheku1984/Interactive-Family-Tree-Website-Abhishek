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

  return router;
}
