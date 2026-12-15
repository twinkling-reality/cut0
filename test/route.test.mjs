// shares transcript lines or private records never routes through Fireworks.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { tmpDir, startTestDaemon, request, board, ownerPost } from './helpers.mjs';
import { validateSetting } from '../src/records.mjs';
import { DAEMON } from '../src/store.mjs';

let d;
let dir;

const setting = (project, name, value) => ownerPost(d, 'setting', { project, name, value });
async function set(project, name, value) {
  const r = await setting(project, name, value);
  assert.equal(r.status, 201, r.text);
}
// Several owner actions in one begin and finish.
async function batch(ops) {
  const headers = board(d);
  const begin = await request(`http://127.0.0.1:${d.port}/api/owner/begin`, { method: 'POST', body: { ops }, headers });
  if (begin.status !== 200) return begin;
  return request(`http://127.0.0.1:${d.port}/api/owner/finish`, { method: 'POST', body: { challenge: begin.json.challenge, events: begin.json.events }, headers });
}

before(async () => {
  dir = tmpDir('route');
  d = await startTestDaemon('route', { dataDir: path.join(dir, 'data') });
  for (const id of ['speech', 'private', 'both']) d.store.createProject(DAEMON, { id, title: id });
});
after(async () => { await d?.stop(); });

test('run.route is an owner setting of two values, "anthropic" by default', () => {
  assert.deepEqual(validateSetting({ name: 'run.route', value: 'anthropic' }), { name: 'run.route', value: 'anthropic' });
  assert.deepEqual(validateSetting({ name: 'run.route', value: 'fireworks' }), { name: 'run.route', value: 'fireworks' });
  assert.throws(() => validateSetting({ name: 'run.route', value: 'nexus' }), /run.route is "anthropic" or "fireworks"/);
  assert.throws(() => validateSetting({ name: 'run.route', value: true }), /run.route is/);
  assert.equal(d.store.settingsOf('speech')['run.route'], undefined);
});

test('the route and sharing transcript lines or private records exclude each other: the second is refused with its fix', async () => {
  // Sharing first: the route is refused, and the fix names what to turn off.
  await set('speech', 'share.speech', true);
  const r = await setting('speech', 'run.route', 'fireworks');
  assert.equal(r.status, 409, r.text);
  assert.equal(r.json.problems[0].field, 'value');
  assert.match(r.json.problems[0].fix, /share\.speech is on for speech/);
  assert.match(r.json.problems[0].fix, /Turn share\.speech off, or keep run\.route "anthropic"/);
  await set('speech', 'share.speech', false);
  await set('speech', 'run.route', 'fireworks');
  // The route first: turning sharing on is refused, and nothing is written.
  const events = d.store.db.prepare('SELECT count(*) AS n FROM events').get().n;
  for (const name of ['share.speech', 'share.private']) {
    const s = await setting('speech', name, true);
    assert.equal(s.status, 409, s.text);
    assert.match(s.json.problems[0].fix, new RegExp(`run\\.route is "fireworks" for speech.*never go to Fireworks.*Set run\\.route to "anthropic" first, or keep ${name.replace('.', '\\.')} off`));
  }
  assert.equal(d.store.db.prepare('SELECT count(*) AS n FROM events').get().n, events);
  // Turning sharing off, or the route back, is always fine.
  await set('speech', 'share.private', false);
  await set('speech', 'run.route', 'anthropic');
  await set('speech', 'share.private', true);
  assert.deepEqual(d.store.settingsOf('speech'), { 'run.route': 'anthropic', 'share.private': true, 'share.speech': false });
  // Settings of another project are their own.
  await set('private', 'run.route', 'fireworks');
});

test('one begin and finish cannot set both: the batch is refused as a whole', async () => {
  const r = await batch([{ op: 'setting', project: 'both', name: 'run.route', value: 'fireworks' }, { op: 'setting', project: 'both', name: 'share.private', value: true }]);
  assert.equal(r.status, 409, r.text);
  assert.match(r.json.problems[0].fix, /run\.route is "fireworks" for both/);
  assert.deepEqual(d.store.settingsOf('both'), {});
  const ok = await batch([{ op: 'setting', project: 'both', name: 'run.route', value: 'fireworks' }, { op: 'setting', project: 'both', name: 'run.route', value: 'anthropic' }, { op: 'setting', project: 'both', name: 'share.private', value: true }]);
  assert.equal(ok.status, 201, ok.text);
  assert.deepEqual(d.store.settingsOf('both'), { 'run.route': 'anthropic', 'share.private': true });
});
