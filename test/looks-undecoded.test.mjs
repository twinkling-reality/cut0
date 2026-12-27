// A look at a movie none of whose pictures the Mac could decode is no look: it fails and says so, and one that missed some
// says how many. The movies are made here, and the bytes of their pictures taken out of them.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { BIN_DIR, makeMedia, tmpDir } from './helpers.mjs';
import { createExtractor } from '../src/extract.mjs';

let ex; const movie = {}; let out;
before(async () => {
  const dir = tmpDir('looks-undecoded'); out = path.join(dir, 'x.prints');
  const whole = (await makeMedia(path.join(dir, 'in'), ['clip30.mp4']))['clip30.mp4'];
  const bytes = fs.readFileSync(whole);
  // What follows this share of its pictures' bytes is nothing.
  const at = bytes.lastIndexOf('mdat') + 4;
  let end = bytes.indexOf('moov'); if (end < at) end = bytes.length; else end -= 4;
  for (const [name, share] of [['none', 0], ['half', 0.5]]) { const b = Buffer.from(bytes); b.fill(0, at + Math.floor((end - at) * share), end); movie[name] = path.join(dir, `${name}.mp4`); fs.writeFileSync(movie[name], b); }
  movie.whole = whole;
  ex = createExtractor({ binDir: BIN_DIR, workDir: path.join(dir, 'work') });
});

test('a look none of whose pictures could be decoded fails and says so, whatever is looked for in them', { timeout: 300000 }, async () => {
  const no = /no frame of this movie could be decoded: \w+ -?\d+, \S/;
  await assert.rejects(() => ex.vision(movie.none), no);
  await assert.rejects(() => ex.faces(movie.none), no);
  await assert.rejects(() => ex.mouths(movie.none, [[0, 1]]), no);
  await assert.rejects(() => ex.prints(movie.none, { out }), no);
});

test('a look that missed some of its pictures says how many', { timeout: 300000 }, async () => {
  const whole = await ex.vision(movie.whole, { every: 0.25 });
  assert.equal(whole.failed, 0);
  const half = await ex.vision(movie.half, { every: 0.25 });
  assert.ok(half.failed > 0 && half.frames.length > 0, JSON.stringify([half.failed, half.frames.length]));
  assert.equal(half.frames.length + half.failed, whole.frames.length);
  assert.ok((await ex.faces(movie.half, { every: 0.25 })).failed > 0);
});

test('a look that has nothing to look at ends', { timeout: 60000 }, async () => {
  assert.deepEqual(await ex.mouths(movie.whole, [[9, 10]]).then((r) => [r.frames, r.looked]), [[], 0], 'all of it lies past its end');
  assert.deepEqual(await ex.prints(movie.whole, { skip: [[0, 9]], out }).then((r) => [r.entries, r.frames]), [0, 0], 'all of it is held');
});
