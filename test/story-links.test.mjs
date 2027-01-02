// The links between moments across the whole footage (src/story-links.mjs), asked for as an agent asks. How many planted ones come back
// and at which rank among everyday things, what could come after a clip and what speaks against it, that nothing said or held back shows,
// that no two clips are held beside each other twice, and what the model on this Mac, a stand-in here, is asked and what is made of it.
import { numberOf } from '../src/clip-numbers.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { beforeLaid, seenBy } from '../src/before-laid.mjs';
import { checkShape } from '../src/door-filter.mjs';
import { relayBatchVerdicts } from '../src/door-tools/relay-verdicts.mjs';
import { createGraphDoor } from '../src/door-graph.mjs';
import { createLinks } from '../src/ingest/handlers/links.mjs';
import { leftToMark, markSome } from '../src/link-marks.mjs';
import { askOf, judgeSome, leftToJudge, verdictFrom } from '../src/link-words.mjs';
import { againstOut } from '../src/read-budget.mjs';
import { DAEMON, agentActor } from '../src/store.mjs';
import { OWNER_READER } from '../src/footage/common.mjs';
import { kindOf, lastSet } from '../src/links-kept.mjs';
import { joinsOf, linksOf } from '../src/story-links.mjs';
import { mint, ownerPost, startTestDaemon, tool, waitFor } from './helpers.mjs';
import { madeClip } from './moments-made.mjs';
import { dayAt, heldAgainst, madeSaid, madeYear, picture } from './story-links-made.mjs';
import { SETS } from './story-links-others.mjs';

let d; let token; let year; const others = [];
before(async () => {
  d = await startTestDaemon('story-links', { workFolders: false, claudeCode: false, fcpWatch: false }); const { store } = d;
  year = madeYear(store, 'year'); others.push(madeSaid(store, 'other0', SETS[0], { first: 5000 }), madeSaid(store, 'other1', SETS[1], { first: 6000 })); await ownerPost(d, 'setting', { project: 'year', name: 'vision.faces', value: true }); token = await mint(d, 'cutter', ['read']);
});
after(() => d?.stop());
const read = async (uri, status = 200) => { const r = await tool(d, token, 'read', { uri }); assert.equal(r.status, status, `${uri}: ${r.text.slice(0, 500)}`); return r.json; };
// On a busy Mac a newer set takes longer than an answer waits for it.
const settledRead = (uri) => waitFor(async () => { const x = await read(uri); return x.links && !x.made && x; }, { timeoutMs: 90000 });
const share = (project, value) => ownerPost(d, 'setting', { project, name: 'share.speech', value });
const plant = (name) => year.plants.find((p) => p.name === name);

test('without the words shared nothing said is told, nor that there is any', async () => {
  const r = await read('cut0://links/year?limit=60'); assert.match(r.words, /share\.speech/); assert.doesNotMatch(JSON.stringify(r), /"said"|padlock|paddle|trapeze\.|"joke"|"answer"/); assert.ok(r.links.some((l) => l.kind === 'back'), 'what somebody wrote is told');
});

test('the clips are held beside each other once, in the background, after somebody asked', async () => {
  await waitFor(async () => !(await read('cut0://links/year')).pictures, { timeoutMs: 60000 });
  const jobs = d.store.db.prepare("SELECT status FROM jobs WHERE project = 'year' AND kind = 'links'").all(); assert.deepEqual(jobs.map((j) => j.status), ['done'], 'one step for all of it'); assert.deepEqual(await markSome(d.store, 'year'), { clips: 0, compared: 0, left: 0, of: 79 }, 'and nothing twice');
});

