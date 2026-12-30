// What is said in a clip is read while the small copies are still made: one step at a time, a clip at a time, the folders in turn,
// also over the load limit. A clip whose look for a copy of it comes next waits for that, the others do not. And a file that is in
// two films is listened to once.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { tmpDir, waitFor } from './helpers.mjs';
import { createIngest } from '../src/ingest.mjs';
import { createScheduler, FIRST_STEPS } from '../src/ingest/scheduler.mjs';
import { wavOf } from '../src/word-times.mjs';
import { searchSpeech } from '../src/speech-search.mjs';
import { DAEMON, extractorActor, openStore } from '../src/store.mjs';

const E = extractorActor('probe', 'ffprobe', 'test');
const id = (n) => `a${String(n).padStart(16, '0')}`;
const WAYS = [{ first: FIRST_STEPS }, { only: FIRST_STEPS }, { only: FIRST_STEPS, onTime: true }];

function film(t, name, clips, { twins = [] } = {}) {
  const store = openStore(path.join(tmpDir(name), 'cut0.db'));
  t.after(() => store.close());
  for (const p of ['film', 'other']) store.createProject(DAEMON, { id: p, title: p });
  const add = (kind, ref, after = [], project = 'film') => store.enqueueJob({ project, ref, kind, after }).id;
  const end = (job, status = 'done') => { store.startJob(job); store.finishJob(job, status); };
  const folder = (dir, ns, project = 'film') => {
    const scan = add('scan', dir, [], project); end(scan);
    for (const n of ns) {
      store.recordAsset(E, project, { id: id(n), path: `${dir}/clip_${n}.mov`, type: 'video', probe: { type: 'video', duration: 4 } });
      if (twins.includes(n)) add('twin', id(n), [scan], project);
      add('proxy', id(n), [scan], project);
      const sound = add('sound', id(n), [scan], project);
      add('speech', id(n), [sound], project);
      add('loudness', id(n), [scan], project);
    }
  };
  folder('/made-up/one', clips);
  const next = (way = WAYS[0]) => { const j = store.nextJob(['cpu'], way); return j ? `${j.kind} ${Number(j.ref.slice(1))}${j.project === 'film' ? '' : ' other'}` : null; };
  const job = (kind, n, project = 'film') => store.jobFor(kind, id(n), project).id;
  return { store, add, end, folder, next, job };
}

test('while small copies are to be made the words of one clip after the other are read, and nothing else is', (t) => {
  for (const [i, way] of WAYS.entries()) {
    const { store, end, next, job } = film(t, `words-first-${i}`, [1, 2]);
    assert.equal(next(way), 'sound 1');
    store.startJob(job('sound', 1));
    assert.equal(next(way), null, 'one at a time');
    store.finishJob(job('sound', 1), 'done');
    assert.equal(next(way), 'speech 1', 'a clip that was heard is written down before the next is heard');
    end(job('speech', 1)); assert.equal(next(way), 'sound 2');
    end(job('sound', 2)); end(job('speech', 2));
    assert.equal(next(way), null, 'how loud it is waits for the small copies');
    assert.match(store.nextJob(['encode'], way).kind, /proxy/);
    for (const n of [1, 2]) end(job('proxy', n));
    assert.equal(next(way), 'loudness 1');
  }
});

test('a folder that was just added takes turns with the one before it', (t) => {
  const { end, folder, next, job } = film(t, 'words-turns', [1, 2, 3]);
  for (const kind of ['sound', 'speech']) end(job(kind, 1));
  folder('/made-up/two', [7, 8]);
  const order = [];
  for (let j = next(); j; j = next()) { order.push(j); const [kind, n] = j.split(' '); end(job(kind, Number(n))); }
  assert.deepEqual(order.filter((x) => x.startsWith('sound')), ['sound 7', 'sound 2', 'sound 8', 'sound 3']);
});

test('only the clips whose look for a copy of them comes next wait for it', (t) => {
  const { store, end, next, job } = film(t, 'words-looks', [1, 2, 3, 4], { twins: [1, 2, 3, 4] });
  assert.equal(next(), 'sound 3', 'the looks at 1 and 2 are next');
  end(job('twin', 1)); assert.equal(next(), 'sound 1', 'it is known what it is');
  store.startJob(job('twin', 4)); assert.equal(next(), 'sound 1');
  end(job('sound', 1)); end(job('speech', 1)); assert.equal(next(), 'sound 3', 'the look at 4 runs, the one at 2 is next');
  store.startJob(job('twin', 2)); store.putBack(job('twin', 2), 'late', { late: 1 }); store.finishJob(job('twin', 4), 'done');
  end(job('sound', 3)); end(job('speech', 3)); assert.equal(next(), 'sound 2', 'a look that ran out of time holds no words back');
});

