// What of a new cut is as it was in the one before it, measured on the two finished movies: named where it is, wherever it lies now, and
// found where it is not, also where the lists say that nothing was changed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { FPS, PARTS, edit, movingFilm, row, tableOf } from './two-cuts-made.mjs';
import { asBefore } from '../src/kit/as-before.mjs';
import { buildKitPreview } from '../src/kit/preview.mjs';
import { ffmpeg, withQos } from '../src/media.mjs';
import { listOf } from './kit-film.mjs';

const nice = (fn) => withQos('nice', fn); const names = Object.keys(PARTS);
// One film for all of them: its first cut, sent; and a way to make another, with the lists put back after it.
const at = movingFilm(); const first = nice(() => buildKitPreview(at, { name: 'cut-1', sent: true, told: 'the first' }));
const clean = Object.fromEntries(names.map((n) => [n, fs.readFileSync(tableOf(at, n), 'utf8')])); const put = (texts) => names.forEach((n) => fs.writeFileSync(tableOf(at, n), texts[n])); const partsOf = (texts) => names.map((name) => ({ name, table: tableOf(at, name), text: texts[name] })); const movie = (name) => path.join(at, 'renders', `${name}.mp4`);
let made = Promise.resolve();
const other = (name, change) => (made = made.then(async () => { await first; put(clean); change(); const texts = Object.fromEntries(names.map((n) => [n, fs.readFileSync(tableOf(at, n), 'utf8')])); try { const out = await nice(() => buildKitPreview(at, { name })); return { out, texts, held: out.as_before }; } finally { put(clean); } }));
const against = (now, texts) => nice(() => asBefore({ was: { name: 'cut-1', movie: movie('cut-1'), parts: partsOf(clean) }, now: { name: 'now', movie: now, parts: partsOf(texts) }, root: at, fps: FPS }));

test('a cut in which nothing is another says so of every shot, also where the whole of it is louder and was encoded anew', async () => {
  const { held } = await other('same', () => {}); assert.equal(held.line, 'Held against cut-1 on the two finished movies: all 12 shots are as they were, picture for picture; under them the same sound.'); assert.deepEqual([held.same, held.sound_same, held.wrong], [12, 12, []]);
  const again = path.join(at, 'renders', 'again.mp4'); await nice(() => ffmpeg(['-nostdin', '-v', 'error', '-y', '-i', movie('same'), '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-af', 'volume=-2dB', '-c:a', 'aac', '-b:a', '160k', again]));
  const h = await against(again, clean); assert.deepEqual([h.same, h.sound_same, h.wrong], [12, 12, []], h.line); assert.ok(Math.abs(h.film_louder_db + 2) < 0.3); assert.deepEqual([held.drawn, h.drawn], [0, 12]); assert.match(h.line, /made anew and laid over each other/);
});

test('of a movie that ends too soon no shot is as it was that is not in it', async () => {
  await first; const short = path.join(at, 'renders', 'short.mp4'); await nice(() => ffmpeg(['-nostdin', '-v', 'error', '-y', '-i', movie('cut-1'), '-t', '12', '-c', 'copy', short]));
  const h = await against(short, clean); assert.ok(h.same <= 7 && h.wrong.filter((w) => w.of === 'picture').length >= 5, h.line);
});

// A shot of a second more in the second part, the voice and the song going on under it.
const aSecondMore = () => {
  edit(at, 'There', (rows) => rows.flatMap((r) => { if (r.row === 'M1') return [{ ...r, src_out: Number(r.src_out) + 1, rec_out: Number(r.rec_out) + 24, keys: '64:0;72:-8;144:-8;154:0' }]; const later = { ...r, rec_in: Number(r.rec_in) + 24, rec_out: Number(r.rec_out) + 24 }; if (r.row === 'A1') return [later]; return r.row === 'V1' ? [r, { ...r, row: 'V9', file: 'Footage/c2.mp4', src_in: 5, src_out: 6, rec_in: 48, rec_out: 72 }] : [later]; }));
  edit(at, 'Back', (rows) => rows.map((r) => (r.row === 'M1' ? { ...r, src_in: Number(r.src_in) + 1, src_out: Number(r.src_out) + 1 } : r)));
};
test('shots that come later are held against where they were, and only what is new, gone or another is named', async () => {
  const { held, out } = await other('longer', () => { row(at, 'Out', 'V2', () => ({ src_in: 2, src_out: 4 })); aSecondMore(); edit(at, 'Back', (rows) => rows.filter((r) => r.row !== 'V4').map((r) => (r.row === 'M1' ? { ...r, src_out: Number(r.src_out) - 2, rec_out: 144 } : r))); });
  assert.deepEqual(held.wrong, [], held.line); assert.deepEqual([held.shots, held.same, held.later], [12, 10, [{ shots: 6, by_s: 1 }]]); assert.deepEqual([held.new.map((s) => s.shot), held.gone.map((s) => s.shot), held.changed.map((s) => [s.shot, s.how])], [['V9'], ['Back V4'], [['Out V2', ['1 s later in its clip']]]]);
  // The song goes on, so under what comes a second later it is a second further on in itself. That is no change of the song, and it is measured too.
  assert.match(held.line, /under 3 of them the same sound, under 6 the song has gone on with the film, and all else is the same\. Heard otherwise: There V1 \(0:08 to 0:10\) the song is up to 8 dB louder for 0\.[3-6] s\. New: V9/); assert.deepEqual([held.sound_same, held.song_gone_on, held.sound.length], [3, 6, 1]); assert.ok(out.line.includes(held.line));
});

