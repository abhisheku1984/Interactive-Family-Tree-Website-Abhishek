import express from 'express';
import { asyncHandler } from '../middleware.js';
import { badRequest } from '../lib/errors.js';

export function createPublicRouter(repo) {
  const router = express.Router();

  /**
   * The words the site shows. Public on purpose: headings and the notice are
   * what a visitor reads before signing in, and none of it is family data.
   */
  router.get(
    '/content',
    asyncHandler(async (req, res) => {
      const store = req.app.locals.content;
      if (!store) return res.json({ values: {}, overrides: {}, updatedAt: null });
      const state = await store.read();
      res.setHeader('Cache-Control', 'no-cache');
      res.json({ values: state.values, updatedAt: state.updatedAt });
    }),
  );

  router.get(
    '/overview',
    asyncHandler(async (req, res) => {
      res.json(await repo.overview(req.tier));
    }),
  );

  router.get(
    '/tree',
    asyncHandler(async (req, res) => {
      const rootId = req.query.root ? String(req.query.root).toUpperCase() : null;
      const payload = await repo.tree(req.tier, { rootId });
      res.json(payload);
    }),
  );

  router.get(
    '/members',
    asyncHandler(async (req, res) => {
      const payload = await repo.members(req.tier, {
        q: req.query.q ? String(req.query.q) : '',
        branch: req.query.branch ? String(req.query.branch) : '',
        generation: req.query.generation !== undefined ? String(req.query.generation) : '',
        sort: req.query.sort ? String(req.query.sort) : 'name',
        page: req.query.page ? Number(req.query.page) : 1,
        pageSize: req.query.pageSize ? Number(req.query.pageSize) : 48,
      });
      res.json(payload);
    }),
  );

  router.get(
    '/person/:personId',
    asyncHandler(async (req, res) => {
      const personId = String(req.params.personId || '');
      if (!/^[A-Za-z0-9_-]{2,40}$/.test(personId)) throw badRequest('That Person ID is not in a valid format.');
      res.json(await repo.person(req.tier, personId));
    }),
  );

  router.get(
    '/history',
    asyncHandler(async (req, res) => {
      res.json(await repo.historyStories(req.tier));
    }),
  );

  // Lightweight revision probe so the UI can offer "new submissions available".
  router.get(
    '/revision',
    asyncHandler(async (req, res) => {
      const snapshot = await repo.getSnapshot();
      res.json({
        revision: snapshot.meta.revision,
        build: req.app.locals.buildId || 'dev',
        lastSyncedAt: snapshot.meta.fetchedAt,
        stale: Boolean(snapshot.stale),
        warning: snapshot.warning || null,
      });
    }),
  );

  return router;
}
