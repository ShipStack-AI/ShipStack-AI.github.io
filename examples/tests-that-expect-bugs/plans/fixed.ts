import { type Features, free, paid } from './catalog.ts';

/** `prices` are the active subscriptions of a customer, oldest first. */
export function featuresFor(prices: string[]): Features {
  const newestKnown = prices.findLast((price) => Object.hasOwn(paid, price));
  return newestKnown === undefined ? free : paid[newestKnown];
}