test('where the song has gone on under a shot, what is heard is measured as well: a voice that is late, a song too soft or at another place there is found', async () => {
  const { texts, held } = await other('later', aSecondMore); assert.deepEqual([held.wrong, held.sound_same, held.song_gone_on], [[], 4, 7], held.line); const all = (name) => against(movie(name), texts);
  await other('later-voice', () => { aSecondMore(); row(at, 'There', 'A1', (r) => ({ rec_in: Number(r.rec_in) + 7, rec_out: Number(r.rec_out) + 7 })); }); const voice = await all('later-voice'); assert.deepEqual([...new Set(voice.wrong.map((w) => w.of))], ['sound'], voice.line); assert.match(voice.wrong[0].shot, /There V[23]/); assert.match(voice.line, /^NOT as in cut-1, though the lists say it is: There V2/);
  await other('later-soft', () => { aSecondMore(); row(at, 'Back', 'M1', (r) => ({ level_db: Number(r.level_db) - 3 })); }); const soft = await all('later-soft'); assert.deepEqual(soft.wrong.map((w) => [w.of, w.shot, w.what]), [['sound', 'Back V1 to Back V4', 'level']], soft.line); assert.match(soft.wrong[0].says, /all of it is (?:3|2\.9|3\.1) dB softer, and not what its lists say/);
  const said = await other('later-soft-said', () => { aSecondMore(); row(at, 'Back', 'M1', (r) => ({ level_db: Number(r.level_db) - 3 })); }); assert.deepEqual(said.held.wrong, []); assert.match(said.held.line, /under 3 the song has gone on with the film, and all else is the same\. Heard otherwise: .*Back V1 to Back V4 \(0:17 to 0:25\) the song is 3 dB softer\./);
  await other('later-place', () => { aSecondMore(); row(at, 'Back', 'M1', (r) => ({ src_in: Number(r.src_in) + 0.4, src_out: Number(r.src_out) + 0.4 })); }); const place = await all('later-place'); assert.deepEqual(place.wrong.map((w) => [w.of, w.shot]), [['sound', 'Back V1 to Back V4']], place.line);
});

test('a song that is taken out under one shot is named there, and under the shots beside it only for as long as it goes and comes', async () => {
  const { held } = await other('no-music', () => row(at, 'Back', 'M1', () => ({ keys: '0:0;38:0;47:-60;97:-60;111:0' }))); assert.deepEqual(held.wrong, [], held.line);
  assert.match(held.line, /Back V1 \([^)]*\) the song is up to \d[\d.]* dB softer for 0\.\d s; Back V2 \([^)]*\) the song is (?:5\d|60)[\d.]* dB softer; Back V3 \([^)]*\) the song is up to (?:5\d|60)[\d.]* dB softer for 0\.\d s\./);
});

// Each of them is made twice: with what its lists say, and with lists that say nothing of it, as a movie that was made by something else would be.
const SPOILT = {
  'two pictures off': [() => row(at, 'Out', 'V3', (r) => ({ src_in: Number(r.src_in) + 2 / FPS, src_out: Number(r.src_out) + 2 / FPS })), 'Out V3', 'picture', /2 pictures later/, /2 pictures early/],
  'framed another way': [() => row(at, 'There', 'V2', () => ({ framing: 'fill', scale: 110, pos_x: 12 })), 'There V2', 'picture', /framed another way/, /./],
  'a voice a third of a second later': [() => row(at, 'There', 'A1', (r) => ({ rec_in: Number(r.rec_in) + 7, rec_out: Number(r.rec_out) + 7 })), /There V[23]/, 'sound', /voice\.wav (?:begins 0\.29 s later|is at another place)/, /./],
  'the song at another place': [() => row(at, 'Back', 'M1', (r) => ({ src_in: Number(r.src_in) + 0.4, src_out: Number(r.src_out) + 0.4 })), /Back V1 to Back V4/, 'sound', /the song is at another place, 0\.4 s further on in it/, /comes 0\.[34]\d* s sooner|something else/],
  'the song three dB softer': [() => row(at, 'Out', 'M1', (r) => ({ level_db: Number(r.level_db) - 3 })), /Out V1 to Out V4/, 'sound', /the song is 3 dB softer/, /all of it is 3 dB softer/],
};
for (const [name, [change, shot, of, says, measured]] of Object.entries(SPOILT)) test(`${name}: named in the words of its lists, and found on the movie alone`, async () => {
  const { held, texts } = await other(name.replace(/ /g, '-'), change); assert.deepEqual(held.wrong, [], held.line); assert.match(held.line, says); if (of === 'picture') assert.deepEqual(held.changed.map((s) => s.shot), [shot]); else { assert.equal(held.same, 12); assert.ok(held.sound.length >= 1); }
  const h = await against(movie(name.replace(/ /g, '-')), clean); assert.ok(h.wrong.length >= 1, `${h.line} ${JSON.stringify({ drawn: h.drawn, changed: held.changed })}`); assert.ok(h.wrong.every((w) => w.of === of), h.line); if (typeof shot === 'string') assert.deepEqual(h.wrong.map((w) => w.shot), [shot]); else assert.match(h.wrong[0].shot, shot); assert.match(h.wrong[0].says, measured); assert.match(h.line, /^NOT as in cut-1, though the lists say it is: /); assert.notDeepEqual(texts, clean);
});

