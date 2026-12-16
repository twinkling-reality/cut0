// The local extractors: loudness and motion with ffmpeg, sound events, speech and Vision with
// Apple's frameworks through one Swift tool built from source. Speech runs only with
// CUT0_TEST_SPEECH=1, since it uses the Mac's speech model and the `say` voice.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { tmpDir, makeMedia, BIN_DIR } from './helpers.mjs';
import { createExtractor, heldFrames, SWIFT_SOURCE } from '../src/extract.mjs';
import { speechSpans, moments, topLabels } from '../src/ingest.mjs';

let dir;
let media;
let ex;
before(async () => {
  dir = tmpDir('extract');
  media = await makeMedia(path.join(dir, 'in'), ['tone.wav', 'held.mp4', 'clip30.mp4', 'still.jpg']);
  ex = createExtractor({ binDir: BIN_DIR, workDir: path.join(dir, 'work') });
});

test('the Swift tool builds from source and names its version and the OS', { timeout: 300000 }, async () => {
  const v = await ex.info();
  assert.match(v.ffmpeg, /^\d+\.\d+/);
  assert.equal(v.extract, 'cut0-extract 5');
  assert.match(v.os, /\d+\.\d+/);
  assert.equal(typeof v.speech_available, 'boolean');
});

test('loudness of a -20 dBFS 997 Hz tone: -23 LUFS integrated, flat momentary curve', async () => {
  const out = await ex.loudness(media['tone.wav'], { duration: 10, key: 'tone' });
  assert.ok(Math.abs(out.integrated - -23) <= 0.2, `ebur128 ${out.integrated}`);
  assert.ok(Math.abs(out.integrated_blocks - -23.01) <= 0.2, `blocks ${out.integrated_blocks}`);
  assert.ok(out.lra <= 0.5, `lra ${out.lra}`);
  assert.equal(out.momentary.step, 0.05);
  assert.ok(out.momentary.values.length >= 180, String(out.momentary.values.length));
  const mid = out.momentary.values.slice(10, -10);
  assert.ok(Math.max(...mid) - Math.min(...mid) < 0.1);
});

test('motion finds the one held frame in a moving test pattern', async () => {
  const out = await ex.motion(media['held.mp4'], { duration: 4, key: 'held' });
  assert.equal(out.ydif.length, 120);
  assert.equal(out.held.length, 1, JSON.stringify(out.held));
  assert.equal(out.held[0].frame, 60);
  assert.ok(Math.abs(out.held[0].t - 2) < 0.04);
  const clean = await ex.motion(media['clip30.mp4'], { duration: 4, key: 'clean' });
  assert.equal(clean.held.length, 0);
  assert.deepEqual(heldFrames([5, 5, 5, 5, 5, 0.1, 5, 5, 5, 5], [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]).map((h) => h.frame), [5]);
});

test('sound events on a tone: windows with labels and no speech; so speech is never transcribed', async () => {
  const wav = await ex.wav(media['tone.wav'], 'tone16');
  const out = await ex.sound(wav);
  assert.ok(out.windows.length >= 8, String(out.windows.length));
  assert.ok(out.windows.every((w) => w.speech < 0.5), 'no window hears speech in a pure tone');
  assert.deepEqual(speechSpans(out.windows), []);
  assert.ok(topLabels(out.windows).length > 0);
});

test('Vision on a test pattern: one frame a second with labels and no people', async () => {
  const out = await ex.vision(media['clip30.mp4'], { every: 1, size: 256 });
  assert.ok(out.frames.length >= 3 && out.frames.length <= 5, String(out.frames.length));
  assert.ok(out.frames.every((f) => Array.isArray(f.labels) && (f.people ?? 0) === 0));
  const still = await ex.vision(media['still.jpg'], { size: 256 });
  assert.equal(still.frames.length, 1);
});

