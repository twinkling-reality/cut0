// A time as a person or an agent writes it, in seconds. It knows nothing of a film, so that whatever reads
// a time can read it here.
import { round6 } from './records.mjs';
import { Refusal } from './refusal.mjs';
import { Q, seconds } from './time.mjs';

// Parse t as seconds: number, decimal/integer string, exact rational ("25/2"), MM:SS(.fff),
// HH:MM:SS(.fff), or HH:MM:SS:FF / HH:MM:SS;FF (frames converted at `rate`: the version's, else
// the project's; with no rate a timecode in frames is refused, never read at an assumed rate).
export function parseTimecode(raw, { rate = null, field = 't' } = {}) {
  const fix = `${field} is a non-negative time in seconds (e.g. 12.5, "25/2") or timecode (e.g. "01:12.5", "00:01:12:15").`;
  if (raw === null || raw === undefined || raw === '') throw new Refusal({ field, fix });
  if (typeof raw === 'boolean') throw new Refusal({ field, fix });
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw < 0) throw new Refusal({ field, fix });
    const q = seconds(raw);
    return { q, s: round6(q.toNumber()) };
  }
  const s = String(raw).trim();
  if (!s) throw new Refusal({ field, fix });
  // Rational or decimal seconds
  if (/^\d+(?:\.\d+)?$/.test(s) || /^\d+\/\d+$/.test(s)) {
    try {
      const q = seconds(s);
      if (q.toNumber() < 0) throw new Refusal({ field, fix });
      return { q, s: round6(q.toNumber()) };
    } catch {
      throw new Refusal({ field, fix });
    }
  }
  // HH:MM:SS:FF or HH:MM:SS;FF
  let m = /^(\d{1,3}):([0-5]\d):([0-5]\d)[:;](\d{1,3})$/.exec(s);
  if (m) {
    if (!rate) throw new Refusal({ field, fix: `${field} ${JSON.stringify(s)} counts frames, and neither the version nor the project has a frame rate: give the time in seconds or as HH:MM:SS.fff.` });
    const baseSec = Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
    const frames = Number(m[4]);
    const q = seconds(baseSec).add(new Q(BigInt(frames)).div(rate));
    return { q, s: round6(q.toNumber()) };
  }
  // HH:MM:SS(.fff)
  m = /^(\d{1,3}):([0-5]\d):([0-5]\d(?:\.\d+)?)$/.exec(s);
  if (m) {
    const val = Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
    const q = seconds(val);
    return { q, s: round6(q.toNumber()) };
  }
  // MM:SS(.fff)
  m = /^(\d{1,4}):([0-5]\d(?:\.\d+)?)$/.exec(s);
  if (m) {
    const val = Number(m[1]) * 60 + Number(m[2]);
    const q = seconds(val);
    return { q, s: round6(q.toNumber()) };
  }
  throw new Refusal({ field, fix });
}
