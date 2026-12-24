// Renders the static social card and touch icons into public/ with Playwright.
// Run after changing the brand, the catalog or the main project: `pnpm build && pnpm gen:images`
// (outputs are committed). The lab's card shows the drawing from the built home page.
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const { chromium } = createRequire(import.meta.url)('playwright'); // global install, via NODE_PATH
const root = fileURLToPath(new URL('..', import.meta.url));
const font = (p) => pathToFileURL(join(root, 'node_modules', p)).href;
const { sources } = JSON.parse(readFileSync(join(root, 'src/data/snippet-sources.json'), 'utf8'));
const parts = sources.map((s, i) => [`SS-${String(i + 1).padStart(2, '0')}`, s.module]);

const css = `
@font-face { font-family: G; src: url(${font('@fontsource-variable/space-grotesk/files/space-grotesk-latin-wght-normal.woff2')}); font-weight: 300 700; }
@font-face { font-family: M; src: url(${font('@fontsource-variable/jetbrains-mono/files/jetbrains-mono-latin-wght-normal.woff2')}); font-weight: 100 800; }
* { box-sizing: border-box; margin: 0; }
body { width: var(--w); height: var(--h); background: #F4F1EA; color: #141414; font-family: G; overflow: hidden;
  background-image: linear-gradient(rgb(43 76 126 / .12) 1px, transparent 1px), linear-gradient(90deg, rgb(43 76 126 / .12) 1px, transparent 1px),
  linear-gradient(rgb(43 76 126 / .06) 1px, transparent 1px), linear-gradient(90deg, rgb(43 76 126 / .06) 1px, transparent 1px);
  background-size: 64px 64px, 64px 64px, 8px 8px, 8px 8px; }
.mono { font-family: M; letter-spacing: .08em; text-transform: uppercase; }
`;

const og = `<!doctype html><style>${css}
.f { position: absolute; inset: 40px; border: 1.5px solid #141414; padding: 38px 56px 40px; display: flex; flex-direction: column; background: rgb(244 241 234 / .6); }
.k { font-size: 18px; color: #3f3c36; display: flex; justify-content: space-between; }
h1 { margin-top: 20px; font-size: 112px; line-height: .86; letter-spacing: -.055em; font-weight: 700; }
h1 b { color: #FF5B1F; }
p { margin-top: 18px; font-size: 30px; color: #3f3c36; letter-spacing: -.01em; }
.bin { margin-top: auto; display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 8px; }
.c { border: 1.5px solid #141414; padding: 10px 10px 12px; font-size: 12px; letter-spacing: .02em; white-space: nowrap; overflow: hidden; }
.c b { display: block; color: #A8380C; font-size: 14px; margin-bottom: 6px; }
.tab { position: absolute; top: 40px; left: 40px; right: 40px; height: 8px; background: #FF5B1F; }
</style><body style="--w:1200px;--h:630px"><div class="f">
<div class="k mono"><span><b style="color:#141414">ShipStack AI</b> / Catalog of backend parts for TypeScript</span><span>MIT</span></div>
<h1>Parts, not<br>platforms<b>.</b></h1>
<p>Install one. Swap any adapter. Own your tables.</p>
<div class="bin">${parts.map(([n, m]) => `<div class="c mono"><b>${n}</b>${m}</div>`).join('')}</div>
</div><div class="tab"></div></body>`;