test('the planted links stand among the first, over 52 clips of everyday things', async (t) => {
  await share('year', true); const r = await settledRead('cut0://links/year?limit=60'); const h = heldAgainst(year.plants, r.links); for (const x of h.ranks) t.diagnostic(`${x.kind}, ${x.name}: rank ${x.rank}`); t.diagnostic(`${h.found} of ${year.plants.length} found of ${r.total} links, ${h.wrong.length} of the first ten not planted`);
  assert.equal(h.found, year.plants.length, JSON.stringify(h.ranks.filter((x) => !x.rank))); assert.ok(h.ranks.every((x) => x.rank <= 16)); assert.ok(h.ranks.filter((x) => x.rank <= 8).length >= 7); assert.ok(h.wrong.length <= 3, JSON.stringify(h.wrong)); assert.doesNotMatch(JSON.stringify(r.links.map((l) => l.why)), /"(crowd|table|water|dog|people|car|street)"/);
  for (const l of r.links) { for (const e of [l.from, l.to]) assert.ok(e.asset && e.in_s >= 0 && e.out_s > e.in_s, JSON.stringify(l)); assert.ok(l.why.endsWith('.') && l.known.length && l.sure > 0 && l.sure < 1); }
  assert.ok((await read('cut0://links/year?kind=movement')).links.every((l) => l.kind === 'movement')); assert.match((await read('cut0://links/year?kind=love', 422)).problems[0].fix, /cause, joke/);
});

test('sets written by somebody who did not know the rules: what words alone find, and what is put before the model', async (t) => {
  // What is told of so few clips is told where it holds: fewer than half of the ten, and hardly one that somebody would not follow.
  for (const [i, [found, asked]] of [[1, 6], [0, 5]].entries()) {
    const p = `other${i}`; await share(p, true); const h = heldAgainst(others[i], (await settledRead(`cut0://links/${p}?limit=60`)).links); t.diagnostic(`${p}: ${h.found} of 10 found, ${h.joined} joined, ${h.wrong.length} of the first ten not planted`); assert.ok(h.found >= found);
    // The stand-in knows the answers: what it finds is what a model that is never wrong would.
    const texts = (c) => [...(c.said ?? []).map((x) => x[2]), ...(c.seen ? [c.seen[0]] : [])].map((x) => x.slice(0, 40)); const known = SETS[i].plants.map((x) => [texts(SETS[i].clips[x.from]), texts(SETS[i].clips[x.to]), x.kind]); const reader = createGraphDoor({ store: d.store }).reader();
    const ask = async ({ prompt }) => { const [, first, second] = /FIRST: (.*)\nSECOND: (.*)\n/.exec(prompt); return JSON.stringify({ kind: known.find(([a, b]) => a.some((x) => first.includes(x)) && b.some((x) => second.includes(x)))?.[2] ?? 'none', why: 'One is of the other.' }); };
    const r = await judgeSome(d.store, p, reader, { ask }); assert.ok(r.asked <= 65, 'at most two pairs a clip'); assert.deepEqual([r.left, leftToJudge(d.store, p, reader).length], [0, 0], 'and none is asked twice');
    const with_ = heldAgainst(others[i], (await settledRead(`cut0://links/${p}?limit=60`)).links); t.diagnostic(`${p}: ${r.asked} pairs asked about, ${with_.found} of 10 found with a model that is never wrong`); assert.ok(with_.found >= asked);
  }
});

test('what could come after a second, and what set it up, each with seconds and why', async () => {
  const pan = plant('the frying pan'); const next = await read(`cut0://links/year?asset=${pan.from[0]}&t=3`); const [x] = next.next; assert.equal(x.asset, pan.to); assert.ok(x.in_s <= 5 && x.out_s >= 5); assert.match(x.why, /31 days later/); assert.ok(x.here[0] <= 3.1 && x.here[1] > 3); assert.deepEqual(next.before, []);
  assert.deepEqual((await read(`cut0://links/year?asset=#${numberOf(d.store, 'year', pan.from[0])}&t=3`)).next, next.next, 'by the number of the clip too');
  const back = await read(`cut0://links/year?asset=${pan.to}&t=5`); assert.equal(back.before[0].asset, pan.from[0]); assert.match(back.before[0].said, /frying pan/); assert.ok(!back.next.some((y) => y.asset === pan.from[0]), 'what it led to does not come before it');
  const gnome = plant('the gnome'); const off = await read(`cut0://links/year?asset=${gnome.from[0]}&t=11.5`); assert.ok(!off.next.some((y) => y.asset === gnome.to)); assert.ok(off.elsewhere_in_clip.next >= 1);
  const end = await read(`cut0://links/year?asset=${plant('missing for a while').to}`); const kinds = end.before.concat(end.next).map((y) => y.kind); assert.ok(kinds.includes('missing')); await read('cut0://links/year?asset=a0000000000000000', 404);
});

