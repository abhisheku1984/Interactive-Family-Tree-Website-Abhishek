/**
 * Contribution endpoint: the website's own update form.
 *
 * A family member (family access code) may correct their own record or add a
 * relative. Edits are applied to the store and the cached snapshot is dropped,
 * so the change is visible on the very next request — no import step.
 */
import express from 'express';
import { config } from '../config.js';
import { asyncHandler, requireCsrf } from '../middleware.js';
import { createRateLimiter } from '../lib/rateLimit.js';
import { logger } from '../lib/logger.js';

const HOUR_MS = 60 * 60 * 1000;

export function createContributeRouter(repo, { backups = null } = {}) {
  const router = express.Router();
  const limiter = createRateLimiter({
    windowMs: HOUR_MS,
    maxAttempts: config.contributions.perHour,
  });

  /**
   * Gate for writes only. This router is mounted at /api, so a router-level
   * `use()` guard would intercept every other API route.
   */
  function contributionGate(req, res, next) {
    if (!config.contributions.enabled) {
      return res.status(503).json({
        error: {
          code: 'contributions_disabled',
          message: 'Editing from the website is switched off. Ask an administrator to update your details.',
        },
      });
    }
    const allowed = req.tier === 'family' || req.tier === 'admin';
    if (config.contributions.requireFamilyCode && !allowed) {
      return res.status(401).json({
        error: {
          code: 'auth_required',
          message: 'Enter the family access code to update a record.',
          requiredTier: 'family',
        },
      });
    }
    return next();
  }

  router.post(
    '/contribute',
    contributionGate,
    requireCsrf(),
    asyncHandler(async (req, res) => {
      const forwarded = req.get('x-forwarded-for');
      const ip = (forwarded ? forwarded.split(',')[0] : req.ip) || 'unknown';
      const key = `contribute:${ip}`;

      const gate = limiter.check(key);
      if (!gate.allowed) {
        res.setHeader('Retry-After', String(gate.retryAfterSeconds));
        return res.status(429).json({
          error: {
            code: 'rate_limited',
            message: 'That is a lot of changes in one hour. Try again later, or ask an administrator to update the record.',
            retryAfterSeconds: gate.retryAfterSeconds,
          },
        });
      }

      const body = req.body || {};
      const result = await repo.contribute({
        kind: typeof body.kind === 'string' ? body.kind : undefined,
        personId: typeof body.personId === 'string' ? body.personId : null,
        fields: body.fields && typeof body.fields === 'object' && !Array.isArray(body.fields) ? body.fields : {},
      });

      limiter.record(key);
      // Keep a copy in version control when the family asked for that.
      backups?.schedule();
      logger.info('Contribution accepted', {
        kind: result.kind,
        personId: result.personId,
        tier: req.tier,
        ip,
      });
      res.status(result.kind === 'create' ? 201 : 200).json(result);
    }),
  );

  /** What the update page is allowed to offer, without leaking any records. */
  router.get('/contribute/capabilities', (req, res) => {
    const signedIn = req.tier === 'family' || req.tier === 'admin';
    res.json({
      enabled: config.contributions.enabled,
      requiresFamilyCode: config.contributions.requireFamilyCode,
      canEdit: config.contributions.enabled && (signedIn || !config.contributions.requireFamilyCode),
      autoVerify: config.contributions.autoVerify,
      tier: req.tier,
    });
  });

  return router;
}
