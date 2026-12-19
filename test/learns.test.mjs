// The whole way round, on a made-up film through the real door: the owner keeps, locks, picks and asks
// back over several versions; an agent reads what he did, suggests a rule that cites it, he takes it,
// the next versions are measured, and the count shows it (src/rule-history.mjs). An agent on another
// film sees none of it. Then what that read leaves out, and what he said more than once.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { ownerPost } from './helpers.mjs';
import { DAEMON } from '../src/store.mjs';
import { madeActs, FILM, OTHER } from './acts-made.mjs';

let m;
const v = {};
const id = {};
before(async () => { m = await madeActs('learns'); });
after(async () => { await m?.stop(); });
const learning = async (token, query = '', project = FILM) => m.ok(await m.raw(token, `cut0://learning/${project}${query}`));
const own = () => m.board(`/api/board/learning?project=${FILM}`);

test('he keeps, locks, picks and asks back; an agent of this film reads it and suggests a rule from it', async () => {
  id.lane = await m.bound('lane-film', FILM);
  const token = id.lane;
  const keep = (version, shot) => m.owned('keep', { version, shot });
  v.o1 = await m.version('Opening', 'Opening slow', [['boat', 0, 6], ['gull', 0, 5], ['net', 0, 1], ['lamp', 0, 1.2]], { token });
  await keep(v.o1, 1);
  await keep(v.o1, 2);
  v.o2 = await m.version('Opening', 'Opening quick', [['boat', 0, 6], ['pier', 0, 1], ['net', 0, 1], ['lamp', 0, 1], ['tide', 0, 1]], { token, parent: v.o1 });
  await m.owned('ask_agent', { shot_back: { version: v.o2, from: v.o1, shot: 2 } });
  v.m1 = await m.version('Market', 'Market quick', [['crab', 0, 1], ['tide', 0, 1.2], ['pier', 0, 1]], { token });
  v.m2 = await m.version('Market', 'Market held', [['crab', 0, 5], ['tide', 0, 6]], { token });
  await m.owned('story_pick', { choice: `versions:${m.S[FILM].Market}`, option: v.m2, rejected: [{ option: v.m1 }] });
  await m.owned('lock', { version: v.m2 });

  // Nothing of this is his words; all of it is there as facts.
  const r = await m.acts('', { token });
  assert.deepEqual(r.acts.map((a) => a.act), ['locked_part', 'picked', 'asked_back', 'kept_shot', 'kept_shot']);
  assert.deepEqual(r.acts.filter((a) => a.shot).map((a) => a.shot.length_s), [5, 5, 6]);
  assert.deepEqual([r.acts[1].version.middle_s, r.acts[1].beside[0].middle_s], [5.5, 1]);
  const before_ = await learning(token);
  assert.deepEqual([before_.rules, before_.notes_again], [[], []]);
  // It thinks; cut0 does not.
  id.acts = r.acts.map((a) => a.id);
  id.y = m.ok(await m.suggest({ measure: 'shot.length', min: 3, acts: id.acts, why: 'what he keeps is held' }, { token }), 201).records.check_proposals[0];
  const one = await m.one(id.y);
  assert.deepEqual(one.suggestion.acts, [{ act: 'kept_shot', count: 2 }, { act: 'asked_back', count: 1 }, { act: 'locked_part', count: 1 }, { act: 'picked', count: 1 }]);
  // The shots he acted on, first those he pointed at, and apart from them those it would catch.
  assert.deepEqual(one.acted.map((s) => [s.act, s.version, s.shot]), [['kept_shot', v.o1, 1], ['kept_shot', v.o1, 2], ['asked_back', v.o1, 2], ['locked_part', v.m2, 1], ['locked_part', v.m2, 2]]);
  assert.deepEqual(one.shots.map((s) => [s.version, s.shot]), [[v.o2, 2], [v.o2, 3], [v.o2, 4], [v.o2, 5]]);
});

