// Exact time: rationals over BigInt, frame grids, camera rates and timecode. Nothing here uses a
// float once a time has been read, so every FCPXML time is a whole number of frames.

import { Refusal } from './refusal.mjs';
import { asTyped } from './own-film.mjs';

const gcd = (a, b) => {
  a = a < 0n ? -a : a;
  b = b < 0n ? -b : b;
  while (b) [a, b] = [b, a % b];
  return a;
};

// Division rounding toward minus infinity, for a positive divisor.
const floorDiv = (a, b) => {
  const q = a / b;
  return a % b !== 0n && a < 0n ? q - 1n : q;
};

export class Q {
  constructor(n, d = 1n) {
    n = BigInt(n);
    d = BigInt(d);
    if (d === 0n) throw new RangeError('zero denominator');
    if (d < 0n) { n = -n; d = -d; }
    const g = gcd(n, d) || 1n;
    this.n = n / g;
    this.d = d / g;
  }
  static of(x) { return x instanceof Q ? x : seconds(x); }
  add(o) { o = Q.of(o); return new Q(this.n * o.d + o.n * this.d, this.d * o.d); }
  sub(o) { o = Q.of(o); return new Q(this.n * o.d - o.n * this.d, this.d * o.d); }
  mul(o) { o = Q.of(o); return new Q(this.n * o.n, this.d * o.d); }
  div(o) { o = Q.of(o); return new Q(this.n * o.d, this.d * o.n); }
  cmp(o) { o = Q.of(o); const a = this.n * o.d, b = o.n * this.d; return a < b ? -1 : a > b ? 1 : 0; }
  eq(o) { return this.cmp(o) === 0; }
  isInteger() { return this.d === 1n; }
  floor() { return floorDiv(this.n, this.d); }
  roundHalfUp() { return floorDiv(2n * this.n + this.d, 2n * this.d); }
  toNumber() { return Number(this.n) / Number(this.d); }
  toString() { return this.d === 1n ? `${this.n}` : `${this.n}/${this.d}`; }
}

// Seconds as an exact fraction. A float is read as the decimal it would be written as, to a
// millionth, never as the binary number it is stored as. A string is a whole number ("90",
// however long), a decimal ("1.5") or a fraction with a positive denominator ("1001/30000"), each
// read exactly; anything else is refused. Q passes through.
const NOT_A_TIME = (x) => new Refusal({ field: 'time', fix: `${JSON.stringify(String(asTyped(x))).slice(0, 60)} is not a time: give seconds as a whole number ("90"), a decimal ("1.5") or a fraction ("1001/30000").` });
export function seconds(x) {
  if (x instanceof Q) return x;
  if (typeof x === 'bigint') return new Q(x);
  if (typeof x === 'string') {
    const m = /^(-?\d+)(?:\.(\d+)|\/(\d+))?$/.exec(x);
    if (!m || m[3] !== undefined && /^0+$/.test(m[3])) throw NOT_A_TIME(x);
    if (m[2] !== undefined) return new Q(BigInt(m[1] + m[2]), 10n ** BigInt(m[2].length));
    return new Q(BigInt(m[1]), BigInt(m[3] ?? 1));
  }
  if (typeof x !== 'number' || !Number.isFinite(x) || Math.abs(x) >= 1e21) throw NOT_A_TIME(x);
  const fixed = x.toFixed(6);
  const neg = fixed.startsWith('-');
  const [whole, frac] = fixed.replace('-', '').split('.');
  const n = BigInt(whole) * 1000000n + BigInt(frac);
  return new Q(neg ? -n : n, 1000000n);
}

// The address of a part of a clip, cut0://range/<asset>/<in>-<out>: seconds as a whole number, a decimal
// or a fraction, each with or without an s. cut0 writes all three itself, so each place that is given an
// address reads it here, and they all take the same ones. Gives { asset, in, out }, the times as they
// stand without the s (readTime or seconds has their value), or null.
const AT = '(\\d{1,15}(?:\\.\\d{1,20}|/\\d{1,15})?)s?';
const RANGE_URI = new RegExp(`^cut0://range/([^/\\s]+)/${AT}-${AT}$`);
export function readRangeUri(uri) {
  const m = typeof uri === 'string' ? RANGE_URI.exec(uri) : null;
  return m ? { asset: m[1], in: m[2], out: m[3] } : null;
}
// Every such address in a text, in its order, each with the words it stands as.
export const rangeUrisIn = (text) => [...String(text ?? '').matchAll(new RegExp(`cut0://range/(a[0-9a-f]{16})/${AT}-${AT}`, 'g'))]
  .map((m) => ({ uri: m[0], asset: m[1], in: m[2], out: m[3] }));

// Camera rates by the name people use.
export const RATES = {
  '23.976': new Q(24000n, 1001n), 24: new Q(24n), 25: new Q(25n), '29.97': new Q(30000n, 1001n), 30: new Q(30n),
  '47.95': new Q(48000n, 1001n), 48: new Q(48n), 50: new Q(50n), '59.94': new Q(60000n, 1001n), 60: new Q(60n),
  90: new Q(90n), 100: new Q(100n), '119.88': new Q(120000n, 1001n), 120: new Q(120n), 240: new Q(240n),
};
// The rates a Final Cut project can have, with their names in a format and in conform-rate.
const PROJECT = [
  ['23.976', '2398', '23.98'], ['24', '24', '24'], ['25', '25', '25'], ['29.97', '2997', '29.97'], ['30', '30', '30'],
  ['50', '50', '50'], ['59.94', '5994', '59.94'], ['60', '60', '60'],
];
const CONFORM_EXTRA = [['47.95', '47.95'], ['48', '48'], ['90', '90'], ['100', '100'], ['119.88', '119.88'], ['120', '120']];
export const PROJECT_RATES = PROJECT.map(([k]) => RATES[k]);
export function formatRateName(rate) {
  const hit = PROJECT.find(([k]) => RATES[k].eq(rate));
  return hit ? hit[1] : null;
}
export function conformName(rate) {
  const hit = PROJECT.find(([k]) => RATES[k].eq(rate)) ?? CONFORM_EXTRA.map(([k, c]) => [k, null, c]).find(([k]) => RATES[k].eq(rate));
  return hit ? hit[2] : null;
}
export const isProjectRate = (rate) => PROJECT_RATES.some((r) => r.eq(rate));

