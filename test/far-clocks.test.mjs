// A clock that is off by any amount: found by what two cameras both recorded, with nothing told of the words it was found by, and left alone where nothing
// says so. First the search by itself on made-up months, then the whole way through a real cut0.
import assert from 'node:assert/strict';
import test from 'node:test';
import { farClocks, lineThrough, offAt } from '../src/footage/clock-far.mjs';
import { boardGet, mint, startTestDaemon, tool } from './helpers.mjs';
import { DAY, T0, putSeason, season } from './far-clocks-made.mjs';

const PHONE = { cam: 'Phone', clips: 8, zone: true }; const cam = (name, o) => ({ cam: name, clips: 4, share: 0, ...o }); const years = (days, hours, drift) => (t) => days * DAY + hours * 3600 + (drift * (t - T0)) / DAY;
// How far each clip of a camera lies from when it was filmed: { moved, worst (seconds), pairs }.
function held(clips, out, name) { const found = out.find((c) => c.camera === name)?.settings ?? []; const add = new Map(found.flatMap((s) => s.clips.map((c) => [c.asset, offAt(s, c.start)]))); const mine = clips.filter((c) => c.cam === name); return { all: mine.length, moved: mine.filter((c) => add.has(c.asset)), worst: Math.max(0, ...mine.filter((c) => add.has(c.asset)).map((c) => Math.abs(c.start + add.get(c.asset) - c.real))), found }; }

test('a clock that stood years behind and lost seconds a day is right to two seconds by a handful of pairs in four months', () => {
  const clips = season(3, [PHONE, cam('Action', { share: 0.012, off: years(1931, 5, 6.4) })]); const r = held(clips, farClocks(clips), 'Action'); const [s] = r.found;
  assert.equal(r.moved.length, r.all); assert.ok(r.worst <= 3, `${r.worst} s off`); assert.ok(s.pairs.length >= 3 && s.pairs.length <= 6 && Math.abs(s.per_day_s - 6.4) < 0.1 && s.off_s < 3, JSON.stringify([s.pairs.length, s.per_day_s, s.off_s]));
});
test('a strong false pair minutes off the line does not bend it, and pairs close together in time keep one number', () => {
  const pair = (day, add, z = 11) => ({ a: { asset: `x${day}`, start: day * DAY, dur: 20 }, b: { asset: `y${day}`, start: day * DAY + add, dur: 20 }, add, z, slices: 3 }); const real = [2, 31, 74, 109].map((d) => pair(d, 5e7 + 6.4 * d + (d % 3) - 1));
  for (const off of [140, -300, 45]) { const l = lineThrough([...real, pair(52, 5e7 + 6.4 * 52 + off, 15)]); assert.equal(l.pairs.length, 4); assert.ok(Math.abs(l.per_day_s - 6.4) < 0.05 && Math.abs(offAt(l, 120 * DAY) - 5e7 - 6.4 * 120) < 4); }
  const near = lineThrough([pair(40, 5e7 + 1), pair(41, 5e7 - 1)]); assert.equal(near.per_day_s, 0); assert.ok(Math.abs(offAt(near, 100 * DAY) - 5e7) < 2);
});
test('one that was set again on the way has a line for each setting, and what was right after it stays as it is', () => {
  const reset = T0 + 70 * DAY + 13 * 3600; const first = Date.parse('2017-01-01T00:00:00Z') / 1000; const run = (t, from) => (6.4 * (t - from)) / DAY;
  // Back at the maker's first day once more, so the days of both settings lie over each other, and only the numbers of its files tell them apart.
  let clips = season(3, [PHONE, cam('Action', { share: 0.05, off: (t) => (t < reset ? T0 : reset) - first + run(t, t < reset ? T0 : reset) })]); let r = held(clips, farClocks(clips), 'Action');
  assert.equal(r.found.length, 2); assert.equal(r.moved.length, r.all); assert.ok(r.worst <= 3, `${r.worst} s off`);
  clips = season(4, [PHONE, cam('Action', { share: 0.05, off: (t) => (t < reset ? years(1931, 5, 6.4)(t) : 0) })]); r = held(clips, farClocks(clips), 'Action');
  assert.deepEqual(new Set(r.moved.map((c) => c.asset)), new Set(clips.filter((c) => c.cam === 'Action' && c.real < reset).map((c) => c.asset))); assert.ok(r.worst <= 3, `${r.worst} s off`);
});
test('a camera that writes the time on the wall where world time is meant is not taken for the measure', () => {
  const clips = season(2, [PHONE, cam('Wall', { share: 0.1, off: () => -9 * 3600 }), cam('Action', { share: 0.04, off: years(1931, 5, 6.4) })]); const out = farClocks(clips); const r = held(clips, out, 'Action');
  assert.equal(r.moved.length, r.all); assert.ok(r.worst <= 3, `${r.worst} s off, which must not be nine hours`); assert.equal(out.some((c) => c.camera === 'Wall'), false, 'hours are put right where they were before');
});
test('what shares nothing with another stays as it is, also where the same songs and sayings are heard on many days', () => {
  for (const seed of [113, 129, 131]) for (const words of [true, false]) { const clips = season(seed, [PHONE, cam('Lone', { off: years(1500, 0, 5) }), cam('Right', {}), cam('Nobody', { clips: 1, off: years(900, 3, 5) })], { songs: 4, days: 50, words }); assert.deepEqual(farClocks(clips), [], `film ${seed}, ${words ? 'with' : 'without'} words`); }
});

