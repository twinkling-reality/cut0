// A clip cut0 already holds comes in again as another file: an edit's own copy, smaller, in another codec
// and at another frame rate. It is linked before any analysis of it begins, what was found in the first is
// carried over with a note where it comes from, and the link goes when a later look says no.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tmpDir } from './helpers.mjs';
import { record, write, remake } from './copy-made.mjs';
import { openStore, DAEMON, OWNER, LATER_TIER } from '../src/store.mjs';
import { createExtractor } from '../src/extract.mjs';
import { createIngest } from '../src/ingest.mjs';
import { contentId } from '../src/media.mjs';
import { copyIndexOf } from '../src/copies.mjs';
import { timesOf } from '../src/ingest/handlers/copy.mjs';

const dir = tmpDir('copy-linked');
const f = { read: [] };

// The real measures of loudness and movement, and made-up answers of the steps Apple's frameworks do, which
// say each time which clip they were asked to read.
function measures() {
  const real = createExtractor({ workDir: path.join(dir, 'data', 'work') });
  const said = (kind, file) => { f.read.push(`${kind} ${path.basename(file).replace(/\..*/, '')}`); };
  return {
    info: async () => ({ extract: 'made', os: 'made', ffmpeg: 'made', speech_available: true }),
    loudness: real.loudness, motion: real.motion, dropWav: async () => {},
    wav: async (file) => file,
    async sound(file) {
      said('sound', file);
      return { classifier: 'made', windows: Array.from({ length: 15 }, (_, i) => ({ t: i / 2, d: 1, speech: i > 3 && i < 9 ? 0.9 : 0, top: [[i > 3 && i < 9 ? 'speech' : 'water', 0.9]] })) };
    },
    async speech(pieces) {
      said('speech', f.heard.pop() ?? '');
      return { locale: 'en-US', turns: [], files: pieces.map((p) => ({ segments: [{ t: p.offset + 0.5, t_end: p.offset + 2, text: 'a made-up line', words: [[p.offset + 0.5, p.offset + 1, 'a'], [p.offset + 1, p.offset + 2, 'line']] }] })) };
    },
    async vision(file) {
      said('vision', file);
      return { ms_per_frame: 1, frames: Array.from({ length: 8 }, (_, t) => ({ t, labels: [['water', 0.9]], people: t % 2, faces: 0, aesthetics: 0.1, utility: false })) };
    },
    prints: async () => { throw new Error('no prints here'); },
    closeWorkers: () => real.closeWorkers?.(),
  };
}

before(() => { f.heard = []; });
after(() => { f.ingest?.stop(); });

async function film(name, more = {}) {
  const data = path.join(dir, name);
  fs.mkdirSync(path.join(data, 'work'), { recursive: true });
  const store = openStore(path.join(data, 'cut0.db'));
  store.createProject(DAEMON, { id: 'film', title: 'Film' });
  const extractor = measures();
  const own = extractor.speech;
  extractor.wav = async (file) => { f.heard = [file]; return file; };
  extractor.speech = own;
  const log = [];
  const ingest = createIngest({ store, extractor, dataDir: data, pollMs: 20, loadLimit: Infinity, pressure: async () => 1, log: (l) => log.push(l), ...more });
  f.ingest = ingest;
  ingest.start();
  return {
    store, ingest, log,
    async takeIn(folder) { f.read = []; ingest.folder('film', folder); await ingest.idle(); return [...f.read].sort(); },
    of: (id, n) => store.listObservations({ project: 'film', asset: id, name: n, full: true }),
    idOf: async (file) => (await contentId(file)).id,
    async close() { await ingest.stop(); store.close?.(); },
  };
}
const still = (more) => record({ camera: 'stand', people: 0, seconds: 6, ...more });
const small = ['-vf', 'scale=256:144', '-r', '25', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '27', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '96k'];

