// What is said of a song before cut0 has listened to it, after it, and where the owner holds a part of it; and where a song is at
// its biggest in a cut that plays only pieces of it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { tmpDir } from './helpers.mjs';
import { DAEMON, extractorActor, openStore } from '../src/store.mjs';
import { biggestOf, biggestPlayed, projectSongMaps } from '../src/song-maps.mjs';
import { songLines, songsIn } from '../src/kit/song-page.mjs';

const P = 'kites'; const id = (k) => `a${(0x50e600000000 + k).toString(16).padStart(16, '0')}`; const AGENT = { owner: false, seen: () => true, shown: () => true }; const OWNER = { owner: true, seen: () => true, shown: () => true };
function film(t) {
  const dir = tmpDir('song-heard'); const store = openStore(path.join(dir, 'cut0.db')); t.after(() => store.close()); store.createProject(DAEMON, { id: P, title: 'Kites' });
  for (const [k, name] of [[1, 'wings.wav'], [2, 'crab.wav'], [3, 'broken.wav']]) store.recordAsset(extractorActor('probe', 'made', 'test'), P, { id: id(k), path: path.join(dir, name), type: 'audio', probe: { duration: 117, audio: 'pcm_s16le' } });
  const hear = (k) => store.observe(store.startRun(extractorActor('music', 'made', 'test'), P, { asset: id(k) }), [
    { name: 'music.tempo', value: { bpm: 96, confidence: 0.9, meter: 4, curve: [], no_beat: null } }, { name: 'music.beats', value: { beats: [0, 0.625, 1.25, 1.875, 2.5], downbeats: [0, 2.5], meter: 4 } },
    ...[[0, 20, -27], [20, 55, -22], [55, 90, -16], [90, 117, -30]].map(([a, b, level_db], i) => ({ name: 'music.section', about: { asset: id(k), in: a, out: b }, value: { n: i + 1, level_db, confidence: 0.9 } })), { name: 'music.mark', about: { asset: id(k), in: 60, out: 60.1 }, value: { kind: 'lift', rise_db: 9, confidence: 0.9 } }]);
  return { store, hear, read: (reader = AGENT, opts = {}) => projectSongMaps(store, P, opts, reader) };
}

test('a map that is read before cut0 has listened says so, which songs are to come, and when it is done', (t) => {
  const { store, hear, read } = film(t); const jobs = [1, 2].map((k) => store.enqueueJob({ project: P, ref: id(k), kind: 'music' })); const first = read();
  assert.deepEqual(first.still_to_hear, [id(1), id(2)]); assert.deepEqual(first.not_heard, [id(3)], 'nothing is promised of a song that nobody listens to');
  assert.doesNotMatch(first.line, /another length/, 'what is not heard yet can not be cut'); assert.match(first.line, /^Song maps for kites: 0 of 3 songs mapped, .*still listening to 2 songs.*Read this again in half a minute, until still_to_hear is gone\. 1 song was not listened to/);
  for (const s of first.songs) assert.equal(s.heard, false); assert.match(first.songs[0].why, /still listening/); assert.equal(read(AGENT, { song: id(2) }).still_to_hear.length, 1);
  hear(1); const then = read(); assert.deepEqual(then.still_to_hear, [id(2)]); assert.match(then.line, /: 1 of 3 songs mapped/); assert.equal(then.songs[0].heard, undefined); assert.equal(then.songs[0].biggest.from_s, 60);
  // The jobs change without anything being written down of the film: the answer changes all the same.
  store.finishJob(jobs[1].id, 'failed', { error: 'no' }); const failed = read(); assert.equal(failed.still_to_hear, undefined); assert.deepEqual(failed.not_heard, [id(2), id(3)]); assert.match(failed.songs[1].why, /could not listen/);
  hear(2); hear(3); const last = read(); assert.equal(last.still_to_hear, undefined); assert.equal(last.not_heard, undefined); assert.equal(last.line, 'Song maps for kites: 3 songs mapped, 0 part-boundary song joins. A song at another length, big at a second of yours, joined where nothing should be heard of it: cut0 kit song . --song <file> --length 90 --big-at 52.');
});

test('the page of the footage says of such a song that it is still being heard', (t) => {
  const { store, read } = film(t); store.enqueueJob({ project: P, ref: id(1), kind: 'music' }); read(); const files = [1, 3].map((k) => ({ file: `${k}.wav`, media: id(k), type: 'audio', seconds: 117 }));
  const said = songLines(songsIn(store, P, AGENT, files), P).join('\n'); assert.match(said, /1\.wav .*\n {2}cut0 is still listening to it, so its beats, its parts and its places are not known yet: ask again in half a minute\./); assert.match(said, /3\.wav .*\n {2}cut0 has not listened to it, so its beats, its parts and its places are not known\.(?:\n|$)/);
});

test('of a song that is held in part an agent reads nothing that was measured in the seconds that are held', (t) => {
  const { store, hear, read } = film(t); hear(1); store.hold(DAEMON, { asset: id(1), hold: [[58, 62]], project: P }); const song = (reader) => read(reader).songs.find((s) => s.asset === id(1));
  assert.equal(song(OWNER).sections.length, 4); assert.equal(song(OWNER).biggest.from_s, 60); const told = song(AGENT); assert.ok(!told.sections.some((s) => s.from_s < 62 && s.to_s > 58), JSON.stringify(told.sections)); assert.deepEqual(told.hits, []); assert.ok(!told.biggest || told.biggest.from_s >= 62 || told.biggest.to_s <= 58);
});

