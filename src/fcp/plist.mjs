// Property lists: a binary plist ("bplist00") reader and a small XML plist reader.
//
// Binary format source: Apple's CFBinaryPList.c, the header comment that documents the layout
// (header "bplist00", objects, offset table, 32-byte trailer) and the marker bytes:
//   0x00 null, 0x08 false, 0x09 true, 0x0F fill, 0x1n int of 2^n bytes, 0x2n real of 2^n bytes,
//   0x33 date (8-byte float, seconds since 2001-01-01), 0x4n data, 0x5n ASCII string,
//   0x6n UTF-16BE string, 0x8n UID of n+1 bytes, 0xAn array, 0xDn dict; a low nibble of 0xF means
//   an int with the count follows. In version "00", 1, 2 and 4-byte ints are unsigned and 8-byte
//   ints are signed.
//   https://github.com/apple-oss-distributions/CF/blob/main/CFBinaryPList.c
// Behaviour follows CPython's plistlib reader, so the port decodes exactly what the Python
// reader decodes: any malformed input throws. The binary reader and the date pattern follow its
// Lib/plistlib.py, written anew in JavaScript, with limits on size, count and depth, and no cycles.
// Copyright (c) 2001 Python Software Foundation; All Rights Reserved. PSF License Version 2, in
// THIRD_PARTY_NOTICES.md.

import { PyDate, pyInt, pyFloat } from './py.mjs';
import { parseXml } from './xml.mjs';

export class UID {
  constructor(n) { this.data = n; }
}

export class PlistError extends Error {}

// 1 MiB leaves more than 100x headroom over real Final Cut plists and metadata archives
// while bounding memory and parse time on the watch tick and library reader.
export const MAX_PLIST_BYTES = 1 * 1024 * 1024;
export const MAX_PLIST_NODES = 100000;
const MAX_PLIST_DEPTH = 128;

const UTF16 = new TextDecoder('utf-16be', { fatal: true, ignoreBOM: true });

const limitErr = (msg) => Object.assign(new PlistError(msg), { limit: true });

function uintBE(b, off, size) {
  if (off + size > b.length) throw new PlistError('read past end');
  if (size <= 6) { let v = 0; for (let i = 0; i < size; i++) v = v * 256 + b[off + i]; return v; }
  let v = 0n;
  for (let i = 0; i < size; i++) v = (v << 8n) | BigInt(b[off + i]);
  return v <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(v) : v;
}

function intBE(b, off, size, signed) {
  const end = Math.min(off + size, b.length); // Python reads what is there
  let v = 0n;
  for (let i = off; i < end; i++) v = (v << 8n) | BigInt(b[i]);
  const bits = BigInt((end - off) * 8);
  if (signed && bits > 0n && (v >> (bits - 1n)) & 1n) v -= 1n << bits;
  return v >= BigInt(Number.MIN_SAFE_INTEGER) && v <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(v) : v;
}

