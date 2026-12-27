// Which way the camera goes is said the right way round: a drawn picture by which the camera goes down and up, closer and away,
// left and right, looked at as footage is (cut0-extract vision), and what is told of it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { BIN_DIR, tmpDir } from './helpers.mjs';
import { createExtractor } from '../src/extract.mjs';
import { run } from '../src/media.mjs';
import { cameraWay } from '../src/camera-way.mjs';
import { deriveCameraMotionFacts } from '../src/footage-analysis.mjs';

const dir = tmpDir('camera-way');
// A picture with spots of many sizes, so that where it went can be seen: no two places of it are alike.
function spots(to, w, h) {
  const px = Buffer.alloc(w * h * 3, 90);
  let s = 7;
  const next = () => (s = (s * 48271) % 2147483647) / 2147483647;
  for (let i = 0; i < 2500; i++) {
    const [cx, cy, r, v] = [next() * w, next() * h, 3 + next() * 14, 30 + Math.floor(next() * 200)];
    for (let y = Math.max(0, Math.floor(cy - r)); y < Math.min(h, cy + r); y++) for (let x = Math.max(0, Math.floor(cx - r)); x < Math.min(w, cx + r); x++) if ((x - cx) ** 2 + (y - cy) ** 2 < r * r) px.fill(v, (y * w + x) * 3, (y * w + x) * 3 + 3);
  }
  fs.writeFileSync(to, Buffer.concat([Buffer.from(`P6\n${w} ${h}\n255\n`), px]));
}

test('up and down, closer and away, left and right are said as they are', async () => {
  const wall = path.join(dir, 'wall.ppm');
  spots(wall, 1400, 1400);
  const ex = createExtractor({ binDir: BIN_DIR, workDir: path.join(dir, 'work') });
  const zoom = (by) => `scale=w='2*trunc(1400*(${by})/2)':h='2*trunc(1400*(${by})/2)':eval=frame,crop=640:360:x='700*(${by})-320':y='700*(${by})-180'`;
  const ways = {
    pan_right: ["crop=640:360:x='100+t*100':y=300", (w) => w.x > 0.1],
    pan_left: ["crop=640:360:x='600-t*100':y=300", (w) => w.x < -0.1],
    tilt_down: ["crop=640:360:x=300:y='100+t*60'", (w) => w.y > 0.1],
    tilt_up: ["crop=640:360:x=300:y='500-t*60'", (w) => w.y < -0.1],
    push_in: [zoom('1+t*0.25'), (w) => w.grow > 0.1],
    pull_out: [zoom('1.8-t*0.3'), (w) => w.grow < -0.1],
  };
  for (const [name, [how, is]] of Object.entries(ways)) {
    const to = path.join(dir, `${name}.mp4`);
    await run('ffmpeg', ['-nostdin', '-loglevel', 'error', '-y', '-loop', '1', '-framerate', '30', '-t', '2', '-i', wall, '-vf', how, '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', to]);
    const { frames } = await ex.vision(to, { every: 1, size: 512 });
    const seen = frames.filter((f) => Array.isArray(f.moves));
    assert.ok(seen.length && seen.every((f) => is(cameraWay(f))), `${name}: ${JSON.stringify(seen.map(cameraWay))}`);
    assert.deepEqual(deriveCameraMotionFacts(frames, null, 'a1', 2, null, null, 'o1', null).map((f) => f.label), [name]);
  }
  assert.deepEqual(Object.values(cameraWay({})), [NaN, NaN, NaN], 'what was not measured is not told as standing still');
});
