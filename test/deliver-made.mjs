// Made-up films for the film file tests: parts exported as small movies of test patterns and tones,
// made here with ffmpeg, each in a film of its own with one version picked for each part. What cut0
// made is measured here a second way: with ffprobe and ffmpeg called by themselves, never with cut0's
// own reading of it.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { DAEMON, extractorActor } from '../src/store.mjs';
import { startTestDaemon, tmpDir, ownerPost, request, board, boardGet, waitFor } from './helpers.mjs';

const execFileP = promisify(execFile);
export const ff = (args) => execFileP('nice', ['-n', '10', 'ffmpeg', '-nostdin', '-hide_banner', '-loglevel', 'error', '-y', ...args], { maxBuffer: 1 << 28, encoding: 'buffer' });
const num = (rate) => { const [a, b] = String(rate).split('/').map(Number); return a / (b || 1); };

// One exported part. sound: an ffmpeg expression of t for the sound's wave, or null for none.
export async function makePart(file, { frames = 60, rate = 25, size = '320x180', sound = '0.1*sin(2*PI*440*t)', codec = 'h264', hue = 0, colour = 'bt709', vf = [], settings = [], order = 'picture first', tracks = 1, channels = 1 } = {}) {
  const long = frames / num(rate);
  const video = codec === 'prores' ? ['-c:v', 'prores_ks', '-profile:v', '2', '-pix_fmt', 'yuv422p10le', '-vendor', 'apl0']
    : codec === 'hevc' ? ['-c:v', 'libx265', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p10le', '-x265-params', `log-level=error:colorprim=${colour === 'hlg' ? 'bt2020' : 'bt709'}:transfer=${colour === 'hlg' ? 'arib-std-b67' : 'bt709'}:colormatrix=${colour === 'hlg' ? 'bt2020nc' : 'bt709'}`, '-tag:v', 'hvc1']
      : ['-c:v', 'libx264', '-preset', 'ultrafast', '-bf', '2', '-pix_fmt', 'yuv420p'];
  const tags = colour === 'hlg' ? 'setparams=color_primaries=bt2020:color_trc=arib-std-b67:colorspace=bt2020nc' : 'setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709';
  const pcm = path.extname(file) === '.mov';
  await ff(['-f', 'lavfi', '-i', `testsrc2=size=${size}:rate=${rate}:duration=${long + 1}`, ...(sound ? ['-f', 'lavfi', '-i', `aevalsrc=${Array(channels).fill(`'${sound}'`).join('|')}:s=48000:d=${long}`] : []),
    ...(order === 'sound first' && sound ? ['-map', '1:a', '-map', '0:v'] : ['-map', '0:v', ...(sound ? Array(tracks).fill(['-map', '1:a']).flat() : [])]),
    '-vf', [`hue=h=${hue}`, ...vf, codec === 'h264' ? 'format=yuv420p' : 'format=yuv422p10le', tags].join(','), '-frames:v', String(frames), ...video, ...settings, ...(sound ? ['-c:a', pcm ? 'pcm_s16le' : 'aac'] : []), file]);
  return file;
}

// ---------- a film ----------

export async function startFilms(name, opts = {}) {
  const d = await startTestDaemon(name, { fcpWatch: false, claudeCode: false, workFolders: false, ...opts });
  return d;
}
let clips = 0;
const ok = (r, n = 201) => { assert.equal(r.status, n, r.text); return r.json; };
// A film with one part for each entry: { name, seconds, none: no version, ranges }. Each part's version
// plays one made-up clip as long as the part, recorded before its file is made.
export async function makeFilm(d, project, parts) {
  d.store.createProject(DAEMON, { id: project, title: `Film ${project}` });
  const out = [];
  for (const p of parts) {
    ok(await ownerPost(d, 'scene', { project, action: 'add', name: p.name }));
    const scene = d.store.sceneRows(project).find((r) => r.name === p.name).id;
    const clip = `a${String(++clips).padStart(16, 'd')}`;
    d.store.recordAsset(extractorActor('probe', 'ffprobe', 'test'), project, { id: clip, path: `/made-up/${clip}.mov`, type: 'video', probe: { duration: 9000, rate: '25', width: 1920, height: 1080 } });
    const row = { ...p, scene, clip, version: null };
    if (!p.none) row.version = await pickVersion(d, project, row, p.ranges ?? [{ asset: clip, in: 10, out: 10 + p.seconds }]);
    out.push(row);
  }
  return out;
}
export async function pickVersion(d, project, part, ranges) {
  const v = ok(await ownerPost(d, 'version', { project, scene: part.scene, label: `${part.name} ${Math.random().toString(36).slice(2, 7)}`, ranges })).ref;
  const other = ok(await ownerPost(d, 'version', { project, scene: part.scene, label: `${part.name} other ${Math.random().toString(36).slice(2, 7)}`, ranges: [{ asset: part.clip, in: 0, out: 1 }] })).ref;
  ok(await ownerPost(d, 'precedent', { project, kind: 'pick', scene: part.scene, branches: [v, other], pick: v, text: 'this one' }));
  return v;
}
export const act = (d, what, body) => request(`http://127.0.0.1:${d.port}/api/owner/deliver/${what}`, { method: 'POST', body, headers: board(d) });
export const stands = async (d, project) => { const r = await boardGet(d, `/api/board/deliver?project=${project}`); assert.equal(r.status, 200, r.text); return r.json; };
export async function finished(d, project, timeoutMs = 120000) {
  return waitFor(async () => { const v = await stands(d, project); return ['queued', 'being made'].includes(v.status) ? null : v; }, { timeoutMs, everyMs: 50 });
}
export async function makeIt(d, project, body = {}, timeoutMs = 120000) {
  const r = await act(d, 'make', { project, ...body });
  assert.equal(r.status, 202, r.text);
  const v = await finished(d, project, timeoutMs);
  assert.equal(v.status, 'made', JSON.stringify(v.failed ?? v.line));
  return v;
}

// ---------- the second way of looking ----------

export const probe = async (file) => JSON.parse((await execFileP('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file])).stdout);
// A mark of every decoded picture.
export async function pictureMarks(file, vf = null) {
  const { stdout } = await ff(['-i', file, '-map', '0:v:0', ...(vf ? ['-vf', vf] : []), '-fps_mode', 'passthrough', '-f', 'framemd5', '-']);
  return String(stdout).split('\n').filter((l) => l && !l.startsWith('#')).map((l) => l.split(',').at(-1).trim());
}
export async function pictureTimes(file) {
  const { stdout } = await execFileP('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'frame=pts_time', '-of', 'csv=p=0', file], { maxBuffer: 1 << 28 });
  return stdout.split('\n').filter(Boolean).map((l) => Number(l.split(',')[0]));
}
// The sound as numbers, left channel.
export async function wave(file) {
  const { stdout } = await ff(['-i', file, '-map', '0:a:0', '-af', 'pan=mono|c0=c0', '-ar', '48000', '-f', 'f32le', '-']);
  return new Float32Array(stdout.buffer.slice(stdout.byteOffset, stdout.byteOffset + stdout.byteLength - (stdout.byteLength % 4)));
}
// Loudness and true peak by ffmpeg's loudnorm, which measures on its own.
export async function loudness(file) {
  const { stderr } = await execFileP('ffmpeg', ['-nostdin', '-hide_banner', '-i', file, '-map', '0:a:0', '-af', 'loudnorm=print_format=json', '-f', 'null', '-'], { maxBuffer: 1 << 26 });
  const j = JSON.parse(stderr.slice(stderr.lastIndexOf('{'), stderr.lastIndexOf('}') + 1));
  return { lufs: Number(j.input_i), peak: Number(j.input_tp) };
}
export const rms = (x, from, to) => { let s = 0; for (let i = Math.round(from * 48000); i < Math.round(to * 48000); i++) s += x[i] ** 2; return 10 * Math.log10(s / Math.round((to - from) * 48000)); };
// How much of one tone there is in a stretch, as a level.
export function toneAt(x, f, from, to) {
  let [re, im] = [0, 0];
  const [a, b] = [Math.round(from * 48000), Math.round(to * 48000)];
  for (let i = a; i < b; i++) { re += x[i] * Math.cos((2 * Math.PI * f * i) / 48000); im += x[i] * Math.sin((2 * Math.PI * f * i) / 48000); }
  return 20 * Math.log10((2 * Math.hypot(re, im)) / (b - a) + 1e-9);
}
export { tmpDir, fs, path };
