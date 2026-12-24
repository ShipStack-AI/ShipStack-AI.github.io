# ShipStack AI website

The marketing site for [ShipStack AI](https://github.com/ShipStack-AI): backend building blocks for TypeScript that you install, read and own. **Parts, not platforms.**

It is a single long landing page plus one datasheet page per module (`/modules/<name>/`) and a page about audit-log with a demo (`/audit-log/`), styled as an industrial parts catalog.

## Stack

- [Astro 5](https://astro.build) static output, MDX for long-form content, Shiki for highlighting (two custom themes in `src/data/shiki-themes.mjs`).
- Hand-written CSS with custom properties. No Tailwind, no UI framework.
- Fonts (Space Grotesk, JetBrains Mono) are self-hosted from `@fontsource-variable`, latin subset only. The site makes no third-party requests and sets no cookies.
- About 2.5 KB of inline JS: theme toggle, tab switcher, copy buttons, closing the mobile menu and the wiring diagram draw-in. `/audit-log/` adds the script of its demo. Everything is readable without JS (the mobile menu is a native `<details>`, the demo shows its finished run).

## Develop

Requires Node 22+ and pnpm 10.

```sh
pnpm install
pnpm dev            # http://localhost:4321/website/
pnpm check          # astro check (TypeScript + .astro diagnostics)
pnpm build          # static site in dist/
pnpm screenshots    # after build: full-page PNGs, 1440 and 390 wide, light and dark (needs Playwright)
pnpm sync:snippets  # re-pull every module's examples/basic.ts and re-pin it (see below)
pnpm gen:images     # re-render the OG image and icons (needs Playwright)
```

## Examples

[`examples/saas-api`](examples/saas-api) is a small Hono and Postgres API that uses the first eight modules together. It is its own pnpm project: the site's build, lockfile and deployment do not include it, and CI does not run it, because the module packages are not on npm yet and their repositories are private: visitors can read the example, not run it.

## Content and honesty

Everything the site says about modules comes from **`src/data/modules.ts`**: status (`built` / `in-progress`), the `published` flag for npm, spec rows and the deferred list (taken from each module's README), and the card excerpt range. All ten parts are at v0.1 and none is on npm yet, so no page links to npm and the hero says "Not on npm yet". `sourcePublic: false` marks a part whose repository is private, so its card and datasheet do not link to it. Hero counts, section titles, the comparison table and the footer are derived from the same data.

### Snippets

Every card and datasheet shows the module's real `examples/basic.ts`, pinned to a commit:

- `src/data/snippet-sources.json` lists where each example comes from.
- `src/data/snippets/<module>.json` holds the code, the commit SHA it was read at, and an import map built from that commit's `package.json` `exports`, so `'../src/stores/memory.js'` renders as `'@shipstack-ai/auth/memory'`.
- The build never fetches anything.

Refresh them (and re-pin) with:

```sh
pnpm sync:snippets                          # shallow-clones each repo's default branch with your git credentials
pnpm sync:snippets -- --local /path/to/dir  # reads committed HEAD of sibling clones instead
pnpm sync:snippets -- --only auth,webhooks  # just some modules
```

Then review the diff: if an example changed length, adjust its `excerpt` range in `modules.ts`.

### Verified code

The quickstart (`src/content/quickstart.mdx`) was run as written against the auth and rate-limit commits named on the page, with Hono's `app.request()`: anonymous `/api/me` returns 401, sign-up 202, and `/api/me` with the session cookie 200. The "One shape" constructors were type-checked and run against the jobs, file-storage and rbac commits. Rules for copy: no invented users, testimonials, benchmarks, logos or prices; the comparison table compares categories and says where we lose.

### The audit-log demo

Every hash, error and result on `/audit-log/` comes from a real run of the module on Postgres, recorded in `src/data/audit-demo.json`. The page never computes a hash or a verdict itself. The transaction example (`examples/audit-log/approve-refund.ts`) runs in the same recording. To record again, build a clean checkout of audit-log and point the script at an empty database that you can throw away:

```sh
DATABASE_URL=postgres://localhost/audit_demo node scripts/record-audit-demo.mjs /path/to/audit-log
```

Clock and ids are fixed, so the same commit always gives the same file. Facts about other products on that page carry the date they were checked.

### Images

`public/og.png` (1200x630), `apple-touch-icon.png`, `icon-192.png`, `icon-512.png` and `favicon-32.png` are rendered from HTML by `pnpm gen:images` (Playwright) and committed. `favicon.svg` follows the OS color scheme.

## Design system

| Token      | Paper (light) | Blueprint (dark) | Use                                        |
| ---------- | ------------- | ---------------- | ------------------------------------------ |
| `--paper`  | `#F4F1EA`     | `#0B1E38`        | background                                 |
| `--ink`    | `#141414`     | `#E8F0F8`        | text, rules                                |
| `--signal` | `#FF5B1F`     | `#FF6A33`        | fills and strokes only, never small text   |
| `--signal-ink` | `#A8380C` | `#FF9466`        | orange text (meets 4.5:1 on paper)         |
| `--blue`   | `#2B4C7E`     | `#6FD3FF`        | hairlines (30%), dimension lines, the grid |

On screens up to 860px the wiring diagram becomes one straight run per connection, readable without scrolling, and code wraps below 560px. Wider code blocks scroll with a soft edge showing hidden content.

Spacing is an 8px scale (`--s1` = 8px to `--s16` = 128px) and the page background is a visible 8px/64px grid. Motion is limited to cards lifting 4px on hover, the wiring diagram drawing in once on scroll with one event per part travelling to audit-log, and the audit-log demo, which plays once and can be paused, stepped and replayed. Nothing loops. All of it is off under `prefers-reduced-motion`, where the demo shows each end state directly. The theme follows the OS and can be toggled; the choice is kept in `localStorage`.

## Deploy and base path

`.github/workflows/deploy.yml` builds and deploys to GitHub Pages on every push to `main`. In the repo settings, set Pages source to **GitHub Actions**.

The serving location is one setting:

| Repository variable | Unset (default)                              | Custom domain                     |
| ------------------- | -------------------------------------------- | --------------------------------- |
| `SITE_URL`          | `https://shipstack-ai.github.io` at `/website/` | `https://<domain>`, served at `/` |
| `BASE_PATH`         | derived                                      | optional override                 |

Set `SITE_URL` under Settings > Secrets and variables > Actions > Variables and add the domain in the Pages settings. Locally: `SITE_URL=https://example.dev pnpm build`. There is a styled `404.html` for Pages.

`.github/workflows/ci.yml` runs `astro check` and the build on every PR, and Lighthouse CI (`lighthouserc.json`) with a 95 minimum on performance, accessibility, best practices and SEO.

## Layout

```
src/
  components/   Hero, PartsBin, AuditBench, OneShape, Wiring, Quickstart, Compare, Principles, Header, Footer, CodeBlock, SectionHead
  content/      quickstart.mdx
  data/         modules.ts (single source of truth), snippet-sources.json, snippets/, audit-demo.json (recorded), audit-bench.ts (demo steps), shiki-themes.mjs
  layouts/      Base.astro
  pages/        index.astro, audit-log.astro, modules/[slug].astro, 404.astro
  styles/       global.css (tokens, primitives)
scripts/        sync-snippets.mjs, record-audit-demo.mjs, screenshots.mjs, gen-images.mjs
```

## License

[MIT](LICENSE)