test('what is in the cut, turned down or held back is told or kept to itself', async () => {
  const { store } = d; const gnome = plant('the gnome'); const swoop = plant('the same swoop'); const uri = (p) => `cut0://links/year?asset=${p.from[0]}`; const to = async (p) => (await read(uri(p))).next.find((x) => x.asset === p.to); assert.equal((await to(gnome)).against, undefined);
  const v = store.addBranch(agentActor('lane-a'), 'year', { scene: 'Opening', label: 'Opening v1', why: 'Made up', ranges: [{ asset: gnome.to, in: '4', out: '8' }] }).id; await ownerPost(d, 'story_pick', { project: 'year', choice: `versions:${store.getBranch(v).scene}`, option: v });
  assert.match((await to(gnome)).against.join(), /in the cut already \(4 to 8 s\)/); relayBatchVerdicts({ store, voice: { actor: 'relayed', type: 'agent', relayed_by: 'lead' }, project: 'year', verdicts: [{ clip: swoop.to, in: 4, out: 9, verdict: 'no', text: 'not that one', words_kind: 'verbatim' }], checkShape }); assert.match((await to(swoop)).against.join(), /they said no to it before/);
  await ownerPost(d, 'hold', { asset: gnome.to, hold: true }); assert.equal(await to(gnome), undefined); assert.doesNotMatch(JSON.stringify(await read('cut0://links/year?limit=60')), new RegExp(gnome.to)); await read(`cut0://links/year?asset=${gnome.to}`, 404);
});

test('two shots laid one after the other are asked about, a cause only the right way round', () => {
  const joins = joinsOf(d.store, 'year', createGraphDoor({ store: d.store }).reader()); const pan = plant('the frying pan'); const [a, b] = [{ asset: pan.from[0], in_s: 2, out_s: 8 }, { asset: pan.to, in_s: 4, out_s: 7 }];
  const x = joins(a, b); assert.equal(x.kind, 'cause'); assert.ok(x.why && x.sure > 0); assert.notEqual(joins(b, a)?.kind, 'cause'); assert.equal(joins(a, { asset: plant('the padlock').to, in_s: 0, out_s: 9 }), null);
  // Such a link is a cause between two shots of a cut before it is laid, where it is likely and in its order (before-laid.mjs).
  const none = (...shots) => beforeLaid(d.store, 'year', createGraphDoor({ store: d.store }).reader())(shots.map((s, i) => ({ ...s, why: null, at_s: i * 6 }))).cause.none;
  assert.ok(x.sure >= 0.5, String(x.sure)); assert.deepEqual([none(a, b), none(b, a), none(a, { asset: plant('the padlock').to, in_s: 0, out_s: 9 })], [0, 1, 1]);
});

test('one moment that two cameras filmed is no link, and nothing rests on a clock that is far off', async () => {
  const { store } = d; store.createProject(DAEMON, { id: 'two', title: 'Made up' }); const put = (n, day, said, more = {}) => madeClip(store, 'two', { n, at: dayAt(day, 12), said: said ? [[2, 'speaker-1', said]] : [], people: 0, ...more }); const B = { camera: 'B' };
  const line = 'We carry the blue kettle over the bridge before noon.'; const a = put(8300, 10, line); const b = put(8301, 2410, line, B);
  const asked = put(8302, 14, 'Who has seen the accordion strap?'); const off = put(8303, 2450, 'The accordion strap is under the blanket.', B); const answer = put(8304, 50, 'The accordion strap is behind the stove.');
  for (let n = 0; n < 12; n++) put(8310 + n, 3 + n * 5, null, { seen: ['a hill', 2] }); await share('two', true); const r = await settledRead('cut0://links/two'); const joined = (x, y) => r.links.filter((l) => [l.from.asset, l.to.asset].sort().join() === [x, y].sort().join());
  assert.deepEqual([joined(a, b), joined(asked, off), joined(off, answer)], [[], [], []]); assert.deepEqual(joined(asked, answer).map((l) => l.kind), ['answer']); assert.match(r.clocks, /^2 clips are from a camera whose clock lies far from all others/);
  const one = await read(`cut0://links/two?asset=${a}`); assert.deepEqual(one.same_moment.map((x) => x.asset), [b]); assert.match(one.same_moment[0].why, /two cameras/); assert.equal(joinsOf(store, 'two', createGraphDoor({ store }).reader())({ asset: a, in_s: 0, out_s: 9 }, { asset: b, in_s: 0, out_s: 9 }), null);
  // Said again by one camera weeks later it was said twice.
  const again = put(8330, 45, line); const more = await waitFor(async () => { const x = await read('cut0://links/two'); return !x.made && x; }, { timeoutMs: 60000 }); assert.ok(more.links.some((l) => l.from.asset === a && l.to.asset === again && /same words are said again 35 days later/.test(l.why)));
});

