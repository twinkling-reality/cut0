// Shared test helpers: temporary data folders, synthetic media made with ffmpeg (test patterns and
// tones only), a test daemon on a free port, and raw HTTP requests with full control of headers.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { netFromEnv } from './heavy-net.mjs';

// What goes past the gate of heavy work, written down when asked for (heavy-net.mjs).
netFromEnv();

const execFileP = promisify(execFile);
export const ROOT = path.dirname(path.dirname(new URL(import.meta.url).pathname));
// One build of the Swift extractor for every test file.
export const BIN_DIR = path.join(os.tmpdir(), 'cut0-test-bin');
// No test reaches the person's own Claude Code or their keys, by any road: a stand-in that refuses is the
// first claude on the PATH, here and in every command a test starts with this environment.
process.env.PATH = [path.join(ROOT, 'test', 'fixtures', 'no-agent'), process.env.PATH].filter(Boolean).join(path.delimiter);
for (const k of ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN', 'CLAUDE_CODE_SESSION_ID']) delete process.env[k];
// Stand-ins for the listen capture tool and the separation model (test/fixtures).
export const STUB_CAPTURE = [process.execPath, path.join(ROOT, 'test', 'fixtures', 'stub-capture.mjs')];
// A name lookup that answers every name with a public documentation-free address, so no test asks DNS.
export const PUBLIC_LOOKUP = async () => [{ address: '93.184.215.14', family: 4 }];
// The stand-in browsers, as listen() takes its list of browsers it may open for the owner.
export const STUB_BROWSERS = { 'com.test.player': 'Test Browser', 'com.test.browser': 'Other Browser', 'com.test.untied': 'Untied Browser', 'com.test.absent': 'Absent Browser' };
export const STUB_SEPARATE = [process.execPath, path.join(ROOT, 'test', 'fixtures', 'stub-separate.mjs')];

// A folder of its own for a test, taken away with the keys beside it when the process that asked for it ends.
const tmpDirs = [];
export function tmpDir(name) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), `cut0-${name}-`)));
  fs.chmodSync(dir, 0o700);
  if (!tmpDirs.length) process.once('exit', () => { for (const d of tmpDirs) for (const x of [d, `${d}-keys`]) try { fs.rmSync(x, { recursive: true, force: true }); } catch { /* left for macOS to clear */ } });
  tmpDirs.push(dir);
  return dir;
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
  // Keys of a test daemon sit beside its data folder, never in the owner's Library. The load gate
  // is off unless a test sets loadLimit, and the memory of this Mac is not looked at unless a test hands
  // in a reading (heavy.gate.memory, and pressure for the analysis), so results never depend on how busy the machine is.
  // Its media tools run behind the apps in front and on every core that is free: held to the few cores a busy
  // Mac leaves for later work, one step takes minutes. A test about those levels asks for them: qos: 'tier'.
  // It starts no agent unless the test names a made-up one (agent.command): see src/agent-program.mjs. It keeps no copy of a place of a film
  // (places-kept.mjs) unless the test says how soon: placesMs.
  return startDaemon({ port: 0, dataDir, keyDir: `${dataDir}-keys`, quiet: true, binDir: BIN_DIR, readerMs: null, placesMs: null, pollMs: 100, loadLimit: Infinity, qos: null, pressure: async () => 1, ...opts, heavy: { ...opts.heavy, gate: { memory: async () => ({ level: 100, pressure: 1 }), ...opts.heavy?.gate } } });
}

// One HTTP request with exactly these headers (fetch would add or refuse some).
export function request(url, { method = 'GET', headers = {}, body, raw } = {}, tries = 60) {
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
    // cut0 runs in the test's own process. Where that stood still for longer than an idle connection is kept (a command run and waited
    // for), cut0 closes the connection just as it is taken again. The request did not come in, so it is sent once more, on a new one.
    // And where another program of this Mac has used up its port numbers for new connections, nothing was sent: they come back within a minute.
    req.on('error', (e) => {
      const again = () => request(url, { method, headers, body, raw }, tries - 1).then(resolve, reject);
      if (req.reusedSocket && e.code === 'ECONNRESET') again(); else if (e.code === 'EADDRNOTAVAIL' && tries > 0) setTimeout(again, 1000); else reject(e);
    });
    if (data !== undefined) req.write(data);
    req.end();
  });
}

// A command run as a person at a terminal runs it: script gives it a terminal of its own and writes what
// it said there.
export const atTerminal = (args, { env = process.env, cwd } = {}) => new Promise((resolve) => {
  const p = spawn('/usr/bin/script', ['-q', '/dev/null', ...args], { env, cwd, stdio: ['ignore', 'pipe', 'ignore'] });
  let out = '';
  p.stdout.setEncoding('utf8').on('data', (c) => { out += c; });
  p.on('close', (code) => resolve({ code, out: out.replace(/\r/g, '').replace(/\^D\x08\x08/g, '') }));
});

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
  return request(`${d.api}/api/tools/${name}`, { method: 'POST', body: name === 'relay' ? asTyped(args) : args, headers: bearer(token) });
}
// What the person says in a test is theirs, letter for letter, unless the test says whose it is: as `cut0 call relay` marks what it finds in
// the chat (setup/call.mjs). A call with no mark at all is refused: test/whose-words.test.mjs.
export const asTyped = (args) => (Array.isArray(args?.verdicts) ? { ...args, verdicts: args.verdicts.map((v) => (v && typeof v === 'object' && typeof v.text === 'string' && v.words_kind === undefined ? { ...v, words_kind: 'verbatim' } : v)) } : args);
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

