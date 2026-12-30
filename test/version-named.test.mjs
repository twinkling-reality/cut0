// A version by the name it goes by: the person, the letter, the file and the agent's own list say "cut-3", so every address that asks for a version takes
// it; and whom one sees least in it, with what that rests on.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { P, PARTS, idOf, knownOf, movingFilm, row, tableOf } from './two-cuts-made.mjs';
import { compareVersions } from '../src/compare.mjs';
import { presenceOfProject } from '../src/presence.mjs';
import { createGraphDoor } from '../src/door-graph.mjs';
import { shotsOfVersion } from '../src/shots.mjs';
import { planFilmPatch } from '../src/film-parts.mjs';
import { agentActor } from '../src/refusal.mjs';
import { hide, within } from '../src/own-film.mjs';

function sent(at, name, day) { const dir = path.join(at, 'film/v1/sent', name); fs.mkdirSync(dir, { recursive: true }); let starts = 0; const parts = Object.keys(PARTS).map((p) => { fs.copyFileSync(tableOf(at, p), path.join(dir, path.basename(tableOf(at, p)))); starts += 192; return { name: p, frames: 192, starts: starts - 192 }; }); fs.writeFileSync(path.join(dir, 'SENT.json'), JSON.stringify({ date: `2026-06-0${day}T10:00:00Z`, parts })); fs.writeFileSync(path.join(at, 'film/v1/LAST-SENT.txt'), `renders/${name}.mp4\n`); }
let made; const film = () => { if (made) return made; const at = movingFilm(); const store = knownOf(at); sent(at, 'cut-1', 1); row(at, 'Back', 'V2', () => ({ file: 'Footage/c1.mp4', src_in: 5, src_out: 7 })); sent(at, 'cut-2', 2); return (made = { at, store, agent: createGraphDoor({ store }).reader() }); };

test('a cut is found by the name it was sent under, by its file and by its letter, wherever a version is asked for', () => {
  const { store, agent } = film(); for (const version of ['cut-2', 'CUT-2', 'renders/cut-2.mp4', 'cut-2-phone.mp4']) { const v = presenceOfProject(store, P, { version, reader: agent }).version; assert.equal(v.label, 'cut-2', version); assert.equal(v.duration_s, 24); }
  const { clips_added, clips_removed } = compareVersions(store, P, 'cut-1', 'cut-2', { reader: agent }); assert.deepEqual([clips_added.length, clips_removed.length], [1, 1], JSON.stringify({ clips_added, clips_removed })); assert.equal(clips_added[0].asset, idOf(1)); assert.equal(clips_removed[0].asset, idOf(3));
  assert.equal(shotsOfVersion(store, P, 'cut-1', { reader: agent }).shots.length, 12);
});

test('a name of nothing is answered with the names there are, and one of two with both', () => {
  const { store, agent } = film(); const ask = (version) => { try { presenceOfProject(store, P, { version, reader: agent }); } catch (e) { return e.problems[0].fix; } return 'no refusal'; };
  assert.match(ask('cut-9'), /^"cut-9" is no version in made\. There are cuts that were sent: cut-1, cut-2\. A version is a cut by the name it was sent under, or b<n>/); assert.ok(ask('cut-9').length < 420);
  const parts = store.addFilmParts(agentActor('writer'), P, planFilmPatch(store, P, { patch: ['Lake', 'Town'].map((name) => ({ op: 'upsert_part', name, current: null })) }, { owner: false })).scenes.map((x) => x.id); const [calm, other] = parts.map((scene, i) => store.addBranch(agentActor('writer'), P, { scene, label: 'Calm', rationale: 'it is calm', ranges: [`cut0://range/${idOf(1 + i)}/0-1`] }).id);
  assert.match(ask('Calm'), new RegExp(`^2 versions are called "Calm": ${calm} in ${parts[0]}, ${other} in ${parts[1]}\\. Give the id`)); const loud = store.addBranch(agentActor('writer'), P, { scene: parts[0], label: 'Loud one', rationale: 'it is loud', ranges: [`cut0://range/${idOf(2)}/0-1`] }).id; assert.equal(presenceOfProject(store, P, { version: 'loud one', reader: agent }).version.duration_s, 1); assert.match(ask('quiet one'), new RegExp(`versions of parts: ${calm} "Calm", ${other} "Calm", ${loud} "Loud one"`));
  // A label that is private is not told to who may not have it, neither by a list nor by being found.
  store.addBranch(agentActor('writer'), P, { scene: parts[0], label: 'Quokka', rationale: 'it is quiet', ranges: [`cut0://range/${idOf(2)}/0-1`], class: 'P' }); assert.equal(presenceOfProject(store, P, { version: 'quokka', reader: agent }).version.duration_s, 1); store.ownerSetting({ project: P, name: 'share.private', value: false }); const blind = createGraphDoor({ store }).reader(); for (const v of ['quokka', 'nothing']) assert.throws(() => presenceOfProject(store, P, { version: v, reader: blind }), (e) => !/Quokka/.test(e.problems[0].fix) && /is no version in made/.test(e.problems[0].fix), v); store.ownerSetting({ project: P, name: 'share.private', value: true });
});

