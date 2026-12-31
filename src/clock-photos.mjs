// The time of photos whose file leaves out the time zone. Their camera wrote the time on its own clock face, which is otherwise read as if it were this
// Mac's, so that the photos of a camera lie whole hours beside its films, and the whole time its clock is off where that was put right (clock-said.mjs).
//
// Which zone it is, is told by the films of the same camera where they name one. Else by how the photos lie among the films and the clips around them: of
// all whole hours only one puts them where somebody was filming. Where that is not plain the photo stays as it is.
import { zonesOf } from './footage/zones.mjs';

const HOUR = 3600; const DAY_S = 86400; const BESIDE_S = 120; const LEAST = 5; const CLEARER = 1.6; const LEAST_S = 1800;
const ZONED = /([+-])(\d{2}):?(\d{2})$/; const PLAIN = /T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/;
const zoneIn = (t) => { const m = ZONED.exec(t ?? ''); return m ? (m[1] === '-' ? -1 : 1) * (Number(m[2]) * HOUR + Number(m[3]) * 60) : null; };
const face = (t) => Date.parse(`${t}Z`) / 1000; // the clock face as if it were world time
const iso = (s) => `${new Date(Math.round(s) * 1000).toISOString().slice(0, 19)}Z`;
const within = (zone) => zone !== null && Math.abs(zone) <= 14 * HOUR;
const inZone = (s, zone) => `${iso(s + zone).slice(0, 19)}${zone < 0 ? '-' : '+'}${String(Math.floor(Math.abs(zone) / HOUR)).padStart(2, '0')}:${String(Math.round((Math.abs(zone) % HOUR) / 60)).padStart(2, '0')}`;

// Whether something was filmed at a moment, give or take BESIDE_S, for spans [from, to] in any order.
function filming(spans) {
  const list = []; for (const [a, b] of spans.map(([x, y]) => [x - BESIDE_S, y + BESIDE_S]).sort((p, q) => p[0] - q[0])) { const last = list.at(-1); if (last && a <= last[1]) last[1] = Math.max(last[1], b); else list.push([a, b]); }
  return (t) => { let [lo, hi] = [0, list.length]; while (lo < hi) { const mid = (lo + hi) >> 1; if (list[mid][0] <= t) lo = mid + 1; else hi = mid; } return lo > 0 && list[lo - 1][1] >= t; };
}
// How many seconds the clock face of these photos is ahead of the spans: the one whole hour, or the zone of the place (`there`), that puts most of them
// where somebody filmed. Gives (face) => seconds, or null where none is plainly the best.
function hoursBy(faces, spans, there) {
  if (faces.length < LEAST || !spans.length) return null; const on = filming(spans); const score = (of) => faces.reduce((n, t) => { const o = of(t); return n + (o !== null && on(t - o) ? 1 : 0); }, 0);
  const fixed = []; for (let o = -12; o <= 14; o += 1) fixed.push({ o: o * HOUR, n: score(() => o * HOUR) }); fixed.sort((p, q) => q.n - p.n); const place = { n: score(there) }; const [best, next] = fixed;
  // The zone of the place fits as well as the best hour, over a journey through several of them better than any. It is held against the hours it does not have.
  const has = new Set(faces.map(there)); const other = fixed.find((x) => !has.has(x.o))?.n ?? 0; if (place.n >= best.n && place.n >= LEAST && place.n >= CLEARER * other) return there;
  return best.n >= LEAST && best.n >= CLEARER * next.n ? () => best.o : null;
}

// files: filesSaid. settled: Map asset -> { start, dur } of the films, as every camera's clock was put right. correction(file) of a film's camera at a time
// it wrote, or null. Gives Map asset -> { time, moved_s, rests }, only for photos whose time is another by it.
export function photoTimes(files, settled, correction) {
  const out = new Map(); const photos = files.filter((f) => f.type === 'image' && f.named && f.own && !f.own.beside && f.start !== null && (PLAIN.test(f.own.time) || f.zone)); if (!photos.length) return out;
  const films = files.filter((f) => f.type === 'video' && f.start !== null); const named = films.filter((f) => f.zone); const home = zonesOf(files.filter((f) => f.zone).map((f) => f.own.time)); const there = (t) => { const off = zoneIn(home(iso(t))); if (off === null) return null; return zoneIn(home(iso(t - off))) ?? off; };
  const all = films.map((f) => settled.get(f.asset)).filter(Boolean).map((x) => [x.start, x.start + x.dur]);
  for (const [cam, list] of Map.groupBy(photos, (f) => f.cam)) {
    const own = films.filter((f) => f.cam === cam).sort((a, b) => a.start - b.start); const plain = list.filter((f) => !f.zone); const faces = plain.map((f) => face(f.own.time)); const mine = named.filter((f) => f.cam === cam);
    const told = mine.length ? zonesOf(mine.map((f) => f.own.time)) : null; const byName = told && ((t) => { const off = zoneIn(told(iso(t))); return off === null ? null : zoneIn(told(iso(t - off))) ?? off; });
    // Against what its own films wrote, which has the same clock; else against all that was filmed.
    let ahead = byName ?? hoursBy(faces, own.map((f) => [f.start, f.start + f.dur]), there); const bySelf = !!ahead; if (!ahead && !own.length) ahead = hoursBy(faces, all, there);
    for (const f of list) {
      const at = f.zone ? f.start : face(f.own.time); const o = f.zone ? 0 : ahead?.(at) ?? null; const fix = correction({ ...f, start: at - (o ?? 0) }); if (o === null && !fix) continue;
      let near = null; if (bySelf || fix) for (const x of own) if (!near || Math.abs(x.start - at) < Math.abs(near.start - at)) near = x;
      // What its films were moved by at that time: by the line of its clock, or, where the films were set to the others by hours or minutes, as the nearest was.
      const moved = fix ? fix.add_s : near && settled.has(near.asset) && Math.abs(near.start - at + (o ?? 0)) < 45 * DAY_S ? settled.get(near.asset).start - near.start : 0; const t = at - (o ?? 0) + moved; if (Math.abs(t - f.start) < LEAST_S) continue;
      const zone = zoneIn(home(iso(t))) ?? (within(o) && !fix && Math.abs(moved) < LEAST_S ? o : null); out.set(f.asset, { time: zone === null ? iso(t) : inZone(t, zone), moved_s: Math.round(t - f.start), rests: fix ? (o === null ? 'beyond' : fix.rests) : 'zone' });
    }
  }
  return out;
}
