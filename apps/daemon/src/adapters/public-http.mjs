import { BlockList, isIP } from 'node:net';
import { Agent } from 'undici';

const blockedIpv4 = new BlockList();
const blockedIpv6 = new BlockList();
for (const [network, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
])
  blockedIpv4.addSubnet(network, prefix, 'ipv4');
for (const [network, prefix] of [
  ['::', 128],
  ['::1', 128],
  ['::ffff:0:0', 96],
  ['64:ff9b::', 96],
  ['64:ff9b:1::', 48],
  ['2001:db8::', 32],
  ['fc00::', 7],
  ['fe80::', 10],
  ['fec0::', 10],
  ['ff00::', 8],
])
  blockedIpv6.addSubnet(network, prefix, 'ipv6');

/** Loopback, private, link-local, documentation and other non-public addresses. */
export function addressIsPrivate(address) {
  const family = isIP(address);
  return (
    family === 0 ||
    (family === 4 ? blockedIpv4.check(address, 'ipv4') : blockedIpv6.check(address, 'ipv6'))
  );
}

/**
 * Resolves a URL's host and refuses private destinations, unless its origin is
 * explicitly allowed. Returns the addresses to pin the connection to, or [] for
 * an IP literal or an allowed private origin.
 */
export async function publicAddresses(url, resolver, allowedPrivateOrigins = new Set()) {
  const hostname = url.hostname.replace(/^\[|\]$/g, '');
  if (url.hostname === 'localhost' || isIP(hostname)) {
    if (
      (url.hostname === 'localhost' || addressIsPrivate(hostname)) &&
      !allowedPrivateOrigins.has(url.origin)
    )
      throw new Error('destination is private');
    return [];
  }
  const addresses = await resolver(url.hostname, { all: true, verbatim: true });
  if (
    !addresses.length ||
    (!allowedPrivateOrigins.has(url.origin) &&
      addresses.some((entry) => addressIsPrivate(entry.address)))
  )
    throw new Error('resolved to a private or unavailable destination');
  return addresses;
}

/** Connects only to the addresses already checked, so DNS can't change underneath. */
export function pinnedDispatcher(hostname, addresses) {
  if (!addresses.length) return undefined;
  let next = 0;
  return new Agent({
    connect: {
      lookup(requested, options, callback) {
        if (requested !== hostname)
          return callback(new Error('Connection changed destination hostname.'));
        if (options?.all) return callback(null, addresses);
        const selected = addresses[next++ % addresses.length];
        callback(null, selected.address, selected.family);
      },
    },
  });
}
