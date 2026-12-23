# Example: a SaaS API with ShipStack

A small [Hono](https://hono.dev) and Postgres API where the eight ShipStack modules work together.
Teams own projects. Read it in this order, about 15 minutes:

| File | What is in it |
| --- | --- |
| [`src/modules.ts`](src/modules.ts) | The wiring. Every module is created here. |
| [`src/app.ts`](src/app.ts) | The routes, session, CSRF check, permissions, plan limit. |
| [`test/smoke.test.ts`](test/smoke.test.ts) | The whole story as one test, over HTTP. |
| [`src/config.ts`](src/config.ts), [`src/db.ts`](src/db.ts) | Settings and migrations. |

| Module | Used for |
| --- | --- |
| auth | sign-up, email verification, sign-in, sessions, password reset |
| rbac | `owner`, `admin` and `member`, per team |
| rate-limit | auth attempts (per IP and email), auth requests per IP, project creation per user |
| notifications + jobs | emails are queued in Postgres and sent by a worker |
| billing | the `free` plan allows 3 projects per team, `pro` allows 100 |
| webhooks | a signed `project.created` request to URLs the team registers |
| file-storage | one signed upload, signed downloads |

## Run it

**The packages are not on npm yet, and the module repositories are private.** So today this example
only runs if you have access to them. `package.json` declares the version ranges it will use after
the release. Until then, clone the module repositories next to this website repository:

```
some-folder/
  Website/    (this repository)
  Auth/  rbac/  rate-limit/  Notification-Service/  jobs/  file-storage/  webhooks/  billing/
```

Then, in `examples/saas-api` (Node 22+, pnpm 10, Docker):

```sh
pnpm local:install   # once: builds and packs the clones into .tarballs/, then installs
pnpm local           # starts Postgres with docker compose, migrates, serves localhost:3000
```

If the clones are elsewhere, set `SHIPSTACK_MODULES_DIR`. To use your own Postgres instead of
Docker, give it an empty database: `DATABASE_URL=postgres://... pnpm start`.

No other setting is needed. See [`.env.example`](.env.example) for SMTP and Stripe.

## Try it

```sh
json='content-type: application/json'
curl -H "$json" -d '{"email":"ada@example.com","password":"correct horse battery staple"}' localhost:3000/auth/sign-up

# The server prints the email. Copy the token from it.
curl -H "$json" -d '{"token":"PASTE"}' localhost:3000/auth/verify-email
curl -c cookies -H "$json" -d '{"email":"ada@example.com","password":"correct horse battery staple"}' localhost:3000/auth/sign-in

curl -b cookies -H "$json" -d '{"name":"Acme"}' localhost:3000/teams      # note the team id
team=PASTE
curl -b cookies -H "$json" -d '{"name":"First"}' localhost:3000/teams/$team/projects

# After three projects the free plan says 402. With the fake billing provider, upgrade with:
curl -b cookies -H "$json" -d '{}' localhost:3000/dev/teams/$team/upgrade
```

## Routes

| Route | Needs |
| --- | --- |
| `/auth/*` | see the auth README |
| `POST /teams` | a session |
| `POST /teams/:team/members` `{email, role}` | `members:manage` |
| `GET`, `POST /teams/:team/projects` | `projects:read`, `projects:create` |
| `POST /teams/:team/webhooks` `{url}` | `webhooks:manage` |
| `GET /teams/:team/billing`, `POST .../billing/checkout` | `billing:manage` |
| `POST /teams/:team/uploads` `{fileName, contentType, size}` | `files:upload` |
| `GET /teams/:team/files` | `files:read` |
| `POST /billing/webhook` | the provider's signature |
| `POST /dev/teams/:team/upgrade` | `billing:manage`; exists only with the fake provider |

## Test

```sh
docker compose up -d --wait
pnpm test        # real HTTP server, real Postgres, real job queue; email captured in memory
pnpm typecheck
```

The test writes to the database in `DATABASE_URL`, so point it at a development database.

## Before you copy this into production

`NODE_ENV=production` refuses to start without `DATABASE_URL`, an https `APP_URL`, SMTP and Stripe.
It does not fix these, which are yours to change:

- Rate limits live in memory, per process. Use the Redis store with more than one instance.
- Uploaded files live in memory and disappear on restart. Use the S3 adapter.
- Behind a proxy, take the client IP from the proxy's header in `src/app.ts`.
- Email jobs hold the verification or reset token in clear text in the `pgboss` tables, for up to
  an hour after sending here. Restrict who can read that schema.
- Outbound webhooks are queued after the project is saved, not in the same transaction.
- Stripe: point a webhook at `/billing/webhook` and set `STRIPE_PRO_PRICE_ID`.
