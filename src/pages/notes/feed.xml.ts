import type { APIRoute } from 'astro';
import { allNotes } from '../../data/notes';

const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export const GET: APIRoute = async ({ site }) => {
  const root = new URL(import.meta.env.BASE_URL, site).href.replace(/\/$/, '');
  const items = (await allNotes()).map(
    (n) => `    <item>
      <title>${xml(n.data.title)}</title>
      <link>${root}/notes/${n.id}/</link>
      <guid>${root}/notes/${n.id}/</guid>
      <pubDate>${n.data.published.toUTCString()}</pubDate>
      <description>${xml(n.data.description)}</description>
    </item>`,
  );
  const body = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>ShipStack AI notes</title>
    <link>${root}/notes/</link>
    <description>What ShipStack AI learned while building software.</description>
    <language>en</language>
    <atom:link href="${root}/notes/feed.xml" rel="self" type="application/rss+xml" />
${items.join('\n')}
  </channel>
</rss>
`;
  return new Response(body, { headers: { 'Content-Type': 'application/rss+xml; charset=utf-8' } });
};
