// Where else in their film a technique could be tried (src/craft-next.mjs): every place rests on something measured there,
// is told to the person without a number and to the agent with the shot's, and nothing measured is nothing offered. The
// clips, what was measured of them and every word are made up.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { craftFilm, FPS, P } from './craft-made.mjs';
import { NEXT_FOUND, nextFor } from '../src/craft-next.mjs';
import { layOf } from '../src/without-it.mjs';

let f;
before(async () => {
  f = await craftFilm('craft-next', { size: '320x180', clips: { wide: { probe: { width: 3840, height: 2160 } }, quick: { probe: { fps: 50, rate: '50' } }, sweep: {}, still: { lasts: 30 } } });
  // boat goes to the right all the time, net does so from 12 s on; gull and lamp turn about; rope, still, wide and quick stand.
  const [right, up, none] = [[0.12, 0], [0, -0.12], [0, 0]];
  f.moves('boat', () => right); f.moves('net', (t) => (t >= 12 ? right : up)); f.moves('gull', () => up); f.moves('lamp', () => up);
  for (const n of ['rope', 'wide', 'quick']) f.moves(n, () => none);
  f.moves('sweep', (t) => (t >= 4 && t < 10 ? right : none));
  for (const [n, time] of [['boat', '2026-08-14T10:00:00Z'], ['gull', '2026-08-14T10:20:00Z'], ['net', '2026-08-16T09:00:00Z']]) f.observe('meta', n, [{ name: 'meta.taken', value: { time } }]);
  f.observe('vision', 'still', [{ name: 'vision.frames', value: { frames: Array.from({ length: 30 }, (_, i) => ({ t: i + 0.5, moves: none, grow: 0, change: 0.1 })) } }]);
});
after(async () => { await f?.d.stop(); });

// A cut of these shots, [clip, in, out, more], each heard with its picture unless it is silent; the song under all of it.
function laid(shots, more = {}) {
  const { store } = f.d;
  const rows = [];
  let at = 0;
  for (const [n, a, b, x = {}] of shots) {
    const len = Math.round((b - a) * FPS);
    const row = { file: f.ids[n], src_in: a, rec_in: at, rec_out: at + len, speed: 100, trans_out: x.trans ?? 'cut' };
    rows.push({ kind: 'pic', lane: 0, level_db: -96, ...row });
    if (!x.silent) rows.push({ kind: 'snd', lane: -1, level_db: -6, role: 'dialogue', ...row });
    at += len;
  }
  rows.push({ kind: 'snd', lane: -2, level_db: -10, role: 'music', file: f.ids.song, src_in: 0, rec_in: 0, rec_out: at, speed: 100 });
  const lay = layOf([{ from: 0, rows }], FPS);
  const files = new Map(Object.values(f.ids).map((id) => [id, { asset: id, lasts: id === f.ids.song ? 60 : 20, sound: true }]));
  const tl = { shots: lay.pics.map((p, i) => ({ kind: 'pic', index: i + 1, film_in_s: p.at / FPS })) };
  return { lay, files, fps: FPS, tl, full: 1080, assetOf: (id) => store.getAsset(id), sameAs: (id) => id, ...more };
}
const next = (id, shots, taken = []) => nextFor(id, { store: f.d.store, project: P, laid: laid(shots), taken: new Set(taken) });
const told = (list) => list.map((x) => [x.shot ?? x.clip, x.why]);

test('sound that goes on, or is there before: by what is heard, by its name where it has one, and never where it is already used', async () => {
  const CUT = [['boat', 2, 6], ['gull', 5, 9], ['rope', 2, 6], ['net', 3, 7]];
  assert.deepEqual([await next('l-cut', CUT), await next('j-cut', CUT)], [[], []], 'nothing measured, nothing offered');
  // boat is loud all through, the others are not.
  f.loud('boat', () => -18); f.loud('gull', () => -40); f.loud('rope', (t) => (t < 2 ? -16 : -40)); f.loud('net', () => -40);
  assert.deepEqual(told(await next('l-cut', CUT)), [[2, 'What you hear in this shot is louder than what comes after it. Let it run on under the next one.']]);
  assert.deepEqual(told(await next('j-cut', CUT)), [[3, 'What you hear is there just before the second picture begins, louder than what is heard now. Let it come in under the first.']]);
  f.observe('sounds', 'boat', [{ name: 'sound.windows', value: { windows: Array.from({ length: 20 }, (_, t) => ({ t, d: 1, speech: 0, top: [['water', 0.7]] })) } }]);
  const [one] = await next('l-cut', CUT);
  assert.deepEqual([one.why, one.note], ['The water in this shot is louder than what comes after it. Let it run on under the next one.', 'Shot 1 sounds on after its cut, louder than what comes next.']);
  assert.deepEqual([one.at_s, one.from_s, one.to_s], [4, 2, 7], 'played from before the cut to after it');
  assert.deepEqual(await next('l-cut', CUT, [2]), [], 'not where it is one already');
  f.says('gull', 8.4, 10.6, 'and then it was gone.');
  assert.equal((await next('l-cut', CUT, [2]))[0].why, 'Somebody is still speaking when this shot ends: “and then it was gone.” Let them finish over the next one.');
});