test('moments: pieces of at least a second that cover the asset, cut where content changes', () => {
  const asset = { duration: 10 };
  const windows = Array.from({ length: 10 }, (_, i) => ({ t: i, d: 1, speech: i >= 4 && i < 7 ? 0.9 : 0, top: [[i < 5 ? 'music' : 'wind', 0.8]] }));
  const motion = { times: Array.from({ length: 300 }, (_, k) => k / 30), values: Array.from({ length: 300 }, (_, k) => (k < 240 ? 4 : 0.1)) };
  const out = moments(asset, { windows, motion });
  assert.equal(out[0].t, 0);
  assert.equal(out[out.length - 1].t_end, 10);
  for (let i = 1; i < out.length; i++) assert.equal(out[i].t, out[i - 1].t_end);
  assert.ok(out.every((m) => m.t_end - m.t >= 1));
  const why = out.flatMap((m) => m.why);
  assert.ok(why.includes('speech starts') && why.includes('speech ends'), why.join());
  assert.ok(why.includes('picture goes still'), why.join());
  assert.ok(why.some((w) => w.startsWith('sound: wind')), why.join());
});

test('speech: transcribed with word times, only where speech was heard', { skip: process.env.CUT0_TEST_SPEECH === '1' ? false : 'set CUT0_TEST_SPEECH=1 to run the Mac speech model', timeout: 300000 }, async () => {
  const aiff = path.join(dir, 'say.aiff');
  execFileSync('say', ['-o', aiff, 'The quick brown fox jumps over the lazy dog.']);
  const wav = await ex.wav(aiff, 'say16');
  const heard = await ex.sound(wav);
  const spans = speechSpans(heard.windows);
  assert.ok(spans.length >= 1);
  const out = await ex.speech([{ file: wav, offset: 0 }], { locale: 'en-US' });
  const text = out.files.flatMap((f) => f.segments.map((s) => s.text)).join(' ');
  assert.match(text.toLowerCase(), /quick brown fox/);
  assert.ok(out.files[0].segments[0].words.length >= 5);
});

test('the kernel\'s path of an open file is known at once, before the tool is built (a new version builds it on first use)', async () => {
  const fs = await import('node:fs');
  const dir = tmpDir('fdpath-unbuilt');
  // A bin folder that cannot be made: the tool is never built, and the path still comes back.
  fs.writeFileSync(path.join(dir, 'not-a-folder'), '');
  const x = createExtractor({ binDir: path.join(dir, 'not-a-folder', 'bin'), workDir: path.join(dir, 'work') });
  const file = path.join(dir, 'a file with spaces.txt');
  fs.writeFileSync(file, 'x');
  const fh = await fs.promises.open(file);
  try {
    const t0 = performance.now();
    const at = await x.fdPath(fh.fd);
    assert.equal(fs.realpathSync(at), fs.realpathSync(file));
    assert.ok(performance.now() - t0 < 3000, `${Math.round(performance.now() - t0)} ms`);
    assert.equal(await x.fdPath(-1), null);
  } finally { await fh.close(); }
});

