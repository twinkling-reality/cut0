// A place in a cut without its one technique (src/without-it.mjs), as lists of rows: what is taken away, and that nothing
// else is. Every clip, name and number is made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cutSound, layOf, loudAt, planOf, tableOf, TAKEN_AWAY } from '../src/without-it.mjs';
import { markAt, marksOf } from '../src/loudness-marks.mjs';
import { parseEditTableTsv } from '../src/edit-table-parse.mjs';
import { FOUND } from '../src/techniques.mjs';
import { CAMERA_MOVES } from '../src/played.mjs';

const FPS = 20;
const s = (x) => Math.round(x * FPS);
const pic = (file, from, at, end, more = {}) => ({ kind: 'pic', file: `/made/${file}.mov`, src_in: from, src_out: from + (end - at), rec_in: s(at), rec_out: s(end), lane: 0, level_db: -96, speed: 100, trans_out: 'cut', ...more });
const snd = (file, from, at, end, more = {}) => ({ kind: 'snd', file: `/made/${file}.mov`, src_in: from, rec_in: s(at), rec_out: s(end), lane: -1, level_db: null, speed: 100, role: 'dialogue', ...more });
const song = (at, end, more = {}) => snd('song', at, at, end, { role: 'music', ...more });
// Every clip is 30 s long.
const help = { lasts: () => 30 };
const lay = (rows, more = {}) => layOf([{ from: 0, rows, ...more }], FPS);
const times = (list) => list.map((x) => [x.file.replace(/^\/made\/|\.mov$/g, ''), Math.round(x.in * 1000) / 1000, x.at / FPS, x.end / FPS]);

// boat 0 to 4, gull 4 to 8 (heard on for a second), net 8 to 12, heard a second before it is seen, then rope.
const ROWS = [
  pic('boat', 2, 0, 4), pic('gull', 5, 4, 8), pic('net', 10, 8, 12), pic('rope', 1, 12, 16),
  snd('boat', 2, 0, 5), snd('gull', 6, 5, 8), snd('net', 10, 8, 12), snd('rope', 0, 11, 16), song(0, 16),
];

test('an L-cut without: the sound of the shot before ends with its picture, and that of the next is there from its first', () => {
  const p = planOf('l-cut', lay(ROWS), { at: s(4) }, help);
  // From 2.5 s before the cut, which is 1.5 s into the film, to 2.5 s after the sound has gone.
  assert.deepEqual([p.with.frames, p.without.frames, p.marks], [s(6), s(6), { from: s(2.5), with_to: s(3.5), without_to: s(3.5) }]);
  assert.deepEqual(times(p.with.pics), [['boat', 3.5, 0, 2.5], ['gull', 5, 2.5, 6]]);
  assert.deepEqual(times(p.with.sounds), [['boat', 3.5, 0, 3.5], ['song', 1.5, 0, 6], ['gull', 6, 3.5, 6]]);
  assert.deepEqual(times(p.without.sounds), [['boat', 3.5, 0, 2.5], ['song', 1.5, 0, 6], ['gull', 5, 2.5, 6]]);
  assert.deepEqual(p.without.pics, p.with.pics, 'the pictures are the same');
  assert.equal(p.film, true, 'and are the film\'s own');
});

test('a J-cut without: the sound waits for its picture, and the shot before is heard to its last', () => {
  const rows = [pic('net', 10, 0, 4), pic('rope', 1, 4, 8), pic('boat', 0, 8, 12), snd('net', 10, 0, 3), snd('rope', 0, 3, 8), snd('boat', 0, 8, 12), song(0, 12)];
  const p = planOf('j-cut', lay(rows), { at: s(4) }, help);
  // It begins 2.5 s before the sound comes in.
  assert.deepEqual(times(p.with.sounds).sort(), [['net', 10.5, 0, 2.5], ['rope', 0, 2.5, 6], ['song', 0.5, 0, 6]]);
  assert.deepEqual(times(p.without.sounds).sort(), [['net', 10.5, 0, 3.5], ['rope', 1, 3.5, 6], ['song', 0.5, 0, 6]]);
  assert.deepEqual([p.marks, p.without.pics, p.film], [{ from: s(2.5), with_to: s(3.5), without_to: s(3.5) }, p.with.pics, true]);
});