test('a camera that stands still: a hold where the clip goes on, a jump where it is long enough, closer where it was filmed larger', async () => {
  const CUT = [['boat', 2, 4], ['rope', 2, 5], ['gull', 3, 5], ['wide', 2, 5], ['net', 1, 3]];
  const hold = await next('hold', CUT);
  assert.deepEqual(told(hold), [[2, 'The camera stands still, and the clip goes on for 15 seconds more. Stay on it.']]);
  assert.ok(told(await next('jump-cut', CUT)).some(([shot, why]) => shot === 2 && why === 'The camera stands still here for five seconds. Take out the middle, and only what moves will jump.'));
  assert.deepEqual(await next('punch-in', CUT), await next('punch-in', CUT), 'the same answer twice');
  assert.deepEqual((await next('punch-in', CUT)).map((x) => [x.shot, x.note]), [[4, 'The camera stands still, and it was filmed 2 times as large as the film.']]);
});

test('a movement that could run over the cut, by where in the clip of the second shot the camera goes the same way', async () => {
  const [one] = await next('match-cut', [['boat', 2, 5], ['net', 2, 5], ['rope', 1, 3]]);
  assert.match(one.why, /^The camera goes right as the first shot ends, and in the clip of the second it does so too, (?:ten|11|eleven|ten and a half) (?:and a half )?seconds later\. Begin it there, and one movement runs over the cut\.$/);
  assert.equal(one.shot, 2);
  assert.deepEqual(await next('match-cut', [['rope', 2, 5], ['net', 2, 5]]), [], 'nothing moves as the first one ends');
});

test('clips this cut does not play: where the camera turns, where it stands long enough, and what was filmed quickly', async () => {
  const CUT = [['gull', 0, 20], ['boat', 0, 20], ['net', 0, 20], ['lamp', 0, 20]];
  const pan = await next('pan-tilt', CUT);
  assert.deepEqual(pan.map((x) => x.clip), [f.ids.sweep]);
  assert.match(pan[0].why, /^The camera turns to the right here for (?:five|six|five and a half) seconds\. It is not in this cut\. It could show a place bit by bit\.$/);
  assert.ok(pan[0].in_s >= 3 && pan[0].out_s <= 11, JSON.stringify(pan[0]));
  assert.deepEqual(await next('pan-tilt', [...CUT, ['sweep', 3, 11]]), [], 'not where the cut has it');
  assert.deepEqual(told(await next('slow-motion', [['boat', 1, 3], ['quick', 2, 5]])), [[2, 'It was filmed with 50 pictures a second. Play it at half its speed, and it stays smooth.']]);
});

test('time between two shots, and an end that is a plain cut', async () => {
  const CUT = [['boat', 2, 5], ['gull', 2, 5], ['net', 2, 5]];
  assert.deepEqual(told(await next('dissolve', CUT)), [[3, '2 days lie between these two shots, and it is a plain cut. Let the one melt into the other, and the time is felt.']]);
  assert.deepEqual(told(await next('fade', CUT)), [[3, 'The film ends in a plain cut. Let its last picture go dark slowly.']]);
  assert.deepEqual(await next('fade', [...CUT.slice(0, 2), ['net', 2, 5, { trans: 'fade:24' }]]), []);
});

test('the song: a cut just beside a beat, and a drop in the middle of a shot', async () => {
  const CUT = [['boat', 2, 4], ['gull', 2, 4.16], ['net', 2, 6]];
  assert.deepEqual([await next('cut-on-beat', CUT), await next('hit-point', CUT)], [[], []]);
  f.observe('music', 'song', [{ name: 'music.beats', value: { beats: Array.from({ length: 60 }, (_, i) => i) } }, { name: 'music.mark', at: [6, 6.1], value: { kind: 'drop' } }]);
  assert.deepEqual((await next('cut-on-beat', CUT)).map((x) => [x.shot, x.why, x.note]), [[3, 'This cut comes an instant after a beat of the song. Put it on the beat.', 'The cut into shot 3 comes 4 frames after a beat.']]);
  assert.deepEqual(told(await next('hit-point', CUT)), [[3, 'The song gets big here, in the middle of a shot. Let the picture change with it.']]);
});

test('somebody who speaks over one picture could be left for a moment, and a clip that stands still for long could be played fast', async () => {
  f.says('lamp', 2, 9, 'this is where my father learned to swim.');
  assert.deepEqual(told(await next('cutaway', [['boat', 2, 4], ['lamp', 1, 10], ['rope', 1, 3]])), [[2, 'Somebody speaks here for nine seconds over one picture: “this is where my father learned to swim.” Show what they speak of for a moment, and come back.']]);
  assert.deepEqual(told(await next('time-lapse', [['boat', 2, 4]])).slice(0, 1), [[f.ids.still, 'The camera stands still here for 30 seconds. Play it many times as fast, and what is slow in it moves.']]);
});

test('at most three, apart from each other and of different clips, and for what cannot be measured none', async () => {
  for (const n of ['lamp', 'wide', 'quick']) f.loud(n, () => -18);
  const many = Array.from({ length: 4 }, () => ['boat', 'lamp', 'wide', 'quick'].flatMap((n) => [[n, 2, 5], ['gull', 5, 8]])).flat();
  const list = await next('l-cut', many);
  assert.equal(list.length, 3);
  assert.equal(new Set(list.map((x) => many[x.shot - 2][0])).size, 3, 'never the same clip twice');
  for (const [i, x] of list.entries()) for (const y of list.slice(i + 1)) assert.ok(Math.abs(x.at_s - y.at_s) >= 12);
  assert.ok(list.every((x) => !/\d/.test(x.why)), 'no number of a shot: the picture shows which');
  for (const id of ['montage', 'cold-open', 'freeze-frame', 'speed-ramp', 'handheld']) assert.deepEqual([NEXT_FOUND.includes(id), await next(id, many)], [false, []]);
});
