// Where the cuts lie (lay-plan.mjs): on the beats, as long together as was asked, what has to land lands, and no sentence is cut.
// Every case is made up from numbers, and the rules are held over many of them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cutsFor, filmAt, gridOf, planStretch, songWays, sourceFor, wantsOf } from '../src/kit/lay-plan.mjs';

const BEAT = 0.5; const range = (n, fn) => Array.from({ length: n }, (_, i) => fn(i));
const SONG = { beats: range(240, (i) => i * BEAT), bars: range(60, (i) => i * 4 * BEAT), beat_s: BEAT, meter: 4, begins_s: 0, ends_s: 120, sections: [{ from_s: 0 }, { from_s: 40 }], leave_at: [40, 80], places: { big: [60], stop: [], drop: [], lift: [], end: [120] } };
const place = (on, spans, long) => (on.film_s !== undefined ? on.film_s : on.place === 'big' ? filmAt(spans, 60) : on.place === 'end' ? long : null);
const shot = (more = {}) => ({ share: 2, weight: 1, min: 0.5, max: 20, ...more });
const lens = (at) => at.slice(1).map((t, i) => t - at[i]); const onBeat = (t) => Math.abs(t / BEAT - Math.round(t / BEAT)) < 1e-6;
// The same numbers at every run.
const dice = (seed) => { let x = seed; return () => { x = (x * 16807) % 2147483647; return x / 2147483647; }; };

test('the time that is left goes to the shots nobody gave a length, by their share, and one that has no more gives it on', async () => {
  assert.deepEqual(wantsOf([{ want: 4 }, shot(), shot({ share: 4 })], 16), [4, 4, 8]);
  assert.deepEqual(wantsOf([shot({ max: 2 }), shot(), shot()], 12), [2, 5, 5]);
  assert.deepEqual(wantsOf([shot({ min: 6 }), shot(), shot()], 12), [6, 3, 3]);
  assert.deepEqual(wantsOf([shot(), shot({ share: 5 })], null), [2, 5]);
});

test('every cut is on a beat, the whole is as long as asked, and no shot is shorter or longer than it can be', async () => {
  for (let seed = 1; seed <= 60; seed++) {
    const r = dice(seed); const n = 3 + Math.floor(r() * 14); const items = range(n, () => { const spoken = r() < 0.25; const min = spoken ? 1.5 + r() * 3 : 0.5; return shot({ min, ...(spoken ? { want: min + 0.3, weight: 3 } : {}), max: min + 1 + r() * 8, share: 1 + r() * 3 }); });
    const [least, most] = [items.reduce((a, x) => a + x.min, 0), items.reduce((a, x) => a + x.max, 0)]; const long = least * 1.25 + (most * 0.8 - least * 1.25) * r();
    const got = await planStretch(items, { song: SONG, long, place }); assert.ok(got, `seed ${seed}`);
    assert.ok(got.at.slice(1).every(onBeat), `seed ${seed}: ${got.at}`); assert.ok(Math.abs(got.at.at(-1) - long) <= 2.6, `seed ${seed}: ${got.at.at(-1)} for ${long}`);
    lens(got.at).forEach((d, i) => assert.ok(d >= items[i].min - 0.003 && d <= items[i].max + 0.003, `seed ${seed}, shot ${i}: ${d} of ${items[i].min} to ${items[i].max}`));
  }
});

