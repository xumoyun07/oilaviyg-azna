import { Hono } from 'hono';
import { routePath } from 'hono/route';
import { createDb } from './db/client';
import type { WorkerEnv } from './env';
import { logError, logInfo } from './lib/logger';
import { type AppEnv } from './middleware/auth';
import { createAuthRoutes } from './routes/auth';
import { createFamilyRoutes } from './routes/family';
import { createSyncRoutes } from './routes/sync';
import { refreshCbuRates } from './services/rates';
import { purgeExpiredFamilies, purgeProcessedSyncOps } from './services/maintenance';

export interface AppDeps {
  turnstileFetcher?: typeof fetch;
  now?: () => Date;
}

export function createApp(deps: AppDeps = {}) {
  const app = new Hono<AppEnv>();

  app.onError((error, c) => {
    logError('unhandled_api_error', {
      requestId: c.get('requestId'),
      path: routePath(c),
      error,
    });
    return c.json({ error: 'Internal server error' }, 500);
  });

  app.use('/api/*', async (c, next) => {
    c.set('requestId', crypto.randomUUID());
    c.set('db', createDb(c.env.DB));
    if (deps.now) {
      c.set('getNow', deps.now);
    }
    await next();
    c.header('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    c.header('Pragma', 'no-cache');
    c.header('Referrer-Policy', 'no-referrer');
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('X-Frame-Options', 'DENY');
  });

  app.get('/api/health', (c) => c.json({ ok: true }, 200));

  app.route('/api/auth', createAuthRoutes({ turnstileFetcher: deps.turnstileFetcher }));
  app.route('/api/family', createFamilyRoutes());
  app.route('/api/sync', createSyncRoutes());

  app.all('/api/*', (c) => c.json({ error: 'Not found' }, 404));

  app.all('*', async (c) => {
    if (c.env?.ASSETS) {
      return c.env.ASSETS.fetch(c.req.raw);
    }
    return c.text('Not found', 404);
  });

  return app;
}

export const app = createApp();

export default {
  fetch: app.fetch,
  async scheduled(
    _controller: ScheduledController,
    env: WorkerEnv,
    _ctx: ExecutionContext,
  ): Promise<void> {
    const db = createDb(env.DB);
    const now = new Date();
    await refreshCbuRates(db);
    const prunedOps = await purgeProcessedSyncOps(db, now);
    const purgedFamilies = await purgeExpiredFamilies(db, now);
    logInfo('scheduled_maintenance_completed', { prunedOps, purgedFamilies });
  },
} satisfies ExportedHandler<WorkerEnv>;