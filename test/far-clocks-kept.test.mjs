// What was written, answered, kept and held before a camera's clock was put right by years: all of it stands after, at the happening it was said of, and an old
// name of a happening still leads there. And everything that goes by time goes by the right one.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { sheetsOf, writeForm } from '../src/happenings/write.mjs';
import { groupsOf, happeningNow, readHappenings } from '../src/happenings.mjs';
import { answersOf } from '../src/clip-questions/answers.mjs';
import { agentActor } from '../src/store.mjs';
import { boardGet, mint, ownerPost, startTestDaemon, tool } from './helpers.mjs';
import { DAY, T0, putSeason, season } from './far-clocks-made.mjs';

let d; let token; let clips; let was; const at = {};
const agent = { owner: false, seen: (_p, cls) => cls === 'D', shown: () => true, speechSeen: () => false, lane: 'looker' };
const own = async (op, more, code = 201) => { const r = await ownerPost(d, op, { project: 'film', ...more }); assert.equal(r.status, code, `${op}: ${r.text}`); return r.json; };
const page = async () => (await boardGet(d, '/api/board/story/happenings?project=film')).json.happenings;
const look = (id, title) => { const [s] = sheetsOf(d.store, 'film', agent, { ids: [id] }); return writeForm(d.store, agentActor('looker', { tool: 'test' }), 'film', `A ${s.h.id}.${s.code} | ${title} | what happens in ${title}\n${s.rows.map((r) => `A${r.n} | ${title}, take ${r.n}`).join('\n')}`, agent); };
const off = (time, c) => Math.abs(Date.parse(time) / 1000 - c.real); const holding = (list, c) => list.find((h) => h.clips.some((x) => x.asset === c.id));

before(async () => {
  d = await startTestDaemon('far-clocks-kept', { workFolders: false, claudeCode: false, fcpWatch: false }); await d.ingest.stop();
  clips = putSeason(d.store, 'film', season(5, [{ cam: 'Phone', clips: 5, zone: true }, { cam: 'GoPro', clips: 3, share: 0.2, off: (t) => 1931 * DAY + 5 * 3600 + (6.4 * (t - T0)) / DAY }], { days: 30 }), { zone: '+02:00' });
  token = await mint(d, 'cutter', ['read', 'propose']); const mine = clips.filter((c) => c.cam === 'GoPro'); const phone = clips.filter((c) => c.cam === 'Phone'); was = await page();
  // Filmed by both at once, though the times say it was years apart: one that both sides of were written of, and one of which only the phone's was.
  const pairs = mine.flatMap((g) => phone.filter((p) => p.real < g.real && p.real + p.dur > g.real + 5).map((p) => [g, p])).filter(([g, p], i, all) => all.findIndex(([x, y]) => holding(was, x) === holding(was, g) || holding(was, y) === holding(was, p)) === i); assert.ok(pairs.length >= 3, `${pairs.length} pairs`);
  [at.both, at.phone, at.none] = pairs; look(holding(was, at.both[0]).id, 'the raft tips'); look(holding(was, at.both[1]).id, 'the shore'); look(holding(was, at.phone[1]).id, 'the kite');
  await own('happening_say', { happening: holding(was, at.both[0]).id, title: 'The day the raft tipped' });
  at.lone = mine.find((g) => !pairs.some(([x]) => holding(was, x) === holding(was, g)) && !phone.some((p) => Math.abs(p.real - g.real) < 7200)); look(holding(was, at.lone).id, 'nobody else was there');
  // Two of its clips are kept and answered of, and one is held back.
  await own('keep', { asset: at.both[0].id, in: 1, out: 4 }); await own('keep', { asset: at.none[0].id, in: 2, out: 5 }); at.held = mine.find((g) => ![...pairs.flat(), at.lone].includes(g) && holding(was, g).clips.length === 1); await own('hold', { asset: at.held.id, hold: true });
  d.store.ownerOp('test_answer', (input, request) => ({ kind: 'clip_answer', project: 'film', ref: 'k1', about: null, class: 'D', payload: { act: 'answer', key: 'k1', kind: 'laugh', question: 'What is funny here?', text: input.text, clips: [{ asset: at.none[0].id, in_s: 1, out_s: 4 }], request: { op: request?.op ?? 'x' } } }));
  await own('test_answer', { text: 'He forgot the paddle' }); was = await page();
  assert.ok(await d.clockWork.look('film') === mine.length);
});
after(() => d?.stop());

