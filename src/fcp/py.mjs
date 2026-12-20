// Numbers and values as Python has them, in which the reader of Final Cut libraries gives its output.
// Fractions are exact (BigInt), float rounding is Python's round() (half to even on the exact
// binary value), and truthiness follows Python's rules. Node 24 built-ins only.
//
// limitDenominator and PyDate.fromAppleSeconds follow CPython's Lib/fractions.py and
// Modules/_datetimemodule.c, written anew in JavaScript with BigInt.
// Copyright (c) 2001 Python Software Foundation; All Rights Reserved. PSF License Version 2, in
// THIRD_PARTY_NOTICES.md.

const ZERO = 0n;
const ONE = 1n;

const babs = (a) => (a < ZERO ? -a : a);
function bgcd(a, b) {
  a = babs(a); b = babs(b);
  while (b) [a, b] = [b, a % b];
  return a;
}
// floor division and modulo with Python's signs
export function floorDiv(a, b) {
  const q = a / b;
  return (a % b !== ZERO && (a < ZERO) !== (b < ZERO)) ? q - ONE : q;
}
const bitLength = (a) => (a === ZERO ? 0 : babs(a).toString(2).length);

// Exact value of a double as [numerator, denominator] BigInts.
function floatParts(x) {
  if (!Number.isFinite(x)) throw new RangeError('not finite');
  if (x === 0) return [ZERO, ONE];
  const dv = new DataView(new ArrayBuffer(8));
  dv.setFloat64(0, x);
  const hi = dv.getUint32(0); const lo = dv.getUint32(4);
  const sign = hi >>> 31 ? -ONE : ONE;
  const exp = (hi >>> 20) & 0x7ff;
  let mant = (BigInt(hi & 0xfffff) << 32n) | BigInt(lo);
  let e;
  if (exp === 0) e = -1074; else { mant |= ONE << 52n; e = exp - 1075; }
  if (e >= 0) return [sign * (mant << BigInt(e)), ONE];
  let den = ONE << BigInt(-e);
  const g = bgcd(mant, den);
  return [sign * (mant / g), den / g];
}

// Correctly rounded n/d to the nearest double (ties to even), like Python's int / int.
export function ratioToNumber(n, d) {
  if (d === ZERO) throw new RangeError('division by zero');
  if (d < ZERO) { n = -n; d = -d; }
  const neg = n < ZERO; n = babs(n);
  const LIM = 1n << 53n;
  if (n < LIM && d < LIM) { const r = Number(n) / Number(d); return neg ? -r : r; }
  // scale so the quotient has at least 55 bits, keep a sticky bit, let Number(BigInt) round
  const k = Math.max(0, 55 + bitLength(d) - bitLength(n) + 1);
  let q = (n << BigInt(k)) / d;
  const rem = (n << BigInt(k)) - q * d;
  if (rem !== ZERO) q |= ONE;
  let r = Number(q);
  r = k > 1000 ? (r * 2 ** -1000) * 2 ** -(k - 1000) : r * 2 ** -k;
  return neg ? -r : r;
}

export class Fraction {
  constructor(n, d = ONE, normalized = false) {
    if (typeof n !== 'bigint') n = BigInt(n);
    if (typeof d !== 'bigint') d = BigInt(d);
    if (d === ZERO) throw new RangeError('Fraction(n, 0)');
    if (!normalized) {
      if (d < ZERO) { n = -n; d = -d; }
      const g = bgcd(n, d);
      if (g > ONE) { n /= g; d /= g; }
    }
    this.n = n; this.d = d;
  }
  static of(x) {
    if (x instanceof Fraction) return x;
    if (typeof x === 'bigint') return new Fraction(x, ONE, true);
    if (typeof x === 'boolean') return new Fraction(x ? ONE : ZERO, ONE, true);
    if (Number.isInteger(x)) return new Fraction(BigInt(x), ONE, true);
    const [n, d] = floatParts(x);
    return new Fraction(n, d, true);
  }
  add(o) { o = Fraction.of(o); return new Fraction(this.n * o.d + o.n * this.d, this.d * o.d); }
  sub(o) { o = Fraction.of(o); return new Fraction(this.n * o.d - o.n * this.d, this.d * o.d); }
  mul(o) { o = Fraction.of(o); return new Fraction(this.n * o.n, this.d * o.d); }
  div(o) { o = Fraction.of(o); if (o.n === ZERO) throw new RangeError('division by zero'); return new Fraction(this.n * o.d, this.d * o.n); }
  neg() { return new Fraction(-this.n, this.d, true); }
  abs() { return this.n < ZERO ? this.neg() : this; }
  cmp(o) { o = Fraction.of(o); const a = this.n * o.d; const b = o.n * this.d; return a < b ? -1 : a > b ? 1 : 0; }
  lt(o) { return this.cmp(o) < 0; }
  le(o) { return this.cmp(o) <= 0; }
  isZero() { return this.n === ZERO; }
  floor() { return floorDiv(this.n, this.d); }
  // Python round(Fraction): nearest integer, ties to even
  roundEven() {
    const q = floorDiv(this.n, this.d);
    const r2 = (this.n - q * this.d) * 2n;
    if (r2 < this.d) return q;
    if (r2 > this.d) return q + ONE;
    return q % 2n === ZERO ? q : q + ONE;
  }
  toNumber() { return ratioToNumber(this.n, this.d); }
  toString() { return `${this.n}/${this.d}`; }
  // Python's Fraction.limit_denominator
  limitDenominator(max = 1000000n) {
    max = BigInt(max);
    if (this.d <= max) return this;
    let p0 = ZERO, q0 = ONE, p1 = ONE, q1 = ZERO;
    let n = this.n, d = this.d;
    for (;;) {
      const a = floorDiv(n, d);
      const q2 = q0 + a * q1;
      if (q2 > max) break;
      [p0, q0, p1, q1] = [p1, q1, p0 + a * p1, q2];
      [n, d] = [d, n - a * d];
    }
    const k = floorDiv(max - q0, q1);
    if (2n * d * (q0 + k * q1) <= this.d) return new Fraction(p1, q1);
    return new Fraction(p0 + k * p1, q0 + k * q1);
  }
}