test('words of every day join nothing, and a word is a joke only where people laugh about it', async () => {
  const { store } = d; store.createProject(DAEMON, { id: 'talk', title: 'Made up' }); let n = 8400; const put = (day, said, laughs = null) => madeClip(store, 'talk', { n: n++, at: dayAt(day, 12), said: [[2, 'speaker-1', said]], people: 0, heard: laughs ? [[laughs, laughs + 1.5, 'laughter', 0.85]] : [] });
  put(2, 'What are you going to do?'); put(40, 'What are you going to do?'); put(4, 'How do you feel?'); put(44, 'How do you feel?'); put(6, 'Are you serious?'); put(60, 'I am just serious.'); put(8, 'We unpack now.'); put(62, 'Did they unpack?', 4); put(9, 'I need new Zorbos for this.'); put(66, 'The Zorbos are wet.', 8);
  for (let k = 0; k < 10; k++) put(11 + k * 2, ['It is so cold today.', 'I love this song.'][k % 2]); await share('talk', true); const r = await settledRead('cut0://links/talk'); assert.deepEqual(r.links ?? [], [], JSON.stringify(r.links));
  // It comes back as what they laugh about, both times.
  put(70, 'I shake the marmalade.', 4); put(110, 'Not the marmalade again.', 4); const l = await waitFor(async () => { const x = await read('cut0://links/talk'); return !x.made && x.links; }, { timeoutMs: 60000 }); assert.deepEqual(l.map((x) => [x.kind, /marmalade/.test(x.why)]), [['joke', true]]);
});

test('only one certain thing comes back, and one spot only where it is otherwise the second time', async () => {
  const { store } = d; store.createProject(DAEMON, { id: 'things', title: 'Made up' }); let n = 8700; const put = (day, more, hour = 12) => madeClip(store, 'things', { n: n++, at: dayAt(day, hour).replace('Z', '+00:00'), people: 0, ...more }); const seen = (day, what) => put(day, { seen: [what, 3] }); const said = (day, what, laughs) => put(day, { said: [[2, 'speaker-1', what]], heard: laughs ? [[laughs, laughs + 1.5, 'laughter', 0.85]] : [] });
  seen(2, 'a dog sits by a white fence'); seen(40, 'the fence is covered in snow'); seen(3, 'a marimba stands in a corner'); seen(42, 'she plays a marimba'); said(4, 'My socks are wet.', 3); said(44, 'These socks are awful.', 3); seen(5, 'he folds his arms and laughs'); seen(45, 'she stands with folded arms and laughs');
  const lost = seen(6, 'she lost her tambourine on the ferry'); const back = seen(50, 'a boy brings the tambourine that was found'); const mine = said(7, 'I bought my accordion here.'); const again = said(52, 'Is it the accordion again.');
  // The same words of who looked for a kind of place, for a device, and for a spot with a name.
  const at = (place, day, people, hour) => { const id = put(day, { people, light: hour === 22 ? 40 : 120 }, hour); const r = store.addRangeFact(agentActor('looker', { tool: 'test' }), 'things', { asset: id, from_s: 0, to_s: 12, kind: 'location', label: place, value: {} }); assert.ok(r); return id; };
  at('A cafe', 10, 0); at('A cafe', 60, 6); at('Common Room', 11, 0); at('Common Room', 61, 6); at('iPhone 14', 12, 0); at('iPhone 14', 62, 6); at('Lake Orvell', 13, 0); at('Lake Orvell', 63, 0); const [day, night] = [at('Fort Belmar', 14, 0), at('Fort Belmar', 64, 0, 22)]; const [none, full] = [at('Quarry Olm', 15, 0), at('Quarry Olm', 65, 6)];
  for (let k = 0; k < 12; k++) seen(16 + k * 3, 'a hill'); await share('things', true); const l = (await settledRead('cut0://links/things?limit=60')).links; const of = (kind) => l.filter((x) => x.kind === kind).map((x) => [x.from.asset, x.to.asset].join()).sort();
  assert.deepEqual(of('joke'), []); assert.deepEqual(of('back'), [[lost, back].join(), [mine, again].join()].sort()); assert.deepEqual(of('place'), [[day, night].join(), [none, full].join()].sort()); assert.match(l.find((x) => x.to.asset === full).why, /Quarry Olm, 50 days apart: nobody is there, and then 6 people\./); assert.match(l.find((x) => x.to.asset === night).why, /by day, and then at night/);
  const turn = ['cause', 'joke', 'missing', 'answer', 'back', 'place']; const kinds = (await settledRead('cut0://links/year?limit=60')).links.map((x) => turn.indexOf(x.kind.replace('joke', 'cause'))).filter((x) => x >= 0); assert.ok(kinds.length > 5); assert.deepEqual(kinds, [...kinds].sort((x, y) => x - y));
});

