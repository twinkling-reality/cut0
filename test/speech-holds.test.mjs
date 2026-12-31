// Transcript hold remake gate. A speech run records the muted and held ranges it decoded with;
// lines from a run that heard any currently held range are withheld immediately from door reads
// and owner search until transcription remakes with padded held ranges silenced and cut out.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { tmpDir, startTestDaemon, boardGet, ownerPost, tool, mint, waitFor } from './helpers.mjs';
import { openStore, DAEMON, extractorActor } from '../src/store.mjs';
import { createExtractor } from '../src/extract.mjs';
import { createIngest, probeOf } from '../src/ingest.mjs';
import { contentId, inspect, setQos } from '../src/media.mjs';
import { underHold, mutedBy } from '../src/holds.mjs';
// What a text finds in a film: the shots, and the records beside them that have all of its words.
const both = (r) => [...r.items, ...(r.records ?? [])];

// Its tools run as those of a test daemon do (helpers.mjs startTestDaemon): behind everything else, a busy Mac gives them next to no time.
setQos(null);

const ff = (...args) => promisify(execFile)('ffmpeg', ['-nostdin', '-v', 'error', '-y', ...args]);

// Measure Goertzel amplitude of frequency f in a mono 16 kHz PCM WAV file.
function maxLevel(wavFile, f, rate = 16000) {
  const buf = fs.readFileSync(wavFile);
  const dataAt = buf.indexOf(Buffer.from('data'));
  assert.ok(dataAt > 0, 'WAV has data chunk');
  const len = buf.readUInt32LE(dataAt + 4);
  const start = dataAt + 8;
  const count = Math.min(Math.floor(len / 2), Math.floor((buf.length - start) / 2));
  const samples = new Float32Array(count);
  for (let i = 0; i < count; i++) samples[i] = buf.readInt16LE(start + i * 2) / 32768;
  const w = Math.min(count, Math.round(0.05 * rate));
  const k = 2 * Math.cos((2 * Math.PI * f) / rate);
  let peak = 0;
  for (let off = 0; off + w <= count; off += Math.max(1, Math.floor(w / 2))) {
    let s1 = 0; let s2 = 0;
    for (let i = off; i < off + w; i++) { const v = samples[i] + k * s1 - s2; s2 = s1; s1 = v; }
    const amp = Math.sqrt(Math.max(0, s1 * s1 + s2 * s2 - k * s1 * s2)) / (w / 2);
    if (amp > peak) peak = amp;
  }
  return peak;
}

