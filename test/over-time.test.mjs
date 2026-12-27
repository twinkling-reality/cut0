// What became of a note he gave (src/over-time.mjs), walked through on a made-up film: eight versions of
// one part, a person who says something of the second, the third and the fifth, the rules made from it, and
// the versions after. The read is asked as his own page asks it.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { tool } from './helpers.mjs';
import { DAEMON, extractorActor } from '../src/store.mjs';
import { madeActs, FILM } from './acts-made.mjs';
import { SAID, eightVersions, learned, listen } from './over-time-made.mjs';
import { cutsAWord, measurableIn } from '../src/learning.mjs';
import { readRule } from '../src/owner-rules.mjs';

let m;
let way;
before(async () => { m = await madeActs('over-time'); way = await eightVersions(m); });
after(async () => { await m?.stop(); });

test('a message in a chat became a rule: what broke it before and after, since when it holds, how often he said it', async () => {
  const { v } = way;
  const list = await learned(m);
  const e = list.find((x) => x.agents.check?.says === 'No cut inside a spoken word');
  assert.deepEqual(e.note, { id: way.heard, words: 'You stopped him in the middle of a word.', at: e.note.at, version: { id: v[2], label: 'Opening 2', part: 'Opening' }, guess: true });
  assert.deepEqual([e.see, e.from_film.id, e.you], ['sound', FILM, []]);
  assert.equal(e.agents.said, 2, 'the chat message and the one after the fifth version');
  assert.deepEqual(e.agents.broke, [v[1], v[2], v[3], v[5]]);
  assert.equal(e.agents.held_since.id, v[6]);
  assert.deepEqual(e.agents.versions.map((x) => [x.id, x.broke, x.when]), [
    [v[1], true, 'before'], [v[2], true, 'note'], [v[3], true, 'after'], [v[4], false, 'after'], [v[5], true, 'after'], [v[6], false, 'after'], [v[7], false, 'after'], [v[8], false, 'after'],
  ]);
  // The same clip, wrong in the version he said it of and right in the first that kept it: the same second of
  // the clip in both, where the one was cut and the other goes on.
  assert.deepEqual([e.wrong.version.id, e.wrong.at_s, e.right.version.id, e.right.at_s], [v[2], 2.8, v[4], 2.8]);
  for (const x of [e.wrong, e.right]) assert.ok(x.to_s - x.from_s >= 2 && x.to_s - x.from_s <= 10);
  assert.equal(Math.round((e.wrong.at_s - e.wrong.from_s) * 1000), Math.round((e.right.at_s - e.right.from_s) * 1000));
});

test('a rule he wrote from what he asked an agent, and one nothing can measure', async () => {
  const { v } = way;
  const list = await learned(m);
  const short = list.find((x) => x.name === 'No shot shorter than 2 seconds.');
  assert.deepEqual([short.note.version.id, short.note.guess, short.note.words], [v[3], false, 'No shot shorter than 2 seconds. The pier is gone before I see it.'], 'said on that version, not guessed');
  assert.deepEqual([short.agents.said, short.agents.broke, short.agents.held_since.id, short.see], [1, [v[3]], v[4], null]);
  assert.deepEqual(short.agents.versions.map((x) => x.when).slice(0, 4), ['before', 'before', 'note', 'after']);
  assert.deepEqual([short.wrong.version.id, short.right.version.id], [v[3], v[4]]);
  // Told to agents and checked by nothing: what became of it is not said.
  const water = list.find((x) => x.name === 'Open on the water before anyone speaks.');
  assert.deepEqual([water.agents.check, water.agents.versions, water.agents.broke, water.agents.held_since, water.wrong, water.right], [null, [], [], null, null, null]);
  assert.deepEqual([water.note.version, water.note.words, water.agents.said], [null, 'Open on the water before anyone speaks.', 1]);
});

test('a version where nothing could break it, or that was not listened to, is neither broken nor kept', async () => {
  const rule = (list) => list.find((x) => x.agents.check?.says === 'No cut inside a spoken word').agents;
  const dumb = await m.version('Opening', 'Opening without words', [['net', 1, 5], ['tide', 1, 5]], { parent: way.v[8] });
  let a = rule(await learned(m));
  assert.deepEqual([a.versions.at(-1).id, a.versions.at(-1).broke, a.held_since.id], [dumb, null, way.v[6]], 'nobody speaks in it');
  // Broken again later: held since the one after that, when there is one.
  const worse = await m.version('Opening', 'Opening cut again', [['boat', 0, 3.5], ['net', 0, 3]], { parent: way.v[8] });
  a = rule(await learned(m));
  assert.deepEqual([a.broke.at(-1), a.held_since], [worse, null]);
});

