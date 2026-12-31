// A version file names a camera's original and cut0 holds its converted copy, or the other way round: the
// same name under another type of file. It is the same clip when nothing else carries the name and the
// shot's range lies in it, and the shot says how it was matched (src/version-shots.mjs otherType).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { madeFilm, P, CLIPS } from './loop-made.mjs';
import { extractorActor } from '../src/store.mjs';

let f;
const MORE = 'more than one clip in cut0 answers to this name, so none was picked';
const NONE = 'cut0 does not have this piece';
const shotsOf = async (branch) => (await f.board(`/api/board/shots?project=${P}&version=${branch}`)).shots;
const add = (id, path, more = {}) => f.d.store.recordAsset(extractorActor('probe', 'ffprobe', 'test'), P, { id, path, type: 'video', probe: { duration: 20, width: 1920, height: 1080, fps: 25, rate: '25' }, ...more });
before(async () => { f = await madeFilm('other-type'); await f.look(); }); // five clips of 20 s, each a .mov
after(async () => { await f?.d.stop(); });

test('a clip named under another type of file is taken, says so, and gives way to the file itself', async () => {
  const id = await f.save('opening-v1', f.cut(['boat', 0, 4, { media: 'BOAT.mp4' }], ['gull', 1, 4], ['net', 18, 20, { media: '/cards/one/net.mxf' }]));
  const list = await shotsOf(id);
  assert.deepEqual(list.map((s) => [s.clip, s.missing ?? false, s.clip_line ?? null]), [
    [CLIPS.boat, false, 'matched by its name: the file says .mp4, and cut0 holds this clip as .mov'],
    [CLIPS.gull, false, null],
    [CLIPS.net, false, 'matched by its name: the file says .mxf, and cut0 holds this clip as .mov'],
  ]);
  const b = f.d.store.getBranch(id);
  assert.deepEqual([b.state, b.ranges.map((r) => r.asset)], ['done', [CLIPS.boat, CLIPS.gull, CLIPS.net]], 'it plays from cut0 itself');
  add('a0000000000007799', '/cards/two/boat.mp4');
  const now = await shotsOf(id);
  assert.deepEqual([now[0].clip, now[0].clip_line], ['a0000000000007799', undefined], 'the file it names, once cut0 has it');
});

test('not taken: a range past its end, a still for a movie, a name several clips carry', async () => {
  const other = 'a0000000000007798';
  add(other, '/cards/two/rope.mov');
  const id = await f.save('market-v1', f.cut(
    ['net', 18, 21, { media: 'net.mp4' }], ['net', 20, 20.5, { media: 'net.mp4' }], ['net', 19, 20.02, { media: 'net.mp4' }],
    ['gull', 1, 4, { media: 'gull.jpg' }], ['gull', 1, 4, { media: 'gull.wav' }], ['rope', 1, 4, { media: 'rope.mp4' }], ['lamp', 1, 4, { media: 'lamp.take2' }],
  ));
  assert.deepEqual((await shotsOf(id)).map((s) => [s.clip, s.missing_line ?? null]), [
    [null, NONE], [null, NONE], [CLIPS.net, null], [null, NONE], [null, NONE], [null, MORE], [null, NONE],
  ]);
});

test('a GoPro clip is taken under either of the two names the camera gives it, and two of one number are not', async () => {
  const [small, one, two, later] = ['a0000000000007790', 'a0000000000007791', 'a0000000000007792', 'a0000000000007793']; add(small, '/cards/small/GL010532.mp4'); add(one, '/cards/one/GL010600.mp4'); add(two, '/cards/two/GH010600.mp4');
  const id = await f.save('gopro-v1', f.cut(['boat', 1, 4, { media: 'GX010532.MP4' }], ['boat', 18, 20.05, { media: 'GX010532.MP4' }], ['boat', 18, 20.4, { media: 'GX010532.MP4' }], ['boat', 1, 4, { media: 'GX020532.MP4' }], ['boat', 1, 4, { media: 'GX010600.MP4' }]));
  const said = (list) => list.map((s) => [s.missing ? null : s.clip, s.missing_line ?? s.clip_line ?? null]); const as = 'matched by its name: the file says GX, and cut0 holds this clip as GL';
  assert.deepEqual(said(await shotsOf(id)), [[small, as], [small, as], [null, NONE], [null, NONE], [null, MORE]]);
  add(later, '/cards/large/GX010532.MP4'); assert.equal((await shotsOf(id))[0].clip, later, 'the file it names, once cut0 has it');
});