test('speech remake cuts and silences padded held ranges, records muted/held, coalesces, and rechecks at start', async () => {
  const dir = tmpDir('speech-holds-ingest');
  const footage = path.join(dir, 'footage');
  fs.mkdirSync(footage, { recursive: true });
  // 8 s stereo AAC: 997 Hz inside [3.5, 5.5] (the future hold), 440 Hz everywhere else.
  const src = path.join(footage, 'talk.m4a');
  const expr = '0.5*sin(2*PI*if(between(t\\,3.5\\,5.5)\\,997\\,440)*t)';
  await ff('-f', 'lavfi', '-i', `aevalsrc='${expr}|${expr}':s=48000:d=8:c=stereo`, '-c:a', 'aac', '-b:a', '128k', src);

  const store = openStore(path.join(dir, 'cut0.db'));
  store.createProject(DAEMON, { id: 'demo', title: 'Demo' });
  const { id } = await contentId(src);
  const info = await inspect(src);
  store.recordAsset(extractorActor('probe', 'ffprobe', 'test'), 'demo', { id, path: src, type: 'audio', probe: probeOf(info) });
  // Seed SoundAnalysis speech gate covering [0.5, 7.5] so speech sees one contiguous span around the hold.
  const soundRun = store.startRun(extractorActor('sound', 'SoundAnalysis', 'test'), 'demo', { asset: id });
  store.observe(soundRun, [
    { name: 'sound.windows', value: { windows: Array.from({ length: 8 }, (_, t) => ({ t, d: 1, speech: 0.9, top: [['speech', 0.9]] })) } },
    { name: 'sound.speech', value: { spans: [[0.5, 7.5]], seconds: 7, gate: 0.5 }, text: 'speech heard' },
  ]);

  const realEx = createExtractor({ binDir: path.join(dir, 'bin'), workDir: path.join(dir, 'work') });
  const seenPieces = [];
  const snapOf = (pieces) => pieces.map((p) => ({ offset: p.offset, peak997: maxLevel(p.file, 997), peak440: maxLevel(p.file, 440) }));
  const stubExtractor = {
    ...realEx,
    async info() { return { ffmpeg: 'test', extract: 'cut0-extract test', os: 'macOS', speech_available: true }; },
    async isolate(files) { for (const f of files) fs.copyFileSync(f.from, f.to); return files; },
    // The words with what else may have been said, of the sound as it is and of the voice alone: nothing more is understood.
    async guesses(pieces) { seenPieces.push(snapOf(pieces)); return pieces.map(() => []); },
    async wordTimes() { return null; },
    async speech(pieces) {
      seenPieces.push(snapOf(pieces));
      const files = pieces.map((p) => {
        const buf = fs.readFileSync(p.file);
        const dataAt = buf.indexOf(Buffer.from('data'));
        const dur = (buf.readUInt32LE(dataAt + 4) / 2) / 16000;
        const end = p.offset + dur;
        const segs = [];
        if (p.offset <= 0.8 && end >= 1.8) segs.push({ t: 0.8, t_end: 1.8, text: 'morning harbor talk', words: [] });
        if (p.offset <= 4.0 && end >= 5.0) segs.push({ t: 4.0, t_end: 5.0, text: 'secret middle words', words: [] });
        if (p.offset <= 6.4 && end >= 7.2) segs.push({ t: 6.4, t_end: 7.2, text: 'evening quiet words', words: [] });
        return { segments: segs };
      });
      return { locale: 'en-US', files };
    },
  };

  const ingest = createIngest({ store, extractor: stubExtractor, dataDir: dir, pollMs: 50, loadLimit: Infinity, pressure: async () => 1 });
  ingest.start();
  try {
    // 1. Initial transcription with no hold.
    store.enqueueJob({ project: 'demo', ref: id, kind: 'speech' });
    ingest.kick();
    await waitFor(() => store.jobSummary('demo').idle, { timeoutMs: 30000 });
    const firstLines = store.listObservations({ project: 'demo', asset: id, name: 'speech.text', full: true });
    assert.ok(firstLines.length >= 2, 'initial speech lines recorded');
    const firstRun = store.getRun(firstLines[0].run);
    assert.deepEqual(firstRun.params.muted, [], 'initial run recorded empty muted');
    assert.deepEqual(firstRun.params.held, [], 'initial run recorded empty held');

    // 2. Add partial hold [3.5, 5.5] AFTER transcription.
    await ingest.stop();
    store.ownerHold({ asset: id, hold: [[3.5, 5.5]] });
    const muted = mutedBy(store);
    // Immediately withheld by underHold even for lines outside [3.5, 5.5]!
    const heldNow = store.heldOf(id);
    for (const o of firstLines) {
      assert.equal(underHold(o, heldNow, muted), null, `line at ${o.about.in_s}s must be withheld until remade`);
    }

    // 3. Remake transcription with hold active: pieces must have zero 997 Hz and exclude padded hold.
    seenPieces.length = 0;
    ingest.remake('speech', 'demo', id);
    ingest.start();
    await waitFor(() => store.jobSummary('demo').idle, { timeoutMs: 30000 });
    assert.equal(seenPieces.length, 2, 'heard for its words, and once more for what else may have been said');
    assert.ok(seenPieces[0].length >= 2, 'split into pieces before and after padded hold');
    assert.equal(seenPieces[1].length, 2 * seenPieces[0].length, 'the second time as it is and as the voice alone');
    for (const p of seenPieces.flat()) {
      assert.ok(p.peak997 < 0.01, `speech piece at ${p.offset}s leaked held 997 Hz: ${p.peak997}`);
      assert.ok(p.peak440 > 0.2, `speech piece at ${p.offset}s kept unheld 440 Hz: ${p.peak440}`);
    }
    const remadeLines = store.listObservations({ project: 'demo', asset: id, name: 'speech.text', full: true });
    const remadeRun = store.getRun(remadeLines[0].run);
    assert.notEqual(remadeRun.id, firstRun.id);
    assert.deepEqual(remadeRun.params.held, [[3.5, 5.5]]);
    assert.ok(remadeRun.params.muted.some(([a, b]) => a <= 3.5 && b >= 5.5), 'muted covers held range');
    const visible = remadeLines.map((o) => underHold(o, heldNow, mutedBy(store))).filter(Boolean);
    assert.ok(visible.some((o) => o.value.text.includes('morning harbor')), 'unheld line returns after remake');
    assert.ok(!visible.some((o) => o.value.text.includes('secret middle')), 'held middle line absent');

    // 4. Coalescing while running: two hold changes during a running speech job queue only one extra run.
    await ingest.stop();
    const countSpeechJobs = () => store.db.prepare("SELECT count(*) AS n FROM jobs WHERE kind = 'speech' AND ref = ? AND project = ?").get(id, 'demo').n;
    ingest.remake('speech', 'demo', id);
    store.startJob(store.jobFor('speech', id, 'demo').id);
    const beforeCoalesce = countSpeechJobs();
    store.ownerHold({ asset: id, hold: [[3.5, 5.6]] });
    ingest.remake('speech', 'demo', id);
    store.ownerHold({ asset: id, hold: [[3.5, 5.8]] });
    ingest.remake('speech', 'demo', id);
    assert.equal(countSpeechJobs(), beforeCoalesce, 'no duplicate queued job while running');
    ingest.start();
    await waitFor(() => store.jobSummary('demo').idle, { timeoutMs: 30000 });
    assert.equal(countSpeechJobs() - beforeCoalesce, 1, 'two hold changes while running coalesce to one remake');
    const coalescedRun = store.getRun(store.listObservations({ project: 'demo', asset: id, name: 'speech.text' })[0].run);
    assert.deepEqual(coalescedRun.params.held, [[3.5, 5.8]]);

    // 5. Recheck at daemon start: a stale run (hold grew while stopped, job lost) is queued on start().
    await ingest.stop();
    store.ownerHold({ asset: id, hold: [[3.5, 6.0]] });
    ingest.start();
    await waitFor(() => store.jobSummary('demo').idle, { timeoutMs: 30000 });
    const startRun = store.getRun(store.listObservations({ project: 'demo', asset: id, name: 'speech.text' })[0].run);
    assert.deepEqual(startRun.params.held, [[3.5, 6.0]], 'start() remade stale speech run');

    // 6. Release hold: start() rechecks released hold and restores lines cleanly.
    await ingest.stop();
    store.ownerRelease({ asset: id });
    ingest.start();
    await waitFor(() => store.jobSummary('demo').idle, { timeoutMs: 30000 });
    const releasedLines = store.listObservations({ project: 'demo', asset: id, name: 'speech.text', full: true });
    const releasedRun = store.getRun(releasedLines[0].run);
    assert.deepEqual(releasedRun.params.held, []);
    assert.deepEqual(releasedRun.params.muted, []);
    assert.ok(releasedLines.some((o) => o.value.text.includes('secret middle')), 'released speech restored');
  } finally {
    await ingest.stop();
    store.close();
  }
});

