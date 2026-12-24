import { glob } from 'astro/loaders';
import { defineCollection, z } from 'astro:content';

const notes = defineCollection({
  loader: glob({ pattern: '*.mdx', base: './src/content/notes' }),
  schema: z.object({
    title: z.string(),
    description: z.string().max(170),
    published: z.coerce.date(),
    /** Set when the text changes in a way that readers should know about. */
    updated: z.coerce.date().optional(),
  }),
});

export const collections = { notes };
