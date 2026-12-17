// The music analysis on synthetic songs with known ground truth (src/music-eval.mjs): metronomes
// from 60 to 180 BPM, a band, tempo changes (one of 3:2), a stop, swung eighths, a waltz, a waltz
// with a bridge in four, four then three, noise, a song with sections, a lift and a drop, a sparse
// intro, a riff accented every dotted quarter, a bar of two beats, drums alone for three minutes, a
// DC offset, speech-like sound and a steady tone; silence, short, truncated, non-finite, past full
// scale and over 30 minutes long files, and ranges muted; mono and stereo at 22.05, 44.1, 48 and
// 96 kHz. Scored as mir_eval scores beats (F-measure at 70 ms). No real audio.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { tmpDir, BIN_DIR, ROOT } from './helpers.mjs';
import { createExtractor, muteSpan } from '../src/extract.mjs';
import fs from 'node:fs';
import { CASES, STRESS, STRESS_2, makeCase, writeWav, scoreCase, matches, fMeasure, continuity, beatScores, tempoScores, tempoAt } from '../src/music-eval.mjs';

let dir;
let ex;
before(() => {
  dir = tmpDir('music');
  ex = createExtractor({ binDir: BIN_DIR, workDir: path.join(dir, 'work') });
});

// One case written as a WAV and analysed as ingest does it (decoded by ffmpeg, then the tool).
async function analyse(name, { rate = 44100, channels = 1 } = {}) {
  const c = makeCase(CASES.find((x) => x.name === name), { rate, channels });
  const file = path.join(dir, `${name}-${rate}-${channels}.wav`);
  writeWav(file, c.channels, rate);
  const out = await ex.music(file, { key: `${name}-${rate}-${channels}` });
  return { file, truth: c.truth, out, score: scoreCase(c.truth, out) };
}
const near = (a, b, tol) => Math.abs(a - b) <= tol;

// One case, or a signal, read by the tool itself at its own rate (no decode first).
async function direct(name, { rate = 44100, channels = 1, signal } = {}) {
  const c = signal ? null : makeCase(CASES.find((x) => x.name === name), { rate, channels });
  const file = path.join(dir, `direct-${name}-${rate}-${channels}.wav`);
  writeWav(file, signal ?? c.channels, rate);
  const { stdout } = await promisify(execFile)(await ex.tool(), ['music', file], { maxBuffer: 1 << 26 });
  const out = JSON.parse(stdout.trim().split('\n').pop());
  return { file, truth: c?.truth, out, score: c ? scoreCase(c.truth, out) : null };
}

test('the scores: matching, F-measure, continuity and tempo accuracy as mir_eval defines them', () => {
  const ref = Array.from({ length: 21 }, (_, i) => 5 + i * 0.5);
  assert.equal(matches(ref, ref.map((t) => t + 0.069), 0.07), 21);
  assert.equal(matches(ref, ref.map((t) => t + 0.071), 0.07), 0);
  assert.equal(matches([1, 1.1], [1.05], 0.07), 1, 'one estimate matches one reference');
  assert.deepEqual(fMeasure(ref, [], 0.07), { precision: 0, recall: 0, f: 0 });
  assert.equal(fMeasure(ref, ref.filter((_, i) => i % 2 === 0), 0.07).f, (2 * 1 * (11 / 21)) / (1 + 11 / 21));
  assert.deepEqual(continuity(ref, ref), { cmlc: 1, cmlt: 1, amlc: 1, amlt: 1 });
  const offbeat = continuity(ref, ref.map((t) => t + 0.25));
  assert.equal(offbeat.cmlt, 0);
  assert.ok(offbeat.amlt > 0.9, 'off-beats count at any metrical level');
  const half = continuity(ref, ref.filter((_, i) => i % 2 === 0));
  assert.equal(half.cmlt, 0);
  assert.ok(half.amlt > 0.9, 'half tempo counts at any metrical level');
  assert.equal(beatScores(ref.map((t) => t - 5), ref.map((t) => t - 5)).f, 1, 'beats before 5 s are left out of both lists');
  assert.ok(near(beatScores(ref, ref.map((t) => t + 0.02)).offset, 0.02, 1e-9), 'the offset is the mean signed error of matched beats');
  assert.equal(beatScores(ref, []).offset, null);
  assert.deepEqual(tempoScores([[0, 120]], [[0, 124.5]], 0, 10), { acc1: 1, acc2: 1 });
  assert.deepEqual(tempoScores([[0, 120]], [[0, 60]], 0, 10), { acc1: 0, acc2: 1 });
  assert.deepEqual(tempoScores([[0, 100], [10, 130]], [[0, 100]], 0, 19.5), { acc1: 0.5, acc2: 0.5 });
  assert.equal(tempoAt([[0, 100], [10, 130]], 9.99), 100);
});

