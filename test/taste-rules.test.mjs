// The taste read answers from records: the owner's checks of the six taste measures at a level,
// and lanes' proposals of them, never rules in the code. Made-up film only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startTestDaemon, boardGet, ownerPost, mint, tool } from './helpers.mjs';
import { DAEMON, extractorActor } from '../src/store.mjs';
import { MEASURES, TASTE_MEASURES } from '../src/learning.mjs';
import { MADE_RULES, SAID, suggestMade } from './taste-made.mjs';

function vec(seed, dim = 128) {
  const arr = new Float32Array(dim);
  let sum = 0;
  for (let i = 0; i < dim; i++) {
    arr[i] = Math.sin((seed + 1) * (i + 1) * 0.41) + Math.cos((seed + 5) * (i + 2) * 0.17);
    sum += arr[i] * arr[i];
  }
  for (let i = 0; i < dim; i++) arr[i] /= Math.sqrt(sum);
  return Buffer.from(arr.buffer).toString('base64');
}

let d;
let lane;
const t = {};
const versions = {};
const taste = async (project) => {
  const r = await boardGet(d, `/api/board/taste?project=${project}&version=${versions[project]}`);
  assert.equal(r.status, 200, r.text);
  return r.json;
};
const owned = async (body, what = 'check') => {
  const r = await ownerPost(d, what, body);
  assert.equal(r.status, 201, r.text);
  return r.json.ref;
};
const kinds = (r) => [...new Set(r.warnings.map((w) => w.rule))].sort();

// A made-up film in one work: a song with a drop, one person in three shots in a row (one posed, one
// a 4 s hold), three empty views of one place, and a recurring person never in the cut.
async function madeFilm(project, n) {
  const store = d.store;
  store.createProject(DAEMON, { id: project, title: project.toUpperCase() });
  assert.equal((await ownerPost(d, 'setting', { project, name: 'vision.faces', value: true })).status, 201);
  const probe = extractorActor('probe', 'ffprobe', 'test');
  const id = (k) => `a00000000000${n}${k}`.padEnd(17, '0').slice(0, 17);
  const song = id('90');
  const clips = [1, 2, 3, 4, 5, 6].map((k) => id(`9${k}`));
  store.recordAsset(probe, project, { id: song, path: `/made/${project}/song.m4a`, type: 'audio', probe: { duration: 120, audio: 'aac' } });
  for (const c of clips) store.recordAsset(probe, project, { id: c, path: `/made/${project}/${c}.mov`, type: 'video', probe: { duration: 15, width: 1920, height: 1080, fps: 23.976, rate: '24000/1001', audio: 'aac' } });
  const rm = store.startRun(extractorActor('music', 'cut0-music', '1'), project, { asset: song });
  store.observe(rm, [
    { name: 'music.tempo', about: { asset: song }, value: { bpm: 120, meter: 4 } },
    { name: 'music.beats', about: { asset: song }, value: { beats: [0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5, 5.5, 6] } },
    { name: 'music.section', about: { asset: song, in: '0', out: '4' }, value: { n: 1, confidence: 1, level_db: -24 } },
    { name: 'music.section', about: { asset: song, in: '4', out: '30' }, value: { n: 2, confidence: 0.9, level_db: -11 } },
    { name: 'music.mark', about: { asset: song, in: '4', out: '4.5' }, value: { kind: 'drop', rise_db: 12, confidence: 0.9 } },
  ]);
  for (const [i, c] of clips.entries()) {
    const person = i < 3;
    const r = store.startRun(extractorActor('ex', 'test', '6'), project, { asset: c });
    store.observe(r, [
      { name: 'vision.faces', about: { asset: c }, value: { dims: 128, frames: [{ t: person ? 2 : 12, faces: [{ box: [0.3, 0.2, 0.2, 0.28], print_b64: vec(person ? 1 : 2), capture_quality: 0.9 }] }] } },
      { name: 'vision.frames', about: { asset: c }, value: { frames: [{ t: 2, faces: person ? 1 : 0, people: person ? 1 : 0 }] } },
      { name: 'vlm.shot', about: { asset: c, in: '0', out: '10' }, value: person ? { shot_description: i === 1 ? 'Baker posed, waving at the lens' : 'Baker carrying a tray', place_setting: 'Bakery kitchen' } : { shot_description: 'Empty shop with the lights on', place_setting: 'Shop front' } },
    ]);
  }
  assert.equal((await ownerPost(d, 'scene', { project, action: 'add', name: 'Intro' })).status, 201);
  const scene = (await boardGet(d, `/api/board/story?project=${project}`)).json.film.children[0].id;
  const br = await tool(d, lane, 'propose', {
    project,
    branches: [{ scene, label: 'Intro v1', rationale: 'made-up cut', ranges: [{ asset: clips[0], in: 1, out: 5 }, { asset: clips[1], in: 1, out: 4 }, { asset: clips[2], in: 1, out: 3 }, { asset: clips[3], in: 1, out: 3 }, { asset: clips[4], in: 1, out: 3 }, { asset: clips[5], in: 1, out: 3 }] },
      { scene, label: 'Intro alt', rationale: 'alt, for the light', ranges: [{ asset: clips[0], in: 5, out: 7 }] }],
  });
  assert.equal(br.status, 201, br.text);
  versions[project] = br.json.records.branches[0];
  assert.equal((await ownerPost(d, 'story_pick', { project, choice: `versions:${scene}`, option: versions[project] })).status, 201);
}

