// A made-up film in a folder for the tests of cut0 kit: three parts of plain colours over one song that runs on, each
// shot two seconds. Nothing here is a test.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { tempDir } from './temp-folder.mjs';
import { ROOT } from './helpers.mjs';
import { EDIT_TABLE_COLUMNS } from '../src/edit-table-parse.mjs';
import { initFilmKit } from '../src/kit/init.mjs';
import { setQos } from '../src/media.mjs';

// A test that makes a cut in its own process is held to the few cores a busy Mac leaves for later work, where the command of
// cut0 kit is not: a step of a second took more than eight minutes there. So this runs like the command, on every core that is free.
setQos(null);

export const FPS = 24;
const ff = (...args) => execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', ...args]);
export const COLOURS = ['white', 'gray', 'red', 'green', 'blue', 'yellow'];
export const listOf = (rows) => `${[EDIT_TABLE_COLUMNS.join('\t'), ...rows.map((r) => EDIT_TABLE_COLUMNS.map((c) => r[c] ?? '').join('\t'))].join('\n')}\n`;
export const rowsOf = (file) => { const [head, ...rest] = fs.readFileSync(file, 'utf8').split('\n').filter((l) => l.trim() && !l.startsWith('#')); const c = head.split('\t'); return rest.map((l) => Object.fromEntries(l.split('\t').map((v, i) => [c[i], v]))); };
export const change = (file, fn) => fs.writeFileSync(file, listOf(fn(rowsOf(file))));

// parts: { Opening: ['white', 'gray'], ... }; every part has the song where the one before it stopped.
export function kitFilmFolder(parts = { Opening: ['white', 'gray'], Middle: ['red', 'green'], Ending: ['blue', 'yellow'] }) {
  const dir = tempDir('cut0-kit-film-');
  const at = path.join(dir, 'film');
  initFilmKit(at, { title: 'Made up', fps: String(FPS), parts: Object.keys(parts), width: 320, height: 180 });
  fs.mkdirSync(path.join(at, 'Footage'), { recursive: true });
  for (const c of COLOURS) ff('-f', 'lavfi', '-i', `color=c=${c}:s=320x180:r=${FPS}:d=8`, '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', path.join(at, 'Footage', `${c}.mp4`));
  ff('-f', 'lavfi', '-i', 'sine=frequency=330:duration=60', '-af', 'volume=-6dB', '-ac', '2', path.join(at, 'song.m4a'));
  let s = 0;
  for (const [name, colours] of Object.entries(parts)) {
    const long = colours.length * 2;
    const rows = colours.map((c, i) => ({ kind: 'pic', row: `V${i + 1}`, file: `Footage/${c}.mp4`, src_in: 1, src_out: 3, rec_in: i * 48, rec_out: (i + 1) * 48, lane: 0, trans_out: 'cut', role: 'video', note: `The ${c} one.` }));
    rows.push({ kind: 'snd', row: 'A1', file: 'song.m4a', src_in: s, src_out: s + long, rec_in: 0, rec_out: long * FPS, lane: -1, level_db: 0, role: 'music' });
    fs.writeFileSync(path.join(at, 'film/v1', `${name.toUpperCase()}.tsv`), listOf(rows));
    s += long;
  }
  return at;
}
// Every file of a folder with what it holds, to see that nothing was changed.
export const stamps = (dir) => Object.fromEntries(fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => path.join(e.parentPath ?? e.path, e.name)).sort().map((f) => [path.relative(dir, f), `${fs.statSync(f).size} ${fs.statSync(f).mtimeMs}`]));
export const runKit = (args, env = {}) => { try { return { code: 0, out: execFileSync(process.execPath, [path.join(ROOT, 'bin/cut0.mjs'), 'kit', ...args], { encoding: 'utf8', env: { ...process.env, CUT0_CHOOSER: '0', ...env }, stdio: ['ignore', 'pipe', 'pipe'] }), err: '' }; } catch (e) { return { code: e.status, out: String(e.stdout ?? ''), err: String(e.stderr ?? '') }; } };
// The light of each frame, 0 to 255, and how loud the whole is.
export const light = (file) => [...execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-i', file, '-vf', 'scale=1:1,format=gray', '-f', 'rawvideo', '-'])];
