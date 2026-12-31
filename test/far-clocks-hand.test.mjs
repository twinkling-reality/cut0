// When a clip was filmed, said by hand: a chat proposes it, the person says yes or says it on their own, all clips of that camera go with it, and it can be
// taken back. Through cut0 as it runs, with the acts the page writes.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { extractorActor } from '../src/store.mjs';
import { DAY, T0, putSeason, season } from './far-clocks-made.mjs';
import { boardGet, mint, ownerPost, startTestDaemon, tool } from './helpers.mjs';

let d; let token; let clips; let mine; let phone; let none;
before(async () => {
  d = await startTestDaemon('far-clocks-hand', { workFolders: false, claudeCode: false, fcpWatch: false, clockMs: 3600000 }); await d.ingest.stop();
  clips = putSeason(d.store, 'film', season(6, [{ cam: 'Phone', clips: 5, zone: true }, { cam: 'GoPro', clips: 3, share: 0, off: (t) => 1931 * DAY + 5 * 3600 + (6 * (t - T0)) / DAY }], { days: 30 }), { zone: '+02:00' }); mine = clips.filter((c) => c.cam === 'GoPro').sort((a, b) => a.real - b.real); phone = clips.filter((c) => c.cam === 'Phone');
  none = 'a00000000000000ff'; d.store.recordAsset(extractorActor('probe', 'made', '1'), 'film', { id: none, path: '/made-up/film/x/one.mov', type: 'video', probe: { type: 'video', bytes: 5, width: 1920, height: 1080, duration: 9, duration_exact: '9', rate: '25', codec: 'h264' } });
  token = await mint(d, 'cutter', ['read', 'propose']);
});
after(() => d?.stop());

const own = async (op, more, code = 201) => { const r = await ownerPost(d, op, { project: 'film', ...more }); assert.equal(r.status, code, `${op}: ${r.text}`); return r.json; };
const wall = (s) => new Date((s + 7200) * 1000).toISOString().slice(0, 19); const get = async (p) => { const r = await boardGet(d, p); assert.equal(r.status, 200, r.text.slice(0, 300)); return r.json; };
const taken = (c) => d.store.listObservations({ project: 'film', asset: c.id, name: 'meta.taken', full: true })[0]?.value ?? null; const worst = () => Math.max(...mine.map((c) => Math.abs(Date.parse(taken(c)?.time ?? new Date(c.start * 1000).toISOString()) / 1000 - c.real)));
const questions = async () => (await get('/api/board/clip-questions?project=film')).questions.filter((q) => q.kind === 'clock'); const record = (c) => get(`/api/board/asset/${c.id}/record?project=film`);
const propose = (fact) => tool(d, token, 'propose', { project: 'film', range_facts: [{ from_s: 0, to_s: 4, kind: 'clock', label: 'when it was filmed', ...fact }] });

