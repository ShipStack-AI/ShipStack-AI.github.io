// The tamper bench on /audit-log as pure data: which frames a run has and what each frame shows.
// Used by the server (first and last frame) and by the browser (everything between).
// Hashes, SQL and results come from audit-demo.json, recorded from the real module.

export type Attack = 'edit' | 'delete' | 'rewrite' | 'truncate';
export type Mode = 'plain' | 'keyed';
export interface Choice {
  attack: Attack;
  mode: Mode;
  anchored: boolean;
}
type Result = { ok: boolean; checked: number; brokenAt?: number; reason?: string; entryId?: string; head?: { seq: number; hash: string }; purgedThrough?: number };
/** One table row; `null` when the attack deleted it. */
type Row = { data: string; hash: string } | null;

/** The part of audit-demo.json the browser needs. */
export interface BenchData {
  chains: Record<Mode, { data: string; hash: string }[]>;
  recomputed: Record<Mode, string>;
  refused: Record<Attack, string>;
  runs: Record<string, { sql: string[]; rows: Row[]; result: Result }>;
}

export type Phase = 0 | 1 | 2;
interface Frame {
  phase: Phase;
  ms: number;
  /** Rows recorded so far. */
  recorded: number;
  refused?: boolean;
  tampered?: boolean;
  /** Entry verify() is looking at. */
  at?: number;
  done?: boolean;
}

export interface RowView {
  data: string;
  hash: string;
  mark: string;
  state: 'waiting' | 'linked' | 'checked' | 'bad' | 'gone' | 'skipped';
  /** What differs from the recorded entry. */
  changed: '' | 'hash' | 'data hash' | 'data';
}
/** Two edges that should meet: the hash above, and what the piece below was cut to. */
export interface SeamView {
  up: string | null;
  down: string | null;
  bad: boolean;
}
export interface View {
  phase: Phase;
  rows: RowView[];
  seams: SeamView[];
  anchorBad: boolean;
  caption: string;
  sql: string;
  sqlNote: string;
  result: string;
  verdict: 'none' | 'running' | 'caught' | 'missed';
}

export const FLAT = '7'.repeat(64);
export const runKey = (c: Choice) => `${c.attack}/${c.mode}${c.anchored ? '/anchor' : ''}`;
export const N = 5;

export const ATTACKS: [Attack, string][] = [
  ['edit', 'Edit row'],
  ['delete', 'Delete row'],
  ['rewrite', 'Rebuild hashes'],
  ['truncate', 'Cut the end'],
];

export function frames(d: BenchData, c: Choice): Frame[] {
  const { result } = d.runs[runKey(c)]!;
  const last = result.ok ? result.checked : result.brokenAt!;
  const list: Frame[] = [];
  for (let n = 1; n <= N; n++) list.push({ phase: 0, ms: n === N ? 1300 : 480, recorded: n });
  list.push({ phase: 1, ms: 2400, recorded: N, refused: true });
  list.push({ phase: 1, ms: 2400, recorded: N, tampered: true });
  for (let at = 1; at <= last; at++) list.push({ phase: 2, ms: 640, recorded: N, tampered: true, at });
  list.push({ phase: 2, ms: 0, recorded: N, tampered: true, at: last, done: true });
  return list;
}

const DONE: Record<Attack, (c: Choice) => string> = {
  edit: () => 'Entry 3 was changed, so its hash no longer matches the stored one.',
  delete: () => 'Entry 3 is gone, and verify() expects every position to be there.',
  rewrite: (c) =>
    c.mode === 'keyed'
      ? 'Without the key, only plain hashes can be forged. verify() refuses those once a key is set.'
      : c.anchored
        ? 'The rebuilt chain fits together, but it ends in another hash than the anchor.'
        : 'Whoever owns the table can rebuild plain hashes. Add a key or an anchor.',
  truncate: (c) =>
    c.anchored
      ? 'The anchor says there were 5 entries. The table stops at 3.'
      : 'What is left is a valid, shorter chain. Only an anchor shows that entries are missing.',
};

function format(r: Result): string {
  const short = (h: string) => `${h.slice(0, 8)}…`;
  const lines = r.ok
    ? [`ok: true,`, `checked: ${r.checked},`, `head: { seq: ${r.head!.seq},`, `  hash: '${short(r.head!.hash)}' },`, `purgedThrough: ${r.purgedThrough}`]
    : [`ok: false,`, `checked: ${r.checked},`, `brokenAt: ${r.brokenAt},`, `reason: '${r.reason}'${r.entryId ? ',' : ''}`, ...(r.entryId ? [`entryId: '${r.entryId}'`] : [])];
  return `{\n${lines.map((l) => `  ${l}`).join('\n')}\n}`;
}