test('a version labelled with an address of cut0 is found by all of it, and never by its last piece, which names something else', () => {
  const { store, agent } = film(); const find = (version) => presenceOfProject(store, P, { version, reader: agent }).version.duration_s;
  store.addBranch(agentActor('writer'), P, { scene: 'film', label: 'cut0://decision/d7', rationale: 'it answers a question', ranges: [`cut0://range/${idOf(2)}/0-1`] });
  assert.equal(find('cut0://decision/d7'), 1);
  assert.throws(() => find('d7'), (e) => /^"d7" is no version in made\./.test(e.problems[0].fix));
});

test('a version called like a record of a film its chat does not hear of is found by that name, as it would be if there were no such film', () => {
  const { store, agent } = film();
  store.addBranch(agentActor('writer'), P, { scene: 'film', label: 'rt7', rationale: 'it was made on the seventh try', ranges: [`cut0://range/${idOf(2)}/0-1`] });
  const find = (elsewhere) => within([P], () => presenceOfProject(store, P, { version: hide({ version: 'rt7' }, elsewhere).args.version, reader: agent }).version.duration_s);
  assert.equal(find(() => false), 1);
  assert.equal(find((id) => id === 'rt7'), 1);
});

test('whom one sees least is said with who is nearly level and what it rests on, and as not known where it is not', () => {
  const { store, agent } = film(); const least = (version) => presenceOfProject(store, P, { version, reader: agent }).version.least;
  const one = least('cut-1'); assert.deepEqual(one.people.map((p) => [p.who, p.seconds]), [['Ann', 10], ['Person 2', 10]]); assert.match(one.line, /^Seen least in cut-1, nearly level: Ann, 10 s; Person 2, 10 s\. It rests on faces, looked for in 6 of its 8 clips\. Not sure: faces were not looked for in 2 of its clips\. To be surer: /);
  const two = least('cut-2'); assert.match(two.line, /^Seen least in cut-2: Person 2, 8 s\. Then Ann, 12 s\./); const { before } = presenceOfProject(store, P, { version: 'cut-2', reader: agent }).version; assert.equal(before.version, 'cut-1'); assert.ok(before.lines.some((l) => /Ann is in 12 s, 2 s more\./.test(l)), before.lines.join(' '));
  // Faces are off: nothing is guessed, and it says what would let it know.
  store.ownerSetting({ project: P, name: 'vision.faces', value: false }); const none = least('cut-2'); assert.deepEqual(none.people, []); assert.equal(none.sure, false); assert.match(none.line, /^Whom one sees least in cut-2 cannot be said: nobody is known in its \d clips, and faces are not looked for in this film.*To know it: the owner lets cut0 look for faces \(setting vision\.faces\), or an agent notes who is in a clip it has looked at, with propose, range_facts of the kind "person"\.$/);
  store.ownerSetting({ project: P, name: 'vision.faces', value: true });
});
