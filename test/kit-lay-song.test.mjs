// "ends with the song" on the song's line of a story, where the song is longer than the film: `cut0 kit lay` joins it where the same
// music comes again (src/song-cut.mjs) and not at whatever bar gives the length. The song is made for it, so its bars and chords are known.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { FPS, P, SONG, boatFilm, idOf } from './lay-made.mjs';
import { layStory, songsOf } from '../src/kit/lay.mjs';
import { joinerOf } from '../src/kit/song-ways.mjs';
import { writeWav } from '../src/music-eval.mjs';
import { DAEMON, extractorActor } from '../src/store.mjs';
import { composeSong, renderSong } from '../src/song-cut-songs.mjs';

const song = composeSong({ name: 'short', seed: 5, bpm: 120, key: 48, feel: 'live', ends: 'chord', plan: [['intro', 4, 0.4, ['piano:arp', 'drums:hats']], ...[1, 2].flatMap(() => [['verse', 8, 0.5, ['piano:arp', 'bass:held', 'drums:rock']], ['chorus', 8, 1, ['piano:pulse', 'strings:held', 'bass:eights', 'drums:rock'], 'lift']]), ['end', 1, 0.8, ['piano:held', 'strings:held', 'bass:held']]].map(([label, bars, energy, parts, prog]) => ({ label, bars, energy, parts, ...(prog ? { prog } : {}) })) });
const { bars, sections, last_chord } = song.truth; const big = sections.filter((s) => s.label === 'chorus').map((s) => s.from); const sound = renderSong(song, { rate: 48000 });
function film(t) {
  const f = boatFilm(t); const id = 'a00000000000000ff'; const file = path.join(f.dir, 'Footage', 'Lantern.wav'); writeWav(file, sound, 48000);
  f.store.recordAsset(extractorActor('probe', 'made', 'test'), P, { id, path: file, type: 'audio', probe: { duration: song.seconds, audio: 'pcm_s16le' } }); const note = (name, value, about = {}) => ({ name, value, about: { asset: id, ...about } });
  const level = (s) => { const x = song.truth.sections.findLast((q) => q.from <= s)?.energy ?? 0; return s >= song.seconds - 1.5 ? -70 : -26 + 12 * x; };
  f.store.observe(f.store.startRun(extractorActor('music', 'made', 'test'), P, { asset: id }), [note('music.tempo', { bpm: 120, confidence: 0.9, meter: 4, curve: [], no_beat: null }), note('music.beats', { beats: bars.flatMap((b) => b.beats), downbeats: bars.map((b) => b.t), meter: 4 }), ...sections.map((s, i) => note('music.section', { n: i + 1, confidence: 0.9, level_db: -26 + 12 * s.energy }, { in: String(s.from), out: String(s.to) }))]);
  f.store.observe(f.store.startRun(extractorActor('loudness', 'made', 'test'), P, { asset: id }), [note('loudness.momentary', { t0: 0, step: 0.1, unit: 'LUFS', values: Array.from({ length: Math.round(song.seconds * 10) }, (_, i) => level(i / 10)) }), note('loudness.summary', { integrated: -16, lra: 4, true_peak: -2 })]);
  return { ...f, id };
}
const chordAt = (t) => { const k = Math.max(0, bars.findLastIndex((b) => b.t <= t + 0.09)); const to = bars[k + 1]?.t ?? bars[k].t + 2; return { chord: bars[k].chord, beat: ((t - bars[k].t) / (to - bars[k].t)) * 4 }; };
const SHOTS = 'boat, 1-12\nsail, 1-12\nsea, 1-12\nrope, 1-12\ngull, 1-12\ndeck, 1-12';

