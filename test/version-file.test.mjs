// A file for Final Cut Pro belongs to the version it is of: the export names the version, or is of the
// version with the same ranges, and every read of that version has the file.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startTestDaemon, ownerPost, tool, mint, boardGet, request, bearer } from './helpers.mjs';
import { DAEMON, extractorActor } from '../src/store.mjs';

let d;
let agent;
let other;
const clip = `a${'0'.repeat(14)}c1`;
let scene;
const ok = (r, n = 200) => { assert.equal(r.status, n, r.text); return r.json; };
const version = async (label, ranges, token = agent) => ok(await tool(d, token, 'propose', { project: 'demo', branches: [{ scene, label, rationale: `why ${label}`, ranges: ranges.map(([a, b]) => ({ asset: clip, in: a, out: b })) }] }), 201).records.branches[0];
const file = (args, token = agent) => tool(d, token, 'export_fcpxml', { project: 'demo', ...args });
const read = async (uri, token = agent) => ok(await request(`${d.api}/api/read?uri=${encodeURIComponent(uri)}`, { headers: bearer(token) }));
const onBoard = async (id) => {
  const all = [];
  const walk = (n) => { for (const c of n.choices ?? []) all.push(...c.options); for (const x of n.children ?? []) walk(x); };
  walk(ok(await boardGet(d, '/api/board/story?project=demo')).film);
  return all.find((o) => o.branch === id);
};

before(async () => {
  d = await startTestDaemon('version-file', { fcpWatch: false, claudeCode: false, workFolders: false });
  d.store.createProject(DAEMON, { id: 'demo', title: 'Demo' });
  d.store.recordAsset(extractorActor('probe', 'ffprobe', 'test'), 'demo', { id: clip, path: '/made-up/clip.mov', type: 'video', probe: { duration: 90, rate: '30', width: 1920, height: 1080, audio: 'aac', sound: { codec: 'aac', channels: 2, rate: 48000, stream: 0 } } });
  ok(await ownerPost(d, 'scene', { project: 'demo', action: 'add', name: 'Opening' }), 201);
  scene = d.store.sceneRows('demo').find((r) => r.name === 'Opening').id;
  agent = await mint(d, 'lane-cut', ['read', 'propose', 'export']);
  other = await mint(d, 'lane-other', ['read', 'propose', 'export']);
});
after(() => d?.stop());

test('an export names its version, takes its ranges from it, and every read of the version has the file', async () => {
  const b = await version('slow open', [[0, 1], [1.5, 2]]);
  assert.equal((await onBoard(b)).export, null);
  const x = ok(await file({ name: 'slow open', version: b }), 201);
  assert.equal(x.version, b);
  assert.equal(x.clips, 2);
  assert.match(x.line, new RegExp(`the file of ${b}`));
  assert.deepEqual((await read(`cut0://branch/${b}`)).branch.export, { id: x.id });
  const o = await onBoard(b);
  assert.equal(o.export.id, x.id);
  assert.equal(o.export.export_name, 'slow open');
  const got = await boardGet(d, o.export.url);
  assert.equal(got.status, 200);
  assert.match(got.text, /<fcpxml /);
});

test('an export that names no version is the file of the version with the same ranges, and of none when none has them', async () => {
  const b = await version('quick open', [[0.5, 1], [0, 0.5]]);
  const x = ok(await file({ name: 'quick', ranges: [{ asset: clip, in: '0.5', out: 1 }, `cut0://range/${clip}/0-1/2`] }), 201);
  assert.equal(x.version, b);
  assert.equal((await onBoard(b)).export.id, x.id);
  const none = ok(await file({ name: 'loose', ranges: [{ asset: clip, in: 0, out: 0.5 }] }), 201);
  assert.equal(none.version, undefined);
  assert.match(none.line, /of no version/);
  assert.equal((await onBoard(b)).export.id, x.id);
});

test('the newest file is the one a version gives, also after the person said something about the version', async () => {
  const b = await version('third', [[0, 0.7]]);
  ok(await file({ name: 'third a', version: b }), 201);
  ok(await ownerPost(d, 'version_state', { project: 'demo', branch: b, verdict: { status: 'accept', text: 'this one' } }), 201);
  const x = ok(await file({ name: 'third b', version: b }), 201);
  const o = await onBoard(b);
  assert.equal(o.export.id, x.id);
  assert.equal(o.export.export_name, 'third b');
  // A file of a version of another lane is a file of it too.
  const y = ok(await file({ name: 'third c', version: b }, other), 201);
  assert.equal((await onBoard(b)).export.id, y.id);
});

test('a version that plays something else, is not there or holds no ranges is refused, and nothing is written', async () => {
  const b = await version('fourth', [[0, 0.9]]);
  const had = d.store.listExports('demo').length;
  const odd = await file({ name: 'no', version: b, ranges: [{ asset: clip, in: 0, out: 1 }] });
  assert.equal(odd.status, 409, odd.text);
  assert.match(odd.text, new RegExp(`${b} plays other ranges`));
  assert.equal((await file({ name: 'no', version: 'b999999' })).status, 404);
  assert.equal((await file({ name: 'no', version: 'fourth' })).status, 422);
  const plan = ok(await tool(d, agent, 'propose', { project: 'demo', branches: [{ scene, label: 'a plan', rationale: 'later', state: 'not built' }] }), 201).records.branches[0];
  const empty = await file({ name: 'no', version: plan });
  assert.equal(empty.status, 409, empty.text);
  assert.equal(d.store.listExports('demo').length, had);
  const dry = ok(await file({ name: 'look', version: b, dry_run: true }));
  assert.equal(dry.version, b);
  assert.equal(d.store.listExports('demo').length, had);
});
