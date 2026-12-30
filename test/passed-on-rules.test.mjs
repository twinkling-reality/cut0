// A rule he said in a chat and an agent passed on (relay): it stands and is told to agents as he said it, and nothing
// measures it until he presses it himself. What his press measures is what the same words measure when he types them:
// for this film, for all his work, and in a film that came later. Before the press the page says that it can be
// checked. A rule of one part, one no detector can measure and one whose check he took off are left as they are.
// Made-up films only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startTestDaemon, boardGet, ownerPost, mint, tool, tmpDir, request, bearer } from './helpers.mjs';
import { DAEMON, extractorActor } from '../src/store.mjs';
import { createRules, ruleWords } from '../src/board/rules.js';
import { answersFor, becameOf } from '../src/board/first-rules.js';

const A = 'harbour';
const B = 'orchard';
const LATER = 'reef';
const clip = (k) => `a0000000000000${k}`.padEnd(17, '0').slice(0, 17);
const CLIPS = { [A]: [1, 2, 3].map((k) => clip(`1${k}`)), [B]: [1, 2].map((k) => clip(`2${k}`)), [LATER]: [1].map((k) => clip(`3${k}`)) };
const FOUR = { measure: 'shot.length', says: 'Shots 4 s or shorter', on: 'versions' };
let d;
let lane;
const at = {};
const v = {};

const rules = async (project = A) => { const r = await boardGet(d, `/api/board/rules?project=${project}`); assert.equal(r.status, 200, r.text); return r.json; };
const byText = async (text, project = A) => (await rules(project)).rules.find((x) => x.text === text);
const take = (body, project = A) => ownerPost(d, 'rule', { project, ...body });
const owned = async (body, project = A) => { const r = await take(body, project); assert.equal(r.status, 201, r.text); return r.json; };
const relay = async (text, rest = {}, project = A) => {
  const r = await tool(d, d.leadToken, 'relay', { project, verdicts: [{ text, verdict: 'rule', ...rest }] });
  assert.equal(r.status, 201, r.text);
  return r.json.items[0].id;
};
const film = (id, title) => {
  d.store.createProject(DAEMON, { id, title });
  for (const c of CLIPS[id]) d.store.recordAsset(extractorActor('probe', 'ffprobe', 'test'), id, { id: c, path: `/made/${id}/${c}.mov`, type: 'video', probe: { duration: 20, width: 1920, height: 1080, fps: 25, rate: '25', audio: 'aac' } });
};
const part = async (project, name) => {
  const r = await ownerPost(d, 'scene', { project, action: 'add', name });
  assert.equal(r.status, 201, r.text);
  return (await boardGet(d, `/api/board/story?project=${project}`)).json.film.children.find((c) => c.name === name).id;
};
const version = async (project, scene, label, ranges) => {
  const r = await tool(d, lane, 'propose', { project, branches: [{ scene, label, rationale: 'made up', ranges: ranges.map(([k, a, b]) => ({ asset: CLIPS[project][k], in: a, out: b })) }] });
  assert.equal(r.status, 201, r.text);
  return r.json.records.branches[0];
};
const learned = async (project, text) => { const e = (await boardGet(d, `/api/board/learned?project=${project}`)).json.entries.find((x) => x.name === text); return { id: e.id, ...e.agents }; };
// The rules page as it reads them, with no browser: what it says of a rule, and the answers under it.
async function page(project, id) {
  const R = createRules({ api: { read: async (p) => (await boardGet(d, p)).json, act: async () => null }, project, changed: () => {}, went: () => {} });
  await R.load();
  const rule = R.data.rules.find((r) => r.id === id);
  R.write(`r:${id}`);
  const said = { facts: Object.fromEntries(R.facts(rule).map(([k, x]) => [k, x])), choices: R.choices() };
  R.end();
  return said;
}

before(async () => {
  d = await startTestDaemon('passed-on-rules', { claudeProjects: tmpDir('passed-on-rules-chats'), workFolders: false, claudeCode: false, fcpWatch: false });
  lane = await mint(d, 'lane-made-up', ['read', 'propose']);
  film(A, 'Harbour film');
  film(B, 'Orchard film');
  at.opening = await part(A, 'Opening');
  at.gate = await part(B, 'Gate');
  v.o1 = await version(A, at.opening, 'Opening, calm', [[0, 0, 2], [1, 0, 5], [2, 0, 7]]);
  v.g1 = await version(B, at.gate, 'Gate, slow', [[0, 0, 9], [1, 0, 1]]);
});
after(async () => { await d?.stop(); });

