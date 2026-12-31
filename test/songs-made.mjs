// A film in a folder with two made songs that have a voice (song-sung-made.mjs), cut to them with faults that are known, for the tests of what
// is said of the songs of a cut, which song suits a scene, and the same scene with several songs. Nothing here is a test.
import fs from 'node:fs';
import path from 'node:path';
import { FPS, kitFilmFolder, listOf } from './kit-film.mjs';
import { makeSung, SONG } from './song-sung-made.mjs';

const f = (s) => Math.round(s * FPS);
export const snd = (row, file, src, rec, more = {}) => ({ kind: 'snd', row, file, src_in: src[0], src_out: src[1], rec_in: f(rec[0]), rec_out: f(rec[1]), lane: -1, level_db: 0, role: 'music', ...more });
export const pics = (colours, each) => colours.map((c, i) => ({ kind: 'pic', row: `V${i + 1}`, file: `Footage/${c}.mp4`, src_in: 0, src_out: each, rec_in: f(i * each), rec_out: f((i + 1) * each), lane: 0, trans_out: 'cut', role: 'video', level_db: 'mute', note: `The ${c} one.` }));
const row = (n, colours = ['white', 'gray', 'red', 'green', 'blue', 'yellow']) => Array.from({ length: n }, (_, i) => colours[i % colours.length]);

// Opening, 30 s: the first song stops at 33.5 s of it, inside a line, at its loudest, and the second comes in at its quiet verse.
// Middle, 24 s: the second goes on and is faded out. Ending, 18 s: the first begins between lines and stops where nothing ends.
export async function songFilm() {
  const at = kitFilmFolder({ Opening: ['white'], Middle: ['gray'], Ending: ['red'] }); fs.rmSync(path.join(at, 'song.m4a')); const music = path.join(at, 'Music'); fs.mkdirSync(music, { recursive: true });
  const one = await makeSung(music, 'one'); const two = await makeSung(music, 'two', { spec: { ...SONG, seed: 52, key: 45, bpm: 112 } }); const lay = (name, rows) => fs.writeFileSync(path.join(at, 'film/v1', `${name.toUpperCase()}.tsv`), listOf(rows));
  const quiet = two.truth.sections[1].from + 2.6; // in the verse, between two lines
  lay('Opening', [...pics(row(5), 6), snd('A1', 'Music/one.wav', [15, 33.5], [0, 18.5]), snd('A2', 'Music/two.wav', [quiet, quiet + 11.5], [18.5, 30])]);
  lay('Middle', [...pics(row(4), 6), snd('A1', 'Music/two.wav', [quiet + 11.5, quiet + 31.5], [0, 20], { fade_out: f(3) })]);
  lay('Ending', [...pics(row(3), 6), snd('A1', 'Music/one.wav', [19.3, 36.3], [0, 17])]);
  return { at, one, two, quiet };
}
