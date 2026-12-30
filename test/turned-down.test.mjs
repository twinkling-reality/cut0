// An idea they said no to is looked up by cut0 itself as it comes back (src/turned-down.mjs): as a question on the board, or
// as a version of a part that a chat begins. Over a made-up film of lists, with nothing to play.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ownerPost, startTestDaemon, tmpDir, tool } from './helpers.mjs';
import { listFilm } from './list-film.mjs';
import { tryPart } from '../src/kit/try.mjs';

const P = 'pond';
const ends = [];
let d, root, film, token;
before(async () => {
  root = tmpDir('turned-down');
  d = await startTestDaemon('turned-down', { workFolders: false, claudeCode: false, fcpWatch: false, dataDir: path.join(root, 'data') });
  film = listFilm({ after: (x) => ends.push(x) }, { store: d.store, project: P, root: path.join(root, P) });
  film.send('cut-1', { Opening: { shots: [['a', 0, 6], ['b', 0, 4]] }, Water: { shots: [['c', 0, 5]] } });
  token = /Bearer (\S+?)"/.exec((await ownerPost(d, 'connect', { project: P })).json.connect.line)[1];
});
after(async () => { await d.stop(); for (const f of ends) await f(); });

const ask = async (what, args) => { const r = await tool(d, token, what, args); assert.ok(r.status < 300, r.text); return r.json; };
const say = async (...verdicts) => (await ask('relay', { project: P, version: 'cut-1', verdicts })).items.map((x) => x.id);
const put = async (question, ...labels) => ask('board_post', { project: P, kind: 'decision', title: question, key: question, made: { how: 'written', basis: 'judged' }, detail: { type: 'logistics', question, options: labels.map((label, i) => ({ id: `o${i}`, label })) } });
let n = 0;
const begin = async (why, part = 'Opening') => tryPart(film.root, { part, name: `way ${++n}`, why, store: d.store, project: P });
const BOATS = 'Paper boats drift in one by one, so that the water is there before the people.';
const NO = 'no paper boats, that is for children';

test('a question with an idea they said no to is told that no, in their words, and another question is not', async () => {
  const [no] = await say({ text: NO, verdict: 'no' });
  const same = await put('How should the film begin?', 'Paper boats on the water', 'The old gate');
  assert.equal(same.turned_down.length, 1);
  assert.match(same.turned_down[0], new RegExp(`^"${NO}" \\(${no}, [^)]+\\)$`));
  assert.ok(same.line.endsWith(` They said no to something like it before: ${same.turned_down[0]}. Leave it out, or say in the question what is different now.`), same.line);
  for (const [question, ...labels] of [['Which song for the water?', 'The piano', 'The guitar'], ['Should the film begin at the gate?', 'Yes', 'No']]) assert.equal((await put(question, ...labels)).turned_down, undefined, question);
});

test('a version begun with such an idea is told it before its list is changed, and another one is not', async () => {
  const out = await begin(BOATS);
  assert.equal(out.turned_down.length, 1);
  assert.ok(out.line.includes(`\nThey said no to something like it before: ${out.turned_down[0]}. If they did not ask for it again, try another way.\n`), out.line);
  const other = await begin('The gate opens first, so that they walk into the film.');
  assert.equal(other.turned_down, undefined);
  assert.doesNotMatch(other.line, /said no/);
});

test('a no to a question of a chat is found by what was asked, for a version too', async () => {
  const [no] = await say({ text: 'no, it is too much', verdict: 'no', context: 'Should a puppet tell the story?' });
  const out = await begin('A puppet stands at the gate and tells the way.');
  assert.match(out.turned_down[0], new RegExp(`^"no, it is too much" to "Should a puppet tell the story\\?" \\(${no}, `));
  // On the board such an answer is told as what they answered before, once.
  const post = await put('Should a puppet tell the story of the water?', 'Yes', 'No');
  assert.ok(post.said_before[0].includes(`${no}: `) && post.turned_down === undefined, JSON.stringify(post));
});

test('a no to a version that was tried is found by what that version was to do', async () => {
  const tries = path.join(film.root, 'film/v1/tries');
  fs.mkdirSync(tries, { recursive: true });
  fs.copyFileSync(film.list('Opening'), path.join(tries, 'OPENING-lanterns.tsv'));
  fs.writeFileSync(path.join(tries, 'OPENING-lanterns.json'), JSON.stringify({ part: 'Opening', version: 'lanterns', line: 'Lanterns rise from the reeds one by one.', from_cut: 'cut-1', edit_table: 'film/v1/tries/OPENING-lanterns.tsv', shots: [] }));
  const [no] = (await ask('relay', { project: P, version: 'lanterns', verdicts: [{ text: 'no, not like this', verdict: 'no' }] })).items.map((x) => x.id);
  assert.match((await begin('Lanterns hang over the reeds, for the night.')).turned_down[0], new RegExp(`^"no, not like this" to "lanterns" \\(${no}, `));
  assert.equal((await begin('Wind goes through the reeds.')).turned_down, undefined);
});

test('a no to one shot is no idea turned down, and one they took back is none any more', async () => {
  await say({ text: 'no kites in here', verdict: 'no', t: '0:03' });
  assert.equal((await begin('Kites over the water, for the wind.')).turned_down, undefined);
  const [lamps] = await say({ text: 'no lamps in the water', verdict: 'no' });
  assert.equal((await begin('Lamps float on the water at night.')).turned_down.length, 1);
  // Only they can: a no of theirs an agent cannot lift.
  assert.ok((await ownerPost(d, 'precedent', { project: P, kind: 'reversal', scope: 'item', supersedes: [lamps], text: 'the lamps are fine after all' })).status < 300);
  assert.equal((await begin('Lamps float over the water, one after the other.')).turned_down, undefined);
});

test('a no they keep from agents is told by neither', async () => {
  await ownerPost(d, 'precedent', { project: P, kind: 'rejection', scope: 'item', class: 'P', rejected: [{ option: 'the violin' }], text: 'no violin' });
  assert.equal((await put('Which instrument for the water?', 'The violin', 'The flute')).turned_down, undefined);
  assert.doesNotMatch(JSON.stringify(await begin('A violin alone, before anybody is seen.')), /said no|no violin/);
});
