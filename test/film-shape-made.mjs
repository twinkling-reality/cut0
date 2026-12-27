// Made-up films whose shape is known by how they were made: how strong a film is at each moment is laid down first, and its
// cuts, movement and loudness are drawn from that, as noisy as real ones are. Nothing is filmed: only the numbers.
import { seeded } from '../src/film-shape.mjs';

const lerp = (points, x) => {
  for (let i = 1; i < points.length; i++) if (x <= points[i][0]) { const [a, b] = [points[i - 1], points[i]]; return a[1] + ((b[1] - a[1]) * (x - a[0])) / Math.max(1e-9, b[0] - a[0]); }
  return points.at(-1)[1];
};
const between = (random, a, b) => a + (b - a) * random();

// Each kind: how strong the film is, as [share of its length, 0 to 1], and what is so of it: where it is highest, where
// it builds, where it rests, where it turns (shares of its length). What is not named there is not in it.
export const KINDS = {
  'a slow start and one build': (r) => {
    const a = between(r, 0.2, 0.4); const b = between(r, 0.68, 0.8); const c = b + between(r, 0.05, 0.09);
    return { points: [[0, 0.05], [a, 0.1], [b, 1], [c, 1], [c + 0.12, 0.3], [1, 0.25]], highest: [b, c], builds: [[a, b]], rests: [], turns: [] };
  },
  'a false peak': (r) => {
    const a = between(r, 0.2, 0.28); const b = between(r, 0.74, 0.84);
    return { points: [[0, 0.1], [a, 0.72], [a + 0.05, 0.72], [a + 0.17, 0.08], [a + 0.27, 0.08], [b, 1], [b + 0.06, 1], [1, 0.3]], highest: [b, b + 0.06], builds: [[0, a], [a + 0.27, b]], rests: [[a + 0.17, a + 0.27]], turns: [] };
  },
  'a rest in the middle': (r) => {
    const a = between(r, 0.4, 0.5);
    return { points: [[0, 0.6], [a - 0.12, 0.65], [a, 0.05], [a + 0.13, 0.05], [a + 0.25, 0.7], [0.88, 0.75], [1, 0.7]], highest: null, builds: [[a + 0.13, a + 0.25]], rests: [[a, a + 0.13]], turns: [] };
  },
  'a turn': (r) => {
    const a = between(r, 0.35, 0.65);
    return { points: [[0, 0.1], [a, 0.1], [a + 0.001, 0.9], [1, 0.9]], highest: null, builds: [], rests: [], turns: [a] };
  },
  'a turn where the song changes': (r) => ({ ...KINDS['a turn'](r), song: null, tells: true }),
  'a strong opening that falls': (r) => {
    const a = between(r, 0.06, 0.12);
    return { points: [[0, 1], [a, 1], [a + 0.3, 0.3], [1, 0.1]], highest: [0, a], builds: [], rests: [], turns: [] };
  },
  'two peaks as high as each other': () => ({ points: [[0, 0.1], [0.25, 1], [0.32, 1], [0.45, 0.1], [0.55, 0.1], [0.75, 1], [0.82, 1], [0.95, 0.1], [1, 0.1]], highest: null, either: [[0.25, 0.32], [0.75, 0.82]], builds: [[0, 0.25], [0.55, 0.75]], rests: [[0.45, 0.55]], turns: [] }),
  'flat': (r) => { const v = between(r, 0.2, 0.8); return { points: [[0, v], [1, v]], highest: null, builds: [], rests: [], turns: [], flat: true }; },
  // The pictures stay as they are and only the song swells: nothing two of the three agree on.
  'only the song swells': (r) => { const v = between(r, 0.3, 0.7); return { points: [[0, v], [1, v]], song: [[0, 0.1], [0.6, 0.2], [0.8, 1], [0.9, 1], [1, 0.3]], highest: null, builds: [], rests: [], turns: [], flat: true }; },
};