test('metronomes from 60 to 180 BPM: every beat within 70 ms, the tempo within 4 percent, the accent as the downbeat', { timeout: 300000 }, async () => {
  for (const bpm of [60, 90, 120, 150, 180]) {
    const { out, score } = await analyse(`click-${bpm}`);
    assert.ok(score.beats.f >= 0.98, `${bpm}: F ${score.beats.f}`);
    assert.equal(score.tempo.acc1, 1, `${bpm}: tempo ${out.tempo?.bpm}`);
    assert.ok(near(out.tempo.bpm, bpm, 0.04 * bpm));
    assert.equal(out.meter, 4);
    assert.ok(score.downbeats.f >= 0.95, `${bpm}: downbeats F ${score.downbeats.f}`);
    assert.ok(out.tempo.confidence > 0.5 && out.tempo.confidence <= 1, String(out.tempo.confidence));
    assert.deepEqual(out.marks.filter((m) => ['stop', 'silence'].includes(m.kind)), [], `${bpm}: the gaps between clicks are not stops`);
  }
});

test('a band at 120 BPM: the same beats from mono and stereo at 22.05, 44.1 and 48 kHz, read directly or decoded', { timeout: 300000 }, async () => {
  const runs = [];
  for (const [rate, channels] of [[44100, 2], [48000, 1], [22050, 1], [44100, 1]]) {
    const r = await analyse('band-120', { rate, channels });
    assert.ok(r.score.beats.f >= 0.98, `${rate} ${channels}: F ${r.score.beats.f}`);
    assert.ok(r.score.downbeats.f >= 0.95, `${rate} ${channels}: downbeats F ${r.score.downbeats.f}`);
    assert.equal(r.score.tempo.acc1, 1);
    runs.push(r);
  }
  const [a, ...rest] = runs;
  for (const b of rest) {
    assert.equal(b.out.beats.length, a.out.beats.length);
    assert.ok(b.out.beats.every((t, i) => near(t, a.out.beats[i], 0.012)), 'within two frames of each other');
  }
  // The tool reads 44.1 kHz stereo itself, with no decode first, and finds the same beats.
  const bin = await ex.tool();
  const { stdout } = await promisify(execFile)(bin, ['music', a.file], { maxBuffer: 1 << 24 });
  const direct = JSON.parse(stdout.trim().split('\n').pop());
  assert.equal(direct.rate, 44100);
  assert.equal(direct.channels, 2);
  assert.equal(direct.beats.length, a.out.beats.length);
  assert.ok(direct.beats.every((t, i) => near(t, a.out.beats[i], 0.012)));
});

test('each beat is where its sound starts: within 5 ms on average at 22.05, 44.1, 48 and 96 kHz, with a window of about 46 ms', { timeout: 300000 }, async () => {
  const window = { 22050: 1024 / 22050, 44100: 2048 / 44100, 48000: 2048 / 48000, 96000: 4096 / 96000 };
  for (const rate of [22050, 44100, 48000, 96000]) {
    for (const name of ['click-120', 'band-120']) {
      const { out, score } = await direct(name, { rate });
      assert.ok(near(out.window_s, window[rate], 1e-6), `${rate}: window ${out.window_s} s`);
      assert.ok(score.beats.f >= 0.98, `${name} at ${rate}: F ${score.beats.f}`);
      assert.ok(Math.abs(score.beats.offset) <= 0.005, `${name} at ${rate}: beats ${Math.round(score.beats.offset * 1e4) / 10} ms off on average`);
    }
  }
});

test('the tempo curve is the tempo of the beats it lists, entry by entry, on every core case at 22.05 and 48 kHz', { timeout: 300000 }, async () => {
  for (const rate of [22050, 48000]) {
    for (const c of CASES) {
      const { out } = await direct(c.name, { rate });
      const curve = out.tempo?.curve ?? [];
      assert.equal(curve.length > 0, out.beats.length > 0, `${c.name} at ${rate}: a curve exactly when there are beats`);
      curve.forEach(([t, bpm], i) => {
        const end = curve[i + 1]?.[0] ?? Infinity;
        const beats = out.beats.filter((b) => b >= t - 1e-6 && b <= end + 1e-6);
        assert.ok(beats.includes(t) || i === 0, `${c.name} at ${rate}: entry ${i} starts on a beat`);
        const tempo = (60 * (beats.length - 1)) / (beats.at(-1) - beats[0]);
        assert.ok(Math.abs(bpm / tempo - 1) <= 0.0025, `${c.name} at ${rate}: entry ${i} says ${bpm} BPM, its beats ${tempo.toFixed(2)}`);
      });
    }
  }
});