before(async () => {
  d = await startTestDaemon('taste-rules');
  lane = await mint(d, 'lane-taste', ['read', 'propose']);
  await madeFilm('w1', 1);
  await madeFilm('w2', 2);
  await owned({ id: 'bread', title: 'Bread channel' }, 'identity');
  await owned({ id: 'boats', title: 'Boat club' }, 'identity');
  await owned({ project: 'w1', identity: 'bread' }, 'place');
  await owned({ project: 'w2', identity: 'boats' }, 'place');
  t.w1 = await owned({ project: 'w1', kind: 'rule', topics: ['pace'], text: 'somebody else after every shot of the baker; no resting dough for its own sake' }, 'precedent');
});
after(async () => { await d?.stop(); });

test('the seven taste measures are general: named numbers and words, no rule of their own', () => {
  assert.deepEqual(TASTE_MEASURES, ['person.run', 'look.posed', 'hold.payoff', 'action.cut', 'scenery.reveal', 'person.introduced', 'word.cut']);
  for (const k of TASTE_MEASURES) {
    const m = MEASURES[k];
    assert.deepEqual(m.dflt, {}, `${k} holds no number of its own`);
    // A cut falls inside a word or it does not: that one has no number to name.
    assert.ok((m.need.length >= 1 || k === 'word.cut') && typeof m.find === 'function' && typeof m.says === 'function', k);
  }
  assert.deepEqual(MADE_RULES.map((p) => MEASURES[p.measure].taste).sort(), ['action_missing_setup_or_payoff', 'duplicate_scenery_reveal', 'long_hold_no_payoff', 'missing_group_introduction', 'person_streak', 'posed_smile_on_drop']);
});

