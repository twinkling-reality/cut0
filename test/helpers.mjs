// Shared test helpers: temporary data folders, synthetic media made with ffmpeg (test patterns and
// tones only), a test daemon on a free port, and raw HTTP requests with full control of headers.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileP = promisify(execFile);
export const ROOT = path.dirname(path.dirname(new URL(import.meta.url).pathname));
// One build of the Swift extractor for every test file.
export const BIN_DIR = path.join(os.tmpdir(), 'cut0-test-bin');

export function tmpDir(name) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `cut0-${name}-`));
  fs.chmodSync(dir, 0o700);
  return fs.realpathSync(dir);
}

const ff = (args) => execFileP('nice', ['-n', '10', 'ffmpeg', '-nostdin', '-hide_banner', '-loglevel', 'error', '-y', ...args], { maxBuffer: 1 << 24 });
const pattern = (size, rate, d) => ['-f', 'lavfi', '-i', `testsrc2=size=${size}:rate=${rate}:duration=${d}`];
const tone = (d, f = 997, a = 0.1) => ['-f', 'lavfi', '-i', `aevalsrc=${a}*sin(2*PI*${f}*t):s=48000:d=${d}`];

// Synthetic media, made once per folder. Each entry: [file name, ffmpeg arguments].
export const RECIPES = {
  'tone.wav': [...tone(10), '-c:a', 'pcm_s16le'],
  'clip30.mp4': [...pattern('320x180', 30, 4), ...tone(4, 440), '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', '-movflags', '+faststart'],
  'late.mp4': [...pattern('320x180', 30, 2), '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p'],
  'held.mp4': [...pattern('320x180', 30, 4), '-filter_complex', '[0]split[a][b];[a][b]freezeframes=first=60:last=60:replace=59', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-movflags', '+faststart'],
  'clip25.mov': [...pattern('320x180', 25, 3), ...tone(3), '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'pcm_s16le', '-shortest', '-timecode', '10:00:00:00'],
  'clip2398.mov': [...pattern('320x180', '24000/1001', 3), '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p'],
  'hlg.mov': [...pattern('640x360', 30, 2), '-vf', 'format=yuv420p10le', '-c:v', 'libx265', '-preset', 'ultrafast', '-x265-params', 'log-level=error:colorprim=bt2020:transfer=arib-std-b67:colormatrix=bt2020nc',
    '-color_primaries', 'bt2020', '-color_trc', 'arib-std-b67', '-colorspace', 'bt2020nc', '-tag:v', 'hvc1'],
  'interlaced.mpg': [...pattern('720x480', '60000/1001', 2), ...tone(2), '-vf', 'interlace=scan=tff,setfield=tff', '-c:v', 'mpeg2video', '-b:v', '4M', '-flags', '+ilme+ildct', '-top', '1', '-aspect', '16:9', '-c:a', 'mp2', '-shortest'],
  'still.jpg': [...pattern('640x360', 1, 1), '-frames:v', '1'],
  'big4k.mov': [...pattern('3840x2160', 30, 1), '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p'],
};

export async function makeMedia(dir, names = Object.keys(RECIPES)) {
  fs.mkdirSync(dir, { recursive: true });
  const out = {};
  for (const name of names) {
    const file = path.join(dir, name);
    if (!fs.existsSync(file)) await ff([...RECIPES[name], file]);
    out[name] = file;
  }
  return out;
}

export async function startTestDaemon(name, opts = {}) {
  const { startDaemon } = await import('../src/daemon.mjs');
  const dataDir = opts.dataDir ?? tmpDir(name);
  // Keys of a test daemon sit beside its data folder, never in the owner's Library.
  return startDaemon({ port: 0, dataDir, keyDir: `${dataDir}-keys`, quiet: true, binDir: BIN_DIR, pollMs: 100, ...opts });
}

// One HTTP request with exactly these headers (fetch would add or refuse some).
export function request(url, { method = 'GET', headers = {}, body, raw } = {}) {
  const u = new URL(url);
  const data = raw ?? (body === undefined ? undefined : Buffer.from(JSON.stringify(body)));
  const h = { ...headers };
  if (data !== undefined && !Object.keys(h).some((k) => k.toLowerCase() === 'content-type')) h['content-type'] = 'application/json';
  if (data !== undefined) h['content-length'] = String(data.length);
  return new Promise((resolve, reject) => {
    const req = http.request({ host: u.hostname.replace(/^\[|\]$/g, ''), port: u.port, path: u.pathname + u.search, method, headers: h }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const buf = Buffer.concat(chunks);
        let json = null;
        try { json = JSON.parse(buf.toString('utf8')); } catch { /* not JSON */ }
        resolve({ status: res.statusCode, headers: res.headers, body: buf, text: buf.toString('utf8'), json });
      });
    });
    req.on('error', reject);
    if (data !== undefined) req.write(data);
    req.end();
  });
}

// Requests as the board page in the owner's browser sends them (forged: the same headers without the
// owner's session), and as an agent with a token.
export const forged = (d) => ({ host: `localhost:${d.port}`, origin: d.origin, 'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'cors', 'user-agent': 'test browser' });
export const board = (d) => ({ ...forged(d), 'x-cut0-session': d.ownerSession });
export const boardGet = (d, p, extra = {}) => request(`http://127.0.0.1:${d.port}${p}`, { headers: { ...board(d), ...extra } });
// One owner action as the board sends it: begin, then finish with the events it returned. Answers
// like a single route would: the begin refusal, or finish's reply.
export async function ownerPost(d, what, body, extra = {}) {
  const headers = { ...board(d), ...extra };
  const begin = await request(`http://127.0.0.1:${d.port}/api/owner/begin`, { method: 'POST', body: { ops: [{ ...body, op: what }] }, headers });
  if (begin.status !== 200) return begin;
  return request(`http://127.0.0.1:${d.port}/api/owner/finish`, { method: 'POST', body: { challenge: begin.json.challenge, events: begin.json.events }, headers });
}
export const bearer = (token) => ({ authorization: `Bearer ${token}` });
export async function tool(d, token, name, args = {}) {
  return request(`${d.api}/api/tools/${name}`, { method: 'POST', body: args, headers: bearer(token) });
}
export async function mint(d, lane, scopes) {
  const r = await request(`${d.api}/api/tokens`, { method: 'POST', body: { lane, ...(scopes ? { scopes } : {}) }, headers: bearer(d.leadToken) });
  if (r.status !== 201) throw new Error(`mint ${lane}: ${r.status} ${r.text}`);
  return r.json.token;
}

export async function waitFor(fn, { timeoutMs = 60000, everyMs = 100 } = {}) {
  const t0 = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - t0 > timeoutMs) throw new Error('waitFor timed out');
    await new Promise((r) => setTimeout(r, everyMs));
  }
}

// A seeded random generator, so a failing fuzz run can be replayed.
export function rng(seed) {
  let s = seed >>> 0;
  const next = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { next, int: (n) => Math.floor(next() * n), pick: (a) => a[Math.floor(next() * a.length)], chance: (p) => next() < p };
}

export const probe = async (file) => JSON.parse((await execFileP('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file])).stdout);
