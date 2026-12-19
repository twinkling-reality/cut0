// What is kept private beside a record that is open: the name of a part, what is said of a version's export,
// a change of the film asked for privately. And what hangs on a clip that left the film with its folder.
// Each is read by a second agent of the film, with nothing shared.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { boardGet, mint, ownerPost, startTestDaemon, tool } from './helpers.mjs';
import { makePrivateFilm } from './private-made.mjs';
import { tempDir } from './temp-folder.mjs';
import { DAEMON, extractorActor } from '../src/store.mjs';

let d, f, dir, writer, second;
const range = (a, x, y) => `cut0://range/${a}/${x}-${y}`;
const read = async (uri) => (await tool(d, second, 'read', { uri })).text;
const propose = async (body, status = 201) => { const r = await tool(d, writer, 'propose', { project: 'film', ...body }); assert.equal(r.status, status, r.text); return r.json; };
const own = async (op, body) => { const r = await ownerPost(d, op, { project: 'film', ...body }); assert.equal(r.status, 201, r.text); return r.json; };
const version = async (label, more = {}) => (await propose({ branches: [{ scene: f.opening, label, rationale: 'calm', ranges: [range(f.b, 0, 1)], ...more }] })).records.branches[0];
const probe = extractorActor('probe', 'ffprobe', 'test');

before(async () => {
  dir = tempDir('private-told');
  d = await startTestDaemon('private-told', { dataDir: path.join(dir, 'data'), keyDir: path.join(dir, 'keys'), claudeProjects: path.join(dir, 'none') });
  f = await makePrivateFilm(d, dir);
  writer = await mint(d, 'writer');
  second = await mint(d, 'second', ['read']);
});
after(async () => { await d?.stop(); });

test('the private name of a part is not told where a rule is measured in it', async () => {
  const rule = await own('precedent', { kind: 'rule', text: 'No shot under a second' });
  await own('check', { measure: 'shot.length', min: 1, precedent: rule.ref });
  for (const to of [2, 1]) await version(`To ${to}`, { scene: f.hidden, ranges: [range(f.b, 0, to)] });
  const told = await read('cut0://learning/film');
  assert.match(told, new RegExp(`\\b${f.hidden}\\b`), 'the part is in it');
  assert.doesNotMatch(told, /quokkascene/);
  // The owner's own page has it.
  assert.match((await boardGet(d, '/api/board/learning?project=film')).text, /quokkascene/);
});

test('what is said privately of the export of an open version is withheld, and only that', async () => {
  const b = await version('Exported');
  const told = async () => `${await read('cut0://story/film')} ${await read(`cut0://branch/${b}`)} ${await read(`cut0://explain/film?version=${b}`)} ${await read(`cut0://history/film/${f.opening}`)}`;
  await propose({ version_states: [{ branch: b, export: { name: 'openfile' } }] });
  assert.match(await told(), /openfile/);
  await propose({ version_states: [{ branch: b, export: { name: 'quokkaexport' }, class: 'P' }] });
  assert.doesNotMatch(await told(), /quokkaexport/);
  // With a file of the owner's, which is kept from every agent, its name beside it is as he said it.
  const file = path.join(dir, 'numbat.mov');
  fs.writeFileSync(file, 'made up');
  await own('version_state', { branch: b, export: { name: 'quokkaowner', file }, class: 'P' });
  assert.doesNotMatch(await told(), /quokkaowner|numbat/);
  await own('version_state', { branch: b, export: { name: 'saidopenly', file } });
  assert.match(await told(), /saidopenly/);
  assert.doesNotMatch(await told(), /numbat/);
});

test('a change of the film asked for privately is private whole: its names and its reason, whatever the change', async () => {
  const { store } = d;
  const p = 'third', sequence = 'a00000000000000b1', fcp = extractorActor('fcp-library', 'test', '1');
  store.createProject(DAEMON, { id: p });
  store.recordAsset(probe, p, { id: f.a, path: f.media['clip30.mp4'], type: 'video', probe: { duration: 4, rate: '30', width: 320, height: 180, sound: true } });
  store.recordAsset(fcp, p, { id: sequence, path: 'fcp://library/test/project/3', type: 'sequence', probe: { duration: 4, rate: '30' } });
  store.observe(store.startRun(fcp, p, { asset: sequence, params: { library: 'test' } }), [
    { name: 'fcp.sequence', about: { asset: sequence, in: null, out: null }, value: { project: '3', frame_duration: '1/30', fps: 30, duration: 4 } },
    { name: 'fcp.placement', about: { asset: sequence, in: '0', out: '4' }, value: { item: 'i1', kind: 'clip', lane: 0, connected_to: null, files: [range(f.a, 0, 4)], sources: [range(f.a, 0, 4)] } },
  ]);
  const made = await tool(d, writer, 'film_parts', { project: p, patch: [{ op: 'upsert_part', name: 'Played', current: sequence }] });
  assert.equal(made.status, 201, made.text);
  const scene = made.json.scenes[0].id;
  const ask = (body) => propose({ project: p, scenes: [{ scene, class: 'P', ...body }] });
  const split = await ask({ action: 'split', at_s: 1, names: ['quokkaleft', 'right'], reason: 'quokkasplit' });
  await ask({ action: 'divide', at_s: [1], names: ['quokkain', 'out'], reason: 'quokkadivide' });
  await ask({ action: 'planned_after', planned_after: null, reason: 'quokkaafter' });
  assert.doesNotMatch(await read(`cut0://story/${p}`), /quokka/);
  // The owner's yes makes the scenes as they were asked for: their names stay his.
  const story = async () => (await boardGet(d, `/api/board/story?project=${p}`)).text;
  assert.match(await story(), /quokkasplit/);
  const yes = await ownerPost(d, 'scene_answer', { project: p, proposal: split.records.scenes[0], answer: 'accept' });
  assert.equal(yes.status, 201, yes.text);
  assert.match(await story(), /quokkaleft/);
  assert.doesNotMatch(await read(`cut0://story/${p}`), /quokka/);
});

test('what is promised with a clip, or linked from it, leaves the film with its folder and is back with it', async () => {
  const folder = path.join(dir, 'gone'), out = 'a00000000000000e2';
  fs.mkdirSync(folder);
  d.store.addFolder(DAEMON, 'film', { path: folder });
  d.store.recordAsset(probe, 'film', { id: out, path: path.join(folder, 'x.mov'), type: 'video', probe: { duration: 4, rate: '30', width: 320, height: 180, sound: true } });
  const promise = await own('setup', { range: range(out, 0, 1), promise: 'numbatpromise' });
  await propose({ links: [{ from: range(out, 0, 1), to: 'j-cut', relation: 'uses', note: 'numbatlink' }] });
  const told = async () => `${await read(`cut0://setup/${promise.ref}`)} ${await read('cut0://concept/j-cut')}`;
  const before = await told();
  assert.ok(/numbatpromise/.test(before) && /numbatlink/.test(before), before);
  await own('take_out', { folder });
  assert.doesNotMatch(await told(), /numbat/);
  // The same folder added again.
  await own('ingest', { folder });
  assert.equal(await told(), before);
});
