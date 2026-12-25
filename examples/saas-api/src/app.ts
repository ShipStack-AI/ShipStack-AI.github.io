import { isShipStackError } from '@shipstack-ai/auth';
import { rateLimitHeaders, type RateLimiter } from '@shipstack-ai/rate-limit';
import { getConnInfo } from '@hono/node-server/conninfo';
import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { createMiddleware } from 'hono/factory';
import { HTTPException } from 'hono/http-exception';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { clientIp } from './client-ip.js';
import type { Config } from './config.js';
import { withLock } from './db.js';
import { FREE_PROJECT_LIMIT, type Modules } from './modules.js';
import { choosePassword, PASSWORD_PAGES } from './pages.js';

type Env = { Variables: { userId: string; email: string } };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** No text/html or image/svg+xml: the memory adapter serves uploads from this origin. */
const UPLOAD_TYPES = ['image/png', 'image/jpeg', 'application/pdf', 'text/plain'];
const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
/** Limits that do not depend on the plan. */
const MAX_TEAMS_PER_USER = 5;
const MAX_WEBHOOKS_PER_TEAM = 5;
const MAX_UPLOADS_PER_TEAM = 20;

const fail = (status: ContentfulStatusCode, message: string): never => {
  throw new HTTPException(status, { res: Response.json({ error: { message } }, { status }) });
};

/** Requiring JSON also blocks cross-site HTML forms. */
async function body(c: Context): Promise<Record<string, unknown>> {
  if (!c.req.header('content-type')?.startsWith('application/json')) {
    fail(415, 'Content-Type must be application/json');
  }
  const value: unknown = await c.req.json().catch(() => null);
  if (typeof value !== 'object' || value === null) fail(400, 'Body must be a JSON object');
  return value as Record<string, unknown>;
}

function text(input: Record<string, unknown>, name: string): string {
  const value = input[name];
  const trimmed = typeof value === 'string' ? value.trim() : '';
  if (!trimmed || trimmed.length > 200 || /\p{Cc}/u.test(trimmed)) {
    fail(400, `"${name}" must be 1 to 200 characters`);
  }
  return trimmed;
}

async function limit(c: Context, limiter: RateLimiter, key: string): Promise<void> {
  const result = await limiter.limit(key);
  if (result.success) return;
  throw new HTTPException(429, {
    res: new Response(JSON.stringify({ error: { message: 'Too many requests' } }), {
      status: 429,
      headers: rateLimitHeaders(result, { headers: { 'content-type': 'application/json' } }),
    }),
  });
}