test('passed on, it stands and nothing measures it: the page says that it can be checked', async () => {
  at.long = await relay('No shot longer than 4 seconds');
  const x = await byText('No shot longer than 4 seconds');
  assert.deepEqual([x.id, !!x.passed_on, x.checked, x.can_check, x.broken], [at.long, true, [], [FOUR], []]);
  const { facts, choices } = await page(A, at.long);
  assert.equal(facts.Checked, 'Not yet. Keep it to check every version: shots 4 s or shorter');
  assert.deepEqual(choices.map((c) => [c.label, !!c.on]), [['Keep for this film', false], ['Keep for all my work', false], ['Drop', false]], 'his press at the reach it has does something');
  const seen = (await boardGet(d, `/api/board/rules/reading?${new URLSearchParams({ project: A, text: x.text, rule: at.long })}`)).json;
  assert.deepEqual([seen.checked, seen.would.map((y) => [y.version, y.shots])], [[FOUR], [[v.o1, 2]]], 'and what it would catch now');
});

test('kept for this film in his own press, it is measured as if he had typed it', async () => {
  const w = await owned({ rule: at.long, level: 'work' });
  assert.deepEqual(w.events.map((e) => e.ref[0]), ['q'], 'the check alone: the words stay as he said them');
  const x = await byText('No shot longer than 4 seconds');
  assert.deepEqual([x.id, x.exact, !!x.passed_on, x.checked, x.can_check], [at.long, true, true, [FOUR], undefined]);
  assert.deepEqual(x.broken, [{ version: v.o1, label: 'Opening, calm', part: 'Opening', breaks: 2, shots: 2, in_film: true }]);
  assert.equal((await page(A, at.long)).choices[0].on, true);
  const again = await take({ rule: at.long, level: 'work' });
  assert.equal(again.status, 422, again.text);
  assert.match(again.text, /nothing to change/);
  // Dropped, both go; taken back, both stand.
  await owned({ rule: at.long, drop: true });
  assert.equal(await byText('No shot longer than 4 seconds'), undefined);
  await owned({ take_back: at.long });
  assert.deepEqual((await byText('No shot longer than 4 seconds')).checked, [FOUR]);
});

test('kept for all his work, it is measured in his other films too', async () => {
  const id = await relay('no shot shorter than 2 s');
  const w = await owned({ rule: id, level: 'person' });
  assert.equal(w.events.length, 2, 'how far it reaches, and the check');
  const there = await byText('no shot shorter than 2 s', B);
  assert.deepEqual([there.id, there.reach, there.checked.map((c) => c.says), there.made_in], [id, { level: 'person' }, ['Shots 2 s or longer'], 'Harbour film']);
  await new Promise((r) => { setTimeout(r, 50); });
  assert.deepEqual((await byText('no shot shorter than 2 s', B)).broken.map((b) => [b.version, b.shots]), [[v.g1, 1]]);
});

test('in a film that came later it waits with its check, and his press there writes both', async () => {
  const text = 'no shot longer than 9 seconds';
  const id = await relay(text, {}, B);
  film(LATER, 'Reef film');
  const waits = (await rules(LATER)).suggested.find((x) => x.text === text);
  assert.deepEqual([waits.id, waits.from, waits.checked.map((c) => c.says)], [`film:${B}:${id}`, 'film', ['Shots 9 s or shorter']]);
  // The same on the screen of a film that holds nothing yet.
  const offered = (await boardGet(d, `/api/board/learned?project=${LATER}`)).json.offered.find((x) => x.name === text);
  assert.equal(becameOf(offered.agents), 'Nothing checks it yet: shots 9 s or shorter.');
  const w = await owned({ suggestion: waits.id, level: 'work' }, LATER);
  assert.deepEqual(w.events.map((e) => e.ref[0]), ['t', 'q']);
  assert.deepEqual((await byText(text, LATER)).checked.map((c) => c.says), ['Shots 9 s or shorter']);
  assert.deepEqual((await byText(text, B)).checked, [], 'the film it came from is as it was');
  // There it is one press too, as it reaches already.
  const { id: rule, can_check: can, check } = await learned(B, text);
  assert.deepEqual([rule, can, check], [id, 'Shots 9 s or shorter', null]);
  assert.deepEqual(answersFor({ kind: 'stands', key: id, e: { agents: { can_check: can, rule: { level: 'work' } } } }, B)[0], { id: 'check', label: 'Check It', send: { op: 'rule', project: B, rule: id, level: 'work' } });
  await owned({ rule: id, level: 'work' }, B);
  const now = await learned(B, text);
  assert.deepEqual([now.can_check, now.check.says], [undefined, 'Shots 9 s or shorter']);
});

