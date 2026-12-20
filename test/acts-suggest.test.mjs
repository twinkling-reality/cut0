// An agent suggests a rule that cites what the owner did (src/learning.mjs actsCited, sameActs): at
// least three acts of his on that film that stand. He decides; what he dropped does not come back on
// the same acts, whatever it says. Every film, clip, version and word here is made up.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { madeActs, FILM, OTHER } from './acts-made.mjs';
import { tmpDir, tool } from './helpers.mjs';

let m;
const v = {};
const kept = [];
const id = {};
before(async () => {
  m = await madeActs('acts-suggest');
  v.a = await m.version('Opening', 'Opening long', [['boat', 0, 5], ['gull', 2, 8], ['net', 0, 1], ['rope', 1, 6], ['lamp', 0, 7], ['crab', 3, 9], ['tide', 0, 6], ['pier', 4, 10]]);
  for (const shot of [1, 2, 4, 5, 6, 7, 8]) kept.push((await m.owned('keep', { version: v.a, shot })).ref);
});
after(async () => { await m?.stop(); });
const problem = async (body, opts) => { const r = await m.suggest(body, opts); assert.equal(r.status, 422, r.text); return r.json.problems; };
const made = async (body, opts) => m.ok(await m.suggest(body, opts), 201).records.check_proposals[0];
const drop = (y) => m.owned('rule', { suggestion: y, drop: true });
const rows = () => m.d.store.db.prepare("SELECT id, status FROM level_records WHERE kind = 'check_proposal' ORDER BY event").all();

test('a suggestion rests on at least three acts that are his, on that film, and stand', async () => {
  const want = { measure: 'shot.length', min: 4 };
  assert.match((await problem(want))[0].fix, /or acts: the ids of at least three things he did/);
  for (const acts of [kept.slice(0, 2), [kept[0], kept[0], kept[1]], []]) assert.match((await problem({ ...want, acts }))[0].fix, /names 3 to 50 different things/);
  assert.match((await problem({ ...want, acts: 'q1' }))[0].fix, /a list of the ids/);
  const not = async (x) => {
    const [p] = await problem({ ...want, acts: [kept[0], kept[1], x] });
    assert.deepEqual([p.field, p.fix.replace(JSON.stringify(x), '_')], ['check_proposals[0].acts', `_ is no act of the owner's that stands on this film: read cut0://acts/${FILM} for the ones that do.`]);
  };
  await not('q999999');
  await not('mood');
  // A version, a setting, a scene: records, and no acts of his that count here.
  await not(v.a);
  await not(m.S[FILM].Opening);
  // Let go: an act no more.
  const gone = (await m.owned('keep', { asset: m.C[FILM].boat, in: 10, out: 12 })).ref;
  await m.owned('keep', { let_go: gone });
  await not(gone);
  // A range of a clip that no version plays.
  const loose = (await m.owned('keep', { asset: m.C[FILM].tide, in: 20, out: 26 })).ref;
  await not(loose);
  await m.owned('keep', { let_go: loose });
  // His, on another film.
  const b = await m.version('Opening', 'Gate', [['boat', 0, 5]], { project: OTHER });
  const there = (await m.owned('keep', { version: b, shot: 1 }, OTHER)).ref;
  await not(there);
  // One he keeps to himself reads as one there is not.
  await m.owned('asset_label', { asset: m.C[FILM].rope, label: 'My brother' });
  await not((await m.board(`/api/board/acts?project=${FILM}&kind=corrected_label`)).acts[0].id);
  // A pick an agent passed on is not his act.
  const d = m.ok(await tool(m.d, m.agent, 'propose', { project: FILM, decisions: [{ choice: 'light', question: 'Which light?', options: [{ id: 'o1', label: 'Low sun' }, { id: 'o2', label: 'Lamp' }] }] }), 201).records.decisions[0];
  const relayed = await tool(m.d, m.d.leadToken, 'relay', { project: FILM, precedent: { kind: 'pick', decision: d, pick: 'o1', text: 'the low sun', words_kind: 'verbatim', source: [{ file: 'notes.md', quote: 'the low sun' }] } });
  if (relayed.status < 300) await not(relayed.json.id);
  assert.deepEqual(rows(), [], 'nothing was written');
  assert.match((await problem({ ...want, acts: kept.slice(0, 3), said: 'his notes' }))[0].fix, /said goes with a quote/);
});