// Python round(x, nd) for a float x: exact half-to-even rounding, then back to the nearest double.
export function pyRound(x, nd) {
  if (typeof x !== 'number') x = Number(x);
  if (!Number.isFinite(x) || x === 0) return x;
  const [n, d] = floatParts(x);
  const scale = 10n ** BigInt(nd);
  const f = new Fraction(n * scale, d);
  const q = f.roundEven();
  const neg = q < ZERO || (q === ZERO && x < 0);
  let digits = babs(q).toString().padStart(nd + 1, '0');
  const str = `${neg ? '-' : ''}${digits.slice(0, digits.length - nd)}.${digits.slice(digits.length - nd)}`;
  return Number(str);
}

// Python repr(float)
export function pyFloatRepr(x) {
  if (Number.isNaN(x)) return 'nan';
  if (x === Infinity) return 'inf';
  if (x === -Infinity) return '-inf';
  if (x === 0) return Object.is(x, -0) ? '-0.0' : '0.0';
  const [mant, expStr] = x.toExponential().split('e');
  const neg = mant.startsWith('-');
  const digits = mant.replace('-', '').replace('.', '');
  const exp = Number(expStr);
  const decpt = exp + 1;
  let s;
  if (decpt <= -4 || decpt > 16) {
    const m = digits.length > 1 ? `${digits[0]}.${digits.slice(1)}` : digits;
    s = `${m}e${exp < 0 ? '-' : '+'}${String(Math.abs(exp)).padStart(2, '0')}`;
  } else if (decpt <= 0) {
    s = `0.${'0'.repeat(-decpt)}${digits}`;
  } else if (decpt >= digits.length) {
    s = `${digits}${'0'.repeat(decpt - digits.length)}.0`;
  } else {
    s = `${digits.slice(0, decpt)}.${digits.slice(decpt)}`;
  }
  return (neg ? '-' : '') + s;
}

// Python str() of a plain value, for dict keys and labels
export function pyStr(v) {
  if (v === null || v === undefined) return 'None';
  if (v === true) return 'True';
  if (v === false) return 'False';
  if (typeof v === 'bigint') return v.toString();
  // a whole JS number is taken as a Python int; callers that hold a Python float use pyFloatRepr
  if (typeof v === 'number') return Number.isSafeInteger(v) ? String(v) : pyFloatRepr(v);
  return String(v);
}

const isPyWs = (c) =>
  c === 0x20 || (c >= 0x09 && c <= 0x0d) || (c >= 0x1c && c <= 0x1f)
  || c === 0x85 || c === 0xa0 || c === 0x1680
  || (c >= 0x2000 && c <= 0x200a) || c === 0x2028 || c === 0x2029
  || c === 0x202f || c === 0x205f || c === 0x3000 || c === 0xfeff;
function stripPyWs(s) {
  let a = 0; let b = s.length;
  while (a < b && isPyWs(s.charCodeAt(a))) a++;
  while (b > a && isPyWs(s.charCodeAt(b - 1))) b--;
  return a === 0 && b === s.length ? s : s.slice(a, b);
}
const FLOAT_RE = /^[+-]?(?:(?:\d(?:_?\d)*)(?:\.(?:\d(?:_?\d)*)?)?|\.\d(?:_?\d)*)(?:[eE][+-]?\d(?:_?\d)*)?$/;
const SPECIAL_RE = /^[+-]?(?:inf|infinity|nan)$/i;

// Python float(str): returns a number, or null where Python raises ValueError
export function pyFloat(v) {
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v === 'bigint') return Number(v);
  if (typeof v !== 'string') return null;
  const s = stripPyWs(v);
  if (SPECIAL_RE.test(s)) {
    const neg = s.startsWith('-');
    if (/nan/i.test(s)) return NaN;
    return neg ? -Infinity : Infinity;
  }
  if (!FLOAT_RE.test(s)) return null;
  return Number(s.replace(/_/g, ''));
}

