import type { APIRoute } from 'astro';
import { llmsTxt } from '../data/llms';
import { allNotes } from '../data/notes';

export const GET: APIRoute = async ({ site }) =>
  new Response(llmsTxt(new URL(import.meta.env.BASE_URL, site).href.replace(/\/$/, ''), await allNotes()));
