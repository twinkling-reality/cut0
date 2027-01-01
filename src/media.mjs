// Media: probe with ffprobe, make an H.264 proxy when a browser could not play the source, make a
// poster frame, and serve either with HTTP Range. Sources are only ever read.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { pipeline } from 'node:stream';
import { pipeline as pipelineP } from 'node:stream/promises';
import { AsyncLocalStorage } from 'node:async_hooks';
import { Refusal } from './refusal.mjs';
import { needSaid } from './needs.mjs';
import { READ_NOFOLLOW_FLAGS } from './io-safe.mjs';
import { Q, rateOf, timecodeSeconds } from './time.mjs';
import { adopt } from './heavy/job.mjs';
import { HEAD_BYTES, imageTypeOf } from './image-type.mjs';
import { ON_CHIP, endsIt, faulty, halves, picturesTo, scaled, shapeOf } from './on-chip.mjs';

// A GoPro writes one recording twice under one number: GX010532.MP4, or GH, and beside it a small one, GL010532. The names, without an
// ending and in small letters, that the other one of such a file may have.
export const goproTwins = (stem) => { const m = /^g([xhl])(\d{6})$/.exec(stem); return m ? ['x', 'h', 'l'].filter((k) => k !== m[1]).map((k) => `g${k}${m[2]}`) : []; };

