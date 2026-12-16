// Which pages cut0 may open to listen to: public http(s) pages only. An address must be public;
// a name must have a dot, must not be a name for this Mac or the local network, and must resolve
// to public addresses only. new URL has already turned every numeric form of an address (decimal,
// octal, hex, short) into its dotted form, so one check covers them all.
import dns from 'node:dns/promises';
import net from 'node:net';
import os from 'node:os';
import url from 'node:url';
import { Refusal } from './refusal.mjs';

const BLOCKED = new net.BlockList();
for (const [a, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3]]) BLOCKED.addSubnet(a, bits, 'ipv4');
const LOCAL_SUFFIXES = ['.local', '.localhost', '.localdomain', '.internal', '.home.arpa', '.lan', '.home', '.corp'];

// An IPv6 address as its 16 bytes, from any written form (short, full, with a dotted tail), or null.
export function v6bytes(a) {
  const s = String(a).toLowerCase().replace(/%.*$/, '');
  if (net.isIP(s) !== 6) return null;
  let head = s;
  let tail = [];
  const dotted = /(\d+\.\d+\.\d+\.\d+)$/.exec(s);
  if (dotted) {
    tail = dotted[1].split('.').map(Number);
    head = s.slice(0, -dotted[1].length);
    if (head.endsWith(':') && !head.endsWith('::')) head = head.slice(0, -1);
  }
  const words = (part) => (part ? part.split(':').map((w) => parseInt(w, 16)) : []);
  const [l, r] = head.includes('::') ? head.split('::') : [head, null];
  const left = words(l);
  const right = r === null ? [] : words(r);
  const fill = 8 - tail.length / 2 - left.length - right.length;
  const all = [...left, ...Array(r === null ? 0 : fill).fill(0), ...right];
  const bytes = [];
  for (const w of all) bytes.push(w >> 8, w & 255);
  bytes.push(...tail);
  return bytes.length === 16 ? bytes : null;
}

// Every address of this Mac's own interfaces: never a place a page may go, public or not.
const ownAddresses = () => {
  const out = new Set();
  for (const list of Object.values(os.networkInterfaces())) for (const x of list ?? []) out.add(x.family === 'IPv6' ? (v6bytes(x.address) ?? []).join('.') : x.address);
  return out;
};

const v4 = (b, i) => `${b[i]}.${b[i + 1]}.${b[i + 2]}.${b[i + 3]}`;
const zero = (b, from, to) => b.slice(from, to).every((x) => x === 0);
export function publicAddress(a) {
  const v = net.isIP(String(a).replace(/%.*$/, ''));
  if (v === 4) return !BLOCKED.check(a, 'ipv4') && !ownAddresses().has(a);
  if (v !== 6) return false;
  const b = v6bytes(a);
  if (!b) return false;
  if (ownAddresses().has(b.join('.'))) return false;
  if (zero(b, 0, 12)) return false;                                                   // ::/96: ::, ::1, IPv4-compatible
  if (zero(b, 0, 10) && b[10] === 0xff && b[11] === 0xff) return publicAddress(v4(b, 12));  // ::ffff:0:0/96 mapped
  if (zero(b, 0, 8) && b[8] === 0xff && b[9] === 0xff && zero(b, 10, 12)) return false;  // ::ffff:0:0:0/96 (SIIT), never routed
  if (b[0] === 0x00 && b[1] === 0x64 && b[2] === 0xff && b[3] === 0x9b) {
    if (b[4] === 0 && b[5] === 1) return false;                                       // 64:ff9b:1::/48, local-use NAT64
    return zero(b, 4, 12) ? publicAddress(v4(b, 12)) : false;                          // 64:ff9b::/96
  }
  if (b[0] === 0x20 && b[1] === 0x02) return publicAddress(v4(b, 2));                  // 6to4
  if ((b[0] & 0xfe) === 0xfc) return false;                                           // fc00::/7
  if (b[0] === 0xfe && (b[1] & 0xc0) === 0x80) return false;                          // fe80::/10
  if (b[0] === 0xfe && (b[1] & 0xc0) === 0xc0) return false;                          // fec0::/10
  if (b[0] === 0xff) return false;                                                    // multicast
  if (b[0] === 0x20 && b[1] === 0x01 && b[2] === 0x0d && b[3] === 0xb8) return false; // documentation
  if (b[0] === 0x01 && zero(b, 1, 8)) return false;                                   // 100::/64
  if (b[0] === 0x20 && b[1] === 0x01 && b[2] === 0x00 && b[3] === 0x00) return false; // Teredo
  return true;
}

export const NOT_PUBLIC = 'cut0 listens to public web pages only: give the address of a page on the public web (http or https, a name such as www.example.com), not one on this Mac or the local network.';
const refuse = () => new Refusal({ field: 'url', fix: NOT_PUBLIC });

const LOOKUP = (h) => dns.lookup(h, { all: true, verbatim: true });

// A host as every check sees it: lower case, punycode for a name in another script, brackets off
// an IPv6 address, and one final dot removed ("localhost." is localhost).
export function normalHost(raw) {
  let h = String(raw ?? '').toLowerCase();
  if (h.startsWith('[') && h.endsWith(']')) h = h.slice(1, -1);
  if (h.endsWith('.')) h = h.slice(0, -1);
  if (!net.isIP(h)) h = url.domainToASCII(h);
  return h;
}

// The public addresses of a host, or a Refusal thrown. testHost ("127.0.0.1:<port>") is for the
// real-tap test alone: listen() takes it as an option that nothing else passes.
export async function publicAddresses(rawHost, port, { lookup = LOOKUP, testHost = null } = {}) {
  const host = normalHost(rawHost);
  if (testHost && host === '127.0.0.1' && `${host}:${port}` === testHost) return [host];
  if (!host) throw refuse();
  if (net.isIP(host)) { if (!publicAddress(host)) throw refuse(); return [host]; }
  if (!host.includes('.') || host === 'localhost' || LOCAL_SUFFIXES.some((s) => host.endsWith(s))) throw refuse();
  let addrs = [];
  try { addrs = await lookup(host); } catch { throw new Refusal({ field: 'url', fix: `the name ${host} does not resolve: give the address of a page on the public web.` }); }
  if (!addrs.length || addrs.some((x) => !publicAddress(x.address))) throw refuse();
  return addrs.map((x) => x.address);
}

// Whether url is a public http(s) page: { url (with its normal host), host } or a Refusal thrown.
export async function checkPublicUrl(raw, options = {}) {
  let u = null;
  try { u = typeof raw === 'string' ? new URL(raw) : null; } catch { /* not a URL */ }
  if (!u || !['http:', 'https:'].includes(u.protocol) || u.username || u.password) throw refuse();
  const port = u.port || (u.protocol === 'https:' ? '443' : '80');
  await publicAddresses(u.hostname, port, options);
  // The page is opened by its normal host, so no engine sees a final dot.
  const host = normalHost(u.hostname);
  u.hostname = net.isIP(host) === 6 ? `[${host}]` : host;
  return { url: u.href, host };
}
