// On a Mac with much open the load is always high. What someone has just added is found, gets its small copies and
// its first look all the same, two at a time, and one at a time while the cores are all in use. So does what is heard and
// said in it, the songs first; everything else waits for the load. And on a Mac that is new to cut0 none of its clips waits
// until the program that looks at pictures is built.
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { makeMedia, tmpDir, waitFor } from './helpers.mjs';
import { createIngest } from '../src/ingest.mjs';
import { createScheduler, levelOf } from '../src/ingest/scheduler.mjs';
import { BUSY, SLOW, folderProgress } from '../src/ingest/owner.mjs';
import { ownWork } from '../src/agent-work.mjs';
import { qosNow } from '../src/media.mjs';
import { DAEMON, extractorActor, openStore } from '../src/store.mjs';

const E = extractorActor('probe', 'ffprobe', 'test');
const id = (n) => `a${String(n).padStart(16, '0')}`;

// The steps of made-up clips of one folder in the order cut0 queues them, with steps that only wait to be let go.
function folder(name, t, opts = {}, at = {}) {
  const store = openStore(path.join(tmpDir(name), 'cut0.db'));
  store.createProject(DAEMON, { id: 'film', title: 'Film' });
  const add = (kind, ref, more = {}) => store.enqueueJob({ project: 'film', ref, kind, ...more }).id;
  for (const n of [1, 2, 3, 4, 5]) store.recordAsset(E, 'film', { id: id(n), path: `/made-up/footage/clip_${n}.mov`, type: 'video', probe: { type: 'video', duration: 4 } });
  const scan = add('scan', '/made-up/footage');
  add('segment', id(1));
  add('proxy', id(5), { later: true });
  for (const n of [1, 2, 3, 4]) {
    const proxy = add('proxy', id(n), { after: [scan] });
    add('motion', id(n), { after: [scan] });
    const seen = add('vision', id(n), { after: [proxy] });
    add('visual-embed', id(n), { after: [seen] });
  }
  const now = { load: 100, busy: 0.1, pressure: 2, reads: 0, ...at };
  const open = new Map();
  const most = {};
  const levels = {};
  const tries = {};
  const fail = new Map();
  const step = (job) => new Promise((end, no) => {
    open.set(job.id, end);
    fail.set(job.id, no);
    tries[job.id] = (tries[job.id] ?? 0) + 1;
    levels[job.kind] = qosNow();
    const n = store.listJobs({ status: 'running' }).filter((j) => j.kind === job.kind).length;
    most[job.kind] = Math.max(most[job.kind] ?? 0, n);
  }).then(() => ({}));
  const kinds = ['scan', 'proxy', 'vision', 'visual-embed', 'segment', 'motion', 'sound', 'speech', 'music'];
  const s = createScheduler({
    store, handlers: Object.fromEntries(kinds.map((k) => [k, step])), pollMs: 5, pools: { encode: 4, decode: 4, cpu: 4, gpu: 2 },
    loadOf: () => now.load, pressure: async () => now.pressure, cores: { busy: () => { now.reads++; return now.busy; }, anew() {} },
    heavy: { short: async () => false, ask: async () => ({ run: (f) => f(), release() {} }) }, ...opts,
  });
  const running = () => store.listJobs({ status: 'running' }).map((j) => j.kind).sort();
  const polls = (n = 4) => { const from = now.reads; return waitFor(() => now.reads >= from + n); };
  const letGo = async (kind) => { for (const j of store.listJobs({ status: 'running' })) if (j.kind === kind) { open.get(j.id)(); await waitFor(() => store.getJob(j.id).status === 'done'); } };
  // A step that ran out of time, as media.mjs says it of a program it stopped.
  const late = (job) => fail.get(job)(Object.assign(new Error('took too long'), { timedOut: true }));
  t.after(async () => { for (const end of open.values()) end(); await s.stop(); store.close(); });
  s.startLoops();
  return { store, s, now, most, levels, tries, open, late, running, polls, letGo };
}