test('where the same shot comes back later, its sound is there again with it and not before', () => {
  const rows = [pic('boat', 2, 0, 4), pic('gull', 5, 4, 6), pic('boat', 8, 6, 9), snd('boat', 2, 0, 9), song(0, 9)];
  const p = planOf('l-cut', lay(rows), { at: s(4) }, help);
  // The clip begins 1.5 s into the film.
  assert.deepEqual(times(p.without.sounds).filter((x) => x[0] === 'boat'), [['boat', 3.5, 0, 2.5], ['boat', 8, 4.5, 7]]);
});

test('a hold without: it ends when the shots around it would, what follows comes sooner, and the song plays on as it was', () => {
  const rows = [pic('boat', 2, 0, 2), pic('gull', 5, 2, 4), pic('net', 10, 4, 12), pic('rope', 1, 12, 14), pic('lamp', 3, 14, 16), snd('net', 10, 4, 12.4), snd('rope', 1, 12, 14), song(0, 16)];
  const p = planOf('hold', lay(rows), { at: s(4) }, help);
  assert.deepEqual(times(p.with.pics), [['boat', 3.5, 0, 0.5], ['gull', 5, 0.5, 2.5], ['net', 10, 2.5, 10.5], ['rope', 1, 10.5, 12.5], ['lamp', 3, 12.5, 13]]);
  assert.deepEqual(times(p.without.pics), [['boat', 3.5, 0, 0.5], ['gull', 5, 0.5, 2.5], ['net', 10, 2.5, 4.5], ['rope', 1, 4.5, 6.5], ['lamp', 3, 6.5, 7]]);
  // The next shot keeps its sound, and the held one is heard on under it for as long as it was.
  assert.deepEqual(times(p.without.sounds).sort(), [['net', 10, 2.5, 4.9], ['rope', 1, 4.5, 6.5], ['song', 1.5, 0, 7]]);
  assert.deepEqual([p.marks, p.film], [{ from: s(4.5), with_to: s(10.5), without_to: s(4.5) }, true]);
});

test('a jump cut without: the shot before plays straight on, its sound too', () => {
  const rows = [pic('boat', 2, 0, 2), pic('gull', 5, 2, 4), pic('gull', 9, 4, 6), pic('net', 0, 6, 8), snd('gull', 5, 2, 4), snd('gull', 9, 4, 6), song(0, 8)];
  const p = planOf('jump-cut', lay(rows), { at: s(4) }, help);
  assert.deepEqual(times(p.without.pics), [['boat', 3.5, 0, 0.5], ['gull', 5, 0.5, 4.5], ['net', 0, 4.5, 6.5]]);
  assert.equal(p.without.sounds.filter((x) => /gull/.test(x.file)).length, 1);
  assert.equal(p.film, false, 'what is shown instead is not in the film');
  assert.deepEqual(planOf('jump-cut', lay(rows), { at: s(4) }, { lasts: () => 8 }), { none: 'short' });
});

test('a cutaway without: the picture stays where it was; a dissolve is a straight cut; a fade does not fade', () => {
  const rows = [pic('boat', 2, 0, 4), pic('gull', 5, 4, 6), pic('boat', 8, 6, 9, { trans_out: 'dissolve:10' }), pic('net', 0, 9, 14, { trans_out: 'fade:20' }), snd('boat', 2, 0, 9)];
  const l = lay(rows);
  const away = planOf('cutaway', l, { at: s(4) }, help);
  assert.deepEqual([...new Set(times(away.without.pics).map((x) => x[0]))], ['boat']);
  assert.deepEqual(away.without.sounds, away.with.sounds);
  const d = planOf('dissolve', l, { at: s(9) - 5 }, help);
  assert.deepEqual([d.with.pics.map((x) => x.trans), d.without.pics.map((x) => x.trans)], [['dissolve:10', 'cut'], ['cut', 'cut']]);
  assert.equal(d.film, false);
  const f = planOf('fade', l, { at: s(13) }, help);
  assert.deepEqual([f.with.pics.at(-1).trans, f.without.pics.at(-1).trans, f.marks.with_to - f.marks.from], ['fade:20', 'cut', s(1)]);
});