test('a link on something put right since is left out for agents until the next set, and one made by other rules is none', async () => {
  const { store } = d; const agent = createGraphDoor({ store }).reader(); const [gnome, pan, gone] = ['the gnome', 'the frying pan', 'missing for a while'].map(plant);
  const has = (reader, p) => { const set = lastSet(store, 'year', reader); return [set.stale, set.list().some((l) => l.a.clip === p.from[0] && l.b.clip === p.to || l.b.clip === p.to && l.also.some((e) => p.from.includes(e.clip)))]; };
  const settled = (reader) => waitFor(() => lastSet(store, 'year', reader)?.stale === false, { timeoutMs: 60000 }); const joins = (p) => joinsOf(store, 'year', agent)({ asset: p.from[0], in_s: 0, out_s: 12 }, { asset: p.to, in_s: 0, out_s: 12 }); await ownerPost(d, 'release', { project: 'year', asset: gnome.to }); lastSet(store, 'year', OWNER_READER); await settled(agent); await settled(OWNER_READER);
  assert.deepEqual([has(agent, gnome), has(OWNER_READER, gnome), !!joins(gnome)], [[false, true], [false, true], true]);
  // Another line on one of its clips: what it says now is not in the set, so nothing that rests on that clip is told. The owner sees it, with the word that it is older.
  store.addRangeFact(agentActor('looker', { tool: 'test' }), 'year', { asset: gnome.to, from_s: 0, to_s: 2, kind: 'shot_description', label: 'a hand on the dashboard', value: {} });
  assert.deepEqual([has(agent, gnome), has(OWNER_READER, gnome), joins(gnome), has(agent, pan), !!joins(pan)], [[true, false], [true, true], null, [true, true], true]);
  await settled(agent); assert.deepEqual([has(agent, gnome), !!joins(gnome)], [[false, true], true], 'the next set has it again');
  // A name that was put right: who is who may be otherwise in every link with a person in it.
  const face = { asset: gone.to, t: 3.5, box: [0.1 + 3 * 0.2, 0.2, 0.12, 0.2] }; assert.deepEqual(has(agent, gone), [false, true]); const r = await ownerPost(d, 'name_person', { project: 'year', person: 'person-1', face, name: 'Ada' }); assert.equal(r.status, 201, r.text);
  assert.deepEqual([has(agent, gone), has(agent, pan)], [[true, false], [true, true]]); await settled(agent); assert.deepEqual(has(agent, gone), [false, true]);
  const kind = kindOf(agent, 'year'); store.db.prepare("DELETE FROM link_sets WHERE project = 'year' AND reader LIKE 'A%' AND reader != ?").run(kind); store.db.prepare("UPDATE link_sets SET links = json_set(links, '$.rules', 1), made = '2020-01-01' WHERE project = 'year' AND reader = ?").run(kind); assert.equal(lastSet(store, 'year', agent), null); await waitFor(() => lastSet(store, 'year', agent), { timeoutMs: 60000 }); assert.deepEqual(has(agent, pan), [false, true]);
});