test('over the load limit the folder that was just added goes by the cores: found, copied small two at a time, looked at', async (t) => {
  const { store, s, now, most, running, polls, letGo } = folder('first-steps', t, {}, { pressure: 4 });
  await polls();
  assert.deepEqual(running(), [], 'the memory is asked first');
  Object.assign(now, { busy: 0.89, pressure: 1 });
  await waitFor(() => running().length === 1);
  assert.match(s.waitNote(), /^waiting on load \(load 100 > limit \d+\), all but the first steps of new footage$/);
  assert.deepEqual(running(), ['scan'], 'the parts of a clip wait for the load');
  await letGo('scan');
  await waitFor(() => running().length === 2);
  await polls();
  assert.deepEqual(running(), ['proxy', 'proxy'], 'no look before the small copies, and nothing else');
  const far = () => folderProgress(store, 'film', '/made-up/footage', { wait: s.waitNote() });
  assert.equal(far().waiting, undefined, 'a folder whose clips are worked on is not said to wait');
  assert.equal(ownWork(s.pictures('film')), 'Reads in 4 new clips, then measures picture and sound, so that they can be searched.');
  // Memory that runs short stops what is next, not what runs.
  now.pressure = 2;
  await polls();
  await letGo('proxy');
  await polls();
  assert.deepEqual([running(), far().waiting], [[], BUSY]);
  assert.equal(ownWork(s.pictures('film')), '4 new clips wait to be measured: this Mac is short of memory now. It goes on by itself.');
  now.pressure = 1;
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
  assert.deepEqual(left.map(([k]) => k).sort(), ['motion', 'motion', 'motion', 'motion', 'proxy', 'segment'], 'the rest, and the clip from before, wait');
  // The load goes down: they go on.
  now.load = 0;
  await waitFor(() => running().includes('segment') && running().includes('motion'));
});

test('a Mac that others keep full reads in new footage all the same, one step of a kind at a time, and leaves the rest', async (t) => {
  const { store, s, most, running, polls, letGo } = folder('first-full', t, {}, { busy: 1, pressure: 1 });
  await waitFor(() => running().length === 1);
  assert.deepEqual(running(), ['scan']);
  const slow = ' It takes longer: other programs use nearly all of this Mac now.';
  assert.equal(ownWork(s.pictures('film')), `Reads in 4 new clips, then measures picture and sound, so that they can be searched. More may come: it still goes through a folder.${slow}`);
  assert.equal(ownWork({ ...s.pictures('film'), clips: 0 }), `Finds the clips in a new folder, then reads them in.${slow}`);
  await letGo('scan');
  await waitFor(() => running().includes('proxy'));
  assert.equal(ownWork(s.pictures('film')), `Reads in 4 new clips, then measures picture and sound, so that they can be searched.${slow}`);
  await polls();
  assert.deepEqual(running(), ['proxy']);
  const left = () => store.listJobs({ project: 'film', limit: 100 }).filter((j) => j.status !== 'done');
  for (let i = 0; i < 60 && left().some((j) => ['vision', 'visual-embed'].includes(j.kind)); i++) {
    await polls();
    for (const kind of ['proxy', 'vision', 'visual-embed']) await letGo(kind);
  }
  assert.deepEqual(most, { scan: 1, proxy: 1, vision: 1, 'visual-embed': 1 });
  await polls();
  assert.deepEqual([running(), left().map((j) => j.kind).sort()], [[], ['motion', 'motion', 'motion', 'motion', 'proxy', 'segment']], 'the rest, and the clip from before, wait');
});