test('where an agent asks to widen one, what the press does with the check is said and done', async () => {
  const text = 'no shot longer than 12 seconds';
  const id = await relay(text, {}, B);
  const asked = await tool(d, lane, 'propose', { project: B, lifts: [{ precedent: id, level: 'person', works: [A], why: 'said there too' }] });
  assert.equal(asked.status, 201, asked.text);
  const s = (await rules(B)).suggested.find((x) => x.from === 'lift' && x.text === text);
  assert.match(ruleWords(s, { project: B }).notes[0], /^Will be checked on every version: shots 12 s or shorter$/);
  const w = await owned({ suggestion: s.id, level: 'work' }, B);
  assert.ok(w.events.some((e) => e.ref[0] === 'q'), 'kept in this film, it is checked here');
  const x = await byText(text, B);
  assert.deepEqual([x.reach.level, x.checked.map((c) => c.says)], ['work', ['Shots 12 s or shorter']]);
});

test('what no detector can measure, a rule of one part, and one whose check he took off are left as they are', async () => {
  const calm = await relay('Keep it calm at the harbour');
  const own = await relay('No shot longer than 3 seconds', { part: at.opening });
  for (const id of [calm, own]) {
    const x = (await rules()).rules.find((r) => r.id === id);
    assert.deepEqual([x.checked, x.can_check], [[], undefined], x.text);
    assert.equal((await page(A, id)).facts.Checked, 'No, agents are told it');
    const r = await take({ rule: id, level: 'work' });
    assert.deepEqual([r.status, /nothing to change/.test(r.text)], [422, true], x.text);
  }
  const off = await relay('No shot longer than 6 seconds');
  const made = await owned({ rule: off, level: 'work' });
  const gone = await ownerPost(d, 'check', { project: A, retire: made.events[0].ref });
  assert.equal(gone.status, 201, gone.text);
  const x = (await rules()).rules.find((r) => r.id === off);
  assert.deepEqual([x.checked, x.can_check], [[], undefined], 'he took the check off, so it is not offered again');
});

test('a moment that must not come twice is held against the whole film, and nothing else says that it was kept', async () => {
  const text = 'Never show the same moment twice';
  const twice = await version(A, at.opening, 'Opening, the boat again', [[0, 0, 2], [1, 0, 3], [0, 1, 3]]);
  const problems = async () => { const r = await request(`${d.api}/api/read?uri=${encodeURIComponent(`cut0://problems/${A}/${twice}`)}`, { headers: bearer(lane) }); assert.equal(r.status, 200, r.text); return r.json.problems.filter((p) => p.check === 'duplicate_footage'); };
  assert.deepEqual(await problems(), [], 'no rule of his: nothing is wrong with it');
  const id = await relay(text);
  await owned({ rule: id, level: 'work' });
  const x = await byText(text);
  assert.deepEqual([x.checked, x.broken, x.kept], [[{ measure: 'footage.repeat', says: 'No moment twice across the film', on: 'film' }], [], 0]);
  assert.equal((await page(A, id)).facts.Checked, 'On the whole film, in Review: no moment twice across the film');
  assert.deepEqual((await problems()).map((p) => p.blocking), [true]);
  // Learned counts versions one by one, which says nothing of a moment seen twice.
  const e = await learned(A, text);
  assert.deepEqual([e.check.says, e.held_since, e.versions], ['No moment twice across the film', null, []]);
});
