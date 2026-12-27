// What was said to change, held against what did: with lists like those agents wrote for a second and a third cut, where
// each of them was stopped two to six times over changes that were none, or that they had said.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tempDir } from './temp-folder.mjs';
import { EDIT_TABLE_COLUMNS } from '../src/edit-table.mjs';
import { changedPlaces } from '../src/changed-places.mjs';
import { compareSentFilms } from '../src/sent-compare.mjs';
import { parseDeclaredSpec } from '../src/kit/preview.mjs';
import { partFileName } from '../src/kit/init.mjs';
import { asDeclared, enough, refusal, saidTooMuch } from '../src/kit/declared-words.mjs';

const FPS = 30;
const dir = tempDir('cut0-changed-places-');
let n = 0;
const cut = (rows, { pieces = null } = {}) => {
  const at = path.join(dir, `cut-${n += 1}`); fs.mkdirSync(at);
  fs.writeFileSync(path.join(at, 'WEEKEND.tsv'), `${[EDIT_TABLE_COLUMNS, ...rows.map((r) => EDIT_TABLE_COLUMNS.map((c) => r[c] ?? ''))].map((c) => c.join('\t')).join('\n')}\n`);
  if (pieces) fs.writeFileSync(path.join(at, 'PIECES.tsv'), `table\tfile\tfrom\tto\twhat\tfcp\n${pieces.map((p) => `WEEKEND.tsv\tpieces/${p[0]}\t${p[1]}\t${p[2]}\t\t\n`).join('')}`);
  return at;
};
const against = (was, now, said) => compareSentFilms({ prevDir: cut(was), curDir: cut(now), declared: parseDeclaredSpec(said), fps: FPS });
const left = (was, now, said = 'credits_photos') => against(was, now, said).undeclared_changes.map((c) => `${c.row} ${(c.places ?? [c.changed]).map((p) => p.join('-')).join(',')}`);
// The shots one after another, [clip, second in it, frames, more], numbered as they come.
const shots = (list, from = 0) => { let at = from; return list.map(([file, src_in, frames, more], i) => { const r = { kind: 'pic', row: `V${i + 1}`, file: `Footage/${file}.mov`, src_in, src_out: src_in + frames / FPS, rec_in: at, rec_out: at += frames, lane: 0, level_db: 'mute', ...more }; return r; }); };
const sound = (row, file, src_in, from, to, more = {}) => ({ kind: 'snd', row, file: `Footage/${file}.mov`, src_in, src_out: src_in + (to - from) / FPS, rec_in: from, rec_out: to, lane: 1, level_db: 0, ...more });
const song = (src_in, from, to, more) => ({ ...sound('M1', 'song', src_in, from, to, more), file: 'Music/song.m4a' });
const five = [['sea', 1, 90], ['table', 3, 90], ['bench', 8, 120], ['kite', 4, 210], ['walk', 0, 150]];

test('two seconds put in at the start are the one change, also where the song now begins with them and its loudness is written anew', () => {
  const was = [...shots(five), song(20, 0, 660, { fade_in: 20, keys: '0:4;68:3;75:1;140:1;150:-6;300:-6;310:0' }), sound('A1', 'sea', 1, 0, 120, { fade_in: 10, fade_out: 20 })];
  // The first mark lies two seconds earlier, and is as loud: on the way to the next the song is a little louder or softer than it was.
  const now = [...shots([['table', 0.5, 60], ...five]), song(18, 0, 720, { fade_in: 20, keys: '0:4;128:3;135:1;200:1;210:-6;360:-6;370:0' }), sound('A1', 'sea', 1, 60, 180, { fade_in: 10, fade_out: 20 }), sound('A2', 'table', 0.5, 0, 68, { fade_out: 12 })];
  assert.deepEqual(left(was, now, 'Weekend:0-60'), []);
  // The same with the song a second further on under all that follows: that is another song there.
  const moved = now.map((r) => (r.row === 'M1' ? { ...r, src_in: 19 } : r));
  assert.deepEqual(left(was, moved, 'Weekend:0-60'), ['M1 0-720']);
});

test('a shorter shot is said by the shot as it is now, and what comes sooner by it is no change', () => {
  const was = [...shots(five), song(20, 0, 660), sound('A1', 'walk', 0, 505, 660)];
  const shorter = [five[0], five[1], ['bench', 8, 82], five[3], five[4]];
  // The song goes on under the cut, and so lies later in itself under what follows.
  const now = [...shots(shorter), song(20, 0, 622), sound('A1', 'walk', 0, 467, 622)];
  assert.deepEqual(left(was, now, 'Weekend:180-262'), []);
  assert.deepEqual(left(was, now, 'Weekend:180-255'), ['V3 180-262'], 'not by less than all of it');
  assert.deepEqual(left(was, now, 'Weekend:262-300'), [], 'and as well by the frames that went');
  // A song that is put on the pictures after it as it was, in two rows.
  const two = [...shots(shorter), song(20, 0, 262), { ...song(20 + 300 / FPS, 262, 622), row: 'M2' }, sound('A1', 'walk', 0, 467, 622)];
  assert.deepEqual(left(was, two, 'Weekend:180-262'), []);
});

