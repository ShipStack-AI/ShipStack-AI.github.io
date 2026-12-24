import type { Key } from './types.ts';

/** A key may create another key, but not a stronger one. */
export function issueKey(creator: Key, wanted: Key): Key {
  if (!wanted.scopes.every((scope) => creator.scopes.includes(scope))) throw new Error('exceeds its creator: scopes');
  return { ...wanted };
}