test('he says which version a message was about, and it is no guess any more', async () => {
  await m.owned('heard', { project: undefined, id: way.heard, about: way.v[1] });
  const e = (await learned(m)).find((x) => x.note.id === way.heard);
  assert.deepEqual([e.note.version.id, e.note.guess, e.agents.versions[0].when, e.agents.versions[1].when], [way.v[1], false, 'note', 'before']);
  await m.owned('heard', { project: undefined, id: way.heard, about: way.v[2] });
});

test('what he did with it himself stands beside what became of it, as it happened', async () => {
  const e = (await learned(m)).find((x) => x.note.id === way.heard);
  assert.deepEqual(e.you, []);
  await m.owned('learned_did', { entry: e.id, note: e.note.id, did: 'told-apart', right: true, version: way.v[4] });
  const { you, agents } = (await learned(m)).find((x) => x.note.id === way.heard);
  assert.deepEqual(you.map((y) => [y.did, y.right, y.where.version.id]), [['told-apart', true, way.v[4]]]);
  assert.deepEqual(agents, e.agents, 'nothing of it is said of agents');
});

test('an agent the owner does not share speech with is told nothing of where a word is cut', async () => {
  const token = await m.bound('lane-no-speech', FILM);
  const read = async (uri) => JSON.stringify(m.ok(await m.raw(token, uri)));
  const says = { history: `cut0://history/${FILM}/${m.S[FILM].Opening}`, learning: `cut0://learning/${FILM}`, taste: `cut0://taste/${FILM}/${way.v[5]}`, problems: `cut0://problems/${FILM}/${way.v[5]}` };
  const breaks = /"measure":"word\.cut"[^}]*"breaks":[1-9]|middle of a spoken word|"word_in_s"/;
  for (const [what, uri] of Object.entries(says)) assert.doesNotMatch(await read(uri), breaks, what);
  const brief = JSON.stringify(m.ok(await tool(m.d, token, 'brief', { project: FILM, scene: 'Opening' })));
  assert.doesNotMatch(brief, breaks);
  assert.match(brief, /No cut inside a spoken word|no cut inside a spoken word/, 'the rule itself is told');
  // What a call that makes a version is answered.
  const reply = m.ok(await tool(m.d, token, 'propose', { project: FILM, branches: [{ scene: m.S[FILM].Opening, label: 'Opening by another', rationale: 'a made-up reason', ranges: [{ asset: m.C[FILM].boat, in: 0, out: 2.8 }] }] }), 201);
  assert.doesNotMatch(JSON.stringify(reply), breaks);
  // What is private shared, and not what people say: still nothing.
  await m.share('share.private', true);
  for (const [what, uri] of Object.entries(says)) assert.doesNotMatch(await read(uri), breaks, what);
  // The same reads once he shares that too.
  await m.share('share.speech', true);
  assert.match(await read(says.history), /"measure":"word\.cut"[^}]*"breaks":1/);
  assert.match(await read(says.taste), /middle of a spoken word/);
  assert.match(await read(says.problems), /middle of a spoken word/);
  await m.share('share.speech', false);
  await m.share('share.private', false);
  // The read itself is his page's alone.
  assert.equal((await m.raw(token, `cut0://learned/${FILM}`)).status >= 400, true);
});

test('the words that say a cut falls inside a word, and those that say something else', () => {
  for (const t of ['You stopped him in the middle of a word.', 'Never cut mid-word', 'the last word is cut off', 'his words get chopped', 'Again the cut is in the middle of a word', 'do not cut into a word', 'I can hear it stop in the middle of her word', 'cutting in the middle of a word is not ok']) {
    assert.equal(cutsAWord(t), true, t);
    assert.deepEqual(readRule(t).map((c) => c.measure), ['word.cut'], t);
    assert.deepEqual(measurableIn([t]), { measure: 'word.cut' }, t);
  }
  // Of a sentence or a line nothing here can tell; and words that allow it ask for the opposite.
  for (const t of ['You stopped him in the middle of a sentence.', 'Let him finish the line before you cut.', 'In a word, shorter.', 'You can cut in the middle of a word here', 'a cut inside a word is fine in the song', 'the word is on the sign']) assert.equal(cutsAWord(t), false, t);
});