test('a sparse intro at 175 BPM: the beats and the tempo hold through it, and the song and its intro are in four', { timeout: 120000 }, async () => {
  const { out, score } = await analyse('sparse-intro');
  assert.ok(score.beats.f >= 0.95, `F ${score.beats.f}`);
  assert.equal(score.tempo.acc1, 1, JSON.stringify(out.tempo.curve));
  assert.ok(out.tempo.curve.every(([, bpm]) => near(bpm, 175, 0.04 * 175)), JSON.stringify(out.tempo.curve));
  assert.equal(out.meter, 4);
  assert.ok(score.downbeats.f >= 0.95, `downbeat F ${score.downbeats.f}`);
});

test('a riff accented every dotted quarter at 175 BPM, then the band under sustained guitars and a sung line: the tempo does not move to the riff\'s, and the downbeats are given and sure', { timeout: 300000 }, async () => {
  for (const rate of [22050, 44100, 48000]) {
    const { out, score } = await direct('rock-175', { rate });
    assert.ok(score.beats.f >= 0.95, `${rate}: F ${score.beats.f}`);
    assert.ok(out.tempo.curve.every(([, bpm]) => near(bpm, 175, 0.04 * 175)), `${rate}: ${JSON.stringify(out.tempo.curve)}`);
    assert.equal(out.meter, 4, String(rate));
    assert.ok(score.downbeats.f >= 0.95, `${rate}: downbeat F ${score.downbeats.f}`);
    assert.ok(out.downbeat_confidence >= 0.5, `${rate}: downbeat confidence ${out.downbeat_confidence}`);
  }
});

test('a bar of two beats: the downbeats move with it, before and after', { timeout: 120000 }, async () => {
  const { out, truth } = await analyse('splice');
  const part = (a, from, to) => a.filter((t) => t >= from && t < to);
  assert.ok(fMeasure(part(truth.downbeats, 5, 17), part(out.downbeats, 5, 17), 0.07).f >= 0.95, JSON.stringify(out.downbeats));
  assert.ok(fMeasure(part(truth.downbeats, 19, 40), part(out.downbeats, 19, 40), 0.07).f >= 0.95, JSON.stringify(out.downbeats));
  assert.equal(out.meter, 4);
});

test('a DC offset: the stop is still a silence, and nothing is heard where the file starts', { timeout: 120000 }, async () => {
  const { out, score } = await analyse('dc-stop');
  assert.ok(score.beats.f >= 0.95, `F ${score.beats.f}`);
  assert.deepEqual(out.marks.map((m) => m.kind), ['silence'], JSON.stringify(out.marks));
  assert.ok(near(out.marks[0].t, 17, 0.25) && near(out.marks[0].t_end, 19, 0.25), JSON.stringify(out.marks[0]));
});

test('speech-like sound and a steady tone are not songs: no beats, tempo, sections or marks', { timeout: 120000 }, async () => {
  for (const name of ['speech', 'tone']) {
    const { out } = await analyse(name);
    assert.equal(out.no_beat, 'no steady beat', name);
    assert.deepEqual([out.beats, out.downbeats, out.sections, out.marks], [[], [], [], []], name);
    assert.equal(out.tempo, null);
  }
});

test('downbeats only where the bar is clear: a metronome with no accent has beats and no downbeats', { timeout: 120000 }, async () => {
  const rate = 22050;
  const x = new Float32Array(rate * 24);
  for (let t = 0.5; t < 23.5; t += 0.5) {
    for (let i = 0; i < 0.03 * rate; i++) x[Math.round(t * rate) + i] += 0.4 * Math.exp(-i / rate / 0.006) * Math.sin((2 * Math.PI * 1000 * i) / rate);
  }
  const { out } = await direct('even-clicks', { rate, signal: [x] });
  assert.ok(out.beats.length >= 40, String(out.beats.length));
  assert.deepEqual(out.downbeats, []);
  assert.ok(out.downbeat_confidence < 0.1, String(out.downbeat_confidence));
});