// Frames per second as a fraction. Takes a name ("29.97"), a measured number (29.970029), or a
// ratio as ffprobe gives it ("30000/1001"). Within 1.5 percent of a camera rate it is that rate.
// Null for anything under 1 or over 1000 frames a second.
export function rateOf(x) {
  if (x === null || x === undefined) return null;
  if (typeof x === 'string' && RATES[x]) return RATES[x];
  let r;
  try {
    r = typeof x === 'string' && /^\d+\/\d+$/.test(x) ? (x.endsWith('/0') ? null : seconds(x)) : seconds(x);
  } catch { return null; }
  if (!r || r.cmp(1) < 0 || r.cmp(1000) > 0) return null;
  let best = null;
  for (const c of Object.values(RATES)) {
    const off = Math.abs(c.toNumber() - r.toNumber());
    if (!best || off < best.off) best = { c, off };
  }
  if (best.off <= best.c.toNumber() * 0.015) return best.c;
  const n = Math.round(r.toNumber() * 1000);
  return new Q(BigInt(n), 1000n);
}

// The whole frame nearest a time, at a rate (half rounds up), and the frame at or before it.
export const nearestFrame = (s, rate) => seconds(s).mul(rate).roundHalfUp();
export const frameAtOrBefore = (s, rate) => seconds(s).mul(rate).floor();
export const onGrid = (frames, rate) => new Q(BigInt(frames)).div(rate);
export const isOnGrid = (t, rate) => Q.of(t).mul(rate).isInteger();

// A time as FCPXML writes it: "5s", "1001/30000s". Never negative.
export function tv(t) {
  t = Q.of(t);
  if (t.n < 0n) throw new RangeError('negative time');
  return `${t}s`;
}
// A time as the project models keep it, signed: "5s", "-1001/30000s"; and back to seconds.
export const ratOf = (t) => `${Q.of(t)}s`;
export function ratSeconds(s) {
  if (typeof s !== 'string') return seconds(s);
  if (!s.endsWith('s')) throw NOT_A_TIME(s);
  return seconds(s.slice(0, -1));
}
const TV = /^(\d{1,18})(?:\/(\d{1,18}))?s$/;
export function readTv(s) {
  const m = TV.exec(String(s));
  if (!m || m[2] === '0') throw new RangeError(`not an FCPXML time: ${s}`);
  return new Q(BigInt(m[1]), BigInt(m[2] ?? 1));
}

// A timecode "HH:MM:SS:FF" (";" before the frames means drop frame) as seconds at a rate.
// Drop frame applies only to 29.97 and 59.94.
export function timecodeSeconds(tc, rate) {
  const m = /^(\d{1,2}):(\d{2}):(\d{2})([:;.,])(\d{2,3})$/.exec(String(tc ?? '').trim());
  if (!m || !rate) return null;
  const [h, mi, s, f] = [m[1], m[2], m[3], m[5]].map(Number);
  const nominal = Math.round(rate.toNumber());
  if (f >= nominal) return null;
  let frames = ((h * 3600 + mi * 60 + s) * nominal) + f;
  const drop = m[4] === ';' || m[4] === ',';
  if (drop && (RATES['29.97'].eq(rate) || RATES['59.94'].eq(rate))) {
    const per = nominal === 30 ? 2 : 4;
    const minutes = h * 60 + mi;
    frames -= per * (minutes - Math.floor(minutes / 10));
  }
  return onGrid(frames, rate);
}

// Seconds as a timecode "HH:MM:SS:FF" at a rate, the inverse of timecodeSeconds: the frame the
// time is in, counted from zero. drop: drop frame (";" before the frames), for 29.97 and 59.94 only.
export function timecodeOf(t, rate, { drop = false } = {}) {
  const T = Q.of(t);
  const sign = T.n < 0n ? '-' : '';
  let frames = (T.n < 0n ? T.mul(-1) : T).mul(rate).floor();
  const nominal = BigInt(Math.round(rate.toNumber()));
  const dropped = drop && (RATES['29.97'].eq(rate) || RATES['59.94'].eq(rate));
  if (dropped) {
    // Frame labels 0 and 1 (0 to 3 at 59.94) are skipped at each minute but every tenth.
    const per = nominal === 30n ? 2n : 4n;
    const tenMinutes = nominal * 600n - 9n * per;
    const minute = nominal * 60n - per;
    const d = frames / tenMinutes;
    const m = frames % tenMinutes;
    frames += 9n * per * d + (m > per ? per * ((m - per) / minute) : 0n);
  }
  const p = (x) => String(x).padStart(2, '0');
  const f = frames % nominal;
  const s = frames / nominal;
  return `${sign}${p(s / 3600n)}:${p((s / 60n) % 60n)}:${p(s % 60n)}${dropped ? ';' : ':'}${p(f)}`;
}
