// The media tools as cut0 runs them: behind the apps in front, in the job they work for, on files that cut0 opened itself, and told
// apart when a tool is missing, when it is broken and when the file is at fault. What is made with them is in media.mjs, which gives
// all of this on. Sources are only ever read.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { pipeline as pipelineP } from 'node:stream/promises';
import { AsyncLocalStorage } from 'node:async_hooks';
import { READ_NOFOLLOW_FLAGS } from './io-safe.mjs';
import { adopt } from './heavy/job.mjs';
import { HEAD_BYTES, imageTypeOf } from './image-type.mjs';

export const VIDEO_EXT = new Set(['.mov', '.mp4', '.m4v', '.mpg', '.mpeg', '.mts', '.m2ts', '.mxf', '.avi', '.mkv', '.webm', '.3gp']);
export const STILL_EXT = new Set(['.jpg', '.jpeg', '.png', '.heic', '.heif', '.tif', '.tiff', '.dng', '.webp', '.gif', '.avif']);
export const AUDIO_EXT = new Set(['.wav', '.aif', '.aiff', '.mp3', '.m4a', '.flac', '.caf', '.aac', '.ogg', '.opus']);

// The media tools run niced and, on macOS, under a QoS clamp. Work the owner waits to see (proxies,
// board media) runs at utility; analysis runs at background, which keeps it on the efficiency
// cores and throttles its disk reads when the owner's apps need the Mac. On a Mac that is busy both
// get few of the cores, even of those that are free: long work somebody waits for runs at "nice", on
// every core that is free and behind the apps in front. Each job sets its level
// with withQos; setQos sets one level for every job ("background", "utility" or null for none),
// or "tier" (the default) to leave it to each job. niced() is the command prefix now.
const TASKPOLICY = '/usr/sbin/taskpolicy';
const HAS_TASKPOLICY = fs.existsSync(TASKPOLICY);
// Work the owner is looking at now (a scene's first frame, the preview of the scene in focus) runs
// at "owner": no clamp and no nice, whatever setQos set, since the owner waits on it.
const QOS = ['background', 'utility'];
const JOB_LEVELS = [...QOS, 'nice', 'owner'];
const jobQos = new AsyncLocalStorage();
let qosAll;
export function setQos(level = 'tier') {
  if (level !== null && level !== 'tier' && !QOS.includes(level)) throw new Error(`QoS is "tier", "background", "utility" or null, not ${level}`);
  qosAll = level === 'tier' ? undefined : level;
  return niced();
}
export function withQos(level, fn) {
  if (!JOB_LEVELS.includes(level)) throw new Error(`QoS is one of ${JOB_LEVELS.join(', ')}, not ${level}`);
  return jobQos.run(level, fn);
}
export const qosNow = () => {
  const job = jobQos.getStore();
  return job === 'owner' ? 'owner' : qosAll !== undefined ? qosAll : job ?? 'background';
};
export function niced() {
  const level = qosNow();
  if (level === 'owner') return [];
  return [...(QOS.includes(level) && HAS_TASKPOLICY ? [TASKPOLICY, '-c', level] : []), 'nice', '-n', '10'];
}
// Spawn a media tool under niced(): [command, args].
export const nicedCmd = (cmd, args) => {
  const prefix = niced();
  return prefix.length ? [prefix[0], [...prefix.slice(1), cmd, ...args]] : [cmd, args];
};

// ffprobe and ffmpeg read only local files in these containers: no playlists, no network, no
// concat lists and no image sequences, so a file inside a root cannot make them read anything
// outside it. A still is read by its bytes (the image pipe formats), never by its name.
export const FORMATS = 'mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,mpegts,mpeg,mxf,avi,wav,w64,aiff,caf,mp3,flac,aac,ogg,jpeg_pipe,png_pipe,webp_pipe,tiff_pipe,gif,gif_pipe';
const SAFE_INPUT = ['-protocol_whitelist', 'file', '-format_whitelist', FORMATS];
const READ = READ_NOFOLLOW_FLAGS;

// One local file as an input of ffmpeg or ffprobe: the allowlists, then -i and the file. run() and
// ffmpeg() open the file themselves and give the tool the open file as /dev/fd/N, so the tool reads
// the bytes of that file and never reads its name (as an image sequence, a pattern or a protocol).
class Input { constructor(file) { this.file = file; } }
export const inputOf = (file) => [...SAFE_INPUT, '-i', new Input(file)];
// Several local files read one after the other as one input of ffmpeg: [{ file, lines }], lines being
// what its list says of each (inpoint, duration). ffmpeg gets the list and every file already open,
// so it reads no name; and a file that is itself a list is refused, as it is by inputOf().
class Listed { constructor(items) { this.items = items; } }
export const inputList = (items) => ['-protocol_whitelist', 'file', '-format_whitelist', `concat,${FORMATS}`, '-f', 'concat', '-safe', '0', '-i', new Listed(items)];