// What is heard and said in a clip is read at once, before anybody knows whether it is another file of one (copy.mjs): the looks, which
// take long, wait for that and are not done again. On a Mac with much to do it is known before its sound was begun, and then that is taken over too.
const looks = (read) => read.filter((x) => !/^(?:sound|speech) /.test(x));
test('another file of a clip is linked before its looks, and takes over what was found', async () => {
  const at = path.join(dir, 'one');
  const first = await write(`${at}/camera/boat.mp4`, record({ scene: 3, take: 31, seconds: 8 }));
  fs.mkdirSync(`${at}/edit`, { recursive: true });
  const second = await remake(first, `${at}/edit/opening.mov`, small);
  const m = await film('one-data');
  assert.deepEqual(await m.takeIn(`${at}/camera`), ['sound boat', 'speech boat', 'vision boat']);
  assert.deepEqual(looks(await m.takeIn(`${at}/edit`)), [], 'no look is done a second time');

  const [a, b] = [await m.idOf(first), await m.idOf(second)];
  assert.notEqual(a, b);
  const [link] = m.of(b, 'copy.of');
  // Written at another picture rate, the pictures come up to two of them later, and the sound stays.
  const later = link.value.offset_s;
  assert.equal(link.value.of, a);
  assert.ok(later >= 0 && later <= 0.08, `${later}`);
  assert.equal(link.value.sound_offset_s, 0);
  assert.deepEqual(copyIndexOf(m.store, 'film').siblingsOf.get(b)?.toSorted(), [a, b].toSorted(), 'what is used of one is used of both');
  // Whether it is another file of one was known before every look at it.
  const jobs = m.store.listJobs({ project: 'film', ref: b });
  const started = (kind) => jobs.find((j) => j.kind === kind).started;
  for (const kind of ['loudness', 'motion', 'vision', 'segment']) assert.ok(started('twin') <= started(kind), kind);

  for (const name of ['sound.windows', 'speech.text']) assert.ok(m.of(b, name).length && m.of(b, name).every((o) => o.about.asset === b), `${name} is its own`);
  for (const name of ['vision.frames', 'vision.labels', 'segment.moment']) {
    const by = later;
    const [was, is] = [m.of(a, name), m.of(b, name)];
    assert.ok(was.length, name);
    assert.equal(is.length, was.length, name);
    for (const [i, o] of is.entries()) {
      assert.deepEqual(o.derived_from, [was[i].id], `${name} says where it comes from`);
      assert.equal(o.class, was[i].class, `${name} is as private as it was`);
      assert.equal(o.about.asset, b);
      if (o.about.in_s !== undefined && o.about.in_s !== null) {
        assert.ok(Math.abs(o.about.in_s - was[i].about.in_s - by) <= 0.0201, `${name} is at the same moment`);
        assert.ok(Math.abs(o.about.in_s * 25 - Math.round(o.about.in_s * 25)) < 1e-3, `${name} begins on a frame of this file`);
      }
    }
    assert.deepEqual(m.store.getRun(is[0].run).params.carried_from, { asset: a, run: was[0].run, offset_s: by });
  }
  assert.equal(m.of(b, 'copy.of')[0].value.whole !== undefined, true, 'looked at once more over the whole clip');

  // Asked for again by name, it is measured itself.
  f.read = [];
  m.ingest.reanalyseLayer('film', 'vision', { assets: [b] });
  await m.ingest.idle();
  assert.deepEqual(f.read, ['vision opening']);
  // Asked for over the whole film, the first is measured and the copy takes that over.
  f.read = [];
  m.ingest.reanalyseLayer('film', 'vision');
  await m.ingest.idle();
  assert.deepEqual(f.read, ['vision boat']);
  assert.equal(m.store.getRun(m.of(b, 'vision.frames')[0].run).params.carried_from.run, m.of(a, 'vision.frames')[0].run);
  await m.close();
});

test('where a voice sounds in a file that sounds a little later is as much later as its words are', () => {
  const { value } = timesOf({ id: 'a', type: 'video', duration: 20, rate: '25' }, 0.12);
  assert.deepEqual(value({ words: [[1, 1.8, 'the'], [2, 3, 'harbour']] }).words, [[1.12, 1.92, 'the'], [2.12, 3.12, 'harbour']]);
  assert.deepEqual(value({ stretches: [[1, 1.8, 7.7], [2, 3]] }).stretches, [[1.12, 1.92, 7.7], [2.12, 3.12]], 'and stands as far over the rest');
  assert.deepEqual(value({ lines: [[1, 3, 'the harbour']], perhaps: [[5, 6, 'a harbour']] }), { lines: [[1.12, 3.12, 'the harbour']], perhaps: [[5.12, 6.12, 'a harbour']] });
});

