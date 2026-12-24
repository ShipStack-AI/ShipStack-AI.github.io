import type { APIRoute } from 'astro';
import { llmsFullTxt } from '../data/llms';

export const GET: APIRoute = ({ site }) =>
  new Response(llmsFullTxt(new URL(import.meta.env.BASE_URL, site).href.replace(/\/$/, '')));