// Inside withReadCheck({ pathOf, roots }, fn) (ingest runs each job so), every file opened to read
// must be, by the path the kernel gives its open descriptor (pathOf(fd, stat)), at the very path it
// was opened by or inside roots() (openedInside()): a folder on the way swapped for a link is
// caught, whenever the swap.
const reading = new AsyncLocalStorage();
const PATH_ASKED = 3;
export const withReadCheck = (check, fn) => reading.run(check, fn);
const jobSignal = new AsyncLocalStorage();
export const withJobSignal = (signal, fn) => jobSignal.run(signal, fn);
export const jobSignalNow = () => jobSignal.getStore();
export function killOnAbort(child, sig, onAbort) {
  if (!sig) return () => {};
  let fallback = null;
  const hit = () => {
    try { child.kill('SIGTERM'); } catch { /* gone */ }
    fallback = setTimeout(() => { try { child.kill('SIGKILL'); } catch { /* gone */ } }, 500);
    fallback.unref();
    onAbort?.();
  };
  if (sig.aborted) hit();
  else sig.addEventListener('abort', hit, { once: true });
  return () => {
    if (fallback) clearTimeout(fallback);
    sig.removeEventListener('abort', hit);
  };
}

// A path as its volume stores it: links resolved, in the stored case and Unicode form (realpath(3),
// which fs.promises.realpath runs); null for a path that is not there.
const canonical = (p) => (typeof p === 'string' && p ? fsp.realpath(p).catch(() => null) : Promise.resolve(null));
// Whether a file opened by a name (st its stat) is inside roots: by the kernel's path of its
// descriptor (at), it and the roots compared canonical; or, for a file with more than one link (the
// kernel may name any of them), by the name itself, when the name is that file (no link at its end)
// and its folder, canonical, is inside the roots.
export async function openedInside(at, st, file, roots) {
  const real = await canonical(at);
  const within = (await Promise.all(roots.map(canonical))).filter(Boolean);
  if (real && inside(real, within)) return true;
  if (st.nlink < 2) return false;
  const named = await fsp.lstat(file).catch(() => null);
  const folder = await canonical(path.dirname(file));
  return !!named && !!folder && named.dev === st.dev && named.ino === st.ino && inside(folder, within);
}

