import { createJobs } from '@shipstack-ai/jobs';
import { postgresAdapter } from '@shipstack-ai/jobs/postgres';
import { createWebhooks } from '@shipstack-ai/webhooks';
import { postgresStore } from '@shipstack-ai/webhooks/postgres';
import type { Pool } from 'pg';
import type { PgBoss } from 'pg-boss';

export async function startWebhooks(pool: Pool, boss: PgBoss) {
  const jobs = createJobs({ adapter: postgresAdapter({ boss }) });
  const store = postgresStore({ client: pool });
  const webhooks = createWebhooks({ store, queue: jobs });

  // Without this worker, messages are stored but never delivered.
  await jobs.worker('webhooks.deliver', webhooks.deliver);
  return { jobs, webhooks };
}