test('files that are not what they say: non-finite samples are silence, samples past full scale are clipped, a short file is read as far as it goes', { timeout: 120000 }, async () => {
  const c = makeCase(CASES.find((x) => x.name === 'band-120'), { rate: 22050 });
  const floatWav = (file, x) => {
    const b = Buffer.alloc(44 + x.length * 4);
    b.write('RIFF', 0, 'latin1'); b.writeUInt32LE(36 + x.length * 4, 4); b.write('WAVEfmt ', 8, 'latin1');
    b.writeUInt32LE(16, 16); b.writeUInt16LE(3, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(22050, 24); b.writeUInt32LE(22050 * 4, 28);
    b.writeUInt16LE(4, 32); b.writeUInt16LE(32, 34); b.write('data', 36, 'latin1'); b.writeUInt32LE(x.length * 4, 40);
    for (let i = 0; i < x.length; i++) b.writeFloatLE(x[i], 44 + 4 * i);
    fs.writeFileSync(file, b);
  };
  const bin = await ex.tool();
  const run = async (file) => JSON.parse((await promisify(execFile)(bin, ['music', file], { maxBuffer: 1 << 26 })).stdout.trim().split('\n').pop());
  const odd = Float32Array.from(c.channels[0]);
  odd[22050 * 10] = NaN;
  odd[22050 * 20] = Infinity;
  odd[22050 * 15] = 3e38;
  odd[22050 * 25] = -3e38;
  const nonFinite = path.join(dir, 'non-finite.wav');
  floatWav(nonFinite, odd);
  const n = await run(nonFinite);
  assert.ok(beatScores(c.truth.beats, n.beats).f >= 0.98, JSON.stringify(n.tempo));
  assert.ok(near(n.tempo.bpm, 120, 1));
  const whole = path.join(dir, 'whole.wav');
  writeWav(whole, c.channels, 22050);
  const bytes = fs.readFileSync(whole);
  const cut = path.join(dir, 'cut.wav');
  fs.writeFileSync(cut, bytes.subarray(0, 44 + 2 * 22050 * 20));
  const t = await run(cut);
  assert.ok(near(t.seconds, 20, 0.01), `read ${t.seconds} s of a header that says 34 s`);
  assert.ok(t.beats.length > 30 && t.beats.at(-1) < 20, JSON.stringify(t.beats.slice(-3)));
});

test('the decode the analysis reads is silent in every held range, to the sample, and sounds again within 6 ms of its ends', { timeout: 120000 }, async () => {
  const rate = 44100;
  const level = Array.from({ length: 4 * rate }, () => 0.25);
  const file = path.join(dir, 'level.wav');
  writeWav(file, [level, level], rate);
  const mute = [[1, 1.5], [2.00031, 2.00042], [3.1, 3.2]];
  const out = await ex.wav(file, 'level-muted', { rate: 22050, mute });
  const bytes = fs.readFileSync(out);
  const pcm = bytes.subarray(bytes.indexOf('data') + 8);
  const at = (i) => pcm.readInt16LE(2 * i);
  const n = pcm.length / 2;
  const leaks = [];
  const gaps = [];
  for (let i = Math.round(0.05 * 22050); i < n - Math.round(0.05 * 22050); i++) {
    const t = i / 22050;
    if (mute.some(([a, b]) => t >= a && t <= b) && at(i) !== 0) leaks.push(t);
    if (!mute.some(([a, b]) => t > a - 0.006 && t < b + 0.006) && at(i) === 0) gaps.push(t);
  }
  assert.deepEqual(leaks, [], 'nothing of a held range is heard');
  assert.deepEqual(gaps.slice(0, 5), [], 'what is not held is heard');
  await ex.dropWav('level-muted');
});

// The samples of a decoded WAV, and whether a sample time is near one of some ranges.
const samples = (file) => { const b = fs.readFileSync(file); const pcm = b.subarray(b.indexOf('data') + 8); return Int16Array.from({ length: pcm.length / 2 }, (_, i) => pcm.readInt16LE(2 * i)); };
const nearAny = (t, ranges, w) => ranges.some(([a, b]) => t >= a - w && t <= b + w);
const ffmpegRun = (...args) => promisify(execFile)('ffmpeg', ['-nostdin', '-v', 'error', '-y', ...args]);

test('outside the muted ranges, the muted decode is the unmuted one sample for sample: stereo, 5.1 and 7.1 at several rates', { timeout: 180000 }, async () => {
  const mute = [[1, 1.5], [2.6, 2.7]];
  const bad = [];
  for (const [layout, n] of [['stereo', 2], ['5.1', 6], ['7.1', 8]]) {
    for (const rate of [22050, 44100, 48000, 96000]) {
      const file = path.join(dir, `chan-${n}-${rate}.wav`);
      const exprs = Array.from({ length: n }, (_, k) => `0.3*sin(2*PI*${220 + 55 * k}*t)+0.2*sin(2*PI*${1300 + 170 * k}*t)`).join('|');
      await ffmpegRun('-f', 'lavfi', '-i', `aevalsrc=${exprs}:c=${layout}:s=${rate}:d=4`, '-c:a', 'pcm_s16le', file);
      const plain = samples(await ex.wav(file, `chan-${n}-${rate}`, { rate: 22050 }));
      const muted = samples(await ex.wav(file, `chan-${n}-${rate}-m`, { rate: 22050, mute }));
      let differ = 0;
      for (let i = 0; i < plain.length; i++) if (!nearAny(i / 22050, mute, 0.012) && plain[i] !== muted[i]) differ++;
      if (differ || plain.length !== muted.length) bad.push(`${layout} at ${rate} Hz: ${differ} samples differ`);
      await ex.dropWav(`chan-${n}-${rate}`);
      await ex.dropWav(`chan-${n}-${rate}-m`);
    }
  }
  assert.deepEqual(bad, []);
});

test('held sound does not reach the decode the analysis reads, past the resampler or a lossy codec: WAV (down to 500 Hz), FLAC and MP3 sources that differ only in a held range decode the same', { timeout: 180000 }, async () => {
  const held = [[1.5, 2.5], [3, 10240 / 22050 + 3]];
  const bad = [];
  for (const [name, rate, enc, ext, pad] of [['WAV', 44100, ['-c:a', 'pcm_s16le'], '.wav', 0], ['WAV', 8000, ['-c:a', 'pcm_s16le'], '.wav', 0], ['WAV', 7350, ['-c:a', 'pcm_s16le'], '.wav', 0], ['WAV', 1000, ['-c:a', 'pcm_s16le'], '.wav', 0], ['WAV', 500, ['-c:a', 'pcm_s16le'], '.wav', 0],
    ['FLAC', 44100, ['-c:a', 'flac'], '.flac', 0], ['MP3', 44100, ['-c:a', 'libmp3lame', '-b:a', '320k', '-reservoir', '0'], '.mp3', 0.25]]) {
    const decoded = [];
    for (const inside of ['0', `0.6*sin(2*PI*${Math.min(997, Math.round(0.23 * rate))}*t)`]) {
      const file = path.join(dir, `leak-${name}-${rate}-${decoded.length}${ext}`);
      const loud = held.map(([a, b]) => `between(t,${a},${b})`).join('+');
      await ffmpegRun('-f', 'lavfi', '-i', `aevalsrc='if(${loud},${inside},0.3*sin(2*PI*${Math.min(440, Math.round(0.11 * rate))}*t))':s=${rate}:d=5`, ...enc, file);
      const { mute, muted } = muteSpan(held, { pad, rate: 22050, sourceRate: rate });
      const out = samples(await ex.wav(file, `leak-${name}-${rate}-${decoded.length}`, { rate: 22050, mute }));
      for (let i = 0; i < out.length; i++) if (nearAny(i / 22050, muted, 0) && out[i] !== 0) { bad.push(`${name} ${rate}: sample at ${i / 22050} s in muted is heard`); break; }
      for (const [a, b] of held) assert.ok(muted.some(([s, e]) => s <= a - pad && e >= b + pad), `${name}: muted ${JSON.stringify(muted)} covers ${a} to ${b} padded by ${pad}`);
      decoded.push(out);
      await ex.dropWav(`leak-${name}-${rate}-${decoded.length - 1}`);
    }
    const [x, y] = decoded;
    const differ = [];
    for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) differ.push(i / 22050);
    if (differ.length) bad.push(`${name} at ${rate} Hz: held sound heard at ${differ.length} samples, the first at ${differ[0]} s`);
  }
  assert.deepEqual(bad, []);
});

