// A clip whose sound begins later than its picture, as a clip that was cut without being made again often has it: what is heard
// in it is at the clip's own seconds, and so is what is kept silent.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { tmpDir } from './helpers.mjs';
import { createExtractor } from '../src/extract.mjs';
import { wavSamples } from '../src/word-times.mjs';

test('what is heard in a clip with a late sound is at the seconds of the clip, and what is held back is silent there', async () => {
  const dir = tmpDir('sound-late'); const clip = path.join(dir, 'clip.mov');
  // A second of a tone, half a second of nothing, a second of a tone: 0.7 s after the picture begins.
  execFileSync('ffmpeg', ['-nostdin', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=64x36:r=25:d=4', '-itsoffset', '0.7', '-f', 'lavfi', '-i', "aevalsrc='0.4*sin(2*PI*440*t)*(lt(t,1)+gt(t,1.5))':d=2.5:s=48000", '-map', '0:v', '-map', '1:a', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'pcm_s16le', clip]);
  const ex = createExtractor({ cacheDir: path.join(dir, 'cache'), workDir: path.join(dir, 'work') });
  try {
    const loud = async (key, mute) => { const { samples, rate } = wavSamples(fs.readFileSync(await ex.wav(clip, key, { mute }))); const at = []; const n = rate / 100; for (let k = 0; k * n < samples.length; k++) { let s = 0; for (let i = k * n; i < Math.min(samples.length, (k + 1) * n); i++) s = Math.max(s, Math.abs(samples[i])); if ((s > 0.1) !== !!(at.length % 2)) at.push(k / 100); } return at; };
    const near = (got, want) => assert.ok(got.length === want.length && got.every((v, i) => Math.abs(v - want[i]) <= 0.02), `${got} and not ${want}`);
    near(await loud('whole', []), [0.7, 1.7, 2.2]); near(await loud('held', [[1, 1.4]]), [0.7, 1, 1.4, 1.7, 2.2]);
  } finally { await ex.close?.(); }
});