const INT_RE = /^[+-]?\d(?:_?\d)*$/;
// Python int(str) in base 10: a BigInt, or null where Python raises ValueError
export function pyInt(v) {
  if (typeof v !== 'string') return null;
  const s = stripPyWs(v);
  if (!INT_RE.test(s)) return null;
  return BigInt(s.replace(/_/g, ''));
}

// Python truthiness
export function truthy(x) {
  if (x === null || x === undefined || x === false) return false;
  if (x === true) return true;
  if (typeof x === 'number') return x !== 0;
  if (typeof x === 'bigint') return x !== ZERO;
  if (typeof x === 'string' || Array.isArray(x) || x instanceof Uint8Array) return x.length > 0;
  if (x instanceof Map || x instanceof Set) return x.size > 0;
  if (x instanceof Fraction) return !x.isZero();
  return true;
}
export const or = (a, b) => (truthy(a) ? a : b);

// Python a == n for a number n, where True == 1 and False == 0
export function eqNum(a, n) {
  if (typeof a === 'boolean') return (a ? 1 : 0) === n;
  if (typeof a === 'number') return a === n;
  if (typeof a === 'bigint') return a === BigInt(n);
  return false;
}

// Python len(str) counts code points
export const pyLen = (s) => (typeof s === 'string' ? [...s].length : s?.length ?? 0);

// Python string ordering compares code points
export function pyCmpStr(a, b) {
  if (a === b) return 0;
  const A = [...a]; const B = [...b];
  for (let i = 0; i < Math.min(A.length, B.length); i++) {
    const x = A[i].codePointAt(0); const y = B[i].codePointAt(0);
    if (x !== y) return x < y ? -1 : 1;
  }
  return A.length < B.length ? -1 : A.length > B.length ? 1 : 0;
}
export const sortedStrings = (xs) => [...xs].sort(pyCmpStr);

// collections.Counter with insertion order, most_common like Python's (stable, count descending)
export class Counter {
  constructor() { this.m = new Map(); }
  add(k, n = 1) { this.m.set(k, (this.m.get(k) || 0) + n); return this; }
  get(k) { return this.m.get(k) || 0; }
  get size() { return this.m.size; }
  entries() { return [...this.m.entries()]; }
  mostCommon() { return this.entries().sort((a, b) => b[1] - a[1]); }
  values() { return [...this.m.values()]; }
}

// A dict key as json.dumps writes it
export function jsonKey(k) {
  if (k === null || k === undefined) return 'null';
  if (k === true) return 'true';
  if (k === false) return 'false';
  if (typeof k === 'number') return Number.isInteger(k) ? String(k) : pyFloatRepr(k);
  return String(k);
}

// An ordered list of [key, value] pairs to a plain object that cannot be hit by a "__proto__" key
export function dictFrom(pairs) {
  const o = Object.create(null);
  for (const [k, v] of pairs) o[jsonKey(k)] = v;
  return o;
}

// Python datetime for plist dates: microseconds since 2001-01-01T00:00:00 UTC
const APPLE_EPOCH_MS = Date.UTC(2001, 0, 1);
export class PyDate {
  constructor(us) { this.us = BigInt(us); }
  // datetime(2001, 1, 1) + timedelta(seconds=f), the way CPython's timedelta constructor does it:
  // whole seconds, then microseconds as a double product, then the leftover rounded half to even
  static fromAppleSeconds(f) {
    const ip = Math.trunc(f);
    let sum = BigInt(ip) * 1000000n;
    const frac = f - ip;
    if (frac !== 0) {
      const dnum = 1e6 * frac;
      const usInt = Math.trunc(dnum);
      sum += BigInt(usInt);
      const left = dnum - usInt;
      if (left !== 0) {
        let whole = Math.sign(left) * Math.round(Math.abs(left));
        if (Math.abs(whole - left) === 0.5) {
          const odd = Number(((sum % 2n) + 2n) % 2n);
          whole = 2 * Math.sign((left + odd) * 0.5) * Math.round(Math.abs((left + odd) * 0.5)) - odd;
        }
        sum += BigInt(whole);
      }
    }
    return new PyDate(sum);
  }
  static fromParts(y, mo, d, h, mi, s) {
    return new PyDate(BigInt((Date.UTC(y, mo - 1, d, h, mi, s) - APPLE_EPOCH_MS) / 1000) * 1000000n);
  }
  isoformat(timespec = 'auto', tz = '+00:00') {
    const sec = floorDiv(this.us, 1000000n);
    const micro = Number(this.us - sec * 1000000n);
    const d = new Date(APPLE_EPOCH_MS + Number(sec) * 1000);
    const p = (n, w = 2) => String(n).padStart(w, '0');
    let s = `${p(d.getUTCFullYear(), 4)}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}T${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}`;
    if (timespec === 'auto' && micro) s += `.${p(micro, 6)}`;
    return s + tz;
  }
}