test('over the load limit the first steps run at a level a full Mac gives something to, and a folder that waits its turn says so', async (t) => {
  const at = [];
  const { store, s, now, levels, running, polls, letGo } = folder('first-level', t, {}, { busy: 1, pressure: 1 });
  const other = store.enqueueJob({ project: 'film', ref: '/made-up/more', kind: 'scan' }).id;
  await waitFor(() => running().length === 1);
  const far = (dir) => folderProgress(store, 'film', dir, { wait: s.waitNote() });
  assert.deepEqual([far('/made-up/more').line, far('/made-up/more').waiting], ['Waiting to start', SLOW]);
  await letGo('scan');
  await waitFor(() => running().includes('scan') || running().includes('proxy'));
  for (let i = 0; i < 60 && store.listJobs({ project: 'film', limit: 100 }).some((j) => ['proxy', 'vision', 'visual-embed'].includes(j.kind) && j.status !== 'done' && j.ref !== id(5)); i++) {
    await polls();
    for (const kind of ['scan', 'proxy', 'vision', 'visual-embed']) await letGo(kind);
  }
  assert.equal(store.getJob(other).status, 'done');
  assert.deepEqual(levels, { scan: 'nice', proxy: 'nice', vision: 'nice', 'visual-embed': 'nice' });
  // What is left is the work that waits for the load, and what waits for that: the look at a copy of a clip.
  await waitFor(() => !running().length);
  assert.equal(far('/made-up/footage').waiting, BUSY);
  store.enqueueJob({ project: 'film', ref: id(1), kind: 'vision', after: [store.jobFor('motion', id(1), 'film').id] });
  await polls();
  assert.deepEqual([running(), far('/made-up/footage').waiting], [[], BUSY]);
  now.load = 0;
  await waitFor(() => running().includes('motion'));
  assert.equal(levels.motion, 'background');
});

test('a step that ran out of time while others keep the Mac full is tried again when there is room, and not until it is given up', async (t) => {
  const { store, s, now, tries, late, running, polls, letGo } = folder('first-late', t, {}, { busy: 1, pressure: 1 });
  await waitFor(() => running().length === 1);
  await letGo('scan');
  await waitFor(() => running().includes('proxy'));
  const slow = store.listJobs({ status: 'running' }).find((j) => j.kind === 'proxy');
  late(slow.id);
  await waitFor(() => store.getJob(slow.id).status === 'queued' && running().includes('proxy'));
  const left = () => store.listJobs({ project: 'film', limit: 100 }).filter((j) => j.ref !== slow.ref && ['vision', 'visual-embed'].includes(j.kind) && j.status !== 'done');
  for (let i = 0; i < 60 && left().length; i++) {
    await polls();
    for (const kind of ['proxy', 'vision', 'visual-embed']) await letGo(kind);
  }
  await polls();
  assert.deepEqual([running(), tries[slow.id], store.getJob(slow.id).status], [[], 1, 'queued'], 'the other clips are read, this one waits');
  assert.equal(folderProgress(store, 'film', '/made-up/footage', { wait: s.waitNote() }).waiting, BUSY, 'nothing moves now, and it says so');
  now.busy = 0.5;
  await waitFor(() => running().includes('proxy'));
  assert.equal(tries[slow.id], 2);
  await letGo('proxy');
  assert.equal(store.getJob(slow.id).status, 'done');
});

test('a step for footage from before that still runs as the Mac fills up does not keep new footage waiting', async (t) => {
  const { store, now, open, running, polls } = folder('first-old', t, {}, { load: 0, busy: 0.2, pressure: 1 });
  const old = store.listJobs({ project: 'film', limit: 100 }).find((j) => j.kind === 'proxy' && j.ref === id(5)).id;
  await waitFor(() => { for (const j of store.listJobs({ status: 'running' })) if (j.id !== old) open.get(j.id)?.(); return store.getJob(old).status === 'running' && running().length === 1; });
  await waitFor(() => !store.listJobs({ project: 'film', limit: 100 }).some((j) => j.status === 'queued'));
  Object.assign(now, { load: 100, busy: 1 });
  await polls();
  store.enqueueJob({ project: 'film', ref: id(1), kind: 'proxy' });
  await waitFor(() => running().length === 2);
  assert.deepEqual(running(), ['proxy', 'proxy'], 'the old one and the new one');
});