const slip = readFileSync(join(root, 'dist/index.html'), 'utf8').match(/<svg class="slip slip--wide[\s\S]*?<\/svg>/)?.[0];
if (!slip) throw new Error('No drawing in dist/index.html: run `pnpm build` first');
const ogLab = `<!doctype html><style>${css}
.f { position: absolute; inset: 40px; border: 1.5px solid #141414; background: rgb(244 241 234 / .6); }
.k { padding: 26px 40px 0; font-size: 18px; }
h1 { padding: 12px 40px 0; font-size: 72px; line-height: .94; letter-spacing: -.05em; font-weight: 700; }
h1 b { color: #FF5B1F; }
svg { position: absolute; left: 0; bottom: 0; width: 100%; fill: none; stroke: #141414; stroke-width: 1.5; font-family: M; }
.slip__soil, .slip__sunk, .slip__sea path { stroke: #2B4C7E; } .slip__sunk { stroke-dasharray: 6 6; } .slip__ground, .slip__sea rect { stroke: none; }
.slip__sea rect { fill: #2B4C7E; opacity: .09; } .slip__way { stroke-width: 3; } .slip__hull { stroke-width: 2.5; }
.slip__prop, .slip__cell, .slip__screw { fill: #F4F1EA; } .slip__cell--low { fill: #FF5B1F; }
.slip__text { fill: #141414; stroke: none; } .slip__no { font-weight: 700; } .slip__cable, .slip__note { display: none; }
</style><body style="--w:1200px;--h:630px"><div class="f"><div class="k mono"><b>ShipStack AI</b></div>
<h1>A lab that builds small<br>software products<b>.</b></h1>${slip}</div></body>`;

// One card per note: its title, and a drawing if the note has one here.
const noteDrawings = {
  // A table in which one row is open.
  'supabase-self-upgrade': [1, 2, 3].map((y) => `<div class="r${y === 2 ? ' on' : ''}"><i></i><i></i><i></i><i></i></div>`).join(''),
  // Five tests that passed. Two of them expected the bug.
  'tests-that-expect-bugs': `<div class="p">${[1, 2, 3, 4, 5].map((n) => `<b class="mono${n < 3 ? ' on' : ''}">passed</b>`).join('')}</div>`,
};
const notesDir = join(root, 'src/content/notes');
const noteCards = readdirSync(notesDir).map((file) => {
  const id = file.replace(/\.mdx$/, '');
  const page = join(root, 'dist/notes', id, 'index.html');
  const title = readFileSync(page, 'utf8').match(/<h1[^>]*>([^<]+)<\/h1>/)[1];
  const drawing = noteDrawings[id];
  return [`og-${id}.png`, `<!doctype html><style>${css}
.f { position: absolute; inset: 40px; border: 1.5px solid #141414; background: rgb(244 241 234 / .6); padding: 34px 44px; }
.k { font-size: 18px; } h1 { margin-top: 18px; font-size: 74px; line-height: .98; letter-spacing: -.05em; font-weight: 700; text-wrap: balance; }
.t { position: absolute; left: 44px; right: 44px; bottom: 40px; border: 1.5px solid #141414; }
.r { display: grid; grid-template-columns: 1fr 3fr 2fr 2fr; height: 38px; } .r + .r { border-top: 1.5px solid #141414; }
.r i + i { border-left: 1.5px solid #141414; } .on { background: #FF5B1F; }
.p { display: grid; grid-template-columns: repeat(5, 1fr); font-size: 20px; } .p b { padding: 22px 0; text-align: center; } .p b + b { border-left: 1.5px solid #141414; }
</style><body style="--w:1200px;--h:630px"><div class="f"><div class="k mono"><b>ShipStack AI</b> / Notes</div><h1>${title}</h1>${drawing ? `<div class="t">${drawing}</div>` : ''}</div></body>`, 1200, 630];
});

const icon = (size) => `<!doctype html><style>${css} body{background:#F4F1EA;background-image:none;display:grid;place-items:center}</style>
<body style="--w:${size}px;--h:${size}px"><svg viewBox="0 0 32 32" width="${size * 0.78}" height="${size * 0.78}">
<rect x="1" y="1" width="30" height="30" fill="none" stroke="#141414" stroke-width="2"/><rect x="7" y="7" width="18" height="5" fill="#141414"/>
<rect x="7" y="14" width="18" height="5" fill="#FF5B1F"/><rect x="7" y="21" width="18" height="4" fill="#141414"/></svg></body>`;

const dir = mkdtempSync(join(tmpdir(), 'og-'));
const browser = await chromium.launch();
try {
  for (const [name, html, w, h] of [
    ['og.png', og, 1200, 630],
    ['og-lab.png', ogLab, 1200, 630],
    ...noteCards,
    ['apple-touch-icon.png', icon(180), 180, 180],
    ['icon-192.png', icon(192), 192, 192],
    ['icon-512.png', icon(512), 512, 512],
    ['favicon-32.png', icon(32), 32, 32],
  ]) {
    const file = join(dir, `${name}.html`);
    writeFileSync(file, html);
    const page = await browser.newPage({ viewport: { width: w, height: h } });
    await page.goto(pathToFileURL(file).href);
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: join(root, 'public', name) });
    await page.close();
    console.log(`public/${name}`);
  }
} finally {
  await browser.close();
  rmSync(dir, { recursive: true, force: true });
}
