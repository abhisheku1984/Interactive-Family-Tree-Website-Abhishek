import express from 'express';
import { asyncHandler, requireCsrf, requireTier } from '../middleware.js';
import { badRequest } from '../lib/errors.js';

export function createAdminRouter(repo) {
  const router = express.Router();

  router.use(requireTier('admin'));

  router.get(
    '/overview',
    asyncHandler(async (req, res) => {
      const payload = await repo.adminOverview();
      res.json({ ...payload, fields: repo.fieldLabels });
    }),
  );

  router.post(
    '/sync',
    requireCsrf(),
    asyncHandler(async (req, res) => {
      repo.invalidate();
      const snapshot = await repo.getSnapshot({ force: true });
      res.json({
        ok: true,
        revision: snapshot.meta.revision,
        people: snapshot.graph.size,
        issues: snapshot.issueSummary,
        fetchedAt: snapshot.meta.fetchedAt,
      });
    }),
  );

  router.patch(
    '/person/:personId',
    requireCsrf(),
    asyncHandler(async (req, res) => {
      const patch = req.body?.patch;
      if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
        throw badRequest('Send { patch: { field: value, ... } }.');
      }
      const result = await repo.updatePerson(req.params.personId, patch, { actor: req.session?.role ?? 'admin' });
      res.json({ ok: true, ...result });
    }),
  );

  router.post(
    '/person/:personId/verify',
    requireCsrf(),
    asyncHandler(async (req, res) => {
      const status = String(req.body?.status ?? 'verified');
      const result = await repo.verifyPerson(req.params.personId, status, { actor: req.session?.role ?? 'admin' });
      res.json({ ok: true, ...result });
    }),
  );

  router.post(
    '/merge',
    requireCsrf(),
    asyncHandler(async (req, res) => {
      const primaryId = String(req.body?.primaryId ?? '');
      const duplicateId = String(req.body?.duplicateId ?? '');
      if (!primaryId || !duplicateId) throw badRequest('Both primaryId and duplicateId are required.');
      const result = await repo.mergePeople(primaryId, duplicateId, { actor: req.session?.role ?? 'admin' });
      res.json({ ok: true, ...result });
    }),
  );

  router.post(
    '/assign-ids',
    requireCsrf(),
    asyncHandler(async (req, res) => {
      const result = await repo.assignMissingIds({ actor: req.session?.role ?? 'admin' });
      res.json({ ok: true, ...result });
    }),
  );

  return router;
}
