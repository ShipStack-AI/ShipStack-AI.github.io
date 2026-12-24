import type { APIRoute } from 'astro';
import { llmsTxt } from '../data/llms';

export const GET: APIRoute = ({ site }) =>
  new Response(llmsTxt(new URL(import.meta.env.BASE_URL, site).href.replace(/\/$/, '')));
