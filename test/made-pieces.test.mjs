// Made pieces of a film: that what is inside them counts as used, how that is said, and that a hand-written list goes first.
// The finding itself is measured in scripts/inside-eval.mjs; here one real render of each kind is found by a running cut0.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { howUsed, openSaid, parseInsideTsv, partsIn, piecesOf, saidOfPiece } from '../src/made-pieces.mjs';
import { freeOf } from '../src/made-work.mjs';

test('a hand-written list of what is inside is read by the name of the piece, with or without its ending', () => {
  const inside = parseInsideTsv('file\tmedia\tin\tout\tfrom\tto\twhat\nhallway-six\tIMG_1\t2\t4\t0\t48\tthe hall\n# not this\tx\t1\t2\t0\t9\t\nbroken\tIMG_2\t4\t2\t0\t9\t\n');
  assert.deepEqual(saidOfPiece(inside, 'render/Hallway-Six.mov'), [{ media: 'IMG_1', in: 2, out: 4, from: 0, to: 48 }]);
  assert.equal(saidOfPiece(inside, 'broken.mov'), null);
  assert.equal(parseInsideTsv('name\tclip\na\tb').size, 0);
});

test('the made pieces of a list are its rows cut0 has no clip for, and the movies laid over it', () => {
  const v = { fps: 24, shots: [{ media: 'a.mov', asset: 'a1', in: 0, out: 2, rec: [0, 48] }, { media: 'fx/b-v1.mov', in: 1, out: 3, rec: [48, 72], speed: 200 }, { media: 'photo.jpg', in: 0, out: 1, rec: [72, 96] }], sounds: [['v/s4.wav', 0.5, 1, 3], ['song.m4a', 0, 0, 4], ['a.mov', 3, 0, 1]] };
  const got = piecesOf(v, (m) => ['a.mov', 'song.m4a'].includes(m), [{ table: 'X.tsv', file: 'over.mov', from: 0, to: 12 }]);
  assert.deepEqual(got.map((p) => [p.media, p.kind, p.from_s, p.to_s, p.in_s, p.speed, !!p.over]), [['fx/b-v1.mov', 'picture', 2, 3, 1, 2, false], ['v/s4.wav', 'sound', 1, 3, 0.5, 1, false], ['over.mov', 'picture', 0, 0.5, 0, 1, true]]);
  // Of the piece played from 1 s on at twice its speed, a clip that is in it from 2 to 6 s is seen from the middle on.
  assert.deepEqual(partsIn(got[0], [{ asset: 'x', in: 10, out: 14, from_s: 2, to_s: 6 }]), [{ asset: 'x', in: 10, out: 11, from_s: 2.5, to_s: 3 }]);
});

test('how a use is known is said in words, with the name of the file only to who may have it', () => {
  assert.equal(howUsed({ heard: true, piece: 'render/s4-voice-v1.wav' }, true), 'heard in the film inside s4-voice-v1.wav');
  assert.equal(howUsed({ heard: true, piece: 'render/s4-voice-v1.wav' }, false), 'heard in the film inside a made sound');
  assert.equal(howUsed({ piece: 'hallway-six-v1.mov' }, true), 'seen in the film inside hallway-six-v1.mov');
  assert.equal(howUsed({}, true), null);
  assert.equal(openSaid([], true), null);
  const open = [{ media: 'x/a.mov', kind: 'picture', at_s: 62, end_s: 66 }, { media: 'b.wav', kind: 'sound', at_s: 3, end_s: 5, off: true, part: 'Ending' }];
  assert.equal(openSaid(open, true), '2 made pieces of the film are not known inside: a.mov at 1:02 to 1:06, b.wav at 0:03 to 0:05 of Ending. A clip that is said not to be in the film may be in one of them.');
  assert.doesNotMatch(openSaid(open, false), /a\.mov|b\.wav/);
});

test('of a clip held in part only the other seconds are opened', () => {
  assert.deepEqual(freeOf(0, 10, [[2, 3], [9, 12]]), [[0, 2], [3, 9]]);
  assert.deepEqual(freeOf(2.2, 2.8, [[2, 3]]), []);
});
