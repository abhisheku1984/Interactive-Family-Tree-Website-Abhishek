/**
 * The gallery: what everyone can see, and what only an administrator can change.
 *
 * Uploads arrive as base64 inside JSON (`{ filename, mimeType, data }`) rather
 * than multipart, so the server keeps its single dependency (Express) and the
 * body limit stays a per-route decision instead of a global one.
 */
import express from 'express';
import { config } from '../config.js';
import { logger } from '../lib/logger.js';
import { MediaError } from '../media.js';
import { asyncHandler, requireCsrf, requireTier } from '../middleware.js';

/** Public: the list the overview page draws, and the files themselves. */
export function createMediaPublicRouter(media) {
  const router = express.Router();

  router.get(
    '/media',
    asyncHandler(async (req, res) => {
      if (!media) {
        res.json({ enabled: false, items: [] });
        return;
      }
      const items = await media.list();
      res.json({
        enabled: true,
        maxBytes: media.maxBytes,
        items: items.map((item) => ({
          id: item.id,
          kind: item.kind,
          url: `/media/${item.file}`,
          caption: item.caption,
          year: item.year,
          addedAt: item.addedAt,
        })),
      });
    }),
  );

  return router;
}

/** The files themselves: GET /media/<name>, only if the manifest lists them. */
export function createMediaFileRouter(media) {
  const router = express.Router();

  router.get(
    '/media/:name',
    asyncHandler(async (req, res) => {
      if (!media) return res.status(404).end();

      // Local store: a file on this disk. Supabase store: the bytes are fetched
      // from the bucket, because nothing is on this disk to send.
      const file = await media.pathFor(req.params.name);
      if (file) {
        res.setHeader('Cache-Control', 'public, max-age=86400');
        res.sendFile(file);
        return;
      }

      if (typeof media.readFile === 'function') {
        const stored = await media.readFile(req.params.name);
        if (!stored) return res.status(404).end();
        res.setHeader('Content-Type', stored.contentType);
        res.setHeader('Cache-Control', 'public, max-age=86400');
        res.send(stored.body);
        return;
      }

      res.status(404).end();
    }),
  );

  return router;
}

/** Administrator: add and remove. */
export function createMediaAdminRouter(media) {
  const router = express.Router();

  router.use(requireTier('admin'));

  router.post(
    '/media',
    requireCsrf(),
    asyncHandler(async (req, res) => {
      if (!config.media.enabled || !media) {
        throw new MediaError('The gallery is switched off on this deployment (MEDIA_ENABLED=false).', {
          status: 400,
          code: 'media_disabled',
        });
      }

      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const raw = String(body.data ?? '');
      // Accept a data URL or bare base64; strip the prefix either way.
      const base64 = raw.includes(',') ? raw.slice(raw.indexOf(',') + 1) : raw;
      let buffer;
      try {
        buffer = Buffer.from(base64, 'base64');
      } catch {
        throw new MediaError('That file could not be read. Try choosing it again.');
      }

      const item = await media.add({
        filename: body.filename,
        mimeType: body.mimeType,
        data: buffer,
        caption: body.caption,
        year: body.year,
      });

      logger.info('Media added', { id: item.id, kind: item.kind, bytes: buffer.length });
      res.status(201).json({
        ok: true,
        item: {
          id: item.id,
          kind: item.kind,
          url: `/media/${item.file}`,
          caption: item.caption,
          year: item.year,
          addedAt: item.addedAt,
        },
      });
    }),
  );

  router.delete(
    '/media/:id',
    requireCsrf(),
    asyncHandler(async (req, res) => {
      if (!media) throw new MediaError('The gallery is switched off on this deployment.', { status: 400, code: 'media_disabled' });
      const item = await media.remove(req.params.id);
      logger.info('Media removed', { id: item.id });
      res.json({ ok: true, id: item.id });
    }),
  );

  return router;
}
