// Synthetic media for the board's tests: six calm clips made by ffmpeg from lavfi sources and tones
// (no footage, no voices) with each one's first frame, and the synthetic story read the daemon's
// sample is held against.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './helpers.mjs';

const run = promisify(execFile);
// Six calm synthetic clips, each with its own tone, so pictures and sound differ between versions.
const CLIPS = {
  c1: ['gradients=s=640x360:r=24:c0=0x8c9aa6:c1=0xd9d4c7:speed=0.02:d=8', 220],
  c2: ['gradients=s=640x360:r=24:c0=0x5d6b5e:c1=0xcfc9b8:type=radial:speed=0.03:d=8', 277],
  c3: ['mandelbrot=s=640x360:r=24,hue=s=0.12', 330],
  c4: ['gradients=s=640x360:r=24:c0=0xb7a99a:c1=0x58626b:type=circular:speed=0.02:d=8', 392],
  c5: ['gradients=s=640x360:r=24:c0=0x3e4a5a:c1=0xa8b5c0:speed=0.015:d=8', 440],
  c6: ['gradients=s=640x360:r=24:c0=0xd6d2cb:c1=0x7d8b84:type=spiral:speed=0.01:d=8', 523],
};

export async function makeCanvasMedia(dir) {
  fs.mkdirSync(dir, { recursive: true });
  for (const [name, [video, hz]] of Object.entries(CLIPS)) {
    const file = path.join(dir, `${name}.mp4`);
    if (fs.existsSync(file)) continue;
    await run('nice', ['-n', '10', 'ffmpeg', '-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', video, '-f', 'lavfi', '-i', `sine=frequency=${hz}:sample_rate=48000`,
      '-t', '8', '-af', 'volume=0.2', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '30', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-movflags', '+faststart', file]);
  }
  // Each clip's first frame, as the daemon's stills read gives it.
  for (const name of Object.keys(CLIPS)) {
    const file = path.join(dir, `${name}.jpg`);
    if (fs.existsSync(file)) continue;
    await run('nice', ['-n', '10', 'ffmpeg', '-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-i', path.join(dir, `${name}.mp4`), '-frames:v', '1', '-q:v', '4', file]);
  }
  return dir;
}

export const canvasStory = () => JSON.parse(fs.readFileSync(path.join(ROOT, 'test', 'fixtures', 'canvas-story.json'), 'utf8'));