test('it is a suggestion and nothing more: he sees what it rests on, and only he makes it a rule', async () => {
  id.y = await made({ measure: 'shot.length', min: 4, acts: kept.slice(0, 4), why: 'he lets a shot breathe' });
  const before_ = await m.rules();
  assert.deepEqual([before_.rules, before_.suggested.length], [[], 1]);
  const s = before_.suggested[0];
  assert.deepEqual([s.id, s.quote, s.acts, s.why], [id.y, null, [{ act: 'kept_shot', count: 4 }], 'he lets a shot breathe']);
  const acts = (await m.acts()).acts;
  assert.ok(acts.every((a) => a.act !== 'dropped_suggestion'));
  // An agent cannot answer it for him.
  assert.ok((await tool(m.d, m.agent, 'propose', { project: FILM, checks: [{ proposal: id.y }] })).status >= 400);
  // Words and acts together.
  await m.owned('words', { text: 'nothing endless please' });
  const both = await made({ measure: 'shot.length', max: 8, quote: 'nothing endless please', said: 'his notes', why: 'a little over what he keeps', acts: [kept[4], kept[5], kept[6]] });
  const t = (await m.rules()).suggested.find((x) => x.id === both);
  assert.deepEqual([t.quote, t.acts], ['nothing endless please', [{ act: 'kept_shot', count: 3 }]]);
  await drop(both);
});

test('a rule for a length says how long the shots it rests on are, to him and to agents, and one outside them says why', async () => {
  // The four he kept are 5, 6, 5 and 7 s. The one that waits holds 4.
  const s = (await m.rules()).suggested.find((x) => x.id === id.y);
  assert.deepEqual(s.lengths, { shots: 4, shortest_s: 5, longest_s: 7 });
  const seen = m.ok(await m.raw(m.agent, `cut0://levels/${FILM}`)).check_proposals.find((x) => x.id === id.y);
  assert.deepEqual([seen.acts, seen.lengths], [kept.slice(0, 4), s.lengths]);
  assert.deepEqual((await m.acts()).kept_lengths, { shots: 7, shortest_s: 5, longest_s: 7 });
  assert.equal((await m.acts('?kind=picked')).kept_lengths, undefined);
  const n = await madeActs('acts-lengths');
  try {
    const b = await n.version('Opening', 'Opening long', [['boat', 0, 5], ['gull', 2, 8], ['net', 0, 4.5], ['lamp', 0, 5], ['crab', 2, 8], ['tide', 0, 4.5]]);
    const all = [];
    for (const shot of [1, 2, 3, 4, 5, 6]) all.push((await n.owned('keep', { version: b, shot })).ref);
    const acts = all.slice(0, 3);
    const no = async (x) => { const r = await n.suggest({ measure: 'shot.length', acts, ...x }); assert.equal(r.status, 422, r.text); return r.json.problems; };
    const [p] = await no({ min: 2.8 });
    assert.deepEqual([p.field, p.fix], ['check_proposals[0].why', 'min 2.8 is outside what he did: the shots this cites run 4.5 to 6 s. Say in why where the number comes from, or give one from those shots.']);
    assert.equal((await no({ min: 2.8, why: '  ' }))[0].field, 'check_proposals[0].why');
    assert.match((await no({ min: 1, max: 9 }))[0].fix, /^min 1 and max 9 are outside what he did/);
    // The shortest and the longest of them are his own; a number beyond them goes through with its reason.
    n.ok(await n.suggest({ measure: 'shot.length', min: 4.5, max: 6, acts }), 201);
    n.ok(await n.suggest({ measure: 'shot.length', min: 2.8, acts: all.slice(3), why: '2.8 is half a beat under the shortest' }), 201);
    // No length, nothing to say why of.
    n.ok(await n.suggest({ measure: 'person.run', max: 4, acts }), 201);
    assert.equal((await n.rules()).suggested.find((x) => x.checked[0].measure === 'person.run').lengths, undefined);
  } finally { await n.stop(); }
});

