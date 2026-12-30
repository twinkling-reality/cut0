// Something they loved in one film, kept for all their films with one press (src/loved.mjs): the clip, what they said of it, how
// it was made and the file it was made in. A chat of a later film is told of it, to offer and not to copy, and finds it by the
// words a person would use. Without the press nothing of it leaves its film, and no agent can press. Every film, clip and word
// here is made up: the opening is a picture of things in 3D that took three tries.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { bearer, boardGet, ownerPost, request, startTestDaemon, tmpDir, tool } from './helpers.mjs';
import { clipId, listFilm } from './list-film.mjs';
import { DAEMON } from '../src/store.mjs';

const [FIRST, LATER] = ['lagoon', 'fjord'];
const LOVED = 'This opening is exactly what I love, the mango, the paddle and the ticket drop into place one by one';
const NOTE = 'And the light on them is so warm';
const FILE = '3d/opening.blend';
const WORKS = 'Each thing gets a moment of its own';
const TRIES = ['This looks like a screensaver', 'Closer, but they all fall at once'];
const [ONE, TWO, THREE] = ['a', 'b', 'c'].map(clipId); // the three tries
const FILMED = clipId('d');
let d;
let film;
let first; // the chat of the first film
let later; // and of the later one
let loved; // what they kept of it, as the reference it is
let guide;

const ok = (r, status = [200, 201]) => { assert.ok([].concat(status).includes(r.status), `${r.status} ${r.text}`); return r.json; };
const own = async (op, body) => ok(await ownerPost(d, op, body), 201);
const connect = async (project) => /Bearer (\S+?)"/.exec((await own('connect', { project })).connect.line)[1];
const starts = async (token, session = 's') => ok(await tool(d, token, 'session_brief', { session })).text;
const find = async (token, project, text, more = {}) => ok(await tool(d, token, 'find', { project, text, ...more }));
const read = (token, uri) => tool(d, token, 'read', { uri });
const everything = async (token, project) => JSON.stringify([await starts(token, 'all'), ok(await tool(d, token, 'brief', { project })), ...await Promise.all(['openings they liked', 'opening they loved', 'blender', 'mango'].map((q) => find(token, project, q)))]);
const kept = async (name = '') => (await boardGet(d, `/api/board/film-cut?project=${FIRST}${name && `&name=${name}`}`)).json.cut.kept;
const made = (more = {}) => ({
  title: 'Things of the trip in a 3D scene', goal: 'An opening in which what they brought home drops into place', why: 'They asked for an opening that is no list of clips.', app: { name: 'Blender', version: '5.0' },
  subgoals: [{ label: 'The table', steps: [{ do: 'Model each thing small and round, with one warm light from the left', why: 'they said the first one looked like a screensaver', check: 'nothing floats' }] },
    { label: 'The drop', steps: [{ do: 'Let them fall one after another, on the beat, 9 frames apart', why: 'together they were a mess', check: 'each lands on its own beat' }] }],
  pitfalls: [{ text: 'All of them at once read as a screensaver' }],
  made: { clips: [ONE, TWO, THREE], file: FILE, ai_made: true, principle: WORKS, ...more },
});
const propose = (guides, token = first, project = FIRST) => tool(d, token, 'propose', { project, guides });

before(async () => {
  d = await startTestDaemon('kept-for-all', { claudeProjects: tmpDir('kept-for-all-chats'), workFolders: false, claudeCode: false, fcpWatch: false });
  film = listFilm(null, { name: 'kept-for-all-film', project: FIRST, store: d.store, title: 'The lagoon' });
  fs.mkdirSync(path.join(film.root, '3d'));
  fs.writeFileSync(path.join(film.root, FILE), 'made up');
  const rest = { Lake: { shots: [['d', 2, 6], ['e', 0, 4]] } };
  film.send('cut-1', { Opening: { shots: [['a', 0, 6]] }, ...rest });
  film.relay({ version: 'cut-1', t: 1, verdict: 'no', text: TRIES[0] });
  film.send('cut-2', { Opening: { shots: [['b', 0, 6]] }, ...rest });
  film.relay({ version: 'cut-2', t: 1, verdict: 'note', text: TRIES[1] });
  film.send('cut-3', { Opening: { shots: [['c', 0, 6]] }, ...rest });
  d.store.createProject(DAEMON, { id: LATER, title: 'The fjord' });
  [first, later] = [await connect(FIRST), await connect(LATER)];
  ok(await tool(d, d.leadToken, 'relay', { project: FIRST, version: 'cut-3', verdicts: [{ t: 1, verdict: 'yes', text: LOVED }] }), 201);
});
after(() => d?.stop());

