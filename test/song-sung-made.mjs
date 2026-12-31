// Songs with a voice in them, made here: a band of song-cut-songs.mjs, and over it lines a voice of this Mac says (`say`) at seconds
// that are known, since the voice of that synthesizer is not one to Apple's ear. Used by the tests of the song map, the warnings and the choice of a song.
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { composeSong, renderSong } from '../src/song-cut-songs.mjs';
import { wavOf, wavSamples } from '../src/word-times.mjs';

const RATE = 44100; const TEXT = ['Walking home along the river tonight', 'And nobody knows where we will go', 'Oh we are higher than the hills now', 'Hold on until the summer is gone'];
const spoken = new Map();
async function said(dir, k, voice) {
  const key = `${voice}${k}`; if (!spoken.has(key)) spoken.set(key, (async () => {
    const f = path.join(dir, `_${key}.wav`); await promisify(execFile)('say', ['-v', voice, '-r', '170', '-o', f, `--data-format=LEI16@${RATE}`, TEXT[k]]); const w = wavSamples(fs.readFileSync(f)).samples; fs.rmSync(f);
    let [a, b] = [0, w.length - 1]; while (a < b && Math.abs(w[a]) < 0.004) a++; while (b > a && Math.abs(w[b]) < 0.004) b--; return w.slice(a, b + 1);
  })()); return spoken.get(key);
}
const QUIET = ['piano:arp', 'bass:held']; const FULL = ['piano:pulse', 'clean:strum', 'strings:held', 'bass:eights', 'drums:rock'];
// Quiet with a voice, the full band with a voice, quiet with a voice, a hole, the full band again, over: 4 s to a line, a rest after it.
export const SONG = { name: 'made', seed: 41, bpm: 120, key: 48, feel: 'live', ends: 'chord', plan: [{ label: 'intro', bars: 4, energy: 0.4, parts: ['piano:arp'] }, { label: 'verse', bars: 8, energy: 0.5, parts: QUIET }, { label: 'chorus', bars: 8, energy: 1, parts: FULL }, { label: 'verse', bars: 8, energy: 0.5, parts: QUIET, stop: 2 }, { label: 'chorus', bars: 8, energy: 1, parts: FULL }, { label: 'end', bars: 4, energy: 0.8, parts: FULL }] };

// Writes the song and tells { file, seconds, lines: [[from_s, to_s]], truth }. sung: the sections with a voice, by number.
export async function makeSung(dir, name, { spec = SONG, sung = [1, 2, 3, 4], voice = 'Samantha', every = 4, db = 0 } = {}) {
  const song = composeSong({ ...spec, name }); const [l, r] = renderSong({ ...song, words: [] }, { rate: RATE }); const mono = l.map((v, i) => (v + r[i]) / 2); const lines = []; let k = 0;
  const level = (x, a, b) => { let q = 0; for (let i = a; i < b && i < x.length; i++) q += x[i] * x[i]; return Math.sqrt(q / Math.max(1, b - a)); }; const all = level(mono, 0, mono.length);
  for (const n of sung) {
    const s = song.truth.sections[n]; for (let t = s.from + 0.5; t + 3.2 < s.to; t += every) {
      const w = await said(dir, k++ % TEXT.length, voice); const at = Math.round(t * RATE); const g = (all / level(w, 0, w.length)) * 10 ** (db / 20); for (let i = 0; i < w.length; i++) mono[at + i] += w[i] * g; lines.push([at / RATE, (at + w.length) / RATE]);
    }
  }
  let most = 0; for (const v of mono) most = Math.max(most, Math.abs(v)); for (let i = 0; i < mono.length; i++) mono[i] *= 0.9 / most;
  const file = path.join(dir, `${name}.wav`); fs.writeFileSync(file, wavOf(mono, RATE)); return { file, seconds: mono.length / RATE, lines, truth: song.truth, samples: mono };
}