test('ranges to mute are silent in what the analysis reads: a muted stretch of the band is a silence from its start to its end', { timeout: 120000 }, async () => {
  const c = makeCase(CASES.find((x) => x.name === 'band-120'), { rate: 44100, channels: 2 });
  const file = path.join(dir, 'muted.wav');
  writeWav(file, c.channels, 44100);
  const out = await ex.music(file, { key: 'muted', mute: [[12.25, 20.25]] });
  const silence = out.marks.find((m) => m.kind === 'silence');
  assert.ok(silence && near(silence.t, 12.25, 0.06) && near(silence.t_end, 20.25, 0.06), JSON.stringify(out.marks));
  assert.ok(near(out.tempo.bpm, 120, 1) && out.beats.some((t) => t < 12) && out.beats.some((t) => t > 21), JSON.stringify(out.tempo));
});

test('a file\'s hold at its limit of 64 ranges is silent in what the analysis reads, range by range', { timeout: 120000 }, async () => {
  const c = makeCase(CASES.find((x) => x.name === 'band-120'), { rate: 44100, channels: 2 });
  const file = path.join(dir, 'muted-64.wav');
  writeWav(file, c.channels, 44100);
  const mute = [...Array.from({ length: 63 }, (_, i) => [2 + i * 0.125, 2 + i * 0.125 + 0.0625]), [20.25, 28.25]];
  const out = await ex.music(file, { key: 'muted-64', mute });
  const silence = out.marks.find((m) => m.kind === 'silence');
  assert.ok(silence && near(silence.t, 20.25, 0.06) && near(silence.t_end, 28.25, 0.06), JSON.stringify(out.marks));
  assert.ok(out.beats.some((t) => t > 12 && t < 20) && out.beats.some((t) => t > 29), 'the rest is read');
});