test('while it waits, the same acts make no second one', async () => {
  const [p] = await problem({ measure: 'shot.length', min: 3, acts: kept.slice(0, 4), quote: 'let it breathe', said: 'a chat' });
  assert.equal(p.field, 'check_proposals[0].acts');
  assert.match(p.fix, new RegExp(`^${id.y} rests on the same acts and is open: wait for the owner\\.`));
});

test('what he dropped is refused on the same acts, whatever its words and numbers, and comes back with three new ones', async () => {
  await drop(id.y);
  const again = async (acts, extra = {}) => (await problem({ measure: 'shot.length', min: 2.5, why: 'as before', acts, ...extra })).find((p) => /\.acts$/.test(p.field)).fix;
  assert.match(await again(kept.slice(0, 4)), new RegExp(`the owner dropped ${id.y}, which rests on the same acts: it is not offered again in other words or numbers`));
  assert.match(await again(kept.slice(0, 4), { quote: 'quite other words of mine', said: 'a chat' }), /rests on the same acts/, 'other words do not carry it');
  assert.match(await again(kept.slice(1, 4)), /rests on the same acts/, 'fewer of them');
  // Two acts he did since are too few; the acts of both he dropped count as used.
  const now = await m.version('Market', 'Market long', [['boat', 12, 18], ['gull', 12, 19], ['net', 12, 20]]);
  const fresh = [];
  for (const shot of [1, 2]) fresh.push((await m.owned('keep', { version: now, shot })).ref);
  assert.match(await again([...kept, ...fresh]), /rests on the same acts/);
  fresh.push((await m.owned('keep', { version: now, shot: 3 })).ref);
  const y = await made({ measure: 'shot.length', min: 2.5, why: 'under the shortest', acts: [kept[0], ...fresh] });
  assert.ok(y, 'three he did since say so');
  // Another thing from the same acts is not the same thing.
  assert.ok(await made({ measure: 'motion.held', max: 0, acts: fresh }));
  // He takes the drop back: it waits again.
  await m.owned('rule', { take_back: id.y });
  assert.ok((await m.rules()).suggested.some((s) => s.id === id.y));
  await drop(id.y);
  id.fresh = fresh;
  id.y2 = y;
});

test('a kept shot counts while the film or a version holds it: the film plays what he picked, whatever its file is now', async () => {
  const folder = path.join(tmpDir('acts-saved'), 'cuts');
  fs.mkdirSync(folder);
  const n = await madeActs('acts-held');
  try {
    const save = async (file, clips) => {
      let from = 0;
      const shots = clips.map(([name, a, b], i) => { const x = { num: String(i + 1), rec: [from, from + (b - a) * 25], media: `${name}.mov`, in: a, out: b, what: 'made up', why: 'made up' }; from = x.rec[1]; return x; });
      fs.writeFileSync(path.join(folder, `${file}.json`), JSON.stringify({ fps: 25, shots }));
      n.d.workFolders.tick(); await n.d.workFolders.idle(); n.d.workFolders.tick();
    };
    await n.owned('work_folder', { project: FILM, folder, on: true });
    const was = [['boat', 2, 7], ['gull', 2, 8], ['net', 2, 6], ['crab', 2, 9]];
    await save('market-v0', [['pier', 2, 5]]);
    await save('market-v1', was);
    const branch = n.d.workFolders.status().versions.find((x) => x.file === 'market-v1.json').branch;
    const ids = [];
    for (const shot of [1, 2, 3, 4]) ids.push((await n.owned('keep', { version: branch, shot })).ref);
    await n.owned('story_pick', { choice: `versions:${n.d.store.getBranch(branch).scene}`, option: branch });
    const y = n.ok(await n.suggest({ measure: 'shot.length', min: 4, acts: ids.slice(0, 3) }), 201).records.check_proposals[0];
    const count = async () => (await n.rules()).suggested.find((s) => s.id === y)?.acts ?? null;
    // Its file loses two of them: the film plays the shots he picked.
    await save('market-v1', [['boat', 2, 7], ['lamp', 2, 8], ['rope', 2, 6], ['crab', 2, 9]]);
    assert.deepEqual(await count(), [{ act: 'kept_shot', count: 3 }]);
    assert.deepEqual((await n.acts('?kind=kept_shot')).acts.map((a) => a.held), [undefined, undefined, undefined, undefined]);
    // He picks it as its file is now: no version and no film holds those two.
    await n.owned('story_pick', { choice: `versions:${n.d.store.getBranch(branch).scene}`, option: branch });
    assert.equal(await count(), null, 'one of three is too few to ask him');
    const now = (await n.acts('?kind=kept_shot')).acts;
    assert.deepEqual(ids.map((x) => now.find((a) => a.id === x).held), [undefined, false, false, undefined]);
    const r = await n.suggest({ measure: 'shot.length', min: 3, acts: ids });
    assert.deepEqual([r.status, r.json.problems[0].fix], [422, `"${ids[1]}", "${ids[2]}" are no acts of the owner's that stand on this film: read cut0://acts/${FILM} for the ones that do.`]);
    // The version comes back to them: they count again.
    await save('market-v1', was);
    assert.deepEqual(await count(), [{ act: 'kept_shot', count: 3 }]);
  } finally { await n.stop(); }
});