/** `frame` null is the bench before the first entry is recorded. */
export function view(d: BenchData, c: Choice, frame: Frame | null): View {
  const f: Frame = frame ?? { phase: 0, ms: 0, recorded: 0 };
  const chain = d.chains[c.mode];
  const run = d.runs[runKey(c)]!;
  const { result } = run;
  const rowsNow: Row[] = f.tampered ? run.rows : chain;
  const brokenAt = f.done && !result.ok ? result.brokenAt! : 0;
  const anchorBad = brokenAt > 0 && result.reason === 'anchor_mismatch';

  const rows = chain.map((original, i): RowView => {
    const seq = i + 1;
    const row = rowsNow[i];
    if (f.recorded < seq) return { data: original.data, hash: '', mark: 'waiting', state: 'waiting', changed: '' };
    const parts = row ? [row.data !== original.data && 'data', row.hash !== original.hash && 'hash'] : [];
    const changed = parts.filter(Boolean).join(' ') as RowView['changed'];
    const base = { data: row?.data ?? 'no row', hash: row?.hash ?? '', changed };
    if (seq === brokenAt) return { ...base, mark: result.reason!, state: 'bad' };
    if (!row) return { ...base, mark: 'deleted', state: 'gone' };
    if (f.at && seq <= f.at && !(seq === f.at && !f.done)) return { ...base, mark: 'checked', state: 'checked' };
    if (f.at === seq) return { ...base, mark: 'checking', state: 'linked' };
    if (brokenAt) return { ...base, mark: 'not checked', state: 'skipped' };
    return { ...base, mark: base.changed ? 'changed' : 'linked', state: 'linked' };
  });

  const seams = chain.map((original, i): SeamView => {
    const seq = i + 1;
    if (f.recorded < seq) return { up: FLAT, down: seq === N && !c.anchored ? null : FLAT, bad: false };
    const here = rowsNow[i];
    const next = rowsNow[i + 1];
    // verify() recomputes the edited entry, and the result is what no longer fits.
    const recomputed = c.attack === 'edit' && seq === 3 && f.phase === 2 && (f.at ?? 0) >= 3;
    const up = here ? (recomputed ? d.recomputed[c.mode] : here.hash) : null;
    if (seq === N) return { up, down: c.anchored ? original.hash : null, bad: anchorBad };
    // A row was cut to the hash stored above it; after a deletion that is still the old hash.
    const down = next ? (here ? here.hash : original.hash) : null;
    return { up, down, bad: recomputed && brokenAt === 3 };
  });

  const [disable, statement] = run.sql as [string, string];
  let caption: string;
  let sql = '-- nobody has touched the table';
  let sqlNote = '';
  if (f.phase === 0) {
    caption = f.recorded === N ? 'Five entries. Each one is hashed together with the hash before it.' : 'record() adds entries. Each one also stores the hash of the entry before it.';
  } else if (f.refused) {
    caption = 'The migration installs triggers that refuse the change.';
    sql = `${statement};`;
    sqlNote = `ERROR: ${d.refused[c.attack]}`;
  } else {
    caption = f.done ? DONE[c.attack](c) : f.phase === 2 ? 'verify() recomputes the chain from entry 1.' : 'But whoever owns the table can switch the triggers off.';
    sql = `${disable};\n${statement};`;
    if (c.attack === 'rewrite') sqlNote = '+ new hashes for rows 3 to 5 and the chain head';
    if (c.attack === 'truncate') sqlNote = '+ the chain head moved back to entry 3';
  }

  return {
    phase: f.phase,
    rows,
    seams,
    anchorBad,
    caption,
    sql,
    sqlNote,
    result: f.done ? format(result) : f.phase === 2 ? `// checking entry ${f.at}` : '// not run yet',
    verdict: f.done ? (result.ok ? 'missed' : 'caught') : f.phase === 2 ? 'running' : 'none',
  };
}

export const VERDICT = { none: 'verify()', running: 'verify()', caught: 'verify() found it', missed: 'verify() missed it' } as const;

/* Seams: 64 hex digits drawn as 64 teeth in a 64 x 16 box. */

export const depths = (hash: string) => Array.from(hash, (h) => 1 + (Number.parseInt(h, 16) * 14) / 15);
const r = (n: number) => Math.round(n * 100) / 100;
const forward = (p: number[]) => p.map((d, i) => `V${r(d)}H${i + 1}`).join('');
export function paths(up: number[], down: number[]) {
  const back = down.map((_, i) => `V${r(down[63 - i]!)}H${63 - i}`).join('');
  return {
    up: `M0,-1${forward(up)}V-1Z`,
    down: `M0,17${forward(down)}V17Z`,
    gap: `M0,${r(up[0]!)}${forward(up)}${back}Z`,
    upLine: `M0,-1${forward(up)}V-1`,
    downLine: `M0,17${forward(down)}V17`,
  };
}

/** A result the way the console prints it, on one line and with hashes cut to 8 digits. */
export const literal = (value: unknown) =>
  JSON.stringify(value, null, 1)
    .replace(/\s+/g, ' ')
    .replace(/"([a-zA-Z]+)":/g, '$1:')
    .replace(/([0-9a-f]{8})[0-9a-f]{56}/g, '$1…')
    .replaceAll('"', "'");
