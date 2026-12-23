import { serve } from '@hono/node-server';
import type { Server } from 'node:http';
import { createApp } from './app.js';
import type { Config } from './config.js';
import { createPool, migrate } from './db.js';
import { createModules, type Overrides, startWorkers } from './modules.js';

/** How long shutdown waits for open requests before closing their connections. */
const SHUTDOWN_MS = 5000;

/** Migrates, starts the workers and listens. `stop()` shuts all of it down. */
export async function startServer(
  config: Config,
  overrides: Overrides & { shutdownMs?: number } = {},
) {
  const pool = createPool(config.databaseUrl);
  await migrate(pool);
  const modules = await createModules(config, pool, overrides);
  await startWorkers(modules);
  const app = createApp(config, pool, modules);

  async function release(): Promise<void> {
    await modules.jobs.stop();
    await pool.end();
  }

  // Wait until the port is really ours, so that a port in use is an error and not a success.
  const server = await new Promise<Server>((resolve, reject) => {
    const s = serve({ fetch: app.fetch, port: config.port, hostname: config.host }, () =>
      resolve(s),
    ) as Server;
    s.once('error', reject);
  }).catch(async (err) => {
    await release();
    throw err;
  });

  async function stop(): Promise<void> {
    // A request that never finishes would otherwise block the shutdown.
    const deadline = setTimeout(
      () => server.closeAllConnections(),
      overrides.shutdownMs ?? SHUTDOWN_MS,
    );
    await new Promise((done) => server.close(done));
    clearTimeout(deadline);
    await release();
  }

  return { stop, modules };
}
