/**
 * The approval queue, for the administrator only.
 *
 * A proposal holds the submitted field values, so approving it needs no
 * reinterpretation: the same validated values that were held back are written
 * with `publish: true`, which bypasses the approval gate exactly once.
 */
import express from 'express';
import { logger } from '../lib/logger.js';
import { asyncHandler, requireCsrf, requireTier } from '../middleware.js';
import { ReviewError } from '../review.js';

export function createReviewAdminRouter(repo, review) {
  const router = express.Router();

  router.use(requireTier('admin'));

  router.get(
    '/pending',
    asyncHandler(async (req, res) => {
      if (!review) {
        res.json({ enabled: false, items: [], count: 0 });
        return;
      }
      const items = await review.list();
      res.json({ enabled: true, count: items.length, items });
    }),
  );

  router.post(
    '/pending/:id/approve',
    requireCsrf(),
    asyncHandler(async (req, res) => {
      if (!review) throw new ReviewError('Approvals are not switched on for this site.', { status: 400, code: 'review_disabled' });
      const item = await review.get(req.params.id);
      if (!item) throw new ReviewError('That request is no longer waiting — it may already have been handled.', { status: 404, code: 'proposal_not_found' });

      const result = await repo.contribute({
        kind: item.kind,
        personId: item.personId,
        fields: item.fields,
        publish: true,
      });

      // Only remove it once the archive accepted it, so a write that fails
      // leaves the proposal where the administrator can try again.
      await review.remove(item.id);
      logger.info('Held change approved', { proposalId: item.id, personId: result.personId, kind: item.kind });
      res.json({ ok: true, applied: result, proposalId: item.id });
    }),
  );

  router.post(
    '/pending/:id/discard',
    requireCsrf(),
    asyncHandler(async (req, res) => {
      if (!review) throw new ReviewError('Approvals are not switched on for this site.', { status: 400, code: 'review_disabled' });
      const item = await review.remove(req.params.id);
      logger.info('Held change discarded', { proposalId: item.id, personId: item.personId });
      res.json({ ok: true, discarded: item.id });
    }),
  );

  return router;
}