test('both files in one folder: one is looked at', async () => {
  const at = path.join(dir, 'both');
  const first = await write(`${at}/a.mp4`, record({ scene: 4, take: 41, seconds: 6 }));
  await remake(first, `${at}/b.mov`, small);
  const m = await film('both-data');
  const read = await m.takeIn(at);
  assert.deepEqual(read.map((x) => x.split(' ')[0]), ['sound', 'sound', 'speech', 'speech', 'vision'], read.join());
  assert.equal(copyIndexOf(m.store, 'film').group_count, 1);
  await m.close();
});

test('among many clips of one length, the one it is another file of is found, however long ago it came in', async () => {
  const at = path.join(dir, 'many');
  const first = await write(`${at}/camera/00.mp4`, record({ scene: 20, take: 200, seconds: 3 }));
  for (let i = 1; i < 15; i++) await write(`${at}/camera/${String(i).padStart(2, '0')}.mp4`, record({ scene: 20 + i, take: 200 + i, seconds: 3 }));
  fs.mkdirSync(`${at}/edit`, { recursive: true });
  const second = await remake(first, `${at}/edit/copy.mov`, small);
  const m = await film('many-data');
  assert.equal((await m.takeIn(`${at}/camera/`)).length, 45);
  assert.deepEqual(looks(await m.takeIn(`${at}/edit`)), []);
  assert.equal(m.of(await m.idOf(second), 'copy.of')[0].value.of, await m.idOf(first));
  await m.close();
});

test('a second take of the same scene with the same sound laid under it is not a copy', async () => {
  const at = path.join(dir, 'takes');
  const one = record({ scene: 5, take: 51, seconds: 6, people: 1 });
  await write(`${at}/a.mp4`, one);
  await write(`${at}/b.mp4`, { ...record({ scene: 5, take: 52, seconds: 6, people: 1 }), wave: one.wave });
  const m = await film('takes-data');
  assert.equal((await m.takeIn(at)).length, 6);
  const b = await m.idOf(`${at}/b.mp4`);
  assert.deepEqual([m.of(b, 'copy.of')[0].value.of, m.of(b, 'copy.of')[0].value.looked.length], [null, 1]);
  assert.equal(copyIndexOf(m.store, 'film').group_count, 0);
  await m.close();
});

test('a link that should not be: it is undone before anything is carried, and the clip is analysed itself', async () => {
  const at = path.join(dir, 'swapped');
  const one = record({ scene: 6, take: 61, seconds: 16, people: 1 });
  const two = record({ scene: 6, take: 62, seconds: 16, people: 1 });
  const n = 320 * 180, from = 5 * 30, to = 10 * 30;
  const video = Buffer.concat([one.video.subarray(0, from * n), two.video.subarray(from * n, to * n), one.video.subarray(to * n)]);
  const wave = Float32Array.from(one.wave);
  wave.set(two.wave.subarray(5 * 24000, 10 * 24000), 5 * 24000);
  await write(`${at}/a.mp4`, one);
  await write(`${at}/b.mp4`, { ...one, video, wave });
  // The look of this test is one that is always taken in.
  const m = await film('swapped-data', { sideBySide: async () => ({ same: true, pictures: 'same', sound: 'same', offset_s: 0, sound_offset_s: 0, numbers: {} }) });
  assert.equal((await m.takeIn(at)).length, 6, 'both are read');
  const b = await m.idOf(`${at}/b.mp4`), a = await m.idOf(`${at}/a.mp4`);
  const all = m.store.listObservations({ project: 'film', asset: b, name: 'copy.of', latest: false, full: true }).map((o) => o.value).reverse();
  assert.deepEqual(all.map((v) => v.of).sort(), [a, null].sort(), 'linked, then not');
  assert.equal(m.of(b, 'copy.of')[0].value.undone.of, a);
  assert.equal(copyIndexOf(m.store, 'film').group_count, 0);
  for (const name of ['sound.windows', 'vision.frames', 'segment.moment']) assert.equal(m.store.getRun(m.of(b, name)[0].run).params.carried_from, undefined, name);
  await m.close();
});