test('at most 30 minutes of a sound are analysed, whatever its header says', { timeout: 120000 }, async () => {
  const file = path.join(dir, 'long.flac');
  await promisify(execFile)('ffmpeg', ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'anullsrc=r=8000:cl=mono', '-t', '1801', '-c:a', 'flac', file]);
  const out = await ex.music(file, { key: 'long' });
  assert.deepEqual([out.seconds, out.silent], [1800, true]);
});

test('a tempo change from 100 to 130 BPM is followed: two tempos, and the beats on both sides', { timeout: 120000 }, async () => {
  const { out, score } = await analyse('tempo-change');
  assert.ok(score.beats.f >= 0.9, `F ${score.beats.f}`);
  assert.ok(score.tempo.acc1 >= 0.85, `tempo acc1 ${score.tempo.acc1}`);
  const bpms = out.tempo.curve.map(([, b]) => b);
  assert.ok(bpms.some((b) => near(b, 100, 4)) && bpms.some((b) => near(b, 130, 5.2)), JSON.stringify(out.tempo.curve));
});

test('a change of 3:2 is followed, from 120 to 180 BPM, and so is one from 120 to 90: the beats and the tempo on both sides', { timeout: 120000 }, async () => {
  for (const [name, to] of [['up-3-2', 180], ['down-4-3', 90]]) {
    const { out, score } = await analyse(name);
    assert.ok(score.beats.f >= 0.95, `${name}: F ${score.beats.f}`);
    assert.ok(score.tempo.acc1 >= 0.9, `${name}: tempo acc1 ${score.tempo.acc1}`);
    const bpms = out.tempo.curve.map(([, b]) => b);
    assert.ok(near(bpms[0], 120, 4.8) && near(bpms.at(-1), to, 0.04 * to), `${name}: ${JSON.stringify(out.tempo.curve)}`);
  }
});

test('a stretch of 8 bars or more keeps its own meter: a waltz with a bridge in four, and four then three', { timeout: 120000 }, async () => {
  const part = (a, from, to) => a.filter((t) => t >= from && t < to);
  for (const [name, meter, bounds] of [['waltz-bridge', 3, [5, 20.2, 33, 52.2]], ['four-then-three', 4, [5, 25, 43]]]) {
    const { out, truth, score } = await analyse(name);
    assert.equal(out.meter, meter, name);
    assert.ok(score.downbeats.f >= 0.9, `${name}: downbeat F ${score.downbeats.f}`);
    for (let i = 0; i + 1 < bounds.length; i++) {
      const f = fMeasure(part(truth.downbeats, bounds[i], bounds[i + 1]), part(out.downbeats, bounds[i], bounds[i + 1]), 0.07).f;
      assert.ok(f >= 0.75, `${name} from ${bounds[i]} s: downbeat F ${f}`);
    }
  }
});

