// The frame of the film at a time in it, as Review asks for it beside a finding (src/board/model.js
// frameAsk): on a real test daemon and a synthetic film of counted frames, the still that comes back
// is the film's own frame at that time, through every scene and version that plays, and never the
// first picture of its part. Where no part plays there is nothing to ask for.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { boardGet, board, request, ownerPost } from './helpers.mjs';
import { realFilm, PROJECT } from './canvas-real.mjs';
import { normalize, frameAsk } from '../src/board/model.js';

const run = promisify(execFile);
// A picture as 64 by 36 greys: one frame of a file, or a still.
const greys = async (args) => (await run('ffmpeg', ['-nostdin', '-hide_banner', '-loglevel', 'error', ...args, '-frames:v', '1', '-vf', 'scale=64:36,format=gray', '-f', 'rawvideo', 'pipe:1'], { encoding: 'buffer' })).stdout;
const apart = (a, b) => { assert.equal(a.length, b.length); let s = 0; for (let i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i]); return s / a.length; };

test('the frame asked for at a time is the frame of the film there, in every scene and in a version he picked', async () => {
  const r = await realFilm('film-frame');
  try {
    const { d, dir } = r;
    const c30 = path.join(dir, 'footage', 'clip30.mp4');
    const c25 = path.join(dir, 'footage', 'clip25.mov');
    const still = async (ask) => {
      for (let i = 0; i < 300; i++) {
        const res = await request(`http://127.0.0.1:${d.port}/api/board/stills`, { method: 'POST', body: { stills: [ask] }, headers: board(d) });
        assert.equal(res.status, 200, res.text);
        const s = res.json.stills[0];
        if (!['pending', 'waiting'].includes(s.status)) return s;
        await new Promise((ok) => setTimeout(ok, 100));
      }
      throw new Error('no still');
    };
    // The frame of the clip a still shows: the nearest of every fifth of a second, and how near.
    const shows = async (s, file, length) => {
      assert.equal(s.status, 'ready', JSON.stringify(s));
      const got = await boardGet(d, s.url);
      assert.equal(got.status, 200);
      const at = path.join(dir, 'still.jpg');
      fs.writeFileSync(at, got.body);
      const pic = await greys(['-i', at]);
      const all = [];
      for (let t = 0.1; t < length; t += 0.2) all.push([t, apart(pic, await greys(['-ss', t.toFixed(3), '-i', file]))]);
      return Number(all.sort((a, b) => a[1] - b[1])[0][0].toFixed(1));
    };
    // The film: 4 s of the first clip in three scenes, 3 s of the second, then the first from 1 s.
    let film = normalize(await r.read());
    for (const [t, file, length, want] of [[0.3, c30, 4, 0.3], [2.3, c30, 4, 2.3], [3.7, c30, 4, 3.7], [5.5, c25, 3, 1.5], [8.1, c30, 4, 2.1]]) {
      const ask = frameAsk(film, t);
      assert.equal(await shows(await still(ask), file, length), want, `the film at ${t} s`);
    }
    // Where nothing plays there is nothing to ask for.
    assert.equal(frameAsk(film, 9), null, 'the end of the film');
    assert.equal(frameAsk(film, -1), null);
    // A version he picked plays in its part, and what follows moves with it.
    const tighter = film.byId.get(r.scenes.middle).versions.find((v) => v.duration_s === 2 || v.label === 'tighter');
    const picked = await ownerPost(d, 'story_pick', { project: PROJECT, choice: `versions:${r.scenes.middle}`, option: tighter.id });
    assert.equal(picked.status, 201, picked.text);
    film = normalize(await r.read());
    assert.equal(film.byId.get(r.scenes.ending).in, 6);
    assert.equal(await shows(await still(frameAsk(film, 5.5)), c25, 3), 1.5, 'inside the version he picked');
    assert.equal(await shows(await still(frameAsk(film, 7.1)), c30, 4), 2.1, 'after it');
  } finally { await r.stop(); }
});
