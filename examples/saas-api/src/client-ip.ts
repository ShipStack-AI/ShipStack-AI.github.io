import { isIP } from 'node:net';

/**
 * The client's address, for rate limiting. With no proxy (`hops` 0) it is the connection's
 * address and X-Forwarded-For is ignored, because anyone can send that header.
 *
 * Each proxy appends the address it received the request from. With `hops` proxies of your own
 * in front, the client is therefore the `hops`-th entry from the RIGHT. Entries further left are
 * whatever the client sent. Only set this if the app cannot be reached except through them.
 */
export function clientIp(
  remoteAddress: string | undefined,
  forwardedFor: string | undefined,
  hops: number,
): string {
  if (hops > 0) {
    const entry = forwardedFor?.split(',').at(-hops)?.trim();
    if (entry && isIP(entry)) return entry;
  }
  return remoteAddress ?? 'unknown';
}
