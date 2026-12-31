// The owner's rules on the board: one row a rule, a suggestion answered in one press, his own words
// measured when a detector can measure them and said to be unchecked when none can, what was before
// kept, and a rule taken late measured on the newest version of each part. Made-up films only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startTestDaemon, boardGet, ownerPost, mint, tool, request, board, bearer, tmpDir } from './helpers.mjs';
import { DAEMON, extractorActor } from '../src/store.mjs';
import { atOdds, readRule } from '../src/owner-rules.mjs';
import { ruleWords } from '../src/board/rules.js';

const A = 'harbour';
const B = 'orchard';
const clip = (k) => `a0000000000000${k}`.padEnd(17, '0').slice(0, 17);
const CLIPS = { [A]: [1, 2, 3, 4].map((k) => clip(`1${k}`)), [B]: [1, 2, 3].map((k) => clip(`2${k}`)) };
let d;
let lane;
const at = {};
const v = {};

const owned = async (what, body) => {
  const r = await ownerPost(d, what, body);
  assert.equal(r.status, 201, r.text);
  return r.json;
};
const rules = async (project = A) => { const r = await boardGet(d, `/api/board/rules?project=${project}`); assert.equal(r.status, 200, r.text); return r.json; };
const one = async (id, project = A) => { const r = await boardGet(d, `/api/board/rules/one?${new URLSearchParams({ project, rule: id })}`); assert.equal(r.status, 200, r.text); return r.json; };
const reading = async (text, rule, project = A) => { const r = await boardGet(d, `/api/board/rules/reading?${new URLSearchParams({ project, text, ...(rule ? { rule } : {}) })}`); assert.equal(r.status, 200, r.text); return r.json; };
const waiting = async (project = A) => (await boardGet(d, `/api/board/rules/waiting?project=${project}`)).json;
const take = (body, project = A) => owned('rule', { project, ...body });
const byText = (r, text) => r.rules.find((x) => x.text === text);
const suggest = async (body, project = A) => tool(d, lane, 'propose', { project, check_proposals: [body] });
const results = (branch) => d.store.db.prepare('SELECT data FROM version_results WHERE branch = ? ORDER BY event').all(branch).map((r) => JSON.parse(r.data));
const version = async (project, scene, label, ranges) => {
  const r = await tool(d, lane, 'propose', { project, branches: [{ scene, label, rationale: 'made up', ranges: ranges.map(([k, a, b]) => ({ asset: CLIPS[project][k], in: a, out: b })) }] });
  assert.equal(r.status, 201, r.text);
  return r.json.records.branches[0];
};

before(async () => {
  d = await startTestDaemon('owner-rules', { claudeProjects: tmpDir('owner-rules-chats') });
  lane = await mint(d, 'lane-made-up', ['read', 'propose']);
  const probe = extractorActor('probe', 'ffprobe', 'test');
  for (const p of [A, B]) {
    d.store.createProject(DAEMON, { id: p, title: p === A ? 'Harbour film' : 'Orchard film' });
    for (const c of CLIPS[p]) d.store.recordAsset(probe, p, { id: c, path: `/made/${p}/${c}.mov`, type: 'video', probe: { duration: 20, width: 1920, height: 1080, fps: 25, rate: '25', audio: 'aac' } });
  }
  for (const name of ['Opening', 'Market']) await owned('scene', { project: A, action: 'add', name });
  await owned('scene', { project: B, action: 'add', name: 'Gate' });
  const kids = async (p) => (await boardGet(d, `/api/board/story?project=${p}`)).json.film.children.map((c) => c.id);
  [at.opening, at.market] = await kids(A);
  [at.gate] = await kids(B);
  v.o1 = await version(A, at.opening, 'Opening, first', [[0, 0, 6], [1, 0, 2]]);
  v.o2 = await version(A, at.opening, 'Opening, calm', [[0, 0, 2], [1, 0, 5], [2, 0, 7]]);
  v.m1 = await version(A, at.market, 'Market, dawn', [[3, 0, 1], [2, 2, 4]]);
  v.g1 = await version(B, at.gate, 'Gate, slow', [[0, 0, 9], [1, 0, 1]]);
});
after(async () => { await d?.stop(); });