test('before the first set is there, how many shots have no cause given is no number an agent is told', () => {
  const { store } = d; store.createProject(DAEMON, { id: 'none', title: 'Made up' }); const ids = [8600, 8601].map((n) => madeClip(store, 'none', { n, at: dayAt(n - 8590), seen: ['a hill', 2] })); const reader = createGraphDoor({ store }).reader(); assert.equal(joinsOf(store, 'none', reader).known, false);
  const out = beforeLaid(store, 'none', reader)(ids.map((asset, i) => ({ asset, in_s: 0, out_s: 4, why: null, at_s: i * 4 }))); assert.ok(out.cause.none); assert.equal(againstOut(seenBy(out)).no_cause_given, 'not known yet');
  const joined = beforeLaid(store, 'year', reader)([plant('the gnome').from[0], plant('the splash').to].map((asset, i) => ({ asset, in_s: 0, out_s: 1, why: null, at_s: i * 4 }))); assert.equal(againstOut(seenBy(joined)).no_cause_given, 1);
});

test('one more clip is held beside each other one once, and it stops and goes on between two', async () => {
  const { store } = d; store.createProject(DAEMON, { id: 'more', title: 'Made up' }); const put = (n) => { const id = madeClip(store, 'more', { n, at: dayAt(n - 8000, 12), seen: ['a hill', 2] }); picture(store, 'more', id, n); }; for (let n = 8000; n < 8010; n++) put(n);
  let n = 0; const first = await markSome(store, 'more', { stop: () => n++ >= 4 }); assert.deepEqual([first.clips, first.compared, first.left], [4, 6, 6]); const rest = await markSome(store, 'more'); assert.deepEqual([rest.clips, rest.compared, rest.left], [6, 39, 0], '45 pairs of ten clips in all');
  put(8010); assert.equal(leftToMark(store, 'more').left, 1); assert.equal((await markSome(store, 'more')).compared, 10);
});

test('the model is asked only where the owner lets it describe clips, one pair at a time, and lets go of its place', async () => {
  const { store } = d; const dir = fs.mkdtempSync(path.join(d.dataDir ?? process.env.TMPDIR, 'links-')); const models = path.join(dir, 'models', 'qwen3-vl-8b'); store.createProject(DAEMON, { id: 'asked', title: 'Made up' });
  madeClip(store, 'asked', { n: 8100, at: dayAt(1), said: [[2, 'speaker-1', 'I bet the ladder holds both of us.']] }); madeClip(store, 'asked', { n: 8101, at: dayAt(40), seen: ['two people sit in a hedge under a broken ladder', 4] }); for (let n = 8102; n < 8110; n++) madeClip(store, 'asked', { n, at: dayAt(n - 8090), seen: ['a hill', 2] }); await share('asked', true);
  let on = false; let back = null; let up = 0; let down = 0; const told = []; const own = Object.create(store, { settingOf: { value: (p, n) => (n === 'look.here' ? on : store.settingOf(p, n)) }, setJobProgress: { value: () => {} } });
  const h = createLinks({ store: own, dataDir: dir, log: () => {} }, { stepBack: async () => back, start: async () => { up++; return { url: 'http://127.0.0.1:1', stop: async () => { down++; } }; }, call: async (x) => { told.push(x); return { text: 'Well: {"kind":"cause","why":"The ladder they bet on is broken \u2014 with them in the hedge."}' }; } });
  const job = { id: 1, project: 'asked' }; assert.equal((await h.linkWords(job)).status, 'skipped'); fs.mkdirSync(models, { recursive: true }); for (const x of ['Qwen3-VL-8B-Instruct-Q4_K_M.gguf', 'mmproj-F16.gguf']) fs.writeFileSync(path.join(models, x), '');
  assert.equal((await h.linkWords(job)).data.asked, 0, 'it is off'); assert.equal(up, 0); on = true; back = 'first'; assert.match((await h.linkWords(job)).steppedBack, /nothing else/); assert.equal(up, 0); back = null; const r = await h.linkWords(job); assert.ok(r.data.asked >= 1); assert.deepEqual([up, down], [1, 1]);
  assert.ok(told.every((x) => !x.frames.length && x.fallbackToCli === false)); assert.match(told[0].prompt, /ladder/); const l = linksOf(store, 'asked', createGraphDoor({ store }).reader()).list.find((x) => x.kind === 'cause'); assert.ok(l.known.includes('a guess by the model')); assert.doesNotMatch(l.why, /\u2014/);
  assert.equal((await h.linkWords(job)).data.asked, 0, 'no pair twice'); await share('asked', false); assert.doesNotMatch(JSON.stringify(await read('cut0://links/asked')), /ladder they bet/, 'what was made of the words goes with the words');
  assert.equal(verdictFrom('no idea'), null); assert.equal(verdictFrom('{"kind":"love"}'), null); assert.match(askOf({ a: 'x', b: 'y', days: 3 }), /3 days after/);
});

