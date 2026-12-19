// What the owner did on a film, read by an agent as facts (src/acts.mjs): each kind of act with what
// was measured of it and what stood beside it, newest first and in pages, and every limit of the door
// on it. Every film, clip, version and word here is made up.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { tool } from './helpers.mjs';
import { DAEMON } from '../src/store.mjs';
import { actsOf } from '../src/acts.mjs';
import { madeActs, FILM, OTHER } from './acts-made.mjs';

let m;
const v = {};
const id = {};
before(async () => { m = await madeActs('acts'); });
after(async () => { await m?.stop(); });
const find = (r, x) => r.acts.find((a) => a.id === x);

test('a film he did nothing on says so, and nothing more', async () => {
  const r = await m.acts();
  assert.deepEqual([r.acts, r.left_out, r.next], [[], false, undefined]);
  assert.match(r.line, /Nothing the owner did on this film yet/);
});

test('a kept shot: its length, what is seen and heard in it, where it sits, and the shots he did not keep', async () => {
  v.o1 = await m.version('Opening', 'Opening v1', [['boat', 0, 3], ['gull', 10, 14.4], ['net', 6, 7], ['lamp', 5, 7]]);
  id.keep = (await m.owned('keep', { version: v.o1, shot: 2, text: 'the gull turns its head' })).ref;
  const a = find(await m.acts(), id.keep);
  assert.equal(a.act, 'kept_shot');
  assert.deepEqual(a.shot, { clip: m.C[FILM].gull, in_s: 10, out_s: 14.4, length_s: 4.4, seen: ['bird', 'sky'], heard: ['bird'], loudness_lufs: -21 });
  assert.deepEqual(a.at, { version: v.o1, label: 'Opening v1', shot: 2, of: 4, at_s: 3, of_s: 10.4, part: m.S[FILM].Opening, part_name: 'Opening' });
  assert.deepEqual(a.beside, { shots_not_kept: 3, shortest_s: 1, middle_s: 2, longest_s: 3, before: { shot: 1, length_s: 3 }, after: { shot: 3, length_s: 1 } });
  assert.equal(a.words, 'the gull turns its head');
  assert.equal(a.line, `Kept shot 2 of 4 of "Opening v1" (${v.o1}): 4.4 s.`);
  // Kept with no version named: the clip alone, and people where there were any.
  const bare = (await m.owned('keep', { asset: m.C[FILM].rope, in: 5, out: 8 })).ref;
  const b = find(await m.acts(), bare);
  assert.deepEqual([b.shot.length_s, b.shot.people, b.at, b.beside], [3, 1, undefined, undefined]);
  assert.deepEqual([a.held, b.held, b.line], [undefined, false, 'Kept a shot of 3 s. No version holds it now, so no suggestion may cite it.']);
  await m.owned('keep', { let_go: bare });
  assert.equal(find(await m.acts(), bare), undefined, 'a keep he let go is an act no more');
});

test('a picked version: how it differs, in numbers, from the ones he passed over', async () => {
  v.m1 = await m.version('Market', 'Market quick', [['crab', 0, 1], ['tide', 0, 1.2], ['pier', 0, 1], ['rope', 0, 1], ['net', 0, 2]]);
  v.m2 = await m.version('Market', 'Market held', [['crab', 0, 5], ['tide', 0, 6], ['net', 0, 4]]);
  id.pick = (await m.owned('story_pick', { choice: `versions:${m.S[FILM].Market}`, option: v.m2, rejected: [{ option: v.m1, reason: 'it runs away from me' }] })).ref;
  const a = find(await m.acts(), id.pick);
  assert.equal(a.act, 'picked');
  assert.deepEqual(a.version, { version: v.m2, label: 'Market held', shots: 3, length_s: 15, shortest_s: 4, middle_s: 5, longest_s: 6 });
  assert.deepEqual(a.beside, [{
    version: v.m1, label: 'Market quick', shots: 5, length_s: 6.2, shortest_s: 1, middle_s: 1, longest_s: 2,
    against_chosen: { in_both: 3, only_in_chosen: 0, only_here: 2, trimmed: 3 }, compare: `cut0://compare/${FILM}/${v.m1}/${v.m2}`, reason: 'it runs away from me',
  }]);
  assert.match(a.line, /Picked "Market held" \(b\d+\): 3 shots, 15 s, middle shot 5 s; passed over "Market quick" \(b\d+\): 5 shots, 6\.2 s, middle shot 1 s\./);
  assert.equal((await m.raw(m.agent, a.beside[0].compare)).status, 200, 'and the address for more of it opens');
  // A choice among options that are no versions: what he picked and what he did not.
  const d = m.ok(await tool(m.d, m.agent, 'propose', { project: FILM, decisions: [{ choice: 'evening-light', question: 'Which light?', options: [{ id: 'o1', label: 'The low sun' }, { id: 'o2', label: 'The lamp' }] }] }), 201).records.decisions[0];
  const t = (await m.owned('precedent', { kind: 'pick', decision: d, pick: 'o2', rejected: [{ option: 'o1', reason: 'too golden' }] })).ref;
  const o = find(await m.acts(), t);
  assert.deepEqual([o.question, o.option, o.beside], ['Which light?', 'The lamp', [{ option: 'The low sun', reason: 'too golden' }]]);
});