test('his words are read as a check only when a detector can measure all they say', () => {
  const is = (text, ...want) => assert.deepEqual(readRule(text).map((x) => [x.measure, x.condition]), want, text);
  is('No shots longer than 3 s', ['shot.length', { max: 3 }]);
  is('never a shot held over four seconds', ['shot.length', { max: 4 }]);
  is('Every shot at least 1 second', ['shot.length', { min: 1 }]);
  is('shots 0.8 s or longer', ['shot.length', { min: 0.8 }]);
  is('No shot shorter than 1 s, no shot longer than 6 s', ['shot.length', { min: 1, max: 6 }]);
  is('No film longer than 90 seconds', ['export.duration', { max: 90 }]);
  is('The mix sits at -16 LUFS', ['loudness.integrated', { tolerance: 1, target: -16 }]);
  is('no held frames', ['motion.held', { max: 0 }]);
  is('No one in more than five shots in a row', ['person.run', { max: 5 }]);
  is('At most three empty views of the same place', ['scenery.reveal', { max: 3 }]);
  for (const t of ['End every part on water', 'Held frames are fine', 'No shots longer than 3 s except at the end', 'no shot held over 4 s without a payoff', 'Never three shots in a row of rain', 'keep it calm', '']) is(t);
  // A moment seen twice, as people say it: the measure of the whole film, with its own numbers.
  const twice = ['footage.repeat', { min_overlap_s: 4 / 24, cross_part: true, include_credits: true, include_outtakes: true, exempt_marked_intent: true, blocking: true }];
  for (const t of ['No moment twice', 'no moment twice across the film', 'Never show the same moment twice', 'don\u2019t ever use the same shot twice in the film', 'Do not repeat footage', 'no repeated shots', 'Never reuse a moment', 'every moment only once', 'I never want to see the same moment of a clip more than once']) is(t, twice);
  // One clip may have two moments in the film, which nothing here tells apart; and words of less, or of something else.
  for (const t of ['Never use the same clip twice', 'never the same shot twice in a row', 'No shot twice as long as the one before', 'The same moment twice is fine', 'never the same moment twice in one part', 'No moment twice except the opening', 'watch it twice', 'Never zoom into a moment twice']) is(t);
  const near = [{ measure: 'footage.repeat', condition: { ...twice[1], cross_part: false } }];
  assert.deepEqual(readRule('never show a moment twice', near), near, 'what he had set of it stays');
  const hold = [{ measure: 'hold.payoff', condition: { max: 7, payoff_score: 60 } }];
  assert.deepEqual(readRule('No shot held over 4 s without a payoff', hold), [{ measure: 'hold.payoff', condition: { max: 4, payoff_score: 60 } }], 'the number he changed, the rest as it was');
  const posed = [{ measure: 'look.posed', condition: { window_s: 6, words: ['posed', 'waving'] } }];
  assert.deepEqual(readRule('No posed look (posed, waving) in a chorus or within 6 s of a drop', posed), [{ measure: 'look.posed', condition: posed[0].condition }]);
});

test('with no rule and no suggestion the read is empty and nothing waits', async () => {
  const r = await rules();
  assert.deepEqual([r.rules, r.suggested, r.title], [[], [], 'Harbour film']);
  assert.deepEqual(await waiting(), { project: A, waiting: 0, since: null, next: null });
  assert.equal((await request(`${d.api}/api/board/rules?project=${A}`, { headers: bearer(lane) })).status, 403, 'his alone');
  assert.match((await boardGet(d, `/api/board/rules?project=${A}&scene=x`)).text, /unknown query parameter/);
});

test('a rule he writes is one row: measured at once on the newest version of each part, older ones left', async () => {
  const before = await reading('No shots longer than 4 s');
  assert.deepEqual(before.checked, [{ measure: 'shot.length', says: 'Shots 4 s or shorter', on: 'versions' }]);
  assert.deepEqual(before.would.map((x) => [x.label, x.part, x.shots]), [['Opening, calm', 'Opening', 2]], 'what it would catch now, the newest version of each part');
  assert.deepEqual(before.shots.map((s) => [s.version, s.shot, s.clip]), [[v.o2, 2, CLIPS[A][1]], [v.o2, 3, CLIPS[A][2]]]);
  const w = await take({ text: 'No shots longer than 4 s', level: 'work' });
  assert.deepEqual(w.events.map((e) => e.ref[0]), ['t', 'q'], 'his words and the check, in one batch');
  at.long = w.ref;
  const r = await rules();
  assert.equal(r.rules.length, 1);
  const x = r.rules[0];
  assert.deepEqual([x.id, x.text, x.exact, x.reach, x.checked, x.before, x.kept, x.unread], [at.long, 'No shots longer than 4 s', true, { level: 'work' }, [{ measure: 'shot.length', says: 'Shots 4 s or shorter', on: 'versions' }], [], 1, 0]);
  assert.deepEqual(x.broken, [{ version: v.o2, label: 'Opening, calm', part: 'Opening', breaks: 2, shots: 2, in_film: true }]);
  assert.deepEqual((await one(at.long)).shots.map((s) => [s.label, s.shot, s.in_s, s.out_s]), [['Opening, calm', 2, 0, 5], ['Opening, calm', 3, 0, 7]]);
  assert.equal(results(v.o1).length, 1, 'the older version of the part is not measured again');
  assert.deepEqual(results(v.o2).map((y) => [y.rule_count, y.breaks]), [[0, 0], [1, 2]]);
  assert.equal(results(v.o2)[0].state, results(v.o2)[1].state, 'the same state, with the rule in it');
  const h = (await boardGet(d, `/api/board/history?project=${A}&part=${at.opening}`)).json;
  assert.deepEqual(h.versions.map((y) => y.states_measured), [1, 1]);
  const told = await tool(d, lane, 'brief', { project: A, scene: at.opening });
  assert.equal(told.json.newest_version.breaks, 2, 'the agents are told with the next brief');
  assert.ok(told.json.standing.some((p) => p.id === at.long));
});