test('slow motion at its own speed is as long where the clip has enough, and shorter where it has not', () => {
  const rows = [pic('boat', 2, 0, 4), pic('gull', 5, 4, 8, { speed: 50, src_out: 7 }), pic('net', 0, 8, 12), song(0, 12)];
  const long = planOf('slow-motion', lay(rows), { at: s(4) }, help);
  assert.deepEqual([long.without.frames, long.without.pics[1].speed, long.with.pics[1].speed], [long.with.frames, 100, 50]);
  const short = planOf('slow-motion', lay(rows), { at: s(4) }, { lasts: () => 7 });
  assert.equal(short.with.frames - short.without.frames, s(2));
  assert.deepEqual([short.without.pics[1].speed, short.without.pics[1].end - short.without.pics[1].at], [100, s(2)]);
});

test('a camera that moves is held against a moment of its clip where it stands still, and where there is none against nothing', () => {
  const l = lay(ROWS);
  const p = planOf('pan-tilt', l, { at: s(8) }, { ...help, still: (x, long) => (long === 4 ? 21 : null) });
  assert.equal(p.without.pics.find((x) => /net/.test(x.file)).in, 21);
  assert.deepEqual(p.without.sounds, p.with.sounds);
  for (const id of ['pan-tilt', 'push-in', 'pull-back']) assert.deepEqual(planOf(id, l, { at: s(8) }, { ...help, still: () => null }), { none: 'moves' });
  assert.deepEqual(planOf('match-cut', l, { at: s(8) }, { ...help, unlike: () => null }), { none: 'alike' });
});

test('a hit lands a second late, a cut on the beat between two beats, a montage is its first shots', () => {
  const rows = [pic('boat', 2, 0, 3), pic('gull', 5, 3, 6), pic('net', 10, 6, 9), pic('rope', 1, 9, 12), song(0, 12)];
  const l = lay(rows);
  // What the net shows first is the same, a second later.
  const hit = planOf('hit-point', l, { at: s(6) }, help);
  assert.deepEqual([times(hit.with.pics), times(hit.without.pics)], [[['gull', 5.5, 0, 2.5], ['net', 10, 2.5, 5.5], ['rope', 1, 5.5, 8]], [['gull', 5.5, 0, 3.5], ['net', 10, 3.5, 5.5], ['rope', 1, 5.5, 8]]]);
  const beats = Array.from({ length: 13 }, (_, i) => s(i));
  const beat = planOf('cut-on-beat', l, { at: s(6) }, { ...help, beats });
  assert.deepEqual([times(beat.with.pics), times(beat.without.pics)], [[['gull', 5.5, 0, 2.5], ['net', 10, 2.5, 5.5]], [['gull', 5.5, 0, 3], ['net', 10.5, 3, 5.5]]]);
  const run = Array.from({ length: 8 }, (_, i) => pic(`c${i}`, 1, i, i + 1));
  const m = planOf('montage', lay([...run, pic('boat', 0, 8, 12), song(0, 12)]), { at: 0, last: s(7) }, help);
  assert.deepEqual(times(m.without.pics).map((x) => x[0]), ['c0', 'c1', 'boat']);
  assert.deepEqual(m.without.sounds, m.with.sounds);
  assert.equal(m.without.frames, m.with.frames);
});

test('a film without its cold open begins with its title', () => {
  const l = lay([pic('gull', 5, 0, 5), pic('boat', 2, 5, 12), { kind: 'title', rec_in: s(5), rec_out: s(7) }, song(0, 12)]);
  const p = planOf('cold-open', l, { at: 0 }, help);
  assert.deepEqual([times(p.with.pics)[0][0], times(p.without.pics)[0][0], p.with.frames - p.without.frames], ['gull', 'boat', s(5)]);
});