test('he takes it, the versions after it are measured, and the count shows it', async () => {
  const token = id.lane;
  await m.owned('rule', { suggestion: id.y, level: 'work' });
  const rule = (await m.rules()).rules[0];
  id.q = rule.id;
  assert.deepEqual([rule.acts, rule.over_versions], [[{ act: 'kept_shot', count: 2 }, { act: 'asked_back', count: 1 }, { act: 'locked_part', count: 1 }, { act: 'picked', count: 1 }], { too_few: true, versions: 1, line: 'Too early to say: no part has 3 versions checked' }]);
  assert.deepEqual(rule.lengths, { shots: 3, shortest_s: 5, longest_s: 6 });
  let part = (await learning(token)).rules[0].parts.find((p) => p.part_name === 'Opening');
  assert.deepEqual([part.versions, part.shots, part.too_few, part.first], [1, [4], true, v.o2], 'the version he was looking at is the first');
  const line = async () => (await learning(token, `?rule=${id.q}`)).rules[0].parts.find((p) => p.part_name === 'Opening').line;
  assert.equal(await line(), `Opening: 4 shots in ${v.o2}, the only version measured against it: too few to say more.`);
  v.o3 = await m.version('Opening', 'Opening third', [['boat', 0, 6], ['pier', 0, 1], ['net', 0, 4], ['lamp', 0, 1]], { token, parent: v.o2 });
  const two = await learning(token);
  part = two.rules[0].parts.find((p) => p.part_name === 'Opening');
  assert.deepEqual([part.shots, part.too_few], [[4, 2], true], 'two versions are no trend');
  assert.match(await line(), /2 versions, too few to say more\.$/);
  assert.match(two.line, /for 1 of them there are too few versions to say more than what each was/);
  assert.deepEqual((await m.rules()).rules[0].over_versions, { too_few: true, versions: 2, line: two.rules[0].line }, 'the same words on the page and in the read');
  v.o4 = await m.version('Opening', 'Opening fourth', [['boat', 0, 6], ['gull', 0, 5], ['net', 0, 4], ['lamp', 0, 1]], { token, parent: v.o3 });
  const r = await learning(token);
  part = r.rules[0].parts.find((p) => p.part_name === 'Opening');
  assert.deepEqual([part.versions, part.shots, part.first, part.newest, part.too_few], [3, [4, 2, 1], v.o2, v.o4, undefined]);
  const says = 'Opening: 4 shots in the first version, 1 in the newest';
  assert.deepEqual([await line(), r.rules[0].line], [says, says]);
  assert.deepEqual((await m.rules()).rules[0].over_versions, { of: 'shots', then: 4, now: 1, parts: 1, part_name: 'Opening', versions: 3, line: says }, 'the parts with one version are not in it');
  // One rule, each version of it.
  const one = await learning(token, `?rule=${id.q}`);
  assert.deepEqual(one.rules[0].parts.find((p) => p.part_name === 'Opening').points.map((p) => [p.version, p.label, p.shots, p.of]), [[v.o2, 'Opening quick', 4, 5], [v.o3, 'Opening third', 2, 4], [v.o4, 'Opening fourth', 1, 4]]);
  assert.equal(one.notes_again, undefined);
  assert.equal((await m.raw(token, `cut0://learning/${FILM}?rule=q999999`)).status, 404);
  assert.equal((await m.raw(token, `cut0://learning/${FILM}?part=x`)).status, 422);
  assert.doesNotMatch(JSON.stringify(r), /better|worse|improv|score(?!\.)/i);
  // Another rule taken since measures the newest versions again: no version counts twice for it.
  const other = (await m.owned('rule', { text: 'No shot longer than 20 s', level: 'work' })).ref;
  part = (await learning(token)).rules.find((x) => x.check === id.q).parts.find((p) => p.part_name === 'Opening');
  assert.deepEqual([part.versions, part.shots], [3, [4, 2, 1]]);
  await m.owned('rule', { rule: other, drop: true });
  // Another reach with the same numbers is the same rule: its count goes on.
  await m.owned('rule', { rule: id.q, level: 'person' });
  id.wide = (await m.rules()).rules[0].id;
  assert.notEqual(id.wide, id.q);
  const wide = (await learning(token)).rules[0];
  assert.deepEqual([wide.level, wide.parts.find((p) => p.part_name === 'Opening').shots], ['person', [4, 2, 1]]);
});