test('a rule nothing can measure is kept, told to agents, and said to be unchecked', async () => {
  assert.deepEqual((await reading('End every part on water')).checked, []);
  const w = await take({ text: 'End every part on water', level: 'person' });
  assert.equal(w.events.length, 1);
  const x = byText(await rules(), 'End every part on water');
  assert.deepEqual([x.checked, x.kept, x.broken, x.reach], [[], 0, [], { level: 'person' }]);
  assert.match((await rules()).line, /2 standing rules, 1 of them told to agents and checked by nothing/);
  const there = byText(await rules(B), 'End every part on water');
  assert.deepEqual([there.id, there.made_in], [w.ref, 'Harbour film'], 'it reaches his other film, and says where it was made');
  const brief = await tool(d, lane, 'brief', { project: B });
  assert.ok(brief.json.standing.some((p) => p.id === w.ref));
  at.water = w.ref;
});

test('only the owner makes, changes or drops a rule', async () => {
  const ops = [{ op: 'rule', project: A, text: 'x y z', level: 'work' }];
  assert.equal((await request(`${d.api}/api/owner/begin`, { method: 'POST', body: { ops }, headers: bearer(lane) })).status, 403);
  assert.equal((await request(`${d.api}/api/owner/begin`, { method: 'POST', body: { ops }, headers: { ...bearer(lane), origin: d.origin } })).status, 403);
  const heads = board(d);
  delete heads['x-cut0-session'];
  assert.equal((await request(`http://127.0.0.1:${d.port}/api/owner/begin`, { method: 'POST', body: { ops }, headers: heads })).status, 401);
  for (const [body, what] of [[{ text: 'a rule' }, /level/], [{ level: 'work' }, /text/], [{ text: 'a', level: 'all' }, /level is one of/], [{ rule: 't999', drop: true }, /no standing rule/],
    [{ suggestion: 'y999', level: 'work' }, /no suggestion waiting/], [{ text: 'a'.repeat(501), level: 'work' }, /up to 500/], [{ rule: at.long, level: 'work' }, /nothing to change/], [{ text: 'a', level: 'work', who: 'me' }, /not a field/]]) {
    const r = await ownerPost(d, 'rule', { project: A, ...body });
    assert.ok(r.status >= 400 && r.status < 500, r.text);
    assert.match(r.text, what);
  }
  assert.equal((await rules()).rules.length, 2, 'nothing was written');
});

test('other words change what is measured, other numbers are measured again, and the reach moves with the check', async () => {
  await take({ rule: at.long, text: 'No shots longer than 6 s' });
  let x = byText(await rules(), 'No shots longer than 6 s');
  assert.deepEqual([x.checked[0].says, x.reach.level, x.broken.map((b) => b.breaks)], ['Shots 6 s or shorter', 'work', [1]]);
  assert.deepEqual(x.before.map((b) => b.text), ['No shots longer than 4 s']);
  // All his work: the same act as choosing the reach.
  await take({ rule: x.id, level: 'person' });
  x = byText(await rules(), 'No shots longer than 6 s');
  assert.deepEqual([x.reach, x.broken.map((b) => b.label), x.before.map((b) => b.text ?? b.level)], [{ level: 'person' }, ['Opening, calm'], ['work', 'No shots longer than 4 s']]);
  const there = byText(await rules(B), 'No shots longer than 6 s');
  for (let i = 0; i < 50 && !results(v.g1).some((r) => r.breaks); i++) await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual([there.id, (await one(there.id, B)).shots.map((s) => [s.label, s.shot])], [x.id, [['Gate, slow', 1]]], 'the other film is measured too');
  // Words no detector can measure: the check goes, and the read says so.
  const said = await reading('No shots that drag', x.id);
  assert.deepEqual(said.checked, []);
  await take({ rule: x.id, text: 'No shots that drag', level: 'work' });
  x = byText(await rules(), 'No shots that drag');
  assert.deepEqual([x.checked, x.reach.level, x.before[0].text], [[], 'work', 'No shots longer than 6 s']);
  assert.equal(byText(await rules(B), 'No shots that drag'), undefined);
  assert.equal(d.store.db.prepare("SELECT count(*) AS n FROM checks WHERE status = 'standing'").get().n, 0);
  at.long = x.id;
});