test('a look that an older cut0 could not take, as it had no such step, is taken at the next start', async () => {
  const at = path.join(dir, 'held');
  const first = await write(`${at}/a.mp4`, record({ scene: 7, take: 71, seconds: 6, camera: 'stand', people: 1 }));
  const second = await remake(first, `${at}/b.mp4`, small);
  const m = await film('older-data');
  await m.takeIn(at);
  const [a, b] = [await m.idOf(first), await m.idOf(second)];
  await m.ingest.stop();
  // What an older cut0 leaves when it runs on this data while looks wait, and a step that this one does not have either.
  m.store.db.exec("DELETE FROM observations WHERE name = 'copy.of'; UPDATE jobs SET status = 'failed', error = 'unknown job kind twin' WHERE kind = 'twin'");
  const strange = m.store.enqueueJob({ project: 'film', ref: a, kind: 'tomorrow' });
  m.store.db.prepare("UPDATE jobs SET status = 'failed', error = 'unknown job kind tomorrow' WHERE id = ?").run(strange.id);
  const again = createIngest({ store: m.store, extractor: measures(), dataDir: path.join(dir, 'older-data'), pollMs: 20, loadLimit: Infinity, pressure: async () => 1, log: (l) => m.log.push(l) });
  f.ingest = again;
  again.start();
  const look = () => m.store.jobFor('twin', b, 'film');
  assert.deepEqual([look().status, look().error, look().tier], ['queued', null, LATER_TIER], 'behind everything else');
  await again.idle();
  assert.equal(look().status, 'done');
  assert.equal(copyIndexOf(m.store, 'film').canonicalOf.get(b), a);
  assert.equal(m.store.getJob(strange.id).status, 'failed');
  await again.stop();
  m.store.close?.();
});

test('two clips taken in before cut0 looked for copies are looked at once, at the next start', async () => {
  const at = path.join(dir, 'held');
  const first = await write(`${at}/a.mp4`, record({ scene: 7, take: 71, seconds: 6, camera: 'stand', people: 1 }));
  const second = await remake(first, `${at}/b.mp4`, small);
  const m = await film('held-data');
  await m.takeIn(at);
  const [a, b] = [await m.idOf(first), await m.idOf(second)];
  // As it was before: no look, no job for one.
  m.store.db.exec("DELETE FROM jobs WHERE kind = 'twin'; DELETE FROM observations WHERE name = 'copy.of'");
  await m.ingest.stop();
  const again = createIngest({ store: m.store, extractor: measures(), dataDir: path.join(dir, 'held-data'), pollMs: 20, loadLimit: Infinity, pressure: async () => 1, log: (l) => m.log.push(l) });
  f.ingest = again;
  again.start();
  await again.idle();
  assert.ok(m.log.some((l) => /queued a look at 2 videos/.test(l)), m.log.join('\n'));
  const link = m.of(b, 'copy.of')[0].value;
  assert.deepEqual([link.of, link.whole !== undefined], [a, true], 'found, though it hardly moves, and looked at over the whole clip at once');
  assert.equal(copyIndexOf(m.store, 'film').canonicalOf.get(b), a);
  await again.stop();
  m.store.close?.();
});

