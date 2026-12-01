/**
 * Fetching a URL someone else chose, from this server, without reaching this server's own network.
 *
 * The address is checked when the connection is made (a `lookup` hook on the socket), not only before:
 * checking a name and then letting fetch resolve it again is exactly what DNS rebinding exploits.
 * Redirects are followed by hand and every hop is checked the same way.
 */
import { lookup as dnsLookup } from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import { BlockList, isIP } from 'node:net';

const blocked = new BlockList();
for (const [network, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
  ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
]) blocked.addSubnet(network, prefix, 'ipv4');
for (const [network, prefix] of [
  ['::', 128], ['::1', 128], ['64:ff9b::', 96], ['64:ff9b:1::', 48], ['100::', 64], ['2001::', 32], ['2001:db8::', 32],
  ['fc00::', 7], ['fe80::', 10], ['fec0::', 10], ['ff00::', 8],
]) blocked.addSubnet(network, prefix, 'ipv6');

/** IPv4 behind an IPv4-mapped IPv6 address, in either spelling (`::ffff:127.0.0.1` or `::ffff:7f00:1`). */
const mappedV4 = (address) => {
  const lower = address.toLowerCase();
  const dotted = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(lower);
  if (dotted) return dotted[1];
  const hex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(lower);
  if (!hex) return '';
  const high = parseInt(hex[1], 16);
  const low = parseInt(hex[2], 16);
  return [high >> 8, high & 255, low >> 8, low & 255].join('.');
};

/** True for loopback, private, link-local, reserved and other non-public addresses. */
export function isPrivateAddress(address) {
  const raw = String(address || '').replace(/^\[|\]$/g, '');
  const v4 = isIP(raw) === 4 ? raw : mappedV4(raw);
  if (v4) return blocked.check(v4, 'ipv4');
  if (isIP(raw) === 6) return blocked.check(raw, 'ipv6');
  return true;
}

export class PublicFetchError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

/**
 * `RWP_ALLOW_PRIVATE_FETCH=true` lets a developer point a test seller at `localhost`. Never set it on a
 * server other people can reach.
 */
const privateAllowed = () => (process.env.RWP_ALLOW_PRIVATE_FETCH || '').trim() === 'true';

/** A `lookup` for sockets that refuses any name resolving to a non-public address. */
const publicLookup = (hostname, options, callback) => {
  dnsLookup(hostname, { ...options, all: true }, (error, addresses) => {
    if (error) return callback(error);
    const list = Array.isArray(addresses) ? addresses : [];
    if (!list.length || (!privateAllowed() && list.some(({ address }) => isPrivateAddress(address)))) {
      return callback(new PublicFetchError(`"${hostname}" resolves to a private or local network address, which this server will not contact.`));
    }
    if (options?.all) return callback(null, list);
    return callback(null, list[0].address, list[0].family);
  });
};

/** Refuses a URL this server must not request, before any connection: scheme, credentials, literal IPs. */
export function assertPublicUrl(raw, { allowHttp = false } = {}) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new PublicFetchError(`"${raw}" is not a valid URL.`);
  }
  if (url.protocol !== 'https:' && !(allowHttp && url.protocol === 'http:')) throw new PublicFetchError(`Only ${allowHttp ? 'http(s)' : 'https'}:// addresses are accepted.`);
  if (url.username || url.password) throw new PublicFetchError('The address must not contain a username or password.');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (!privateAllowed() && isIP(host) && isPrivateAddress(host)) throw new PublicFetchError(`"${host}" is a private or local network address, which this server will not contact.`);
  return url;
}

/**
 * A `fetch`-shaped GET for code that takes a `fetchImpl` (and is tested with a fake one): `ok`, `status`
 * and `json()`/`text()` over `publicGet`, which refuses private addresses and limits the size.
 */
export async function publicFetch(input, init = {}) {
  const timeoutMs = Number(init.timeoutMs) || 10_000;
  const answer = await publicGet(String(input), {
    maxBytes: Number(init.maxBytes) || 2 * 1024 * 1024,
    timeoutMs,
    maxRedirects: init.redirect === 'error' ? 0 : 3,
    allowHttp: privateAllowed(),
    headers: init.headers || {},
  });
  const text = answer.body.toString('utf8');
  return {
    ok: answer.status >= 200 && answer.status < 300,
    status: answer.status,
    headers: answer.headers,
    text: async () => text,
    json: async () => JSON.parse(text),
  };
}

/**
 * GET `raw` and return `{ status, headers, body: Buffer }`. Every connection goes through `publicLookup`;
 * at most `maxRedirects` redirects, each checked again; the body is cut off past `maxBytes` (413).
 */
export async function publicGet(raw, { maxBytes = 25 * 1024 * 1024, timeoutMs = 60_000, maxRedirects = 3, allowHttp = false, headers = {} } = {}) {
  let url = assertPublicUrl(raw, { allowHttp });
  for (let redirects = 0; ; redirects += 1) {
    const answer = await new Promise((resolve, reject) => {
      const client = url.protocol === 'https:' ? https : http;
      const request = client.get(url, { lookup: publicLookup, headers, timeout: timeoutMs }, (response) => {
        const status = response.statusCode || 0;
        if (status >= 300 && status < 400 && response.headers.location) {
          response.resume();
          resolve({ status, headers: response.headers, body: Buffer.alloc(0) });
          return;
        }
        const declared = Number(response.headers['content-length']);
        if (declared > maxBytes) {
          response.destroy();
          reject(new PublicFetchError(`The file at ${url.href} is larger than the ${Math.round(maxBytes / 1024 / 1024)} MB limit.`, 413));
          return;
        }
        const chunks = [];
        let size = 0;
        response.on('data', (chunk) => {
          size += chunk.length;
          if (size > maxBytes) {
            response.destroy();
            reject(new PublicFetchError(`The file at ${url.href} is larger than the ${Math.round(maxBytes / 1024 / 1024)} MB limit.`, 413));
            return;
          }
          chunks.push(chunk);
        });
        response.on('end', () => resolve({ status, headers: response.headers, body: Buffer.concat(chunks) }));
        response.on('error', reject);
      });
      request.on('timeout', () => request.destroy(new PublicFetchError(`${url.href} did not answer within ${Math.round(timeoutMs / 1000)} seconds.`, 502)));
      request.on('error', reject);
    });
    if (answer.status >= 300 && answer.status < 400 && answer.headers.location) {
      if (redirects >= maxRedirects) throw new PublicFetchError(`${raw} redirected more than ${maxRedirects} times.`, 502);
      url = assertPublicUrl(new URL(String(answer.headers.location), url).href, { allowHttp });
      continue;
    }
    return answer;
  }
}
