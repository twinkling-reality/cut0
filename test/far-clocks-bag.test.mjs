// A second camera that lay in a bag most of the time shares a handful of moments with the phones in four months, and that has to be enough: one
// sure pair says where to look for the others, and one alone is only asked about. Some of its files name no camera any more and go with it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { extractorActor } from '../src/store.mjs';
import { cameraOfStreams } from '../src/media.mjs';
import { farClocks, offAt } from '../src/footage/clock-far.mjs';
import { startTestDaemon } from './helpers.mjs';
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