test('a song that is to end with a shorter film is joined where the same music comes again, before the strike, and says how likely that is heard', async (t) => {
  const f = film(t); const out = await layStory(f.store, P, f.dir, `film 25 fps\nsong Lantern, 45 s, ends with the song\n${SHOTS}`); const rows = f.sounds('Story').filter((r) => r.role === 'music'); assert.ok(rows.length >= 2, `${rows.length} rows`);
  assert.ok(Math.abs(rows.at(-1).rec_out / FPS - 45) <= 2, `${rows.at(-1).rec_out / FPS} s`); assert.equal(rows.at(-1).rec_out, f.pics('Story').at(-1).rec_out); assert.ok(rows.at(-1).src_out > last_chord + 0.5, 'its last chord is heard'); assert.ok(rows.at(-1).src_in < last_chord - 2);
  for (const [i, r] of rows.slice(1).entries()) { const a = rows[i]; assert.equal(a.rec_out, r.rec_in + 1, 'one goes into the other over a picture'); assert.deepEqual([a.fade_out, r.fade_in].map(Number), [1, 1]); const [o, n] = [chordAt(a.src_out), chordAt(r.src_in + 1 / FPS)]; const off = o.beat - n.beat; assert.ok(Math.abs(off - 4 * Math.round(off / 4)) < 0.15, `${off} beats`); }
  assert.match(out.line, /Lantern\.wav goes from \d.* to \d.* s of it at 0:\d\d\.\d, where the same music comes again, so that it ends on its own end: (nothing should be heard of it|most likely nothing is heard of it)/); assert.doesNotMatch(out.line, /isten to that place|goes out over the last/);
});

test('it is big at the second the story says, too, and still over on its own last chord', async (t) => {
  const f = film(t); const out = await layStory(f.store, P, f.dir, `film 25 fps\nsong Lantern, 40 s, big at 15 s, ends with the song\n${SHOTS}`); const rows = f.sounds('Story').filter((r) => r.role === 'music'); const at = rows.flatMap((r) => big.filter((b) => b >= r.src_in - 0.05 && b < r.src_out - 1).map((b) => r.rec_in / FPS + b - r.src_in));
  assert.ok(at.some((x) => Math.abs(x - 15) < 0.4), `big at ${at}`); assert.match(out.line, /where the same music comes again/); assert.ok(rows.at(-1).src_out > last_chord + 0.5); assert.ok(Math.abs(rows.at(-1).rec_out / FPS - 40) <= 2.5, out.line);
});

test('a song that is shorter than the length that was said, or big too soon, has some of it twice, and where that can not be the story says how long it is', async (t) => {
  const long = Math.ceil(song.seconds) + 12; const f = film(t); const out = await layStory(f.store, P, f.dir, `film 25 fps\nsong Lantern, ${long} s, ends with the song\n${SHOTS}\n${SHOTS}`); const rows = f.sounds('Story').filter((r) => r.role === 'music');
  assert.ok(Math.abs(rows.at(-1).rec_out / FPS - long) <= 3, out.line); assert.ok(rows[0].src_in < 0.5 && rows.at(-1).src_out > last_chord + 0.5); assert.ok(rows.slice(1).some((r, i) => r.src_in < rows[i].src_out - 4), 'some of it comes twice'); assert.match(out.line, /Lantern\.wav comes in at 0(\.\d)? s of it, its beginning/); assert.match(out.line, /goes back from [\d.]+ to [\d.]+ s of it at .* where the same music comes again/);
  const late = Math.round(big[0]) + 9; const h = film(t); const said = await layStory(h.store, P, h.dir, `film 25 fps\nsong Lantern, ${late + 40} s, big at ${late} s, ends with the song\n${SHOTS}\n${SHOTS}`); const played = h.sounds('Story').filter((r) => r.role === 'music'); assert.equal(played[0].rec_in, 0, said.line); assert.ok(played.some((r) => big.some((b) => Math.abs(r.rec_in / FPS + b - r.src_in - late) < 1.1 && b > r.src_in && b < r.src_out)), said.line);
  const g = film(t); fs.rmSync(path.join(g.dir, 'Footage', 'Lantern.wav')); assert.match((await layStory(g.store, P, g.dir, `film 25 fps\nsong Lantern, ${late + 40} s, big at ${late} s, ends with the song\n${SHOTS}\n${SHOTS}`)).line, /Lantern\.wav comes in \d.* s after the pictures begin, as it gets big sooner/); assert.match((await layStory(g.store, P, g.dir, `film 25 fps\nsong Lantern, ${long} s, ends with the song\n${SHOTS}\n${SHOTS}`)).line, new RegExp(`line 2: it is [\\d.]+ s long and not the ${long} s that were said, as the song is over then`));
});

