// Checks the built dist/llms.txt and dist/llms-full.txt against the rest of the build:
// every module page is covered, every internal link has a file, every snippet is there in full.
// Also checks that nothing links to a repository visitors cannot open.
//   pnpm build && pnpm test
import { existsSync, readdirSync, readFileSync } from 'node:fs';

const dist = new URL('../dist/', import.meta.url);
const read = (name) => readFileSync(new URL(name, dist), 'utf8');
const texts = { 'llms.txt': read('llms.txt'), 'llms-full.txt': read('llms-full.txt') };
const problems = [];
const expect = (ok, message) => ok || problems.push(message);

const root = texts['llms.txt'].match(/\]\((https?:\/\/[^)]*)\/llms-full\.txt\)/)?.[1];
expect(root, 'llms.txt does not link llms-full.txt');

const slugs = readdirSync(new URL('modules/', dist));
expect(slugs.length > 0, 'no module pages in dist/modules');
for (const slug of slugs) {
  for (const [name, text] of Object.entries(texts)) {
    expect(text.includes(`${root}/modules/${slug}/`), `${name} does not mention module "${slug}"`);
  }
  const { package: pkg, code } = JSON.parse(
    readFileSync(new URL(`../src/data/snippets/${slug}.json`, import.meta.url), 'utf8'),
  );
  expect(texts['llms.txt'].includes(`\`${pkg}\``), `llms.txt does not name ${pkg}`);
  // Import lines are rewritten to package paths; every other line must appear unchanged.
  const lines = code.split('\n').filter((line) => line.trim() && !/from '\.\.\/src\//.test(line));
  for (const line of lines) {
    expect(texts['llms-full.txt'].includes(line), `llms-full.txt lost a line of ${slug}: ${line}`);
  }
}

// Every note is listed wherever notes are listed.
const notes = readdirSync(new URL('notes/', dist), { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name);
for (const id of notes) {
  for (const list of ['llms.txt', 'notes/feed.xml', 'notes/index.html']) {
    expect(read(list).includes(`/notes/${id}/`), `${list} does not list the note "${id}"`);
  }
}

for (const [name, text] of Object.entries(texts)) {
  expect(text.startsWith('# ShipStack AI\n\n> '), `${name} must start with a title and a summary`);
  expect(!/\[object |<\/?(?:ol|li)\b|'\.\.\/src\//.test(text), `${name} has leftovers`);
  const prose = text.replace(/^```[\s\S]*?^```$/gm, '');
  expect(!prose.includes('undefined'), `${name} prints a missing value`);
  expect((text.match(/^```/gm)?.length ?? 0) % 2 === 0, `${name} has an unclosed code block`);
  for (const [url] of text.matchAll(/https?:\/\/[^\s)`'"]+/g)) {
    if (!root || !url.startsWith(`${root}/`)) continue;
    const path = url.slice(root.length + 1).replace(/#.*$/, '');
    const file = path === '' || path.endsWith('/') ? `${path}index.html` : path;
    expect(existsSync(new URL(file, dist)), `${name} links to ${url}, which was not built`);
  }
}

// A datasheet that says so marks a private repository. No page or text file may link to one.
const hidden = slugs.filter((slug) => read(`modules/${slug}/index.html`).includes('repository not public yet'));
const names = hidden.flatMap((slug) => {
  const { repo } = JSON.parse(readFileSync(new URL(`../src/data/snippets/${slug}.json`, import.meta.url), 'utf8'));
  return [slug, repo.split('/')[1]];
});
const files = readdirSync(dist, { recursive: true }).filter((file) => /\.(?:html|txt)$/.test(file));
for (const file of files) {
  for (const [url, name] of read(file).matchAll(/github\.com\/ShipStack-AI\/([\w.-]+)/gi)) {
    expect(!names.some((n) => n.toLowerCase() === name.toLowerCase()), `${file} links to a private repository: ${url}`);
  }
}

if (problems.length > 0) {
  console.error(problems.join('\n'));
  process.exit(1);
}
console.log(`llms.txt and llms-full.txt cover ${slugs.length} modules at ${root}; ${notes.length} notes are listed; no links to ${hidden.length} private repositories`);
