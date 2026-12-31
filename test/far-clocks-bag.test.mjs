// A second camera that lay in a bag most of the time shares a handful of moments with the phones in four months, and that has to be enough: one
// sure pair says where to look for the others, and one alone is only asked about. Some of its files name no camera any more and go with it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { extractorActor } from '../src/store.mjs';
import { cameraOfStreams } from '../src/media.mjs';
import { farClocks, madeOf, offAt } from '../src/footage/clock-far.mjs';
import { boardGet, mint, ownerPost, startTestDaemon, tool } from './helpers.mjs';
import { DAY, T0, bagged, putSeason } from './far-clocks-made.mjs';

const far = (s) => Math.max(...s.clips.map((c) => Math.abs(c.start + offAt(s, c.start) - c.real)));
test('seven moments with three phones in four months, three of them too short to tell anything, put every clip right to a few seconds', () => {
  for (const seed of [101, 102, 103]) { const { clips, drift } = bagged(seed); const out = farClocks(clips); assert.deepEqual(out.map((c) => [c.camera, c.settings.length, !!c.maybe]), [['Bag', 1, false]]); const [s] = out[0].settings; assert.equal(s.clips.length, 440); assert.ok(far(s) < 10, `${far(s)} s`); assert.ok(s.pairs.length >= 3 && Math.abs(s.per_day_s - drift) < 0.15); }
});
test('one sure moment alone is asked about and moves nothing, and none at all says nothing', () => {
  const [one] = farClocks(bagged(104, { shared: [92] }).clips); assert.equal(one.settings.length, 0); const [p] = one.maybe.pairs; assert.ok(Math.abs(p.a.start + p.add - p.a.real) < 3); assert.deepEqual(farClocks(bagged(105, { shared: [], clips: 200, days: 60 }).clips), []);
});
test('what was filmed after the clock was put right is not moved with the years before it, nor those years with it', () => {
  for (const seed of [4, 7]) { const reset = T0 + (30 + ((seed * 37) % 60)) * DAY; const [c] = farClocks(bagged(seed, { back: (t) => (t < reset ? 1700 * DAY + (5 * (t - T0)) / DAY : (5 * (t - reset)) / DAY) }).clips); for (const s of c.settings) assert.ok(far(s) < 60, `${far(s)} s`); }
});
const PLAYLIST = { shared: [], playlist: { bag: 2, phones: 3 }, sounds: true, over: 0.95 }; const BAR = { sounds: true, bar: true, on: [0, 0, 1, 1, 0, 1, 0] };
test('the same songs in the same order on other evenings move nothing, whatever people say over them, and do not keep the camera from what it truly shares', () => {
  // Several pairs of different clips agree to a second there, and it is only asked. Songs that drown the talk have most in common.
  for (const more of [{ over: 0 }, {}, { loud: 12 }]) { const [c] = farClocks(bagged(1, { ...PLAYLIST, ...more }).clips); assert.equal(c.settings.length, 0); }
  assert.equal(farClocks(bagged(1, { shared: [], playlist: { bag: 2, phones: 3 } }).clips)[0].maybe.music, true); const [s] = farClocks(bagged(6, { playlist: { bag: 2, phones: 3 }, sounds: true, bar: true, over: 0.95 }).clips); assert.equal(s.settings.length, 1); assert.ok(far(s.settings[0]) < 10);
});
test('in places where music plays three evenings are enough, and two are asked about, whose yes leads to the drift', () => {
  // On the third evening ten seconds are all they share, too few for slices to vote in the last of these films.
  for (const seed of [3, 9]) { const [c] = farClocks(bagged(seed, { ...BAR, shared: [3, 6, 10.1, 11, 18, 20, 92], on: [0, 0, 2, 1, 0, 1, 0] }).clips); assert.equal(c.settings.length, 1); assert.ok(far(c.settings[0]) < 10); assert.equal(c.settings[0].pairs.some((p) => p.short), seed === 9); }
  const { clips, drift } = bagged(3, BAR); const [two] = farClocks(clips); assert.equal(two.settings.length, 0); const [p] = two.maybe.pairs; assert.ok(Math.abs(p.a.start + p.add - p.a.real) < 3); assert.equal(madeOf(p).kind, 'said');
  const [yes] = farClocks(clips.map((x) => (x.cam === 'Bag' ? { ...x, raw: x.start, start: x.start + p.add } : x)), { done: new Set(['Bag']), said: new Map([['Bag', [{ asset: p.a.asset, add: p.add }]]]) }); assert.ok(far(yes.settings[0]) < 10 && Math.abs(yes.settings[0].per_day_s - drift) < 0.15);
});
test('two lines through the sure pair that are as good as each other give no drift', () => {
  const { clips } = bagged(1, { shared: [92, 20, 18] }); const bag = clips.filter((c) => c.cam === 'Bag'); const beside = (c) => bag.find((b) => Math.min(b.real + b.dur, c.real + c.dur) - Math.max(b.real, c.real) > 10); const both = clips.filter((c) => c.cam !== 'Bag' && beside(c)).map((c) => [c, beside(c)]).sort((p, q) => Math.min(q[0].dur, q[1].dur) - Math.min(p[0].dur, p[1].dur)); const sure = both[0][1];
  assert.ok(farClocks(clips)[0].settings[0].own); const again = both.slice(1).map(([c, b], i) => ({ ...c, asset: `z${i}`, start: c.start + (4 * (b.real - sure.real)) / DAY })); const [c] = farClocks([...clips, ...again]); assert.ok(c.maybe || c.settings.every((s) => !s.own), 'nobody knows which');
});
test('files that name no camera any more go with the one they are of: by how it calls them, by the same recording elsewhere, by its firmware', { timeout: 120000 }, async () => {
  assert.deepEqual(cameraOfStreams({ firmware: 'H21.01.01.10.00' }), { make: 'GoPro', model: null }); assert.deepEqual(cameraOfStreams({}, [{ tags: { handler_name: '\tGoPro AVC  ' } }]), { make: 'GoPro', model: null }); assert.equal(cameraOfStreams({ firmware: '1.2' }), null);
  const d = await startTestDaemon('clocks-bag', { workFolders: false, claudeCode: false, fcpWatch: false, clockMs: 3600000 });
  try {
    const all = bagged(106, { clips: 200 }).clips; const mine = all.filter((c) => c.cam === 'Bag'); mine.forEach((c, i) => { c.cam = 'GoPro'; if (i % 10 === 3) c.as = 'passed on'; });
    const small = mine.filter((c, i) => i % 20 === 5).map((c, i) => ({ ...c, asset: `a9${String(i).padStart(4, '0')}`, as: 'made smaller', of: c })); putSeason(d.store, 'bag', [...all, ...small], { zone: '+02:00' });
    const look = extractorActor('copies', 'made', '1'); for (const c of small) d.store.observe(d.store.startRun(look, 'bag', { asset: c.id }), [{ name: 'copy.of', about: { asset: c.id }, value: { of: c.of.id, looked: [{ asset: c.of.id, same: true }] } }]);
    assert.equal(await d.clockWork.look('bag'), mine.length + small.length); for (const c of [...mine, ...small]) { const { value } = d.store.listObservations({ project: 'bag', asset: c.id, name: 'meta.taken', full: true })[0]; assert.ok(Math.abs(Date.parse(value.time) / 1000 - c.real) < 10, c.name); }
    assert.equal(await d.clockWork.look('bag'), 0);
  } finally { await d.stop(); }
});
test('moments of one evening put the others right to minutes only, and every answer says so', { timeout: 120000 }, async () => {
  const d = await startTestDaemon('clocks-evening', { workFolders: false, claudeCode: false, fcpWatch: false, clockMs: 3600000 });
  try {
    const all = bagged(107, { clips: 200, shared: [92, 20, 18], together: true, sounds: true }).clips; const mine = all.filter((c) => c.cam === 'Bag'); for (const c of mine) c.cam = 'GoPro'; putSeason(d.store, 'one', all, { zone: '+02:00' }); assert.equal(await d.clockWork.look('one'), 200);
    const [c] = (await boardGet(d, '/api/board/clocks?project=one')).json.cameras; assert.match(c.how, /How fast this clock runs is not known, so \d+ clips filmed on other days may be minutes off\./); assert.doesNotMatch(c.how, /s a day/); const token = await mint(d, 'cutter', ['read']); assert.match((await tool(d, token, 'read', { uri: `cut0://asset/${mine[0].id}` })).json.time_put_right.rests_on, /This time may be minutes off\.$/);
  } finally { await d.stop(); }
});
test('a yes to the one sure moment is where the search goes on from, and one more far from it says how fast the clock runs', { timeout: 120000 }, async () => {
  const d = await startTestDaemon('clocks-yes', { workFolders: false, claudeCode: false, fcpWatch: false, clockMs: 3600000 });
  try {
    const all = bagged(11, { shared: [92, 20] }).clips; const mine = all.filter((c) => c.cam === 'Bag'); for (const c of mine) c.cam = 'GoPro'; putSeason(d.store, 'yes', all, { zone: '+02:00' }); assert.equal(await d.clockWork.look('yes'), 0);
    const off = () => Math.max(...mine.map((c) => Math.abs(Date.parse(d.store.listObservations({ project: 'yes', asset: c.id, name: 'meta.taken', full: true })[0].value.time) / 1000 - c.real))); const [q] = (await boardGet(d, '/api/board/clip-questions?project=yes')).json.questions; assert.equal(q.clips.length, 2); await ownerPost(d, 'clip_answer', { project: 'yes', question: q.key, text: 'Yes' });
    const before = off(); assert.ok(before > 60 && before < 1800, `minutes off far from it: ${before} s`); const how = async () => (await boardGet(d, '/api/board/clocks?project=yes')).json.cameras[0].how; assert.match(await how(), /How fast this clock runs is not known/);
    await d.clockWork.look('yes'); assert.ok(off() < 10, `${off()} s`); assert.match(await how(), /^You said when one of its clips was filmed\. 2 clips .* The clock (gains|loses) \d+(\.\d)? s a day\./); assert.equal(await d.clockWork.look('yes'), 0);
    // What lies outside the days of the pairs says so, and only that.
    const now = mine.map((c) => ({ start: c.start, rests: d.store.listObservations({ project: 'yes', asset: c.id, name: 'meta.taken', full: true })[0].value.rests })); const heard = now.filter((x) => x.rests === 'heard').map((x) => x.start); const [lo, hi] = [Math.min(...heard), Math.max(...heard)];
    const rest = now.filter((x) => x.rests !== 'heard'); assert.ok(rest.some((x) => x.start < lo) && rest.some((x) => x.start > hi)); for (const x of rest) assert.equal(x.rests, x.start > lo && x.start < hi ? 'between' : 'beyond');
  } finally { await d.stop(); }
});
