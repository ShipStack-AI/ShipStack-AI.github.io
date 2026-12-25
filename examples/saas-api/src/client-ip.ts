import { isIP, isIPv6 } from 'node:net';

/**
 * The client's address, for rate limiting. With no proxy (`hops` 0) it is the connection's
 * address and X-Forwarded-For is ignored, because anyone can send that header.
 *
 * Each proxy appends the address it received the request from. With `hops` proxies of your own
 * in front, the client is therefore the `hops`-th entry from the RIGHT. Entries further left are
 * whatever the client sent. Only set this if the app cannot be reached except through them.
 *
 * An IPv6 address is returned as its /64 network: one customer usually has all of it, and could
 * otherwise use a new address, with a new limit, for every request.
 */
export function clientIp(
  remoteAddress: string | undefined,
  forwardedFor: string | undefined,
  hops: number,
): string {
  if (hops > 0) {
    const entry = forwardedFor?.split(',').at(-hops)?.trim();
    if (entry && isIP(entry)) return ipv6Network(entry);
  }
  return ipv6Network(remoteAddress ?? 'unknown');
}

/** The /64 network of an IPv6 address. Anything else is returned as it is. */
function ipv6Network(address: string): string {
  if (!isIPv6(address)) return address;
  // URL writes every IPv6 address the same way, in hexadecimal. It does not accept a %zone.
  const { hostname } = new URL(`http://[${address.split('%')[0]}]`);
  const [left = [], right = []] = hostname
    .slice(1, -1)
    .split('::')
    .map((part) => part.split(':').filter(Boolean));
  const zeros = Array<string>(8 - left.length - right.length).fill('0');
  const groups = [...left, ...zeros, ...right];

  // ::ffff:a.b.c.d is an IPv4 address.
  if (groups.slice(0, 6).join(':') === '0:0:0:0:0:ffff') {
    return groups
      .slice(6)
      .flatMap((group) => [parseInt(group, 16) >> 8, parseInt(group, 16) & 255])
      .join('.');
  }
  return `${groups.slice(0, 4).join(':')}::/64`;
}