test('what has to land lands, with enough of the clip before and after it', async () => {
  for (let k = 0; k < 8; k++) {
    const items = range(8, () => shot()); items[k].land = { on: { place: 'big' }, back: 1.4, fore: 3, least: 0.2 };
    const got = await planStretch(items, { song: SONG, long: 30, place, asks: { keep: [60] } }); const at = filmAt(got.way.spans, 60); assert.deepEqual(got.unmet, []);
    assert.ok(at >= got.at[k] + 0.2 - 1e-6 && at <= got.at[k + 1] - 0.2 + 1e-6 && at - got.at[k] <= 1.4 + 1e-6, `${k}: ${at} in ${got.at[k]} to ${got.at[k + 1]}`);
  }
  const edge = await planStretch([shot(), shot({ land: { on: { film_s: 5 }, edge: 'in' } }), shot({ land: { on: { film_s: 9 }, edge: 'out' } })], { song: SONG, long: 9, place }); assert.deepEqual([edge.at[1], edge.at[3]], [5, 9]);
  // A place that is not in what is played is given back by its shot, and nothing else is given up for it.
  assert.deepEqual((await planStretch([shot(), shot({ land: { on: { place: 'stop' }, edge: 'in' } })], { song: SONG, long: 6, place })).unmet, [1]);
});

test('a voice that runs on is over before the next one begins', async () => {
  const got = await planStretch(range(6, () => shot({ share: 1 })), { song: SONG, long: 12, place, under: [{ from: 1, to: 3, long: 6.2 }] });
  assert.ok(got.at[3] - got.at[1] >= 6.19, `${got.at}`); assert.ok(got.at.slice(1).every(onBeat));
});

test('a song ends on its own end where that is asked, by whole bars', async () => {
  const ways = songWays(SONG, 60, { own_end: true, keep: [60] }); assert.ok(ways.length);
  for (const w of ways) { const last = w.spans.at(-1); assert.equal(last.to, 120); assert.ok(Math.abs(last.at + last.to - last.from - w.long) < 1e-6); if (w.join) { const gone = w.join.in_s - w.join.out_s; assert.ok(Math.abs(gone / 2 - Math.round(gone / 2)) < 1e-6 && !(w.join.out_s < 60.5 && w.join.in_s > 59.5), JSON.stringify(w.join)); } }
  // Where it gets big is a wish of its own: it begins so that it does.
  assert.deepEqual(songWays(SONG, 60, { big_s: 48 }).map((w) => w.spans[0].from), [12]);
});

test('joined at a bar it is big where that was said, also where its last chord can only be had so', async () => {
  // Big at 60 of 120 s, asked for at 50 of 75: joined before the big moment, that would come as much sooner, and cut out not at all.
  const [w] = songWays(SONG, 75, { own_end: true, big_s: 50 }); assert.equal(w.spans.at(-1).to, 120); assert.equal(filmAt(w.spans, 60), 50, JSON.stringify(w.spans)); assert.ok(songWays(SONG, 75, { own_end: true, big_s: 50 }).every((x) => filmAt(x.spans, 60) !== null));
});

test('a song of which no bar is known is laid too, over on its own end where that can be had', async () => {
  const free = { ...SONG, beats: [], bars: [], beat_s: null }; const [end] = songWays(free, 75, { own_end: true }); assert.deepEqual([end.spans[0].from, end.spans[0].to], [45, 120]);
  const [big] = songWays(free, 75, { own_end: true, big_s: 50 }); assert.equal(filmAt(big?.spans ?? [], 60), 50); const items = range(8, () => shot()); const got = await planStretch(items, { song: free, long: 75, asks: { own_end: true, big_s: 50 }, place }); assert.ok(Math.abs(got.at.at(-1) - 75) < 0.01);
});

test('without a song a cut may be anywhere', async () => {
  const got = await cutsFor([shot({ want: 2.3 }), shot({ want: 3.1 })], gridOf([], null, { end: 8 }), { end: null }); assert.deepEqual(lens(got.at).map((x) => Math.round(x * 10) / 10), [2.3, 3.1]);
});

test('the seconds of a clip are those that were said, and the words of a voice are whole', async () => {
  assert.equal(sourceFor({ lo: 0, hi: 20, from: 4 }, 3), 4); assert.equal(sourceFor({ lo: 0, hi: 20, to: 9 }, 3), 6); assert.equal(sourceFor({ lo: 2, hi: 8, land_at: 5 }, 3, { p: 10, at: 11.5 }), 3.5);
  const voice = { in: 6, out: 9 }; const a = sourceFor({ lo: 0, hi: 20, voice }, 3.6); assert.ok(a <= 6 && a + 3.6 >= 9);
  assert.equal(sourceFor({ lo: 0, hi: 20, voice: { ...voice, early: 1 } }, 4), 7); assert.equal(sourceFor({ lo: 0, hi: 20, voice: { ...voice, late: 1 } }, 3) + 3, 8);
});