// Open a file to read: no link followed at its end, no waiting on a pipe, a regular file only, and
// the one its name points at now (the same device and inode).
export async function openToRead(file) {
  if (typeof file !== 'string' || !file) throw new Error('no file to read');
  await wanted([file]);
  const fh = await fsp.open(file, READ);
  try {
    const st = await fh.stat();
    const named = await fsp.stat(file);
    if (!st.isFile() || named.dev !== st.dev || named.ino !== st.ino) throw new Error('not a plain file where it was named: it is not read');
    const check = reading.getStore();
    if (check) {
      // A Mac that stands still for a moment gives no answer in time. It is asked again before the file is given up: a folder is
      // gone through once, so a clip left out then is out of the film.
      let at = null; for (let i = 0; !at && i < PATH_ASKED && !jobSignal.getStore()?.aborted; i++) at = await check.pathOf(fh.fd, st);
      if (!at) throw new Error('cut0 could not check where the file opened is: it is not read');
      if (at !== file && !(await openedInside(at, st, file, check.roots()))) throw new Error('the file opened is not inside the folders cut0 reads: it is not read');
    }
    return fh;
  } catch (e) {
    await fh.close().catch(() => {});
    throw e;
  }
}
// Folders of files that go while nobody uses them and can be made again (the playback copies, space.mjs): the folder,
// and what is told that one of its files is wanted now. It resolves once the file is there.
const comesBack = new Map();
export const makesAgain = (dir, want) => { comesBack.set(dir, want); return () => { if (comesBack.get(dir) === want) comesBack.delete(dir); }; };
export const isMadeAgain = (file) => comesBack.has(path.dirname(file));
// These files are read now. One that cannot be made again is found out by whoever opens it.
export const wanted = (files) => Promise.allSettled([...new Set(files)].map((f) => comesBack.get(path.dirname(f))?.(f)));
// A few lines of text as an open file with no name left on the disk, its offset at the start.
async function unnamed(text) {
  const file = path.join(os.tmpdir(), `cut0-list-${process.pid}-${crypto.randomBytes(8).toString('hex')}`);
  const fh = await fsp.open(file, 'wx+', 0o600);
  try {
    await fsp.unlink(file);
    await fh.write(Buffer.from(text), 0, Buffer.byteLength(text), 0);
    return fh;
  } catch (e) { await fh.close().catch(() => {}); throw e; }
}
// The inputs of a command opened, one open per input (opening /dev/fd/N shares the offset of N, so
// two inputs never share one): the arguments with /dev/fd/N in their place, the descriptors for
// the child's stdio from 3 on, and close() for after.
// whole: a still that ffmpeg would show one tile of is given as a JPEG of all of it (wholeStill).
async function withInputs(args, { whole = false } = {}) {
  const handles = [];
  const given = [];
  const made = [];
  const at = (h) => `/dev/fd/${3 + handles.push(h) - 1}`;
  try {
    for (const [i, a] of args.entries()) {
      if (a instanceof Input) given.push(at(whole ? await wholeStill(a.file) : await openToRead(a.file)));
      else if (whole && args[i - 1] === '-i' && typeof a === 'string' && await inTiles(a)) {
        const jpeg = stillName();
        made.push(jpeg);
        await jpegOf(await fsp.realpath(a), jpeg);
        given.push(jpeg);
      }
      else if (a instanceof Listed) {
        const text = ['ffconcat version 1.0'];
        for (const x of a.items) text.push(`file ${at(await openToRead(x.file))}`, `option format_whitelist ${FORMATS}`, ...x.lines);
        given.push(at(await unnamed(`${text.join('\n')}\n`)));
      } else given.push(a);
    }
  } catch (e) {
    await Promise.all([...handles.map((h) => h.close().catch(() => {})), ...made.map((f) => fsp.rm(f, { force: true }))]);
    throw e;
  }
  return {
    args: given,
    fds: handles.map((h) => h.fd),
    close: () => Promise.all([...handles.map((h) => h.close().catch(() => {})), ...made.map((f) => fsp.rm(f, { force: true }))]),
  };
}

// A HEIC or AVIF is stored as a grid of tiles of 512 pixels, and ffmpeg takes one tile for the picture (-map 0:v:0) or does not
// take it at all; of a DNG it takes the small preview. macOS (ImageIO, by sips) puts the picture together. It keeps the way up the
// picture says it has, which readers of a JPEG go by, and its colours are made sRGB, which every reader takes them for.
export const TILED_EXT = new Set(['.heic', '.heif', '.avif', '.dng']);
const SRGB = '/System/Library/ColorSync/Profiles/sRGB Profile.icc';
const stillName = () => path.join(os.tmpdir(), `cut0-still-${process.pid}-${crypto.randomBytes(8).toString('hex')}.jpg`);
async function headOf(file) {
  const fh = await openToRead(file);
  try { const b = Buffer.alloc(HEAD_BYTES); const { bytesRead } = await fh.read(b, 0, HEAD_BYTES, 0); return b.subarray(0, bytesRead); } finally { await fh.close(); }
}
// Whatever its name says: a phone's pictures are often sent on as .jpg.
async function inTiles(file) {
  const ext = path.extname(file).toLowerCase();
  if (TILED_EXT.has(ext)) return true;
  return STILL_EXT.has(ext) && fs.existsSync(file) && (await headOf(await fsp.realpath(file))).toString('latin1', 4, 8) === 'ftyp';
}
// sips reads by name, so it reads a copy made from the file cut0 opened, beside the JPEG.
export async function jpegOf(file, out) {
  const copy = `${out}.source${path.extname(file).toLowerCase()}`;
  try {
    const fh = await openToRead(file);
    try { await pipelineP(fh.createReadStream({ autoClose: false }), fs.createWriteStream(copy, { flags: 'wx', mode: 0o600 })); } finally { await fh.close(); }
    // Where the file itself lies was asked when it was opened.
    await reading.run(undefined, () => checkInput(copy, 'image'));
    await run(...nicedCmd('sips', ['-s', 'format', 'jpeg', '--matchTo', SRGB, copy, '--out', out]));
    // sips may say what is wrong and end well.
    if (!(await fsp.stat(out).catch(() => null))?.size) throw new Error('macOS made no JPEG of this picture');
  } finally { await fsp.rm(copy, { force: true }); }
}
// A file opened to read; of a still in tiles a JPEG of all of it, with no name left on the disk.
async function wholeStill(file) {
  if (!STILL_EXT.has(path.extname(file).toLowerCase()) || !(await inTiles(file))) return openToRead(file);
  const jpeg = stillName();
  try { await jpegOf(file, jpeg); return await fsp.open(jpeg, READ); } finally { await fsp.rm(jpeg, { force: true }); }
}
// What a still is by its first bytes ('jpg', 'png', 'heic'), or null.
export const stillKind = async (file) => imageTypeOf(await headOf(file));
// How large a still in tiles is as a whole: { width, height }, or null where macOS does not say.
export async function stillSize(file) {
  try {
    const { stdout } = await run('sips', ['-g', 'pixelWidth', '-g', 'pixelHeight', file], { timeoutMs: 30000 });
    const [width, height] = ['pixelWidth', 'pixelHeight'].map((k) => Number(new RegExp(`${k}: (\\d+)`).exec(stdout)?.[1]));
    return width > 0 && height > 0 ? { width, height } : null;
  } catch (e) { if (e?.name === 'AbortError') throw e; return null; }
}

