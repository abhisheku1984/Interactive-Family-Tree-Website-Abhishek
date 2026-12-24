/**
 * Contribution endpoint: the website's own update form.
 *
 * A family member (family access code) may correct their own record or add a
 * relative. With approval switched on — the default — the change is held in
 * the review queue and the site keeps showing the current record until the
 * administrator accepts it. With `CONTRIBUTIONS_AUTO_VERIFY=true` it is applied
 * immediately and the cached snapshot is dropped so the change is visible on
 * the very next request.
 *
 * An administrator editing from the same form publishes directly: they are the
 * person who would be approving it.
 */
import express from 'express';
import { config } from '../config.js';
import { asyncHandler, requireCsrf } from '../middleware.js';
import { createRateLimiter } from '../lib/rateLimit.js';
import { logger } from '../lib/logger.js';

const HOUR_MS = 60 * 60 * 1000;

export function createContributeRouter(repo, { backups = null, review = null } = {}) {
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
      const fields = body.fields && typeof body.fields === 'object' && !Array.isArray(body.fields) ? body.fields : {};

      // An administrator is the approver, so their own edit goes straight in.
      const publish = req.tier === 'admin' ? true : null;

      const result = await repo.contribute({
        kind: typeof body.kind === 'string' ? body.kind : undefined,
        personId: typeof body.personId === 'string' ? body.personId : null,
        fields,
        publish,
      });

      let response = result;
      if (result.staged && review) {
        const item = await review.add({
          kind: result.kind,
          personId: result.personId,
          changes: result.changes,
          // The proposal is applied later from these exact values, so they are
          // stored alongside the readable before/after list.
          fields: Object.fromEntries(result.changes.map((change) => [change.field, change.to])),
          submittedBy: typeof body.submittedBy === 'string' ? body.submittedBy : '',
          note: typeof body.note === 'string' ? body.note : '',
        });
        response = {
          ...result,
          pendingId: item.id,
          waiting: await review.count(),
          message:
            'Thank you — this has gone to the family administrator. It will appear on the site once they approve it.',
        };
        logger.info('Contribution held for approval', {
          proposalId: item.id,
          kind: item.kind,
          personId: item.personId,
          ip,
        });
      }

      limiter.record(key);
      // Keep a copy in version control when the family asked for that.
      backups?.schedule();
      logger.info('Contribution accepted', {
        kind: response.kind,
        personId: response.personId,
        tier: req.tier,
        staged: Boolean(response.staged),
        ip,
      });
      res.status(response.kind === 'create' && !response.staged ? 201 : 200).json(response);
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
      // Whether the form should ask who is sending the change.
      askName: !config.contributions.autoVerify && req.tier !== 'admin',
      tier: req.tier,
    });
  });

  return router;
}
