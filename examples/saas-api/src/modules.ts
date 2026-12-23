// The wiring: every ShipStack module is created here and nowhere else.
import { createAuth, type AuthEmail } from '@shipstack-ai/auth';
import { argon2Hasher } from '@shipstack-ai/auth/argon2';
import { postgresStore as authStore } from '@shipstack-ai/auth/postgres';
import { createBilling, definePlans, type BillingProvider } from '@shipstack-ai/billing';
import { fakeProvider } from '@shipstack-ai/billing/fake';
import { postgresStore as billingStore } from '@shipstack-ai/billing/postgres';
import { createFileStorage } from '@shipstack-ai/file-storage';
import { memoryAdapter as memoryFiles } from '@shipstack-ai/file-storage/memory';
import { createJobs } from '@shipstack-ai/jobs';
import { postgresAdapter as jobsAdapter } from '@shipstack-ai/jobs/postgres';
import {
  createNotifications,
  type DeliverPayload as DeliverEmail,
  type EmailAdapter,
} from '@shipstack-ai/notifications';
import { consoleEmailAdapter } from '@shipstack-ai/notifications/memory';
import { smtpAdapter } from '@shipstack-ai/notifications/smtp';
import { createRateLimiter, slidingWindow } from '@shipstack-ai/rate-limit';
import { memoryStore as limitStore } from '@shipstack-ai/rate-limit/memory';
import { createRbac, defineRoles } from '@shipstack-ai/rbac';
import { postgresStore as rbacStore } from '@shipstack-ai/rbac/postgres';
import { createWebhooks, type DeliverPayload as DeliverWebhook } from '@shipstack-ai/webhooks';
import { postgresStore as webhooksStore } from '@shipstack-ai/webhooks/postgres';
import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { PgBoss } from 'pg-boss';
import type { Config } from './config.js';
import { templates } from './emails.js';

export const roles = defineRoles({
  member: ['projects:read', 'projects:create', 'files:read', 'files:upload'],
  admin: {
    inherits: ['member'],
    permissions: ['members:manage', 'billing:manage', 'webhooks:manage'],
  },
  owner: { inherits: ['admin'] },
});

export type Modules = Awaited<ReturnType<typeof createModules>>;

export async function createModules(
  config: Config,
  pool: pg.Pool,
  overrides: { email?: EmailAdapter } = {},
) {
  // console, minus debug (webhooks logs every delivery there, response body included).
  const logger = { debug: () => {}, info: console.info, warn: console.warn, error: console.error };

  // Jobs: a Postgres queue. notifications and webhooks only see its `enqueue` method.
  const boss = new PgBoss({ connectionString: config.databaseUrl });
  const jobs = createJobs({
    // Job payloads contain email tokens in clear text, so keep finished jobs only as long as a
    // token lives (the default is 7 days).
    adapter: jobsAdapter({ boss, logger, retentionSeconds: 3600, pollingIntervalSeconds: 0.5 }),
    logger,
  });

  const notifications = createNotifications({
    from: config.from,
    templates,
    adapters: {
      email:
        overrides.email ??
        (config.smtp ? smtpAdapter({ smtp: config.smtp }) : consoleEmailAdapter()),
    },
    queue: jobs,
    logger,
  });

  // auth hands every email to notifications, which queues it for the worker.
  async function sendEmail(mail: AuthEmail): Promise<void> {
    if (mail.type === 'account_exists') {
      await notifications.notify({ to: mail.to, template: 'accountExists' });
      return;
    }
    const template = mail.type === 'verify_email' ? 'verifyEmail' : 'resetPassword';
    await notifications.notify({ to: mail.to, template, data: { token: mail.token } });
  }

  // Rate limits are per process. Use @shipstack-ai/rate-limit/redis with several instances.
  const limiter = (limit: number) =>
    createRateLimiter({ store: limitStore(), algorithm: slidingWindow(limit, '1m') });

  // auth's handler only gets the Request, so the server records each request's address here.
  const clientIps = new WeakMap<Request, string>();

  const users = authStore({ client: pool });
  const auth = createAuth({
    store: users,
    hasher: argon2Hasher(),
    sendEmail,
    rateLimiter: limiter(10),
    clientIp: (req) => clientIps.get(req),
    secureCookies: config.appUrl.startsWith('https:'),
    trustedOrigins: [config.appUrl],
    logger,
  });

  const rbac = createRbac({ roles, store: rbacStore({ client: pool }), logger });

  // Billing: Stripe when its key is set, otherwise the fake provider.
  const fake = fakeProvider({ webhookSecret: randomUUID() });
  let provider: BillingProvider = {
    ...fake,
    // The fake numbers its customers from 1 in every process, which collides with rows already
    // in Postgres, so give them unique ids.
    createCustomer: async () => ({ id: `cus_dev_${randomUUID()}` }),
  };
  if (config.stripe) {
    const { stripeProvider } = await import('@shipstack-ai/billing/stripe');
    provider = stripeProvider({
      secretKey: config.stripe.stripeSecretKey,
      webhookSecret: config.stripe.stripeWebhookSecret,
    });
  }
  const billingData = billingStore({ client: pool });
  const billing = createBilling({
    plans: definePlans({
      free: { features: { maxProjects: 3 } },
      pro: { stripePriceId: config.proPriceId, features: { maxProjects: 100 } },
    }),
    defaultPlan: 'free',
    provider,
    store: billingData,
    allowedRedirectOrigins: [config.appUrl],
    logger,
  });

  const webhooks = createWebhooks({
    store: webhooksStore({ client: pool }),
    queue: jobs,
    // By default only https URLs on public addresses are accepted (SSRF protection).
    allowHttp: config.allowInsecureWebhooks,
    allowPrivateNetworks: config.allowInsecureWebhooks,
    logger,
  });

  // Files stay in memory and vanish on restart. Swap in @shipstack-ai/file-storage/s3 for real use.
  const files = memoryFiles({ baseUrl: `${config.appUrl}/_storage` });
  const storage = createFileStorage({ adapter: files, logger });

  return {
    auth,
    users,
    clientIps,
    rbac,
    jobs,
    notifications,
    billing,
    billingData,
    /** Set only when the fake provider is in use. */
    fakeBilling: config.stripe ? undefined : fake,
    webhooks,
    storage,
    files,
    limits: { authByIp: limiter(30), createProject: limiter(20) },
  };
}

/** The background workers. They run in the API process; they could run in their own. */
export async function startWorkers({ jobs, notifications, webhooks }: Modules): Promise<void> {
  // The braces matter: a job handler returns nothing, and both deliver() methods return a result.
  await jobs.worker<DeliverEmail>('notifications.deliver', async (job) => {
    await notifications.deliver(job);
  });
  await jobs.worker<DeliverWebhook>('webhooks.deliver', async (job) => {
    await webhooks.deliver(job);
  });
}