export function parseBinaryPlist(buf, { maxNodes = MAX_PLIST_NODES } = {}) {
  const b = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  if (b.length > MAX_PLIST_BYTES) throw limitErr(`plist exceeds the ${MAX_PLIST_BYTES} byte limit`);
  if (b.length < 32 + 8) throw new PlistError('too short');
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const t = b.length - 32;
  const offsetSize = b[t + 6];
  const refSize = b[t + 7];
  const numObjects = uintBE(b, t + 8, 8);
  const topObject = uintBE(b, t + 16, 8);
  const tableOffset = uintBE(b, t + 24, 8);
  if (typeof numObjects !== 'number' || typeof tableOffset !== 'number' || typeof topObject !== 'number') throw new PlistError('trailer too large');
  if (!offsetSize || offsetSize > 8 || !refSize || refSize > 8) throw new PlistError('bad trailer');
  if (numObjects > t || tableOffset < 8 || tableOffset + numObjects * offsetSize > t) throw new PlistError('offset table past end');
  const offsets = new Array(numObjects);
  const seenOffsets = new Set();
  for (let i = 0; i < numObjects; i++) {
    const off = uintBE(b, tableOffset + i * offsetSize, offsetSize);
    if (typeof off !== 'number' || off < 8 || off >= tableOffset) throw new PlistError('bad offset');
    if (seenOffsets.has(off)) throw limitErr('duplicate object offset in binary plist');
    seenOffsets.add(off);
    offsets[i] = off;
  }
  const UNDEF = Symbol('undef');
  const objects = new Array(numObjects).fill(UNDEF);
  const sizes = new Map();
  const visiting = new Set();
  let nodes = 0;

  const charge = (k = 1) => {
    nodes += k;
    if (nodes > maxNodes) throw limitErr(`binary plist exceeds the ${maxNodes}-node limit`);
  };

  function size(tokenL, pos) {
    if (tokenL !== 0xf) return [tokenL, pos];
    if (pos >= b.length) throw new PlistError('read past end');
    const h = b[pos] & 0xf0;
    const m = b[pos] & 0x0f;
    if (h !== 0x10 || m > 4) throw limitErr(`bad length integer marker 0x${b[pos].toString(16)}`);
    const s = 1 << m;
    return [uintBE(b, pos + 1, s), pos + 1 + s];
  }
  function refs(n, pos) {
    if (typeof n !== 'number' || n < 0 || pos + n * refSize > b.length) throw new PlistError('refs past end');
    const out = new Array(n);
    for (let i = 0; i < n; i++) out[i] = uintBE(b, pos + i * refSize, refSize);
    return out;
  }
  function read(ref, depth = 0) {
    if (depth > MAX_PLIST_DEPTH) throw limitErr(`binary plist nesting exceeds ${MAX_PLIST_DEPTH} levels`);
    if (typeof ref !== 'number' || ref < 0 || ref >= numObjects) throw new PlistError('bad ref');
    if (visiting.has(ref)) throw limitErr('cyclic object reference in binary plist');
    const have = objects[ref];
    if (have !== UNDEF) {
      charge(sizes.get(ref) ?? 1);
      return have;
    }
    const before = nodes;
    charge(1);
    const off = offsets[ref];
    const token = b[off];
    const H = token & 0xf0; const L = token & 0x0f;
    let result;
    if (token === 0x00) result = null;
    else if (token === 0x08) result = false;
    else if (token === 0x09) result = true;
    else if (token === 0x0f) result = new Uint8Array(0);
    else if (H === 0x10) {
      if (L > 4) throw limitErr(`binary plist integer width 2^${L} exceeds 16 bytes`);
      result = intBE(b, off + 1, 1 << L, L >= 3);
    }
    else if (token === 0x22) { if (off + 5 > b.length) throw new PlistError('eof'); result = dv.getFloat32(off + 1); }
    else if (token === 0x23) { if (off + 9 > b.length) throw new PlistError('eof'); result = dv.getFloat64(off + 1); }
    else if (token === 0x33) { if (off + 9 > b.length) throw new PlistError('eof'); result = PyDate.fromAppleSeconds(dv.getFloat64(off + 1)); }
    else if (H === 0x40) {
      const [s, p] = size(L, off + 1);
      if (typeof s !== 'number' || p + s > b.length) throw new PlistError('data past end');
      result = b.slice(p, p + s);
    } else if (H === 0x50) {
      const [s, p] = size(L, off + 1);
      if (typeof s !== 'number' || p + s > b.length) throw new PlistError('string past end');
      let str = '';
      for (let i = p; i < p + s; i++) {
        if (b[i] > 0x7f) throw new PlistError('non-ASCII byte in ASCII string');
        str += String.fromCharCode(b[i]);
      }
      result = str;
    } else if (H === 0x60) {
      const [s, p] = size(L, off + 1);
      if (typeof s !== 'number' || p + s * 2 > b.length) throw new PlistError('string past end');
      result = UTF16.decode(b.subarray(p, p + s * 2));
    } else if (H === 0x80) {
      result = new UID(uintBE(b, off + 1, 1 + L));
    } else if (H === 0xa0) {
      const [s, p] = size(L, off + 1);
      const r = refs(s, p);
      result = [];
      visiting.add(ref);
      try { for (const x of r) result.push(read(x, depth + 1)); } finally { visiting.delete(ref); }
    } else if (H === 0xd0) {
      const [s, p] = size(L, off + 1);
      const kr = refs(s, p);
      const or = refs(s, p + s * refSize);
      result = new Map();
      visiting.add(ref);
      try {
        for (let i = 0; i < s; i++) {
          const k = read(kr[i], depth + 1);
          if (Array.isArray(k) || k instanceof Map) throw new PlistError('unhashable key');
          result.set(k, read(or[i], depth + 1));
        }
      } finally { visiting.delete(ref); }
    } else throw new PlistError(`unknown marker 0x${token.toString(16)}`);
    objects[ref] = result;
    sizes.set(ref, Math.max(1, nodes - before));
    return result;
  }
  return read(topObject, 0);
}