test('a rule made in another film is narrowed to this one: it stands here and nowhere else', async () => {
  const w = await take({ text: 'No shots longer than 8 s', level: 'person' });
  const there = byText(await rules(B), 'No shots longer than 8 s');
  assert.equal(there.id, w.ref);
  await take({ rule: w.ref, level: 'work' }, B);
  const here = byText(await rules(B), 'No shots longer than 8 s');
  assert.deepEqual([here.reach.level, here.made_in, here.checked.length, here.broken.length, here.before[0].text], ['work', undefined, 1, 1, 'No shots longer than 8 s']);
  assert.equal(byText(await rules(A), 'No shots longer than 8 s'), undefined);
  await take({ rule: here.id, drop: true }, B);
  assert.equal(byText(await rules(B), 'No shots longer than 8 s'), undefined);
  assert.equal((await rules(B)).rules.length, 1);
});

test('a suggestion of an agent: his words only when they are on record, its maker only by a role', async () => {
  await owned('words', { project: A, text: 'please, never the lighthouse twice in one part. It tires me.' });
  const r = await suggest({ measure: 'shot.length', max: 6.5, quote: 'never the lighthouse twice in one part', said: 'his notes' });
  assert.equal(r.status, 201, r.text);
  const y = r.json.records.check_proposals[0];
  let s = (await rules()).suggested[0];
  assert.deepEqual([s.id, s.text, s.quote, s.by, s.checked[0].says], [y, 'Shots 6.5 s or shorter', 'never the lighthouse twice in one part', null, 'Shots 6.5 s or shorter'], 'a lane with no role is no one to name');
  d.store.joinRole({ role: 'Pacing', lane: 'lane-made-up', source: 'mint', title: 'made up' });
  const made = await suggest({ measure: 'motion.held', max: 0, quote: 'words he never said', said: 'a chat' });
  const list = (await rules()).suggested;
  assert.deepEqual(list.map((x) => [x.quote !== null, x.by]), [[true, 'Pacing'], [false, 'Pacing']], 'a quote found nowhere is not shown as his');
  const w = await waiting();
  assert.deepEqual([w.waiting, w.since, w.next], [2, list[0].time, list[0]], 'the first of them, whole, so that every view asks it in the same words');
  assert.deepEqual((await one(y)).shots.map((x) => [x.label, x.shot]), [['Opening, calm', 3]], 'what it would catch');
  assert.equal((await rules()).rules.length, 2, 'it is no rule yet');
  // One press: for all his work.
  await take({ suggestion: y, level: 'person' });
  const x = byText(await rules(), 'Shots 6.5 s or shorter');
  assert.deepEqual([x.reach.level, x.said, x.exact, x.suggested, x.broken.length], ['person', 'never the lighthouse twice in one part', false, { by: 'Pacing' }, 1]);
  const brief = await tool(d, lane, 'brief', { project: A });
  assert.deepEqual(brief.json.levels.checks.map((c) => c.says), ['shots 6.5 s or shorter'], 'the agents are told');
  // Its reach changed later keeps the words it came from.
  await take({ rule: x.id, level: 'work' });
  const z = byText(await rules(), 'Shots 6.5 s or shorter');
  assert.deepEqual([z.reach.level, z.said, z.suggested.by, z.before.map((b) => b.level)], ['work', 'never the lighthouse twice in one part', 'Pacing', ['person']]);
  // A rule that is a check alone: dropped, and taken back as it was.
  await take({ rule: z.id, drop: true });
  assert.equal(byText(await rules(), 'Shots 6.5 s or shorter'), undefined);
  await take({ take_back: z.id });
  assert.deepEqual(byText(await rules(), 'Shots 6.5 s or shorter'), z);
  await take({ rule: z.id, drop: true });
  at.held = made.json.records.check_proposals[0];
});