test('the words stand in the line of the small copies for a place, and those that are read later do not', async (t) => {
  const { store } = film(t, 'words-line', [1]);
  const asked = []; let let1 = () => {}; const hold = new Promise((r) => { let1 = r; });
  const s = createScheduler({
    store, handlers: Object.fromEntries(['proxy', 'sound', 'speech', 'loudness'].map((k) => [k, async () => { if (k === 'proxy') await hold; return {}; }])), pollMs: 5, loadOf: () => 0, pressure: async () => 1, cores: { busy: () => 0, anew() {} },
    heavy: { short: async () => false, ask: async ({ first }) => { asked.push([first, store.listJobs({ status: 'queued' }).map((j) => j.kind).sort().join()]); return { run: (f) => f(), release() {} }; } },
  });
  s.startLoops(); t.after(() => s.stop());
  await waitFor(() => store.getJob(store.jobFor('speech', id(1), 'film').id).status === 'done');
  assert.ok(asked.every(([first]) => first), JSON.stringify(asked));
  let1(); await s.idle(); assert.equal(asked.at(-1)[0], false, 'how loud it is, when the small copies are made');
});

// The steps Apple's frameworks do, made up, and which file they were asked to listen to.
function listener() {
  const read = [];
  return {
    read,
    info: async () => ({ extract: 'made', os: 'made', ffmpeg: 'made', speech_available: true }), dropWav: async () => {}, wav: async (file) => file,
    sound: async (file) => { read.push(`sound ${path.basename(file)}`); return { classifier: 'made', windows: Array.from({ length: 8 }, (_, i) => ({ t: i / 2, d: 1, speech: i < 4 ? 0.9 : 0, top: [['speech', 0.9]] })) }; },
    speech: async (pieces) => { read.push('speech'); return { locale: 'en-US', turns: [], files: pieces.map((p) => ({ segments: [{ t: p.offset + 0.5, t_end: p.offset + 1.5, text: 'a made-up line', words: [[p.offset + 0.5, p.offset + 1, 'a'], [p.offset + 1, p.offset + 1.5, 'line']] }] })) }; },
    closeWorkers() {},
  };
}

test('a file that is in two films is listened to once, and each film has its own records of it, which name nothing of the other', async (t) => {
  const dir = tmpDir('words-once'); const store = openStore(path.join(dir, 'cut0.db')); const ear = listener();
  for (const p of ['film', 'other', 'third']) store.createProject(DAEMON, { id: p, title: p });
  const files = [1, 2].map((n) => { const f = path.join(dir, `clip_${n}.wav`); fs.writeFileSync(f, wavOf(Float32Array.from({ length: 64000 }, (_, i) => 0.1 * Math.sin(i * n / 9)), 16000)); return f; });
  const take = (project) => { for (const n of [1, 2]) store.recordAsset(E, project, { id: id(n), path: files[n - 1], type: 'audio', probe: { type: 'audio', duration: 4, sound: { codec: 'pcm_s16le', rate: 48000, stream: 0 } } }); };
  const ingest = createIngest({ store, extractor: ear, dataDir: dir, pollMs: 10, loadLimit: Infinity, pressure: async () => 1 });
  t.after(async () => { await ingest.stop(); store.close(); });
  const read = async (project, n) => { store.enqueueJob({ project, ref: id(n), kind: 'speech', after: [store.enqueueJob({ project, ref: id(n), kind: 'sound' }).id] }); ingest.kick(); await waitFor(() => ['done', 'skipped', 'failed'].includes(store.jobFor('speech', id(n), project).status)); const j = store.jobFor('speech', id(n), project); assert.equal(j.status, 'done', j.error); return j; };
  ingest.start(); take('film'); await read('film', 1); const once = ear.read.length;
  assert.ok(once >= 2);
  take('other'); const j = await read('other', 1);
  assert.equal(ear.read.length, once, 'nothing is listened to again'); assert.match(j.note, /listened to before/);
  const of = (project, name) => store.listObservations({ project, asset: id(1), name, full: true });
  const [mine] = of('other', 'speech.text'); const [first] = of('film', 'speech.text');
  assert.deepEqual([mine.value, mine.about, mine.class], [first.value, first.about, 'P']);
  assert.deepEqual(mine.derived_from, [of('other', 'sound.speech')[0].id], 'read off a record of this film');
  const params = JSON.stringify(store.getRun(mine.run).params); assert.match(params, /"read_before":true/); assert.ok(!params.includes(first.run) && !params.includes('film'), params);
  // Asked for again it is heard itself, and nothing is taken over of a clip with something held in it.
  await read('other', 1); assert.ok(ear.read.length > once, 'asked again, it is heard');
  await read('film', 2); store.hold(DAEMON, { asset: id(2), hold: [[3, 3.5]], project: 'film' }); const before = ear.read.length;
  await read('other', 2); assert.ok(ear.read.length > before, 'with a part held it is heard for itself');
});