// One film of a kind. seconds, noise: how much the shots differ among themselves (0.45: one in three is half as long again
// or a third shorter, as in edited films); strength: how far the slowest is from the fastest.
export function madeUp(kind, seed, { seconds = null, noise = 0.45, strength = null } = {}) {
  const random = seeded(seed * 7919 + kind.length * 104729);
  const normal = () => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
  const duration_s = seconds ?? between(random, 150, 900);
  const known = KINDS[kind](random);
  const force = strength ?? between(random, 0.7, 1.3);
  const middle = between(random, 2.2, 4.5);
  const strongAt = (x) => lerp(known.points, x) - 0.5;
  const shots = [];
  let t = 0;
  while (t < duration_s - 0.4) {
    const x = strongAt(t / duration_s);
    const length = Math.max(0.4, middle * 2 ** (-1.7 * force * x) * Math.exp(noise * normal() - (noise * noise) / 2));
    const out_s = duration_s - (t + length) < 0.4 ? duration_s : t + length;
    const base = 4 * 2 ** (1.7 * force * x) * Math.exp(noise * 1.2 * normal());
    shots.push({ index: shots.length, in_s: t, out_s, moves: Array.from({ length: Math.max(1, Math.ceil(out_s - t)) }, () => base * Math.exp(0.25 * normal())) });
    t = out_s;
  }
  const step = 0.1;
  let drift = 0;
  const swell = known.song ? (x) => lerp(known.song, x) - 0.5 : strongAt;
  const values = Array.from({ length: Math.round(duration_s / step) }, (_, i) => { drift = drift * 0.97 + 0.35 * normal(); return -20 + 11 * force * swell((i * step) / duration_s) + drift + normal(); });
  // A new song starts at the cut where it turns, and at two others where nothing else happens.
  const starts = known.tells ? [...known.turns, 0.2, 0.8].map((x) => shots.reduce((best, s) => (Math.abs(s.in_s - x * duration_s) < Math.abs(best - x * duration_s) ? s.in_s : best), 0)) : [];
  return { kind, duration_s, shots, loud: { t0: 0, step, values }, changes: starts.map((at_s) => ({ at_s, what: 'song' })), known };
}

// How often a reading of made-up films of a kind is right: what it says that is so, what it says that is not, and what is
// so and is not said. Near is within a stretch of the film as it is read (its window).
export function rate(kind, films, read, { first = 1, ...options } = {}) {
  const row = { kind, films };
  for (const k of ['highest', 'builds', 'rests', 'turns']) for (const r of ['right', 'wrong', 'missed']) row[`${k}_${r}`] = 0;
  for (let seed = first; seed < first + films; seed++) {
    const film = madeUp(kind, seed, options);
    const got = read(film);
    const D = film.duration_s;
    const w = got.window_s;
    const { known } = film;
    const over = ([a, b], x) => Math.min(b * D, x.to_s) - Math.max(a * D, x.from_s);
    const add = (what, right, wrong, missed) => { row[`${what}_right`] += right; row[`${what}_wrong`] += wrong; row[`${what}_missed`] += missed; };
    const h = got.highest;
    const there = ([a, b]) => h.at_s >= a * D - w && h.at_s <= b * D + w;
    // Where a film is level up there for long, or has two as high, any place there is so and saying nothing is right too.
    if (h) { const ok = known.highest ? there(known.highest) : !known.flat && (known.either ?? highPlaces(known.points)).some(there); add('highest', ok ? 1 : 0, ok ? 0 : 1, 0); } else add('highest', 0, 0, known.highest ? 1 : 0);
    const matched = (list, truth, fits) => { const used = new Set(); let right = 0; for (const x of list) { const k = truth.findIndex((y, i) => !used.has(i) && fits(y, x)); if (k >= 0) { used.add(k); right++; } } return [right, list.length - right, truth.length - used.size]; };
    add('builds', ...matched(got.builds, known.builds, (y, x) => over(y, x) >= 0.5 * Math.max((y[1] - y[0]) * D, x.to_s - x.from_s)));
    add('rests', ...matched(got.rests, known.rests, (y, x) => over(y, x) >= 0.4 * (x.to_s - x.from_s)));
    if (known.turns) add('turns', ...matched(got.turns, known.turns, (y, x) => Math.abs(y * D - x.at_s) <= w));
  }
  return row;
}
function highPlaces(points) {
  const top = Math.max(...points.map((p) => p[1]));
  const out = [];
  for (let i = 1; i < points.length; i++) if (points[i - 1][1] >= top - 0.12 && points[i][1] >= top - 0.12) out.push([points[i - 1][0], points[i][0]]);
  return out;
}
