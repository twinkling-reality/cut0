// Small helpers shared by the relying party and the owner log.
import { createHash } from 'node:crypto';

export const b64u = (bytes) => Buffer.from(bytes).toString('base64url');

// Strict base64url: only the URL-safe alphabet, no padding, and it must round-trip.
export function fromB64u(text, field = 'value') {
  if (typeof text !== 'string' || !/^[A-Za-z0-9_-]*$/.test(text)) throw new TypeError(`${field} is not base64url`);
  const out = Buffer.from(text, 'base64url');
  if (out.toString('base64url') !== text) throw new TypeError(`${field} is not canonical base64url`);
  return out;
}

export const sha256 = (data) => createHash('sha256').update(data).digest();
export const sha256hex = (data) => createHash('sha256').update(data).digest('hex');

// Canonical JSON (RFC 8785 JCS for the values used here): object keys sorted by UTF-16 code
// units, no whitespace, strings and numbers serialized as ECMAScript does. Refuses values JCS
// cannot carry or that would make two encodings of one event (undefined, NaN, BigInt, class instances).
export function canonicalJSON(value) {
  if (value === null || typeof value === 'boolean') return JSON.stringify(value);
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new TypeError('canonical JSON: numbers must be finite');
    return JSON.stringify(value);
  }
  if (typeof value === 'string') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJSON).join(',')}]`;
  if (typeof value === 'object') {
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) throw new TypeError('canonical JSON: only plain objects');
    const keys = Object.keys(value).sort();
    for (const k of keys) if (value[k] === undefined) throw new TypeError(`canonical JSON: ${k} is undefined`);
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJSON(value[k])}`).join(',')}}`;
  }
  throw new TypeError(`canonical JSON: cannot encode ${typeof value}`);
}
