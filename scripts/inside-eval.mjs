#!/usr/bin/env node
// How well cut0 finds which clips a made piece of a film was made of (src/inside-picture.mjs, src/inside-sound.mjs), measured
// on made-up clips and on renders of them, so that what is inside is known to the frame: plain, graded, cropped, pushed in on,
// upright, slowed down, words laid over, joined, dissolved, under a song, cleaned, at another pitch, two voices at once. The
// near misses are renders of a clip that is not there, some with another take from the same spot, the same words said again,
// another microphone of the same moment, or the song of the film out of a speaker in a clip. No footage is used.
//
//   node scripts/inside-eval.mjs sound|pictures [--dir <kept between runs>] [--part 0/8] [--only "speed"] [--all]
//
// seconds: how many are inside. found: told as sure, at the right time. unsure: told as not sure. wrong, wrong unsure: seconds told
// that are not inside, or are there at another time. The clips are made once for each --dir: with one, parts of the run are short.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createExtractor } from '../src/extract.mjs';
import { readPrints } from '../src/frame-lookup.mjs';
import { PRINT_EVERY_S, findInPicture, packed, thinOf } from '../src/inside-picture.mjs';
import { RATE, findInSound, printOf, waveOf } from '../src/inside-sound.mjs';
import { setQos } from '../src/media.mjs';
import { roomOf } from '../test/copy-made.mjs';
import { CAMERA, mulberry, place, walkers, writeClip } from '../test/cut-clips-made.mjs';

