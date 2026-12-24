import type { Key } from './types.ts';

/** A key may create another key, but not a stronger one. */
export function issueKey(creator: Key, wanted: Key): Key {
  // Written so that a missing or invalid value is refused too.
  const outlives = creator.expiresAt !== null && !(wanted.expiresAt !== null && wanted.expiresAt <= creator.expiresAt);
  if (!wanted.scopes.every((scope) => creator.scopes.includes(scope))) throw new Error('exceeds its creator: scopes');
  if (creator.environment !== 'live' && wanted.environment !== creator.environment) throw new Error('exceeds its creator: environment');
  if (outlives) throw new Error('exceeds its creator: expiry');
  return { ...wanted };
}
