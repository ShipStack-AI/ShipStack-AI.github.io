import { type Features, free, paid } from './catalog.ts';

/** `prices` are the active subscriptions of a customer, oldest first. */
export function featuresFor(prices: string[]): Features {
  const newest = prices.at(-1);
  if (newest === undefined) return free;
  return paid[newest] ?? free; // still looks at one subscription only
}