test('a suggestion waits only while three of its acts stand', async () => {
  const waits = async () => (await m.rules()).suggested.find((s) => s.id === id.y2) ?? null;
  assert.deepEqual((await waits()).acts, [{ act: 'kept_shot', count: 4 }]);
  await m.owned('keep', { let_go: id.fresh[0] });
  assert.deepEqual((await waits()).acts, [{ act: 'kept_shot', count: 3 }], 'the one he let go counts no more');
  await m.owned('keep', { let_go: id.fresh[1] });
  assert.equal(await waits(), null, 'two are too few to ask him');
  assert.equal((await m.refused('rule', { suggestion: id.y2, level: 'work' })).problems[0].field, 'suggestion');
});

test('what he took is his rule with the acts it came from, for this film\'s agents alone', async () => {
  const now = await m.version('Evening', 'Evening long', [['lamp', 12, 18], ['crab', 12, 19], ['tide', 12, 20]]);
  const acts = [];
  for (const shot of [1, 2, 3]) acts.push((await m.owned('keep', { version: now, shot })).ref);
  const y = await made({ measure: 'shot.length', min: 2, why: 'under the shortest', acts });
  await m.owned('rule', { suggestion: y, level: 'person' });
  const read = async (project) => m.ok(await m.raw(m.agent, `cut0://checks/${project}`)).checks;
  const [q] = await read(FILM);
  assert.deepEqual([q.proposal, q.acts, q.quote, q.level], [y, acts, undefined, 'person']);
  assert.match((await problem({ measure: 'shot.length', min: 3, acts }))[0].fix, new RegExp(`the owner took ${y}, which rests on the same acts`));
  // The rule crosses, and nothing it rests on does.
  const there = await m.bound('lane-orchard', OTHER);
  for (const uri of [`cut0://levels/${OTHER}`, `cut0://checks/${OTHER}`, `cut0://acts/${OTHER}`, `cut0://md/${OTHER}/brief`]) {
    const r = await m.raw(there, uri);
    assert.equal(r.status, 200, r.text);
    for (const a of acts) assert.doesNotMatch(r.text, new RegExp(`"${a}"`), uri);
    assert.doesNotMatch(r.text, /Evening long|Opening long/, uri);
  }
  assert.match((await m.raw(there, `cut0://levels/${OTHER}`)).text, /shots 2 s or longer/, 'the rule he made for all his work is there');
  const r = await m.suggest({ measure: 'shot.length', min: 5, acts: kept.slice(0, 3) }, { token: there, project: OTHER });
  assert.ok([403, 422].includes(r.status), r.text);
  assert.doesNotMatch(r.text, /Opening|kept|gull/);
});

test('a lane told no of an act it may not have gets the same words as for one there is not', async () => {
  const lane = await m.bound('lane-lantern', FILM);
  const secret = (await m.board(`/api/board/acts?project=${FILM}&kind=corrected_label`)).acts[0].id;
  const say = async (x) => (await m.suggest({ measure: 'motion.held', max: 3, acts: [kept[0], kept[1], x] }, { token: lane })).text.replaceAll(x, 'x');
  assert.equal(await say(secret), await say('e99999999'));
});