export function createApp(config: Config, pool: pg.Pool, m: Modules) {
  const app = new Hono<Env>();
  // Upload URLs handed out per team. Kept in memory like the files; with S3, count in Postgres.
  const uploads = new Map<string, number>();

  app.onError((err, c) => {
    if (err instanceof HTTPException) return err.getResponse();
    // Module errors carry a stable code and an HTTP status.
    if (isShipStackError(err) && err.status < 500) {
      return c.json(
        { error: { code: err.code, message: err.message } },
        err.status as ContentfulStatusCode,
      );
    }
    console.error(err);
    return c.json({ error: { message: 'Internal error' } }, 500);
  });

  // ---- the pages behind the emailed links ----------------------------------------------------
  for (const page of PASSWORD_PAGES) app.get(page, () => choosePassword(page));

  // ---- auth: sign-up, choosing a password, sign-in, session, sign-out, password reset --------
  app.all('/auth/*', async (c) => {
    const ip = clientIp(
      getConnInfo(c).remote.address,
      c.req.header('x-forwarded-for'),
      config.trustedProxyHops,
    );
    // auth limits per IP and email; this also stops one IP trying many addresses.
    if (c.req.method === 'POST') await limit(c, m.limits.authByIp, `auth:${ip}`);
    m.clientIps.set(c.req.raw, ip);
    return m.auth.handler(c.req.raw);
  });

  // ---- called by others, authenticated by signature instead of a cookie ----------------------
  app.post('/billing/webhook', (c) => m.billing.handleWebhook(c.req.raw));

  // The signature in the URL limits what can be uploaded, and the adapter enforces it.
  app.all('/_storage/*', (c) => m.files.handleRequest(c.req.raw));

  // ---- everything below needs a session ------------------------------------------------------
  const signedIn = createMiddleware<Env>(async (c, next) => {
    // CSRF: the session is a cookie, so refuse requests a browser sends from another site.
    const origin = c.req.header('origin');
    const site = c.req.header('sec-fetch-site');
    const crossSite = origin
      ? origin !== config.appUrl
      : site !== undefined && site !== 'same-origin' && site !== 'none';
    if (c.req.method !== 'GET' && crossSite) fail(403, 'Origin not allowed');

    const session = await m.auth.getSession(c.req.raw);
    if (!session) return fail(401, 'Sign in first');
    c.set('userId', session.user.id);
    c.set('email', session.user.email);
    await next();
  });

  /** Signed in AND holding `permission` in the team named in the URL. */
  const can = (permission: string) =>
    createMiddleware<Env>(async (c, next) => {
      const teamId = c.req.param('teamId') ?? '';
      if (!UUID.test(teamId)) fail(404, 'Not found');
      await m.rbac.assert({ id: c.get('userId') }, permission, { tenantId: teamId });
      await next();
    });

  const api = new Hono<Env>();
  api.use(bodyLimit({ maxSize: 16 * 1024 }), signedIn);

  /** A rate limit for one kind of write by one user. */
  const perUser = (action: string) =>
    createMiddleware<Env>(async (c, next) => {
      await limit(c, m.limits.perUser, `${action}:${c.get('userId')}`);
      await next();
    });

  // ---- teams and members ---------------------------------------------------------------------
  api.post('/teams', perUser('teams'), async (c) => {
    const name = text(await body(c), 'name');
    const id = randomUUID();
    const userId = c.get('userId');
    await withLock(pool, `teams:${userId}`, async (db) => {
      const { rows } = await db.query(
        'SELECT count(*)::int AS n FROM teams WHERE created_by = $1',
        [userId],
      );
      if (rows[0].n >= MAX_TEAMS_PER_USER) fail(409, `You can create ${MAX_TEAMS_PER_USER} teams`);
      await db.query('INSERT INTO teams (id, name, created_by) VALUES ($1, $2, $3)', [
        id,
        name,
        userId,
      ]);
    });
    try {
      await m.rbac.assign(userId, 'owner', { tenantId: id });
    } catch (err) {
      await pool.query('DELETE FROM teams WHERE id = $1', [id]); // nobody could ever use it
      throw err;
    }
    return c.json({ id, name }, 201);
  });

  api.post('/teams/:teamId/members', can('members:manage'), perUser('members'), async (c) => {
    const input = await body(c);
    const email = text(input, 'email').toLowerCase();
    const role = text(input, 'role');
    if (role !== 'member' && role !== 'admin') fail(400, 'role must be "member" or "admin"');
    const user = await m.users.getUserByEmail(email);
    if (user?.emailVerifiedAt) {
      await m.rbac.assign(user.id, role, { tenantId: c.req.param('teamId') });
    }
    // The same answer either way, so this cannot be used to find out who has an account.
    return c.json({ status: 'accepted' }, 202);
  });

  /** The team is the billing customer. */
  async function projectLimit(teamId: string): Promise<number> {
    const { features } = await m.billing.getEntitlements(teamId);
    if (typeof features.maxProjects === 'number') return features.maxProjects;
    // For example an active subscription to a price that is not in definePlans(): features is {}.
    console.error(`team ${teamId}: subscription gives no project limit, applying the free one`);
    return FREE_PROJECT_LIMIT;
  }

  // ---- projects ------------------------------------------------------------------------------
  api.get('/teams/:teamId/projects', can('projects:read'), async (c) => {
    const { rows } = await pool.query(
      'SELECT id, name FROM projects WHERE team_id = $1 ORDER BY created_at, id',
      [c.req.param('teamId')],
    );
    return c.json({ projects: rows });
  });

  api.post('/teams/:teamId/projects', can('projects:create'), perUser('projects'), async (c) => {
    const teamId = c.req.param('teamId') as string;
    const name = text(await body(c), 'name');
    const max = await projectLimit(teamId);
    const id = randomUUID();
    // The lock stops two parallel requests from both taking the last free slot.
    await withLock(pool, `projects:${teamId}`, async (db) => {
      const { rows } = await db.query(
        'SELECT count(*)::int AS n FROM projects WHERE team_id = $1',
        [teamId],
      );
      if (rows[0].n >= max) fail(402, `Your plan allows ${max} projects`);
      await db.query(
        'INSERT INTO projects (id, team_id, name, created_by) VALUES ($1, $2, $3, $4)',
        [id, teamId, name, c.get('userId')],
      );
    });

    // The project exists now, so a queueing problem is logged rather than returned.
    await m.webhooks
      .send({ type: 'project.created', tenantId: teamId, data: { id, teamId, name } })
      .catch((err) => console.error('webhook not queued', err));
    return c.json({ id, name }, 201);
  });

  // ---- outbound webhooks ---------------------------------------------------------------------
  api.post('/teams/:teamId/webhooks', can('webhooks:manage'), perUser('webhooks'), async (c) => {
    const url = text(await body(c), 'url');
    const tenantId = c.req.param('teamId') as string;
    const endpoint = await m.webhooks.createEndpoint({
      url,
      events: ['project.created'],
      tenantId,
    });
    // Counting after creating means parallel requests cannot end up over the limit.
    if ((await m.webhooks.listEndpoints({ tenantId })).length > MAX_WEBHOOKS_PER_TEAM) {
      await m.webhooks.deleteEndpoint(endpoint.id);
      fail(409, `A team can have ${MAX_WEBHOOKS_PER_TEAM} webhook endpoints`);
    }
    // The signing secret is shown once.
    return c.json({ id: endpoint.id, url: endpoint.url, secret: endpoint.secret }, 201);
  });

  // ---- billing -------------------------------------------------------------------------------
  api.get('/teams/:teamId/billing', can('billing:manage'), async (c) =>
    c.json(await m.billing.getEntitlements(c.req.param('teamId'))),
  );

  const canBuy = [can('billing:manage'), perUser('checkout')] as const;
  api.post('/teams/:teamId/billing/checkout', ...canBuy, async (c) => {
    const teamId = c.req.param('teamId');
    const session = await m.billing.createCheckoutSession(teamId, {
      planId: 'pro',
      email: c.get('email'),
      successUrl: `${config.appUrl}/teams/${teamId}?checkout=success`,
      cancelUrl: `${config.appUrl}/teams/${teamId}?checkout=cancel`,
    });
    return c.json({ url: session.url });
  });

  // With the fake provider nobody sends billing webhooks, so this plays Stripe's part.
  const fake = m.fakeBilling;
  if (fake) {
    api.post('/dev/teams/:teamId/upgrade', can('billing:manage'), async (c) => {
      const teamId = c.req.param('teamId');
      const customer = await m.billingData.getCustomerByRef(teamId);
      const event = await fake.signedEvent(
        fake.subscriptionEvent('subscription.created', {
          id: `sub_dev_${teamId}`,
          providerCustomerId: customer?.providerCustomerId ?? `cus_dev_${teamId}`,
          priceIds: [config.proPriceId],
          customerRefHint: teamId,
        }),
      );
      return c.json(await m.billing.processWebhook(event.body, event.signature));
    });
  }

  // ---- file uploads --------------------------------------------------------------------------
  api.post('/teams/:teamId/uploads', can('files:upload'), perUser('uploads'), async (c) => {
    const input = await body(c);
    const fileName = text(input, 'fileName').replace(/[^A-Za-z0-9._-]/g, '_');
    const contentType = text(input, 'contentType');
    const size = Number(input.size);
    if (!UPLOAD_TYPES.includes(contentType))
      fail(400, `contentType must be one of ${UPLOAD_TYPES.join(', ')}`);
    if (!Number.isInteger(size) || size < 1 || size > MAX_UPLOAD_BYTES) {
      fail(400, `size must be 1 to ${MAX_UPLOAD_BYTES} bytes`);
    }
    const teamId = c.req.param('teamId') as string;
    const issued = uploads.get(teamId) ?? 0;
    if (issued >= MAX_UPLOADS_PER_TEAM)
      fail(409, `A team can upload ${MAX_UPLOADS_PER_TEAM} files`);
    uploads.set(teamId, issued + 1);
    const key = `teams/${teamId}/${randomUUID()}-${fileName}`;
    // The URL is only good for this key, content type and size.
    const upload = await m.storage.signedUploadUrl(key, { contentType, contentLength: size });
    return c.json({ key, ...upload }, 201);
  });

  api.get('/teams/:teamId/files', can('files:read'), async (c) => {
    const { objects } = await m.storage.list(`teams/${c.req.param('teamId')}/`);
    const files = await Promise.all(
      objects.map(async ({ key, size }) => ({
        key,
        size,
        url: (await m.storage.signedDownloadUrl(key)).url,
      })),
    );
    return c.json({ files });
  });

  app.route('/', api);
  return app;
}