// Set the encoder tag an MP4 carries (moov/udta/meta/ilst/\u00a9too), as a camera writes it; ffmpeg
// always writes its own. The file must have its moov after its media data, as ffmpeg writes it by
// default, so no chunk offset moves.
export function setMp4Encoder(file, text) {
  const buf = fs.readFileSync(file);
  const kids = (start, end) => {
    const out = [];
    for (let i = start; i + 8 <= end;) {
      const size = buf.readUInt32BE(i);
      out.push({ i, size, type: buf.toString('latin1', i + 4, i + 8) });
      if (size < 8) break;
      i += size;
    }
    return out;
  };
  const top = kids(0, buf.length);
  const moov = top.find((b) => b.type === 'moov');
  if (top.findIndex((b) => b.type === 'moov') < top.findIndex((b) => b.type === 'mdat')) throw new Error('moov comes before mdat');
  const udta = kids(moov.i + 8, moov.i + moov.size).find((b) => b.type === 'udta');
  const meta = kids(udta.i + 8, udta.i + udta.size).find((b) => b.type === 'meta');
  const ilst = kids(meta.i + 12, meta.i + meta.size).find((b) => b.type === 'ilst');
  const too = kids(ilst.i + 8, ilst.i + ilst.size).find((b) => b.type === '\u00a9too');
  const data = kids(too.i + 8, too.i + too.size).find((b) => b.type === 'data');
  const value = Buffer.from(text, 'utf8');
  const head = Buffer.alloc(8);
  head.writeUInt32BE(16 + value.length, 0);
  head.write('data', 4, 'latin1');
  const out = Buffer.concat([buf.subarray(0, data.i), head, buf.subarray(data.i + 8, data.i + 16), value, buf.subarray(data.i + data.size)]);
  const delta = 16 + value.length - data.size;
  for (const b of [moov, udta, meta, ilst, too]) out.writeUInt32BE(b.size + delta, b.i);
  fs.writeFileSync(file, out);
}

export const probe = async (file) => JSON.parse((await execFileP('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file])).stdout);

// A JPEG with an EXIF block added after its start marker: make, model, when it was taken (with its
// offset) and a GPS position, as a camera writes them. Little-endian TIFF, IFD0 with pointers to
// the EXIF and GPS IFDs.
export function withExif(jpeg, { make, model, taken, offset, lat, lon, alt }) {
  const entries = { ifd0: [], exif: [], gps: [] };
  const ascii = (s) => Buffer.from(`${s}\0`, 'latin1');
  const rationals = (xs) => Buffer.concat(xs.map((x) => { const b = Buffer.alloc(8); b.writeUInt32LE(Math.round(x * 10000), 0); b.writeUInt32LE(10000, 4); return b; }));
  const dms = (v) => { const a = Math.abs(v); const d = Math.floor(a); const m = Math.floor((a - d) * 60); return [d, m, (a - d - m / 60) * 3600]; };
  entries.ifd0.push([0x010f, 2, ascii(make)], [0x0110, 2, ascii(model)]);
  entries.exif.push([0x9003, 2, ascii(taken)], [0x9011, 2, ascii(offset)]);
  entries.gps.push([0x0001, 2, ascii(lat < 0 ? 'S' : 'N')], [0x0002, 5, rationals(dms(lat))], [0x0003, 2, ascii(lon < 0 ? 'W' : 'E')],
    [0x0004, 5, rationals(dms(lon))], [0x0005, 1, Buffer.from([alt < 0 ? 1 : 0, 0, 0, 0])], [0x0006, 5, rationals([Math.abs(alt)])]);
  const counts = { 1: () => 1, 2: (b) => b.length, 5: (b) => b.length / 8 };
  // Layout: header, IFD0, EXIF IFD, GPS IFD, then the values that do not fit in four bytes.
  const ifdSize = (n) => 2 + n * 12 + 4;
  const sizes = { ifd0: ifdSize(entries.ifd0.length + 2), exif: ifdSize(entries.exif.length), gps: ifdSize(entries.gps.length) };
  const at = { ifd0: 8, exif: 8 + sizes.ifd0, gps: 8 + sizes.ifd0 + sizes.exif };
  let dataAt = at.gps + sizes.gps;
  const data = [];
  const ifd = (list, extra = []) => {
    const all = [...list, ...extra].sort((a, b) => a[0] - b[0]);
    const b = Buffer.alloc(ifdSize(all.length));
    b.writeUInt16LE(all.length, 0);
    all.forEach(([tag, type, value], i) => {
      const o = 2 + i * 12;
      b.writeUInt16LE(tag, o); b.writeUInt16LE(type, o + 2);
      if (type === 4) { b.writeUInt32LE(1, o + 4); b.writeUInt32LE(value, o + 8); return; }
      b.writeUInt32LE(counts[type](value), o + 4);
      if (value.length <= 4) value.copy(b, o + 8);
      else { b.writeUInt32LE(dataAt, o + 8); data.push(value); dataAt += value.length + (value.length % 2); if (value.length % 2) data.push(Buffer.alloc(1)); }
    });
    return b;
  };
  const tiff = Buffer.concat([
    Buffer.from([0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00]),
    ifd(entries.ifd0, [[0x8769, 4, at.exif], [0x8825, 4, at.gps]]), ifd(entries.exif), ifd(entries.gps), ...data,
  ]);
  const body = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff]);
  const app1 = Buffer.alloc(4);
  app1.writeUInt16BE(0xffe1, 0);
  app1.writeUInt16BE(body.length + 2, 2);
  return Buffer.concat([jpeg.subarray(0, 2), app1, body, jpeg.subarray(2)]);
}