test('door reads and owner moment search immediately withhold un-remade speech lines when a hold is added', async () => {
  const dir = tmpDir('speech-holds-daemon');
  const footage = path.join(dir, 'footage');
  fs.mkdirSync(footage, { recursive: true });
  const src = path.join(footage, 'clip.wav');
  await ff('-f', 'lavfi', '-i', 'sine=frequency=440:duration=6', '-c:a', 'pcm_s16le', src);
  const d = await startTestDaemon('speech-holds-daemon', { dataDir: path.join(dir, 'data'), footage: [footage] });
  try {
    const lane = await mint(d, 'lane-speech');
    d.store.createProject(DAEMON, { id: 'demo', title: 'Demo' });
    const { id } = await contentId(src);
    const info = await inspect(src);
    d.store.recordAsset(extractorActor('probe', 'ffprobe', 'test'), 'demo', { id, path: src, type: 'audio', probe: probeOf(info) });
    await ownerPost(d, 'setting', { project: 'demo', name: 'share.speech', value: true });

    // Seed an unheld speech run with a line at [0, 2] (outside the future hold [4, 5]).
    const run1 = d.store.startRun(extractorActor('speech', 'SpeechTranscriber', 'test'), 'demo', {
      asset: id, params: { locale: 'en-US', pieces: 1, muted: [], held: [] },
    });
    d.store.observe(run1, [
      { name: 'speech.text', about: { asset: id, in: '0', out: '2' }, value: { text: 'lighthouse lantern beam' }, text: 'lighthouse lantern beam', class: 'P' },
    ]);

    // Visible before hold in door read, door find, and owner moment search.
    assert.equal((await tool(d, lane, 'find', { project: 'demo', text: 'lighthouse' })).json.records.length, 1);
    assert.equal((await boardGet(d, '/api/board/search?project=demo&q=lighthouse&kind=speech')).json.moments, 1);

    // Pause ingest worker, add hold [4, 5]: even the line at [0, 2] is withheld immediately and a speech remake is queued!
    await d.ingest.stop();
    const held = await ownerPost(d, 'hold', { asset: id, hold: [[4, 5]] });
    assert.equal(held.status, 201, held.text);
    assert.equal(d.store.jobFor('speech', id, 'demo')?.status, 'queued', 'adding a hold queues a speech remake');

    assert.equal(both((await tool(d, lane, 'find', { project: 'demo', text: 'lighthouse' })).json).length, 0, 'find withholds un-remade speech');
    const assetRead = await tool(d, lane, 'read', { uri: `cut0://asset/${id}` });
    assert.equal(assetRead.json.speech.length, 0, 'asset read withholds un-remade speech');
    const rangeRead = await tool(d, lane, 'read', { uri: `cut0://range/${id}/0-2` });
    assert.equal(rangeRead.json.speech.length, 0, 'range read withholds un-remade speech');
    const runRead = await tool(d, lane, 'read', { uri: `cut0://run/${run1}` });
    assert.equal(runRead.status, 403, 'run read refuses un-remade speech run');
    const search = await boardGet(d, '/api/board/search?project=demo&q=lighthouse&kind=speech');
    assert.equal(search.json.moments, 0, 'moment search withholds un-remade speech');
    assert.equal(search.json.held, 1, 'moment search counts withheld speech under held');

    // Once a new speech run records muted covering [4, 5], the line at [0, 2] returns.
    const run2 = d.store.startRun(extractorActor('speech', 'SpeechTranscriber', 'test'), 'demo', {
      asset: id, params: { locale: 'en-US', pieces: 1, muted: [[3.9, 5.1]], held: [[4, 5]] },
    });
    d.store.observe(run2, [
      { name: 'speech.text', about: { asset: id, in: '0', out: '2' }, value: { text: 'lighthouse lantern beam' }, text: 'lighthouse lantern beam', class: 'P' },
    ]);
    assert.equal((await tool(d, lane, 'find', { project: 'demo', text: 'lighthouse' })).json.records.length, 1);
    assert.equal((await boardGet(d, '/api/board/search?project=demo&q=lighthouse&kind=speech')).json.moments, 1);
  } finally {
    await d.stop();
  }
});