test('a chat says when one clip was filmed: nothing moves, and the person is asked in plain words what a yes would do', async () => {
  const c = mine[1]; const r = await propose({ asset: c.id, value: { filmed: wall(c.real) } }); assert.ok(r.status < 300, r.text); assert.ok(worst() > 1000 * DAY); const [q, ...more] = await questions(); assert.equal(more.length, 0);
  const [, m, day] = /-(\d{2})-(\d{2})T/.exec(wall(c.real)); assert.equal(q.question, `Was this filmed on ${Number(day)} ${['May', 'June'][Number(m) - 5]} 2024 at ${wall(c.real).slice(11, 16)}?`); assert.match(q.about, new RegExp(`^The clock of GoPro may be off\\. If you say yes: GoPro \u00b7 ${mine.length} clips move by 1,931 days and 5 hours\\.$`)); assert.deepEqual(q.answers.map((a) => a.text), ['Yes', 'No']); assert.equal(q.asked_by, 'cutter');
  assert.match((await tool(d, token, 'read', { uri: `cut0://asset/${c.id}` })).json.waits_for_person[0].question, /^Was this filmed on/, 'the chat is told that it waits');
  // Wrongly written it is refused with how it is written, and of a clip of the same camera nothing can be told.
  for (const value of [{ filmed: 'last June' }, { same: { asset: c.id, at_s: 1 } }, { same: { asset: phone[0].id } }, {}]) { const bad = await propose({ asset: c.id, value }); assert.match(bad.text, /says when this was filmed/, JSON.stringify(value)); }
});
test('a yes moves every clip of that camera, no other, and taken back all is as it was', async () => {
  const [q] = await questions(); const raw = mine.map((c) => c.start); await own('clip_answer', { question: q.key, text: 'Yes' }); assert.ok(worst() < 200, `${worst()} s, by one clip alone the drift of a month is left`); assert.equal((await questions()).length, 0); for (const c of phone) assert.equal(taken(c).said, undefined);
  const { clock } = await record(mine[3]); assert.equal(clock.by, 'person'); assert.equal(clock.line, `GoPro \u00b7 ${mine.length} clips moved by 1,931 days and 5 hours`); assert.equal(Date.parse(clock.wrote) / 1000, raw[3]); assert.deepEqual((await get('/api/board/clocks?project=film')).cameras.map((x) => [x.camera, x.clips, x.by]), [['GoPro', mine.length, 'person']]);
  await own('clip_answer', { question: q.key, take_back: true }); assert.ok(worst() > 1000 * DAY); assert.equal((await questions()).length, 1, 'and it can be answered again'); await own('clip_answer', { question: q.key, text: 'No' }); assert.ok(worst() > 1000 * DAY); assert.equal((await questions()).length, 0);
});
test('the person says it on their own, sees before what it does, and a second clip far from the first makes the drift right', async () => {
  const [a, b] = [mine[0], mine.at(-1)]; const see = await get(`/api/board/clocks?project=film&clip=${a.id}&filmed=${encodeURIComponent(wall(a.real))}`); assert.equal(see.line, `GoPro \u00b7 ${mine.length} clips move by 1,931 days and 5 hours`); assert.ok(worst() > 1000 * DAY, 'nothing is written by looking');
  await own('camera_clock', { clip: a.id, filmed: wall(a.real) }); const one = worst(); await own('camera_clock', { clip: b.id, filmed: wall(b.real) }); assert.ok(worst() <= 3 && one > 60, `${one} s, then ${worst()} s`);
  // Typed wrong and typed again, the newest holds.
  await own('camera_clock', { clip: b.id, filmed: wall(b.real - 3 * DAY) }); await own('camera_clock', { clip: b.id, filmed: wall(b.real) }); assert.ok(worst() <= 3);
  await own('camera_clock', { clip: a.id, take_back: true }); assert.ok(worst() > 1000 * DAY); await own('camera_clock', { clip: a.id, take_back: true }, 409); assert.deepEqual((await get('/api/board/clocks?project=film')).cameras, []);
});
test('the same moment in a clip of another camera is enough, from the person as from a chat', async () => {
  const [g, p] = [mine[4], phone.find((x) => x.real > mine[4].real) ?? phone.at(-1)]; const at = (g.real + 3) - p.real; const add = Math.abs(at); void add;
  // Seconds before a clip begins are none, so the moment is taken of a pair that lies over each other as if it did.
  const over = phone.map((x) => ({ x, by: g.real - x.real })).sort((u, v) => Math.abs(u.by) - Math.abs(v.by))[0]; const same = { asset: over.x.id, at_s: Math.max(0, over.by) }; const near = over.by >= 0 ? 0 : -over.by;
  await own('camera_clock', { clip: g.id, at_s: near, same }); assert.ok(worst() < 200, `${worst()} s`); await own('camera_clock', { clip: g.id, take_back: true });
  await propose({ asset: g.id, from_s: 1, to_s: 4, value: { same: { asset: phone[0].id, at_s: 1 } } }); const [q] = await questions(); assert.equal(q.question, 'Is this the same moment, filmed by two cameras?'); assert.deepEqual(q.clips.map((c) => c.asset).sort(), [g.id, phone[0].id].sort()); await own('clip_answer', { question: q.key, skip: true }); assert.equal((await questions()).length, 0);
});
test('what names no camera, or is no clip of the film, is refused with why', async () => {
  assert.match(JSON.stringify(await own('camera_clock', { clip: none, filmed: '2024-05-03T10:00' }, 404)), /names its camera/); await own('camera_clock', { clip: mine[0].id, filmed: 'noon' }, 422); await own('camera_clock', { clip: mine[0].id }, 422); await own('camera_clock', { clip: mine[0].id, filmed: '2024-05-03T10:00', leave: true }, 422);
  await own('camera_clock', { clip: mine[0].id, at_s: 0, same: { asset: mine[1].id, at_s: 0 } }, 422);
});
test('one pair alone moves nothing and becomes a question with both clips, and a yes to it moves the camera', { timeout: 120000 }, async () => {
  const all = putSeason(d.store, 'one', season(44, [{ cam: 'Phone', clips: 5, zone: true }, { cam: 'GoPro', clips: 3, share: 0.012, off: (t) => 1931 * DAY + 5 * 3600 + (6 * (t - T0)) / DAY }], { days: 30 }), { zone: '+02:00' }).filter((c) => c.cam === 'GoPro'); const far = () => Math.max(...all.map((c) => Math.abs(Date.parse(d.store.listObservations({ project: 'one', asset: c.id, name: 'meta.taken', full: true })[0]?.value.time ?? 0) / 1000 - c.real)));
  assert.equal(await d.clockWork.look('one'), 0); assert.ok(far() > 1000 * DAY); const [q] = (await get('/api/board/clip-questions?project=one')).questions; assert.equal(q.question, 'Is this the same moment, filmed by two cameras?'); assert.equal(q.clips.length, 2); assert.equal(q.asked_by, null); assert.match(q.about, /^The clock of GoPro may be off\. If you say yes: GoPro \u00b7 \d+ clips move by 1,931 days and 5 hours\.$/);
  await own('clip_answer', { project: 'one', question: q.key, text: 'Yes' }); assert.ok(far() < 200, `${far()} s`);
});
test('of a clock that was set again on the way the person says the part nothing was heard of, and what was found of the other stays', { timeout: 120000 }, async () => {
  const reset = T0 + 15 * DAY; const all = putSeason(d.store, 'two', season(5, [{ cam: 'Phone', clips: 5, zone: true }, { cam: 'GoPro', clips: 3, share: 0.1, off: (t) => (t < reset ? 1931 * DAY + 5 * 3600 + (6 * (t - T0)) / DAY : 2900 * DAY) }], { days: 30 }), { zone: '+02:00' }).filter((c) => c.cam === 'GoPro');
  const value = (c) => d.store.listObservations({ project: 'two', asset: c.id, name: 'meta.taken', full: true })[0]?.value; const off = (list) => Math.max(...list.map((c) => Math.abs(Date.parse(value(c)?.time ?? 0) / 1000 - c.real))); const [two, one] = [all.filter((c) => c.real < reset), all.filter((c) => c.real >= reset)];
  await d.clockWork.look('two'); assert.ok(off(one) < 10); assert.ok(two.every((c) => !value(c)), 'what nothing was heard of is not taken along'); const c = two[4]; await own('camera_clock', { project: 'two', clip: c.id, filmed: wall(c.real) }); assert.ok(off(two) < 200 && off(one) < 10, `${off(two)} s and ${off(one)} s`); assert.ok(one.every((x) => value(x).rests !== 'person') && two.every((x) => value(x).rests === 'person'));
  const [line] = (await get('/api/board/clocks?project=two')).cameras; assert.match(line.line, new RegExp(`^GoPro \u00b7 (${two.length} clips moved by 1,931 days and 5 hours, ${one.length} clips moved by 2,900 days|${one.length} clips moved by 2,900 days, ${two.length} clips moved by 1,931 days and 5 hours)$`)); assert.match(line.how, /^You said when one of its clips was filmed\. (How fast this clock runs is not known, so clips from other weeks may be minutes off\. )?\d+ clips (of|from) [^.]*2024 heard the same as clips of Made Phone/);
  assert.equal(await d.clockWork.look('two'), 0, 'a new search leaves both'); assert.ok(off(all) < 200); await own('camera_clock', { project: 'two', clip: c.id, take_back: true }); assert.ok(off(one) < 10 && two.every((x) => !value(x)?.time));
});
