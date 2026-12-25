import express from 'express';
import { config } from '../config.js';
import { asyncHandler, requireCsrf, requireTier } from '../middleware.js';
import { badRequest } from '../lib/errors.js';
import { storageReport } from '../storage.js';
import { checkSupabase } from '../supabaseCheck.js';
import { CONTENT_GROUPS } from '../../../web/js/content-defaults.js';

export function createAdminRouter(repo) {
  const router = express.Router();

  router.use(requireTier('admin'));

  /** Download the whole archive as JSON. Contains contact details: admin only. */
  router.get(
    '/export',
    asyncHandler(async (req, res) => {
      const data = await repo.exportData();
      // A downloaded copy is meant to be everything, so it carries the changes
      // waiting for approval as well as the records themselves. The import path
      // reads only people and relationships, so this stays loadable.
      const pending = req.app.locals.review ? await req.app.locals.review.list() : [];
      const stamp = new Date().toISOString().slice(0, 10);
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="family-archive-${stamp}.json"`);
      res.setHeader('Cache-Control', 'no-store');
      res.send(`${JSON.stringify({ ...data, pending }, null, 2)}\n`);
    }),
  );

  /**
   * Load an archive file into this server.
   *
   * The counterpart of /export: a new deployment starts with an empty archive,
   * and hosting platforms without a shell cannot run the restore command, so an
   * administrator uploads the JSON instead. Validation and the rollback live in
   * the repository; this route only hands the file over.
   */
  router.post(
    '/import',
    requireCsrf(),
    asyncHandler(async (req, res) => {
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const archive = body.archive ?? body;
      const result = await repo.importArchive({ archive, actor: 'admin' });
      res.json(result);
    }),
  );

  router.get('/backup/status', (req, res) => {
    const status = req.app.locals.backups?.status() || { configured: false };
    res.json({
      ...status,
      autoBackup: config.github.autoBackup,
      path: config.github.backupPath,
      branch: config.github.backupBranch,
    });
  });

  router.post(
    '/backup/github',
    requireCsrf(),
    asyncHandler(async (req, res) => {
      const backup = req.app.locals.backup;
      if (!backup?.configured) {
        return res.status(501).json({
          error: {
            code: 'backup_not_configured',
            message:
              'GitHub backup is not set up. Add GITHUB_BACKUP_REPO=owner/repository and GITHUB_BACKUP_TOKEN to the server environment, restart, then try again.',
          },
        });
      }
      const data = await repo.exportData();
      const result = await backup.commit(JSON.stringify(data, null, 2), {
        message: `Family archive backup (${new Date().toISOString()})`,
      });
      res.json({ ok: true, ...result });
    }),
  );

  /**
   * Where the records actually live, and whether a redeploy would erase them.
   * Answers a question the dashboard could not answer before, which is how an
   * archive quietly sat on a temporary disk for months.
   */
  router.get('/storage', (req, res) => {
    res.json(storageReport(config));
  });

  /**
   * Ask Supabase what it thinks, one endpoint at a time. The site's own error
   * collapses every refusal into one sentence; this says which one it is.
   */
  /**
   * The page-text editor. The fields come from the shared defaults module, so
   * the screen offers exactly the keys the pages read — no more, no less.
   */
  router.get(
    '/content',
    asyncHandler(async (req, res) => {
      const store = req.app.locals.content;
      const state = store ? await store.read({ fresh: true }) : { values: {}, overrides: {}, updatedAt: null };
      res.json({
        groups: CONTENT_GROUPS,
        values: state.values,
        overrides: state.overrides,
        updatedAt: state.updatedAt,
        backend: store?.backend || 'none',
      });
    }),
  );

  router.put(
    '/content',
    requireCsrf(),
    asyncHandler(async (req, res) => {
      const store = req.app.locals.content;
      if (!store) return res.status(503).json({ error: { code: 'content_unavailable', message: 'Page text cannot be saved on this server.' } });
      const patch = req.body && typeof req.body === 'object' ? (req.body.values ?? req.body) : {};
      const saved = await store.save(patch);
      res.json({ ok: true, values: saved.values, overrides: saved.overrides, updatedAt: saved.updatedAt });
    }),
  );

  router.get(
    '/supabase-check',
    asyncHandler(async (req, res) => {
      const report = await checkSupabase({
        url: config.supabase.url,
        serviceRoleKey: config.supabase.serviceRoleKey,
        peopleTable: config.supabase.peopleTable,
        relationshipsTable: config.supabase.relationshipsTable,
        bucket: config.supabase.mediaBucket,
      });
      res.json({ ...report, mode: config.sheets.mode, mediaBackend: config.media.backend });
    }),
  );

  router.get(
    '/overview',
    asyncHandler(async (req, res) => {
      const payload = await repo.adminOverview();
      res.json({ ...payload, fields: repo.fieldLabels, storage: storageReport(config) });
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

  /** Save the tree's left-to-right arrangement (Arrange mode on /tree). */
  router.post(
    '/tree/order',
    requireCsrf(),
    asyncHandler(async (req, res) => {
      const entries = req.body?.entries;
      const result = await repo.setTreeOrder(entries);
      res.json(result);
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