test('a drop is taken back: the rule stands as it was, and the log keeps both', async () => {
  const w = await take({ text: 'No shots longer than 5 s', level: 'person' });
  await take({ rule: w.ref, text: 'No shots longer than 4 s' });
  const was = byText(await rules(), 'No shots longer than 4 s');
  assert.deepEqual([was.before[0].text, was.broken.length > 0, was.checked.length], ['No shots longer than 5 s', true, 1]);
  const shots = (await one(was.id)).shots;
  const there = byText(await rules(B), 'No shots longer than 4 s');
  const events = () => d.store.db.prepare("SELECT count(*) AS n FROM events WHERE actor_type = 'owner' AND kind IN ('precedent', 'check')").get().n;
  const n = events();
  for (let i = 0; i < 2; i++) {
    await take({ rule: was.id, drop: true });
    assert.equal(byText(await rules(), 'No shots longer than 4 s'), undefined);
    assert.equal(byText(await rules(B), 'No shots longer than 4 s'), undefined);
    // A version made while it was dropped is measured against it once it stands again.
    const v2 = await version(A, at.market, `Market, take ${i}`, [[3, 0, 8]]);
    assert.ok(!results(v2).at(-1).rules.some((x) => x.measure === 'shot.length'));
    await take({ take_back: was.id });
    const now = byText(await rules(), 'No shots longer than 4 s');
    assert.equal(now.broken[0].version, v2);
    assert.deepEqual({ ...now, broken: now.broken.filter((b) => was.broken.some((x) => x.version === b.version)), kept: 0, over_versions: null }, { ...was, broken: was.broken.map((b) => ({ ...b, in_film: b.in_film && b.version !== v.m1 })), kept: 0, over_versions: null }, 'the same rule, its history and what broke it');
    assert.deepEqual((await one(was.id)).shots.filter((s) => shots.some((y) => y.version === s.version)), shots);
    assert.equal(byText(await rules(B), 'No shots longer than 4 s').id, there.id);
    assert.equal(events(), n + 4 * (i + 1), 'nothing is erased: a reversal and a check that goes, a reversal of that and a check that comes back');
  }
  // The agents are told it again, and it holds after the log is read anew.
  assert.ok((await tool(d, lane, 'brief', { project: A })).json.levels.checks.some((c) => c.says === 'shots 4 s or shorter'));
  const before = await rules();
  d.store.rebuild();
  assert.deepEqual(await rules(), before);
  // Once only, and not over the same words written again since.
  for (const [body, status, what] of [[{ take_back: was.id }, 404, /taken back already/], [{ take_back: 't999' }, 404, /no rule or suggestion/], [{ take_back: was.id, level: 'work' }, 422, /nothing else/]]) {
    const r = await ownerPost(d, 'rule', { project: A, ...body });
    assert.equal(r.status, status, r.text);
    assert.match(r.text, what);
  }
  await take({ rule: was.id, drop: true });
  const twin = await take({ text: 'No shots longer than 4 s', level: 'work' });
  const r = await ownerPost(d, 'rule', { project: A, take_back: was.id });
  assert.equal(r.status, 409, r.text);
  await take({ rule: twin.ref, drop: true });
});

test('what he dropped does not come back in other words or numbers from the same words of his', async () => {
  await owned('words', { project: A, text: 'no frozen frames please, they look like a fault' });
  const other = await suggest({ measure: 'shot.length', min: 0.5, quote: 'they look like a fault', said: 'his words' });
  const y = other.json.records.check_proposals[0];
  await take({ suggestion: y, drop: true });
  assert.ok(!(await rules()).suggested.some((x) => x.id === y));
  for (const body of [{ measure: 'shot.length', min: 0.5 }, { measure: 'shot.length', min: 0.7 }, { measure: 'export.duration', min: 4 }]) {
    const back = await suggest({ ...body, quote: 'They look like a fault.', said: 'his words' });
    assert.equal(back.status, 422, back.text);
    assert.match(back.text, /not offered again/);
  }
  assert.equal((await suggest({ measure: 'shot.length', min: 0.7, quote: 'no frozen frames please', said: 'his words' })).status, 201, 'other words of his are another matter');
  for (const x of (await rules()).suggested) await take({ suggestion: x.id, drop: true });
  assert.equal((await waiting()).waiting, 0);
  // Taken back, it waits for his answer as it did.
  await take({ take_back: y });
  assert.deepEqual((await rules()).suggested.map((x) => [x.id, x.text]), [[y, 'Shots 0.5 s or longer']]);
  await take({ suggestion: y, drop: true });
  assert.equal((await suggest({ measure: 'shot.length', min: 0.5, quote: 'they look like a fault', said: 'his words' })).status, 422, 'dropped again, it stays away again');
});