test('one shot instead of two, as long as they were, is said by where it stands', () => {
  const was = shots(five);
  const now = shots([['sea', 5, 60], five[0], five[1], ['above', 2, 330], five[4]]);
  assert.deepEqual(left(was, now, 'Weekend:0-60,Weekend:240-570'), []);
  // One that went and left nothing where it was is always said on its own.
  const lost = shots([['table', 0.5, 60], ...five.slice(1)]);
  assert.deepEqual(left(was, lost, 'Weekend:0-60'), ['V1 0-90'], 'the first shot went with the one that was put in');
  assert.deepEqual(left(was, shots([five[0], five[1], five[3], five[4]]), 'Weekend:170-190'), [], 'said by a stretch that goes over the place');
  assert.deepEqual(left(was, shots([five[0], five[1], five[3], five[4]]), 'Weekend:180-190'), ['V3 180-300']);
});

test('a sound that comes in a moment before what was said is said with it, and nothing more', () => {
  const was = [...shots(five), sound('A1', 'brush', 2, 87, 184, { fade_in: 3, fade_out: 6 })];
  const now = [...shots(five), sound('A1', 'table', 2, 87, 184, { fade_in: 3, fade_out: 6 })];
  assert.deepEqual(left(was, now, 'Weekend:90-180'), []);
  assert.deepEqual(left(was, now, 'Weekend:90-160'), ['A1 87-184', 'A1 87-184']);
  assert.deepEqual(left(was, now, 'Weekend:110-180'), ['A1 87-184', 'A1 87-184']);
  const own = (db) => [...shots(five.map((s, i) => (i === 2 ? [...s, { level_db: db }] : s)))];
  assert.deepEqual(left(own(0), own(-3), 'Weekend:0-60'), ['V3 180-300'], 'the sound of a shot itself');
  // The picture of a shot has no such edge.
  assert.deepEqual(left(shots(five), shots([['sea', 1, 87], ['table', 2.9, 93], ...five.slice(2)]), 'Weekend:90-180'), ['V1 0-87', 'V2 87-90']);
});

test('nothing that was not said gets through, whatever was', () => {
  const was = [...shots(five.map((s, i) => (i % 2 ? [...s, { level_db: -3 }] : s))), song(20, 0, 660, { keys: '0:0;300:0;330:-8;500:-8;520:0' }), sound('A1', 'bench', 8, 180, 300), sound('A2', 'walk', 0, 505, 660, { fade_out: 30 })];
  const put = [['table', 0.5, 60], ...five.map((s, i) => (i % 2 ? [...s, { level_db: -3 }] : s))];
  const later = (r, by = 60) => ({ ...r, rec_in: r.rec_in + by, rec_out: r.rec_out + by, ...(r.keys ? { keys: r.keys.split(';').map((k) => { const [f, db] = k.split(':'); return `${Number(f) + by}:${db}`; }).join(';') } : {}) });
  const now = [...shots(put), ...was.filter((r) => r.kind === 'snd').map((r) => later(r))];
  assert.deepEqual(left(was, now, 'Weekend:0-60'), [], 'as it was, two seconds later');
  const sneaked = {
    'a sound 1 dB softer': (r) => r.kind === 'snd' && { level_db: -1 },
    'a sound two frames later': (r) => r.kind === 'snd' && later(r, 2),
    'a sound half a second on in its clip': (r) => r.kind === 'snd' && { src_in: r.src_in + 0.5 },
    'a sound on one side': (r) => r.kind === 'snd' && { channels: 'L' },
    'a sound gone': (r) => r.kind === 'snd' && null,
    'a shot a frame later in its clip': (r) => r.kind === 'pic' && { src_in: r.src_in + 1 / FPS },
    'a shot larger': (r) => r.kind === 'pic' && { scale: 104 },
    'a shot moved': (r) => r.kind === 'pic' && { pos_y: 12 },
    'a shot slower': (r) => r.kind === 'pic' && { speed: 80 },
    'a dissolve': (r) => r.kind === 'pic' && r.rec_out < 720 && { trans_out: 'dissolve:12' },
    'another clip': (r) => r.kind === 'pic' && { file: 'Footage/other.mov' },
    'its own sound heard': (r) => r.kind === 'pic' && r.level_db === 'mute' && { level_db: 0 },
    'its own sound gone': (r) => r.kind === 'pic' && r.level_db !== 'mute' && { level_db: 'mute' },
  };
  for (const [what, make] of Object.entries(sneaked)) for (const [i, r] of now.entries()) {
    const is = make(r); if (is === false || r.rec_in < 60) continue;
    const with_ = now.flatMap((x, j) => (j !== i ? [x] : is ? [{ ...x, ...is }] : []));
    assert.ok(!against(was, with_, 'Weekend:0-60').declared_ok, `${what}: ${r.row}`);
  }
  // The same sound twice over is louder than once.
  assert.deepEqual(left(was, [...now, { ...now.find((r) => r.row === 'A1'), row: 'A9' }], 'Weekend:0-60'), ['A9 240-360']);
  // Two shots that changed places.
  assert.deepEqual(left(shots(five), shots([five[0], five[2], five[1], five[3], five[4]]), 'Weekend:0-60').length > 0, true);
  // A piece that went with its shot, and one that stayed where it was.
  const pieces = (at, by) => ({ pieces: [['bright.mp4', at, at + by]] });
  const piece = (to) => compareSentFilms({ prevDir: cut(shots(five), pieces(180, 120)), curDir: cut(shots([['table', 0.5, 60], ...five]), pieces(to, 120)), declared: parseDeclaredSpec('Weekend:0-60'), fps: FPS }).undeclared_changes.map((c) => c.row);
  assert.deepEqual([piece(240), piece(200)], [[], ['bright.mp4', 'bright.mp4']]);
});