export const inside = (file, roots) => roots.some((r) => file === r || file.startsWith(r.endsWith(path.sep) ? r : r + path.sep));

// Whether a command failed because its tool is not on this Mac (`missing`) or is there and does not
// start (`broken`), kept on the error as the tool's name. Under nice a tool that is not there ends as
// nice's own error, not as one of spawn's.
const PREFIX = new Set([TASKPOLICY, 'nice']);
function toolOf(cmd, args) {
  const all = [cmd, ...args.map(String)];
  let i = 0;
  while (PREFIX.has(all[i])) i += all[i] === 'nice' ? (all[i + 1] === '-n' ? 3 : 1) : (all[i + 1] === '-c' ? 3 : 1);
  return path.basename(all[i] ?? cmd);
}
export function toolFault(e, cmd, args = []) {
  const said = String(e.stderr ?? '');
  if (e.code === 'ENOENT' && String(e.syscall ?? '').startsWith('spawn')) return Object.assign(e, { missing: toolOf(cmd, args) });
  if (e.code === 127 && /^nice: .*: No such file or directory$/m.test(said)) return Object.assign(e, { missing: toolOf(cmd, args) });
  if (e.code === 'EACCES' || (e.code === 126 && /^nice: /m.test(said)) || /^dyld(\[\d+\])?: /m.test(said)) return Object.assign(e, { broken: toolOf(cmd, args) });
  return e;
}

// Run a command to its end: { stdout, stderr }, or an error with stderr (and, when it is the tool
// that is at fault, which: toolFault). Inputs made by inputOf() are opened first and closed after.
const OUT_MAX = 256 * 1024 * 1024;
// A program that was stopped because it took longer than it may: on a Mac that is busy that says nothing of the
// work, so a job takes it up again (ingest/scheduler.mjs).
export const tookTooLong = (message) => Object.assign(new Error(message), { timedOut: true });
// With onErr, what the tool says is handed over as it comes, for more of it than is kept.
export async function run(cmd, args, { timeoutMs = 10 * 60 * 1000, signal, onErr } = {}) {
  const sig = signal ?? jobSignalNow();
  if (sig?.aborted) throw Object.assign(new Error(`${path.basename(cmd)} aborted`), { name: 'AbortError' });
  const io = await withInputs(args);
  try {
    return await new Promise((resolve, reject) => {
      const child = spawn(cmd, io.args, { stdio: ['ignore', 'pipe', 'pipe', ...io.fds], timeout: timeoutMs });
      const t0 = performance.now();
      adopt(child);
      let aborted = false;
      const doneAbort = killOnAbort(child, sig, () => { aborted = true; });
      const out = [];
      let size = 0;
      let err = '';
      child.stdout.on('data', (d) => { size += d.length; if (size > OUT_MAX) child.kill(); else out.push(d); });
      child.stderr.on('data', (d) => { onErr?.(String(d)); err = (err + d).slice(-1024 * 1024); });
      child.on('error', (e) => { doneAbort(); reject(toolFault(Object.assign(e, { stderr: err }), cmd, args)); });
      child.on('close', (code, signalName) => {
        doneAbort();
        if (aborted) reject(Object.assign(new Error(`${path.basename(cmd)} aborted`), { name: 'AbortError', stderr: err }));
        else if (code === 0) resolve({ stdout: Buffer.concat(out).toString(), stderr: err });
        else reject(toolFault(Object.assign(new Error(`${path.basename(cmd)} ${signalName ? `was stopped (${signalName})` : `exited ${code}`}${size > OUT_MAX ? ': its output was over the limit' : ''}`), { code, signal: signalName, stderr: err, ...(signalName && performance.now() - t0 >= timeoutMs ? { timedOut: true } : {}) }), cmd, args));
      });
    });
  } finally {
    await io.close();
  }
}