test('with no rule and no proposal the read answers an empty list', async () => {
  const r = await taste('w1');
  assert.deepEqual([r.warnings, r.counts, r.rules, r.advisory_only, r.blocking], [[], {}, [], true, false]);
  assert.match(r.line, /no rule of the owner's and no suggestion/);
});

test('a person-level rule warns in two works; an identity rule stays in its identity', async () => {
  t.run = await owned({ project: 'w1', measure: 'person.run', max: 1, level: 'person', precedent: t.w1 });
  for (const p of ['w1', 'w2']) {
    const w = (await taste(p)).warnings.filter((x) => x.rule === 'person_streak');
    assert.equal(w.length, 1, `${p}: ${JSON.stringify(w)}`);
    assert.deepEqual([w[0].check, w[0].level, w[0].standing, w[0].condition, w[0].severity], [t.run, 'person', true, { max: 1 }, 'advisory']);
    for (const k of ['at_s', 'time', 'sentence', 'shot_index', 'detail']) assert.ok(k in w[0], k);
  }
  t.hold = await owned({ project: 'w1', measure: 'hold.payoff', max: 2.8, payoff_score: 60, level: 'identity', precedent: t.w1 });
  assert.equal((await taste('w1')).counts.long_hold_no_payoff, 2, 'the 4 s and the 3 s shot');
  assert.equal((await taste('w2')).counts.long_hold_no_payoff, undefined, 'a work of another identity');
  // The same rule with a looser number holds nothing here.
  const loose = await owned({ project: 'w2', measure: 'hold.payoff', max: 10, payoff_score: 60, precedent: (await owned({ project: 'w2', kind: 'rule', topics: ['pace'], text: 'long holds are fine here' }, 'precedent')) });
  assert.equal((await taste('w2')).counts.long_hold_no_payoff, undefined);
  await owned({ project: 'w2', retire: loose });
});

test('an override at work level with his reason silences a rule there and nowhere else; retiring it stops it', async () => {
  const v = await owned({ project: 'w1', rule: t.run, reason: 'this one is about one baker' }, 'override');
  assert.match(v, /^v\d+$/);
  assert.equal((await taste('w1')).counts.person_streak, undefined);
  assert.equal((await taste('w2')).counts.person_streak, 1);
  await owned({ project: 'w1', retire: t.run });
  assert.equal((await taste('w2')).counts.person_streak, undefined);
});

test('a lane suggests a rule; it shows as a suggestion and changes nothing; only the owner makes it one', async () => {
  const bad = await tool(d, lane, 'propose', { project: 'w1', check_proposals: [{ measure: 'look.posed', window_s: 6, words: ['posed'] }] });
  assert.equal(bad.status, 422);
  assert.match(bad.text, /quote/);
  assert.match(bad.text, /said/);
  const extra = await tool(d, lane, 'propose', { project: 'w1', check_proposals: [{ measure: 'look.posed', window_s: 6, words: ['posed'], quote: 'nobody waves at the lens while the trumpet plays', said: 'post p1', status: 'standing' }] });
  assert.equal(extra.status, 422, 'a lane cannot mark its own suggestion standing');
  const r = await tool(d, lane, 'propose', { project: 'w1', check_proposals: [{ measure: 'look.posed', window_s: 6, words: ['posed', 'waving at the lens'], quote: 'nobody waves at the lens while the trumpet plays', said: 'a made-up chat' }] });
  assert.equal(r.status, 201, r.text);
  t.posed = r.json.records.check_proposals[0];
  assert.match(t.posed, /^y\d+$/);
  assert.equal((await tool(d, lane, 'propose', { project: 'w1', check_proposals: [{ measure: 'look.posed', window_s: 6, words: ['posed', 'waving at the lens'], quote: 'x', said: 'y' }] })).status, 422, 'the same, open already');
  const read = await taste('w1');
  const w = read.warnings.find((x) => x.rule === 'posed_smile_on_drop');
  assert.deepEqual([w.proposal, w.standing, w.level, w.check], [t.posed, false, 'work', undefined]);
  assert.equal(read.rules.find((x) => x.proposal === t.posed).quote, 'nobody waves at the lens while the trumpet plays');
  assert.equal((await taste('w2')).counts.posed_smile_on_drop, undefined, 'a proposal is for its own work');
  const door = await tool(d, lane, 'read', { uri: `cut0://taste/w1/${versions.w1}` });
  assert.equal(door.status, 200, door.text);
  assert.ok(door.json.warnings.some((x) => x.proposal === t.posed));
  assert.equal(door.json.rules.find((x) => x.proposal === t.posed).quote, undefined, 'his quoted words stay on his board');
  assert.doesNotMatch(door.text, /\/made\//, 'no path');
  // A lane never writes a check, so it can never accept.
  assert.throws(() => d.store.append({ actor: 'lane-taste', type: 'agent', project: 'w1', ref: 'q999' }, 'check', { proposal: t.posed }));
  // The owner accepts it with another number, at work level by default.
  const q = await owned({ project: 'w1', proposal: t.posed, window_s: 4 });
  const after = await taste('w1');
  const a = after.warnings.find((x) => x.rule === 'posed_smile_on_drop');
  assert.deepEqual([a.check, a.standing, a.level, a.condition.window_s, a.proposal], [q, true, 'work', 4, undefined]);
  assert.equal(after.rules.filter((x) => x.measure === 'look.posed').length, 1, 'the proposal is closed');
  const again = await ownerPost(d, 'check', { project: 'w1', proposal: t.posed });
  assert.equal(again.status, 422);
  assert.match(again.text, /accepted already/);
});

test('a declined suggestion is not offered again; refusals say what to fix', async () => {
  const r = await tool(d, lane, 'propose', { project: 'w2', check_proposals: [{ measure: 'scenery.reveal', max: 2, quote: 'the empty shop twice at most', said: SAID }] });
  assert.equal(r.status, 201, r.text);
  const y = r.json.records.check_proposals[0];
  assert.equal((await taste('w2')).counts.duplicate_scenery_reveal, 1);
  await owned({ project: 'w2', decline: y, reason: 'three views of the empty shop is the point' });
  assert.equal((await taste('w2')).counts.duplicate_scenery_reveal, undefined);
  const back = await tool(d, lane, 'propose', { project: 'w2', check_proposals: [{ measure: 'scenery.reveal', max: 2, quote: 'the empty shop twice at most', said: SAID }] });
  assert.equal(back.status, 422);
  assert.match(back.json.problems[0].fix, /declined this as y\d+ \("three views of the empty shop is the point"\): it is not offered again\. Leave it, or propose a rule from new words of his\./);
  const other = await tool(d, lane, 'propose', { project: 'w2', check_proposals: [{ measure: 'scenery.reveal', max: 3, quote: 'the empty shop twice at most', said: SAID }] });
  assert.equal(other.status, 422, 'other numbers from the same words of his');
  assert.match(other.json.problems[0].fix, /rests on the same words \(y\d+\): it is not offered again/);
  assert.equal((await tool(d, lane, 'propose', { project: 'w2', check_proposals: [{ measure: 'scenery.reveal', max: 3, quote: 'three views of the empty shop is the point', said: 'why he declined it' }] })).status, 201, 'new words of his');
  const wrong = await tool(d, lane, 'propose', { project: 'w2', check_proposals: [{ measure: 'person.run', max: 1.5, quote: 'x', said: 'y' }] });
  assert.match(wrong.text, /max is a whole number from 1 to 100/);
  assert.match((await tool(d, lane, 'propose', { project: 'w2', check_proposals: [{ measure: 'look.posed', window_s: 6, quote: 'x', said: 'y' }] })).text, /needs words/);
  assert.match((await ownerPost(d, 'check', { project: 'w2', measure: 'person.run', max: 1, asset: 'a0000000000002910', precedent: t.w1 })).text, /does not exist in project w2|leave asset out/);
});

test('a lane\'s six suggestions are recorded once', async () => {
  d.store.createProject(DAEMON, { id: 'w3', title: 'W3' });
  const first = suggestMade(d.store, 'w3', 'lane-seed');
  assert.equal(first.ids.length, 6, JSON.stringify(first.refused));
  const rows = d.store.checkProposals('w3');
  assert.deepEqual(rows.map((x) => [x.author, x.said, x.status]), Array(6).fill(['lane-seed', SAID, 'open']));
  assert.equal(suggestMade(d.store, 'w3', 'lane-seed').refused.length, 6, 'open already');
  assert.equal(d.store.db.prepare("SELECT count(*) AS n FROM events WHERE project = 'w3' AND actor_type = 'owner'").get().n, 0, 'no owner record');
});