test('three of his own choices that agree: offered in his newest words, dropped for good with one press', async () => {
  const ids = [];
  for (const text of ['not this brass song', 'no brass songs here', 'drop the brass track']) ids.push((await owned('precedent', { project: A, kind: 'rejection', topics: ['song', 'sound'], text })).ref);
  const [s, more] = (await rules()).suggested;
  assert.equal(more, undefined, 'the same three on two topics are one suggestion');
  assert.deepEqual([s.text, s.quote, s.times, s.by, s.checked], ['drop the brass track', 'no brass songs here', 3, null, []]);
  assert.equal((await waiting()).since, s.time);
  await take({ suggestion: s.id, drop: true });
  assert.deepEqual((await rules()).suggested, []);
  await take({ take_back: s.id });
  assert.deepEqual((await rules()).suggested, [s], 'taken back, it is offered as it was');
  await take({ suggestion: s.id, drop: true });
  assert.deepEqual((await rules()).suggested, []);
  assert.deepEqual((await boardGet(d, `/api/board/suggestions?project=${A}`)).json.suggestions, []);
  await owned('precedent', { project: A, kind: 'rejection', topics: ['song'], text: 'still no brass' });
  assert.deepEqual((await rules()).suggested, [], 'one more does not bring the dropped three back');
  assert.equal((await suggest({ measure: 'loudness.integrated', target: -14, quote: 'drop the brass track', said: 'a note' })).status, 422);
  for (const text of ['no choir', 'no choir either here']) await owned('precedent', { project: A, kind: 'rejection', topics: ['song'], text });
  const again = (await rules()).suggested[0];
  assert.deepEqual([again.text, again.times], ['no choir either here', 3], 'three new ones are new');
  // In his own words, which a detector can measure: the words are the rule.
  const w = await take({ suggestion: again.id, text: 'Every mix at -16 LUFS, no choir', level: 'person' });
  const x = byText(await rules(), 'Every mix at -16 LUFS, no choir');
  assert.deepEqual([w.events.length, x.id, x.reach.level, x.checked[0].says, x.said], [2, w.ref, 'person', 'Integrated loudness -16 LUFS, give or take 1 LU', 'no choir either here']);
  assert.deepEqual([x.kept, x.broken, x.unread], [0, [], 2], 'no loudness is measured in these clips: not said to be kept');
  assert.deepEqual((await rules()).suggested, []);
  assert.deepEqual(ids.map((id) => d.store.getPrecedent(id).status), ['standing', 'standing', 'standing'], 'his choices stand as they were');
});

test('an agent\'s suggestion answered in his own words: measured when they name a number, else his rule alone', async () => {
  await owned('words', { project: B, text: 'cuts feel slow to me in the gate' });
  const first = await suggest({ measure: 'shot.length', max: 5, quote: 'cuts feel slow to me', said: 'his words' }, B);
  assert.equal(first.status, 201, first.text);
  const a = first.json.records.check_proposals[0];
  const w = await take({ suggestion: a, text: 'No shot longer than 7 s', level: 'work' }, B);
  assert.equal(w.events.length, 2);
  const x = byText(await rules(B), 'No shot longer than 7 s');
  assert.deepEqual([x.checked[0].says, x.broken.map((b) => b.label), d.store.checkProposals(B).length, x.suggested], ['Shots 7 s or shorter', ['Gate, slow'], 0, undefined], 'in his own words it is his');
  const b = (await suggest({ measure: 'shot.length', min: 1.2, quote: 'in the gate', said: 'his words' }, B)).json.records.check_proposals[0];
  await take({ suggestion: b, text: 'Let the gate breathe', level: 'work' }, B);
  const y = byText(await rules(B), 'Let the gate breathe');
  assert.deepEqual([y.checked, (await rules(B)).suggested], [[], []]);
});

test('a rule an agent asks to lift: kept in this film or taken to all his work', async () => {
  const gate = byText(await rules(B), 'Let the gate breathe').id;
  const lift = async () => { const r = await tool(d, lane, 'propose', { project: B, lifts: [{ precedent: gate, level: 'person', works: [A], why: 'the same call came up in the harbour film' }] }); assert.equal(r.status, 201, r.text); return r.json.records.lifts[0]; };
  const u = await lift();
  const s = (await rules(B)).suggested[0];
  assert.deepEqual([s.id, s.from, s.text, s.by, s.why, s.reach], [u, 'lift', 'Let the gate breathe', 'Pacing', 'the same call came up in the harbour film', { level: 'person' }]);
  await take({ suggestion: u, level: 'work' }, B);
  assert.deepEqual([(await rules(B)).suggested, byText(await rules(B), 'Let the gate breathe').reach.level], [[], 'work']);
  const u2 = await lift();
  await take({ suggestion: u2, level: 'person' }, B);
  assert.equal(d.store.db.prepare('SELECT status FROM level_records WHERE id = ?').get(u2).status, 'lifted');
  assert.equal(byText(await rules(A), 'Let the gate breathe').made_in, 'Orchard film');
});