export const VIDEO_EXT = new Set(['.mov', '.mp4', '.m4v', '.mpg', '.mpeg', '.mts', '.m2ts', '.mxf', '.avi', '.mkv', '.webm', '.3gp']);
export const STILL_EXT = new Set(['.jpg', '.jpeg', '.png', '.heic', '.heif', '.tif', '.tiff', '.dng', '.webp', '.gif', '.avif']);
export const AUDIO_EXT = new Set(['.wav', '.aif', '.aiff', '.mp3', '.m4a', '.flac', '.caf', '.aac', '.ogg', '.opus']);
const IMAGE_OK = new Set(['.jpg', '.jpeg', '.png', '.gif', '.webp', '.avif']);
const AUDIO_OK = new Set(['aac', 'mp3', 'flac', 'opus', 'pcm_s16le', 'pcm_s24le']);
const MP4_BRANDS = new Set(['isom', 'iso2', 'iso4', 'iso5', 'iso6', 'mp41', 'mp42', 'avc1', 'M4V ', 'M4A ', 'dash', 'mp71']);
const HDR_TRANSFER = new Set(['arib-std-b67', 'smpte2084']);
export const MIME = {
  '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime', '.m4a': 'audio/mp4', '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav', '.flac': 'audio/flac', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png',
  '.gif': 'image/gif', '.webp': 'image/webp', '.avif': 'image/avif',
};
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
async function openedInside(at, st, file, roots) {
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
async function openToRead(file) {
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
const TILED_EXT = new Set(['.heic', '.heif', '.avif', '.dng']);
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
async function jpegOf(file, out) {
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
async function stillSize(file) {
  try {
    const { stdout } = await run('sips', ['-g', 'pixelWidth', '-g', 'pixelHeight', file], { timeoutMs: 30000 });
    const [width, height] = ['pixelWidth', 'pixelHeight'].map((k) => Number(new RegExp(`${k}: (\\d+)`).exec(stdout)?.[1]));
    return width > 0 && height > 0 ? { width, height } : null;
  } catch (e) { if (e?.name === 'AbortError') throw e; return null; }
}

// An ffmpeg expression that is not 0 while t is in any of the [t, t_end] ranges, each begun
// `before` seconds early, its bounds rounded outward to the microsecond. The terms are summed as a
// balanced tree: a flat sum of more than about a hundred is deeper than ffmpeg's expression parser
// allows.
export const down6 = (x) => Math.floor(x * 1e6) / 1e6;
export const up6 = (x) => Math.ceil(x * 1e6) / 1e6;
export function whileIn(ranges, { before = 0 } = {}) {
  const sum = (x) => (x.length === 1 ? x[0] : `(${sum(x.slice(0, x.length >> 1))}+${sum(x.slice(x.length >> 1))})`);
  return sum(ranges.map(([a, b]) => `between(t,${down6(Number(a) - before).toFixed(6)},${up6(Number(b)).toFixed(6)})`));
}

const CHUNK = 1024 * 1024;
const SAMPLE = 64 * 1024;

// A content id from the size and a partial hash: the first and last MiB and eight blocks between.
// The same bytes at any path get the same id. The full hash comes later, in the background.
export async function contentId(file) {
  const fh = await openToRead(file);
  try {
    const { size } = await fh.stat();
    const h = crypto.createHash('sha256').update(`cut0 content id 1\n${size}\n`);
    const read = async (pos, len) => {
      const buf = Buffer.alloc(Math.max(0, Math.min(len, size - pos)));
      if (buf.length) await fh.read(buf, 0, buf.length, pos);
      h.update(buf);
    };
    if (size <= 4 * CHUNK) await read(0, size);
    else {
      await read(0, CHUNK);
      for (let i = 1; i <= 8; i++) await read(Math.floor((size * i) / 9), SAMPLE);
      await read(size - CHUNK, CHUNK);
    }
    return { id: `a${h.digest('hex').slice(0, 16)}`, size };
  } finally {
    await fh.close();
  }
}

// The same content id from bytes that arrive in order, such as an HTTP body, given their size.
// Only the sampled parts are kept while the rest streams past.
export async function contentIdOfStream(size, chunks) {
  if (!Number.isSafeInteger(size) || size < 0) throw new Error('the size of the bytes is needed first');
  const parts = size <= 4 * CHUNK ? [[0, size]]
    : [[0, CHUNK], ...Array.from({ length: 8 }, (_, k) => [Math.floor((size * (k + 1)) / 9), SAMPLE]), [size - CHUNK, CHUNK]];
  const bufs = parts.map(([pos, len]) => Buffer.alloc(Math.max(0, Math.min(len, size - pos))));
  let at = 0;
  for await (const c of chunks) {
    const chunk = Buffer.isBuffer(c) ? c : Buffer.from(c.buffer, c.byteOffset, c.byteLength);
    const end = at + chunk.length;
    if (end > size) throw new Error(`more than the ${size} bytes expected`);
    parts.forEach(([pos], i) => {
      const lo = Math.max(pos, at);
      const hi = Math.min(pos + bufs[i].length, end);
      if (lo < hi) chunk.copy(bufs[i], lo - pos, lo - at, hi - at);
    });
    at = end;
  }
  if (at !== size) throw new Error(`${at} bytes arrived of the ${size} expected`);
  const h = crypto.createHash('sha256').update(`cut0 content id 1\n${size}\n`);
  for (const b of bufs) h.update(b);
  return { id: `a${h.digest('hex').slice(0, 16)}`, size };
}

export async function fullHash(file) {
  const h = crypto.createHash('sha256');
  const fh = await openToRead(file);
  try {
    for await (const chunk of fh.createReadStream({ highWaterMark: 4 * CHUNK })) h.update(chunk);
  } finally {
    await fh.close().catch(() => {});
  }
  return h.digest('hex');
}

// Sanitize a source file's basename for content-addressed storage under store/<id>/<name>.
function safeStoreName(file, id) {
  const ext = path.extname(file).toLowerCase().replace(/[^.a-z0-9]/g, '').slice(0, 16);
  const raw = path.basename(file).replace(/[/\\\0\r\n]/g, '_').replace(/^\.+/, '').trim();
  if (!raw || raw.length > 200) return `${id}${ext}`;
  return raw;
}

// Copy a verified regular file into store/<id>/<name> (APFS clone when on the same volume,
// preserving the file's own name while staying strictly inside cut0's store directory).
export async function copyIntoStoreNamed(file, id, storeDir) {
  const lst = await fsp.lstat(file);
  if (lst.isSymbolicLink() || !lst.isFile()) throw new Error('not a regular file');
  const dir = path.join(storeDir, id);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const out = path.join(dir, safeStoreName(file, id));
  if (fs.existsSync(out)) return out;
  const tmp = `${out}.part-${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
  try {
    await fsp.copyFile(file, tmp, fs.constants.COPYFILE_FICLONE);
    await fsp.chmod(tmp, 0o600);
    await fsp.rename(tmp, out);
    return out;
  } catch (e) {
    await fsp.rm(tmp, { force: true }).catch(() => {});
    throw e;
  }
}

// What of a probe is kept on the asset (class D): no path, no file name.
export function probeOf(info) {
  const keep = ['type', 'bytes', 'width', 'height', 'duration', 'duration_exact', 'fps', 'rate', 'frames', 'codec', 'audio', 'sound', 'sound_status', 'transfer', 'color',
    'field_order', 'rotation', 'timecode', 'tc_start', 'taken', 'created', 'proxy', 'reasons', 'plan', 'whole'];
  return Object.fromEntries(keep.filter((k) => info[k] !== undefined).map((k) => [k, info[k]]));
}

// Two files can share a content id (it hashes the size and samples of the bytes). Before a file joins
// an asset of another path, the full hashes are compared; on a mismatch it becomes its own asset,
// with an id made from the sampled id and its full hash, so the same bytes find it again.
export async function resolveAsset(store, real, id, { project = null } = {}) {
  const asset = store.getAsset(id);
  if (!asset) return { id, full: null };
  const paths = store.assetPaths(id, null, { ever: true });
  if (paths.some((p) => p.path === real && (!project || p.project === project))) return { id, full: asset.full_hash ?? null };
  const full = await fullHash(real);
  let known = asset.full_hash;
  if (!known) {
    for (const p of paths) {
      try {
        if ((await contentId(p.path)).id === id) { known = await fullHash(p.path); break; }
      } catch { /* that copy is gone */ }
    }
  }
  if (!known || known === full) return { id, full, known };
  return { id: `a${crypto.createHash('sha256').update(`${id}\n${full}`).digest('hex').slice(0, 16)}`, full, known, split: true };
}

export const inside = (file, roots) => roots.some((r) => file === r || file.startsWith(r.endsWith(path.sep) ? r : r + path.sep));

// When a data folder is copied or moved, events in the immutable log still record absolute paths
// under the original dataDir (proxies/<file>, posters/<file>, store/<id>/<file>). Resolve such a
// path to its corresponding regular non-symlink file inside the current dataDir's subdir while
// preserving the exact filename (including any -held-<tag> suffix). Returns the real path or null.
export function relocateDataPath(recorded, dataDir, subdir) {
  if (typeof recorded !== 'string' || !recorded || !dataDir) return null;
  if (subdir !== 'proxies' && subdir !== 'posters' && subdir !== 'store') return null;
  let realBase;
  try { realBase = fs.realpathSync(path.join(dataDir, subdir)); } catch { return null; }
  const marker = `/${subdir}/`;
  const idx = recorded.lastIndexOf(marker);
  let relParts;
  if (idx >= 0) {
    relParts = recorded.slice(idx + marker.length).split('/').filter(Boolean);
  } else if (subdir === 'proxies' || subdir === 'posters') {
    const base = path.basename(recorded);
    if (!base || base === '.' || base === '..') return null;
    relParts = [base];
  } else {
    return null;
  }
  const maxDepth = subdir === 'store' ? 2 : 1;
  if (!relParts.length || relParts.length > maxDepth) return null;
  let cur = realBase;
  for (let i = 0; i < relParts.length; i++) {
    const seg = relParts[i];
    if (!seg || seg === '.' || seg === '..' || seg.includes('\0') || seg.includes('\\')) return null;
    cur = path.join(cur, seg);
    let lst;
    try { lst = fs.lstatSync(cur); } catch { return null; }
    if (lst.isSymbolicLink()) return null;
    if (i < relParts.length - 1 ? !lst.isDirectory() : !lst.isFile()) return null;
  }
  let real;
  try { real = fs.realpathSync(cur); } catch { return null; }
  return inside(real, [realBase]) ? real : null;
}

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

// Which encoders this ffmpeg was built with, looked up once (used by demo/fallback where libx264 is absent).
let encoders = null;
export async function hasEncoder(name) {
  encoders ??= run('ffmpeg', ['-hide_banner', '-v', 'error', '-encoders'], { timeoutMs: 30000 })
    .then(({ stdout }) => new Set(stdout.split('\n').map((l) => /^\s*[VAS][A-Z.]{5}\s+(\S+)/.exec(l)?.[1]).filter(Boolean)), (e) => { encoders = null; throw e; });
  return (await encoders).has(name);
}

export const ENCODER_MODES = Object.freeze(['auto', 'hw', 'sw']);
export function parseEncoderMode(raw = 'auto') {
  const v = String(raw ?? 'auto').trim().toLowerCase();
  if (!ENCODER_MODES.includes(v)) throw new Error(`--encoder is auto, hw or sw, and ${raw} was given.`);
  return v;
}
// Map x264 CRF (14..28) onto VideoToolbox constant-quality scale (1..100, higher is cleaner).
export function vtQualityOf(crf = 21) {
  const n = Number(crf);
  return Math.max(35, Math.min(85, Math.round(100 - (Number.isFinite(n) ? n : 21) * 1.8)));
}
export async function resolveH264Encoders({ mode = 'auto', tenBit = false, probe = hasEncoder } = {}) {
  const m = parseEncoderMode(mode);
  const hw = await probe('h264_videotoolbox');
  const sw = await probe('libx264');
  if (m === 'hw') {
    if (!hw) throw new Error('Hardware H.264 encoder (h264_videotoolbox) is not available in this ffmpeg build.');
    return ['h264_videotoolbox'];
  }
  if (m === 'sw') {
    if (!sw) throw new Error('Software H.264 encoder (libx264) is not available in this ffmpeg build.');
    return ['libx264'];
  }
  const order = tenBit
    ? [sw ? 'libx264' : null, hw ? 'h264_videotoolbox' : null]
    : [hw ? 'h264_videotoolbox' : null, sw ? 'libx264' : null];
  const list = order.filter(Boolean);
  if (!list.length) throw new Error('Neither h264_videotoolbox nor libx264 is available in this ffmpeg build.');
  return list;
}
export function h264Args(encoder, { crf = 21, preset = 'veryfast', profile = 'high', bitrate = null, maxrate = null, bufsize = null, gop = null, pixFmt = 'yuv420p', stitchable = false } = {}) {
  if (encoder === 'h264_videotoolbox') {
    const out = ['-c:v', 'h264_videotoolbox', '-allow_sw', '1', '-a53cc', '0'];
    if (profile) out.push('-profile:v', profile);
    if (pixFmt) out.push('-pix_fmt', pixFmt === 'yuv420p10le' ? 'yuv420p' : pixFmt);
    if (bitrate) {
      out.push('-b:v', String(bitrate));
      if (maxrate) out.push('-maxrate', String(maxrate));
      if (bufsize) out.push('-bufsize', String(bufsize));
    } else {
      out.push('-q:v', String(vtQualityOf(crf)));
    }
    if (gop) out.push('-g', String(gop));
    return out;
  }
  const out = ['-c:v', 'libx264', '-preset', preset];
  if (profile && pixFmt !== 'yuv420p10le') out.push('-profile:v', profile);
  if (pixFmt) out.push('-pix_fmt', pixFmt);
  if (bitrate) {
    out.push('-b:v', String(bitrate));
    if (maxrate) out.push('-maxrate', String(maxrate));
    if (bufsize) out.push('-bufsize', String(bufsize));
  } else {
    out.push('-crf', String(crf));
  }
  if (gop) out.push('-g', String(gop));
  if (stitchable) out.push('-x264-params', 'stitchable=1');
  return out;
}
const H264_RETRY = /encoder|videotoolbox|libx264|compression session/i;
export async function encodeH264(buildArgs, { mode = 'auto', tenBit = false, probe = hasEncoder, runFfmpeg = ffmpeg, ffmpegOpts = {} } = {}) {
  const candidates = await resolveH264Encoders({ mode, tenBit, probe });
  let lastErr = null;
  for (let i = 0; i < candidates.length; i++) {
    const enc = candidates[i];
    try {
      await runFfmpeg(buildArgs(enc), ffmpegOpts);
      return enc;
    } catch (e) {
      lastErr = e;
      const canRetry = i + 1 < candidates.length && e.name !== 'AbortError' && H264_RETRY.test(`${e.stderr ?? ''} ${e.message ?? ''}`);
      if (!canRetry) throw e;
    }
  }
  throw lastErr;
}

let ffmpegVersion = null;
export async function toolVersion() {
  if (!ffmpegVersion) {
    // One that does not answer is asked again the next time: it may be installed meanwhile.
    try {
      const { stdout } = await run('ffmpeg', ['-hide_banner', '-version'], { timeoutMs: 10000 });
      ffmpegVersion = /ffmpeg version (\S+)/.exec(stdout)?.[1] ?? 'unknown';
    } catch { return 'unknown'; }
  }
  return ffmpegVersion;
}

const ratio = (s) => {
  if (!s || typeof s !== 'string') return null;
  const [a, b] = s.split(/[/:]/).map(Number);
  if (!b) return Number.isFinite(a) && a > 0 ? a : null;
  return a > 0 ? a / b : null;
};
const round3 = (x) => (x === null || x === undefined ? null : Math.round(x * 1000) / 1000);
// A stream's length exactly, as a fraction of seconds: its duration in ticks times its time base.
function exactDuration(s) {
  const ticks = /^\d+$/.test(String(s?.duration_ts ?? '')) ? BigInt(s.duration_ts) : null;
  const m = /^(\d+)\/(\d+)$/.exec(String(s?.time_base ?? ''));
  if (!ticks || !m || m[2] === '0' || BigInt(m[2]) === 0n) return null;
  return new Q(ticks * BigInt(m[1]), BigInt(m[2])).toString();
}
export const even = (x) => Math.max(2, 2 * Math.round(x / 2));

// Is the MP4 index (moov) before the media data (mdat)? Reads only the top-level box headers.
export async function moovFirst(file) {
  const fh = await fsp.open(file, 'r');
  try {
    const { size } = await fh.stat();
    let pos = 0;
    const buf = Buffer.alloc(16);
    while (pos + 8 <= size) {
      await fh.read(buf, 0, 16, pos);
      let len = buf.readUInt32BE(0);
      const type = buf.toString('latin1', 4, 8);
      if (type === 'moov') return true;
      if (type === 'mdat') return false;
      if (len === 1) len = Number(buf.readBigUInt64BE(8));
      else if (len === 0) return false;
      if (len < 8) return false;
      pos += len;
    }
    return false;
  } finally {
    await fh.close();
  }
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
const unread = (e) => (/whitelist/.test(`${e?.stderr ?? ''}${e?.message ?? ''}`) ? 'kind'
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

function rotationOf(stream) {
  for (const sd of stream.side_data_list || []) if (typeof sd.rotation === 'number') return sd.rotation;
  const tag = Number(stream.tags?.rotate);
  return Number.isFinite(tag) ? -tag : 0;
}

// Probe one file and decide how it will be served. Refuses with a fix when it cannot be used.
// A sound stream ffmpeg can decode. Some cameras write an audio-typed stream with no codec or a
// codec ffmpeg has no decoder for, and mapping that stream fails the whole command.
export const NO_DECODER_RE = /no decoder found|decoder .* not found|Decoding requested, but no decoder found/i;
export const isNoDecoderError = (e) => NO_DECODER_RE.test(`${e?.stderr ?? ''}\n${e?.message ?? ''}`);
const BAD_CODECS = new Set(['', 'none', 'unknown']);
let audioDecoderPromise = null;
let audioDecoderSet = null;
export function audioDecoders() {
  if (!audioDecoderPromise) {
    audioDecoderPromise = run('ffmpeg', ['-hide_banner', '-decoders'], { timeoutMs: 10000 })
      .then(({ stdout }) => {
        const set = new Set();
        for (const l of stdout.split('\n')) {
          const m = /^\s+A[\w.]{5}\s+(\S+)(.*)$/.exec(l);
          if (!m) continue;
          set.add(m[1]);
          const c = /\(codec (\S+)\)/.exec(m[2]);
          if (c) set.add(c[1]);
        }
        audioDecoderSet = set.size ? set : null;
        return audioDecoderSet;
      })
      .catch(() => { audioDecoderPromise = null; return null; });
  }
  return audioDecoderPromise;
}
export const decodableCodec = (codec, decoders = audioDecoderSet) => typeof codec === 'string' && !BAD_CODECS.has(codec) && (!decoders || decoders.has(codec));
export const decodableSound = (s, decoders = audioDecoderSet) => s?.codec_type === 'audio' && decodableCodec(s.codec_name, decoders);
// The sound stream to read, as its index among the file's audio streams (for -map 0:a:<index>):
// the first one ffmpeg can decode, or null when there is none.
export async function soundStreamOf(file) {
  const { stdout } = await run('ffprobe', ['-v', 'error', ...inputOf(file), '-select_streams', 'a', '-show_entries', 'stream=index,codec_type,codec_name', '-print_format', 'json'], { timeoutMs: 30000 });
  const list = JSON.parse(stdout).streams ?? [];
  const decoders = await audioDecoders();
  const k = list.findIndex((s) => decodableSound(s, decoders));
  return { index: k < 0 ? null : k, streams: list.length };
}
// The sample rate of one audio stream (for padding held ranges when a probe omitted it), or null.
export async function soundRateOf(file, stream = 0) {
  try {
    const { stdout } = await run('ffprobe', ['-v', 'error', ...inputOf(file), '-select_streams', `a:${stream}`, '-show_entries', 'stream=sample_rate', '-print_format', 'json'], { timeoutMs: 30000 });
    const r = Number(JSON.parse(stdout).streams?.[0]?.sample_rate);
    return Number.isFinite(r) && r > 0 ? r : null;
  } catch { return null; }
}
// The sound stream of a media item: its index among the file's audio streams, and whether the
// file has sound streams none of which ffmpeg can decode. A stale probe whose codec is not
// decodable (such as "none") is checked against the file again.
export async function soundInfoOf(m) {
  if (m.soundStream !== undefined) return { index: m.soundStream, undecodable: m.sound_status === 'no decoder' };
  const decoders = await audioDecoders();
  if (Number.isInteger(m.sound?.stream) && decodableCodec(m.sound.codec, decoders)) {
    return { index: m.sound.stream, undecodable: false };
  }
  if (m.plan?.hasAudio === false && m.sound_status !== 'no decoder' && !m.sound && !m.audio) {
    return { index: null, undecodable: false };
  }
  const { index, streams } = await soundStreamOf(m.path);
  return { index, undecodable: streams > 0 && index === null };
}
async function streamOf(m) { return (await soundInfoOf(m)).index; }
const soundMap = (k) => (Number.isInteger(k) ? ['-map', `0:a:${k}`] : []);
// The picture stream of a media item, as inspect chose it (the first one for items probed before).
const pictureMap = (m) => `0:v:${Number.isInteger(m.plan?.video) ? m.plan.video : 0}`;

// "OsmoPocket3" as "Osmo Pocket 3": a model name written without spaces.
const spaced = (s) => s.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/([A-Za-z])(\d)/g, '$1 $2').replace(/(\d)([A-Z])/g, '$1 $2');

// The camera named by a file's other tags, for cameras that write no make or model tag: DJI names
// itself in the format's encoder tag ("DJI OsmoPocket3"), in its streams' handler names ("DJI.AVC")
// and in its own data streams (djmd, dbgi). Returns { make, model } or null.
export function cameraOfStreams(tags = {}, streams = []) {
  const enc = typeof tags.encoder === 'string' ? tags.encoder.trim() : '';
  const m = /^DJI[\s._-]*(.*)$/i.exec(enc);
  if (m) return { make: 'DJI', model: m[1] ? spaced(m[1]).slice(0, 120) : null };
  const dji = streams.some((s) => /^DJI\b/i.test(String(s.tags?.handler_name ?? '')) || ['djmd', 'dbgi'].includes(String(s.codec_tag_string ?? '').toLowerCase()));
  if (dji) return { make: 'DJI', model: null };
  // GoPro names itself in its streams' handler names ("GoPro AVC") and gives its firmware ("H21.01.01.10.00", "HD9.01.01.72.00").
  return streams.some((s) => /^\s*GoPro\b/i.test(String(s.tags?.handler_name ?? ''))) || /^H(?:D\d|\d\d)\.\d\d\./.test(String(tags.firmware ?? '')) ? { make: 'GoPro', model: null } : null;
}

// What a movie or sound file says about itself, from ffprobe's format tags (and its streams, for a
// camera that names itself only there): the camera's make and model and the software (QuickTime
// keys, or the plain make and model tags), when it was taken, and where (ISO 6709 location).
// Returns { camera, taken, place }, each null when not there.
export function metaOfTags(tags = {}, streams = []) {
  const t = Object.fromEntries(Object.entries(tags).map(([k, v]) => [k.toLowerCase(), typeof v === 'string' ? v.trim() : v]));
  const pick = (...keys) => { for (const k of keys) if (typeof t[k] === 'string' && t[k]) return t[k].slice(0, 120); return null; };
  const camera = {
    make: pick('com.apple.quicktime.make', 'make', 'com.android.manufacturer'),
    model: pick('com.apple.quicktime.model', 'model', 'com.android.model'),
    software: pick('com.apple.quicktime.software', 'software'),
  };
  const named = camera.make || camera.model ? null : cameraOfStreams(t, streams);
  if (named) Object.assign(camera, named);
  // A camera that writes no QuickTime creation date gives its recording time as creation_time.
  // Only then is it read: on a file made by an editor or a converter it is when that file was made.
  const taken = pick('com.apple.quicktime.creationdate') ?? (named ? pick('creation_time') : null);
  return { camera, taken, place: iso6709(pick('com.apple.quicktime.location.iso6709', 'location', 'location-eng')) };
}
// Whether the camera itself wrote this file (what ffprobe says of it: format and streams), and no program after it: then it is
// one shot, and nothing was put on it. That it names a camera is not enough. ffmpeg keeps the plain make and model of a .mov
// through a cut and a join, and what stands in the streams always; Apple's export keeps the plain names too, also where words
// were laid over the picture. Each leaves a trace: its own name, Apple's writer in the file of another maker, or a file made
// long after it was filmed. Where there is one, or a name that is not known, the clip is looked at like any other.
export function cameraWrote({ format, streams = [] } = {}) {
  const tags = Object.fromEntries(Object.entries(format?.tags ?? {}).map(([k, v]) => [k.toLowerCase(), String(v).trim()])); const { camera } = metaOfTags(tags, streams);
  const names = [camera.make, camera.model].filter(Boolean).join(' ').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((x) => x.length > 2); if (!names.length) return false;
  const its = (s) => names.some((x) => s.toLowerCase().includes(x));
  if (tags.encoder && !its(tags.encoder)) return false;
  if (camera.software && !/^v?\d/i.test(camera.software) && !its(camera.software)) return false;
  if (streams.some((s) => /\bLav[cf]|\bx26[45]|HandBrake/i.test(String(s.tags?.encoder ?? '')))) return false;
  if (!names.includes('apple') && streams.some((s) => /^Core Media\b/.test(String(s.tags?.handler_name ?? '')))) return false;
  const late = Date.parse(tags.creation_time) - Date.parse(tags['com.apple.quicktime.creationdate']);
  return !(late > ((Number(format?.duration) || 0) + 120) * 1000);
}
// "+12.3456-045.6789+010.000/" to { lat, lon, alt }.
export function iso6709(s) {
  const m = /^([+-]\d+(?:\.\d+)?)([+-]\d+(?:\.\d+)?)([+-]\d+(?:\.\d+)?)?/.exec(String(s ?? ''));
  if (!m) return null;
  const [lat, lon] = [Number(m[1]), Number(m[2])];
  if (!(Math.abs(lat) <= 90 && Math.abs(lon) <= 180)) return null;
  return { lat, lon, ...(m[3] ? { alt: Number(m[3]) } : {}) };
}

export async function inspect(file, field = 'path', { id } = {}) {
  let st;
  // `why` is the cause as ingest keeps it (ingest/why.mjs), `missing` or `broken` a tool at fault.
  const no = (fix, more = {}) => Object.assign(new Refusal({ field, fix }), more);
  try {
    st = await fsp.stat(file);
  } catch (e) {
    if (e.code === 'EACCES' || e.code === 'EPERM') throw no(`${file} cannot be read by the daemon (permissions).`, { why: e.code === 'EPERM' ? 'denied' : 'closed' });
    throw no(`${file} does not exist on this Mac: check the path, and give the absolute path of the file itself.`, { why: 'gone' });
  }
  if (!st.isFile()) throw new Refusal({ field, fix: `${file} is a folder, not a file: give the path of one video, still or sound file.` });
  try { await fsp.access(file, fs.constants.R_OK); } catch (e) {
    throw no(`${file} cannot be read by the daemon (permissions).`, { why: e.code === 'EPERM' ? 'denied' : 'closed' });
  }
  const ext = path.extname(file).toLowerCase();
  let probe;
  try {
    const { stdout } = await run('ffprobe', ['-v', 'error', ...inputOf(file), '-print_format', 'json', '-show_format', '-show_streams'], { timeoutMs: 30000 });
    probe = JSON.parse(stdout);
  } catch (e) {
    const tool = e.missing ?? e.broken;
    if (tool) {
      const s = needSaid('ffprobe', e.missing ? 'missing' : 'broken');
      throw no(`${s.say} on this Mac, so cut0 cannot look at the file: ${s.fix}`, { missing: e.missing, broken: e.broken });
    }
    const why = (e.stderr || e.message).split('\n').find((l) => /whitelist|Invalid data/.test(l)) ? 'not a plain video, still or sound file (playlists and lists of other files are refused)' : (e.stderr || e.message).split('\n')[0].trim();
    throw no(`ffprobe cannot read ${path.basename(file)} (${why}): give a video, still or sound file.`, { why: e.code === 'EPERM' ? 'denied' : e.code === 'EACCES' ? 'closed' : unread(e) });
  }
  const fmt = probe.format || {};
  const streams = probe.streams || [];
  // The picture: the largest video stream that decodes. Some cameras add a small preview or cover
  // track as another video stream; its index among the video streams is kept for -map 0:v:<index>.
  const videos = streams.filter((s) => s.codec_type === 'video');
  const pictures = videos.filter((s) => !s.disposition?.attached_pic && typeof s.codec_name === 'string' && !['', 'none', 'unknown'].includes(s.codec_name));
  const v = pictures.reduce((best, s) => ((s.width ?? 0) * (s.height ?? 0) > (best ? (best.width ?? 0) * (best.height ?? 0) : -1) ? s : best), null);
  const videoAt = v ? videos.indexOf(v) : 0;
  const audios = streams.filter((s) => s.codec_type === 'audio');
  const decoders = await audioDecoders();
  const soundAt = audios.findIndex((s) => decodableSound(s, decoders));
  const a = soundAt < 0 ? null : audios[soundAt];
  const undecodableSound = audios.length > 0 && !a;
  const hash = id ?? (await contentId(file)).id;
  const base = { hash, bytes: st.size };
  const isImage = IMAGE_OK.has(ext) || STILL_EXT.has(ext) || /_pipe$/.test(fmt.format_name || '');
  const tags = { ...(fmt.tags || {}) };
  const taken = tags['com.apple.quicktime.creationdate'] ?? null;
  const created = tags.creation_time ?? null;
  const sound = a ? { codec: a.codec_name, channels: a.channels ?? null, rate: Number(a.sample_rate) || null, stream: soundAt } : null;

  if (isImage && v) {
    // ffprobe names the tiles and the small pictures beside them, and not the whole.
    const tiled = TILED_EXT.has(ext) || /\bmov\b/.test(fmt.format_name || '');
    const size = tiled ? await stillSize(file) : null;
    // A browser shows an AVIF, and no HEIC whatever its name is.
    const proxy = !IMAGE_OK.has(ext) || (tiled && ext !== '.avif');
    return {
      ...base, type: 'image', width: size?.width ?? v.width ?? null, height: size?.height ?? v.height ?? null, duration: null, fps: null, ...(size ? { whole: true } : {}),
      codec: v.codec_name, proxy, reasons: proxy ? [`${IMAGE_OK.has(ext) ? 'heic' : ext.slice(1)} still, made into JPEG`] : [],
      status: proxy ? 'pending' : 'ready', poster_status: 'pending',
    };
  }
  if (v) {
    const reasons = [];
    const brand = fmt.tags?.major_brand;
    const pix = v.pix_fmt || '';
    const transfer = v.color_transfer || '';
    const interlaced = v.field_order && !['progressive', 'unknown'].includes(v.field_order);
    if (v.codec_name !== 'h264') reasons.push(`${v.codec_name} video`);
    if (pix && pix !== 'yuv420p' && pix !== 'yuvj420p') reasons.push(`pixel format ${pix}`);
    if (HDR_TRANSFER.has(transfer)) reasons.push(transfer === 'arib-std-b67' ? 'HLG HDR' : 'PQ HDR');
    if (interlaced) reasons.push('interlaced');
    if (a && a.codec_name !== 'aac') reasons.push(`${a.codec_name} sound`);
    if (undecodableSound) reasons.push('sound cannot be decoded');
    if (!/mp4/.test(fmt.format_name || '') || (brand && !MP4_BRANDS.has(brand))) reasons.push(brand === 'qt  ' ? 'QuickTime container' : `${fmt.format_name} container`);
    else if (!(await moovFirst(file))) reasons.push('MP4 index at the end');
    const rot = rotationOf(v);
    const sar = ratio(v.sample_aspect_ratio) || 1;
    let w = v.width, h = v.height;
    if (sar && sar !== 1) w = even(w * sar);
    if (Math.abs(rot) === 90 || Math.abs(rot) === 270) [w, h] = [h, w];
    const proxy = reasons.length > 0;
    const fps = round3(ratio(v.avg_frame_rate) || ratio(v.r_frame_rate));
    const rate = rateOf(v.avg_frame_rate && !v.avg_frame_rate.endsWith('/0') ? v.avg_frame_rate : v.r_frame_rate);
    const tc = v.tags?.timecode ?? tags.timecode ?? streams.find((s) => s.codec_type === 'data' && s.tags?.timecode)?.tags.timecode ?? null;
    const tcStart = tc && rate ? timecodeSeconds(tc, rate) : null;
    return {
      ...base, type: 'video', width: w, height: h, duration: round3(Number(fmt.duration) || Number(v.duration) || null), duration_exact: exactDuration(v),
      fps, rate: rate ? String(rate) : null, frames: Number(v.nb_frames) || null, codec: v.codec_name,
      audio: a ? a.codec_name : null, sound, ...(undecodableSound ? { sound_status: 'no decoder' } : {}), transfer: transfer || null,
      color: { primaries: v.color_primaries ?? null, transfer: transfer || null, matrix: v.color_space ?? null },
      field_order: v.field_order ?? null, rotation: rot, timecode: tc, tc_start: tcStart ? String(tcStart) : '0',
      taken, created, proxy, reasons, status: proxy ? 'pending' : 'ready', poster_status: 'pending',
      plan: { pix, sar, interlaced: !!interlaced, hdr: HDR_TRANSFER.has(transfer), deep: /1[02]/.test(pix), codedW: v.width, codedH: v.height, hasAudio: !!a, video: videoAt },
    };
  }
  if (a) {
    const proxy = !AUDIO_OK.has(a.codec_name);
    return {
      ...base, type: 'audio', width: null, height: null, duration: round3(Number(fmt.duration) || null), duration_exact: exactDuration(a), fps: null,
      codec: a.codec_name, audio: a.codec_name, sound, taken, created, proxy, reasons: proxy ? [`${a.codec_name} sound`] : [],
      status: proxy ? 'pending' : 'ready', poster_status: 'none',
    };
  }
  if (audios.length) throw no(`${path.basename(file)} has sound, but no sound stream with a codec ffmpeg can decode.`, { why: 'kind' });
  throw no(`${path.basename(file)} has no picture or sound that ffprobe can read.`, { why: 'kind' });
}

// The proxy's video bit rate: 8 Mb/s for 1080p30 (or 3 Mb/s for compact 720p30), scaled by pixels
// a second, and never more than the source's own bit rate (a proxy is never larger than its source).
export function proxyRate(m, outW, outH, fps, proxySize = '1080p') {
  const compact = proxySize === '720p';
  const base = compact ? 3e6 * (outW * outH * fps) / (1280 * 720 * 30) : 8e6 * (outW * outH * fps) / (1920 * 1080 * 30);
  const rate = compact ? Math.min(8e6, Math.max(8e5, Math.round(base))) : Math.min(20e6, Math.max(1.5e6, Math.round(base)));
  const source = m.bytes && m.duration ? (m.bytes * 8) / m.duration : null;
  return source ? Math.min(rate, Math.max(5e5, Math.round(source))) : rate;
}

export const SMALL = 640; const SMALL_RATE = 1_200_000; const SMALL_GOP = 14; // the encoder of the Mac puts one more between two
// by: 'chip' decodes, makes small and turns on the chip; 'half' decodes on the processor and does the rest there, for HDR the chip
// cannot decode; 'processor' does all of it but the encoding, and keeps HDR as flat as it lies in the file.
// proxySize 'small': a copy to take stills from (small-copies.mjs), every picture at its own time and a key frame each 15.
function videoArgs(src, out, m, { by, proxySize = '1080p' }) {
  const p = m.plan ?? {};
  const small = proxySize === 'small';
  const long = Math.max(m.width, m.height);
  const maxDim = small ? SMALL : proxySize === '720p' ? 1280 : 1920;
  const scale = long > maxDim ? maxDim / long : 1;
  const outW = even(m.width * scale);
  const outH = even(m.height * scale);
  // Interlaced sources are deinterlaced one frame per field, so 60i stays 59.94p.
  const fps = (m.fps || 30) * (p.interlaced && by === 'processor' ? 2 : 1);
  const rate = small ? SMALL_RATE : proxyRate(m, outW, outH, fps, proxySize);
  const args = ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y'];
  let vf;
  // HDR or 10-bit is tone mapped to SDR Rec. 709 on the GPU. What is SDR already keeps its colours.
  const sdr = p.hdr || p.deep ? ':color_matrix=bt709:color_primaries=bt709:color_transfer=bt709' : '';
  if (by === 'half') {
    args.push('-init_hw_device', 'videotoolbox=mac', '-filter_hw_device', 'mac');
    vf = ['format=p010le', 'hwupload', `scale_vt=w=${outW}:h=${outH}${sdr}`];
  } else if (by === 'chip') {
    // Decoded and made small there, then turned upright: ffmpeg does not turn what lies on the chip.
    args.push(...ON_CHIP);
    const turned = Math.abs(m.rotation) === 90 || Math.abs(m.rotation) === 270;
    const codedW = turned ? outH : outW;
    const codedH = turned ? outW : outH;
    // By halves first: the chip leaves out lines where it makes a picture much smaller at once.
    vf = [...(small ? scaled(halves(turned ? { width: m.height, height: m.width } : m, SMALL / 2)) : []), `scale_vt=w=${codedW}:h=${codedH}${sdr}`];
    if (m.rotation === -90 || m.rotation === 270) vf.push('transpose_vt=dir=clock');
    else if (m.rotation === 90 || m.rotation === -270) vf.push('transpose_vt=dir=cclock');
    else if (Math.abs(m.rotation) === 180) vf.push('transpose_vt=dir=reversal');
  } else {
    vf = [];
    if (p.interlaced) vf.push('bwdif=mode=send_field');
    if (p.sar && p.sar !== 1) vf.push('scale=trunc(iw*sar/2)*2:ih', 'setsar=1');
    if (scale < 1) vf.push(`scale=${outW}:${outH}`);
    vf.push('format=yuv420p');
  }
  const audioRate = proxySize === '720p' ? '128k' : '160k';
  const audioArgs = Number.isInteger(m.soundStream) ? ['-c:a', 'aac', '-b:a', audioRate, '-ac', '2'] : ['-an'];
  args.push(...inputOf(src), '-map', pictureMap(m), ...soundMap(m.soundStream), '-vf', vf.join(','),
    ...(small ? ['-fps_mode', 'passthrough', '-enc_time_base', 'demux'] : []),
    '-c:v', 'h264_videotoolbox', '-a53cc', '0', '-b:v', String(rate), '-g', String(small ? SMALL_GOP : Math.max(1, Math.round(fps / 2))),
    ...audioArgs, '-movflags', '+faststart', '-f', 'mp4', out);
  return args;
}

// Sound decoded from a lossy codec can come late by its encoder's priming (a file such as raw AAC,
// or an MP3 with no gapless header, does not say how much) and spreads over a decoded frame, so a
// held range is silenced from a pad before it to a pad after it: PAD_SAMPLES at the sound's rate,
// and at least LOSSY_PAD_S. That is more than the priming plus one decoded frame of the codecs cut0
// reads, in samples at the rate they decode to (AAC LC 2112 + 2048, HE-AAC twice its core's 2112 +
// 2048 with the SBR delay, MP3 1105 + 1152, Opus 312 + 5760, Vorbis 8192). A copy made from cut0's
// own proxy (AAC at the source's rate) counts as lossy; a sound of no known rate is padded as 8 kHz.
const LOSSY_PAD_S = 0.25;
const PAD_SAMPLES = 12000;
const LOSSLESS = /^(pcm_|flac$|alac$|wavpack$|tta$)/;
export const padOf = (m, base) => (base === m.path && LOSSLESS.test(m.audio ?? '') ? 0 : Math.max(LOSSY_PAD_S, PAD_SAMPLES / (m.sound?.rate > 0 ? m.sound.rate : 8000)));

const HELD_MUTE_FRAME = 64;

// A picture made with the encoder of the Mac, or with libx264 where that cannot be opened: all of its sessions are taken by other
// programs, or it has none, as in a virtual machine.
const NO_ENCODER = /h264_videotoolbox[^\n]*(?:cannot create compression session|error while opening encoder)|unknown encoder 'h264_videotoolbox'/i;
async function encoded(args, { log, hash }, opts) {
  try { return await ffmpeg(args, opts); } catch (e) {
    if (e.name === 'AbortError' || !args.includes('h264_videotoolbox') || !NO_ENCODER.test(e.stderr ?? '') || !(await hasEncoder('libx264'))) throw e;
    log(`the hardware encoder cannot be opened for ${hash}, using libx264: ${String(e.stderr).split('\n')[0]}`);
    return ffmpeg(args.flatMap((a) => (a === 'h264_videotoolbox' ? ['libx264', '-preset', 'veryfast'] : [a])), opts);
  }
}

// Black and silence the held ranges of a playable file. The source is never served for held media.
async function makeHeld(m, base, proxyDir, sound = ['-map', '0:a:0?'], picture = '0:v:0?', { log = () => {} } = {}) {
  const tag = holdTag(m.hold);
  const ext = m.type === 'audio' ? '.m4a' : '.mp4';
  const out = path.join(proxyDir, `${m.hash}-held-${tag}${ext}`);
  if (fs.existsSync(out)) return { out, noDecoder: false };
  const tmp = `${out}.part-${process.pid}-${crypto.randomBytes(4).toString('hex')}${ext}`;
  const when = whileIn(m.hold);
  const pad = padOf(m, base);
  const muteRate = m.sound?.rate > 0 ? m.sound.rate : 100;
  const frameBefore = HELD_MUTE_FRAME / muteRate;
  const padded = m.hold.map(([a, b]) => [a - pad <= 0 ? -10 : Math.max(0, a - pad), b + pad]);
  const heard = whileIn(padded, { before: frameBefore });
  // Decoded on the chip and brought over whole, so that every dot of what is held is painted over as before.
  let chip = m.type === 'video' && !!await shapeOf(base, Number(/^0:v:(\d+)$/.exec(picture)?.[1] ?? 0));
  const build = (withSound) => {
    const args = ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', ...(chip ? ['-hwaccel', 'videotoolbox'] : []), ...inputOf(base), '-map', picture, ...(withSound ? sound : [])];
    if (m.type === 'video') {
      const fps = m.fps || 30;
      args.push('-vf', `drawbox=x=0:y=0:w=iw:h=ih:color=black:t=fill:enable='${when}',format=yuv420p`,
        '-c:v', 'h264_videotoolbox', '-a53cc', '0', '-b:v', String(proxyRate(m, m.width, m.height, fps)),
        '-g', String(Math.max(1, Math.round(fps / 2))));
    }
    // Re-chunk decoded audio into short frames and zero every frame touching a padded held range.
    if (withSound) args.push('-af', `asetnsamples=n=${HELD_MUTE_FRAME}:p=0,volume=0:precision=fixed:enable='${heard}'`, '-c:a', 'aac', '-b:a', '160k');
    else if (m.type === 'video') args.push('-an');
    args.push('-movflags', '+faststart', '-f', 'mp4', tmp);
    return args;
  };
  const withSound = sound.length > 0 && (m.type === 'audio' || m.audio !== null || base === m.path);
  let noDecoder = false;
  const make = async (heard) => {
    if (chip) {
      try { if (!faulty((await encoded(build(heard), { log, hash: m.hash })).stderr)) return; } catch (e) { if (endsIt(e) || isNoDecoderError(e)) throw e; }
      chip = false;
    }
    await encoded(build(heard), { log, hash: m.hash });
  };
  try {
    try {
      await make(withSound);
    } catch (e) {
      if (m.type !== 'video' || !withSound || !isNoDecoderError(e)) throw e;
      log(`sound cannot be decoded for ${m.hash}, making a picture-only held copy: ${String(e.stderr || e.message).split('\n')[0]}`);
      noDecoder = true;
      await make(false);
    }
    await fsp.rename(tmp, out);
  } catch (e) {
    await fsp.rm(tmp, { force: true }).catch(() => {});
    throw e;
  }
  return { out, noDecoder };
}

const HELD_REASON = 'held ranges blacked out and silenced';

// HEVC a browser may play as it is once it sits in an MP4 with its index first: progressive,
// square pixels, and nothing else wrong but the container, the index, 10 bits, HLG or the sound.
const REMUX_OK = [/^hevc video$/, /^pixel format yuv420p10le$/, /^HLG HDR$/, / container$/, /^MP4 index at the end$/, / sound$/, /^sound cannot be decoded$/];
export function remuxable(m) {
  return m.type === 'video' && m.codec === 'hevc' && !m.plan?.interlaced && (m.plan?.sar ?? 1) === 1 && !Array.isArray(m.hold)
    && (m.reasons ?? []).every((r) => REMUX_OK.some((re) => re.test(r)));
}

// The HEVC stream copied as it is into an MP4 with its index first; sound other than AAC becomes AAC.
export async function makeRemux(m, { proxyDir, log = () => {}, onProgress } = {}) {
  fs.mkdirSync(proxyDir, { recursive: true });
  const out = path.join(proxyDir, `${m.hash}.hvc1.mp4`);
  const hadNoDecoder = m.sound_status === 'no decoder' || (m.reasons ?? []).includes('sound cannot be decoded');
  if (fs.existsSync(out)) {
    return hadNoDecoder
      ? { out, note: 'HEVC as it is, in MP4; sound cannot be decoded', sound_status: 'no decoder' }
      : { out, note: 'HEVC as it is, in MP4' };
  }
  const tmp = `${out}.part-${process.pid}-${crypto.randomBytes(4).toString('hex')}.mp4`;
  const probed = await soundInfoOf(m);
  let k = probed.index;
  let noDecoder = probed.undecodable || hadNoDecoder;
  const runRemux = (stream) => {
    const audioArgs = Number.isInteger(stream) ? (m.audio === 'aac' ? ['-c:a', 'copy'] : ['-c:a', 'aac', '-b:a', '160k', '-ac', '2']) : ['-an'];
    return ffmpeg(['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', ...inputOf(m.path), '-map', pictureMap(m), ...soundMap(stream),
      '-c:v', 'copy', '-tag:v', 'hvc1', ...audioArgs, '-movflags', '+faststart', '-f', 'mp4', tmp], { onProgress, duration: m.duration });
  };
  try {
    try {
      await runRemux(k);
    } catch (e) {
      if (k === null || !isNoDecoderError(e)) throw e;
      log(`sound cannot be decoded for ${m.hash}, remuxing picture only: ${String(e.stderr || e.message).split('\n')[0]}`);
      k = null;
      noDecoder = true;
      await runRemux(null);
    }
    await fsp.rename(tmp, out);
  } catch (e) {
    await fsp.rm(tmp, { force: true }).catch(() => {});
    throw e;
  }
  return noDecoder
    ? { out, note: 'HEVC as it is, in MP4; sound cannot be decoded', sound_status: 'no decoder' }
    : { out, note: 'HEVC as it is, in MP4' };
}

// Make the proxy a browser can play. Returns { out, note }. Reuses a finished proxy of the same file, but for a still where `anew` is asked.
export async function makeProxy(m, { anew = false, proxyDir, log = () => {}, onProgress, proxySize = m?.proxySize ?? '1080p' } = {}) {
  fs.mkdirSync(proxyDir, { recursive: true });
  if (Array.isArray(m.hold)) {
    const own = m.reasons.filter((r) => r !== HELD_REASON);
    const baseMade = own.length ? await makeProxy({ ...m, hold: undefined, reasons: own }, { proxyDir, log, onProgress, proxySize }) : null;
    const base = baseMade ? baseMade.out : m.path;
    const probed = baseMade ? null : m.type === 'image' ? { index: null, undecodable: false } : await soundInfoOf(m);
    if (m.type === 'audio' && !baseMade && probed.index === null) throw new Error('no sound stream ffmpeg can decode: each audio stream lacks a codec');
    const noAudio = baseMade?.sound_status === 'no decoder' || (probed && probed.index === null) || (baseMade && m.type === 'video' && m.audio === null && m.plan?.hasAudio === false);
    const sound = noAudio ? [] : baseMade ? ['-map', '0:a:0?'] : soundMap(probed.index);
    const picture = !baseMade && m.type === 'video' ? pictureMap(m) : '0:v:0?';
    const held = await makeHeld(m, base, proxyDir, sound, picture, { log });
    const noDecoder = baseMade?.sound_status === 'no decoder' || probed?.undecodable || held.noDecoder || m.sound_status === 'no decoder' || (m.reasons ?? []).includes('sound cannot be decoded');
    return { out: held.out, note: noDecoder ? 'sound cannot be decoded' : null, ...(noDecoder ? { sound_status: 'no decoder' } : {}), held_tag: holdTag(m.hold) };
  }
  const ext = m.type === 'image' ? '.jpg' : m.type === 'audio' ? '.m4a' : '.mp4';
  const out = path.join(proxyDir, m.hash + ext);
  const hadNoDecoder = m.sound_status === 'no decoder' || (m.reasons ?? []).includes('sound cannot be decoded');
  if (fs.existsSync(out) && !(anew && m.type === 'image')) return hadNoDecoder ? { out, note: 'sound cannot be decoded', sound_status: 'no decoder' } : { out, note: null };
  const tmp = `${out}.part-${process.pid}-${crypto.randomBytes(4).toString('hex')}${ext}`;
  let note = null;
  let noDecoder = hadNoDecoder;
  try {
    if (m.type === 'image') {
      await jpegOf(m.path, tmp);
    } else if (m.type === 'audio') {
      const k = await streamOf(m);
      if (k === null) throw new Error('no sound stream ffmpeg can decode: each audio stream lacks a codec');
      await ffmpeg(['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', ...inputOf(m.path), '-map', `0:a:${k}`, '-vn', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', '-f', 'mp4', tmp],
        { onProgress, duration: m.duration });
    } else {
      // HDR and 10 bits always went to the chip. The rest does where it can take it: not interlaced, not mirrored, square dots.
      const flat = !(m.plan?.hdr || m.plan?.deep);
      const shape = flat && !m.plan?.interlaced ? await shapeOf(m.path, m.plan?.video ?? 0) : null;
      const ways = !flat ? ['chip', 'half', 'processor'] : shape?.square && shape.brought === 'nv12' ? ['chip', 'processor'] : ['processor'];
      const probed = proxySize === 'small' ? { index: null } : await soundInfoOf(m);
      let soundStream = probed.index;
      if (probed.undecodable) noDecoder = true;
      const encodeVideo = async (stream) => {
        for (const by of ways) {
          const args = videoArgs(m.path, tmp, { ...m, soundStream: stream }, { by, proxySize });
          if (by === 'processor') {
            await encoded(args, { log, hash: m.hash }, { onProgress, duration: m.duration });
            return flat ? null : 'not tone mapped (software fallback)';
          }
          try {
            // What lies on the chip is out of the reach of libx264: that is decoded anew, by the next way.
            const { stderr } = await ffmpeg(args, { onProgress, duration: m.duration });
            if (by !== 'chip' || !faulty(stderr)) return null;
            log(`the chip said something of ${m.hash}, so the processor decodes it: ${stderr.trim().split('\n')[0]}`);
          } catch (e) {
            if (endsIt(e) || (stream !== null && isNoDecoderError(e))) throw e;
            log(`hardware proxy failed for ${m.hash} (${by}), trying the next way: ${String(e.stderr || e.message).split('\n')[0]}`);
          }
        }
        return null;
      };
      try {
        note = await encodeVideo(soundStream);
      } catch (e) {
        if (soundStream === null || !isNoDecoderError(e)) throw e;
        log(`sound cannot be decoded for ${m.hash}, making a picture-only proxy: ${String(e.stderr || e.message).split('\n')[0]}`);
        soundStream = null;
        noDecoder = true;
        note = await encodeVideo(null);
      }
    }
    await fsp.rename(tmp, out);
  } catch (e) {
    await fsp.rm(tmp, { force: true }).catch(() => {});
    throw e;
  }
  if (noDecoder) {
    note = note ? `sound cannot be decoded; ${note}` : 'sound cannot be decoded';
    return { out, note, sound_status: 'no decoder' };
  }
  return { out, note };
}

// A poster time outside every held range.
function posterTime(m) {
  const dur = m.duration || 0;
  const inHold = (t) => Array.isArray(m.hold) && m.hold.some(([a, b]) => t >= a && t <= b);
  const tries = [Math.min(1, dur / 3), ...(Array.isArray(m.hold) ? m.hold.map(([, b]) => b + 0.25) : [])];
  return tries.find((t) => t < dur && !inHold(t)) ?? null;
}

export async function makePoster(m, served, { posterDir, anew = false }) {
  fs.mkdirSync(posterDir, { recursive: true });
  const at = m.type === 'video' ? posterTime(m) : 0;
  if (at === null) throw new Error('every moment is held: no poster');
  const tag = Array.isArray(m.hold) ? `-held-${holdTag(m.hold)}` : '';
  const out = path.join(posterDir, `${m.hash}${tag}.jpg`);
  if (fs.existsSync(out) && !anew) return { out, at };
  const tmp = `${out}.part-${process.pid}-${crypto.randomBytes(4).toString('hex')}.jpg`;
  const args = (way) => ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', ...way.first, ...(m.type === 'video' ? ['-ss', String(at)] : []),
    ...inputOf(served), '-frames:v', '1', '-vf', `${way.vf}scale='min(640,iw)':-2`, '-q:v', '3', '-f', 'image2', tmp];
  try {
    // An upright clip is made 640 wide, so it is longer than that.
    if (m.type === 'video') await picturesTo(served, [tmp], { long: 640 * Math.max(1, (m.height || 1) / (m.width || 1)) }, args);
    else await ffmpeg(args({ first: [], vf: '' }));
    await fsp.rename(tmp, out);
  } catch (e) {
    await fsp.rm(tmp, { force: true }).catch(() => {});
    throw e;
  }
  return { out, at };
}

// Apply the hold on a file to an inspected item: hold true is never served; ranges are blacked out and silenced.
export function withHold(m, field = 'hold') {
  if (!m.hold) return { ...m, reasons: (m.reasons ?? []).filter((r) => r !== HELD_REASON), proxy: (m.reasons ?? []).some((r) => r !== HELD_REASON) };
  if (m.hold === true) return { ...m, status: 'held', poster_status: 'held', proxy: false };
  if (m.type === 'image') throw new Refusal({ field, fix: 'hold ranges apply to video or sound; for a still use "hold": true.' });
  return { ...m, proxy: true, status: 'pending', reasons: [...m.reasons, HELD_REASON] };
}

const preSerializedJson = new WeakMap();
const cachedPushedIds = new WeakMap();
export function attachJsonBuf(obj, buf) {
  if (obj && typeof obj === 'object' && (Buffer.isBuffer(buf) || (Array.isArray(buf) && buf.length > 0 && buf.every(Buffer.isBuffer)))) {
    preSerializedJson.set(obj, buf);
  }
  return obj;
}
// An answer its read keeps and gives again as it is: its bytes are made when it is first sent, and
// not at all where only a part of it ever is (board-slim.mjs).
const keptJson = new WeakSet();
export function lazyJson(obj) { keptJson.add(obj); return obj; }
export function getJsonBuf(obj) {
  return obj && typeof obj === 'object' ? (preSerializedJson.get(obj) ?? null) : null;
}
export function jsonBufLength(obj) {
  const b = getJsonBuf(obj);
  if (!b) return null;
  if (Buffer.isBuffer(b)) return b.length;
  let total = 0;
  for (let i = 0; i < b.length; i++) total += b[i].length;
  return total;
}
export function attachPushedIds(obj, ids) {
  if (obj && typeof obj === 'object' && Array.isArray(ids)) cachedPushedIds.set(obj, ids);
  return obj;
}
export function getPushedIds(obj) {
  return obj && typeof obj === 'object' ? (cachedPushedIds.get(obj) ?? null) : null;
}

export function sendJson(res, status, body, headers = {}) {
  const cached = getJsonBuf(body);
  if (Array.isArray(cached)) {
    let len = 0;
    for (let i = 0; i < cached.length; i++) len += cached[i].length;
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': len, 'cache-control': 'no-store', ...headers });
    for (let i = 0; i < cached.length - 1; i++) res.write(cached[i]);
    res.end(cached[cached.length - 1]);
    return;
  }
  const data = cached ?? Buffer.from(JSON.stringify(body));
  if (!cached && body && typeof body === 'object' && keptJson.has(body)) attachJsonBuf(body, data);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': data.length, 'cache-control': 'no-store', ...headers });
  res.end(data);
}

// RFC 9110 single byte ranges: 206 with Content-Range, 416 with bytes */size, 200 when Range is absent or ignored.
export function parseRange(header, size) {
  if (!header) return null;
  const m = /^\s*bytes\s*=\s*(.+)$/i.exec(header);
  if (!m) return null; // another unit: ignore the header
  const specs = m[1].split(',').map((s) => s.trim()).filter(Boolean);
  if (specs.length !== 1) return specs.length === 0 ? 'bad' : null; // several ranges: serve the whole file
  const r = /^(\d*)-(\d*)$/.exec(specs[0]);
  if (!r || (r[1] === '' && r[2] === '')) return 'bad';
  if (size === 0) return 'bad';
  if (r[1] === '') {
    const n = Number(r[2]);
    if (n === 0) return 'bad';
    return { start: Math.max(0, size - n), end: size - 1 };
  }
  const start = Number(r[1]);
  const end = r[2] === '' ? size - 1 : Math.min(Number(r[2]), size - 1);
  if (start >= size || end < start) return 'bad';
  return { start, end };
}

// Open a file to serve, then check what was opened. With pathOf (the kernel's path for the open
// descriptor), the file actually opened must sit inside one of the roots (openedInside()), however
// its path was resolved: a folder above it swapped for a link leads to a file outside them, which
// is refused. Where the kernel's path could not be told in time, nothing is served either, and the
// answer is 503: asked again it may be.
// Without pathOf, the open file must be the one its real path names (same device and inode), that
// real path the stored path, inside a root; that check can still lose a race with a fast swap.
// Returns { fh, st } or { status, body }.
export async function openChecked(file, roots, { pathOf } = {}) {
  let fh;
  try { fh = await fsp.open(file, READ_NOFOLLOW_FLAGS); } catch (e) {
    return e.code === 'ENOENT' ? { status: 404, body: { error: 'file is gone' } } : { status: 403, body: { error: 'refused', line: 'This file cannot be opened safely.' } };
  }
  const refuse = async (status, body) => { await fh.close().catch(() => {}); return { status, body }; };
  const st = await fh.stat();
  if (!st.isFile()) return refuse(403, { error: 'refused', line: 'Not a file.' });
  const outside = { error: 'refused', line: 'This file is no longer where it was checked, or is outside the served folders.' };
  if (pathOf) {
    const at = await pathOf(fh.fd, st);
    if (!at) return refuse(503, { error: 'busy', line: 'cut0 could not check in time where this file lies. Ask for it again.' });
    if (roots && !(await openedInside(at, st, file, roots))) return refuse(403, outside);
    return { fh, st };
  }
  let real;
  let named;
  try {
    real = await fsp.realpath(file);
    named = await fsp.stat(real);
  } catch { return refuse(404, { error: 'file is gone' }); }
  if (named.dev !== st.dev || named.ino !== st.ino || real !== file || (roots && !inside(real, roots))) {
    return refuse(403, { error: 'refused', line: 'This file is no longer where it was checked, or is outside the served folders.' });
  }
  return { fh, st };
}

// Serve one file with Range, opened and checked by openChecked().
export async function serveFile(req, res, file, type, { roots, pathOf } = {}) {
  const opened = await openChecked(file, roots, { pathOf });
  if (!opened.fh) return sendJson(res, opened.status, opened.body);
  const { fh, st } = opened;
  const etag = `"${st.size.toString(16)}-${Math.floor(st.mtimeMs).toString(16)}"`;
  const base = {
    'content-type': type, 'accept-ranges': 'bytes', etag, 'last-modified': st.mtime.toUTCString(),
    'cache-control': 'private, max-age=0, must-revalidate', 'x-content-type-options': 'nosniff',
  };
  let range = parseRange(req.headers.range, st.size);
  const ifRange = req.headers['if-range'];
  if (range && ifRange && ifRange !== etag && ifRange !== base['last-modified']) range = null;
  if (range === 'bad') {
    await fh.close();
    res.writeHead(416, { ...base, 'content-range': `bytes */${st.size}`, 'content-length': 0 });
    return res.end();
  }
  if (!range && req.headers['if-none-match'] === etag) {
    await fh.close();
    res.writeHead(304, base);
    return res.end();
  }
  const { start, end } = range || { start: 0, end: st.size - 1 };
  const headers = { ...base, 'content-length': st.size === 0 ? 0 : end - start + 1 };
  if (range) headers['content-range'] = `bytes ${start}-${end}/${st.size}`;
  // A client that went away while the file was checked gets nothing more.
  if (res.destroyed) { await fh.close(); return undefined; }
  res.writeHead(range ? 206 : 200, headers);
  if (req.method === 'HEAD' || st.size === 0) { await fh.close(); return res.end(); }
  // A response that ends early (the player seeks away) or fails destroys the read, which closes the file.
  pipeline(fh.createReadStream({ start, end }), res, () => {});
}

// The tag of a held copy: its held ranges and how it is made (HELD_COPY), so a copy made before a
// change to how held ranges are covered is made again before it is served.
const HELD_COPY = 4;
export const holdTag = (hold) => crypto.createHash('sha1').update(`${HELD_COPY}\n${JSON.stringify(hold)}`).digest('hex').slice(0, 8);

// Said while a playback copy that was put away (space.mjs) is made again.
export const AGAIN_LINE = 'This clip was not played for a while, so its playback copy is being made again; try again in a few seconds.';

// Serve one media item by its status and the hold on its file now. A file held whole is never
// served; one with held ranges is served only from a copy made with exactly those ranges blacked out.
export function serveMedia(req, res, m, which, { hold = null, roots, onStale, pathOf } = {}) {
  if (!m) return sendJson(res, 404, { error: 'no such media' });
  if (hold === true) return sendJson(res, 403, { held: true, line: 'This media is held: it is never shown or served.' });
  if (m.status === 'no decoder') {
    if (which === 'poster') return sendJson(res, 404, { error: 'no poster for this media', status: m.poster_status });
    return sendJson(res, 422, { status: 'no decoder', sound_status: m.sound_status ?? 'no decoder', line: m.note || 'This file has sound ffmpeg cannot decode.' });
  }
  if (Array.isArray(hold) && m.held_tag !== holdTag(hold)) {
    onStale?.();
    return sendJson(res, 503, { status: 'pending', line: 'A hold changed; a copy with the held ranges blacked out is being made.' }, { 'retry-after': '2' });
  }
  if (which === 'poster') {
    if (m.poster_status === 'pending') return sendJson(res, 503, { status: 'pending' }, { 'retry-after': '2' });
    if (m.poster_status !== 'ready' || !m.poster) return sendJson(res, 404, { error: 'no poster for this media', status: m.poster_status });
    return serveFile(req, res, m.poster, 'image/jpeg', { roots, pathOf });
  }
  if (m.status === 'pending') return sendJson(res, 503, { status: 'pending', line: 'The proxy is being made; try again in a few seconds.' }, { 'retry-after': '2' });
  if (m.status === 'failed') return sendJson(res, 500, { status: 'failed', error: m.error });
  if (m.status !== 'ready') return sendJson(res, 404, { error: 'not ready', status: m.status });
  const file = m.serve || m.path;
  return serveFile(req, res, file, MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', { roots, pathOf });
}
