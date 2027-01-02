// Whether a film plays a song from the second its list names, held against the sound of the film. Songs, talk and films are made up here as waves, so
// every second is known: what plays from where the list says, what was made from a file the song was cut into first, and what cannot be told.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { RATE } from '../src/inside-sound.mjs';
import { keepSongs, songsKept, songsThere, thereLines } from '../src/song-there.mjs';
import { film, noise, song } from './waves-made.mjs';

const boats = song(3, 60, 1.5); const street = song(4, 50); const file = (name) => `songs/${name}.m4a`;
const held = async (wave, rows, { songs = { boats, street }, asked = [], short, long } = {}) => {
  const list = Object.entries(songs).map(([name, w]) => ({ file: file(name), wave: w }));
  return songsThere(rows, { film: async (a, b) => wave.slice(Math.round(a * RATE), Math.round(b * RATE)), songOf: async (f) => list.find((s) => s.file === f) ?? null, all: async () => { asked.push('all'); return list; }, short, long });
};
const row = (at, till, name, from, more = {}) => ({ file: name.includes('/') ? name : file(name), from, to: from + till - at, at, till, why: '', ...more });
const near = (got, want, by = 0.3) => { assert.equal(got.length, want.length, JSON.stringify(got)); got.forEach((p, i) => { const [name, at, till, from] = want[i]; assert.equal(p.file, file(name)); for (const [k, v] of Object.entries({ at, till })) assert.ok(Math.abs(p[k] - v) < by, `${k} ${p[k]} for ${v}`); assert.ok(Math.abs(p.from - p.at - (from - at)) < 0.01, `second ${p.from} at ${p.at}, for ${from} at ${at}`); }); };

test('a stretch that plays from the second the list names stands as it is, also under talk that is louder, and where the list is off by a tenth', async () => {
  const wave = film(40, 0.5, [2, 10, 24, boats], [18, 5, 23, street, 0.5]); const rows = [row(2, 16, 'boats', 10), row(18, 36, 'street', 5.1)]; const asked = [];
  const got = await held(wave, rows, { asked }); assert.deepEqual(got, { rows, other: [], more: [], not_heard: [] }); assert.deepEqual(asked, [], 'no other song is opened for it'); assert.deepEqual(thereLines(got, { of: 2 }), []);
});

test('a stretch that was made from a file the song was cut into is found in the song, piece by piece, and what is heard counts', async () => {
  // The film has talk alone for 3 s, then the song from its own start, which is silent for 1.5 s, and at 14 s it jumps to 30 s of it.
  const wave = film(30, 0.12, [3, 0, 11, boats], [14, 30, 42, boats]); const list = row(0, 26, 'boats', 0, { fade_in: 4, fade_out: 9 }); const got = await held(wave, [list]);
  near(got.rows, [['boats', 3, 14, 0], ['boats', 14, 26, 30]]); assert.deepEqual(got.rows.map((r) => [r.fade_in ?? 0, r.fade_out ?? 0]), [[4, 0], [0, 9]]); assert.ok(Math.abs(got.rows[0].at - 3) < 0.06, 'its silent start belongs to it'); assert.deepEqual(got.other.map((o) => [o.row, o.plays, o.known]), [[list, got.rows, true]]);
  const [head, one, why] = thereLines(got, { of: 4 }); assert.equal(head, 'The film plays one of its 4 stretches of songs from another second than the list says, and cut0 goes by what it hears:');
  assert.match(one, /^ {2}0:00\.0 to 0:26\.0, boats\.m4a, 0 s in the list\. Heard is 0 s of it at 0:03\.0, (?:29\.[89]|30(?:\.[12])?) s at 0:1[34]\.[0-9], until 0:26\.0\.$/); assert.match(why, /^ {2}A file a song was cut into before has other seconds than the song itself\.$/);
});

test('a song that plays the same again stands as its list says, also where something covers a part of it', async () => {
  const once = song(7, 16); const loop = new Float32Array(48 * RATE); for (let k = 0; k < 3; k++) loop.set(once, k * 16 * RATE); const roar = noise(11, 4, 6);
  for (const [from, at] of [[20, 6], [20, 2], [33, 6]]) {
    const wave = film(20, 0.05, [2, from, from + 14, loop]); roar.forEach((v, i) => { wave[at * RATE + i] += v; }); const rows = [row(2, 16, 'loop', from)];
    assert.deepEqual(await held(wave, rows, { songs: { loop } }), { rows, other: [], more: [], not_heard: [] }, `from ${from} s, covered from ${at} s on`);
  }
  // From another second, which is none of those where it plays the same, it is still told.
  const other = await held(film(20, 0.05, [2, 9, 23, loop]), [row(2, 16, 'loop', 20)], { songs: { loop } }); assert.equal(other.other.length, 1); assert.ok(Math.abs((other.other[0].plays[0].from % 16) - 9) < 0.05, JSON.stringify(other.other[0].plays));
});

test('a name cut0 has no song of is held against all of them, and one song that lies there in two files is heard once', async () => {
  const wave = film(30, 0.12, [1, 20, 29, street], [12, 8, 26, boats], [16, 12, 16, boats, 0.4]); const asked = []; const rows = [row(1, 10, 'film/sound/song-A.wav', 3), row(12, 30, 'boats', 8), row(16, 20, 'film/sound/less.wav', 0)]; const got = await held(wave, rows, { asked });
  near(got.rows, [['street', 1, 10, 20], ['boats', 12, 30, 8]]); assert.ok(asked.length); assert.deepEqual(got.other.map((o) => o.known), [false, false]);
  assert.match(thereLines(got, { of: 3 })[1], /^ {2}0:01\.0 to 0:10\.0, song-A\.wav, no song cut0 knows, 3 s in the list\. Heard is street\.m4a, 20 s of it at 0:01\.0, until 0:10\.0\.$/);
  // None of the songs is in it: the stretch stays as it was handed over, and that cut0 has no song of this name is said elsewhere.
  const none = [row(0, 12, 'film/sound/other.wav', 0)]; assert.deepEqual(await held(film(12, 0.3), none), { rows: none, other: [], more: [], not_heard: [] });
});