test('a rule the owner asked for in all their work needs no other film, only their yes, and shows their words only where they are on record', async () => {
  const id = (await owned('precedent', { project: B, kind: 'rule', scene: 'whole film', scope: 'rule', text: 'End on the river, not on a face' })).ref;
  const lift = (more) => tool(d, lane, 'propose', { project: B, lifts: [{ precedent: id, level: 'person', why: 'asked for in chat', ...more }] });
  const bare = await lift({}); assert.equal(bare.status, 422, bare.text); assert.match(bare.text, /as asked in place of works/);
  const own = await lift({ works: [B] }); assert.match(own.text, /give their words as asked/);
  const made = await lift({ asked: 'keep that one for every film I make' }); assert.equal(made.status, 201, made.text); const u = made.json.records.lifts[0];
  const s = (await rules(B)).suggested.find((x) => x.id === u); assert.deepEqual([s.from, s.told, s.quote ?? null, s.reach], ['lift', true, null, { level: 'person' }]);
  assert.match(ruleWords(s, { project: B }).who, /^Pacing says you asked for it in all your work, /);
  assert.equal(byText(await rules(B), 'End on the river, not on a face').reach.level, 'work', 'nothing holds wider before the yes');
  await take({ suggestion: u, level: 'person' }, B); assert.equal(byText(await rules(A), 'End on the river, not on a face').made_in, 'Orchard film');
});

test('a no of his that a check holds stops holding when dropped, and holds again when the drop is taken back', async () => {
  const no = (await owned('precedent', { project: A, kind: 'rejection', scene: 'whole film', scope: 'rule', text: 'never hold on the harbour wall' })).ref;
  const held = (await owned('check', { project: A, measure: 'shot.length', max: 9, precedent: no })).ref;
  const holds = () => d.door.rulings.noes(A).filter((n) => n.id === no).map((n) => [n.enforced, n.checks.map((c) => c.id)]);
  assert.deepEqual(holds(), [[true, [held]]]);
  await take({ rule: no, drop: true });
  assert.deepEqual(holds(), []);
  await take({ take_back: no });
  assert.deepEqual(holds(), [[true, [held]]]);
  await take({ rule: no, drop: true });
});

test('a rule set aside in one film says so there, and a relayed one says it was passed on', async () => {
  const water = byText(await rules(B), 'End every part on water').id;
  await owned('override', { project: B, rule: water, reason: 'the gate part ends on the road' });
  assert.equal(byText(await rules(B), 'End every part on water').aside, 'the gate part ends on the road');
  assert.equal(byText(await rules(A), 'End every part on water').aside, undefined);
  const lead = await request(`${d.api}/api/tools/relay`, { method: 'POST', body: { what: 'precedent', project: A, kind: 'rule', topics: ['light'], text: 'Faces in soft light', words_kind: 'verbatim' }, headers: bearer(d.leadToken) });
  if (lead.status === 201) assert.ok(byText(await rules(), 'Faces in soft light').passed_on);
});

test('a rule answered in two windows is written once', async () => {
  const id = byText(await rules(), 'No shots that drag').id;
  const headers = board(d);
  const ask = () => request(`http://127.0.0.1:${d.port}/api/owner/begin`, { method: 'POST', body: { ops: [{ op: 'rule', project: A, rule: id, drop: true }] }, headers });
  const [a, b] = [await ask(), await ask()];
  const end = (x) => request(`http://127.0.0.1:${d.port}/api/owner/finish`, { method: 'POST', body: { challenge: x.json.challenge, events: x.json.events }, headers });
  assert.equal((await end(a)).status, 201);
  const late = await end(b);
  assert.equal(late.status, 404, late.text);
  assert.equal(byText(await rules(), 'No shots that drag'), undefined);
});

