import { glob } from 'astro/loaders';
import { defineCollection, z } from 'astro:content';

const notes = defineCollection({
  loader: glob({ pattern: '*.mdx', base: './src/content/notes' }),
  schema: z.object({
    /** May use the counts below, as in '{affected} of {repos}'. */
    title: z.string(),
    /** Numbers of a study, so that each is written once. */
    counts: z.record(z.number()).optional(),
    description: z.string().max(170),
    published: z.coerce.date(),
    /** Set when the text changes in a way that readers should know about. */
    updated: z.coerce.date().optional(),
  }).transform((note) => ({
    ...note,
    title: note.title.replace(/\{(\w+)\}/g, (_, name: string) => {
      const n = note.counts?.[name];
      if (n === undefined) throw new Error(`The title uses {${name}}, which is not in counts`);
      return String(n);
    }),
  })),
});

export const collections = { notes };
