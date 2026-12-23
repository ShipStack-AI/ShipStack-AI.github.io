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
import type { Config } from './config.js';
import type { Modules } from './modules.js';

type Env = { Variables: { userId: string; email: string } };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** No text/html or image/svg+xml: the memory adapter serves uploads from this origin. */
const UPLOAD_TYPES = ['image/png', 'image/jpeg', 'application/pdf', 'text/plain'];
const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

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

  // ---- auth: sign-up, verify, sign-in, session, sign-out, password reset --------------------
  app.all('/auth/*', async (c) => {
    const ip = getConnInfo(c).remote.address ?? 'unknown'; // behind a proxy: read its header
    // auth limits per IP and email; this also stops one IP trying many addresses.
    if (c.req.method === 'POST') await limit(c, m.limits.authByIp, `auth:${ip}`);
    m.clientIps.set(c.req.raw, ip);
    return m.auth.handler(c.req.raw);
  });

  // ---- called by others, authenticated by signature instead of a cookie ----------------------
  app.post('/billing/webhook', (c) => m.billing.handleWebhook(c.req.raw));

  app.all('/_storage/*', bodyLimit({ maxSize: MAX_UPLOAD_BYTES }), async (c) => {
    const res = await m.files.handleRequest(c.req.raw);
    res.headers.set('x-content-type-options', 'nosniff');
    res.headers.set('content-disposition', 'attachment');
    return res;
  });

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

  // ---- teams and members ---------------------------------------------------------------------
  api.post('/teams', async (c) => {
    const name = text(await body(c), 'name');
    const id = randomUUID();
    await pool.query('INSERT INTO teams (id, name) VALUES ($1, $2)', [id, name]);
    await m.rbac.assign(c.get('userId'), 'owner', { tenantId: id });
    return c.json({ id, name }, 201);
  });

  api.post('/teams/:teamId/members', can('members:manage'), async (c) => {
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

  // ---- projects ------------------------------------------------------------------------------
  api.get('/teams/:teamId/projects', can('projects:read'), async (c) => {
    const { rows } = await pool.query(
      'SELECT id, name FROM projects WHERE team_id = $1 ORDER BY created_at, id',
      [c.req.param('teamId')],
    );
    return c.json({ projects: rows });
  });

  api.post('/teams/:teamId/projects', can('projects:create'), async (c) => {
    await limit(c, m.limits.createProject, `projects:${c.get('userId')}`);
    const teamId = c.req.param('teamId');
    const name = text(await body(c), 'name');
    const { features } = await m.billing.getEntitlements(teamId); // the team is the customer
    const max = Number(features.maxProjects);

    const id = randomUUID();
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      // Lock the team row so two parallel requests cannot both take the last free slot.
      await client.query('SELECT 1 FROM teams WHERE id = $1 FOR UPDATE', [teamId]);
      const count = await client.query(
        'SELECT count(*)::int AS n FROM projects WHERE team_id = $1',
        [teamId],
      );
      if (count.rows[0].n >= max) fail(402, `Your plan allows ${max} projects`);
      await client.query(
        'INSERT INTO projects (id, team_id, name, created_by) VALUES ($1, $2, $3, $4)',
        [id, teamId, name, c.get('userId')],
      );
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }

    // The project exists now, so a queueing problem is logged rather than returned.
    await m.webhooks
      .send({ type: 'project.created', tenantId: teamId, data: { id, teamId, name } })
      .catch((err) => console.error('webhook not queued', err));
    return c.json({ id, name }, 201);
  });

  // ---- outbound webhooks ---------------------------------------------------------------------
  api.post('/teams/:teamId/webhooks', can('webhooks:manage'), async (c) => {
    const url = text(await body(c), 'url');
    const endpoint = await m.webhooks.createEndpoint({
      url,
      events: ['project.created'],
      tenantId: c.req.param('teamId'),
    });
    // The signing secret is shown once.
    return c.json({ id: endpoint.id, url: endpoint.url, secret: endpoint.secret }, 201);
  });

  // ---- billing -------------------------------------------------------------------------------
  api.get('/teams/:teamId/billing', can('billing:manage'), async (c) =>
    c.json(await m.billing.getEntitlements(c.req.param('teamId'))),
  );

  api.post('/teams/:teamId/billing/checkout', can('billing:manage'), async (c) => {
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
        fake.subscriptionEvent(
          'subscription.created',
          {
            id: `sub_dev_${teamId}`,
            providerCustomerId: customer?.providerCustomerId ?? `cus_dev_${teamId}`,
            priceIds: [config.proPriceId],
            customerRefHint: teamId,
          },
          // The fake's default event ids repeat after a restart and would count as duplicates.
          { id: `evt_dev_${randomUUID()}` },
        ),
      );
      return c.json(await m.billing.processWebhook(event.body, event.signature));
    });
  }

  // ---- file uploads --------------------------------------------------------------------------
  api.post('/teams/:teamId/uploads', can('files:upload'), async (c) => {
    const input = await body(c);
    const fileName = text(input, 'fileName').replace(/[^A-Za-z0-9._-]/g, '_');
    const contentType = text(input, 'contentType');
    const size = Number(input.size);
    if (!UPLOAD_TYPES.includes(contentType))
      fail(400, `contentType must be one of ${UPLOAD_TYPES.join(', ')}`);
    if (!Number.isInteger(size) || size < 1 || size > MAX_UPLOAD_BYTES) {
      fail(400, `size must be 1 to ${MAX_UPLOAD_BYTES} bytes`);
    }
    const key = `teams/${c.req.param('teamId')}/${randomUUID()}-${fileName}`;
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
