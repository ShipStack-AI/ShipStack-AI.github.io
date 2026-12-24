// Checks the built HTML: every internal link and asset has a file, and every #anchor has an element with that id.
// Also checks that URLs which were public before still exist.
//   pnpm build && pnpm test
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const dist = fileURLToPath(new URL('../dist/', import.meta.url));
const pages = readdirSync(dist, { recursive: true }).filter((file) => file.endsWith('.html'));
const html = new Map(pages.map((file) => [file, readFileSync(dist + file, 'utf8')]));
const ids = new Map([...html].map(([file, text]) => [file, new Set([...text.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]))]));
const problems = [];

// The canonical link of the home page says where the site is served.
const home = new URL(html.get('index.html').match(/<link rel="canonical" href="([^"]+)"/)[1]);
const base = home.pathname.replace(/\/?$/, '/');

let links = 0;
for (const [file, text] of html) {
  const page = new URL(file.replace(/index\.html$/, ''), new URL(base, home));
  for (const [, raw] of text.matchAll(/\s(?:(?:href|src)="|content="(?=https?:))((?:https?:\/|\/|#|\.)[^"]*)"/g)) {
    // GitHub Pages serves 404.html at any address, so the page has no address of its own.
    if (file === '404.html' && /\/404\/?$/.test(raw)) continue;
    const url = new URL(raw.replace(/&amp;/g, '&'), page);
    if (url.origin !== home.origin) continue;
    links++;
    if (!url.pathname.startsWith(base) && `${url.pathname}/` !== base) {
      problems.push(`${file}: ${raw} is outside the base path ${base}`);
      continue;
    }
    let target = decodeURIComponent(url.pathname.slice(base.length));
    if (target === '' || (existsSync(dist + target) && statSync(dist + target).isDirectory())) {
      target = `${target.replace(/\/?$/, target ? '/' : '')}index.html`;
    }
    if (!existsSync(dist + target)) problems.push(`${file}: ${raw} has no file`);
    else if (url.hash.length > 1 && !ids.get(target)?.has(decodeURIComponent(url.hash.slice(1)))) {
      problems.push(`${file}: ${raw} has no element with that id`);
    }
  }
}

const kept = ['index.html', 'audit-log/index.html', 'webhooks/index.html', 'llms.txt', 'llms-full.txt', 'og.png', '404.html', 'kit/index.html', 'notes/index.html', 'notes/feed.xml', 'notes/supabase-self-upgrade/index.html'];
for (const file of kept) if (!existsSync(dist + file)) problems.push(`${file} is public and must not disappear`);

if (problems.length > 0) {
  console.error(problems.join('\n'));
  process.exit(1);
}
console.log(`${links} internal links and assets in ${html.size} pages resolve under ${base}`);