test('what no list holds has nothing to be held against, and every technique cut0 finds has an answer', () => {
  const l = lay(ROWS);
  for (const id of ['speed-ramp', 'dip-to-color']) assert.deepEqual(planOf(id, l, { at: s(8) }, help), { none: 'unsaid' });
  assert.deepEqual(planOf('sound-bridge', l, { at: s(8) }, help), { none: 'unknown' });
  assert.deepEqual([...FOUND, ...CAMERA_MOVES].filter((id) => !TAKEN_AWAY.includes(id)), []);
});

test('a sound cut later keeps its loudness at each frame, and a table says the same as its rows', () => {
  const x = cutSound({ file: '/made/a.mov', in: 2, at: 10, end: 60, keys: '0:0;40:-20', fade_in: 0, fade_out: 10, speed: 100 }, 30, 55, FPS);
  assert.deepEqual([x.in, x.keys, x.fade_in, x.fade_out], [3, '0:-10;20:-20', 2, 5]);
  const l = lay(ROWS);
  const p = planOf('l-cut', l, { at: s(4) }, help);
  const read = parseEditTableTsv(tableOf(p.without, l)).rows;
  assert.deepEqual(read.map((r) => r.kind), ['pic', 'pic', 'snd', 'snd', 'snd']);
  assert.deepEqual(read.filter((r) => r.kind === 'pic').map((r) => [r.rec_in, r.rec_out, r.src_in]), p.without.pics.map((x2) => [x2.at, x2.end, Math.round(x2.in * 1e6) / 1e6]));
  // From the film's own movie the two are one stretch of it.
  const film = parseEditTableTsv(tableOf(p.without, l, { movie: '/made/film.mp4' })).rows.filter((r) => r.kind === 'pic');
  assert.deepEqual(film.map((r) => [r.file, r.rec_in, r.rec_out]), [['/made/film.mp4', 0, p.without.frames]]);
});

// ---------- what nobody can read ----------

// A row whose file cannot be read, as craft-lay.mjs gives it.
const lost = (row, why = 'gone') => ({ ...row, key: row.file, file: null, lost: why });
const MOVIE = { ...help, movie: { pictures: true, sound: true } };

test('a file nobody can read stops only the places it is seen or heard in', () => {
  const rows = [...ROWS, pic('gull', 9, 16, 24), pic('lamp', 0, 24, 26), lost(pic('card', 0, 26, 30)), lost(snd('bell', 0, 26, 30), 'away')];
  const p = planOf('l-cut', lay(rows), { at: s(4) }, help);
  assert.deepEqual([p.none, p.film, p.meter, p.with.heard], [undefined, true, undefined, undefined], 'all of it is far away');
  // Without the film's movie the place it is in cannot be had, and it is said which of the two it is, and why.
  assert.deepEqual(planOf('hold', lay(rows), { at: s(16) }, help), { none: 'gone', of: 'picture' });
  assert.deepEqual(planOf('l-cut', lay([...ROWS, lost(snd('bell', 0, 5.5, 6), 'away')]), { at: s(4) }, help), { none: 'away', of: 'sound' });
  // One that is off is missed by nobody.
  assert.equal(planOf('l-cut', lay([...ROWS, lost(snd('bell', 0, 5.5, 6, { level_db: -96 })), lost(snd('bell', 0, 5.5, 6, { level_db: 'mute' }))]), { at: s(4) }, help).none, undefined);
});

