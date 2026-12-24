// The route plan on /webhooks as pure data: which frames a destination has and what each one shows.
// Used by the server (first and last frame) and by the browser (everything between).
// Addresses, answers and errors come from webhooks-demo.json, recorded from the real module.

interface Attempt {
  attempt: number;
  status: string;
  responseStatus?: number;
  error?: string;
  retryInMs?: number;
}
interface Hit {
  address: string;
  status?: number;
}
export interface Run {
  id: string;
  url: string;
  register: { ok: boolean; code?: string; message?: string };
  dns: string[];
  attempts: Attempt[];
  internet: Hit[];
  inside: Hit[];
  next?: { dns: string[]; attempts: Attempt[] };
  plain: { status: number | string; dns: string[]; internet: Hit[]; inside: Hit[] };
}

export const PLACES: [string, string][] = [
  ['inside', 'Private DNS'],
  ['flip', 'Changing DNS'],
  ['redirect', 'Redirect'],
  ['localhost', 'Localhost'],
  ['metadata', 'Cloud metadata'],
  ['failing', 'Failing server'],
  ['gateway', 'Your own gateway'],
];
export const STEPS = ['Register', 'DNS answer', 'Connection', 'Response', 'Result', 'Plain fetch()'] as const;

/** Lines on the plan. `out` app to guard, `far` guard to host, `back` host through the wall to the inside box. */
export type Line = 'out' | 'far' | 'back' | 'plainFar' | 'plainIn' | 'plainBack';
export type Guard = 'idle' | 'checks' | 'allowed' | 'refused';

export interface Frame {
  ms: number;
  caption: string;
  log: string[];
  lines: Line[];
  guard: Guard;
  /** What the guard is looking at. */
  tag: [string, string];
  host: string;
  inside: string;
  outcome: 'none' | 'running' | 'refused' | 'delivered' | 'failed' | 'through';
}

const NOT_REACHED = 'not reached';

export function duration(ms: number): string {
  const s = Math.round(ms / 1000);
  const parts: [number, string][] = [
    [Math.floor(s / 3600), 'h'],
    [Math.floor((s % 3600) / 60), 'min'],
    [s % 60, 's'],
  ];
  return parts.filter(([n]) => n).map(([n, u]) => `${n} ${u}`).join(' ');
}

/** The boxes that do not change during a run. */
export function plan(r: Run) {
  const address = [...r.inside, ...r.plain.inside][0]?.address ?? '10.0.0.5';
  const name = address === '127.0.0.1' ? 'Your app server' : address === '169.254.169.254' ? 'Cloud metadata' : 'Internal service';
  const contacted = [...r.internet, ...r.plain.internet][0];
  return {
    inside: { name, address },
    host: contacted ? { name: new URL(r.url).hostname, address: contacted.address } : { name: 'customer.example', address: 'not contacted' },
    contacted: !!contacted,
  };
}

/** What a plain fetch() of the same address did in the same network. */
export function plainText(r: Run): string {
  const { inside, internet, status } = r.plain;
  const from = r.id === 'flip' ? 'Check first, then fetch(): ' : '';
  if (inside[0]) {
    const how = r.id === 'redirect' ? 'follows the redirect, ' : r.id === 'flip' ? `a second lookup says ${r.plain.dns.at(-1)}, ` : '';
    return `${from}${how}reaches ${inside[0].address} and gets ${status}`;
  }
  return `gets ${internet[0]!.status} and gives up`;
}
const plainLines = (r: Run): Line[] =>
  r.id === 'gateway' ? ['plainFar', 'plainBack'] : r.id === 'redirect' ? ['plainFar', 'plainIn'] : r.plain.inside.length ? ['plainIn'] : ['plainFar'];