test('an agent on another film sees none of it, and the rule he made for all his work alone', async () => {
  const there = await m.bound('lane-orchard', OTHER);
  for (const uri of [`cut0://acts/${FILM}`, `cut0://learning/${FILM}`]) {
    const r = await m.raw(there, uri);
    assert.equal(r.status, 404, r.text);
    assert.match(r.text, /does not exist/);
    assert.doesNotMatch(r.text, /Opening|Market|shot/);
  }
  const run = m.d.store.mintToken(DAEMON, { lane: 'run-7002', scopes: ['read', 'propose'], budget: { project: OTHER, calls_per_minute: 600 } }).token;
  assert.equal((await m.raw(run, `cut0://learning/${FILM}`)).status, 404);
  const texts = [];
  for (const token of [there, run]) for (const uri of [`cut0://acts/${OTHER}`, `cut0://learning/${OTHER}`, `cut0://levels/${OTHER}`, `cut0://checks/${OTHER}`, `cut0://md/${OTHER}/brief`]) {
    const r = await m.raw(token, uri);
    assert.equal(r.status, 200, `${uri} ${r.text}`);
    for (const x of [...id.acts, ...Object.values(v)]) assert.doesNotMatch(r.text, new RegExp(`"${x}"`), `${uri} names ${x}`);
    assert.doesNotMatch(r.text, /Opening (slow|quick|third|fourth)|Market (quick|held)|what he keeps is held/, uri);
    texts.push(r.text);
  }
  assert.match(texts[1], /"says":"shots 3 s or longer"/);
  assert.match(texts[1], /No version of this film was measured against it yet\./);
  // This film's acts cannot be cited for the other.
  for (const token of [there, run]) {
    const r = await m.suggest({ measure: 'motion.held', max: 0, acts: id.acts }, { token, project: OTHER });
    assert.ok(r.status >= 400, r.text);
    assert.doesNotMatch(r.text, /Opening|Market|kept|picked/);
  }
  const anyone = await m.suggest({ measure: 'motion.held', max: 0, acts: id.acts }, { project: OTHER });
  assert.match(anyone.json.problems[0].fix, /^"\w+", .* are no acts of the owner's that stand on this film/);
});

test('versions the owner keeps to himself are left out of an agent\'s count', async () => {
  const token = id.lane;
  await m.version('Opening', 'Opening private', [['boat', 0, 1], ['gull', 0, 1]], { token, parent: v.o4, class: 'P' });
  const r = await learning(token);
  assert.deepEqual([r.rules[0].parts.find((p) => p.part_name === 'Opening').shots, r.left_out], [[4, 2, 1], true]);
  assert.match(r.line, /Something was left out: it rests on what the owner does not share\.$/);
  assert.doesNotMatch(JSON.stringify(r), /private/);
  const mine = await own();
  assert.deepEqual([mine.rules.find((x) => x.check === id.wide).parts.find((p) => p.part_name === 'Opening').shots, mine.rules[0].series.length > 0], [[4, 2, 1, 2], true]);
});

test('a note he gave more than once: how often, when, and how often since a rule for it stood', async () => {
  const token = id.lane;
  const say = (text, extra = {}) => m.owned('precedent', { kind: 'correction', topics: ['pace'], text, ...extra });
  await say('no shots shorter than 2 s here');
  assert.deepEqual((await learning(token)).notes_again, [], 'once is once');
  await m.owned('words', { text: 'again, never shots shorter than 2 s' });
  await m.owned('precedent', { kind: 'rejection', topics: ['song'], text: 'not this brass song' });
  await m.owned('precedent', { kind: 'rejection', topics: ['song'], text: 'the brass song is back' });
  await m.owned('verdict', { target: v.o3, verdict: 'revise', note: 'where is the gull gone' });
  await m.owned('verdict', { target: v.o4, verdict: 'revise', note: 'Where is the gull gone?' });
  await m.owned('words', { text: 'yes' });
  await m.owned('words', { text: 'yes' });
  const { notes_again: n } = await learning(token);
  assert.deepEqual(n.map((x) => [x.same, x.times, x.when.length, x.words]).sort(), [['measure', 2, 2, 'again, never shots shorter than 2 s'], ['topic', 2, 2, 'the brass song is back'], ['words', 2, 2, 'Where is the gull gone?']]);
  const shots = n.find((x) => x.same === 'measure');
  assert.deepEqual([shots.measure, shots.rule, shots.since_the_rule], ['shot.length', id.wide, 2]);
  assert.ok(shots.when.every((t) => !Number.isNaN(Date.parse(t))) && shots.when[0] <= shots.when[1]);
  // Words he keeps to himself are counted for him alone.
  await say('no shots shorter than 2 s, for my mother', { class: 'P' });
  const r = await learning(token);
  assert.equal(r.notes_again.find((x) => x.same === 'measure').times, 2);
  assert.doesNotMatch(JSON.stringify(r), /my mother/);
  assert.equal((await own()).notes_again.find((x) => x.same === 'measure').times, 3);
  // Putting a rule in other words is not saying it again.
  const t = (await ownerPost(m.d, 'rule', { project: FILM, text: 'End every part on water', level: 'work' })).json;
  await m.owned('rule', { rule: t.ref, text: 'End every part on the water' });
  assert.equal((await own()).notes_again.length, 3);
});
