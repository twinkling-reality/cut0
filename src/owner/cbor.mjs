// Minimal CBOR (RFC 8949) for WebAuthn: attestation objects, authenticator data extensions and
// COSE keys. Strict on purpose: definite lengths only, no duplicate map keys, bounded nesting,
// UTF-8 checked text. An encoder is included for tests and the software authenticator.

export class CborError extends Error {
  constructor(message) { super(`CBOR: ${message}`); this.code = 'cbor'; }
}

export class Tagged {
  constructor(tag, value) { this.tag = tag; this.value = value; }
}

const utf8 = new TextDecoder('utf-8', { fatal: true });
const MAX_DEPTH = 16;

// Decode one data item starting at `offset`. Returns { value, end }.
export function decodeFirst(input, offset = 0) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  let pos = offset;

  const need = (n) => { if (pos + n > buf.length) throw new CborError(`truncated at byte ${pos}`); };

  function readLength(info) {
    if (info < 24) return info;
    if (info === 24) { need(1); const v = buf[pos]; pos += 1; return v; }
    if (info === 25) { need(2); const v = buf.readUInt16BE(pos); pos += 2; return v; }
    if (info === 26) { need(4); const v = buf.readUInt32BE(pos); pos += 4; return v; }
    if (info === 27) {
      need(8);
      const v = buf.readBigUInt64BE(pos); pos += 8;
      if (v > BigInt(Number.MAX_SAFE_INTEGER)) throw new CborError('integer larger than 2^53 - 1');
      return Number(v);
    }
    if (info === 31) throw new CborError('indefinite length items are not allowed');
    throw new CborError(`reserved additional information ${info}`);
  }

  function item(depth) {
    if (depth > MAX_DEPTH) throw new CborError('nesting too deep');
    need(1);
    const first = buf[pos]; pos += 1;
    const major = first >> 5;
    const info = first & 0x1f;
    switch (major) {
      case 0: return readLength(info);
      case 1: return -1 - readLength(info);
      case 2: { const n = readLength(info); need(n); const v = Buffer.from(buf.subarray(pos, pos + n)); pos += n; return v; }
      case 3: {
        const n = readLength(info); need(n);
        let v;
        try { v = utf8.decode(buf.subarray(pos, pos + n)); } catch { throw new CborError('text string is not valid UTF-8'); }
        pos += n; return v;
      }
      case 4: {
        const n = readLength(info);
        if (n > buf.length - pos) throw new CborError('array longer than the input');
        const out = [];
        for (let i = 0; i < n; i++) out.push(item(depth + 1));
        return out;
      }
      case 5: {
        const n = readLength(info);
        if (n * 2 > buf.length - pos) throw new CborError('map longer than the input');
        const out = new Map();
        for (let i = 0; i < n; i++) {
          const k = item(depth + 1);
          if (typeof k !== 'number' && typeof k !== 'string') throw new CborError('map keys must be integers or text');
          if (out.has(k)) throw new CborError(`duplicate map key ${JSON.stringify(k)}`);
          out.set(k, item(depth + 1));
        }
        return out;
      }
      case 6: { const tag = readLength(info); return new Tagged(tag, item(depth + 1)); }
      case 7: {
        if (info === 20) return false;
        if (info === 21) return true;
        if (info === 22) return null;
        if (info === 23) return undefined;
        if (info === 25) { need(2); const v = buf.readUInt16BE(pos); pos += 2; return half(v); }
        if (info === 26) { need(4); const v = buf.readFloatBE(pos); pos += 4; return v; }
        if (info === 27) { need(8); const v = buf.readDoubleBE(pos); pos += 8; return v; }
        throw new CborError(`unsupported simple value ${info}`);
      }
      default: throw new CborError('unreachable');
    }
  }

  const value = item(0);
  return { value, end: pos };
}

// Decode exactly one data item; trailing bytes are an error.
export function decode(input) {
  const { value, end } = decodeFirst(input, 0);
  if (end !== input.length) throw new CborError(`${input.length - end} trailing bytes`);
  return value;
}

function half(v) {
  const sign = v & 0x8000 ? -1 : 1;
  const exp = (v >> 10) & 0x1f;
  const frac = v & 0x3ff;
  if (exp === 0) return sign * 2 ** -14 * (frac / 1024);
  if (exp === 31) return frac ? NaN : sign * Infinity;
  return sign * 2 ** (exp - 15) * (1 + frac / 1024);
}

// ---------- encoding (CTAP2 canonical: shortest lengths, map keys sorted by encoded bytes) ----------

function head(major, n) {
  if (n < 24) return Buffer.from([(major << 5) | n]);
  if (n < 0x100) return Buffer.from([(major << 5) | 24, n]);
  if (n < 0x10000) { const b = Buffer.alloc(3); b[0] = (major << 5) | 25; b.writeUInt16BE(n, 1); return b; }
  if (n < 0x100000000) { const b = Buffer.alloc(5); b[0] = (major << 5) | 26; b.writeUInt32BE(n, 1); return b; }
  const b = Buffer.alloc(9); b[0] = (major << 5) | 27; b.writeBigUInt64BE(BigInt(n), 1); return b;
}

export function encode(value) {
  if (value === false) return Buffer.from([0xf4]);
  if (value === true) return Buffer.from([0xf5]);
  if (value === null) return Buffer.from([0xf6]);
  if (value === undefined) return Buffer.from([0xf7]);
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) throw new CborError('only safe integers can be encoded');
    return value >= 0 ? head(0, value) : head(1, -1 - value);
  }
  if (typeof value === 'string') { const b = Buffer.from(value, 'utf8'); return Buffer.concat([head(3, b.length), b]); }
  if (value instanceof Uint8Array) return Buffer.concat([head(2, value.length), Buffer.from(value)]);
  if (Array.isArray(value)) return Buffer.concat([head(4, value.length), ...value.map(encode)]);
  if (value instanceof Tagged) return Buffer.concat([head(6, value.tag), encode(value.value)]);
  const entries = value instanceof Map ? [...value] : Object.entries(value);
  const encoded = entries.map(([k, v]) => [encode(k), encode(v)]);
  encoded.sort(([a], [b]) => (a.length - b.length) || Buffer.compare(a, b));
  return Buffer.concat([head(5, encoded.length), ...encoded.flat()]);
}