// ---------- the second film ----------

const NEXT = 'harbour';
const read = (project) => m.board(`/api/board/learned?project=${project}`);

test('a second film starts with his rules: the one for all his work stands, the others wait for him, each with its moment', async () => {
  // Another film he had already, cut without them, is asked about none.
  const cutBefore = await read('orchard');
  assert.deepEqual(cutBefore.offered, [], 'it was there before the rules were');
  await new Promise((r) => { setTimeout(r, 5); });
  m.d.store.createProject(DAEMON, { id: NEXT, title: 'The harbour wall' });
  await learned(m);
  const r = await read(NEXT);
  assert.deepEqual(r.entries.map((e) => [e.name, e.from_film.id, e.note.words]), [['No cut inside a spoken word', FILM, 'You stopped him in the middle of a word.']]);
  assert.deepEqual(r.offered.map((e) => [e.name, e.from_film.title, e.note.version?.id ?? null]).sort(), [['No shot shorter than 2 seconds.', 'The lantern boat', way.v[3]], ['Open on the water before anyone speaks.', 'The lantern boat', null]]);
  const short = r.offered.find((e) => e.note.version);
  assert.deepEqual([short.agents.broke, short.agents.held_since.id, short.wrong.version.id, short.right.version.id], [[way.v[3]], way.v[4], way.v[3], way.v[4]]);
  const first = r.entries[0];
  assert.deepEqual(first.you.map((y) => [y.did, y.where.film.title]), [['told-apart', 'The lantern boat']], 'what he did with it on the first film');
  // They wait in the one place where rules wait, after anything an agent suggests.
  const waits = await m.board(`/api/board/rules/waiting?project=${NEXT}`);
  assert.deepEqual([waits.waiting, waits.next.from, waits.next.film.title, waits.next.reach], [2, 'film', 'The lantern boat', { level: 'work' }]);
  // Until he answers, an agent of the new film is told the rule for all his work and no other.
  const token = await m.bound('lane-next', NEXT);
  const brief = JSON.stringify(m.ok(await tool(m.d, token, 'brief', { project: NEXT })));
  assert.match(brief, /no cut inside a spoken word/i);
  assert.doesNotMatch(brief, /shorter than 2|2 s or longer|Open on the water|lantern|b\d+ /i);
  way.token = token;
});

test('he keeps one, changes one, drops one and takes that back; the agents of the new film have what he kept', async () => {
  const offer = async (words) => (await read(NEXT)).offered.find((e) => e.name === words)?.offer;
  await m.owned('rule', { suggestion: await offer('No shot shorter than 2 seconds.'), level: 'work', text: 'No shot shorter than 3 seconds.' }, NEXT);
  await m.owned('rule', { suggestion: await offer('Open on the water before anyone speaks.'), drop: true }, NEXT);
  let r = await read(NEXT);
  assert.deepEqual(r.offered, []);
  const changed = r.entries.find((e) => e.name === 'No shot shorter than 3 seconds.');
  assert.deepEqual([changed.from_film.id, changed.note.version.id, changed.line], [FILM, way.v[3], null]);
  // Taken back, it waits again; kept, it stands here too, with its moment, and still for the first film.
  await m.owned('rule', { take_back: `film:${FILM}:${(await read(FILM)).entries.find((e) => e.name.startsWith('Open on')).id}` }, NEXT);
  await m.owned('rule', { suggestion: await offer('Open on the water before anyone speaks.'), level: 'work' }, NEXT);
  r = await read(NEXT);
  assert.deepEqual([r.offered, r.entries.length], [[], 3]);
  assert.ok((await read(FILM)).entries.some((e) => e.name === 'No shot shorter than 2 seconds.'), 'the first film keeps its own');
  const brief = JSON.stringify(m.ok(await tool(m.d, way.token, 'brief', { project: NEXT })));
  assert.match(brief, /No shot shorter than 3 seconds/);
  assert.match(brief, /Open on the water/);
  // Where they come from is not told to an agent that hears of this film alone.
  const told = brief + JSON.stringify(await Promise.all(r.entries.filter((e) => e.id[0] === 't').map(async (e) => (await m.raw(way.token, `cut0://precedent/${e.id}`)).json)));
  assert.doesNotMatch(told, /lantern|The lantern boat|film:/);
  const here = new Set(r.entries.map((e) => e.id));
  for (const e of (await read(FILM)).entries) assert.ok(here.has(e.id) || !told.includes(`"${e.id}"`), e.id);
});