test('what is compared waits in the line of new footage and not behind all that is caught up on, and the model takes the best hundred pairs first', async () => {
  const { store } = d; store.createProject(DAEMON, { id: 'line', title: 'Made up' }); const ids = [8900, 8901, 8902].map((n) => { const id = madeClip(store, 'line', { n, at: dayAt(n - 8899), seen: ['a hill', 2] }); picture(store, 'line', id, n); return id; });
  // Faces that are still to be looked at, one of which can never begin: what waits behind everything else would wait for good.
  const faces = store.enqueueJob({ project: 'line', ref: ids[0], kind: 'faces' }); store.db.prepare('UPDATE jobs SET waiting = 1 WHERE id = ?').run(faces.id); await read('cut0://links/line'); await waitFor(async () => { const r = await read('cut0://links/line'); return r.links !== undefined && !r.pictures; }, { timeoutMs: 60000 });
  assert.equal(store.db.prepare("SELECT status FROM jobs WHERE project = 'line' AND kind = 'links'").get().status, 'done'); assert.equal(store.getJob(faces.id).status, 'queued'); store.db.prepare('DELETE FROM jobs WHERE id = ?').run(faces.id);
  // Eighty words that are in two clips each, on days far apart: more than a hundred pairs to ask about.
  store.createProject(DAEMON, { id: 'many', title: 'Made up' }); const word = (k) => `${'bdfgklmnprstvz'[k % 14]}${'aeiou'[k % 5]}${'lmnrst'[Math.floor(k / 14) % 6]}${'aeiou'[Math.floor(k / 5) % 5]}k`; for (let k = 0; k < 130; k++) for (const day of [1 + k * 2, 300 + k * 2]) madeClip(store, 'many', { n: 9000 + k * 2 + (day > 299), at: dayAt(day), said: [[2, 'speaker-1', `They ${word(k)} here today.`]] }); await share('many', true);
  const reader = createGraphDoor({ store }).reader(); await waitFor(() => lastSet(store, 'many', reader)?.stale === false, { timeoutMs: 60000 }); const first = await settledRead('cut0://links/many'); const waits = Number(/(\d+) pairs of this film wait for that/.exec(first.by_words)?.[1]); assert.ok(waits > 100, first.by_words); assert.match(first.by_words, /words alone miss most.*Describe on This Mac/);
  const dir = fs.mkdtempSync(path.join(d.dataDir ?? process.env.TMPDIR, 'line-')); const models = path.join(dir, 'models', 'qwen3-vl-8b'); fs.mkdirSync(models, { recursive: true }); for (const x of ['Qwen3-VL-8B-Instruct-Q4_K_M.gguf', 'mmproj-F16.gguf']) fs.writeFileSync(path.join(models, x), ''); const queued = [];
  const own = Object.create(store, { settingOf: { value: (p, n) => (n === 'look.here' ? true : store.settingOf(p, n)) }, setJobProgress: { value: () => {} }, enqueueJob: { value: (j) => { queued.push([j.kind, j.later]); return j; } } }); const h = createLinks({ store: own, dataDir: dir, log: () => {} }, { stepBack: async () => null, start: async () => ({ url: 'http://127.0.0.1:1', stop: async () => {} }), call: async () => ({ text: '{"kind":"none"}' }) });
  h.queue('many'); assert.deepEqual(queued.filter(([k]) => k === 'link-words'), [['link-words', false]]); assert.equal((await h.linkWords({ id: 1, project: 'many', tier: 3 })).data.asked, 100); await settledRead('cut0://links/many'); queued.length = 0; h.queue('many'); assert.deepEqual(queued.filter(([k]) => k === 'link-words'), [['link-words', true]]);
  assert.match((await read('cut0://links/many')).by_words, new RegExp(`${waits - 100} pairs? of this film`)); assert.equal((await h.linkWords({ id: 1, project: 'many', tier: 9 })).data.asked, waits - 100);
});