test('where the person holds a part of the song, none of it is played, and where its file is gone it is joined at a bar as before', async (t) => {
  const f = film(t); const hold = [bars[10].t, bars[12].t]; f.store.hold(DAEMON, { asset: f.id, hold: [hold], project: P }); const story = `film 25 fps\nsong Lantern, 45 s, ends with the song\n${SHOTS}`; await layStory(f.store, P, f.dir, story);
  const rows = f.sounds('Story').filter((r) => r.role === 'music'); assert.ok(rows.length); for (const r of rows) assert.ok(r.src_out <= hold[0] + 0.001 || r.src_in >= hold[1] - 0.001, `${r.src_in} to ${r.src_out}, held ${hold}`);
  // A song that is not joined is played as it is, and where that is over what is kept back the story says so.
  assert.doesNotMatch((await layStory(f.store, P, f.dir, `film 25 fps\nsong Lantern, ${Math.floor(hold[0]) - 2} s\n${SHOTS}`)).line, /to themselves/); const over = (await layStory(f.store, P, f.dir, `film 25 fps\nsong Lantern, 45 s\n${SHOTS}`)).line; assert.match(over, /line 2: the person keeps [\d.]+ to [\d.]+ s of Lantern\.wav to themselves, and the film plays over that: say "from" with a second after that, or make it shorter/); assert.doesNotMatch(over, /Everything that was said could be had/);
  const g = film(t); fs.rmSync(path.join(g.dir, 'Footage', 'Lantern.wav')); const out = await layStory(g.store, P, g.dir, story.replace('45 s,', '45 s, from 0 s,')); assert.match(out.line, /a whole number of bars, so that it ends on its own end\. cut0 could not listen to its file, so where its music comes again is not known, and this may well be heard: listen to that place, or leave out "from" or "ends with the song"/);
});

test('one piece of the song goes into the next over the picture before the join, wherever between two pictures it is', () => {
  for (let k = 0; k < 12; k++) { const at = 9.98 + k / 12 / FPS; const [a, b] = songsOf({ spans: [{ from: 0, to: at, at: 0 }, { from: 30.5, to: 50.5 - at, at }], song: { ends_s: 50.5 - at }, asks: {}, from: 0, to: 20 * FPS, shots: [], voices: [] }, { fps: FPS, note: {} }); assert.ok(a.to / FPS <= at + 1e-6 && at - a.to / FPS < 1 / FPS, `${at}: ${a.to / FPS}`); assert.equal(b.from, a.to - 1); assert.ok(Math.abs(b.src_in - (30.5 + b.from / FPS - at)) < 1e-6); }
});

test('a song that comes in after the pictures begins at its beginning, on a picture, and never before it', () => {
  for (let k = 0; k < 12; k++) { const at = 18.29 + k / 12 / FPS; const [a, b] = songsOf({ spans: [{ from: 0, to: 12, at }, { from: 20, to: 30, at: at + 12 }], song: { ends_s: 30 }, asks: {}, from: 0, to: 60 * FPS, shots: [], voices: [], way: {} }, { fps: FPS, note: { not() {}, choose() {} } }); assert.ok(a.src_in >= -1e-6 && a.src_in < 1 / FPS, `${at}: ${a.src_in}`); assert.ok(Math.abs(a.src_in - (a.from / FPS - at)) < 1e-6); assert.ok(Math.abs(b.src_in - b.from / FPS - (a.src_in - a.from / FPS) - 8) < 1e-6, 'its pieces lie as far apart as they were joined'); }
});

test('where the Mac is too busy to hear the song the story is laid all the same, and nothing keeps running', async () => {
  const joined = joinerOf({ file: '/nowhere/a.wav', seconds: 60, most_ms: 0 }); assert.deepEqual(await joined({ long: 30 }), []); assert.equal(joined.slow, true); assert.deepEqual(await joined({ long: 31 }), []);
  const gone = joinerOf({ file: '/nowhere/a.wav', seconds: 60 }); assert.deepEqual(await gone({ long: 30 }), []); assert.equal(gone.slow, undefined);
});