test('a shot asked back: what it is, and what took its place', async () => {
  v.o2 = await m.version('Opening', 'Opening v2', [['boat', 0, 3], ['pier', 2, 3], ['net', 6, 7], ['lamp', 5, 7]], { parent: v.o1 });
  id.ask = (await m.owned('ask_agent', { shot_back: { version: v.o2, from: v.o1, shot: 2 } })).ref;
  const a = find(await m.acts(), id.ask);
  assert.equal(a.act, 'asked_back');
  assert.deepEqual([a.shot.length_s, a.shot.seen, a.at.version, a.at.shot, a.at.of], [4.4, ['bird', 'sky'], v.o1, 2, 4]);
  assert.deepEqual(a.lost_in, { version: v.o2, label: 'Opening v2', how: 'gone' });
  assert.deepEqual([a.beside.in_its_place.shot, a.beside.in_its_place.length_s, a.beside.in_its_place.seen], [2, 1, ['pier', 'water']]);
  assert.equal(a.words, undefined, 'the words cut0 writes for an ask are not his');
  // Cut short instead: what was left of it.
  const short = await m.version('Opening', 'Opening v3', [['boat', 0, 1], ['pier', 2, 3]], { parent: v.o1 });
  const k = (await m.owned('ask_agent', { shot_back: { version: short, from: v.o1, shot: 1 }, text: 'the boat goes on longer' })).ref;
  const s = find(await m.acts(), k);
  assert.deepEqual([s.lost_in.how, s.beside, s.words], ['cut short', { left_of_it: { shot: 1, length_s: 1 } }, 'the boat goes on longer']);
  await m.owned('ask_agent', { take_back: k });
  assert.equal(find(await m.acts(), k), undefined);
});

test('a locked part, a verdict, a dropped suggestion and a name for a clip', async () => {
  id.lock = (await m.owned('lock', { version: v.m2 })).ref;
  const l = find(await m.acts(), id.lock);
  assert.deepEqual([l.part_name, l.version.version, l.version.middle_s, l.beside.map((x) => [x.version, x.middle_s, x.against_chosen.only_here])], ['Market', v.m2, 5, [[v.m1, 1, 2]]]);
  await m.owned('verdict', { target: v.o2, verdict: 'cut', note: 'where did the gull go' });
  const g = (await m.acts('?kind=gave_verdict')).acts[0];
  assert.match(g.id, /^e\d+$/);
  assert.deepEqual([g.verdict, g.version.version, g.version.shots, g.beside.map((x) => x.version), g.words], ['cut', v.o2, 4, [v.o1], 'where did the gull go']);
  const y = m.ok(await m.suggest({ measure: 'shot.length', max: 9, quote: 'nothing endless', said: 'his notes' }), 201).records.check_proposals[0];
  assert.equal(find(await m.acts(), y), undefined, 'a suggestion that waits is no act of his');
  await m.owned('rule', { suggestion: y, drop: true });
  const x = find(await m.acts(), y);
  assert.deepEqual([x.act, x.suggested], ['dropped_suggestion', { measure: 'shot.length', condition: { max: 9 }, says: 'shots 9 s or shorter' }]);
  await m.owned('asset_label', { asset: m.C[FILM].lamp, label: 'The lantern', class: 'D' });
  const n = (await m.acts('?kind=corrected_label')).acts[0];
  assert.deepEqual([n.label, n.clip, n.beside.label_by_cut0], ['The lantern', m.C[FILM].lamp, 'Lamp and night']);
});