test('the downbeats\' confidence: sure for the band and the waltz; low for drums with nothing to mark the bar, however long they play, and then no downbeats', { timeout: 120000 }, async () => {
  for (const name of ['band-120', 'waltz']) {
    const { out, score } = await analyse(name);
    assert.ok(out.downbeat_confidence >= 0.9 && score.downbeats.f >= 0.95, `${name}: ${out.downbeat_confidence}, F ${score.downbeats.f}`);
  }
  const { out } = await analyse('drums-long');
  assert.ok(out.downbeat_confidence < 0.1, String(out.downbeat_confidence));
  assert.deepEqual(out.downbeats, []);
  assert.ok(out.beats.length > 300);
});

test('a stop: one bar of silence is a silence mark at its time, and the beats run on through it', { timeout: 120000 }, async () => {
  const { out, score } = await analyse('stop');
  assert.ok(score.beats.f >= 0.95, `F ${score.beats.f}`);
  const stops = out.marks.filter((m) => ['stop', 'silence'].includes(m.kind));
  assert.equal(stops.length, 1, JSON.stringify(out.marks));
  assert.equal(stops[0].kind, 'silence');
  assert.ok(near(stops[0].t, 17, 0.25) && near(stops[0].t_end, 19, 0.25), JSON.stringify(stops[0]));
  assert.ok(stops[0].confidence > 0.5);
});

test('swung eighths: the beats fall on the quarter notes', { timeout: 120000 }, async () => {
  const { score } = await analyse('swing');
  assert.ok(score.beats.f >= 0.95, `F ${score.beats.f}`);
  assert.equal(score.tempo.acc1, 1);
});

test('a waltz: three beats a bar, the downbeats on the one', { timeout: 120000 }, async () => {
  const { out, score } = await analyse('waltz');
  assert.ok(score.beats.f >= 0.95, `F ${score.beats.f}`);
  assert.equal(out.meter, 3);
  assert.ok(score.downbeats.f >= 0.9, `downbeats F ${score.downbeats.f}`);
});

test('noise: no steady beat in white noise, so no beats and no tempo; under noise as loud as the band, the beat is found', { timeout: 120000 }, async () => {
  const noise = await analyse('noise');
  assert.deepEqual(noise.out.beats, []);
  assert.equal(noise.out.tempo, null);
  assert.equal(noise.out.no_beat, 'no steady beat');
  assert.deepEqual(noise.out.marks, []);
  const noisy = await analyse('noisy');
  assert.ok(noisy.score.beats.f >= 0.9, `F ${noisy.score.beats.f}`);
});

test('a song: sections at their boundaries, the lifts, the drop where the bass comes back, and the stop', { timeout: 120000 }, async () => {
  const { out, score } = await analyse('song', { rate: 48000, channels: 2 });
  assert.ok(score.beats.f >= 0.95, `F ${score.beats.f}`);
  assert.ok(score.sections.at_3.recall >= 0.8, JSON.stringify(out.sections.map((s) => s.t)));
  assert.equal(out.sections[0].t, 0);
  assert.ok(Math.abs(out.sections.at(-1).t_end - out.seconds) < 0.01, 'sections cover the song');
  for (let i = 1; i < out.sections.length; i++) assert.equal(out.sections[i].t, out.sections[i - 1].t_end);
  assert.equal(score.lifts.recall, 1, JSON.stringify(out.marks));
  assert.equal(score.drops.f, 1, JSON.stringify(out.marks));
  assert.equal(score.stops.f, 1, JSON.stringify(out.marks));
  for (const m of out.marks) assert.ok(m.confidence > 0 && m.confidence <= 1, JSON.stringify(m));
});

test('silence and files under 4 s: nothing is claimed and nothing fails; from 4 s the tempo, not its double', { timeout: 120000 }, async () => {
  const silent = path.join(dir, 'silence.wav');
  writeWav(silent, [new Float32Array(48000 * 10)], 48000);
  const s = await ex.music(silent, { key: 'silence' });
  assert.equal(s.silent, true);
  assert.deepEqual([s.beats, s.downbeats, s.marks], [[], [], []]);
  assert.equal(s.tempo, null);
  assert.equal(s.no_beat, 'silent');
  for (const seconds of [0.5, 1.5, 3.5]) {
    const c = makeCase(CASES.find((x) => x.name === 'band-120'), { rate: 44100 });
    const file = path.join(dir, `short-${seconds}.wav`);
    writeWav(file, [c.channels[0].subarray(Math.round(44100 * 1), Math.round(44100 * (1 + seconds)))], 44100);
    const out = await ex.music(file, { key: `short-${seconds}` });
    assert.equal(out.tempo, null);
    assert.deepEqual(out.beats, []);
    assert.equal(out.no_beat, 'too short');
    assert.ok(near(out.seconds, seconds, 0.001));
  }
  const band = makeCase(CASES.find((x) => x.name === 'band-120'), { rate: 22050 }).channels[0];
  const { out: four } = await direct('band-4.5', { rate: 22050, signal: [band.subarray(22050, 22050 * 5.5)] });
  assert.ok(near(four.tempo.bpm, 120, 4.8), JSON.stringify(four.tempo));
  const empty = path.join(dir, 'empty.wav');
  writeWav(empty, [new Float32Array(0)], 44100);
  const e = await ex.music(empty, { key: 'empty' });
  assert.equal(e.silent, true);
  assert.equal(e.seconds, 0);
});

