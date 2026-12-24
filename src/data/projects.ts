// Every project of the lab. The home page, its drawing, the footer and llms.txt are built from this list.
// To add a project, add an entry. To move one on, change its status. List only projects that exist.
import auditDemo from './audit-demo.json';
import { modules } from './modules';
import hooksDemo from './webhooks-demo.json';

export type ProjectStatus = 'live' | 'building' | 'stopped';

export interface Demo {
  /** Site path without the base path. */
  path: string;
  name: string;
  /** What you do in the demo. */
  body: string;
  /** Two recorded results: one that works and one that does not. */
  results: { kind: 'works' | 'fails'; label: string; did: string; got: string }[];
}

export interface Project {
  /** Two digits. Stays the same for the life of the project. */
  no: string;
  name: string;
  summary: string;
  status: ProjectStatus;
  /** The main project is the one in the drawing at the top. One at most. */
  main: boolean;
  version: string;
  /** Month and year. */
  started: string;
  /** ISO date on which the project is judged. null until the project is released, and the site says so. */
  judgedOn: string | null;
  /** Required for a stopped project: one sentence on why. */
  stoppedBecause?: string;
  /** Site path without the base path, and the text of the link to it. */
  path: string;
  link: string;
  facts: [string, string][];
  /** What it is made of. Each part is one block of the ship. */
  parts: string[];
  demos: Demo[];
}

const words = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
export const say = (n: number) => words[n] ?? String(n);
export const cap = (s: string) => s[0]!.toUpperCase() + s.slice(1);

const onNpm = modules.filter((m) => m.published).length;
const open = modules.filter((m) => m.sourcePublic).length;
const some = (n: number) => (n === 0 ? null : n === modules.length ? 'All' : `${n} of ${modules.length}`);

// The results below are read from the recorded runs, so they cannot drift from the demo pages.
function auditResult(attack: string): string {
  const run = auditDemo.runs.find((r) => r.attack === attack && r.mode === 'plain' && !r.anchored)!;
  const { ok, reason, brokenAt } = run.result as { ok: boolean; reason?: string; brokenAt?: number };
  return ok ? 'ok: true' : `ok: false, ${reason} at entry ${brokenAt}`;
}
function hookResult(id: string): { did: string; got: string } {
  const run = hooksDemo.runs.find((r) => r.id === id)!;
  const inside = run.inside[0] as { address: string; status: number } | undefined;
  return {
    did: run.url,
    got: inside ? `${inside.status} from ${inside.address}, inside the network` : (run.register.code ?? ''),
  };
}

export const projects: Project[] = [
  {
    no: '01',
    name: 'The SaaS kit',
    summary: `${cap(say(modules.length))} backend parts for TypeScript apps, such as sign-in, billing, webhooks and an audit log. You install only the parts you need, and the data stays in your own database.`,
    status: 'building',
    main: true,
    version: 'v0.1',
    started: 'November 2026',
    judgedOn: null,
    path: '/kit/',
    link: 'Open the kit',
    facts: [
      ['On npm', some(onNpm) ?? 'Not yet'],
      ['Repositories', open === modules.length ? 'Public' : open === 0 ? 'Private for now' : `${open} of ${modules.length} public`],
      ['Independent audit', 'None'],
      ['License', 'MIT'],
    ],
    parts: modules.map((m) => m.name),
    demos: [
      {
        path: '/audit-log/',
        name: 'Audit log',
        body: 'Change a row in a hash-chained log and see whether the check notices.',
        results: [
          { kind: 'works', label: 'Caught', did: 'Edit entry 3', got: auditResult('edit') },
          { kind: 'fails', label: 'Missed', did: 'Edit entry 3, then rebuild every later hash', got: auditResult('rewrite') },
        ],
      },
      {
        path: '/webhooks/',
        name: 'Webhooks',
        body: 'Send a webhook to an address that leads into a private network and see whether it is refused.',
        results: [
          { kind: 'works', label: 'Refused', ...hookResult('metadata') },
          { kind: 'fails', label: 'Got in', ...hookResult('gateway') },
        ],
      },
    ],
  },
];

/** The project on the slipway, if there is one. */
export const mainProject = projects.find((p) => p.main);

// Mistakes in the list stop the build instead of reaching the page.
for (const p of projects) {
  if (p.status === 'stopped' && !p.stoppedBecause) throw new Error(`projects.ts: ${p.no} is stopped but does not say why`);
  if (p.status === 'stopped' && p.main) throw new Error(`projects.ts: ${p.no} is stopped, so it cannot be the main project`);
  if (p.judgedOn && !/^\d{4}-\d{2}-\d{2}$/.test(p.judgedOn)) throw new Error(`projects.ts: ${p.no} needs judgedOn as YYYY-MM-DD`);
}
if (projects.filter((p) => p.main).length > 1) throw new Error('projects.ts: only one project can be the main one');

export const PROJECT_STATUS: Record<ProjectStatus, string> = { live: 'Live', building: 'Building', stopped: 'Stopped' };

export const judged = (p: Project) =>
  p.judgedOn
    ? new Date(`${p.judgedOn}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
    : 'Set at release';