test('createExtractor populates and reuses a shared build cache via cacheDir or CUT0_EXTRACT_CACHE and rejects symlinks or world-writable cache entries', async () => {
  const fs = await import('node:fs');
  const crypto = await import('node:crypto');
  const base = tmpDir('extract-cache');
  // Ensure BIN_DIR has the real compiled binary (built by the first test).
  const refInfo = await ex.info();
  assert.equal(refInfo.extract, 'cut0-extract 5');
  const tag = crypto.createHash('sha256').update(fs.readFileSync(SWIFT_SOURCE)).digest('hex').slice(0, 12);
  const builtName = `cut0-extract-${tag}`;
  const realBin = path.join(BIN_DIR, builtName);
  assert.equal(fs.existsSync(realBin), true, 'compiled binary exists in BIN_DIR');

  // Fake swiftc that copies realBin to -o <out> so cache-populate runs fast without recompiling.
  const copySwiftDir = path.join(base, 'copy-swiftc');
  fs.mkdirSync(copySwiftDir, { recursive: true, mode: 0o700 });
  const copySwift = path.join(copySwiftDir, 'swiftc');
  fs.writeFileSync(copySwift, `#!${process.execPath}\nconst fs = require('node:fs');\nconst i = process.argv.indexOf('-o');\nfs.copyFileSync(${JSON.stringify(realBin)}, process.argv[i + 1]);\nfs.chmodSync(process.argv[i + 1], 0o700);\n`, { mode: 0o700 });

  // Fake swiftc that always fails, proving cache hits never invoke swiftc.
  const failSwiftDir = path.join(base, 'fail-swiftc');
  fs.mkdirSync(failSwiftDir, { recursive: true, mode: 0o700 });
  const failSwift = path.join(failSwiftDir, 'swiftc');
  fs.writeFileSync(failSwift, `#!${process.execPath}\nconsole.error('swiftc must not run on cache hit');\nprocess.exit(99);\n`, { mode: 0o700 });

  const sharedCache = path.join(base, 'shared-cache');
  const origPath = process.env.PATH;
  const origEnv = process.env.CUT0_EXTRACT_CACHE;
  try {
    // 1. Cold cache: build populates both binDir and sharedCache.
    delete process.env.CUT0_EXTRACT_CACHE;
    process.env.PATH = `${copySwiftDir}:${origPath}`;
    const bin1 = path.join(base, 'bin1');
    const logs1 = [];
    const ex1 = createExtractor({ binDir: bin1, cacheDir: sharedCache, workDir: path.join(base, 'work1'), log: (m) => logs1.push(m) });
    const v1 = await ex1.info();
    assert.equal(v1.extract, 'cut0-extract 5');
    assert.equal(fs.existsSync(path.join(bin1, builtName)), true);
    assert.equal(fs.existsSync(path.join(sharedCache, builtName)), true, 'cold build populates shared cache');
    assert.equal(fs.statSync(path.join(sharedCache, builtName)).mode & 0o777, 0o700);

    // 2. Warm cache via explicit cacheDir option: reuses cached binary without invoking swiftc.
    process.env.PATH = `${failSwiftDir}:${origPath}`;
    const bin2 = path.join(base, 'bin2');
    const logs2 = [];
    const ex2 = createExtractor({ binDir: bin2, cacheDir: sharedCache, workDir: path.join(base, 'work2'), log: (m) => logs2.push(m) });
    const v2 = await ex2.info();
    assert.equal(v2.extract, 'cut0-extract 5', `logs: ${logs2.join('; ')}`);
    assert.equal(fs.existsSync(path.join(bin2, builtName)), true);
    assert.ok(logs2.some((l) => /reused cached cut0-extract/.test(l)), logs2.join('; '));
    assert.ok(!logs2.some((l) => /building cut0-extract/.test(l)), logs2.join('; '));

    // 3. Warm cache via CUT0_EXTRACT_CACHE env var (cacheDir omitted).
    process.env.CUT0_EXTRACT_CACHE = sharedCache;
    const bin3 = path.join(base, 'bin3');
    const logs3 = [];
    const ex3 = createExtractor({ binDir: bin3, workDir: path.join(base, 'work3'), log: (m) => logs3.push(m) });
    const v3 = await ex3.info();
    assert.equal(v3.extract, 'cut0-extract 5', `logs: ${logs3.join('; ')}`);
    assert.equal(fs.existsSync(path.join(bin3, builtName)), true);
    assert.ok(logs3.some((l) => /reused cached cut0-extract/.test(l)), logs3.join('; '));

    // 4. Symlink inside cache directory must be ignored (never copied or executed).
    delete process.env.CUT0_EXTRACT_CACHE;
    const symCache = path.join(base, 'sym-cache');
    fs.mkdirSync(symCache, { recursive: true, mode: 0o700 });
    fs.symlinkSync(realBin, path.join(symCache, builtName));
    const bin4 = path.join(base, 'bin4');
    const ex4 = createExtractor({ binDir: bin4, cacheDir: symCache, workDir: path.join(base, 'work4') });
    const v4 = await ex4.info();
    assert.equal(v4.extract, null, 'symlink in cache must be refused and fall through to failing swiftc');
    assert.equal(fs.existsSync(path.join(bin4, builtName)), false);

    // 5. World-writable cached binary must be ignored.
    const worldCache = path.join(base, 'world-cache');
    fs.mkdirSync(worldCache, { recursive: true, mode: 0o700 });
    fs.copyFileSync(realBin, path.join(worldCache, builtName));
    fs.chmodSync(path.join(worldCache, builtName), 0o777);
    const bin5 = path.join(base, 'bin5');
    const ex5 = createExtractor({ binDir: bin5, cacheDir: worldCache, workDir: path.join(base, 'work5') });
    const v5 = await ex5.info();
    assert.equal(v5.extract, null, 'world-writable cache entry must be refused');
    assert.equal(fs.existsSync(path.join(bin5, builtName)), false);
  } finally {
    process.env.PATH = origPath;
    if (origEnv === undefined) delete process.env.CUT0_EXTRACT_CACHE;
    else process.env.CUT0_EXTRACT_CACHE = origEnv;
  }
});