// ffmpeg, niced (the Mac is in use). With onProgress and a duration, reports 0 to 1 from -progress.
// With onLine, every stdout line is handed over (for filters that print to stdout). With onData,
// every raw stdout chunk is handed over as it comes (raw frames or samples, streamed, never held); what it
// answers with a promise is waited for before more is read.
export async function ffmpeg(args, opts = {}) {
  const sig = opts.signal ?? jobSignalNow();
  if (sig?.aborted) throw Object.assign(new Error('ffmpeg aborted'), { name: 'AbortError' });
  const io = await withInputs(args, { whole: true });
  try {
    return await ffmpegRun(io, { ...opts, signal: sig });
  } finally {
    await io.close();
  }
}
// input: what it reads from pipe:0, a picture that is on no disk.
function ffmpegRun(io, { onProgress, duration, onLine, onData, signal, input = null }) {
  return new Promise((resolve, reject) => {
    const extra = onProgress && duration ? ['-progress', 'pipe:2', '-nostats'] : [];
    const child = spawn(...nicedCmd('ffmpeg', [...extra, ...io.args]), { stdio: [input ? 'pipe' : 'ignore', 'pipe', 'pipe', ...io.fds] });
    adopt(child);
    if (input) { child.stdin.on('error', () => { /* its end says why */ }); child.stdin.end(input); }
    let aborted = false;
    const doneAbort = killOnAbort(child, signal, () => { aborted = true; });
    let err = '';
    let buf = '';
    child.stdout.on('data', (d) => {
      if (onData) {
        const wait = onData(d);
        if (typeof wait?.then === 'function') { child.stdout.pause(); const on = () => child.stdout.resume(); wait.then(on, on); }
        return;
      }
      if (!onLine) return;
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) { onLine(buf.slice(0, i)); buf = buf.slice(i + 1); }
    });
    child.stderr.on('data', (d) => {
      const s = String(d);
      if (onProgress && duration) {
        for (const m of s.matchAll(/out_time_us=(\d+)/g)) onProgress(Math.min(1, Number(m[1]) / 1e6 / duration));
      }
      err += s;
      if (err.length > 40000) err = err.slice(-40000);
    });
    child.on('error', (e) => { doneAbort(); reject(toolFault(e, 'ffmpeg')); });
    child.on('close', (code) => {
      doneAbort();
      if (onLine && buf) onLine(buf);
      if (aborted) reject(Object.assign(new Error('ffmpeg aborted'), { name: 'AbortError', stderr: err }));
      else if (code === 0) resolve({ stderr: err });
      else reject(toolFault(Object.assign(new Error(`ffmpeg exited ${code}`), { code, stderr: err.split('\n').filter((l) => l && !/^\w+=/.test(l)).slice(-6).join('\n') }), 'ffmpeg'));
    });
  });
}