const args = process.argv.slice(2); const opt = (k, d) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : d; }; const what = args[0];
const [part, parts] = opt('part', '0/1').split('/').map(Number); const only = opt('only', null) && new RegExp(opt('only')); const kept = opt('dir', null);
if (!['sound', 'pictures'].includes(what) || !(part >= 0 && part < parts)) { console.error('usage: node scripts/inside-eval.mjs sound|pictures [--dir folder] [--part 0/8] [--only "speed"] [--all]'); process.exit(2); }
setQos(null); // somebody waits for this
const dir = path.resolve(kept ?? fs.mkdtempSync(path.join(os.tmpdir(), 'cut0-inside-eval-'))); fs.mkdirSync(dir, { recursive: true });
const ff = (...a) => execFileSync('ffmpeg', ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', ...a]); const cut = (file, a, b) => ['-ss', String(a), '-t', String(b - a), '-i', file];
const cases = []; // { kind, name, file, make, truth: [[clip, from_s, to_s, in_s, speed]], without }
const add = (kind, name, ending, make, truth, without = null) => cases.push({ kind, name, file: path.join(dir, `made ${kind} ${name}.${ending}`.replaceAll(' ', '-')), make, truth, without });
const ours = (c, i) => i % parts === part && (!only || only.test(`${c.kind} ${c.name}`)); const madeOnce = (file, make) => { if (!fs.existsSync(file)) { const ext = path.extname(file); const half = `${file.slice(0, -ext.length)}.part${ext}`; make(half); fs.renameSync(half, file); } };

// ---------- sounds ----------

async function sounds() {
  const HZ = 24000; const S = 12; const at = (n) => path.join(dir, `${n}.m4a`);
  const write = (name, wave) => madeOnce(at(name), (f) => { const w = wave(); const raw = `${f}.f32`; fs.writeFileSync(raw, Buffer.from(w.buffer, w.byteOffset, w.byteLength)); ff('-f', 'f32le', '-ar', String(HZ), '-ac', '1', '-i', raw, '-c:a', 'aac', '-b:a', '128k', f); fs.rmSync(raw); });
  // A microphone in a room: what comes straight, its echoes, and a noise of its own.
  const mic = (w, seed) => { const r = mulberry(seed); const echo = [[0, 0.5], ...Array.from({ length: 60 }, () => [Math.floor(20 + r() * 4000), (r() - 0.5) * 0.5])].map(([d, g]) => [d, g * Math.exp(-d / 1500)]); const o = new Float32Array(w.length); for (const [d, g] of echo) for (let i = d; i < w.length; i++) o[i] += g * w[i - d]; return o.map((v) => v + (r() - 0.5) * 0.02); };
  const room = (take, words = take) => roomOf({ take, words, seconds: S, sound: 'room', tempo: 1 }); const song = (i) => roomOf({ take: i, words: i, seconds: 40, sound: 'music', tempo: 1 });
  const names = [];
  for (let i = 0; i < 40; i++) { write(`c${i}`, () => mic(room(i), i + 900)); names.push(`c${i}`); }
  for (const i of [0, 2, 4, 6, 8, 10]) { write(`other-mic-${i}`, () => mic(room(i), i + 300)); names.push(`other-mic-${i}`); write(`third-mic-${i}`, () => mic(room(i), i + 7000)); }
  for (const i of [1, 3, 5, 7, 9, 11]) { write(`again-${i}`, () => mic(room(i + 500, i), i + 400)); names.push(`again-${i}`); }
  for (let i = 0; i < 4; i++) { write(`song-${i}`, () => song(i)); write(`radio-${i}`, () => mic(song(i).slice(HZ * 3, HZ * (3 + S)), i + 40)); names.push(`radio-${i}`); write(`gone-${i}`, () => room(i + 800)); }
  const wav = (kind, name, make, truth) => add(kind, name, 'wav', (f) => ff(...make, '-ar', '48000', f), truth);
  for (const i of [0, 1, 6, 7]) {
    const c = `c${i}`; wav('gain', i, [...cut(at(c), 1.3, 4.3), '-af', 'volume=-9dB'], [[c, 0, 3, 1.3, 1]]); wav('short', i, [...cut(at(c), 1.5, 2.6), '-af', 'volume=4dB'], [[c, 0, 1.1, 1.5, 1]]);
    wav('eq and compressor', i, [...cut(at(c), 0.8, 4), '-af', 'highpass=f=120,equalizer=f=3000:t=q:w=1:g=6,acompressor=threshold=-24dB:ratio=4'], [[c, 0, 3.2, 0.8, 1]]); wav('denoised', i, [...cut(at(c), 0.8, 4), '-af', 'afftdn=nr=20:nf=-35'], [[c, 0, 3.2, 0.8, 1]]);
    for (const db of [-12, -6, 0]) wav(`song at ${db} dB`, i, [...cut(at(c), 1, 4.5), ...cut(at(`song-${i % 4}`), 20, 23.5), '-filter_complex', `[0:a]loudnorm=I=-18[v];[1:a]loudnorm=I=${-18 + db}[m];[v][m]amix=inputs=2:normalize=0`], [[c, 0, 3.5, 1, 1]]);
    wav('joined', i, [...cut(at(c), 1, 2.8), ...cut(at(`c${i + 10}`), 1.2, 3), ...cut(at(`c${i + 21}`), 2, 3.4), '-filter_complex', '[0:a][1:a]acrossfade=d=0.1[x];[x][2:a]acrossfade=d=0.1'], [[c, 0, 1.75, 1, 1], [`c${i + 10}`, 1.75, 3.45, 1.25, 1], [`c${i + 21}`, 3.45, 4.8, 2.05, 1]]);
    for (const v of [0.8, 0.9, 1.1, 1.25]) wav(`speed ${v}`, i, [...cut(at(c), 0.8, 4.8), '-af', `atempo=${v}`], [[c, 0, 4 / v, 0.8, v]]);
    for (const v of [0.8, 1.25]) wav(`speed and pitch ${v}`, i, [...cut(at(c), 0.8, 4.8), '-af', `asetrate=${HZ * v},aresample=48000`], [[c, 0, 4 / v, 0.8, v]]);
    wav('two at once', i, [...cut(at(c), 1, 4), ...cut(at(`c${i + 12}`), 1.5, 4.5), '-filter_complex', '[0:a][1:a]amix=inputs=2:normalize=0'], [[c, 0, 3, 1, 1], [`c${i + 12}`, 0, 3, 1.5, 1]]);
  }
  for (const i of [0, 1, 2, 3]) { wav('not there', i, cut(at(`gone-${i}`), 1, 4), []); wav('not there, under a song', i, [...cut(at(`gone-${i}`), 1, 4), ...cut(at(`song-${i}`), 5, 8), '-filter_complex', 'amix=inputs=2'], []); wav('its song on a radio', i, cut(at(`song-${i}`), 5, 9), []); }
  for (const i of [0, 2, 4, 6]) wav('only other microphones there', i, cut(at(`third-mic-${i}`), 1, 4), []);
  const waves = new Map(); const clips = []; for (const id of names) { const w = await waveOf(at(id)); waves.set(id, w); clips.push({ id, print: printOf(w) }); }
  const waveAt = async (id, a, b) => { const from = Math.max(0, Math.round(a * RATE)); return { from_s: from / RATE, wave: waves.get(id).subarray(from, Math.round(b * RATE)) }; };
  return async (c) => findInSound(await waveOf(c.file), clips, waveAt);
}

// ---------- pictures ----------

async function pictures() {
  const extractor = createExtractor({ workDir: path.join(dir, 'work') }); const at = (n) => path.join(dir, `${n}.mp4`); const R = 25; const S = 8; const names = [];
  for (let i = 0; i < 24; i++) for (const take of i % 2 ? [0] : [0, 1]) { // every other scene has a second take from the same spot
    const id = `v${i}${take ? 'b' : ''}`; names.push(id); if (fs.existsSync(`${at(id)}.fp`)) continue;
    const camera = i % 4 === 3 ? CAMERA.pan({ x: 0.3 + take * 0.03, vx: 0.045 - take * 0.01, sees: 0.5 }) : i % 8 === 6 ? CAMERA.still({ x: 0.5, y: 0.5, sees: 0.6 }) : CAMERA.hand({ x: 0.45 + take * 0.01, seed: i * 10 + take, shake: 0.02, sees: 0.55, vx: 0.005 });
    await writeClip(at(id), { rate: R, size: [384, 216], noise: 3, shots: [{ place: place(i + 1, ['land', 'street', 'room', 'water'][i % 4], { palette: i }), camera, frames: S * R, people: walkers(i * 7 + take * 3, 1 + i % 3) }] }); await extractor.prints(at(id), { every: 1, tolerance: 0.5, bands: true, out: `${at(id)}.fp` });
  }
  const movie = (kind, name, make, truth, without) => add(kind, name, 'mp4', (f) => ff(...make, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', '-r', '25', '-an', f), truth, without); const grade = 'eq=contrast=1.35:brightness=0.06:saturation=0.5,curves=preset=vintage';
  for (const id of ['v0', 'v2', 'v3', 'v6', 'v9', 'v10']) {
    const one = (kind, a, b, vf, speed = 1) => movie(kind, id, [...cut(at(id), a, b), ...(vf ? ['-vf', vf] : [])], [[id, 0, (b - a) / speed, a, speed]]);
    one('plain', 2, 4); one('graded', 2, 4, grade); one('cropped 1.3, graded', 3, 5, `crop=iw/1.3:ih/1.3:iw*0.15:ih*0.05,scale=640:360,${grade}`); one('cropped 1.8', 3, 5, 'crop=iw/1.8:ih/1.8:iw*0.3:ih*0.3,scale=640:360'); for (const v of [0.5, 0.8, 1.5]) one(`speed ${v}`, 2, 2 + 2 * v, `setpts=PTS/${v}`, v);
    one('push in', 2, 4, "scale=1280:720,zoompan=z='1+0.006*on':x='iw/2-iw/zoom/2':y='ih/2-ih/zoom/2':d=1:s=640x360:fps=25"); one('upright', 2, 4, 'crop=ih*9/16:ih:iw*0.35:0,scale=360:640'); one('bars and words', 2, 4, 'pad=iw:ih*1.3:0:oh*0.115:black,drawbox=x=iw*0.3:y=ih*0.7:w=iw*0.4:h=ih*0.08:color=white:t=fill'); one('short', 5, 5.6);
  }
  for (const [a, b, c] of [['v0', 'v7', 'v11'], ['v8', 'v13', 'v2'], ['v12', 'v3', 'v17']]) {
    movie('joined', a, [...cut(at(a), 1, 2.2), ...cut(at(b), 2, 3), ...cut(at(c), 4, 5.5), '-filter_complex', '[0:v][1:v][2:v]concat=n=3:v=1'], [[a, 0, 1.2, 1, 1], [b, 1.2, 2.2, 2, 1], [c, 2.2, 3.7, 4, 1]]);
    movie('dissolved, graded', a, [...cut(at(a), 1, 3), ...cut(at(b), 2, 4), '-filter_complex', `[0:v]settb=1/25[p];[1:v]settb=1/25[q];[p][q]xfade=duration=0.4:offset=1.6,${grade}`], [[a, 0, 1.8, 1, 1], [b, 1.8, 3.6, 2.2, 1]]);
  }
  for (const id of ['v1', 'v4', 'v5']) { movie('not there', id, cut(at(id), 2, 4), [], id); movie('not there, graded crop', id, [...cut(at(id), 2, 4), '-vf', `crop=iw/1.3:ih/1.3:iw*0.1:ih*0.1,scale=640:360,${grade}`], [], id); }
  for (const id of ['v0', 'v2', 'v6', 'v10', 'v14']) movie('only another take there', id, [...cut(at(id), 2, 4), '-vf', 'eq=contrast=1.2'], [], id);
  const all = names.map((id) => packed(id, readPrints(`${at(id)}.fp`)));
  // Each clip is read once and what is asked for is cut from that: here only the finding is measured (test/inside-found.test.mjs reads files).
  const whole = new Map(); const part_ = async (id, from, lasts, tall, rate) => {
    const key = `${id} ${tall} ${rate}`; if (!whole.has(key)) whole.set(key, await thinOf(at(id), { tall, rate })); const w = whole.get(key); const a = Math.max(0, Math.round(from * rate)); return { ...w, from_s: a / rate, frames: w.frames.slice(a, a + Math.ceil(lasts * rate)) };
  };
  return async (c) => {
    if (!fs.existsSync(`${c.file}.fp`)) await extractor.prints(c.file, { every: PRINT_EVERY_S, tolerance: 0.04, bands: true, out: `${c.file}.fp` }); const [w, h] = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', c.file]).toString().trim().split(',').map(Number);
    return findInPicture(await thinOf(c.file, { shape: w / h }), readPrints(`${c.file}.fp`).entries, all.filter((x) => x.id !== c.without), part_);
  };
}

// ---------- what came out ----------

try {
  const find = await (what === 'sound' ? sounds : pictures)(); const by = new Map(); let took = 0; let n = 0; const near = what === 'sound' ? 0.25 : 0.2;
  for (const [i, c] of cases.entries()) {
    if (!ours(c, i)) continue; madeOnce(c.file, c.make); const t = performance.now(); const got = await find(c); took += performance.now() - t; n++;
    const s = by.get(c.kind) ?? { n: 0, seconds: 0, found: 0, unsure: 0, wrong: 0, wrong_unsure: 0 }; by.set(c.kind, s); s.n++; for (const [, a, b] of c.truth) s.seconds += b - a;
    for (const g of got) {
      const right = c.truth.filter(([id, a, , at, v]) => g.clip === id && Math.abs(g.in_s - (g.from_s - a) * v - at) < near && Math.abs(g.speed / v - 1) < 0.1).reduce((x, [, a, b]) => x + Math.max(0, Math.min(g.to_s, b) - Math.max(g.from_s, a)), 0); const over = g.to_s - g.from_s - right;
      s[g.sure ? 'found' : 'unsure'] += right; s[g.sure ? 'wrong' : 'wrong_unsure'] += over; if (args.includes('--all') || over > 0.2) console.log(`${over > 0.2 ? 'off' : 'ok '} ${c.kind} ${c.name}: ${g.clip} ${g.in_s.toFixed(2)} to ${g.out_s.toFixed(2)} at ${g.from_s.toFixed(2)} to ${g.to_s.toFixed(2)}, speed ${g.speed.toFixed(2)}, ${g.sure ? 'sure' : 'unsure'}`);
    }
  }
  console.log(`${'what'.padEnd(30)} pieces seconds  found unsure  wrong wrong unsure`); const all = { n: 0, seconds: 0, found: 0, unsure: 0, wrong: 0, wrong_unsure: 0 };
  const line = (k, s) => console.log(k.padEnd(30), String(s.n).padStart(6), ...['seconds', 'found', 'unsure', 'wrong'].map((x, i) => s[x].toFixed(1).padStart([7, 6, 6, 6][i])), s.wrong_unsure.toFixed(1).padStart(12)); for (const [k, s] of by) { line(k, s); for (const x of Object.keys(all)) all[x] += s[x]; }
  line('all', all); console.log(`${n} looked into, ${(took / Math.max(1, n) / 1000).toFixed(1)} s each.`);
} finally { if (!kept) fs.rmSync(dir, { recursive: true, force: true }); }