test('while the memory is short the clips are still listed, one file after the other, and nothing is looked into', async (t) => {
  const { store, s, now, most, running, polls, letGo } = folder('first-short', t, {}, { load: 0, busy: 0.1, pressure: 2 });
  store.enqueueJob({ project: 'film', ref: '/made-up/more', kind: 'scan' });
  await waitFor(() => running().length === 1); await polls(); assert.deepEqual(running(), ['scan'], 'one at a time');
  await letGo('scan'); await waitFor(() => running().length === 1); await letGo('scan'); await polls();
  assert.deepEqual([running(), most], [[], { scan: 1 }], 'no copy is made and no picture looked at');
  assert.equal(s.waitNote(), 'waiting on memory pressure'); assert.equal(folderProgress(store, 'film', '/made-up/footage', { wait: s.waitNote() }).waiting, BUSY);
  now.pressure = 1; await waitFor(() => running().includes('proxy'));
});

test('near the load limit two small copies are still made at once, and a limit of his own holds them back', async (t) => {
  const near = folder('first-near', t, {}, { load: Math.min(20, os.availableParallelism()) * 0.95, busy: 0.5, pressure: 1 });
  await waitFor(() => near.running().includes('scan'));
  await near.letGo('scan');
  await waitFor(() => near.running().length === 2);
  await near.polls();
  assert.deepEqual(near.running(), ['proxy', 'proxy']);
  const own = folder('first-own', t, { loadLimit: 18 }, { pressure: 1 });
  await own.polls();
  assert.deepEqual(own.running(), []);
  assert.equal(ownWork(own.s.pictures('film')), '4 new clips wait to be measured: this Mac is busier than the limit you gave cut0. It goes on by itself.');
});

test('the first look at new footage runs at a level that gets on, at footage from before behind all else', () => {
  assert.deepEqual([['proxy', 1], ['vision', 2], ['visual-embed', 3], ['speech', 2], ['music', 2], ['motion', 2], ['vision', 9], ['visual-embed', 9], ['speech', 9]].map(([kind, tier]) => levelOf({ kind, tier })),
    ['utility', 'nice', 'nice', 'nice', 'nice', 'background', 'background', 'background', 'background']);
});

test('a song is listened to while the small copies of the clips are still made, beside the words of the clips', async (t) => {
  for (const [name, at] of [['song-room', { load: 0 }], ['song-full', { load: 100, busy: 0.5 }]]) {
    const { store, running, polls, letGo } = folder(name, t, {}, { pressure: 1, ...at });
    await waitFor(() => running().includes('scan')); const song = id(9); store.recordAsset(E, 'film', { id: song, path: '/made-up/music/song.m4a', type: 'audio', probe: { type: 'audio', duration: 60 } });
    const add = (kind, ref, after = []) => store.enqueueJob({ project: 'film', ref, kind, after }).id; add('sound', id(1)); add('music', song, [add('sound', song)]);
    await letGo('scan'); await waitFor(() => running().includes('proxy') && running().filter((k) => k === 'sound').length === 2); assert.ok(store.jobFor('sound', song, 'film').started <= store.jobFor('sound', id(1), 'film').started, `${name}: the song first`);
    await letGo('sound'); await waitFor(() => running().includes('music')); await polls(); assert.deepEqual([...new Set(running())], ['music', 'proxy'], `${name}: nothing else of a clip is measured before the copies are made`);
  }
});

test('with room for all of it, each clip is looked at before the steps nobody waits for take the places', async (t) => {
  const { store, running, polls, letGo } = folder('first-order', t, { pools: { encode: 4, decode: 2, cpu: 4, gpu: 2 } }, { load: 0, pressure: 1 });
  const of = (kind) => running().filter((k) => k === kind).length;
  await waitFor(() => of('scan') === 1); await letGo('scan');
  await waitFor(() => of('proxy') === 4); await letGo('proxy');
  await waitFor(() => of('vision') === 2); await polls(); assert.equal(of('motion'), 0, 'they are queued before the looks');
  await letGo('vision'); await waitFor(() => of('vision') === 2); await polls(); assert.equal(of('motion'), 0);
  await letGo('vision'); await waitFor(() => of('motion') === 2);
  assert.equal(store.listJobs({ project: 'film', limit: 100 }).filter((j) => j.kind === 'vision' && j.status === 'done').length, 4);
});