test('words that were queued behind the look for a copy are freed from it at the next start', (t) => {
  const file = path.join(tmpDir('words-freed'), 'cut0.db');
  const old = openStore(file); old.createProject(DAEMON, { id: 'film', title: 'film' });
  const add = (kind, n, after = []) => old.enqueueJob({ project: 'film', ref: n === null ? '/made-up' : id(n), kind, after }).id;
  const scan = add('scan', null); old.startJob(scan); old.finishJob(scan, 'done');
  for (const n of [1, 2, 3, 4]) { const twin = add('twin', n, [scan]); add('proxy', n, [scan]); add('loudness', n, [twin]); add('speech', n, [add('sound', n, [twin])]); }
  assert.equal(old.nextJob(['cpu'], WAYS[1]), null); old.close();
  const store = openStore(file); t.after(() => store.close());
  assert.deepEqual([store.nextJob(['cpu'], WAYS[1]).ref, store.nextJob(['cpu'], WAYS[1]).kind], [id(3), 'sound']);
  const left = (kind, n) => { const j = store.jobFor(kind, id(n), 'film'); return [j.waiting, j.after]; };
  assert.deepEqual([left('sound', 3), left('speech', 3)[0], left('loudness', 3)[0]], [[0, [scan]], 1, 1], 'only the hearing is freed');
  const look = store.jobFor('twin', id(3), 'film').id; store.startJob(look); store.finishJob(look, 'done');
  assert.deepEqual([left('sound', 3)[0], left('loudness', 3)[0]], [0, 0]);
});

test('a line that was read in a clip and in a copy of it is listed once, also before the copy is known to be one', (t) => {
  const { store, end, job } = film(t, 'words-copy', [1, 2, 3], { twins: [1, 2, 3] });
  const say = (n, at, text) => {
    const run = store.startRun(extractorActor('speech', 'SpeechTranscriber', 'test'), 'film', { asset: id(n), params: { muted: [], held: [] } });
    const words = text.split(' ').map((w, i) => [at + i * 0.2, at + i * 0.2 + 0.15, w]);
    store.observe(run, [{ name: 'speech.text', about: { asset: id(n), in: String(at), out: String(at + words.length * 0.2) }, value: { text, words, speaker: 'speaker-1' } }]);
  };
  const hits = (opts = {}) => searchSpeech(store, 'film', { q: 'pancake', ...opts }).hits.map((h) => [Number(h.asset.slice(1)), h.also_in?.map((x) => Number(x.asset.slice(1))) ?? null]);
  say(1, 1, 'the pancake is on the ceiling'); say(2, 1.05, 'the pancake is on the ceiling'); say(3, 2, 'the pancake is on the ceiling');
  assert.deepEqual(hits(), [[1, [2]], [3, null]], 'the same words at other seconds are another take');
  assert.deepEqual(hits({ asset: id(2) }), [[2, null]], 'asked of the copy, its own line stands');
  for (const n of [1, 2, 3]) end(job('twin', n));
  assert.deepEqual(hits(), [[1, null], [2, null], [3, null]], 'looked at, and none is a copy');
  store.observe(store.startRun(extractorActor('twin', 'cut0.twin', 'test'), 'film', { asset: id(2), params: {} }), [{ name: 'copy.of', about: { asset: id(2) }, value: { of: id(1), offset_s: 0, looked: [{ asset: id(1), pictures: 'same', sound: 'same' }] } }]);
  assert.deepEqual(hits(), [[1, [2]], [3, null]]);
});
