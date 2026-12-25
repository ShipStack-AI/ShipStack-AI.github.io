// Text for /llms.txt and /llms-full.txt, the plain-text site for coding agents. Everything about a
// module comes from modules.ts and the pinned snippets, so a new entry there shows up here too.
import { code, GITHUB_ORG, type Module, modules, repoUrl, STATUS_LABEL, shortRef } from './modules';
import { judged, PROJECT_STATUS, projects } from './projects';

// The quickstart page as Markdown source, without the HTML list it is laid out in.
const [quickstartSource = ''] = Object.values(
  import.meta.glob<string>('../content/quickstart.mdx', { query: '?raw', import: 'default', eager: true }),
);
const quickstart = quickstartSource
  .replace(/^<\/?(?:ol|li)\b[^>]*>$/gm, '')
  .replace(/\n{3,}/g, '\n\n')
  .trim();

const entries: Module[] = modules;

const unpublished = entries.filter((m) => !m.published);
const cell = (text: string) => text.replace(/\|/g, '\\|');

/** Subpaths come from each package.json `exports`, except the test suites. */
const importPaths = (m: Module) =>
  Object.values(m.snapshot.imports).filter((path) => !path.endsWith('/testing'));

function install(): string {
  if (unpublished.length === 0) return 'All packages are on npm: `pnpm add <package>`.';
  const which =
    unpublished.length === entries.length
      ? 'None of the packages is on npm yet'
      : `Not on npm yet: ${unpublished.map((m) => m.pkg).join(', ')}`;
  return `${which}, so \`npm install\` or \`pnpm add\` of the name fails with 404. Do not substitute a similarly named package. Until the first release, build a tarball from a clone (the module repositories are private for now; ask the user if a clone is refused):

\`\`\`sh
git clone https://github.com/<repository> && cd <repository folder>
pnpm install --frozen-lockfile && pnpm build && pnpm pack   # Node 22+, pnpm 10
cd <your app> && pnpm add <path to the .tgz>
\`\`\`

Installing straight from a git URL does not work: \`dist/\` is not committed.`;
}

const intro = `# ShipStack AI

> ShipStack AI is a lab that builds small software products. Its first project is the SaaS kit: small backend modules for TypeScript that you install, read and own. Each one does one job, has zero runtime dependencies in its core, and keeps its data in your database. Node 22+, ESM only, MIT licensed.`;

/** `root` is the absolute URL the site is served from, without a trailing slash. */
export function llmsTxt(root: string, notes: { id: string; data: { title: string; description: string } }[]): string {
  const list = entries.map(
    (m) => `- [${m.name}](${root}/modules/${m.slug}/): ${m.purpose} Package \`${m.pkg}\`, ${STATUS_LABEL[m.status]}.`,
  );
  const pages = entries.flatMap((m) =>
    m.page ? [`- [${m.name}: ${m.page.label}](${root}${m.page.path})`] : [],
  );
  return `${intro}

Read [llms-full.txt](${root}/llms-full.txt) before writing code: it has the import paths, conventions and a complete example for every module. Then read \`AGENTS.md\` in the package or repository of the module you picked, if it has one.

${install()}

## Projects

${projects.map((p) => `- [${p.no} ${p.name}](${root}${p.path}): ${PROJECT_STATUS[p.status]}, ${p.version}. To be judged on: ${judged(p).toLowerCase()}.${p.stoppedBecause ? ` Stopped: ${p.stoppedBecause}` : ''}`).join('\n')}

## Modules of the SaaS kit

${list.join('\n')}

## Docs

- [Everything in one file](${root}/llms-full.txt): how to choose, shared conventions, wiring and one example per module
- [Quickstart](${root}/kit/#quickstart): a Hono app with sign-in and rate limiting
${pages.length > 0 ? `${pages.join('\n')}\n` : ''}
## Notes

${notes.map((n) => `- [${n.data.title}](${root}/notes/${n.id}/): ${n.data.description}`).join('\n')}

## Optional

- [Example API](${GITHUB_ORG}/ShipStack-AI.github.io/tree/main/examples/saas-api): a Hono and Postgres app that uses several modules together
- [GitHub organization](${GITHUB_ORG})
`;
}

function moduleSection(m: Module, root: string): string {
  const facts: [string, string][] = [
    ['Package', `\`${m.pkg}\` (${STATUS_LABEL[m.status]}, ${m.published ? 'on npm' : 'not on npm yet'})`],
    ['Import paths', importPaths(m).map((p) => `\`${p}\``).join(', ')],
    ['Adapters', `${m.adapters.join(', ')}. Reference: ${m.referenceAdapter}`],
    ...m.spec,
    ['Not included', m.deferred.join(', ')],
    ['Repository', m.snapshot.repo],
    ['Datasheet', `${root}/modules/${m.slug}/`],
  ];
  if (m.sourcePublic) facts.push(['Source', repoUrl(m)]);
  if (m.page) facts.push([m.page.label, `${root}${m.page.path}`]);
  return `### ${m.name}

${m.purpose}

${facts.map(([k, v]) => `- ${k}: ${v}`).join('\n')}

Runnable example, \`${m.snapshot.path}\` at ${shortRef(m)}. It favours in-memory adapters and demo settings; do not copy those to production.${m.note ? ` ${m.note}` : ''}${/from '\.\//.test(m.snapshot.code) ? ' Imports that start with `./` are files in the repository, not part of the package.' : ''}

\`\`\`ts
${code(m)}
\`\`\``;
}

