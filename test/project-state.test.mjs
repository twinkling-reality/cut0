// Project last_worked in the store, activity log and board state: null for an empty project,
// latest timestamp across events, activity calls and jobs, preserved across rebuild and restart,
// and cleanly upgraded when opening a database whose projects view lacked the column.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { tmpDir, startTestDaemon, boardGet, ownerPost, tool } from './helpers.mjs';
import { openStore, DAEMON, agentActor } from '../src/store.mjs';

const lane = agentActor('lane-a', { tool: 'test-model', version: '1' });

test('store tracks last_worked across events, activity calls, jobs, rebuild and schema upgrade', () => {
  const dir = tmpDir('project-last-worked');
  const dbFile = path.join(dir, 'cut0.db');
  const s = openStore(dbFile);
  s.createProject(DAEMON, { id: 'empty', title: 'Empty' });
  s.createProject(DAEMON, { id: 'worked', title: 'Worked' });

  // Brand-new empty projects have last_worked: null.
  assert.equal(s.getProject('empty').last_worked, null);
  assert.equal(s.getProject('worked').last_worked, null);

  // Event-based work updates only the worked project.
  const [c1] = s.propose(lane, 'worked', [{ subject: 'project', predicate: 'mood', value: 'warm' }]);
  const evTime = s.getClaim(c1).time;
  assert.equal(s.getProject('empty').last_worked, null);
  assert.equal(s.getProject('worked').last_worked, evTime);

  // Later owner event advances last_worked.
  const futureEvent = new Date(Date.parse(evTime) + 5000).toISOString();
  s.ownerWords({ project: 'worked', text: 'keep it quiet' });
  const wordsTime = s.listOwnerWords({ project: 'worked' }).at(-1).time;
  assert.ok(s.getProject('worked').last_worked >= wordsTime);

  // Rebuild preserves projects.last_worked with zero drift.
  const snap = s.snapshot();
  assert.deepEqual(s.rebuildViews().changed, []);
  assert.deepEqual(s.snapshot(), snap);

  // A read-only activity call later than the event advances last_worked.
  const callTime = new Date(Date.parse(futureEvent) + 5000).toISOString();
  s.activity.record({ time: callTime, ctx: { lane: 'lane-a', via: 'http' }, tool: 'find', args: { project: 'worked', type: 'claim' }, result: { items: [] }, ms: 1 });
  assert.equal(s.getProject('worked').last_worked, callTime);
  assert.equal(s.getProject('empty').last_worked, null);

  // A job on a project advances last_worked too.
  const job = s.enqueueJob({ project: 'empty', kind: 'scan', ref: '/synthetic/dir' });
  assert.equal(s.getProject('empty').last_worked, job.created);
  const doneJob = s.finishJob(job.id, 'done');
  assert.equal(s.getProject('empty').last_worked, doneJob.ended);

  // Simulate an older database whose projects table lacked last_worked: reopening upgrades cleanly.
  const expectedWorked = s.getProject('worked').last_worked;
  s.db.exec('DROP TABLE projects; CREATE TABLE projects (id TEXT PRIMARY KEY, event INTEGER NOT NULL, time TEXT NOT NULL, actor TEXT NOT NULL, title TEXT NOT NULL);');
  s.close();

  const reopened = openStore(dbFile);
  assert.equal(reopened.getProject('worked').last_worked, expectedWorked);
  assert.equal(reopened.getProject('empty').last_worked, doneJob.ended);
  assert.deepEqual(reopened.rebuildViews().changed, []);
  reopened.close();
});

test('GET /api/board/state and cut0://projects return last_worked across events, read-only calls and daemon restart', async () => {
  const dir = tmpDir('project-state-daemon');
  const dataDir = path.join(dir, 'data');
  const keyDir = path.join(dir, 'keys');
  let d = await startTestDaemon('project-state-1', { dataDir, keyDir, fcpWatch: false });
  try {
    d.store.createProject(DAEMON, { id: 'idle-work', title: 'Idle Work' });
    d.store.createProject(DAEMON, { id: 'active-work', title: 'Active Work' });

    let state = await boardGet(d, '/api/board/state');
    assert.equal(state.status, 200, state.text);
    const byId = (res, id) => res.json.projects.find((p) => p.id === id);
    assert.equal(byId(state, 'idle-work').last_worked, null);
    assert.equal(byId(state, 'active-work').last_worked, null);

    // Event-based work on active-work (owner setting).
    const setRes = await ownerPost(d, 'setting', { project: 'active-work', name: 'share.private', value: false });
    assert.equal(setRes.status, 201, setRes.text);
    state = await boardGet(d, '/api/board/state');
    assert.equal(byId(state, 'idle-work').last_worked, null);
    assert.equal(byId(state, 'active-work').last_worked, setRes.json.time);

    // Wait a few ms and make a read-only activity call on active-work.
    await new Promise((r) => setTimeout(r, 15));
    const findRes = await tool(d, d.leadToken, 'find', { project: 'active-work', type: 'claim' });
    assert.equal(findRes.status, 200, findRes.text);
    const latestCall = d.store.activity.list({ project: 'active-work', limit: 1 }).items[0];
    assert.ok(latestCall && latestCall.time > setRes.json.time);

    state = await boardGet(d, '/api/board/state');
    assert.equal(byId(state, 'idle-work').last_worked, null);
    assert.equal(byId(state, 'active-work').last_worked, latestCall.time);

    // cut0://projects also carries last_worked.
    const readRes = await tool(d, d.leadToken, 'read', { uri: 'cut0://projects' });
    assert.equal(readRes.status, 200, readRes.text);
    assert.equal(readRes.json.projects.find((p) => p.id === 'idle-work').last_worked, null);
    assert.equal(readRes.json.projects.find((p) => p.id === 'active-work').last_worked, latestCall.time);

    const expected = latestCall.time;
    await d.stop();
    d = null;

    // Restart daemon on the same dataDir and keyDir: last_worked survives restart and rebuild.
    d = await startTestDaemon('project-state-2', { dataDir, keyDir, fcpWatch: false });
    state = await boardGet(d, '/api/board/state');
    assert.equal(state.status, 200, state.text);
    assert.equal(byId(state, 'idle-work').last_worked, null);
    assert.equal(byId(state, 'active-work').last_worked, expected);
    assert.equal(d.store.verifyChain().ok, true);
  } finally {
    await d?.stop();
  }
});