test('the first versions of the second film are measured against them, and it says so beside where they come from', async () => {
  for (const what of ['boat', 'pier']) m.d.store.recordAsset(m.probe, NEXT, { id: m.C[FILM][what], path: `/made/${NEXT}/${what}.mov`, type: 'video', probe: { duration: 30, width: 1920, height: 1080, fps: 25, rate: '25', audio: 'aac' } });
  await m.owned('scene', { action: 'add', name: 'Arrival' }, NEXT);
  const scene = m.d.store.sceneRows(NEXT).find((x) => x.name === 'Arrival').id;
  const make = async (label, out) => m.ok(await tool(m.d, way.token, 'propose', { project: NEXT, branches: [{ scene, label, rationale: 'a made-up reason', ranges: [{ asset: m.C[FILM].boat, in: 0, out }] }] }), 201).records.branches[0];
  const one = await make('Arrival 1', 2);
  const two = await make('Arrival 2', 5);
  const list = await learned(m, NEXT);
  const e = list.find((x) => x.name === 'No shot shorter than 3 seconds.');
  assert.deepEqual([e.agents.here.versions.map((v) => [v.label, v.broke]), e.agents.here.broke, e.agents.here.kept], [[['Arrival 1', true], ['Arrival 2', false]], [one], 1]);
  assert.ok(two);
  assert.deepEqual([e.from_film.id, e.note.version.id], [FILM, way.v[3]]);
});

test('a clip that is heard later, a voice with no word understood in it: what was counted before is counted again', async () => {
  const id = m.C[FILM].cave = 'a0000000000000ca7'; m.d.store.recordAsset(extractorActor('probe', 'ffprobe', 'test'), FILM, { id, path: '/made/cave.mov', type: 'video', probe: { duration: 12, width: 1920, height: 1080, fps: 25, rate: '25', audio: 'aac' } });
  const laugh = await m.version('Opening', 'Opening of a laugh', [['cave', 0, 5], ['pier', 1, 5]], { parent: way.v[8] });
  const broke = async () => (await learned(m)).find((x) => x.agents.check?.says === 'No cut inside a spoken word').agents.versions.find((x) => x.id === laugh).broke;
  assert.notEqual(await broke(), true);
  m.d.store.observe(m.d.store.startRun(extractorActor('cut0.speech', 'speech', 'test'), FILM, { asset: id }), [{ name: 'speech.voice', class: 'P', about: { asset: id }, value: { stretches: [[4.2, 6]] } }]);
  assert.equal(await broke(), true);
});

test('what cut0 speaks of by itself as a cut inside a word is one: a voice of which no word was understood is not called a word', async () => {
  const x = await madeActs('over-time-found');
  const found = async () => { for (let i = 0; i < 400; i++) { const r = await x.board(`/api/board/learned?project=${FILM}`); if (!r.looking) return r.entries.filter((e) => e.found); await new Promise((y) => { setTimeout(y, 20); }); } throw new Error('still looking'); };
  try {
    listen(x, FILM, { boat: SAID.boat }); const asset = x.C[FILM].gull;
    x.d.store.observe(x.d.store.startRun(extractorActor('cut0.speech', 'speech', 'test'), FILM, { asset }), [{ name: 'speech.text', class: 'P', about: { asset, in: '0.2', out: '0.5' }, value: { text: 'so', words: [[0.2, 0.5, 'so']] } }, { name: 'speech.voice', class: 'P', about: { asset }, value: { stretches: [[0.2, 0.5], [1, 9]] } }]);
    await x.version('Opening', 'Opening 1', [['pier', 1, 4], ['gull', 2, 5]]);
    assert.deepEqual((await found()).map((e) => [e.name, e.wrong.at_s]), []);
    const both = await x.version('Opening', 'Opening 2', [['boat', 0, 3.6], ['gull', 2, 5]]);
    assert.deepEqual((await found()).map((e) => [e.name, e.id, e.wrong.at_s]), [['A cut inside a word', `w${both.slice(1)}`, 3.6]]);
  } finally { await x.stop(); }
});