const B64 = (s) => Uint8Array.from(Buffer.from(s.replace(/\s+/g, ''), 'base64'));
const DATE_RE = /^(\d\d\d\d)(?:-(\d\d)(?:-(\d\d)(?:T(\d\d)(?::(\d\d)(?::(\d\d))?)?)?)?)?Z/;

// XML plist, the subset plistlib reads: dict, array, key, string, integer, real, true, false, date, data
export function parseXmlPlist(text, { maxNodes = MAX_PLIST_NODES } = {}) {
  if (typeof text !== 'string' || Buffer.byteLength(text, 'utf8') > MAX_PLIST_BYTES) throw limitErr(`plist exceeds the ${MAX_PLIST_BYTES} byte limit`);
  if (/<!ENTITY/.test(text)) throw new PlistError('XML entity declarations are not supported in plist files');
  const root = parseXml(text);
  if (root.tag !== 'plist') throw new PlistError('not a plist');
  const kids = root.children;
  if (!kids.length) throw new PlistError('empty plist');
  let nodes = 0;
  return value(kids[0]);
  function value(el) {
    if (++nodes > maxNodes) throw limitErr(`XML plist exceeds the ${maxNodes}-node limit`);
    switch (el.tag) {
      case 'dict': {
        const m = new Map();
        const c = el.children;
        for (let i = 0; i < c.length; i += 2) {
          if (c[i].tag !== 'key' || !c[i + 1]) throw new PlistError('unmatched key');
          m.set(c[i].text ?? '', value(c[i + 1]));
        }
        return m;
      }
      case 'array': return el.children.map(value);
      case 'key': case 'string': return el.text ?? '';
      case 'integer': {
        const t = (el.text ?? '').trim();
        if (!t || t.length > 128) throw new PlistError('bad integer');
        let v;
        if (/^0x[0-9a-f]+$/i.test(t)) v = BigInt(t);
        else if (/^[+-]?0x/i.test(t)) throw new PlistError('bad integer');
        else v = pyInt(t);
        if (v === null) throw new PlistError('bad integer');
        return v >= BigInt(Number.MIN_SAFE_INTEGER) && v <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(v) : v;
      }
      case 'real': { const v = pyFloat(el.text ?? ''); if (v === null) throw new PlistError('bad real'); return v; }
      case 'true': return true;
      case 'false': return false;
      case 'data': return B64(el.text ?? '');
      case 'date': {
        const m = DATE_RE.exec(el.text ?? '');
        if (!m) throw new PlistError('bad date');
        const n = (x, d) => (x === undefined ? d : Number(x));
        return PyDate.fromParts(n(m[1]), n(m[2], 1), n(m[3], 1), n(m[4], 0), n(m[5], 0), n(m[6], 0));
      }
      default: throw new PlistError(`unknown plist element ${el.tag}`);
    }
  }
}

// plistlib.loads: binary or XML by the first bytes
export function parsePlist(buf, opts) {
  const b = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  if (b.length > MAX_PLIST_BYTES) throw limitErr(`plist exceeds the ${MAX_PLIST_BYTES} byte limit`);
  const head = Buffer.from(b.subarray(0, 8)).toString('latin1');
  if (head === 'bplist00') return parseBinaryPlist(b, opts);
  let text;
  try { text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(b); } catch { throw new PlistError('invalid utf-8'); }
  const t = text.trimStart();
  if (t.startsWith('<?xml') || t.startsWith('<plist')) return parseXmlPlist(text, opts);
  throw new PlistError('invalid file');
}
