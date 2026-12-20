// On a Mac with much open the load is always high. What someone has just added is found, gets its small copies and
// its first look all the same, while the cores are not all in use; everything else waits for the load.
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { tmpDir, waitFor } from './helpers.mjs';
import { createScheduler, levelOf } from '../src/ingest/scheduler.mjs';
import { BUSY, folderProgress } from '../src/ingest/owner.mjs';
import { ownWork } from '../src/agent-work.mjs';
import { DAEMON, extractorActor, openStore } from '../src/store.mjs';

const E = extractorActor('probe', 'ffprobe', 'test');
const id = (n) => `a${String(n).padStart(16, '0')}`;

// The steps of made-up clips of one folder in the order cut0 queues them, with steps that only wait to be let go.
function folder(name, t, opts = {}) {
  const store = openStore(path.join(tmpDir(name), 'cut0.db'));
  store.createProject(DAEMON, { id: 'film', title: 'Film' });
  const add = (kind, ref, more = {}) => store.enqueueJob({ project: 'film', ref, kind, ...more }).id;
  for (const n of [1, 2, 3, 4, 5]) store.recordAsset(E, 'film', { id: id(n), path: `/made-up/footage/clip_${n}.mov`, type: 'video', probe: { type: 'video', duration: 4 } });
  const scan = add('scan', '/made-up/footage');
  add('speech', id(1));
  add('proxy', id(5), { later: true });
  for (const n of [1, 2, 3, 4]) {
    const proxy = add('proxy', id(n), { after: [scan] });
    add('motion', id(n), { after: [scan] });
    const seen = add('vision', id(n), { after: [proxy] });
    add('visual-embed', id(n), { after: [seen] });
  }
  const now = { load: 100, busy: 0.95, pressure: 1, reads: 0 };
  const open = new Map();
  const most = {};
  const step = (job) => new Promise((end) => {
    open.set(job.id, end);
    const n = store.listJobs({ status: 'running' }).filter((j) => j.kind === job.kind).length;
    most[job.kind] = Math.max(most[job.kind] ?? 0, n);
  }).then(() => ({}));
  const kinds = ['scan', 'proxy', 'vision', 'visual-embed', 'speech', 'motion'];
  const s = createScheduler({
    store, handlers: Object.fromEntries(kinds.map((k) => [k, step])), pollMs: 5, pools: { encode: 4, decode: 4, cpu: 4, gpu: 2 },
    loadOf: () => now.load, pressure: async () => now.pressure, cores: { busy: () => { now.reads++; return now.busy; }, anew() {} },
    heavy: { short: async () => false, ask: async () => ({ run: (f) => f(), release() {} }) }, ...opts,
  });
  const running = () => store.listJobs({ status: 'running' }).map((j) => j.kind).sort();
  const polls = (n = 4) => { const from = now.reads; return waitFor(() => now.reads >= from + n); };
  const letGo = async (kind) => { for (const j of store.listJobs({ status: 'running' })) if (j.kind === kind) { open.get(j.id)(); await waitFor(() => store.getJob(j.id).status === 'done'); } };
  t.after(async () => { for (const end of open.values()) end(); await s.stop(); store.close(); });
  s.startLoops();
  return { store, s, now, most, running, polls, letGo };
}

test('over the load limit the folder that was just added goes by the cores: found, copied small two at a time, looked at', async (t) => {
  const { store, s, now, most, running, polls, letGo } = folder('first-steps', t);
  await polls();
  assert.deepEqual(running(), [], 'other programs use nearly all of the cores');
  Object.assign(now, { busy: 0.1, pressure: 2 });
  await polls();
  assert.deepEqual(running(), [], 'the memory is asked first');
  Object.assign(now, { busy: 0.89, pressure: 1 });
  await waitFor(() => running().length === 1);
  assert.match(s.waitNote(), /^waiting on load \(load 100 > limit \d+\), all but the first steps of new footage$/);
  assert.deepEqual(running(), ['scan'], 'speech waits for the load');
  await letGo('scan');
  await waitFor(() => running().length === 2);
  await polls();
  assert.deepEqual(running(), ['proxy', 'proxy'], 'no look before the small copies, and nothing else');
  const far = () => folderProgress(store, 'film', '/made-up/footage', { wait: s.waitNote() });
  assert.equal(far().waiting, undefined, 'a folder whose clips are worked on is not said to wait');
  assert.equal(ownWork(s.pictures('film')), 'Reads in 4 new clips, then looks at the pictures, so that they can be searched.');
  // Cores that fill up stop what is next, not what runs.
  now.busy = 0.97;
  await polls();
  await letGo('proxy');
  await polls();
  assert.deepEqual([running(), far().waiting], [[], BUSY]);
  assert.equal(ownWork(s.pictures('film')), '4 new clips wait to be looked at: other programs use nearly all of this Mac now. It goes on by itself.');
  now.busy = 0.5;
  await waitFor(() => running().length === 2);
  await letGo('proxy');
  await waitFor(() => running().includes('vision'));
  for (let i = 0; i < 20 && store.listJobs({ project: 'film', limit: 100 }).some((j) => ['vision', 'visual-embed'].includes(j.kind) && j.status !== 'done'); i++) {
    await polls();
    assert.ok(running().every((k) => ['vision', 'visual-embed'].includes(k)), running().join());
    await letGo('vision');
    await letGo('visual-embed');
  }
  assert.deepEqual(most, { scan: 1, proxy: 2, vision: 2, 'visual-embed': 1 });
  await polls();
  const left = store.listJobs({ project: 'film', limit: 100 }).filter((j) => j.status === 'queued').map((j) => [j.kind, j.ref]);
  assert.deepEqual(left.map(([k]) => k).sort(), ['motion', 'motion', 'motion', 'motion', 'proxy', 'speech'], 'the rest, and the clip from before, wait');
  // The load goes down: they go on.
  now.load = 0;
  await waitFor(() => running().includes('speech') && running().includes('motion'));
});

test('near the load limit two small copies are still made at once, and a limit of his own holds them back', async (t) => {
  const near = folder('first-near', t);
  near.now.load = Math.min(20, os.availableParallelism()) * 0.95;
  near.now.busy = 0.5;
  await waitFor(() => near.running().includes('scan'));
  await near.letGo('scan');
  await waitFor(() => near.running().length === 2);
  await near.polls();
  assert.deepEqual(near.running(), ['proxy', 'proxy']);
  const own = folder('first-own', t, { loadLimit: 18 });
  own.now.busy = 0.1;
  await own.polls();
  assert.deepEqual(own.running(), []);
  assert.equal(ownWork(own.s.pictures('film')), '4 new clips wait to be looked at: this Mac is busier than the limit you gave cut0. It goes on by itself.');
});

test('the first look at new footage runs at a level that gets on, at footage from before behind all else', () => {
  assert.deepEqual([['proxy', 1], ['vision', 2], ['visual-embed', 3], ['motion', 2], ['vision', 9], ['visual-embed', 9]].map(([kind, tier]) => levelOf({ kind, tier })),
    ['utility', 'nice', 'nice', 'background', 'background', 'background']);
});