test('where the loudness of a song is known, its biggest place is where it steps up and stays loud, also inside a section, and nothing of it is taken from seconds that are held', (t) => {
  // A quiet song of one long section, loud from 71 s to 100 s, with a bang at 30 s that does not last.
  const at = (s) => (s < 71 ? (s >= 30 && s < 30.6 ? -8 : -20) : s < 100 ? -12 : -24); const values = Array.from({ length: 2340 }, (_, i) => at((i + 1) * 0.05 - 0.2)); const loud = { t0: 0.05, step: 0.05, values }; const sections = [{ from_s: 0, to_s: 20, level_db: -20 }, { from_s: 20, to_s: 117, level_db: -18.6 }];
  assert.equal(biggestOf(sections, []), null, 'by its sections alone it is the same throughout'); const big = biggestOf(sections, [], loud); assert.ok(Math.abs(big.from_s - 71) < 0.3, JSON.stringify(big)); assert.equal(biggestOf(sections, [{ t: 70.8, rise_db: 8 }], loud).from_s, 70.8, 'on the mark that is there'); assert.ok(big.over_quietest_db > 7);
  assert.equal(biggestOf(sections, [], { ...loud, values: values.map(() => -14) }), null); assert.deepEqual(biggestOf(sections, [], { ...loud, values: values.slice(0, 100) }), biggestOf(sections, []), 'a few seconds of it are not the song');
  const { store, hear, read } = film(t); hear(1); store.observe(store.startRun(extractorActor('sound', 'made', 'test'), P, { asset: id(1) }), [{ name: 'loudness.momentary', value: loud }]); const song = (reader) => read(reader).songs.find((s) => s.asset === id(1)); assert.ok(Math.abs(song(OWNER).biggest.from_s - 71) < 0.3, JSON.stringify(song(OWNER).biggest));
  store.hold(DAEMON, { asset: id(1), hold: [[69, 75]], project: P }); const told = [song(AGENT).biggest, songsIn(store, P, AGENT, [{ file: 'wings.wav', media: id(1), type: 'audio', seconds: 117 }])[0].biggest]; for (const b of told) assert.ok(!b || b.from_s >= 75 || b.to_s <= 69, JSON.stringify(b)); assert.ok(Math.abs(song(OWNER).biggest.from_s - 71) < 0.3);
});

test('a song that is loud from its first note on has no biggest place there, whatever silence stands before it', () => {
  const heard = (silent, more = () => null) => { const at = (s) => (s < silent ? null : more(s) ?? (s < silent + 1 ? -20 : s < 90 ? -13 : -19)); return biggestOf([{ from_s: 0, to_s: silent + 4, level_db: -19 }, { from_s: silent + 4, to_s: 90, level_db: -13 }, { from_s: 90, to_s: 117, level_db: -19 }], [], { t0: 0.05, step: 0.05, values: Array.from({ length: 2340 }, (_, i) => at((i + 1) * 0.05 - 0.2) ?? -70) }); };
  for (const silent of [0, 0.9, 5, 12]) { assert.equal(heard(silent), null, `${silent} s of silence, then the song: ${JSON.stringify(heard(silent))}`); const big = heard(silent, (s) => (s > 60 && s < 80 ? -7 : null)); assert.ok(Math.abs(big.from_s - 60) < 0.3, JSON.stringify(big)); }
});

test('a song is at its biggest in a cut from its step up on, over a join, and where nothing quieter plays beside it', () => {
  const sections = [[0, 20, -27], [20, 55, -22], [55, 90, -16], [90, 117, -30]].map(([from_s, to_s, level_db]) => ({ from_s, to_s, level_db })); const hits = [{ at_s: 60, rise_db: 9 }]; const map = { sections, hits, biggest: biggestOf(sections, [{ t: 60, rise_db: 9 }]) };
  const row = (src_in, src_out, from_s = 0, speed = 1) => ({ from_s, to_s: from_s + (src_out - src_in) / speed, src_in, speed }); const from = (...rows) => biggestPlayed(rows, map)?.from_s ?? null;
  assert.equal(from(row(0, 117)), 60, 'not from the edge of its section, 5 s sooner'); assert.equal(from(row(13, 75)), 47); assert.equal(from(row(0, 30), row(50, 75, 30)), 40, 'two rows of one song are one song'); assert.equal(from(row(0, 40), row(58, 66, 40), row(80, 117, 48)), 42, 'also where a join makes that place short');
  assert.equal(from(row(57, 80)), 3, 'with nothing quieter beside it'); assert.equal(from(row(64, 80)), 0); assert.equal(from(row(40, 80, 10, 2)), 20, 'at another speed'); assert.equal(from(row(0, 50)), 20, 'else the biggest of what plays'); assert.equal(from(row(25, 50)), null); assert.equal(biggestPlayed([row(0, 50)], {}), null);
  assert.deepEqual(biggestPlayed([row(13, 100)], map), { from_s: 47, to_s: 77 });
});