test('what a first cut is made from goes on over the load limit too: the song first, then what is heard and said in the clips', async (t) => {
  const { store, most, levels, running, polls, letGo } = folder('first-heard', t, {}, { busy: 1, pressure: 1 });
  await waitFor(() => running().length === 1);
  const song = id(9); store.recordAsset(E, 'film', { id: song, path: '/made-up/music/song.m4a', type: 'audio', probe: { type: 'audio', duration: 60 } });
  const add = (kind, ref, after = []) => store.enqueueJob({ project: 'film', ref, kind, after }).id;
  for (const n of [1, 2]) add('speech', id(n), [add('sound', id(n))]);
  add('music', song, [add('sound', song)]);
  const kinds = ['sound', 'speech', 'music']; const heard = () => store.listJobs({ project: 'film', limit: 100 }).filter((j) => [...kinds, 'vision'].includes(j.kind) && j.status !== 'done');
  for (let i = 0; i < 80 && heard().length; i++) {
    await polls();
    for (const kind of ['scan', 'proxy', 'vision', 'visual-embed', ...kinds]) await letGo(kind);
  }
  const said = store.listJobs({ project: 'film', limit: 100 }).filter((j) => kinds.includes(j.kind)).sort((a, b) => a.started.localeCompare(b.started)).map((j) => `${j.kind} ${j.ref === song ? 'song' : 'clip'}`);
  assert.deepEqual([said.slice(0, 2), said.slice(2).sort()], [['sound song', 'music song'], ['sound clip', 'sound clip', 'speech clip', 'speech clip']]);
  assert.deepEqual([most.sound, most.speech, most.music, levels.speech, levels.music], [1, 1, 1, 'nice', 'nice']);
  await polls();
  assert.deepEqual([...new Set(store.listJobs({ project: 'film', limit: 100 }).filter((j) => j.status === 'queued' && ![id(5), 'visual-embed'].some((x) => [j.ref, j.kind].includes(x))).map((j) => j.kind))].sort(), ['motion', 'segment'], 'the rest waits');
});

test('while the program that looks at pictures is still being built, the clips are there, with their day and their small copies', { timeout: 120000 }, async (t) => {
  const dir = tmpDir('helper-not-built'); const footage = path.join(dir, 'footage'); await makeMedia(footage, ['clip30.mp4', 'tone.wav']);
  const store = openStore(path.join(dir, 'cut0.db')); store.createProject(DAEMON, { id: 'film', title: 'Film' });
  let built = () => {}; const program = new Promise((r) => { built = r; }); const asked = new Set();
  // All that the program does waits for it, as its version does.
  const waits = Object.fromEntries(['info', 'sound', 'speech', 'vision', 'prints', 'music', 'marks', 'follow'].map((name) => [name, async () => { asked.add(name); await program; throw new Error('the test is over'); }]));
  const extractor = { ...waits, wav: async () => 'sound.wav', dropWav: async () => {}, loudness: async () => ({ integrated: -23, lra: 1, true_peak: -1, integrated_blocks: -23, momentary: { t0: 0.4, step: 0.05, values: [-23] } }) };
  const ingest = createIngest({ store, extractor, dataDir: dir, pollMs: 20, loadLimit: Infinity, pressure: async () => 1 });
  t.after(async () => { built(); await ingest.stop(); store.close(); });
  ingest.start(); ingest.folder('film', footage);
  const done = (kind) => store.db.prepare("SELECT count(*) AS n FROM jobs WHERE kind = ? AND status = 'done'").get(kind).n;
  await waitFor(() => done('scan') && done('proxy') === 2 && done('meta') === 2 && asked.has('vision'), { timeoutMs: 90000 });
  assert.equal(store.listAssets('film').length, 2); assert.equal(done('vision'), 0, 'what looks at the pictures waits for it');
});