test('the evaluation script scores chosen cases as JSON, both stress sets included, and refuses unknown ones', { timeout: 120000 }, async () => {
  const run = (args) => promisify(execFile)(process.execPath, [path.join(ROOT, 'scripts', 'music-eval.mjs'), ...args], { env: { ...process.env, TMPDIR: dir } });
  const { stdout } = await run(['--cases', 'click-120,six-eight,claps', '--json']);
  const r = JSON.parse(stdout);
  assert.deepEqual(r.cases.map((c) => [c.case, c.set]), [['click-120', 'core'], ['six-eight', 'stress'], ['claps', 'stress-2']]);
  assert.ok(r.cases[0].score.beats.f >= 0.98 && Math.abs(r.cases[0].score.beats.offset) <= 0.005, JSON.stringify(r.cases[0].score.beats));
  assert.ok(r.cases[1].score.beats, 'a stress case is scored');
  const table = await run(['--cases', 'noise']);
  assert.match(table.stdout, /^case\tset\tbeat_f/);
  assert.match(table.stdout, /none \(no steady beat\)/);
  await assert.rejects(run(['--cases', 'no-such-case']), (e) => e.code === 2 && /usage/.test(e.stderr));
});

// A stress case written as a WAV and analysed as ingest does it.
async function stress(set, name) {
  const c = makeCase(set.find((x) => x.name === name), { rate: 44100 });
  const file = path.join(dir, `${name}.wav`);
  writeWav(file, c.channels, 44100);
  const out = await ex.music(file, { key: name });
  return { out, score: scoreCase(c.truth, out) };
}

test('a bell playing three against four does not make a bar: the downbeats\' confidence is low', { timeout: 120000 }, async () => {
  const { out, score } = await stress(STRESS_2, 'three-over-four');
  assert.ok(score.beats.f >= 0.95, `F ${score.beats.f}`);
  assert.ok(out.downbeat_confidence < 0.5, String(out.downbeat_confidence));
});

test('a compound meter: 6/8 is read in bars of two dotted quarters', { timeout: 120000 }, async () => {
  const { out, score } = await stress(STRESS, 'six-eight');
  assert.equal(out.meter, 2);
  assert.equal(score.meter, true);
  assert.ok(score.beats.f >= 0.95, `beat F ${score.beats.f}`);
  assert.ok(score.downbeats.f >= 0.95, `downbeat F ${score.downbeats.f}`);
});

test('unknown sample rate pads conservatively so a 500 Hz source never leaks past a held range', { timeout: 60000 }, async () => {
  const held = [[1.5, 2.5]];
  const decoded = [];
  for (const inside of ['0', '0.6*sin(2*PI*115*t)']) {
    const file = path.join(dir, `unknown-rate-500-${decoded.length}.wav`);
    await ffmpegRun('-f', 'lavfi', '-i', `aevalsrc='if(between(t,1.5,2.5),${inside},0.3*sin(2*PI*55*t))':s=500:d=5`, '-c:a', 'pcm_s16le', file);
    const { mute, muted } = muteSpan(held, { pad: 0, rate: 22050, sourceRate: undefined });
    const out = samples(await ex.wav(file, `unknown-rate-500-${decoded.length}`, { rate: 22050, mute }));
    for (let i = 0; i < out.length; i++) assert.ok(!nearAny(i / 22050, muted, 0) || out[i] === 0, `sample in muted range at ${i / 22050} s`);
    decoded.push(out);
    await ex.dropWav(`unknown-rate-500-${decoded.length - 1}`);
  }
  const [x, y] = decoded;
  const differ = [];
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) differ.push(i / 22050);
  assert.deepEqual(differ, [], `500 Hz source with unknown sampleRate leaked at ${differ.length} samples, first at ${differ[0]} s`);
});