test('a sound nobody can read is heard from the movie for as long as it plays, in both alike, and the rest from its files', () => {
  const p = planOf('l-cut', lay([...ROWS, lost(snd('bell', 0, 5.5, 6))]), { at: s(4) }, MOVIE);
  // The clip begins 1.5 s into the film; two frames more on each side, in which the one goes down and the other comes up.
  const there = [{ at: s(4) - 2, end: s(4.5) + 2, from: s(5.5) - 2 }];
  assert.deepEqual([p.with.heard, p.without.heard], [there, there]);
  assert.deepEqual(times(p.without.sounds), [['boat', 3.5, 0, 2.5], ['song', 1.5, 0, 4], ['song', 6, 4.5, 6], ['gull', 5, 2.5, 4], ['gull', 7, 4.5, 6]]);
  assert.deepEqual([p.meter.from, p.meter.to], [s(1.5), s(5.5)], 'it is as loud as the film where only sounds with a file are heard');
  const read = parseEditTableTsv(tableOf(p.without, lay(ROWS), { film: '/made/film.mp4', louder: -4 })).rows.filter((r) => r.kind === 'snd');
  assert.deepEqual(read.filter((r) => r.file === '/made/film.mp4').map((r) => [r.src_in, r.rec_in, r.rec_out, r.level_db, r.fade_in, r.fade_out]), [[5.4, s(4) - 2, s(4.5) + 2, null, 2, 2]]);
  assert.ok(read.filter((r) => r.file !== '/made/film.mp4').every((r) => r.level_db === -4), 'its own loudness is the film\'s already');
});

test('under a sound that is taken away the movie has both, so a place with a lost sound there cannot be had', () => {
  assert.deepEqual(planOf('l-cut', lay([...ROWS, lost(snd('bed', 0, 2, 10), 'away')]), { at: s(4) }, MOVIE), { none: 'away', of: 'sound' });
  // The lost one is itself the sound that goes on: up to the cut it is the movie's.
  const own = [lost(pic('boat', 2, 0, 4)), pic('gull', 5, 4, 8), pic('net', 10, 8, 12), lost(snd('boat', 2, 0, 5)), snd('gull', 5, 4, 8), song(0, 12)];
  const p = planOf('l-cut', lay(own), { at: s(4) }, MOVIE);
  assert.deepEqual([p.with.heard, p.without.heard], [[{ at: 0, end: s(3.5) + 2, from: s(1.5) }], [{ at: 0, end: s(2.5), from: s(1.5) }]]);
});

test('where the sound does not change it is the movie\'s, whatever of it is lost; where the next shots come sooner, so does what they are heard with', () => {
  const rows = [pic('boat', 2, 0, 4), pic('gull', 5, 4, 7), pic('net', 3, 7, 10), snd('boat', 2, 0, 4), song(0, 10), lost(snd('bed', 0, 0, 10))];
  const p = planOf('match-cut', lay(rows), { at: s(4) }, { ...MOVIE, unlike: () => 12 });
  const all = [{ at: 0, end: p.with.frames, from: p.start }];
  assert.deepEqual([p.film, p.with.heard, p.without.heard, p.with.sounds, p.without.sounds, p.meter], [false, all, all, [], [], null]);
  const held = [pic('boat', 2, 0, 2), pic('gull', 5, 2, 4), pic('net', 10, 4, 12), lost(pic('card', 1, 12, 14)), pic('lamp', 3, 14, 16), lost(snd('card', 1, 12, 14)), song(0, 5)];
  const h = planOf('hold', lay(held), { at: s(4) }, MOVIE);
  assert.deepEqual([h.marks, h.with.heard, h.without.heard], [{ from: s(4.5), with_to: s(10.5), without_to: s(4.5) }, [{ at: s(10.5) - 2, end: s(12.5) + 2, from: s(12) - 2 }], [{ at: s(4.5) - 2, end: s(6.5) + 2, from: s(12) - 2 }]]);
  // A song that is lost plays on under shots that come sooner: that is nowhere in the film.
  assert.deepEqual(planOf('hold', lay([...held.slice(0, 3), pic('rope', 1, 12, 14), pic('lamp', 3, 14, 16), snd('rope', 1, 12, 14), lost(song(0, 16))]), { at: s(4) }, MOVIE), { none: 'gone', of: 'sound' });
});

