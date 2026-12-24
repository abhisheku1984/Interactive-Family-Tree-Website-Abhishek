import express from 'express';
import { config } from '../config.js';
import { asyncHandler } from '../middleware.js';
import { logger } from '../lib/logger.js';
import { createRateLimiter } from '../lib/rateLimit.js';
import { verifyAdminPassword, safeEqual } from '../auth/passwords.js';
import { createSession, serializeCookie, clearCookie, resolveCookiePolicy } from '../auth/sessions.js';
import { TIERS } from '../data/privacy.js';

export function createAuthRouter() {
  const router = express.Router();
  const limiter = createRateLimiter({
    windowMs: config.limits.loginWindowMs,
    maxAttempts: config.limits.loginMaxAttempts,
  });

  function requestIsSecure(req) {
    if (req.secure) return true;
    const proto = req.get('x-forwarded-proto');
    return proto ? proto.split(',')[0].trim() === 'https' : false;
  }

  /** Cookie attributes for this request (see resolveCookiePolicy). */
  function cookieOptions(req) {
    const policy = resolveCookiePolicy({
      configured: config.auth.sameSite,
      isSecureRequest: requestIsSecure(req),
      forceSecure: config.auth.secureCookies,
    });
    return {
      maxAgeSeconds: config.auth.sessionTtlHours * 3600,
      secure: policy.secure,
      sameSite: policy.sameSite,
    };
  }

  function clientKey(req, scope) {
    const forwarded = req.get('x-forwarded-for');
    const ip = (forwarded ? forwarded.split(',')[0] : req.ip) || 'unknown';
    return `${scope}:${ip}`;
  }

  function tooManyResponse(res, retryAfter) {
    res.setHeader('Retry-After', String(retryAfter));
    return res.status(429).json({
      error: {
        code: 'rate_limited',
        message: `Too many attempts. Try again in ${Math.ceil(retryAfter / 60)} minute(s).`,
        retryAfterSeconds: retryAfter,
      },
    });
  }

  router.get('/session', (req, res) => {
    res.json({
      tier: req.tier,
      // Echoed so a cookie-less client can keep using the session it holds.
      tokenActive: Boolean(req.session),
      role: req.session?.role ?? null,
      csrfToken: req.session?.csrf ?? null,
      expiresAt: req.session?.exp ?? null,
      capabilities: {
        familyAccessConfigured: Boolean(config.auth.familyAccessCode),
        adminConfigured: Boolean(config.auth.adminPassword || config.auth.adminPasswordHash),
        contributions: {
          enabled: config.contributions.enabled,
          requiresFamilyCode: config.contributions.requireFamilyCode,
        },
      },
    });
  });

  router.post(
    '/family',
    asyncHandler(async (req, res) => {
      const key = clientKey(req, 'family');
      const gate = limiter.check(key);
      if (!gate.allowed) return tooManyResponse(res, gate.retryAfterSeconds);

      const code = String(req.body?.code ?? '');
      if (!config.auth.familyAccessCode) {
        return res.status(503).json({
          error: { code: 'family_access_disabled', message: 'Family access is not configured on this deployment. Ask the administrator for help.' },
        });
      }
      if (!code || !safeEqual(code.trim(), config.auth.familyAccessCode)) {
        limiter.record(key);
        logger.warn('Failed family access attempt', { ip: key });
        return res.status(401).json({ error: { code: 'invalid_code', message: 'That family access code is not correct.' } });
      }

      limiter.reset(key);
      const { token, payload } = createSession('family', {
        secret: config.auth.sessionSecret,
        ttlHours: config.auth.sessionTtlHours,
      });
      res.setHeader('Set-Cookie', serializeCookie(config.auth.cookieName, token, cookieOptions(req)));
      logger.info('Family member unlocked family tier');
      res.json({
        tier: TIERS.family,
        role: payload.role,
        csrfToken: payload.csrf,
        expiresAt: payload.exp,
        sessionToken: token,
      });
    }),
  );

  router.post(
    '/admin',
    asyncHandler(async (req, res) => {
      const key = clientKey(req, 'admin');
      const gate = limiter.check(key);
      if (!gate.allowed) return tooManyResponse(res, gate.retryAfterSeconds);

      const password = String(req.body?.password ?? '');
      const configured = config.auth.adminPassword || config.auth.adminPasswordHash;
      if (!configured) {
        return res.status(503).json({
          error: { code: 'admin_disabled', message: 'No admin password is configured. Set ADMIN_PASSWORD or ADMIN_PASSWORD_HASH on the server.' },
        });
      }

      if (!verifyAdminPassword(password, { hash: config.auth.adminPasswordHash, plain: config.auth.adminPassword })) {
        limiter.record(key);
        logger.warn('Failed admin sign-in', { ip: key });
        return res.status(401).json({ error: { code: 'invalid_credentials', message: 'That password is not correct.' } });
      }

      limiter.reset(key);
      const { token, payload } = createSession('admin', {
        secret: config.auth.sessionSecret,
        ttlHours: config.auth.sessionTtlHours,
      });
      res.setHeader('Set-Cookie', serializeCookie(config.auth.cookieName, token, cookieOptions(req)));
      logger.info('Admin signed in');
      res.json({
        tier: TIERS.admin,
        role: payload.role,
        csrfToken: payload.csrf,
        expiresAt: payload.exp,
        sessionToken: token,
      });
    }),
  );

  router.post('/logout', (req, res) => {
    const options = cookieOptions(req);
    res.setHeader(
      'Set-Cookie',
      clearCookie(config.auth.cookieName, { secure: options.secure, sameSite: options.sameSite }),
    );
    res.json({ tier: TIERS.public });
  });

  return router;
}