test('a new file of a clip he holds back is held from the first moment it is here, and a clip that only looks like it is not', async () => {
  const at = path.join(dir, 'kept-back');
  const one = record({ scene: 8, take: 81, seconds: 6, people: 1 });
  const first = await write(`${at}/camera/a.mp4`, one);
  fs.mkdirSync(`${at}/edit`, { recursive: true });
  const second = await remake(first, `${at}/edit/b.mov`, small);
  const other = await write(`${at}/edit/c.mp4`, { ...record({ scene: 8, take: 82, seconds: 6, people: 1 }), wave: one.wave });
  const m = await film('kept-back-data');
  await m.takeIn(`${at}/camera`);
  const [a, b, c] = [await m.idOf(first), await m.idOf(second), await m.idOf(other)];
  m.store.ownerHold({ asset: a, hold: true });
  m.ingest.holdChanged(a);
  // Asked at every turn the program gives anybody else, while the files come in.
  const open = { [b]: 0, [c]: 0 };
  let asks = 0, on = true;
  const ask = () => {
    if (!on) return;
    asks += 1;
    for (const x of m.store.listAssets('film')) if (x.id in open && !m.store.heldOf(x.id)) open[x.id] += 1;
    setImmediate(ask);
  };
  ask();
  const read = await m.takeIn(`${at}/edit`);
  on = false;
  assert.deepEqual([m.store.heldOf(a), m.store.heldOf(b), m.store.heldOf(c)], [true, true, null]);
  assert.ok(open[c] > 0 && asks > 100, `asked often enough to see the other file: ${open[c]} of ${asks}`);
  assert.equal(open[b], 0, 'never there and not held');
  assert.deepEqual(read.filter((x) => /b$/.test(x)), [], 'and nothing is read out of it');
  assert.ok(read.includes('vision c'), 'the other is a clip like any');
  assert.ok(!m.log.some((l) => l.includes(b) || l.includes('b.mov')), m.log.join('\n'));
  await m.close();
});

test('a file that cannot be told from a held clip is held from the first moment it is here, and beside any other it is a clip like any', async () => {
  const at = path.join(dir, 'kept-like');
  const at10 = (t) => ['-movflags', 'use_metadata_tags', '-metadata', `com.apple.quicktime.creationdate=2024-03-02T${t}+0100`];
  const place = still({ scene: 9, take: 91 });
  const a = await write(`${at}/camera/a.mov`, place);
  const s = await remake(await write(`${at}/camera/s.mp4`, still({ scene: 10, take: 101, sound: null })), `${at}/camera/silent.mov`, ['-c', 'copy', ...at10('10:00:00')]);
  fs.rmSync(`${at}/camera/s.mp4`);
  fs.mkdirSync(`${at}/edit`, { recursive: true });
  const b = await remake(a, `${at}/edit/b.mov`, small);
  const c = await write(`${at}/edit/c.mov`, still({ scene: 9, take: 92 }));
  const t = await remake(s, `${at}/edit/t.mov`, [...small, ...at10('10:00:00')]);
  const u = await remake(s, `${at}/edit/u.mov`, [...small, '-map_metadata', '-1']);
  const v = await remake(s, `${at}/edit/v.mov`, [...small, ...at10('10:04:00')]);
  const m = await film('kept-like-data');
  await m.takeIn(`${at}/camera`);
  const ids = Object.fromEntries(await Promise.all(Object.entries({ a, b, c, s, t, u, v }).map(async ([k, file]) => [k, await m.idOf(file)])));
  for (const x of [ids.a, ids.s]) { m.store.ownerHold({ asset: x, hold: true }); m.ingest.holdChanged(x); }
  const read = await m.takeIn(`${at}/edit`);
  const held = Object.fromEntries(Object.entries(ids).map(([k, id]) => [k, m.store.heldOf(id)]));
  assert.deepEqual(held, { a: true, b: true, c: null, s: true, t: true, u: true, v: null });
  // The one look each had says why: nothing is sure, and nothing is linked.
  const said = (k, of) => { const { pictures, sound } = m.of(ids[k], 'copy.of')[0].value.looked.find((x) => x.asset === ids[of]); return [pictures, sound]; };
  assert.deepEqual([said('b', 'a'), said('c', 'a'), said('t', 's'), said('v', 's')], [['nothing', 'same'], ['nothing', 'other'], ['nothing', 'nothing'], ['nothing', 'nothing']]);
  assert.equal(copyIndexOf(m.store, 'film').group_count, 0);
  assert.deepEqual(read.filter((x) => /^(vision|speech|sound) [btu]$/.test(x)), [], 'nothing is read out of them');
  assert.ok(read.includes('vision c') && read.includes('vision v'), read.join());
  await m.close();
});