test('what breaks a rule now is the film: the version he picked of each part, or the newest', async () => {
  const C = 'quay';
  const clips = [0, 1, 2].map((i) => `a${String(i).repeat(15)}c`);
  CLIPS[C] = clips;
  d.store.createProject(DAEMON, { id: C, title: 'Quay film' });
  for (const c of clips) d.store.recordAsset(extractorActor('probe', 'ffprobe', 'test'), C, { id: c, path: `/made/${C}/${c}.mov`, type: 'video', probe: { duration: 20, width: 1920, height: 1080, fps: 25, rate: '25', audio: 'aac' } });
  for (const name of ['Boats', 'Nets']) await owned('scene', { project: C, action: 'add', name });
  const [boats, nets] = (await boardGet(d, `/api/board/story?project=${C}`)).json.film.children.map((c) => c.id);
  const b1 = await version(C, boats, 'Boats, slow', [[0, 0, 9], [1, 0, 8], [2, 0, 2]]);
  const b2 = await version(C, boats, 'Boats, quick', [[0, 0, 2], [1, 0, 7.5]]);
  const n1 = await version(C, nets, 'Nets', [[1, 0, 2]]);
  // What the tests before left standing for all his work.
  for (const x of (await rules(C)).rules.filter((y) => y.checked.length)) await take({ rule: x.id, drop: true }, C);
  const { ref } = await take({ text: 'No shot longer than 7 s', level: 'work' }, C);
  const now = async () => { const r = await rules(C); return [r.rules.find((x) => x.id === ref).broken.map((b) => [b.version, b.shots, b.in_film]), r.broken_in_film]; };
  const work = { level: 'work' };
  assert.deepEqual(await now(), [[[b2, 1, true]], [{ reach: work, shots: 1, versions: 1 }]], 'none is picked: the newest');
  // The older one picked: it was never measured against the rule, and is now that it is in the film.
  const pick = await owned('story_pick', { project: C, choice: `versions:${boats}`, option: b1 });
  assert.deepEqual(await now(), [[[b1, 2, true], [b2, 1, false]], [{ reach: work, shots: 2, versions: 1 }]]);
  assert.deepEqual((await one(ref, C)).shots.map((x) => [x.version, x.shot, x.in_film]), [[b1, 1, true], [b1, 2, true], [b2, 2, false]], 'the film first, the others after');
  assert.deepEqual((await reading('No shot longer than 8.5 s', undefined, C)).would.map((x) => [x.version, x.shots]), [[b1, 1]], 'words not taken yet are read on the film too');
  // A version of the whole film counts once it is picked, and then its parts' versions do not.
  const whole = await version(C, 'film', 'Whole, first', [[0, 0, 12]]);
  assert.deepEqual((await now())[0].map((x) => [x[0], x[2]]), [[b1, true], [whole, false], [b2, false]]);
  await owned('precedent', { project: C, kind: 'reversal', supersedes: [pick.ref] });
  assert.deepEqual((await now())[0].filter((x) => x[2]), [[b2, 1, true]], 'the pick reversed: the newest again');
  // Only versions that are not in the film break it: nothing is broken in the film.
  const b3 = await version(C, boats, 'Boats, calm', [[0, 0, 3]]);
  assert.deepEqual(await now(), [[[whole, 1, false], [b2, 1, false]], []]);
  assert.ok(b3 && n1);

  // One shot that breaks two rules of a reach is one shot.
  await version(C, boats, 'Boats, held', [[0, 0, 9], [1, 0, 6.5]]);
  await take({ text: 'No shot longer than 6 s', level: 'work' }, C);
  assert.deepEqual((await rules(C)).broken_in_film, [{ reach: work, shots: 2, versions: 1 }]);
});

test('two rules that measure the same thing: said beside each and before he takes one, settled by no one', async () => {
  const C = 'quay';
  for (const [a, b, want] of [[{ max: 4 }, { max: 7 }, true], [{ min: 1 }, { max: 4 }, false], [{ min: 5 }, { max: 4 }, true], [{ min: 1, max: 4 }, { max: 4 }, false], [{ target: -14, tolerance: 1 }, { target: -16, tolerance: 1 }, true]]) assert.equal(atOdds(a, b), want, JSON.stringify([a, b]));
  const names = (x) => x.clashes.map((c) => [c.text, c.reach.level]);
  const all = async () => Object.fromEntries((await rules(C)).rules.filter((x) => x.clashes.length).map((x) => [x.text, names(x)]));
  assert.deepEqual(await all(), { 'No shot longer than 6 s': [['No shot longer than 7 s', 'work']], 'No shot longer than 7 s': [['No shot longer than 6 s', 'work']] });
  // One that both can be met beside is no clash, though the engine lists every pair that differs.
  await take({ text: 'Every shot at least 1 second', level: 'person' }, C);
  assert.equal(d.store.conflictsOf(C).length, 1);
  assert.equal((await all())['Every shot at least 1 second'], undefined);
  // Before he takes one: an agent's, and his own words as he writes them.
  const r = await suggest({ measure: 'shot.length', max: 5, quote: 'x', said: 'his notes' }, C);
  assert.equal(r.status, 201, r.text);
  assert.deepEqual(names((await rules(C)).suggested[0]), [['No shot longer than 6 s', 'work'], ['No shot longer than 7 s', 'work']]);
  assert.deepEqual(names(await reading('Every shot at least 6.5 s', undefined, C)), [['Every shot at least 1 second', 'person'], ['No shot longer than 6 s', 'work']]);
  const six = byText(await rules(C), 'No shot longer than 6 s').id;
  assert.deepEqual(names(await reading('No shot longer than 5 s', six, C)), [['No shot longer than 7 s', 'work']], 'the rule it stands in for is not set against it');
  // He settles it as he changes or drops any rule.
  await take({ rule: six, drop: true }, C);
  assert.deepEqual(await all(), {});
  // What an agent reports as clashing is said too, with the rule it names.
  const calm = (await take({ text: 'Keep it calm', level: 'work' }, C)).ref;
  const seven = byText(await rules(C), 'No shot longer than 7 s').id;
  const told = await tool(d, lane, 'propose', { project: C, conflicts: [{ between: [calm, seven], why: 'calm wants longer shots' }] });
  assert.equal(told.status, 201, told.text);
  assert.deepEqual(await all(), { 'Keep it calm': [['No shot longer than 7 s', 'work']], 'No shot longer than 7 s': [['Keep it calm', 'work']] });
});