test('through cut0: each clip has the time it was filmed at, of the camera and for whoever asks, and no word tells how it was found', { timeout: 300000 }, async () => {
  const d = await startTestDaemon('far-clocks', { workFolders: false, claudeCode: false, fcpWatch: false });
  try {
    const clips = putSeason(d.store, 'film', season(5, [{ ...PHONE, clips: 5 }, cam('GoPro', { clips: 3, share: 0.15, off: years(1931, 5, 6.4) }), cam('Right', { clips: 1 })], { days: 30 }), { zone: '+02:00' });
    const token = await mint(d, 'cutter', ['read']); const count = (kind) => d.store.db.prepare('SELECT count(*) AS n FROM events WHERE kind = ?').get(kind).n; const mine = clips.filter((c) => c.cam === 'GoPro');
    assert.equal(await d.clockWork.look('film'), mine.length); const found = d.store.db.prepare("SELECT payload FROM events WHERE kind = 'clock'").all().map((r) => r.payload); assert.equal(found.length, 1);
    // Never again for nothing: nothing new is written, and nothing is searched.
    const events = count('observation'); const began = performance.now(); assert.equal(await d.clockWork.look('film'), 0); assert.equal(count('observation'), events); assert.equal(count('clock'), 1); assert.ok(performance.now() - began < 20000);
    const off = (time, c) => Math.abs(Date.parse(time) / 1000 - c.real); const page = (await boardGet(d, '/api/board/media?project=film&limit=500')).json; const rows = new Map(page.assets.map((x) => [x.id, x]));
    for (const c of mine) { const { value } = d.store.listObservations({ project: 'film', asset: c.id, name: 'meta.taken', full: true })[0]; assert.ok(off(value.time, c) <= 4, `${c.name}: ${off(value.time, c)} s`); assert.equal(value.said.from, 'container.created'); assert.equal(Date.parse(value.said.time) / 1000, c.start); assert.ok(['heard', 'between', 'beyond'].includes(value.rests));
      assert.equal(rows.get(c.id).day, new Date((c.real + 7200) * 1000).toISOString().slice(0, 10), 'the day where it was filmed'); }
    for (const c of clips.filter((x) => x.cam === 'Right')) assert.equal(d.store.listObservations({ project: 'film', asset: c.id, name: 'meta.taken', full: true })[0].value.said, undefined);
    // A chat that was not given the words learns only that clips were heard together. Six words of any line that was said in two clips are in nothing it is given.
    const said = (await tool(d, token, 'read', { uri: 'cut0://happenings/film' })).json.clocks_put_right; assert.equal(said.length, 1); assert.match(said[0], new RegExp(`^GoPro \u00b7 ${mine.length} clips moved by 1,931 days and 5 hours\\. \\d+ clips from \\d+ May 2024 to \\d+ May 2024 heard the same as clips of Made Phone(, \\d s apart at most)?\\. The clock loses 6\\.\\d s a day\\.`));
    const one = (await tool(d, token, 'read', { uri: `cut0://asset/${mine[0].id}` })).json.time_put_right; assert.equal(one.moved_by, '1,931 days and 5 hours'); assert.equal(Date.parse(one.file_says) / 1000, mine[0].start); assert.match(one.rests_on, /camera/); assert.equal((await tool(d, token, 'read', { uri: `cut0://asset/${clips.find((c) => c.cam === 'Right').id}` })).json.time_put_right, undefined);
    const r = await tool(d, token, 'read', { uri: 'cut0://footage/film?view=takes&limit=20' }); assert.deepEqual(r.json.clocks.clocks_put_right, said); assert.ok(r.json.simultaneous_pairs >= 3, r.text.slice(0, 400)); const told = `${found.join('\n')}\n${r.text}`;
    for (const c of mine) for (let i = 0; i + 4 <= c.said.length; i += 1) assert.equal(told.includes(c.said.slice(i, i + 4).map((w) => w[1]).join(' ')), false);
  } finally { await d.stop(); }
});