const songs = (f) => f.sounds('Story').filter((r) => r.role === 'music'); const lags = (f) => { const rows = songs(f); return rows.slice(1).map((r, i) => r.src_in - r.rec_in / FPS - rows[i].src_in + rows[i].rec_in / FPS); };
const still = (f, was, say) => { const now = lags(f); assert.equal(now.length, was.length, say); now.forEach((x, i) => assert.ok(Math.abs(x - was[i]) < 0.001, `${say}: a join is ${(x - was[i]).toFixed(3)} s off`)); };
test('the two sides of a join stay as they were laid over each other, however often a shot is changed', async (t) => {
  const f = film(t); await layStory(f.store, P, f.dir, `film 25 fps\nsong Lantern, 45 s, ends with the song\n${SHOTS}`); const was = lags(f); assert.ok(was.length); let moved = 0; let last = songs(f)[0].src_in;
  for (const say of ['V1: 1-7.5', 'V2: 1-8.5', 'V1: 2-9.7', 'V3: 1-8', 'V2: 1-7.5', 'V1: 1-8.2', 'V3: 2-10']) { await layStory(f.store, P, f.dir, say); if (songs(f)[0].src_in !== last) moved++; last = songs(f)[0].src_in; still(f, was, say); } assert.ok(moved > 1, `the song moved ${moved} times`);
});

test('a song made longer keeps its joins and its end when a shot is taken out, and where that can not be the answer says so', async (t) => {
  const long = Math.ceil(song.seconds) + 12; const f = film(t); await layStory(f.store, P, f.dir, `film 25 fps\nsong Lantern, ${long} s, ends with the song\n${SHOTS}\n${SHOTS}`); const was = lags(f); assert.ok(was.length); const end = songs(f).at(-1).src_out;
  for (const say of ['drop V3', 'drop V11']) { const out = await layStory(f.store, P, f.dir, say); still(f, was, say); assert.ok(Math.abs(songs(f).at(-1).src_out - end) < 0.05, `${say}: the song stops at ${songs(f).at(-1).src_out} and not at ${end}`); assert.match(out.line, /later in itself, .* so that the film still ends with it/); }
  // Longer than before, there is nothing of the song before its beginning: it is over before the pictures are, and the join stays.
  const g = film(t); await layStory(g.store, P, g.dir, `film 25 fps\nsong Lantern, ${long} s, ends with the song\n${SHOTS}\n${SHOTS}`); const more = await layStory(g.store, P, g.dir, 'after V4: rope, 1-6'); still(g, was, 'a shot more'); assert.match(more.line, /the song is over \d\.\d s before the pictures are/);
  // Shorter than its first piece: it begins in the next one, and there is no join any more.
  const h = film(t); await layStory(h.store, P, h.dir, `film 25 fps\nsong Lantern, 40 s, ends with the song\n${SHOTS}`); const joins = lags(h); const over = songs(h).at(-1).src_out; const pieces = [songs(h).length]; for (const id of ['V1', 'V2', 'V3', 'V4', 'V5']) { const { line } = await layStory(h.store, P, h.dir, `drop ${id}`); const rows = songs(h); pieces.push(rows.length); assert.equal(rows[0].rec_in, 0, id); assert.ok(rows.every((r) => r.rec_out - r.rec_in >= 2 * FPS), `${id}: ${rows.map((r) => r.rec_out - r.rec_in)}`); assert.equal(rows.at(-1).rec_out, h.pics('Story').at(-1).rec_out); assert.ok(Math.abs(rows.at(-1).src_out - over) < 0.05, `${id}: ${line}`); if (rows.length === joins.length + 1) still(h, joins, id); } assert.ok(pieces[0] > 1 && pieces.at(-1) < pieces[0], `${pieces}`);
  // Where what lands on the song would be off it then, it stays, and it is said that the song does not end there any more.
  const k = film(t); await layStory(k.store, P, k.dir, `film 25 fps\nsong Lantern, 40 s, big at 15 s, ends with the song\n${SHOTS.replace('sea, 1-12', 'sea, 5 on big')}`); const { line } = await layStory(k.store, P, k.dir, 'drop V6'); assert.doesNotMatch(line, /V3 lands on none|Everything that was said could be had/); assert.match(line, /Lantern\.wav goes on after the film now, and does not end with it: say its line again, as "song Lantern, \d+ s, ends with the song"/);
});