test('a picture nobody can read is the movie\'s, with what it dissolves into, and never where it is the one that changes', () => {
  const rows = [lost(pic('card', 0, 0, 4, { trans_out: 'dissolve:10' })), pic('boat', 2, 4, 6), pic('gull', 5, 6, 9), pic('net', 3, 9, 12), song(0, 12)];
  const p = planOf('match-cut', lay(rows), { at: s(6) }, { ...MOVIE, unlike: () => 12 });
  assert.deepEqual([p.with.pics.map((x) => !!x.there), p.without.pics.map((x) => !!x.there)], [[true, true, false, false], [true, true, false, false]]);
  const read = parseEditTableTsv(tableOf(p.without, lay(rows), { film: '/made/film.mp4' })).rows.filter((r) => r.kind === 'pic');
  assert.deepEqual(read.map((r) => r.file), ['/made/film.mp4', '/made/film.mp4', '/made/gull.mov', '/made/net.mov']);
  assert.deepEqual(planOf('dissolve', lay(rows), { at: s(4) }, MOVIE), { none: 'gone', of: 'picture' });
  for (const id of ['pan-tilt', 'jump-cut']) assert.deepEqual(planOf(id, lay([lost(pic('card', 0, 0, 3)), lost(pic('card', 5, 3, 6)), pic('boat', 2, 6, 9)]), { at: s(3) }, MOVIE), { none: 'gone', of: 'picture' }, id);
});

test('where the camera never stands still it is held against a calmer moment, and against a shorter one for as long as that is', () => {
  const l = lay(ROWS);
  const calm = planOf('pan-tilt', l, { at: s(8) }, { ...help, still: () => null, calm: (x, long) => (long === 4 ? 17 : null) });
  assert.deepEqual([calm.calm, calm.without.pics.find((x) => /net/.test(x.file)).in, calm.with.frames], [true, 17, s(9)]);
  const some = planOf('pan-tilt', l, { at: s(8) }, { ...help, still: () => null, calm: () => null, calmFor: (x, long, least) => ({ at: 17, lasts: least + 0.5, still: false }) });
  assert.deepEqual([some.calm, times(some.with.pics), times(some.without.pics)], [true, [['gull', 6.5, 0, 2.5], ['net', 10, 2.5, 5]], [['gull', 6.5, 0, 2.5], ['net', 17, 2.5, 5]]]);
  assert.equal(planOf('pan-tilt', l, { at: s(8) }, { ...help, still: () => 21 }).calm, undefined);
  assert.deepEqual(planOf('pan-tilt', l, { at: s(8) }, { ...help, seen: () => false }), { none: 'unseen' });
});

test('a sound that begins later keeps its loudness on the way: as the list says it, and in the list of each of the two', () => {
  // The kit mixes by the frames of the part (kit/render-part.mjs), so both have to say it that way.
  const loud = (rows, at) => rows.filter((r) => r.kind === 'snd' && /song/.test(r.file) && at >= r.rec_in && at < r.rec_out).map((r) => Math.round(markAt(marksOf(r.keys), at)));
  const rows = [pic('gull', 5, 0, 5), pic('boat', 2, 5, 12), { ...song(4, 12), keys: `${s(4)}:0;${s(6)}:-10;${s(12)}:-10` }];
  const l = lay(rows);
  assert.deepEqual([5, 6, 8].map((at) => Math.round(loudAt(l.sounds.find((x) => /song/.test(x.file)), s(at)))), [-5, -10, -10]);
  const p = planOf('cold-open', lay([...rows, { kind: 'title', rec_in: s(5), rec_out: s(7) }]), { at: 0 }, help);
  for (const side of [p.with, p.without]) {
    const read = parseEditTableTsv(tableOf(side, l)).rows;
    for (const x of side.sounds.filter((y) => /song/.test(y.file))) for (const at of [x.at + 2, (x.at + x.end) >> 1, x.end - 2]) assert.deepEqual(loud(read, at), [Math.round(loudAt({ ...x, fade_in: 0, fade_out: 0 }, at))]);
  }
});