test('a file that is shorter than a song and has none of the songs in it is a sound, and one that a song was cut into is that song, however short', async () => {
  const wave = film(30, 0.05, [1, 20, 28, street], [12, 20, 28, boats]); const short = async (f) => !/^songs/.test(f); const ring = row(21, 24, 'film/sound/last-chord.wav', 0);
  const got = await held(wave, [row(1, 9, 'film/sound/song-A.wav', 3), row(12, 20, 'boats', 20), ring], { short }); assert.deepEqual(got.rows.map((r) => [path.basename(r.file), !!r.sound]), [['street.m4a', false], ['boats.m4a', false], ['last-chord.wav', true]]); assert.deepEqual(got.rows[2], { ...ring, sound: true });
  // Kept, it is told apart: the same list again has it as a sound, and the songs of the cut read again are those without it.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cut0-there-')); const movie = path.join(dir, 'film.mp4'); fs.writeFileSync(movie, 'one'); const told = [row(1, 9, 'film/sound/song-A.wav', 3), row(12, 20, 'boats', 20), ring]; keepSongs(dir, movie, told, got, []); assert.deepEqual(songsKept(dir, movie, told, []), got);
  assert.deepEqual(songsKept(dir, movie, got.rows.slice(0, 2), []), { ...got, rows: got.rows.slice(0, 2), other: [] }); fs.rmSync(dir, { recursive: true });
});

test('a song the film plays where its list names none is taken in and said, and nothing is made up where none plays', async () => {
  // The list knows the second song alone. The first plays from 1 s on, and after the second there is only talk.
  const wave = film(44, 0.1, [1, 3, 15, boats], [20, 5, 17, street]); const rows = [row(20, 32, 'street', 5)]; const got = await held(wave, rows, { long: 44 });
  near(got.rows, [['boats', 1, 13, 3], ['street', 20, 32, 5]]); assert.deepEqual([got.other, got.not_heard, got.more], [[], [], [got.rows[0]]]); assert.equal(got.rows[1], rows[0]);
  assert.match(thereLines(got, { of: 1 })[0], /^The film plays a song where the list names none, and cut0 goes by what it hears: 0:0[01]\.\d to 0:1[23]\.\d, boats\.m4a from (?:2\.9|3|3\.1) s of it on\.$/);
});

test('where the song cannot be found in the film, or cannot be opened, the list stands and that is said', async () => {
  const rows = [row(0, 12, 'boats', 20), row(13, 20, 'street', 4)]; const got = await held(film(20, 0.3), rows, { songs: { boats, street: null } }); assert.deepEqual(got, { rows, other: [], more: [], not_heard: [rows[0], { ...rows[1], shut: true }] });
  assert.deepEqual(thereLines(got, { of: 2 }), ['One stretch of songs could not be found in the sound of the film, so what is said there goes by the list alone: 0:00.0 to 0:12.0, boats.m4a.', 'One stretch of songs could not be held against the film, as cut0 cannot open the song here, so what is said there goes by the list alone: 0:13.0 to 0:20.0, street.m4a.']);
  // Too short to be told, or at another speed: nothing is claimed, and nothing is listened to.
  const short = [row(0, 0.8, 'boats', 20), { ...row(2, 12, 'boats', 20), to: 31 }]; assert.deepEqual(await held(null, short), { rows: short, other: [], more: [], not_heard: [] });
  assert.deepEqual(thereLines({ other: [], not_heard: [], why: 'the film has no sound' }, { of: 2 }), ['Whether the film plays its songs from the seconds the list says was not heard, as the film has no sound.']);
});

test('what was heard is kept for this film, this list and the songs there were, and for no other', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cut0-there-')); const movie = path.join(dir, 'film.mp4'); fs.writeFileSync(movie, 'one'); const told = [row(0, 26, 'boats', 0)]; const found = { rows: [row(3, 26, 'boats', 0)], other: [{ row: told[0], plays: [row(3, 26, 'boats', 0)], known: true }], more: [], not_heard: [] };
  const songs = ['a1', 'b2']; assert.equal(songsKept(dir, movie, told, songs), null); keepSongs(dir, movie, told, found, songs); assert.deepEqual(songsKept(dir, movie, told, songs), found);
  // Another song has come since, and it may be the one that a name stood for.
  assert.equal(songsKept(dir, movie, told, [...songs, 'c3']), null);
  // Asked again without a list, the cut has the one that was kept, which counts in pictures. It says what was heard, and so does a list that was put right: nothing is otherwise then.
  assert.deepEqual(songsKept(dir, movie, [row(3.02, 26.01, 'boats', 0)], songs), { ...found, other: [] }); assert.equal(songsKept(dir, movie, [row(0, 26, 'boats', 7)], songs), null); assert.equal(songsKept(dir, movie, [...told, ...told], songs), null);
  fs.writeFileSync(movie, 'another'); assert.equal(songsKept(dir, movie, told, songs), null); fs.rmSync(dir, { recursive: true });
});