test('what he takes back is no act of his any more: a part unlocked, a drop taken back, a verdict changed', async () => {
  const was = await m.acts('?limit=50');
  const q = (await m.owned('lock', { version: v.o2 })).ref;
  const y = m.ok(await m.suggest({ measure: 'shot.length', max: 11, quote: 'nothing that never ends', said: 'his notes' }), 201).records.check_proposals[0];
  await m.owned('rule', { suggestion: y, drop: true });
  await m.owned('verdict', { target: v.m1, verdict: 'cut', note: 'too quick' });
  const ids = (r) => r.acts.map((a) => a.id);
  const now = await m.acts('?limit=50');
  assert.equal(now.acts.length, was.acts.length + 3);
  assert.deepEqual([q, y].map((x) => ids(now).includes(x)), [true, true]);
  const first = now.acts.find((a) => a.act === 'gave_verdict' && a.version.version === v.m1).id;
  await m.owned('lock', { unlock: q });
  await m.owned('rule', { take_back: y });
  await m.owned('verdict', { target: v.m1, verdict: 'revise', note: 'slower' });
  const after = await m.acts('?limit=50');
  assert.deepEqual([q, y, first].map((x) => ids(after).includes(x)), [false, false, false]);
  assert.equal(after.acts.length, was.acts.length + 1, 'only the verdict as it is now');
  assert.equal(after.acts[0].verdict, 'revise');
});

test('newest first, in pages, of one kind when asked, and small', async () => {
  const all = await m.acts();
  const at = all.acts.map((a) => Number(m.d.store.db.prepare('SELECT max(id) AS n FROM events WHERE ref = ?').get(a.id)?.n ?? a.id.slice(1)));
  assert.ok(all.acts.length >= 7);
  assert.equal(new Set(all.acts.map((a) => a.id)).size, all.acts.length);
  assert.deepEqual(all.acts.map((a) => a.time), [...all.acts.map((a) => a.time)].sort().reverse(), 'newest first');
  assert.ok(at.length);
  const got = [];
  let q = '?limit=2';
  for (let i = 0; i < 20 && q !== null; i++) {
    const page = await m.acts(q);
    assert.ok(page.acts.length <= 2);
    got.push(...page.acts.map((a) => a.id));
    q = page.next ? page.next.slice(`cut0://acts/${FILM}`.length) : null;
  }
  assert.deepEqual(got, all.acts.map((a) => a.id), 'the pages hold them all, once');
  assert.ok(JSON.stringify(all).length / all.acts.length < 900, `${JSON.stringify(all).length} characters for ${all.acts.length}`);
  assert.deepEqual([...new Set((await m.acts('?kind=kept_shot')).acts.map((a) => a.act))], ['kept_shot']);
  for (const [bad, field] of [['?limit=0', 'limit'], ['?limit=51', 'limit'], ['?kind=mood', 'kind'], ['?before=x', 'before'], ['?why=1', 'why']]) {
    const r = await m.raw(m.agent, `cut0://acts/${FILM}${bad}`);
    assert.deepEqual([r.status, r.json.problems[0].field], [422, field], r.text);
  }
  // It gives facts and says what they are for; no verdict on him, no score.
  assert.match(all.use, /facts, not his taste/);
  assert.doesNotMatch(JSON.stringify(all.acts), /prefers|likes|taste|score|tends/);
  // The owner reads the same on the board, with nothing held back.
  const own = await m.board(`/api/board/acts?project=${FILM}`);
  assert.deepEqual([own.acts.map((a) => a.id), own.left_out], [all.acts.map((a) => a.id), false]);
});

// ---------- the limits of the door ----------

test('speech and private words he does not share are left out, and the read says only that something was', async () => {
  const talk = await m.version('Evening', 'Evening v1', [['lamp', 0, 2], ['tide', 1, 5]]);
  const k = (await m.owned('keep', { version: talk, shot: 2, text: 'she says it so softly', class: 'P' })).ref;
  const r = await m.acts('?limit=1');
  const a = r.acts[0];
  assert.deepEqual([a.id, a.shot.length_s, a.words, a.shot.said], [k, 4, undefined, undefined]);
  assert.equal(r.left_out, true);
  assert.match(r.line, /Something was left out: it rests on what the owner does not share\.$/);
  assert.doesNotMatch(JSON.stringify(r), /softly|made-up line|speech|private|class|withheld/, 'not what was left out');
  await m.share('share.speech', true);
  assert.equal((await m.acts('?limit=1')).acts[0].shot.said, 'a made-up line about the tide');
  assert.equal((await m.acts('?limit=1')).acts[0].words, undefined);
  await m.share('share.private', true);
  const all = await m.acts('?limit=1');
  assert.deepEqual([all.acts[0].words, all.left_out], ['she says it so softly', false]);
  await m.share('share.speech', false);
  await m.share('share.private', false);
});

