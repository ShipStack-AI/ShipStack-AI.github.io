import { getCollection } from 'astro:content';

/** Newest first. */
export const allNotes = async () =>
  (await getCollection('notes')).sort((a, b) => b.data.published.getTime() - a.data.published.getTime());

export const longDate = (d: Date) =>
  d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
export const isoDate = (d: Date) => d.toISOString().slice(0, 10);

/** A test file as a note shows it: without its imports. */
export const withoutImports = (source: string) => source.replace(/^(?:import .*\n)+/, '').trim();
