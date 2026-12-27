// A made-up film for the tests of what a change leaves as it was: moving pictures, no two alike, a song with beats that goes on over
// three parts, and a voice over it. Its lists are written as another program writes them. Nothing here is a test.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { tempDir } from './temp-folder.mjs';
import { listOf, rowsOf } from './kit-film.mjs';
import { initFilmKit } from '../src/kit/init.mjs';
import { DAEMON, extractorActor, openStore } from '../src/store.mjs';

export const FPS = 24;
const ff = (...args) => execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', ...args]);
export const PARTS = { Out: ['c1', 'c2', 'c3', 'c4'], There: ['c5', 'c6', 'c7', 'c8'], Back: ['c1', 'c3', 'c5', 'c7'] };
// clips c1 to c8, c4 being one that hardly moves; the song sweeps, so that no two seconds of it are alike.
function footage(at) {
  for (let i = 1; i <= 8; i++) {
    const move = i === 4 ? 'drawbox=x=100:y=60:w=80:h=50:color=white:t=fill' : `drawbox=x='mod(${40 * i}+${40 + 9 * i}*t\\,300)':y=${20 + 12 * i}:w=${24 + 3 * i}:h=36:color=white:t=fill,drawbox=x=${20 * i}:y='70+50*sin(${i % 3 ? 2 : 3}*t)':w=26:h=${10 + 5 * i}:color=black:t=fill`;
    ff('-f', 'lavfi', '-i', `gradients=s=320x180:r=${FPS}:d=8:seed=${i}:nb_colors=${2 + (i % 4)}:speed=${i === 4 ? 0.00001 : 0.02}`, '-f', 'lavfi', '-i', `anoisesrc=color=brown:seed=${i}:amplitude=0.3:r=48000:d=8`, '-vf', `${move},format=yuv420p`, '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', '-ac', '2', '-shortest', path.join(at, 'Footage', `c${i}.mp4`));
  }
  ff('-f', 'lavfi', '-i', "aevalsrc='0.22*sin(2*PI*(200*t+3*t*t))+0.3*exp(-14*mod(t,0.5))*sin(2*PI*70*t)|0.2*sin(2*PI*(300*t+2*t*t))+0.3*exp(-14*mod(t,0.5))*sin(2*PI*70*t)':s=48000:d=60", '-c:a', 'aac', '-b:a', '192k', path.join(at, 'song.m4a'));
  ff('-f', 'lavfi', '-i', "aevalsrc='0.5*sin(2*PI*180*t)*(0.5+0.5*sin(2*PI*4*t))+0.2*sin(2*PI*(500+80*sin(9*t))*t)':s=48000:d=6", path.join(at, 'voice.wav'));
}
// Shots of two seconds, each from a second of its clip of its own; the song under all of it; the voice in the middle part.
export function movingFilm(parts = PARTS) {
  const at = path.join(tempDir('cut0-two-cuts-'), 'film'); initFilmKit(at, { title: 'Made up', fps: String(FPS), parts: Object.keys(parts), width: 320, height: 180 }); fs.mkdirSync(path.join(at, 'Footage'), { recursive: true }); footage(at); let s = 1;
  for (const [n, [name, clips]] of Object.entries(parts).entries()) {
    const long = clips.length * 2; const rows = clips.map((c, i) => ({ kind: 'pic', row: `V${i + 1}`, file: `Footage/${c}.mp4`, src_in: 1 + n, src_out: 3 + n, rec_in: i * 48, rec_out: (i + 1) * 48, lane: 0, level_db: 'mute', trans_out: 'cut', role: 'video', note: `${c}` }));
    rows.push({ kind: 'snd', row: 'M1', file: 'song.m4a', src_in: s, src_out: s + long, rec_in: 0, rec_out: long * FPS, lane: -1, level_db: -4, keys: name === 'There' ? '40:0;48:-8;120:-8;130:0' : '', role: 'music' });
    if (name === 'There') rows.push({ kind: 'snd', row: 'A1', file: 'voice.wav', src_in: 0.5, src_out: 3.5, rec_in: 50, rec_out: 122, lane: 1, level_db: 0, fade_in: 2, fade_out: 2, role: 'dialogue' });
    fs.writeFileSync(tableOf(at, name), listOf(rows)); s += long;
  }
  return at;
}
// What cut0 knows of that film once it was read: how sharp and how light every half second of a clip is (c6 is soft in its first four seconds, in c2 the
// light goes on at 5.75 s), who is seen (Ann in c1, c2 and c5, somebody else in c3, c6 and c7, all through), the beats of the song, half a second each, and what the voice says: two lines, 0.5 to 1.9 s and 2 to 3.4 s.
export const P = 'made'; export const idOf = (n) => `a${String(n).padStart(16, '0')}`; export const SAID = ['We went out before the rain', 'and nobody came back dry'];
export function knownOf(at) {
  const store = openStore(path.join(at, '..', 'cut0.db')); store.createProject(DAEMON, { id: P, title: 'Made up' }); const note = (tool, asset, items) => store.observe(store.startRun(extractorActor(tool, 'made', 'test'), P, { asset }), items.map((x) => ({ about: { asset }, ...x })));
  const add = (n, file, type, probe) => { store.recordAsset(extractorActor('probe', 'made', 'test'), P, { id: idOf(n), path: path.join(at, file), type, probe }); return idOf(n); }; const loud = (id, s) => note('loudness', id, [{ name: 'loudness.summary', value: { integrated: -20, lra: 4, true_peak: -4 } }, { name: 'loudness.momentary', value: { t0: 0.1, step: 0.1, unit: 'LUFS', values: Array(s * 10).fill(-20) } }]);
  for (let i = 1; i <= 8; i++) { const id = add(i, `Footage/c${i}.mp4`, 'video', { duration: 8, width: 320, height: 180, rate: String(FPS), fps: FPS, audio: 'aac' }); loud(id, 8); note('vision', id, [{ name: 'vision.frames', value: { frames: Array.from({ length: 16 }, (_, k) => ({ t: k / 2 + 0.25, faces: 0, people: 0, quality: { sharpness: i === 6 && k < 8 ? 6 : 40, luma_mean: i === 2 && k > 10 ? 150 : 70 } })) } }]); }
  const owner = (op, input) => { const b = store.ownerBegin([{ op, project: P, ...input }], null); return store.ownerFinish({ challenge: b.challenge, events: b.events }); }; owner('setting', { name: 'vision.faces', value: true }); const box = [0.3, 0.2, 0.2, 0.3];
  for (const [who, clips] of [[1, [1, 2, 5]], [4, [3, 6, 7]]]) for (const c of clips) note('vision', idOf(c), [{ name: 'vision.faces', value: { frames: Array.from({ length: 16 }, (_, k) => ({ t: k / 2, faces: [{ print: Array.from({ length: 8 }, (_, i) => (i === who ? 1 : 0) + 0.02 * Math.sin(k + i)), box }] })) } }]);
  owner('name_person', { person: 'person-1', name: 'Ann', face: { asset: idOf(1), t: 0, box } });
  const song = add(20, 'song.m4a', 'audio', { duration: 60, audio: 'aac' }); loud(song, 60); note('music', song, [{ name: 'music.tempo', value: { bpm: 120, confidence: 0.9, meter: 4, curve: [[0, 120]], no_beat: null } }, { name: 'music.beats', value: { beats: Array.from({ length: 118 }, (_, i) => i / 2), downbeats: Array.from({ length: 29 }, (_, i) => i * 2), meter: 4 } }]);
  const voice = add(30, 'voice.wav', 'audio', { duration: 6, audio: 'pcm_s16le' }); loud(voice, 6); note('speech', voice, SAID.map((text, i) => { const a = 0.5 + i * 1.5; const w = text.split(' '); const d = 1.4 / w.length; return { name: 'speech.text', class: 'P', about: { asset: voice, in: String(a), out: String(a + 1.4) }, value: { text, words: w.map((x, k) => [a + k * d, a + (k + 0.9) * d, x]) } }; }));
  for (const name of ['share.speech', 'share.private']) store.ownerSetting({ project: P, name, value: true }); return store;
}
export const tableOf = (at, part) => path.join(at, 'film/v1', `${part.toUpperCase()}.tsv`);
// Changes rows of a part's list: fn gets the rows and gives them back, or changes one named row.
export const edit = (at, part, fn) => fs.writeFileSync(tableOf(at, part), listOf(fn(rowsOf(tableOf(at, part)))));
export const row = (at, part, id, fn) => edit(at, part, (rows) => rows.map((r) => (r.row === id ? { ...r, ...fn(r) } : r)));
