// A voice without what is around it, as much of it as is asked for, in a file of its own. macOS takes the voice out; here a
// stand-in does (what it leaves is known), so that this runs on a Mac without the tools to build it. The talk is made of numbers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { tmpDir } from './helpers.mjs';
import { buildContactSheet, buildCreditsPhotoTable, buildCropSheet, smartVerticalCrop, stabilizeClip, voiceClean } from '../src/kit/helpers.mjs';
import { parse } from '../src/cli-options.mjs';
import { runKitCli } from '../src/kit/cli.mjs';
import { muchOf } from '../src/kit/voice-clean.mjs';
import { wavOf, wavSamples } from '../src/word-times.mjs';
import { RATE, dice, talkOf } from './talk-made.mjs';

const ff = (...args) => execFileSync('ffmpeg', ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', ...args], { maxBuffer: 1 << 28 });
const print = (f) => createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const soundOf = (f) => { const b = ff('-i', f, '-map', '0:a:0', '-af', 'aresample=async=1:first_pts=0', '-ac', '1', '-ar', String(RATE), '-f', 's16le', '-'); return Float32Array.from({ length: b.length >> 1 }, (_, i) => b.readInt16LE(2 * i) / 32768); };
const rms = (x, a, b) => { let s = 0; const [i, j] = [Math.round(a * RATE), Math.round(b * RATE)]; for (let k = i; k < j; k++) s += x[k] * x[k]; return Math.sqrt(s / (j - i)); };
const db = (a, b) => 20 * Math.log10(a / b);

test('what is around a voice goes down by as much as is asked, the voice and the picture stay where they are, and the clip as it is', async () => {
  const dir = tmpDir('voice-clean'); const r = dice(4); const talk = talkOf([{ who: 'low' }, { who: 'low' }], { noise: 0 }); const LATE = 0.4;
  fs.writeFileSync(path.join(dir, 'v.wav'), wavOf(talk.samples.map((v) => v + (r() - 0.5) * 0.05), RATE)); const [clip, clean] = ['clip.mp4', 'out/clean.mp4'].map((f) => path.join(dir, f));
  ff('-f', 'lavfi', '-i', `testsrc2=s=160x90:r=25:d=${talk.seconds + LATE}`, '-itsoffset', String(LATE), '-i', path.join(dir, 'v.wav'), '-map', '0:v', '-map', '1:a', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', '-b:a', '256k', clip); const before = print(clip);
  // The voice alone is the talk itself here, which this knows; what is left of the rest is told by much.
  const asked = []; let bad = null; const extractor = { async isolate([{ from, to }], { much }) {
    if (bad) throw bad; asked.push(much); const raw = path.join(dir, 'raw.wav'); ff('-i', from, '-ac', '1', '-ar', String(RATE), '-c:a', 'pcm_s16le', raw); const { samples } = wavSamples(fs.readFileSync(raw)); const shift = Math.round(LATE * RATE);
    fs.writeFileSync(raw, wavOf(samples.map((v, i) => { const own = talk.samples[i - shift] ?? 0; return own + (1 - much / 100) * (v - own); }), RATE)); ff('-i', raw, '-ar', '48000', '-c:a', 'pcm_s24le', to);
  } };
  const make = (more) => voiceClean({ input: clip, output: clean, extractor, ...more });
  const out = await make({ much: 90 }); assert.deepEqual(asked, [90]); assert.equal(print(clip), before, 'the clip itself is as it was');
  const [was, is] = [soundOf(clip), soundOf(clean)]; const [first, second] = talk.lines.map((l) => [l[0][0] + LATE, l.at(-1)[1] + LATE]); const pause = [first[1] + 0.1, second[0] - 0.1];
  const less = db(rms(was, ...pause), rms(is, ...pause)); assert.ok(less > 14 && less < 26, `the pause is ${less.toFixed(1)} dB quieter`); assert.ok(Math.abs(db(rms(was, ...first), rms(is, ...first))) < 1.5, 'the voice is as loud as it was');
  // As late after the picture as it was: the two sounds are most alike with no shift between them, in each line.
  const shift = (from, to) => { let [best, at] = [-Infinity, 0]; for (let d = -800; d <= 800; d += 4) { let sum = 0; for (let i = Math.round(from * RATE); i < to * RATE; i++) sum += was[i] * (is[i + d] ?? 0); if (sum > best) [best, at] = [sum, d]; } return at / RATE; };
  for (const line of [first, second]) assert.ok(Math.abs(shift(...line)) <= 0.001, `moved by ${shift(...line)} s`);
  const frames = (f) => String(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v', '-show_entries', 'packet=pts_time,size', '-of', 'csv=p=0', f])); assert.equal(frames(clean), frames(clip), 'the picture is not made again');
  assert.ok(Math.abs(out.measured.around_quieter_db - less) < 6, JSON.stringify(out.measured)); assert.ok(Math.abs(out.measured.voice_quieter_db) < 2, JSON.stringify(out.measured)); assert.match(out.line, /clip\.mp4 is as it was/); assert.deepEqual(fs.readdirSync(path.join(dir, 'out')), ['clean.mp4'], 'nothing is left beside it');

  // All of it gone leaves pauses with nothing at all in them: that is the quietest, and not left out of what is measured.
  const none = await make({ much: 100 }); assert.ok(none.measured.around_quieter_db > 30 && none.measured.around_quieter_db < 96, JSON.stringify(none.measured)); assert.ok(Math.abs(none.measured.voice_quieter_db) < 2, JSON.stringify(none.measured));
  const good = print(clean); bad = new Error('no voice could be taken out'); await assert.rejects(make({ much: 50 }), /no voice/); assert.equal(print(clean), good, 'one that fails leaves the last one');
  await assert.rejects(make({ much: 101 }), /from 0 \(none\) to 100/); await assert.rejects(make({ much: Number('some') }), /from 0/); await assert.rejects(voiceClean({ input: clip, output: clip, much: 50, extractor }), /another file/);
  fs.symlinkSync(clip, path.join(dir, 'same.mp4')); await assert.rejects(voiceClean({ input: clip, output: path.join(dir, 'same.mp4'), much: 50, extractor }), /another file/); assert.equal(print(clip), before);
  ff('-f', 'lavfi', '-i', 'testsrc2=s=160x90:r=25:d=1', path.join(dir, 'mute.mp4')); await assert.rejects(voiceClean({ input: path.join(dir, 'mute.mp4'), output: clean, much: 50, extractor }), /has no sound/);
});

test('how much goes is a number that was typed: without one nothing is made by a guess', () => {
  const typed = (...argv) => muchOf(parse(['kit', 'helpers', 'voice-clean', ...argv]).much);
  assert.deepEqual([typed(), typed('--much', '35'), typed('--much=0')], [60, 35, 0]);
  for (const none of [['--much'], ['--much='], ['--much', ''], ['--much', ' '], ['--much', '--loudnorm'], ['--much', 'half']]) assert.ok(Number.isNaN(typed(...none)), none.join(' '));
});

test('a strength that is none, or none typed behind the name, is refused, and not taken for another way to clean', async () => {
  const dir = tmpDir('voice-clean-strength'); const [clip, clean] = ['in.wav', 'out.wav'].map((f) => path.join(dir, f)); ff('-f', 'lavfi', '-i', 'sine=300:d=1', clip);
  const run = (...argv) => { const { _: [, ...rest], ...a } = parse(['kit', 'helpers', 'voice-clean', '--in', clip, '--out', clean, '--json', ...argv]); return runKitCli(a, rest); };
  for (const none of [['--strength', 'storng'], ['--strength'], ['--strength=']]) { await assert.rejects(run(...none), /gentle, medium, strong/, none.join(' ')); assert.ok(!fs.existsSync(clean)); }
  assert.equal(await run('--strength', 'medium'), 0); assert.ok(fs.existsSync(clean));
});

test('no helper writes over the clip it reads, also not where its name is said in other letters or is a link to it', async () => {
  const dir = tmpDir('voice-clean-over'); const clip = path.join(dir, 'IMG_1.MOV'); ff('-f', 'lavfi', '-i', 'testsrc2=s=160x90:r=25:d=1', '-f', 'lavfi', '-i', 'sine=300:d=1', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', clip); const before = print(clip);
  const link = path.join(dir, 'link.mov'); fs.linkSync(clip, link); const extractor = { async isolate([{ from, to }]) { fs.copyFileSync(from, to); } };
  // On a disk that tells IMG_1.MOV from img_1.mov the second name is another file.
  for (const out of [clip, link, ...(fs.existsSync(path.join(dir, 'img_1.mov')) ? [path.join(dir, 'img_1.mov')] : [])]) for (const make of [
    () => voiceClean({ input: clip, output: out, much: 60, extractor }), () => voiceClean({ input: clip, output: out }), () => stabilizeClip({ input: clip, output: out }), () => stabilizeClip({ input: clip, output: path.join(dir, 'steady.mov'), compareOutput: out }), () => smartVerticalCrop({ input: clip, output: out }),
  ]) { await assert.rejects(make(), /another file/); assert.equal(print(clip), before, `${path.basename(out)} is the clip`); }
});

test('no sheet is written over a clip or a photo it is made of', async () => {
  const dir = tmpDir('sheet-over'); const at = (f) => path.join(dir, f); const [clip, one, two] = ['IMG_1.MOV', 'IMG_2.JPG', 'IMG_3.JPG'].map(at);
  ff('-f', 'lavfi', '-i', 'testsrc2=s=160x90:r=25:d=1', '-c:v', 'libx264', '-preset', 'ultrafast', clip); for (const f of [one, two]) ff('-f', 'lavfi', '-i', 'testsrc2=s=160x90', '-frames:v', '1', f);
  const all = () => [clip, one, two].map(print); const before = all(); fs.linkSync(two, at('link.jpg')); const two_ = [{ path: one, t: 0 }, { path: two, t: 0 }];
  for (const make of [
    () => buildContactSheet({ input: clip, output: clip }), () => buildContactSheet({ input: one, output: one }), () => buildCropSheet({ clips: two_, output: two }), () => buildCropSheet({ clips: two_, output: at('link.jpg') }),
    () => buildCreditsPhotoTable({ photos: [one, two], outputJson: two }), () => buildCreditsPhotoTable({ photos: [one, two], outputJson: at('table.json'), outputSheet: one }),
  ]) { await assert.rejects(make(), /another file/); assert.deepEqual(all(), before, 'what it is made of is as it was'); }
  await buildCropSheet({ clips: two_, output: at('sheet.jpg') }); await buildContactSheet({ input: clip, output: at('stills.jpg') }); assert.deepEqual(all(), before);
});
