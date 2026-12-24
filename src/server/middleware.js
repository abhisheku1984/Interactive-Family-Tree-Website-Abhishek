/**
 * Cross-cutting HTTP middleware: security headers, session/tier resolution,
 * and error translation.
 */
import { config } from './config.js';
import { logger } from './lib/logger.js';
import { AppError } from './lib/errors.js';
import { parseCookies, verifySession } from './auth/sessions.js';
import { TIERS } from './data/privacy.js';

/**
 * Content-Security-Policy notes:
 * - script-src 'self' only: the SPA is external ES modules, no inline scripts.
 * - style-src allows 'unsafe-inline' because the tree positions cards with
 *   transform styles computed at runtime.
 * - frame-ancestors defaults to 'self'. Embedded preview panes need a wider
 *   value, so it is configurable (FRAME_ANCESTORS) and only the development
 *   environment opens it up to any https origin.
 */
export function securityHeaders() {
  const csp = [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: https:",
    "font-src 'self'",
    "connect-src 'self'",
    `frame-ancestors ${config.security?.frameAncestors ?? "'self'"}`,
    "base-uri 'none'",
    "form-action 'self'",
    "object-src 'none'",
  ].join('; ');

  return (req, res, next) => {
    res.setHeader('Content-Security-Policy', csp);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'geolocation=(), microphone=(), camera=()');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    if (config.isProduction) {
      res.setHeader('Strict-Transport-Security', 'max-age=15552000; includeSubDomains');
    }
    next();
  };
}

/** Attach req.session and req.tier from the signed session cookie. */
export function attachSession() {
  return (req, res, next) => {
    req.tier = TIERS.public;
    req.session = null;

    // The cookie is the normal path. A header token exists for embedded
    // contexts where browsers block third-party cookies outright: the SPA keeps
    // the token in memory and sends it explicitly.
    const headerToken = req.get('x-session-token');
    const cookies = headerToken ? {} : parseCookies(req.headers.cookie);
    const token = headerToken || cookies[config.auth.cookieName];
    if (token) {
      const payload = verifySession(token, { secret: config.auth.sessionSecret });
      if (payload) {
        req.session = payload;
        req.tier = payload.role === 'admin' ? TIERS.admin : TIERS.family;
      }
    }
    next();
  };
}

export function requireTier(minimum) {
  const order = { public: 0, family: 1, admin: 2 };
  return (req, res, next) => {
    if (order[req.tier] >= order[minimum]) return next();
    res.status(401).json({
      error: {
        code: 'auth_required',
        message: minimum === 'admin' ? 'Sign in as an administrator to continue.' : 'Enter the family access code to view this.',
        requiredTier: minimum,
      },
    });
  };
}

/** Double-submit CSRF check: the token lives in the signed session payload. */
export function requireCsrf() {
  return (req, res, next) => {
    const header = req.get('x-csrf-token');
    if (!req.session || !header || header !== req.session.csrf) {
      return res.status(403).json({ error: { code: 'csrf_failed', message: 'Security token missing or stale. Reload the page and try again.' } });
    }
    next();
  };
}

export function apiNoStore() {
  return (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store, private');
    next();
  };
}

export function notFoundHandler() {
  return (req, res, next) => {
    // Mounted at '/api', so req.path has the prefix stripped; originalUrl still
    // carries the full path. Without this an unknown API route would fall
    // through to the SPA's catch-all and return HTML with a 200.
    const fullPath = req.originalUrl || req.url;
    if (fullPath.startsWith('/api/')) {
      return res.status(404).json({
        error: { code: 'not_found', message: `No API route for ${req.method} ${fullPath.split('?')[0]}` },
      });
    }
    return next();
  };
}

// eslint-disable-next-line no-unused-vars
export function errorHandler() {
  return (error, req, res, next) => {
    if (res.headersSent) return;

    if (error instanceof AppError) {
      if (error.status >= 500) logger.error(error.message, { code: error.code, path: req.path });
      else logger.debug('Request rejected', { code: error.code, path: req.path });
      return res.status(error.status).json({
        error: { code: error.code, message: error.message, ...(error.details ? { details: error.details } : {}) },
      });
    }

    if (error?.type === 'entity.too.large') {
      return res.status(413).json({ error: { code: 'payload_too_large', message: 'Request body is too large.' } });
    }
    if (error instanceof SyntaxError && 'body' in error) {
      return res.status(400).json({ error: { code: 'invalid_json', message: 'Request body is not valid JSON.' } });
    }

    logger.error('Unhandled error', { error: error?.message, stack: error?.stack?.split('\n').slice(0, 4).join(' | '), path: req.path });
    return res.status(500).json({
      error: { code: 'internal_error', message: 'Something went wrong on the server. The details have been logged.' },
    });
  };
}

/** Wrap async route handlers so rejections reach the error handler. */
export function asyncHandler(fn) {
  return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
}