export function frames(r: Run): Frame[] {
  const list: Frame[] = [];
  const now: Frame = {
    ms: 900,
    caption: 'A customer gives you this address for their webhooks. Your app registers it.',
    log: STEPS.map(() => ''),
    lines: [],
    guard: 'idle',
    tag: ['', ''],
    host: '',
    inside: '',
    outcome: 'none',
  };
  const add = (ms: number, patch: Partial<Omit<Frame, 'log'>> & { log?: Record<number, string> }) => {
    const { log, ...rest } = patch;
    Object.assign(now, rest, { ms });
    now.log = now.log.map((x, i) => log?.[i] ?? x);
    list.push({ ...now, log: [...now.log], lines: [...now.lines] });
  };
  const host = new URL(r.url).hostname;
  const finish = (caption: string, result: string, outcome: Frame['outcome']) => {
    add(1600, { log: { 4: result }, outcome, caption });
    add(0, {
      lines: [...now.lines, ...plainLines(r)],
      inside: r.inside.length ? now.inside : r.plain.inside.length ? 'only by fetch()' : NOT_REACHED,
      host: now.host || (r.plain.internet.length ? String(r.plain.internet[0]!.status) : ''),
      log: { 5: plainText(r) },
      caption,
    });
  };

  add(1100, { outcome: 'running', lines: ['out'], guard: 'checks', tag: ['URL has', /^[\d.]+$/.test(host) || host === 'localhost' ? host : 'a host name'] });
  if (!r.register.ok) {
    add(1700, {
      guard: 'refused',
      inside: NOT_REACHED,
      log: { 0: `refused, ${r.register.code}`, 1: 'not asked', 2: 'none', 3: 'none' },
      outcome: 'refused',
      caption: `createEndpoint() throws: ${r.register.message}.`,
    });
    finish(
      r.id === 'localhost'
        ? 'Refused by name, before any lookup. Your app can show the error to the customer straight away.'
        : 'Refused by address, before anything is sent. Other spellings of such addresses are listed below.',
      'nothing stored, nothing sent',
      'refused',
    );
    return list;
  }
  add(1500, {
    guard: 'allowed',
    log: { 0: 'accepted' },
    caption: 'It is https and the name looks normal, so it is accepted. No DNS lookup happens yet.',
  });

  const blocked = (dns: string, message: string) =>
    add(1900, {
      guard: 'refused',
      tag: ['DNS says', dns],
      host: '',
      inside: NOT_REACHED,
      lines: ['out'],
      log: { 2: r.next ? `${now.log[2]}; then none` : 'none', 3: r.next ? `${now.log[3]}; then none` : 'none' },
      outcome: 'refused',
      caption: message,
    });

  if (r.id === 'inside') {
    add(1500, {
      guard: 'checks',
      tag: ['DNS says', r.dns[0]!],
      log: { 1: r.dns[0]! },
      caption: 'Your app sends an event. Before every attempt the module looks the name up and checks the answer.',
    });
    blocked(r.dns[0]!, 'The name points to a private address, so no connection is made.');
    finish('Refused and logged. A blocked delivery is final: it is not retried, even if the DNS answer was a mistake.', `${r.attempts[0]!.status}, no retry`, 'refused');
    return list;
  }

  const last = r.attempts.length - 1;
  r.attempts.forEach((_, i) => {
    // Five equal refusals are not worth watching one by one.
    if (r.id === 'redirect' && i > 1) return;
    const nth = r.attempts.length > 1 ? `Attempt ${i + 1}. ` : '';
    const wait = i ? `${duration(r.attempts[i - 1]!.retryInMs!)} later. ` : '';
    add(i ? 800 : 1500, {
      guard: 'checks',
      lines: ['out'],
      host: '',
      tag: ['DNS says', r.dns[i]!],
      log: { 1: r.dns[0]! },
      caption: `${nth}${wait || 'Your app sends an event. '}The module looks the name up and checks the answer.`,
    });
    const status = r.internet[i]!.status!;
    const seen = r.internet.slice(0, i + 1).map((h) => h.status);
    add(i ? 1200 : 1700, {
      guard: 'allowed',
      lines: ['out', 'far'],
      host: String(status),
      log: { 2: `to ${r.internet[i]!.address}`, 3: r.id === 'redirect' ? `302 to https://${r.plain.inside[0]!.address}/admin` : seen.join(', then ') },
      caption:
        r.id === 'redirect'
          ? 'The customer’s server answers with a redirect to an address inside your network. It is not followed.'
          : r.id === 'flip'
            ? 'It connects to exactly the address it checked. There is no second lookup that could give another answer.'
            : r.id === 'gateway'
              ? 'This is one of your own public host names. Its address is public, so the check passes.'
              : i < last
                ? `The server answers ${status}. The attempt is logged and the next one is scheduled.`
                : `The server is back and answers ${status}.`,
    });
  });

  const total = duration(r.attempts.reduce((sum, a) => sum + (a.retryInMs ?? 0), 0));
  if (r.id === 'redirect') {
    finish(
      'Not followed, but it counts as a failed attempt, so it is tried again like any other error.',
      `failed ${r.attempts.length} times in ${total}`,
      'failed',
    );
  } else if (r.id === 'failing') {
    finish('Anything but a 2xx answer is tried again. By default there are five attempts.', `success on attempt ${last + 1}, after ${total}`, 'delivered');
  } else if (r.id === 'flip') {
    const next = r.next!;
    add(1600, {
      guard: 'checks',
      lines: ['out'],
      host: '',
      tag: ['DNS says', next.dns[0]!],
      log: { 1: `${r.dns[0]}; then ${next.dns[0]}` },
      caption: 'Now the name points inside. The next event starts with a new lookup.',
    });
    blocked(next.dns[0]!, 'The new answer is private, so no connection is made.');
    finish('The address that was checked is the address that is used, for every attempt.', `${r.attempts[0]!.status}; then ${next.attempts[0]!.status}`, 'refused');
  } else {
    add(1800, {
      lines: ['out', 'far', 'back'],
      inside: 'reached',
      outcome: 'through',
      caption: 'Your gateway passes the request on to a service inside. The module cannot see that.',
    });
    finish('Not stopped. Block your own public addresses with egress rules in your network.', `${r.attempts[0]!.status}, with the internal answer in the log`, 'through');
  }
  return list;
}

export const OUTCOME: Record<Frame['outcome'], string> = {
  none: '',
  running: '',
  refused: 'Refused',
  delivered: 'Delivered',
  failed: 'Not followed',
  through: 'Gets through',
};
