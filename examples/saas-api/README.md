# Example: a SaaS API with ShipStack

A small [Hono](https://hono.dev) and Postgres API where the eight ShipStack modules work together.
Teams own projects. Read it in this order, about 15 minutes:

| File | What is in it |
| --- | --- |
| [`src/modules.ts`](src/modules.ts) | The wiring. Every module is created here. |
| [`src/app.ts`](src/app.ts) | The routes, session, CSRF check, permissions, plan limit. |
| [`src/pages.ts`](src/pages.ts), [`src/emails.ts`](src/emails.ts) | The page where a user chooses a password, and the emails that link to it. |
| [`test/smoke.test.ts`](test/smoke.test.ts) | The whole story as one test, over HTTP. |
| [`src/config.ts`](src/config.ts), [`src/db.ts`](src/db.ts) | Settings and migrations. |

| Module | Used for |
| --- | --- |
| auth | sign-up by email, a password chosen through the emailed link, sign-in, sessions, password reset |
| rbac | `owner`, `admin` and `member`, per team |
| rate-limit | auth attempts (per IP and email), auth requests per IP, each kind of write per user |
| notifications + jobs | emails are queued in Postgres and sent by a worker |
| billing | the `free` plan allows 3 projects per team, `pro` allows 100 |
| webhooks | a signed `project.created` request to URLs the team registers |
| file-storage | one signed upload, signed downloads |

## Run it

**The packages are not on npm yet, and the module repositories are private.** Without access to those
repositories you can read this example, but you cannot install, run or test it. It will install
from npm once the packages are published. `package.json` already declares the version ranges
for that. With access, clone the module repositories next to this website repository:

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
Docker, give it an empty database: `DATABASE_URL=postgres://... pnpm dev`.

`pnpm local` and `pnpm dev` set `DEV_MODE=true`: emails (with their links) are printed to the
console, billing is fake and anyone who may manage a team's billing can upgrade it for free. It is
refused unless the app is on localhost. `pnpm start` runs without it and needs real settings, listed
in [`.env.example`](.env.example).

## Try it

```sh
json='content-type: application/json'
curl -H "$json" -d '{"email":"ada@example.com"}' localhost:3000/auth/sign-up

# The server prints the email. Open its link in a browser and choose this password:
#   correct horse battery staple
# Or do what the page does, with the token from the link:
curl -H "$json" -d '{"token":"PASTE","password":"correct horse battery staple"}' localhost:3000/auth/verify-email

curl -c cookies -H "$json" -d '{"email":"ada@example.com","password":"correct horse battery staple"}' localhost:3000/auth/sign-in

curl -b cookies -H "$json" -d '{"name":"Acme"}' localhost:3000/teams      # note the team id
team=PASTE
curl -b cookies -H "$json" -d '{"name":"First"}' localhost:3000/teams/$team/projects

# After three projects the free plan says 402. With the fake billing provider, upgrade with:
curl -b cookies -H "$json" -d '{}' localhost:3000/dev/teams/$team/upgrade
```

Sign-up takes only the email address, and refuses a password. Whoever opens the emailed link chooses
the password. A password reset works the same way: post `{"email":"..."}` to
`/auth/password-reset/request` and open the link. A link works once and for one hour; post the email to
`/auth/verify-email/resend` for another sign-up link.

## Routes

| Route | Needs |
| --- | --- |
| `/auth/*` | see the auth README |
| `GET /verify-email`, `GET /reset-password` | nothing; the page asks for a password and posts it with the token from the link |
| `POST /teams` | a session |
| `POST /teams/:team/members` `{email, role}` | `members:manage` |
| `GET`, `POST /teams/:team/projects` | `projects:read`, `projects:create` |
| `POST /teams/:team/webhooks` `{url}` | `webhooks:manage` |
| `GET /teams/:team/billing`, `POST .../billing/checkout` | `billing:manage` |
| `POST /teams/:team/uploads` `{fileName, contentType, size}` | `files:upload` |
| `GET /teams/:team/files` | `files:read` |
| `POST /billing/webhook` | the provider's signature |
| `POST /dev/teams/:team/upgrade` | `billing:manage`; exists only with the fake provider |

There is no route to remove a member or a webhook endpoint. `rbac.revoke()` and
`webhooks.deleteEndpoint()` do it; add routes before real use.

Fixed limits: 5 teams per user, 5 webhook endpoints and 20 uploads per team, and 20 of each kind of
write per user per minute.

## Test

```sh
docker compose up -d --wait
pnpm test        # real HTTP server, real Postgres, real job queue; email captured in memory
pnpm typecheck
```

The tests write to the database in `DATABASE_URL`, and briefly rename a table, so point them at a
database used for nothing else.

## Before you copy this into production

Without `DEV_MODE` the app refuses to start unless `DATABASE_URL`, an https `APP_URL`, SMTP and
Stripe are set. That does not fix these, which are yours to change:

- Rate limits and the upload count live in memory, per process. Use the Redis store and Postgres
  with more than one instance.
- Uploaded files live in memory and disappear on restart. Use the S3 adapter.
- Behind a reverse proxy, set `TRUSTED_PROXY_HOPS` to the number of proxies of your own, or everyone
  shares one rate limit. The client address is read from the right of `X-Forwarded-For`. An IPv6
  address counts as its /64 network.
- Email jobs hold the emailed link, with its token, in clear text in the `pgboss` tables. A finished
  job is deleted about an hour later (cleanup runs every 5 minutes). A job that never ran, for
  example with no worker, can stay for 14 days. Restrict who can read that schema.
- Outbound webhooks are queued after the project is saved, not in the same transaction.
- Stripe: point a webhook at `/billing/webhook` and set `STRIPE_PRO_PRICE_ID`.
