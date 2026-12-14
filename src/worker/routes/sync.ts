import { Hono } from 'hono';
import type { SyncOperation } from '../../shared/types';
import { logInfo } from '../lib/logger';
import { parseJsonObject } from '../lib/validation';
import { type AppEnv, authMiddleware, getRequestNow } from '../middleware/auth';
import {
  InvalidSyncCursorError,
  MAX_SYNC_PUSH_OPS,
  SyncBatchLimitError,
  processSyncPull,
  processSyncPush,
} from '../services/sync-engine';

export function createSyncRoutes() {
  const router = new Hono<AppEnv>();

  router.use('*', authMiddleware);

  router.post('/push', async (c) => {
    const body = await parseJsonObject(c);
    if (!body) {
      return c.json({ error: 'Invalid JSON request body' }, 400);
    }

    const rawOps = body.ops !== undefined ? body.ops : body.operations;
    if (!Array.isArray(rawOps)) {
      return c.json({ error: 'ops array is required' }, 400);
    }
    if (rawOps.length > MAX_SYNC_PUSH_OPS) {
      return c.json(
        { error: `Maximum ${MAX_SYNC_PUSH_OPS} sync operations allowed per push request` },
        400,
      );
    }

    const session = c.get('session');
    const db = c.get('db');
    const now = getRequestNow(c);

    try {
      const response = await processSyncPush(
        db,
        session,
        rawOps as SyncOperation[],
        now,
      );

      let applied = 0;
      let duplicate = 0;
      let skippedStale = 0;
      let rejected = 0;
      for (const r of response.results) {
        if (r.status === 'applied') applied++;
        else if (r.status === 'duplicate') duplicate++;
        else if (r.status === 'skipped_stale') skippedStale++;
        else rejected++;
      }

      logInfo('sync_push_processed', {
        requestId: c.get('requestId'),
        familyId: session.familyId,
        memberId: session.memberId,
        totalOps: rawOps.length,
        applied,
        duplicate,
        skippedStale,
        rejected,
      });

      return c.json(response, 200);
    } catch (error) {
      if (error instanceof SyncBatchLimitError) {
        return c.json({ error: error.message }, 400);
      }
      throw error;
    }
  });

  router.get('/pull', async (c) => {
    const since = c.req.query('since');
    const session = c.get('session');
    const db = c.get('db');
    const now = getRequestNow(c);

    try {
      const response = await processSyncPull(db, session, since, now);

      logInfo('sync_pull_processed', {
        requestId: c.get('requestId'),
        familyId: session.familyId,
        memberId: session.memberId,
        fullBootstrap: response.fullBootstrap,
        viewScope: session.viewScope,
        txCount: response.transactions.length,
      });

      return c.json(response, 200);
    } catch (error) {
      if (error instanceof InvalidSyncCursorError) {
        return c.json({ error: error.message }, 400);
      }
      throw error;
    }
  });

  return router;
}