test('what is refused is told with what it was and is, and with the very words that are taken', () => {
  const was = [...shots(five), song(20, 0, 660)];
  const now = [...shots([five[0], ['table', 10, 90], five[2], ['kite', 4, 210, { scale: 120, crop_l: 10 }], five[4]]), song(20, 0, 660, { keys: '80:0;95:-9;200:-9;215:0' })];
  const said = parseDeclaredSpec('Weekend:90-180,480-520');
  const diff = against(was, now, 'Weekend:90-180,480-520');
  const text = refusal(diff, said, { fps: FPS, where: 'film/v1/sent/cut-1/' });
  assert.deepEqual(text.split('\n'), [
    'Nothing was made: 2 things have changed since cut-' + `${n - 1}` + ' that you did not say.',
    '- WEEKEND:80-215 M1 (up to 9.0 dB softer)',
    '- WEEKEND:300-510 V4 (stands in another way (scale 100 > 120, crop_l 0 > 10))',
    'Look at each first. What you did not mean, put back as it is in film/v1/sent/cut-1/. If you meant all of it, say it like this, 7.5 s more than you said:',
    '--declared "WEEKEND:80-215,300-520"',
  ]);
  const again = asDeclared(enough(diff, said, { fps: FPS }));
  assert.ok(against(was, now, again).declared_ok, 'the second try is right');
  assert.equal(asDeclared(parseDeclaredSpec('Weekend:0-10,20-30,credits_photos,Arc A')), 'Weekend:0-10,20-30,credits_photos,Arc A');
  // Far more said than has changed: the places are given, so that it does not become a habit.
  const all = against(was, now, 'Weekend');
  assert.equal(saidTooMuch(all, parseDeclaredSpec('Weekend'), { fps: FPS, lengthOf: () => 660 }), null, 'half of it did change');
  const little = against(was, [...shots(five), song(20, 0, 660, { keys: '80:0;95:-9;200:-9;215:0' })], 'Weekend');
  assert.equal(saidTooMuch(little, parseDeclaredSpec('Weekend'), { fps: FPS, lengthOf: () => 660 }), 'You said 22 s of it; what changed is 4.5 s: WEEKEND:80-215. Say no more than that.');
});

test('black that opens or closes in the pictures is a change, wherever it is', () => {
  const three = [['sea', 1, 90], ['table', 3, 90], ['bench', 8, 120]];
  const [a, b, c] = shots(three);
  const by = (r, n) => ({ ...r, rec_in: r.rec_in + n, rec_out: r.rec_out + n });
  const all = song(20, 0, 300);
  assert.deepEqual(left([a, b, c], [a, b, c]), []);
  assert.deepEqual(left([a, b, c], [by(a, 30), by(b, 30), by(c, 30)]), ['black 0-30'], 'before the first shot');
  assert.deepEqual(left([a, b, c], [a, by(b, 12), by(c, 12)]), ['black 90-102'], 'between two');
  assert.deepEqual(left([a, by(b, 12), by(c, 12)], [a, b, c]), ['black 90-102'], 'and closed again');
  assert.deepEqual(left([a, b, c, all], [by(a, 12), by(b, 12), by(c, 12), all]), ['black 0-12'], 'with the song where it was');
  const shorter = shots([['sea', 1, 60]])[0];
  assert.deepEqual(left([a, b, c], [shorter, b, c], 'Weekend:0-60'), ['black 60-90'], 'in the place of what a shot lost');
  // Black that has a row of its own in one list and none in the other is the same black.
  assert.deepEqual(left([a, by(b, 12), by(c, 12)], [a, { kind: 'gap', row: 'V9', rec_in: 90, rec_out: 102, lane: 0 }, by(b, 12), by(c, 12)]), []);
});