test('a guide says which clips it made, in which file and whether AI made them, and no more than there is', async () => {
  const wrong = async (more, field, says) => { const r = await propose([made(more)]); assert.equal(r.status, 422, r.text); assert.ok(r.json.problems.some((p) => p.field === `guides[0].${field}` && says.test(p.fix)), r.text); };
  await wrong({ file: '3d/other.blend' }, 'made.file', /not there/);
  await wrong({ file: '../kept.blend' }, 'made.file', /inside the film's folder/);
  await wrong({ clips: [clipId('z')] }, 'made.clips[0]', /not in project lagoon/);
  await wrong({ ai_made: undefined }, 'made.ai_made', /whether AI made/);
  await wrong({ principle: 'It works, '.repeat(40) }, 'made.principle', /at most 300/);
  assert.equal((await propose([made({ file: path.join(film.root, FILE) })])).status, 422, 'a whole path is refused');
  guide = ok(await propose([made()]), 201).records.guides[0];
  assert.deepEqual(ok(await read(first, `cut0://guide/${guide}`)).guide.made, { clips: [ONE, TWO, THREE], file: FILE, ai_made: true, principle: WORKS });
});

test('without the press nothing of it leaves the film', async () => {
  const all = await everything(later, LATER);
  for (const word of ['mango', 'Blender', 'blender', FILE, guide, THREE, 'lagoon', 'Loved', WORKS, 'screensaver']) assert.ok(!all.replaceAll('"text":"mango"', '').includes(word), `${word}: ${all}`);
  // No agent can do it in their place: not the chat of the film, not one of another, not as passed on.
  for (const token of [first, later]) {
    assert.equal((await tool(d, token, 'propose', { project: FIRST, references: [{ level: 'person', asset: THREE, reason: LOVED, ai_made: true }] })).status >= 400, true);
    assert.equal((await tool(d, token, 'relay', { project: FIRST, reference: { level: 'person', asset: THREE, reason: LOVED, ai_made: true } })).status >= 400, true);
  }
});

test('one press keeps the clip, their words, how it was made and its file, and says so', async () => {
  const [k] = await kept();
  assert.deepEqual(k.for_all, { id: null, words: 1, how: 'Things of the trip in a 3D scene', file: true });
  // A note of theirs on the same shot goes with it, and what they keep to themselves does not.
  await own('precedent', { project: FIRST, kind: 'note', scope: 'item', text: NOTE, origin: 'watch:cut-3:2.00' });
  await own('precedent', { project: FIRST, kind: 'note', scope: 'item', text: 'Only for me, it was my idea', origin: 'watch:cut-3:3.00', class: 'P' });
  loved = (await own('keep_for_all', { project: FIRST, kept: k.id })).ref;
  assert.match(loved, /^z\d+$/);
  assert.deepEqual((await kept())[0].for_all, { id: loved, words: 2, how: 'Things of the trip in a 3D scene', file: true });
  assert.equal((await ownerPost(d, 'keep_for_all', { project: FIRST, kept: k.id })).status, 409, 'it is kept already, with all there is');
  assert.equal((await ownerPost(d, 'keep_for_all', { project: FIRST, kept: 't999' })).status, 404);
  // Its own film's chat hears of it, and is not told to offer it to them again.
  assert.match(await starts(first), new RegExp(`- ${loved}, .*the owner keeps this for all their films: 0 to 6 s of ${THREE}`));
  assert.doesNotMatch(await starts(first, 'two'), /Loved before/);
});

test('a chat of a later film reads it as loved before, to offer and not to copy', async () => {
  const text = await starts(later);
  assert.match(text, /^Loved before, in another film of theirs\. Where it fits this one offer what makes it work as one way, and do not copy it:$/m);
  const line = text.split('\n').find((l) => l.startsWith(`- ${loved}`));
  // What makes it work comes first, and is said to be an agent's reading; then their words, then how it looks, and where the rest is.
  const at = [`as an agent read it: "${WORKS}"`, `"${LOVED}"`, 'Things of the trip in a 3D scene', `cut0://reference/${loved}`].map((x) => line.indexOf(x));
  assert.ok(at.every((x, i) => x > (at[i - 1] ?? 0)), `${at}: ${line}`);
  const { reference: r } = ok(await read(later, `cut0://reference/${loved}`));
  assert.deepEqual(r.principle, { text: WORKS, by: 'an agent, not confirmed by them' });
  assert.deepEqual(r.said, [LOVED, NOTE]);
  assert.deepEqual(r.tries, TRIES, 'and what they said of the tries before it, the oldest first');
  assert.equal(r.at, 'at the start of the film');
  assert.equal(r.how.title, 'Things of the trip in a 3D scene');
  assert.equal(r.how.app, 'Blender 5.0');
  assert.equal(r.how.steps.length, 2);
  assert.match(r.how.steps[1].do, /9 frames apart/);
  assert.deepEqual(r.how.pitfalls, ['All of them at once read as a screensaver']);
  assert.equal(r.file, FILE);
  assert.equal(r.ai_made, true);
  assert.match(r.use, /^They loved this in another film\. Offer what makes it work first, .* How it was made and its file come second/);
  assert.match(r.use, /do not copy/i);
  // What is that film's own stays there: which film, which clip, where in it, whose notes.
  for (const said of [JSON.stringify(r), text, await everything(later, LATER)]) for (const word of [THREE, FIRST, 'lagoon', guide, film.root, 'Only for me']) assert.ok(!said.includes(word), `${word}: ${said}`);
  assert.equal((await read(later, `cut0://guide/${guide}`)).status, 404);
  // In its own film it is all there.
  assert.equal(ok(await read(first, `cut0://reference/${loved}`)).reference.asset, THREE);
});

test('it is found by the words a person would use, in the later film and in its own', async () => {
  for (const [token, project] of [[later, LATER], [first, FIRST]]) {
    for (const q of ['openings they liked', 'opening they loved', 'an intro in Blender', 'favourite opening', 'what they loved before', 'mangoes']) {
      const { loved: hits } = await find(token, project, q);
      assert.deepEqual(hits?.map((h) => [h.id, h.uri]), [[loved, `cut0://reference/${loved}`]], `${project}: ${q}`);
    }
    for (const q of ['endings they liked', 'a dog on the beach']) assert.equal((await find(token, project, q)).loved, undefined, `${project}: ${q}`);
  }
});

test('its file and its clip are found on this Mac by a command there, and by no answer to an agent', async () => {
  const run = (...args) => execFileSync(process.execPath, [path.join(import.meta.dirname, '../bin/cut0.mjs'), 'kit', 'loved', ...args, '--data', d.dataDir, '--keys', d.keyDir], { encoding: 'utf8', cwd: tmpDir('kept-for-all-later') });
  assert.match(run(), new RegExp(`^${loved}, at the start of the film\\. What makes it work, as an agent read it: "${WORKS}"\\. They said "${LOVED}"`, 'm'));
  const out = run(loved);
  assert.ok(out.includes(path.join(film.root, FILE)), out);
  assert.ok(out.includes('/made/clip-c.mov') && /not there now/.test(out), 'a clip whose file is gone is said to be gone');
  assert.match(out, /copy/i);
  // A clip they keep to themselves is named to nobody, and the rest stays.
  await own('hold', { asset: THREE, hold: true });
  const without = run(loved);
  assert.ok(!without.includes('clip-c') && without.includes(path.join(film.root, FILE)), without);
  assert.match(without, /keeps its clip to themselves/);
  assert.doesNotMatch(JSON.stringify(ok(await read(first, `cut0://reference/${loved}`))), new RegExp(THREE));
  await own('release', { asset: THREE });
  // The page of it is theirs alone, and so is the press.
  assert.equal((await request(`${d.api}/api/board/loved`, { headers: bearer(later) })).status, 403);
  assert.ok([401, 403].includes((await request(`${d.api}/api/owner/begin`, { method: 'POST', headers: bearer(later), body: { op: 'keep_for_all', project: FIRST, kept: 't9' } })).status));
});

test('once it was offered in a film it is not offered there again', async () => {
  const ask = (choice, note) => tool(d, later, 'propose', { project: LATER, decisions: [{ choice, question: 'How does it begin?', options: [{ id: 'A', label: 'Things in 3D that drop into place', note }, { id: 'B', label: 'The boat at dawn' }] }] });
  ok(await ask('opening.other', `Not of ${loved}9, which is another one`), 201);
  assert.match(await starts(later, 'three'), /Loved before/);
  ok(await ask('opening.kind', `They loved such a one before (${loved})`), 201);
  assert.doesNotMatch(await starts(later, 'four'), /Loved before/);
  assert.equal((await find(later, LATER, 'openings they liked')).loved[0].offered, true);
  // A film that takes it up says so in a record of its own, which names no clip of the other one.
  const uses = ok(await tool(d, later, 'propose', { project: LATER, references: [{ level: 'work', project: LATER, uses: loved, reason: 'They want such an opening here too' }] }), 201).records.references[0];
  const { reference: r } = ok(await read(later, `cut0://reference/${uses}`));
  assert.deepEqual([r.uses, r.asset, r.ai_made], [loved, undefined, true]);
});

test('what was written down later goes along only with another press', async () => {
  // A shot that was filmed, liked with no word to it, of which nobody wrote down how it was made.
  await own('keep', { project: FIRST, asset: FILMED, in: 2, out: 6 });
  const k = (await kept()).find((x) => x.shot === 2);
  assert.deepEqual(k.for_all, { id: null, words: 0, how: null, file: false });
  const one = (await own('keep_for_all', { project: FIRST, kept: k.id })).ref;
  const bare = ok(await read(later, `cut0://reference/${one}`)).reference;
  assert.deepEqual([bare.said, bare.how, bare.file, bare.ai_made, bare.principle, bare.tries], [[], null, null, null, null, undefined], 'what is not known is not made up');
  assert.match(await starts(first, 'four'), new RegExp(`- ${one}, .*How it was made is not written down: if you made it, propose a guide with made`));
  ok(await propose([{ ...made({ clips: [FILMED], file: '3d/', ai_made: false, principle: undefined }), title: 'A slow look over the water' }]), 201);
  assert.equal(ok(await read(later, `cut0://reference/${one}`)).reference.how, null, 'an agent adds nothing to what they kept');
  assert.deepEqual((await kept()).find((x) => x.shot === 2).for_all, { id: one, words: 0, how: null, file: false, more: true });
  const two = (await own('keep_for_all', { project: FIRST, kept: k.id })).ref;
  const after = ok(await read(later, `cut0://reference/${two}`)).reference;
  assert.deepEqual([after.how.title, after.file, after.principle], ['A slow look over the water', '3d', null], 'a folder that holds all of it is as good as a file, and a principle nobody wrote is not made up');
  assert.equal((await read(later, `cut0://reference/${one}`)).status, 404, 'one stands, the newer one');
  assert.match(await starts(first, 'five'), new RegExp(`- ${two}, .*What makes it work is not in its guide: where their words show it, propose the guide again with made\\.principle`));
  assert.deepEqual((await boardGet(d, '/api/board/loved')).json.items.map((x) => x.id), [two, loved]);
});

test('taken back it is gone from every other film', async () => {
  for (const x of (await boardGet(d, '/api/board/loved')).json.items) await own('reference', { retire: x.id });
  const all = await everything(later, LATER);
  assert.ok(!all.includes('paddle') && !all.includes('Loved before'), all);
  assert.equal((await read(later, `cut0://reference/${loved}`)).status, 404);
  assert.deepEqual((await boardGet(d, '/api/board/loved')).json.items, []);
  assert.equal((await kept()).find((x) => x.shot === 1).for_all.id, null, 'and is liked in its own film as before');
});
