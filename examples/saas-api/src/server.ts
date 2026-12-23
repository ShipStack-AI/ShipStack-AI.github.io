import { serve } from '@hono/node-server';
import type { EmailAdapter } from '@shipstack-ai/notifications';
import { createApp } from './app.js';
import type { Config } from './config.js';
import { createPool, migrate } from './db.js';
import { createModules, startWorkers } from './modules.js';

/** Migrates, starts the workers and listens. Resolves with a function that shuts all of it down. */
export async function startServer(config: Config, overrides: { email?: EmailAdapter } = {}) {
  const pool = createPool(config.databaseUrl);
  await migrate(pool);
  const modules = await createModules(config, pool, overrides);
  await startWorkers(modules);
  const app = createApp(config, pool, modules);
  const server = serve({ fetch: app.fetch, port: config.port, hostname: config.host });

  return async function stop(): Promise<void> {
    await new Promise((done) => server.close(done));
    await modules.jobs.stop();
    await pool.end();
  };
}