test('a part whose name has a comma or a colon in it is said like any other', () => {
  const parts = ['Day 1', 'Day 1: the lake', 'Lake, evening', 'Weekend'];
  assert.deepEqual(parseDeclaredSpec('Day 1: the lake:48-96,Lake, evening:10-20, credits_photos,Day 1,12-14,lake, evening', parts), [
    { part: 'Day 1: the lake', from_frame: 48, to_frame: 96 }, { part: 'Lake, evening', from_frame: 10, to_frame: 20 }, { kind: 'credits_photos' },
    { part: 'Day 1', from_frame: 0, to_frame: Infinity }, { from_frame: 12, to_frame: 14 }, { part: 'Lake, evening', from_frame: 0, to_frame: Infinity },
  ]);
  // The words the refusal gives are taken.
  for (const name of parts) {
    const dir = (scale) => { const d = cut(shots([['sea', 1, 48], ['table', 3, 48, { scale }]])); fs.renameSync(path.join(d, 'WEEKEND.tsv'), path.join(d, partFileName(name))); return d; };
    const [prevDir, curDir] = [dir(100), dir(130)];
    const held = (said) => compareSentFilms({ prevDir, curDir, manifest: { fps: FPS, parts: [{ key: name.toLowerCase(), name, starts: 0, frames: 96 }] }, declared: said, fps: FPS });
    const first = parseDeclaredSpec('credits_photos', parts);
    const words = /--declared "(.*)"$/.exec(refusal(held(first), first, { fps: FPS }))[1];
    assert.ok(held(parseDeclaredSpec(words, parts)).declared_ok, words);
  }
});

test('a stretch of the film that was said without a part stays one, as far as it went, and the second try is right', () => {
  const run = (names, more = {}) => shots(names.map((name, i) => [name, 1, 500, more[i]]));
  const two = (a, b) => { const d = cut(a); fs.renameSync(path.join(d, 'WEEKEND.tsv'), path.join(d, 'OPENING.tsv')); fs.renameSync(path.join(cut(b), 'WEEKEND.tsv'), path.join(d, 'MIDDLE.tsv')); return d; };
  const prevDir = two(run(['sea', 'table', 'bench']), run(['kite', 'boat', 'dog']));
  const curDir = two(run(['sea', 'table', 'bench'], { 2: { scale: 120 } }), run(['kite', 'boat', 'dog'], { 0: { scale: 120 }, 1: { scale: 130 } }));
  const manifest = { fps: FPS, parts: [{ key: 'opening', name: 'Opening', starts: 0, frames: 1500 }, { key: 'middle', name: 'Middle', starts: 1500, frames: 1500 }] };
  const held = (said) => compareSentFilms({ prevDir, curDir, manifest, declared: parseDeclaredSpec(said), fps: FPS });
  const words = /--declared "(.*)"$/.exec(refusal(held('1000-2000'), parseDeclaredSpec('1000-2000'), { startOf: (p) => (/middle/i.test(p) ? 1500 : 0), fps: FPS }))[1];
  assert.equal(words, '1000-2500');
  assert.ok(held(words).declared_ok);
});

test('the own sound of a slow shot that begins later in its clip is another beside the picture, as it is heard at the speed it was recorded', () => {
  const slow = (src_in, frames) => [{ kind: 'pic', row: 'V1', file: 'Footage/sea.mov', src_in, src_out: 12, rec_in: 0, rec_out: frames, level_db: 0, speed: 50 }, { kind: 'pic', row: 'V2', file: 'Footage/table.mov', src_in: 0, src_out: 2, rec_in: frames, rec_out: frames + 60, level_db: 'mute' }];
  // Half a second of the clip less at the front: the picture that is left is as it was, and what is heard with each of it is not.
  const own = (was, now) => changedPlaces(was, now, { fps: FPS }).changes.flatMap((c) => c.places).filter((p) => p.sound && p.says).map((p) => [p.from, p.to, p.says]);
  assert.deepEqual(own(slow(10, 120), slow(10.5, 90)), [[0, 90, 'its own sound: lies 0.5 s later against the picture']]);
  // At the usual speed the two go together.
  const usual = (src_in, frames) => [{ ...slow(0, frames)[0], src_in, src_out: src_in + frames / FPS, speed: 100 }, slow(0, frames)[1]];
  assert.deepEqual(own(usual(10, 60), usual(10.5, 45)), []);
});