export function llmsFullTxt(root: string): string {
  const rows = entries.map(
    (m) => `| ${cell(m.name)} | ${cell(m.purpose)} | ${cell(m.deferred.join(', '))} |`,
  );
  return `${intro}

## Install

${install()}

Provider SDKs (\`pg\`, \`pg-boss\`, \`ioredis\`, \`stripe\`, \`nodemailer\`, \`@aws-sdk/*\`) are not installed for you. Add the one your adapter needs.

## Pick a module

If what you need is in the last column, the module does not do it. Use something else rather than work around it.

| Module | Use it for | Not included |
| --- | --- | --- |
${rows.join('\n')}

## Conventions that hold for every module

- One factory per module (\`createRbac\`, \`createJobs\`) that takes one options object and returns a plain object. Options are checked immediately; \`ConfigError.issues\` lists every problem.
- Production adapters and stores come from subpaths (\`/postgres\`, \`/redis\`, \`/s3\`, \`/smtp\`, \`/stripe\`), and each needs its SDK installed. Some packages also export their memory adapter from the root. The memory ones lose everything on restart and are not shared between processes: use them for tests and development.
- Nothing reads \`process.env\` by itself. \`<module>ConfigFromEnv(process.env)\` returns settings; you still build the adapter.
- Packages with a Postgres store ship SQL in \`migrations/\`. Run every file in order, in your own migration tool, before the first call. The \`client\` is anything with \`query(text, params)\`, such as a \`pg.Pool\`. Check that the connection URL is set, or \`pg\` silently tries localhost, and add \`pool.on('error', ...)\`, or a dropped idle connection ends the process. With \`ioredis\`, set \`maxRetriesPerRequest: 1\` and \`commandTimeout\`, or calls hang while Redis is down. The exception is \`jobs\`: pg-boss creates its own tables.
- Errors have a stable \`code\` (\`rbac/forbidden\`), an HTTP \`status\` and \`retryable\`. Test them with \`isShipStackError(e)\`, not \`instanceof\`. Branch on \`code\`, never on the message, and do not send messages of 5xx errors to clients.
- A failing store or provider throws. Treat a throw from a permission, key or rate limit check as "not allowed".
- Take user ids and \`tenantId\` from a verified session or key, never from the request body, query or headers.

## Connect modules

Modules do not import each other. They fit together through a few plain shapes:

- \`onEvent\`: every factory accepts \`onEvent: (event) => void | Promise<void>\` and calls it after a state change with \`{ type, id, occurredAt, actor?, subject?, tenantId?, data }\`. Modules log and swallow its errors, so a failed sink never fails the command and a lost event is only visible if the sink reports it.
- \`tenantId\`: an optional label on most calls that ends up on the event. In rate-limit, file-storage, jobs, notifications and billing it does not isolate anything: put the tenant into keys, paths and idempotency keys yourself. In rbac it scopes the check. In webhooks it scopes \`send()\` and \`listEndpoints()\`, but calls by id (\`getEndpoint\`, \`updateEndpoint\`, \`deleteEndpoint\`, \`listAttempts\`) check no tenant: load the endpoint and compare its \`tenantId\` first. Where a call requires \`tenantId\`, it always scopes.
- \`queue\`: notifications and webhooks take any \`{ enqueue(name, payload, opts) }\`, which a jobs instance is. Then register \`jobs.worker('notifications.deliver', notifications.deliver)\` and \`jobs.worker('webhooks.deliver', webhooks.deliver)\`; without the worker nothing is delivered. If queueing fails, webhooks \`send()\` throws and the deliveries stay pending: send the same \`id\` again, or run \`webhooks.requeueStranded()\` on a schedule.
- \`rateLimiter\`: takes any \`{ limit(key) }\`, which a rate-limit instance is.
- \`Principal\`: \`{ id, roles?, tenantId? }\`, which rbac accepts and an auth session user is. An API key can be one too, but prefer its scopes and do not assign roles to key ids: whoever may rotate a key also gets its roles. If you need roles on a key, require the scope as well as the role on every route.

## Quickstart

${unpublished.length > 0 ? 'The install command in step 1 does not work yet: see Install above.\n\n' : ''}${quickstart}

## Modules

${entries.map((m) => moduleSection(m, root)).join('\n\n')}
`;
}