test('titles, lines, answers, what was kept and what is held stand after, each at the clips they were said of', async () => {
  const now = await page(); const of = (g) => holding(now, g);
  assert.equal(of(at.both[0]).title, 'The day the raft tipped'); assert.deepEqual(of(at.both[0]).theirs, ['title']); assert.match(of(at.both[0]).what, /what happens in the raft tips/); assert.equal(of(at.both[1]).title, 'the shore'); assert.equal(of(at.phone[1]).title, 'the kite'); assert.equal(of(at.lone).title, 'nobody else was there');
  // Every clip still has the line it had, and none lies in two happenings or in none.
  const lines = (list) => new Map(list.flatMap((h) => h.clips.map((c) => [c.asset, c.what ?? null]))); const [a, b] = [lines(was), lines(now)]; assert.equal(b.size, now.reduce((s, h) => s + h.clips.length, 0)); for (const [asset, what] of a) assert.equal(b.get(asset), what, asset);
  assert.equal(answersOf(d.store, 'film', at.none[0].id)[0].said, 'He forgot the paddle'); assert.equal(d.store.heldOf(at.held.id), true); const kept = JSON.stringify((await boardGet(d, '/api/board/keeps?project=film')).json); for (const [g] of [at.both, at.none]) assert.ok(kept.includes(g.id), kept.slice(0, 300));
  for (const h of was) assert.ok(happeningNow(d.store, 'film', h.id), `${h.id} leads nowhere`); for (const h of was.filter((x) => x.title)) assert.equal(happeningNow(d.store, 'film', h.id).id, h.id);
});
test('happenings of one moment that nobody wrote of are one now, and a clip nobody looked at comes to the one that was written of', async () => {
  const now = await page(); assert.equal(holding(now, at.none[0]).id, holding(now, at.none[1]).id); assert.notEqual(holding(was, at.none[0]).id, holding(was, at.none[1]).id); const kite = holding(now, at.phone[1]); assert.ok(kite.clips.some((c) => c.asset === at.phone[0].id)); assert.equal(kite.title, 'the kite');
  assert.equal(happeningNow(d.store, 'film', holding(was, at.phone[0]).id).id, kite.id, 'the old name of what went into it leads to it'); assert.ok(now.length < was.length);
  const days = now.map((h) => h.day); assert.deepEqual(days, [...days].sort()); assert.ok(days.every((x) => x.startsWith('2024')), days.join(' '));
});
test('the footage, a search, one clip, the pairs and the held clip go by the right time, for the person and for a chat', async () => {
  const mine = clips.filter((c) => c.cam === 'GoPro'); const day = (c) => new Date((c.real + 7200) * 1000).toISOString().slice(0, 10); const ask = async (uri) => { const r = await tool(d, token, 'read', { uri }); assert.equal(r.status, 200, r.text.slice(0, 300)); return r.json; };
  const rows = new Map((await boardGet(d, '/api/board/media?project=film&limit=500')).json.assets.map((x) => [x.id, x])); for (const c of mine) assert.equal(rows.get(c.id).day, day(c), c === at.held ? 'the held one' : c.name);
  const [g, p] = at.both; const some = await ask(`cut0://footage/film?day=${day(g)}&limit=200`); const text = JSON.stringify(some); assert.ok(text.includes(g.id) && text.includes(p.id) && !text.includes(at.held.id)); assert.equal(JSON.stringify(await ask(`cut0://asset/${g.id}`)).includes('2019-'), true, 'what the camera wrote is still told, as that');
  const pairs = (await ask('cut0://footage/film?view=takes&limit=200')).pairs; assert.ok(pairs.some((x) => x.told_by === 'sound' && x.takes.some((t) => t.asset === g.id) && x.takes.some((t) => t.asset === p.id)));
  const { items } = groupsOf(d.store, 'film'); for (const c of mine) assert.ok(Math.abs(items.find((x) => x.id === c.id).start - c.real) <= 5, `${c.name}`); assert.ok(readHappenings(d.store, 'film', agent).happenings.every((h) => h.clips.every((c) => c.asset !== at.held.id)));
});
test('taken back, every clip has the time its camera wrote again, and what was said still stands', async () => {
  // As the person does it: the camera stays as it wrote.
  d.store.ownerOp('test_leave', () => ({ kind: 'clock', project: 'film', ref: 'film', about: null, class: 'D', payload: { act: 'leave', camera: 'GoPro' } })); await own('test_leave', {}); const { writeTimes } = await import('../src/clock-said.mjs'); assert.ok(writeTimes(d.store, 'film') > 0); assert.equal(writeTimes(d.store, 'film'), 0);
  const now = await page(); const lines = (list) => list.filter((h) => h.title).map((h) => [h.id, h.title, h.clips.length]).sort(); assert.deepEqual(lines(now).filter(([, t]) => t !== 'the kite'), lines(was).filter(([, t]) => t !== 'the kite')); assert.equal(holding(now, at.lone).day, holding(was, at.lone).day); assert.equal(answersOf(d.store, 'film', at.none[0].id).length, 1); void off;
});