test('two shots on "a lift" are each on one of its own, and a wish that is far off does not make a picture stand still', async () => {
  const lifts = [6, 14, 22]; const at = (on, spans, long) => (on.place === 'lift' ? lifts.map((x) => filmAt(spans, x)).filter((x) => x !== null) : place(on, spans, long)); const lift = () => shot({ land: { on: { place: 'lift' }, edge: 'in' } });
  const got = await planStretch([shot(), lift(), shot(), lift(), shot()], { song: SONG, long: 24, place: at }); const on = [1, 3].map((i) => got.at[i] + got.way.spans[0].from); assert.ok(on.every((x) => lifts.some((l) => Math.abs(l - x) < 0.01)) && on[0] < on[1], `${on}`);
  // The first shot has 5 seconds, and what comes after it is to be on the second 20.
  const far = await planStretch([shot({ max: 5 }), shot({ land: { on: { film_s: 20 }, edge: 'in' } }), shot(), shot()], { song: SONG, long: 30, place: at }); assert.ok(far.at[1] <= 5.01, `${far.at}`); assert.ok(far.at.slice(1).every(onBeat));
});

test('the time beside the words goes to where somebody is in the picture', async () => {
  // Said from 10 to 12 in a shot of 4 s; the clip goes from 0 to 30.
  const at = (near, more = {}) => sourceFor({ lo: 0, hi: 30, voice: { in: 10, out: 12, ...more }, near }, 4); const usual = at(null); assert.ok(usual > 9.3 && usual < 9.6);
  assert.equal(at([9.9, 20]), 9.9); assert.equal(at([2, 12.4]), 8.4); assert.equal(at([2, 20]), usual); assert.equal(at([9.9, 12.2]), 9.9); assert.equal(sourceFor({ lo: 0, hi: 13.6, voice: { in: 10, out: 12 }, near: [9.9, 20] }, 4), 9.6);
  // Seconds that were asked for beside them stay.
  assert.equal(at([9.9, 20], { lead: 1 }), 9); assert.ok(at([2, 12.4], { tail: 1 }) + 4 >= 13);
});

test('a long film without a song is planned in little time, since all of cut0 waits for it', async () => {
  // Thousands of places for each of 230 cuts. Every way was weighed before, which took more than ten times as long. The processor's own time, so a busy Mac does not count.
  const r = dice(11); const items = range(230, () => { const most = 3 + r() * 5; return shot({ share: Math.min(4, most), max: most, most: most + r() * 6 }); }); const long = 900;
  const from = process.cpuUsage(); const got = await planStretch(items, { long, place }); const took = process.cpuUsage(from); assert.ok(Math.abs(got.at.at(-1) - long) < 0.06);
  lens(got.at).forEach((d, i) => assert.ok(d >= 0.5 && d <= Math.max(items[i].max, items[i].most) + 0.11, `shot ${i}: ${d}`)); assert.ok((took.user + took.system) / 1e6 < 6, `${(took.user + took.system) / 1e6} s`);
});

test('a new shot that ends after the last beat of the song that lies there is as long as was said, and one that ends before it is on a beat', async () => {
  // Beats up to 119.5 s; the shot begins at 118 s of the song, and before that at 100 s of it.
  const past = await planStretch([shot({ want: 3.6, weight: 6 })], { song: SONG, place, spans: [{ from: 0, to: 120, at: -118 }] }); assert.deepEqual(past.at, [0, 3.6]);
  const within = await planStretch([shot({ want: 3.6, weight: 6 })], { song: SONG, place, spans: [{ from: 0, to: 120, at: -100 }] }); assert.deepEqual(within.at, [0, 3.5]);
});