test('where a picture and what is heard with it are both another, both are named, by the lists and on the movie alone', async () => {
  const { held } = await other('both', () => { row(at, 'There', 'V2', () => ({ framing: 'fill', scale: 110, pos_x: 12 })); row(at, 'There', 'A1', (r) => ({ rec_in: Number(r.rec_in) + 7, rec_out: Number(r.rec_out) + 7 })); });
  assert.deepEqual(held.wrong, [], held.line); assert.deepEqual(held.changed.map((s) => s.shot), ['There V2']); assert.match(held.line, /Heard otherwise: There V2[^;]*voice\.wav/);
  const h = await against(movie('both'), clean); assert.deepEqual([...new Set(h.wrong.filter((w) => w.shot.startsWith('There V2')).map((w) => w.of))].sort(), ['picture', 'sound'], h.line);
});

test('a song with a join inside it goes on under what comes later, and one that jumps elsewhere is named', async () => {
  // The join lies over one picture, as cut0 lays it: 0 to 4 s of the song, then from 10 s on.
  const joined = (more, jump = 10) => { const all = structuredClone(clean); const list = [['V1', 'c1', 0, 48], ['V2', 'c2', 48, 96], ['V3', 'c3', 96, 144], ['V4', 'c4', 144, 192]].map(([r, c, a, b]) => ({ kind: 'pic', row: r, file: `Footage/${c}.mp4`, src_in: 1, src_out: 3, rec_in: a + more, rec_out: b + more, lane: 0, level_db: 'mute', trans_out: 'cut', role: 'video' })); if (more) list.unshift({ ...list[0], row: 'V0', file: 'Footage/c8.mp4', src_in: 0, src_out: more / FPS, rec_in: 0, rec_out: more }); const m = (row, src, a, b) => ({ kind: 'snd', row, file: 'song.m4a', src_in: src, src_out: src + (b - a) / FPS, rec_in: a, rec_out: b, lane: -1, level_db: -4, role: 'music' }); return { ...all, Out: listOf([...list, m('M1', 0, 0, 97), m('M2', jump, 96, 192 + more)]) }; };
  await made; const held = (was, now) => asBefore({ was: { name: 'cut-1', movie: null, parts: partsOf(was).slice(0, 1) }, now: { name: 'now', movie: null, parts: partsOf(now).slice(0, 1) }, root: at, fps: FPS });
  const on = await held(joined(0), joined(24)); assert.match(on.line, /the other 4 shots are as they were, picture for picture, all of them 1 s later/); const other = await held(joined(0), joined(0, 12)); assert.match(other.line, /under 2 of them.*Heard otherwise: V3 and V4 \(0:04 to 0:08\) the song is at another place, 2 s further on in it\./);
  assert.deepEqual([on.song_gone_on, on.sound_same], [3, 0], on.line);
});

test('a cut whose movie is gone is held against by its lists, and that is said', async () => {
  await made; const h = await asBefore({ was: { name: 'cut-1', movie: null, parts: partsOf(clean) }, now: { name: 'now', movie: movie('cut-1'), parts: partsOf(clean) }, root: at, fps: FPS }); assert.equal(h.measured, false); assert.match(h.line, /^Held against the lists of cut-1, whose movie is not there any more, so nothing was measured: all 12 shots are as they were/);
  const other = Object.fromEntries(Object.entries(clean).map(([k, text]) => [k, text.replaceAll('Footage/c', 'Footage/d')])); const none = await asBefore({ was: { name: 'cut-1', movie: null, parts: partsOf(clean) }, now: { name: 'now', movie: null, parts: partsOf(other) }, root: at, fps: FPS }); assert.equal(none.same, 0); assert.match(none.line, /^Held against the lists of cut-1, .*nothing was measured: no shot is as it was\. Changed: Out V1 0:00 \(d1\.mp4 for c1\.mp4\), /);
});
