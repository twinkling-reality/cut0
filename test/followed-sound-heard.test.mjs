// What a version file says of a shot's sound (sound_in, sound_out) is heard in the movie cut0 makes of
// the version: two clips that hold one steady tone each, made in code, and the movie listened to by
// measuring. Nothing is played aloud and nothing leaves this Mac.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { board, forged, request, tmpDir } from './helpers.mjs';
import { loud } from './hear-made.mjs';
import { P, madeFilm, ok } from './loop-made.mjs';
import { extractorActor } from '../src/store.mjs';
import { contentId } from '../src/media.mjs';

const TONES = { horn: 330, bell: 880 };

test('the movie cut0 makes of a followed version plays a shot\'s sound where its file says', { timeout: 180000 }, async () => {
  const dir = tmpDir('followed-heard');
  const f = await madeFilm('followed-heard', { footage: [dir] });
  try {
    for (const [name, hz] of Object.entries(TONES)) {
      const file = path.join(dir, `${name}.mov`);
      execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', '-f', 'lavfi', '-i', 'color=c=gray:s=320x180:r=25:d=10', '-f', 'lavfi', '-i', `sine=frequency=${hz}:sample_rate=48000:duration=10`,
        '-af', 'volume=-14dB', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', file]);
      f.d.store.recordAsset(extractorActor('probe', 'ffprobe', 'test'), P, { id: (await contentId(file)).id, path: file, type: 'video', probe: { duration: 10, width: 320, height: 180, fps: 25, rate: '25', audio: 'aac', sound: { channels: 1, rate: 48000 } } });
    }
    const at = (p, more) => request(`http://127.0.0.1:${f.d.port}${p}`, more);
    const movie = async (branch) => {
      let v = ok(await at('/api/board/preview', { method: 'POST', headers: board(f.d), body: { project: P, recipe: 'range', of: { branch } } }), [200, 201, 202]);
      for (const began = Date.now(); v.status !== 'ready';) {
        if (v.status === 'failed' || Date.now() - began > 60000) throw new Error(JSON.stringify(v));
        await new Promise((done) => { setTimeout(done, 100); });
        v = ok(await at(`/api/board/preview/${v.id}`, { headers: board(f.d) }), [200, 202]);
      }
      const file = path.join(dir, `${v.id}.mp4`);
      fs.writeFileSync(file, (await at(v.url, { headers: forged(f.d) })).body);
      return file;
    };
    // Which of the two is heard, over a stretch of the movie.
    const heard = (file, from, to) => Object.entries(TONES).filter(([, hz]) => loud(file, hz, from, to) > -40).map(([n]) => n);
    const plain = await movie(await f.save('opening-v1', f.cut(['horn', 0, 3], ['bell', 2, 5], ['horn', 5, 7])));
    assert.deepEqual([heard(plain, 2.2, 2.8), heard(plain, 3.2, 3.8), heard(plain, 6.2, 6.8)], [['horn'], ['bell'], ['horn']]);
    const said = await movie(await f.save('opening-v2', f.cut(['horn', 0, 3], ['bell', 2, 5, { sound_in: 1, sound_out: 6 }], ['horn', 5, 7])));
    assert.deepEqual(heard(said, 1.2, 1.8), ['horn'], 'before it comes in');
    assert.deepEqual(heard(said, 2.2, 2.8), ['horn', 'bell'], 'a second before its picture');
    assert.deepEqual(heard(said, 3.2, 5.8), ['bell']);
    assert.deepEqual(heard(said, 6.2, 6.8), ['horn', 'bell'], 'it goes on for a second under the next shot');
    assert.deepEqual(heard(said, 7.2, 7.8), ['horn']);
  } finally { await f.d.stop(); }
});