// QuickTime and MP4 files can point at media in other files: a data reference that is not
// self-contained (dref entries without flag 1) or a reference movie (rmra). FFmpeg ignores them;
// AVFoundation may follow them. Returns false when the file points elsewhere.
const BOX_CONTAINERS = new Set(['moov', 'trak', 'mdia', 'minf', 'dinf', 'edts', 'udta', 'meta']);
const MAX_INDEX = 256 * 1024 * 1024;
function* boxes(buf, start, end) {
  let pos = start;
  while (pos + 8 <= end) {
    let len = buf.readUInt32BE(pos);
    const type = buf.toString('latin1', pos + 4, pos + 8);
    let head = 8;
    if (len === 1) {
      if (pos + 16 > end) { yield { type: null }; return; }
      len = Number(buf.readBigUInt64BE(pos + 8));
      head = 16;
    } else if (len === 0) len = end - pos;
    if (len < head || pos + len > end) { yield { type: null }; return; }
    yield { type, start: pos + head, end: pos + len };
    pos += len;
  }
}
function pointsElsewhere(buf, start, end, depth = 0) {
  for (const b of boxes(buf, start, end)) {
    if (b.type === null) return 'a damaged index';
    if (b.type === 'rmra') return 'a reference movie';
    if (b.type === 'dref') {
      if (b.start + 8 > b.end) return 'a damaged index';
      let n = buf.readUInt32BE(b.start + 4);
      for (const e of boxes(buf, b.start + 8, b.end)) {
        if (n-- <= 0) break;
        if (e.type === null || e.start + 4 > e.end) return 'a damaged index';
        if (!(buf.readUIntBE(e.start + 1, 3) & 1)) return 'a data reference to another file';
      }
    } else if (BOX_CONTAINERS.has(b.type) && depth < 8) {
      // A QuickTime meta box is a plain container; an ISO one starts with version and flags.
      const from = b.type === 'meta' && b.start + 8 <= b.end && buf.readUInt32BE(b.start) === 0 ? b.start + 4 : b.start;
      const r = pointsElsewhere(buf, from, b.end, depth + 1);
      if (r) return r;
    }
  }
  return null;
}
async function quicktimeReference(file) {
  const fh = await fsp.open(file, READ_NOFOLLOW_FLAGS);
  try {
    const { size } = await fh.stat();
    const head = Buffer.alloc(16);
    let pos = 0;
    let first = true;
    while (pos + 8 <= size) {
      const { bytesRead } = await fh.read(head, 0, 16, pos);
      if (bytesRead < 8) return 'a damaged index';
      let len = head.readUInt32BE(0);
      const type = head.toString('latin1', 4, 8);
      let hl = 8;
      if (first && !['ftyp', 'moov', 'mdat', 'wide', 'free', 'skip', 'pnot'].includes(type)) return null;
      first = false;
      if (len === 1) { len = Number(head.readBigUInt64BE(8)); hl = 16; } else if (len === 0) len = size - pos;
      if (len < hl || pos + len > size) return 'a damaged index';
      if (type === 'moov') {
        if (len > MAX_INDEX) return 'an index too large to check';
        const buf = Buffer.alloc(len - hl);
        await fh.read(buf, 0, buf.length, pos + hl);
        return pointsElsewhere(buf, 0, buf.length);
      }
      pos += len;
    }
    return null;
  } finally {
    await fh.close();
  }
}
export async function selfContained(file) { return (await quicktimeReference(file)) === null; }

// Before a reader outside FFmpeg (AVFoundation for Vision, sips) opens a file: FFmpeg, held to the
// same format and protocol allowlist as every other read, must see it as the kind expected, and a
// QuickTime or MP4 file must not point at other files.
// Why ffprobe did not read a file it could open: a kind cut0 does not read (its container is outside
// the allowlist), or what is in it cannot be read. Undefined when it did not say.
export const unread = (e) => (/whitelist/.test(`${e?.stderr ?? ''}${e?.message ?? ''}`) ? 'kind'
  : /Invalid data found|moov atom not found|could not find codec parameters|EBML header parsing failed/i.test(String(e?.stderr ?? '')) ? 'damaged' : undefined);
const IMAGE_FORMATS = /^(jpeg_pipe|png_pipe|webp_pipe|tiff_pipe|gif|gif_pipe|mov)$/;
const MOVIE_FORMATS = /^(mov|mp4|m4a|3gp|3g2|mj2)$/;
export async function checkInput(file, kind) {
  let fmt;
  try {
    const { stdout } = await run('ffprobe', ['-v', 'error', ...inputOf(file), '-print_format', 'json', '-show_format'], { timeoutMs: 30000 });
    fmt = JSON.parse(stdout).format?.format_name ?? '';
  } catch (e) {
    // A tool or a file that is at fault is said as that, never as a file of the wrong kind.
    if (e.missing || e.broken || ['ENOENT', 'EACCES', 'EPERM'].includes(e.code)) throw e;
    throw Object.assign(new Error('refused: FFmpeg cannot read this file within its format allowlist'), { why: unread(e) });
  }
  const names = fmt.split(',');
  const ok = kind === 'image' ? names.some((n) => IMAGE_FORMATS.test(n)) : names.some((n) => MOVIE_FORMATS.test(n));
  if (!ok) throw Object.assign(new Error(`refused: its format (${fmt}) is not ${kind === 'image' ? 'an image' : 'a movie'} format this reader takes`), { why: 'kind' });
  if (names.some((n) => MOVIE_FORMATS.test(n))) {
    const why = await quicktimeReference(file);
    if (why) throw Object.assign(new Error(`refused: it points at other files or cannot be checked (${why})`), { why: why === 'a damaged index' ? 'damaged' : 'kind' });
  }
}