test('a held clip takes every fact that rests on it out of the read, whole or in part', async () => {
  const before_ = await m.acts();
  assert.ok(find(before_, id.keep) && find(before_, id.ask));
  await m.owned('hold', { asset: m.C[FILM].gull, hold: true });
  let r = await m.acts();
  assert.deepEqual([find(r, id.keep), find(r, id.ask), r.left_out], [undefined, undefined, true], 'the kept shot and the ask for it are gone');
  assert.doesNotMatch(JSON.stringify(r), new RegExp(m.C[FILM].gull));
  assert.equal(find(await m.board(`/api/board/acts?project=${FILM}`), id.keep).shot.length_s, 4.4, 'he reads his own');
  await m.owned('release', { asset: m.C[FILM].gull });
  // The clip beside it held: the numbers of the shots around are of those that may be told.
  await m.owned('hold', { asset: m.C[FILM].boat, hold: true });
  r = await m.acts();
  assert.deepEqual([find(r, id.keep).beside.before, find(r, id.keep).beside.longest_s], [undefined, 2]);
  await m.owned('release', { asset: m.C[FILM].boat });
  // What took the place of the shot he wants back, held.
  await m.owned('hold', { asset: m.C[FILM].pier, hold: true });
  r = await m.acts();
  assert.deepEqual(find(r, id.ask).beside, {});
  await m.owned('release', { asset: m.C[FILM].pier });
  // Part of a clip held: seconds outside it are still told, with what was measured in them alone.
  await m.owned('hold', { asset: m.C[FILM].gull, hold: [[20, 22]] });
  assert.ok(find(await m.acts(), id.keep), 'the kept range is outside what he holds');
  await m.owned('release', { asset: m.C[FILM].gull });
  assert.deepEqual((await m.acts()).acts, before_.acts, 'all of it back');
});

test('private versions, asks and names stay his', async () => {
  const p1 = await m.version('Evening', 'Evening private', [['rope', 0, 2]], { class: 'P' });
  const k = (await m.owned('keep', { version: p1, shot: 1 })).ref;
  const r = await m.acts('?limit=1');
  assert.deepEqual([r.acts[0].id, r.acts[0].at, r.left_out], [k, undefined, true]);
  assert.doesNotMatch(JSON.stringify(r), new RegExp(`Evening private|${p1}\\b`));
  await m.owned('asset_label', { asset: m.C[FILM].rope, label: 'My brother' });
  const n = await m.acts('?kind=corrected_label');
  assert.deepEqual([n.acts.map((a) => a.label), n.left_out], [['The lantern'], true]);
  const lost = await m.version('Market', 'Market bare', [['tide', 0, 6]], { parent: v.m2 });
  await m.owned('ask_agent', { shot_back: { version: lost, from: v.m2, shot: 1 }, text: 'for my mother', class: 'P' });
  assert.deepEqual((await m.acts('?kind=asked_back')).acts.map((a) => a.id), [id.ask]);
  assert.doesNotMatch(JSON.stringify(await m.acts()), /my mother|My brother/);
});

test('a film an agent may not read stays shut: an agent on another film, and a run of one', async () => {
  const there = await m.bound('lane-orchard', OTHER);
  const r = await m.raw(there, `cut0://acts/${FILM}`);
  assert.equal(r.status, 403, r.text);
  assert.doesNotMatch(r.text, /Opening|gull|kept/);
  assert.deepEqual((await m.acts('', { token: there, project: OTHER })).acts, [], 'its own film has nothing, and says nothing of this one');
  const run = m.d.store.mintToken(DAEMON, { lane: 'run-7001', scopes: ['read', 'propose'], budget: { project: OTHER, calls_per_minute: 600 } }).token;
  const shut = await m.raw(run, `cut0://acts/${FILM}`);
  const none = await m.raw(run, 'cut0://acts/no-such-film');
  assert.deepEqual([shut.status, none.status], [404, 404], shut.text);
  assert.equal(shut.text.replaceAll(FILM, 'x'), none.text.replaceAll('no-such-film', 'x'), 'the same answer as for a film that is not there');
  assert.equal((await m.raw(run, `cut0://acts/${OTHER}`)).status, 200);
});

test('a token capped to plain facts gets no private words though he shares them', async () => {
  await m.share('share.private', true);
  const r = actsOf(m.d.store).read(FILM, { owner: false, seen: (p, c) => c === 'D', speechSeen: () => false, shown: () => true });
  assert.ok(r.left_out);
  assert.doesNotMatch(JSON.stringify(r), /softly|My brother|my mother/);
  assert.match(JSON.stringify(await m.acts('?limit=50')), /softly/);
  await m.share('share.private', false);
});
