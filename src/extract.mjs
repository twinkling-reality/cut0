// MediaExtractor: the local tools that measure media. ffmpeg measures loudness and motion; a small
// Swift tool (native/cut0-extract.swift, built on first use with swiftc) runs Apple's SoundAnalysis,
// SpeechTranscriber and Vision, and measures the shape of songs with Accelerate. Every tool runs
// niced, reads only local files and reports progress.
import { alive } from './folder-lock.mjs';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { adopt, jobNow } from './heavy/job.mjs';
import { ffmpeg, run, nicedCmd, inputOf, toolVersion, whileIn, down6, up6, qosNow, withQos, soundRateOf, jobSignalNow, killOnAbort, tookTooLong } from './media.mjs';
import { readMarks } from './clip-marks-read.mjs';
import { readShots } from './clip-read.mjs';
import { readRegularNoFollow } from './io-safe.mjs';
import { whichOn, runProgram } from './doctor-probes.mjs';
import { EAR_RATE, startEar } from './song-ear.mjs';
import { heardIn, withoutParts } from './song-cutter.mjs';
import { wavSamples } from './word-times.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const SWIFT_SOURCE = path.join(HERE, '..', 'native', 'cut0-extract.swift');
// What is asked of voices beyond the words: built as the other is, by the first clip that needs it.
export const VOICE_SOURCE = path.join(HERE, '..', 'native', 'cut0-voice.swift');
// CoreML lays a copy of its models, 200 MB and more, into the temporary folder for each program that reads faces, and a program that is
// killed leaves them there. They carry its number, so what it left is taken away once it has ended. Gives how many.
export async function modelsLeft(pid, dir = os.tmpdir()) {
  if (!Number.isInteger(pid)) return 0;
  const own = new RegExp(`^onnxruntime-[0-9A-Fa-f-]{36}-${pid}-`); const left = (await fsp.readdir(dir)).filter((n) => own.test(n));
  for (const n of left) await fsp.rm(path.join(dir, n), { recursive: true, force: true });
  return left.length;
}
// cut0 may end before such a program has: then nobody is there to do it. So the numbers of the programs are kept in a file,
// and what those left that have ended since is taken away before the next one starts. One whose number still runs is kept.
export async function modelsOfEnded(file, dir = os.tmpdir()) {
  const noted = readersNoted(file); const ended = noted.filter((pid) => !alive(pid)); let n = 0;
  for (const pid of ended) n += await modelsLeft(pid, dir);
  if (ended.length) noteReaders(file, readersNoted(file).filter((pid) => !ended.includes(pid)));
  return n;
}
const readersNoted = (file) => { try { const l = JSON.parse(fs.readFileSync(file, 'utf8')); return Array.isArray(l) ? l.filter((pid) => Number.isInteger(pid) && pid > 1) : []; } catch { return []; } };
const noteReaders = (file, pids) => fs.writeFileSync(file, JSON.stringify([...new Set(pids)]));
export const noteReader = (file, pid) => { if (Number.isInteger(pid)) noteReaders(file, [...readersNoted(file), pid]); };
export const FACES_REID_SCRIPT = path.join(HERE, '..', 'native', 'faces-reid.py');

export function findOnnxPython() {
  const candidates = [
    process.env.CUT0_PYTHON,
    '/usr/local/bin/python3.11',
    '/Library/Frameworks/Python.framework/Versions/3.11/bin/python3.11',
    '/opt/homebrew/bin/python3.11',
    'python3',
  ].filter(Boolean);
  for (const p of candidates) {
    if (p === 'python3' || fs.existsSync(p)) return p;
  }
  return 'python3';
}
// BS.1770 K-weighting at 48 kHz: the high shelf, then the high pass.
const K_WEIGHT = 'biquad=b0=1.53512485958697:b1=-2.69169618940638:b2=1.19839281085285:a0=1:a1=-1.69065929318241:a2=0.73248077421585,'
  + 'biquad=b0=1:b1=-2:b2=1:a0=1:a1=-1.99004745483398:a2=0.99007225036621';
const BLOCK = 0.05; // seconds per loudness block (2400 samples at 48 kHz)
export const MUSIC_RATE = 22050; // a song is decoded to this rate (mono) for the music analysis
const EAR_MAX_S = 900; // of a song so much is heard for where its voice is
export const MUSIC_MAX_S = 1800; // and at most this much of it: a sound longer than this is a recording, not a song
const MUSIC_TIMEOUT_MS = 10 * 60 * 1000; // the music analysis of one song is stopped after this long
const MUTE_FRAME = 128; // samples per frame of a decode with ranges muted (see wav)
// Held sound spreads past a range through the resampler by at most RESAMPLE_PAD_S, or, from a
// low-rate source, RESAMPLE_TAPS samples of it (its filter reaches further at a lower rate). A
// source of unknown rate is padded for MIN_SOURCE_RATE (100 Hz: 200 ms), covering rates down to it.
const RESAMPLE_PAD_S = 0.01;
const RESAMPLE_TAPS = 20;
export const MIN_SOURCE_RATE = 100;
const REBUILD_MS = 10 * 60 * 1000;
// How long the build may take: half a minute on a Mac with room. On a very full one it took more than five, and one that is stopped begins at nothing.
const BUILD_MS = 20 * 60 * 1000;

// The ranges to silence in the decode the music analysis reads, and the ranges then silent in it.
// Held sound spreads past a range: through the resampler (RESAMPLE_PAD_S, RESAMPLE_TAPS at the
// source's rate) and, from a lossy codec,
// over its priming and a decoded frame (pad, as the held copy pads it: padOf in media.mjs). So each
// range is silenced widened by both (mute), in frames of MUTE_FRAME samples at `rate` (see wav):
// muted is every sample time silent in the decode, from the first silent frame to the last, closed.
export function muteSpan(ranges, { pad = 0, rate = MUSIC_RATE, sourceRate } = {}) {
  const join = (list) => list.slice().sort((x, y) => x[0] - y[0]).reduce((out, [a, b]) => {
    const last = out[out.length - 1];
    if (last && a <= last[1]) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
    return out;
  }, []);
  const w = pad + Math.max(RESAMPLE_PAD_S, RESAMPLE_TAPS / (sourceRate > 0 ? sourceRate : MIN_SOURCE_RATE));
  const mute = join((ranges ?? []).map(([a, b]) => [Math.max(0, down6(a - w)), up6(b + w)]));
  const d = MUTE_FRAME / rate;
  // The frames whose start is within [a - d, b], as whileIn writes the bounds; counted so as to say
  // no more is silent than is.
  const muted = join(mute.map(([a, b]) => {
    const first = Math.ceil((down6(a - d) * rate) / MUTE_FRAME + 1e-9);
    const last = Math.floor((up6(b) * rate) / MUTE_FRAME - 1e-9);
    return [up6(Math.max(0, first) * d), down6(((last + 1) * MUTE_FRAME - 1) / rate)];
  }));
  return { mute, muted };
}

// A path inside a filter graph option: quote the characters the graph parser treats as syntax.
const graphPath = (p) => p.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/:/g, '\\:').replace(/,/g, '\\,');
const r2 = (x) => Math.round(x * 100) / 100;
const r3 = (x) => Math.round(x * 1000) / 1000;
const log10 = (x) => Math.log10(x);
const lufs = (ms) => (ms > 0 ? -0.691 + 10 * log10(ms) : -Infinity);

// Run the Swift tool: JSON lines on stdout, {"progress": x} lines reported, the {"done": true} line returned.
// With timeoutMs, the tool is stopped after that long.
function runLines(bin, args, { input, onProgress, onItem, timeoutMs, signal } = {}) {
  const sig = signal ?? jobSignalNow();
  if (sig?.aborted) return Promise.reject(Object.assign(new Error('cut0-extract aborted'), { name: 'AbortError' }));
  return new Promise((resolve, reject) => {
    const child = spawn(...nicedCmd(bin, args), { stdio: ['pipe', 'pipe', 'pipe'] });
    adopt(child);
    let late = false;
    const timer = timeoutMs ? setTimeout(() => { late = true; child.kill('SIGKILL'); }, timeoutMs) : null;
    let aborted = false;
    const doneAbort = killOnAbort(child, sig, () => { aborted = true; });
    child.on('close', () => { if (timer) clearTimeout(timer); doneAbort(); });
    let buf = '';
    let err = '';
    const items = [];
    let done = null;
    let error = null;
    let head = null;
    const line = (l) => {
      if (!l.trim()) return;
      let o;
      try { o = JSON.parse(l); } catch { return; }
      if (o.done) done = o;
      else if (o.error && !('file' in o)) error = o.error;
      else if (typeof o.progress === 'number' && Object.keys(o).length === 1) onProgress?.(o.progress);
      else if (!head && ('locale' in o || 'installed' in o)) head = o;
      else { items.push(o); onItem?.(o); }
    };
    child.stdout.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) { line(buf.slice(0, i)); buf = buf.slice(i + 1); }
    });
    child.stderr.on('data', (d) => { err = (err + d).slice(-4000); });
    child.on('error', (e) => { doneAbort(); reject(e); });
    child.on('close', (code) => {
      if (buf) line(buf);
      if (aborted) reject(Object.assign(new Error('cut0-extract aborted'), { name: 'AbortError' }));
      else if (code === 0 && done) resolve({ done, items, head });
      else if (late) reject(tookTooLong(`cut0-extract ${args[0]} timed out after ${timeoutMs} ms`));
      else reject(Object.assign(new Error(error ?? `cut0-extract exited ${code}: ${err.split('\n').filter(Boolean).slice(-2).join(' ')}`), { code, head }));
    });
    if (input !== undefined) child.stdin.end(input);
    else child.stdin.end();
  });
}

// The kernel's path of a descriptor this process holds, as lsof reads it (the same vnode path); null
// when it cannot tell. lsof writes a letter outside ASCII as its bytes (\xc3\xa9), a line's end or a tab as
// \n or \t, and a backslash twice: those are turned back, and the name is taken only when it leads to the very file that is open. A name
// with anything else escaped in it stays as it came and does not resolve, so it is never taken as inside.
const LSOF = '/usr/sbin/lsof';
const SPELLED = { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f' };
export function plainLsofName(name) {
  if (!/\\/.test(name)) return name;
  if (/\\(?!\\|[ntrbf]|x[0-9a-f]{2})/.test(name.replace(/\\\\/g, ''))) return null;
  const bytes = [];
  for (const [, slash, hex, letter, plain] of name.matchAll(/(\\\\)|\\x([0-9a-f]{2})|\\([ntrbf])|([^\\])/gu)) bytes.push(slash ? Buffer.from('\\') : hex ? Buffer.from(hex, 'hex') : Buffer.from(letter ? SPELLED[letter] : plain));
  return Buffer.concat(bytes).toString('utf8');
}
function sameFile(fd, file) {
  try { const a = fs.fstatSync(fd, { bigint: true }); const b = fs.statSync(file, { bigint: true }); return a.dev === b.dev && a.ino === b.ino; } catch { return false; }
}
export function lsofPath(fd) {
  return new Promise((resolve) => {
    if (!Number.isInteger(fd) || fd < 0 || !fs.existsSync(LSOF)) return resolve(null);
    const child = spawn(LSOF, ['-n', '-a', '-p', String(process.pid), '-d', String(fd), '-Fn'], { stdio: ['ignore', 'pipe', 'ignore'] });
    let out = '';
    const timer = setTimeout(() => child.kill('SIGKILL'), 10000);
    child.stdout.on('data', (c) => { out += c; });
    child.on('error', () => { clearTimeout(timer); resolve(null); });
    child.on('close', () => {
      clearTimeout(timer);
      const names = out.split('\n').filter((l) => l.startsWith('n'));
      if (names.length !== 1 || names[0].length < 2) return resolve(null);
      const told = names[0].slice(1);
      const plain = plainLsofName(told);
      resolve(plain !== null && plain !== told && sameFile(fd, plain) ? plain : told);
    });
  });
}

const MAX_BIN_BYTES = 50 * 1024 * 1024;
const MACHO_MAGICS = new Set([0xcffaedfe, 0xfeedfacf, 0xfeedface, 0xcefaedfe, 0xcafebabe, 0xbebafeca]);
const isMachO = (buf) => Buffer.isBuffer(buf) && buf.length >= 4 && MACHO_MAGICS.has(buf.readUInt32BE(0));

function safeCacheDir(dir) {
  let st;
  try { st = fs.lstatSync(dir); } catch (e) {
    if (e?.code === 'ENOENT') return { ok: false, missing: true };
    return { ok: false, why: e.message };
  }
  if (st.isSymbolicLink() || !st.isDirectory()) return { ok: false, why: 'cache path is not a plain folder' };
  if (process.getuid && st.uid !== process.getuid()) return { ok: false, why: 'cache folder is not owned by the current user' };
  if ((st.mode & 0o022) !== 0) return { ok: false, why: 'cache folder is group- or world-writable' };
  return { ok: true, st };
}

export function createExtractor({
  binDir = path.join(os.tmpdir(), 'cut0-bin'), cacheDir, workDir, dataDir = null, log = () => {},
  batchWorkers = Math.min(4, Math.max(2, Math.floor(os.availableParallelism() / 4))),
  workerIdleMs = 60000,
} = {}) {
  const resolvedDataDir = dataDir ?? (workDir ? path.dirname(workDir) : null);
  let versions = null;
  let unavailable = null;
  const rawCache = cacheDir !== undefined ? cacheDir : process.env.CUT0_EXTRACT_CACHE;
  const resolvedCache = typeof rawCache === 'string' && rawCache.trim() ? path.resolve(rawCache.trim()) : null;

  // Persistent pool of cut0-extract --batch JSONL workers (avoids per-clip fork/exec + Apple Vision/SoundAnalysis
  // framework cold startup). Gracefully restarts on crash/timeout and falls back cleanly to single-shot mode.
  const maxSwiftWorkers = Math.max(0, Math.min(8, Math.floor(Number(batchWorkers) || 0)));
  const swiftWorkers = new Set();
  const swiftWaiters = [];
  let swiftSeq = 0;
  let tempSeq = 0;
  let batchSupportedBin = null; // null = unknown, string = supported bin, false = disabled for bin
  let swiftBatchCalls = 0;
  let swiftFallbackCalls = 0;
  let exitHookInstalled = false;

  const onProcessExit = () => {
    for (const w of [...swiftWorkers]) {
      try { w.proc.kill('SIGKILL'); } catch {}
    }
  };

  function syncExitHook() {
    if (swiftWorkers.size > 0 && !exitHookInstalled) {
      process.on('exit', onProcessExit);
      exitHookInstalled = true;
    } else if (swiftWorkers.size === 0 && exitHookInstalled) {
      process.off('exit', onProcessExit);
      exitHookInstalled = false;
    }
  }

  function setSwiftWorkerRef(w, active) {
    const fn = active ? 'ref' : 'unref';
    try { w.proc[fn]?.(); } catch {}
    try { w.proc.stdin?.[fn]?.(); } catch {}
    try { w.proc.stdout?.[fn]?.(); } catch {}
    try { w.proc.stderr?.[fn]?.(); } catch {}
  }

  function killSwiftWorker(w, reason) {
    if (w.dead) return;
    w.dead = true;
    if (w.idleTimer) { clearTimeout(w.idleTimer); w.idleTimer = null; }
    swiftWorkers.delete(w);
    syncExitHook();
    const cur = w.current;
    w.current = null;
    try { w.proc.stdin.end(); } catch {}
    try { w.proc.kill('SIGKILL'); } catch {}
    if (cur) cur.onWorkerDead(reason);
    pumpSwiftWaiters();
  }

  function armSwiftIdle(w) {
    if (w.idleTimer) clearTimeout(w.idleTimer);
    if (w.dead || w.current) return;
    setSwiftWorkerRef(w, false);
    w.idleTimer = setTimeout(() => {
      if (!w.dead && !w.current) closeSwiftWorker(w);
    }, workerIdleMs);
    w.idleTimer.unref?.();
  }

  // Ends one that has nothing to do.
  function closeSwiftWorker(w) {
    w.dead = true;
    if (w.idleTimer) { clearTimeout(w.idleTimer); w.idleTimer = null; }
    swiftWorkers.delete(w);
    syncExitHook();
    try { w.proc.stdin.write(`${JSON.stringify({ id: ++swiftSeq, cmd: 'quit', args: [] })}\n`); } catch {}
    try { w.proc.stdin.end(); } catch {}
    setTimeout(() => { try { w.proc.kill('SIGTERM'); } catch {} }, 500).unref?.();
  }

  function spawnSwiftWorker({ bin, level, start }) {
    const proc = spawn(...start, { stdio: ['pipe', 'pipe', 'pipe'] });
    const w = {
      bin, level, proc, ready: false, dead: false, current: null, buf: '', stderr: '', idleTimer: null,
      readyResolve: null, readyReject: null, readyPromise: null,
    };
    w.readyPromise = new Promise((resolve, reject) => {
      w.readyResolve = resolve;
      w.readyReject = reject;
    });
    const readyTimer = setTimeout(() => {
      if (!w.ready && !w.dead) {
        w.readyReject?.(new Error('cut0-extract --batch ready timeout'));
        killSwiftWorker(w, new Error('cut0-extract --batch ready timeout'));
      }
    }, 15000);
    readyTimer.unref?.();

    const handleLine = (line) => {
      if (!line.trim()) return;
      let o;
      try { o = JSON.parse(line); } catch { return; }
      if (!w.ready && o.ready === true) {
        clearTimeout(readyTimer);
        w.ready = true;
        batchSupportedBin = bin;
        w.readyResolve?.(w);
        return;
      }
      const cur = w.current;
      if (!cur) return;
      if (o._id !== undefined && o._id !== cur.id) return;
      const { _id, ...clean } = o;
      if (clean.done) {
        cur.finish(null, { done: clean, items: cur.items });
      } else if (clean.error && !('file' in clean)) {
        cur.finish(Object.assign(new Error(clean.error), { code: clean.code ?? 2, commandError: true }));
      } else if (typeof clean.progress === 'number' && Object.keys(clean).length === 1) {
        cur.onProgress?.(clean.progress);
      } else {
        cur.items.push(clean);
        cur.onItem?.(clean);
      }
    };

    proc.stdout.on('data', (d) => {
      w.buf += d.toString('utf8');
      let nl;
      while ((nl = w.buf.indexOf('\n')) >= 0) {
        const line = w.buf.slice(0, nl);
        w.buf = w.buf.slice(nl + 1);
        handleLine(line);
      }
    });
    proc.stderr.on('data', (d) => { w.stderr = (w.stderr + d.toString('utf8')).slice(-2000); });
    proc.on('error', (e) => {
      clearTimeout(readyTimer);
      if (!w.ready) w.readyReject?.(e);
      killSwiftWorker(w, e);
    });
    proc.on('close', (code) => {
      clearTimeout(readyTimer);
      if (w.buf) { handleLine(w.buf); w.buf = ''; }
      const err = new Error(`cut0-extract --batch exited ${code}: ${w.stderr.split('\n').filter(Boolean).slice(-2).join(' ')}`);
      if (!w.ready) w.readyReject?.(err);
      killSwiftWorker(w, err);
    });

    swiftWorkers.add(w);
    syncExitHook();
    return w;
  }

  function pumpSwiftWaiters() {
    while (swiftWaiters.length) {
      const next = swiftWaiters[0];
      if (next.aborted) { swiftWaiters.shift(); continue; }
      let idle = null;
      for (const w of swiftWorkers) {
        if (!w.dead && !w.current && w.bin === next.bin && w.level === next.level) { idle = w; break; }
      }
      // One that has nothing to do makes room for one of the level that is asked for.
      const other = !idle && swiftWorkers.size >= maxSwiftWorkers ? [...swiftWorkers].find((w) => !w.dead && !w.current) : null;
      if (other) closeSwiftWorker(other);
      if (!idle && swiftWorkers.size < maxSwiftWorkers) idle = spawnSwiftWorker(next);
      if (!idle) return;
      swiftWaiters.shift();
      next.assign(idle);
    }
  }

  function stopSwiftWorkers() {
    while (swiftWaiters.length) {
      const item = swiftWaiters.shift();
      item.aborted = true;
      item.reject(Object.assign(new Error('cut0-extract workers stopped'), { name: 'AbortError' }));
    }
    for (const w of [...swiftWorkers]) {
      killSwiftWorker(w, Object.assign(new Error('cut0-extract workers stopped'), { name: 'AbortError' }));
    }
  }

  async function runBatchWorker(bin, cmd, args, { onProgress, onItem, timeoutMs, signal } = {}) {
    const sig = signal ?? jobSignalNow();
    if (sig?.aborted) throw Object.assign(new Error('cut0-extract aborted'), { name: 'AbortError' });
    // A worker is the heavy job's while it works for it: it may be handed over from another job's end.
    const job = jobNow();
    return new Promise((resolve, reject) => {
      let settled = false;
      let worker = null;
      let timer = null;
      let onAbort = null;
      let leave = null;
      const cleanup = () => {
        leave?.();
        if (timer) { clearTimeout(timer); timer = null; }
        if (sig && onAbort) { sig.removeEventListener('abort', onAbort); onAbort = null; }
      };
      // The level is that of who asks: the worker may be made, or handed over, at the end of another's work.
      const waiter = {
        bin, level: qosNow(), start: nicedCmd(bin, ['--batch']),
        aborted: false,
        reject: (e) => {
          if (settled) return;
          settled = true;
          cleanup();
          reject(e);
        },
        assign: (w) => {
          worker = w;
          leave = adopt(w.proc, job);
          if (w.idleTimer) { clearTimeout(w.idleTimer); w.idleTimer = null; }
          setSwiftWorkerRef(w, true);
          const id = ++swiftSeq;
          const req = {
            id,
            items: [],
            onProgress,
            onItem,
            finish: (err, val) => {
              if (settled) return;
              settled = true;
              cleanup();
              if (w.current === req) w.current = null;
              if (!w.dead) armSwiftIdle(w);
              pumpSwiftWaiters();
              if (err) reject(err);
              else resolve(val);
            },
            onWorkerDead: (reason) => {
              if (settled) return;
              settled = true;
              cleanup();
              reject(Object.assign(reason instanceof Error ? reason : new Error(String(reason)), { workerCrashed: true }));
            },
          };
          w.current = req;
          if (timeoutMs) {
            timer = setTimeout(() => {
              if (settled) return;
              settled = true;
              cleanup();
              const err = tookTooLong(`cut0-extract ${cmd} timed out after ${timeoutMs} ms`);
              killSwiftWorker(w, err);
              reject(err);
            }, timeoutMs);
            timer.unref?.();
          }
          w.readyPromise.then(() => {
            if (settled || w.dead || w.current !== req) return;
            try {
              w.proc.stdin.write(`${JSON.stringify({ id, cmd, args })}\n`);
            } catch (e) {
              killSwiftWorker(w, e);
            }
          }, (e) => {
            if (!settled) {
              settled = true;
              cleanup();
              reject(Object.assign(e instanceof Error ? e : new Error(String(e)), { batchUnavailable: true }));
            }
          });
        },
      };
      if (sig) {
        onAbort = () => {
          waiter.aborted = true;
          if (settled) return;
          settled = true;
          cleanup();
          const err = Object.assign(new Error('cut0-extract aborted'), { name: 'AbortError' });
          if (worker) killSwiftWorker(worker, err);
          reject(err);
        };
        sig.addEventListener('abort', onAbort, { once: true });
      }
      swiftWaiters.push(waiter);
      pumpSwiftWaiters();
    });
  }

  async function runSwift(cmd, args, opts = {}) {
    const bin = await tool();
    if (maxSwiftWorkers <= 0 || batchSupportedBin === false) {
      swiftFallbackCalls++;
      return runLines(bin, [cmd, ...args], opts);
    }
    try {
      swiftBatchCalls++;
      return await runBatchWorker(bin, cmd, args, opts);
    } catch (e) {
      if (e?.name === 'AbortError' || e?.commandError || e?.timedOut) throw e;
      if (e?.batchUnavailable) batchSupportedBin = false;
      log(`cut0-extract --batch fallback to single-shot (${cmd}): ${e.message}`);
      swiftFallbackCalls++;
      return runLines(bin, [cmd, ...args], opts);
    }
  }

  // Persistent lazy Python batch worker for AuraFace 512-d ONNX (loads CoreML EP once for a whole library).
  let reidProc = null;
  let reidModelsDir = null;
  let reidBuf = '';
  let reidQueue = [];
  let reidIdleTimer = null;
  let reidSeq = 0;
  const readersFile = resolvedDataDir && path.join(resolvedDataDir, 'face-readers.json');

  function stopFacesReidWorker() {
    if (reidIdleTimer) { clearTimeout(reidIdleTimer); reidIdleTimer = null; }
    const p = reidProc;
    reidProc = null;
    reidModelsDir = null;
    reidBuf = '';
    if (p) {
      try { p.stdin.end(); } catch {}
      try { p.kill('SIGTERM'); } catch {}
    }
    const pending = reidQueue;
    reidQueue = [];
    for (const item of pending) item.reject(new Error('faces-reid worker stopped'));
  }

  function armReidIdle() {
    if (reidIdleTimer) clearTimeout(reidIdleTimer);
    reidIdleTimer = setTimeout(() => {
      if (reidQueue.length === 0) stopFacesReidWorker();
    }, 60000);
    reidIdleTimer.unref?.();
  }

  function ensureFacesReidWorker(mDir) {
    if (reidProc && !reidProc.killed && reidModelsDir === mDir) return reidProc;
    stopFacesReidWorker();
    const py = findOnnxPython();
    const proc = spawn(...nicedCmd(py, [FACES_REID_SCRIPT, '--models', mDir, '--batch']), { stdio: ['pipe', 'pipe', 'pipe'] });
    if (readersFile) {
      try { noteReader(readersFile, proc.pid); } catch (e) { log(`the number of the face reader could not be kept: ${e.message}`); }
      modelsOfEnded(readersFile).catch((e) => log(`what an ended face reader left could not be taken away: ${e.message}`));
    }
    reidProc = proc;
    reidModelsDir = mDir;
    reidBuf = '';
    let stderrTail = '';
    proc.stderr.on('data', (d) => { stderrTail = (stderrTail + d).slice(-2000); });
    proc.stdout.on('data', (d) => {
      reidBuf += d.toString('utf8');
      let nl;
      while ((nl = reidBuf.indexOf('\n')) >= 0) {
        const line = reidBuf.slice(0, nl).trim();
        reidBuf = reidBuf.slice(nl + 1);
        if (!line) continue;
        let obj;
        try { obj = JSON.parse(line); } catch { continue; }
        const cur = reidQueue.shift();
        if (cur) {
          if (obj.error) cur.reject(new Error(obj.error));
          else cur.resolve(obj);
        }
        armReidIdle();
      }
    });
    proc.on('error', (e) => {
      if (reidProc === proc) {
        reidProc = null;
        const pending = reidQueue;
        reidQueue = [];
        for (const item of pending) item.reject(e);
      }
    });
    proc.on('close', (code) => {
      (readersFile ? modelsOfEnded(readersFile) : modelsLeft(proc.pid)).catch(() => {});
      if (reidProc === proc) {
        reidProc = null;
        const pending = reidQueue;
        reidQueue = [];
        const err = new Error(`faces-reid worker exited ${code}: ${stderrTail.trim().slice(-300)}`);
        for (const item of pending) item.reject(err);
      }
    });
    armReidIdle();
    return proc;
  }

  function callFacesReidWorker(mDir, req) {
    return new Promise((resolve, reject) => {
      const proc = ensureFacesReidWorker(mDir);
      const id = ++reidSeq;
      const leave = adopt(proc);
      reidQueue.push({ id, resolve: (v) => { leave(); resolve(v); }, reject: (e) => { leave(); reject(e); } });
      try {
        proc.stdin.write(`${JSON.stringify({ ...req, id })}\n`);
      } catch (e) {
        const idx = reidQueue.findIndex((x) => x.id === id);
        if (idx >= 0) reidQueue.splice(idx, 1);
        reject(e);
      }
    });
  }

  // Build a Swift tool once per source version, into binDir, named by the source's hash.
  // When cacheDir (or CUT0_EXTRACT_CACHE) is set, reuse a verified cached binary across fresh runs
  // and save newly compiled binaries back into the cache atomically.
  // failure: the last build that failed, with the developer tools there: { at, error }. It is not tried again for
  // REBUILD_MS, so a thousand clips do not start a thousand builds, unless forget() is called.
  const reader = { name: 'cut0-extract', source: SWIFT_SOURCE, building: null, failure: null };
  const voices = { name: 'cut0-voice', source: VOICE_SOURCE, building: null, failure: null };
  const tool = () => builtOnce(reader);
  // Who hears a clip goes on without this one (word-hearing.mjs): why it is not there is said here, once.
  let toolless = null;
  const voiceTool = () => builtOnce(voices).catch((e) => { if (e?.name !== 'AbortError' && toolless !== e.message) { toolless = e.message; log(`${e.message}. Words get rougher times, and no voice is told apart from what is around it`); } throw e; });
  async function builtOnce(t) {
    const { name: called, source } = t;
    if (t.building) {
      const going = t.building;
      const there = await going;
      if (fs.existsSync(there)) return there;
      // The tool was taken out of the data folder since: it is made again.
      if (t.building === going) t.building = null;
      return builtOnce(t);
    }
    if (t.failure && Date.now() - t.failure.at < REBUILD_MS) throw t.failure.error;
    t.building = (async () => {
      const src = await fsp.readFile(source);
      const tag = crypto.createHash('sha256').update(src).digest('hex').slice(0, 12);
      const name = `${called}-${tag}`;
      fs.mkdirSync(binDir, { recursive: true, mode: 0o700 });
      const bin = path.join(binDir, name);
      if (fs.existsSync(bin)) return bin;
      const tmp = `${bin}.part-${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
      if (resolvedCache) {
        const dirCheck = safeCacheDir(resolvedCache);
        if (!dirCheck.ok) {
          if (!dirCheck.missing) log(`cache reuse skipped for ${called} (${tag}): ${dirCheck.why}`);
        } else {
          const cached = path.join(resolvedCache, name);
          let renamed = false;
          try {
            const buf = readRegularNoFollow(cached, { minBytes: 1, maxBytes: MAX_BIN_BYTES, sameUid: true, noGroupWorldWrite: true });
            if (isMachO(buf)) {
              await fsp.writeFile(tmp, buf, { mode: 0o700 });
              await fsp.chmod(tmp, 0o700);
              const { stdout } = await run(tmp, ['version'], { timeoutMs: 20000 });
              const parsed = JSON.parse(stdout.trim().split('\n').pop());
              if (!parsed || typeof parsed !== 'object' || parsed.version === undefined) {
                throw new Error('cached binary returned invalid version output');
              }
              await fsp.rename(tmp, bin);
              renamed = true;
              log(`reused cached ${called} (${tag})`);
              return bin;
            }
            log(`cache reuse skipped for ${called} (${tag}): cached binary failed header check`);
          } catch (e) {
            if (!['ENOENT', 'ELOOP', 'EIO_NOT_REGULAR', 'EIO_TOO_SMALL', 'EIO_TOO_LARGE', 'EIO_UID', 'EIO_MODE'].includes(e?.code)) {
              log(`cache reuse skipped for ${called} (${tag}): ${e.message}`);
            }
          } finally {
            if (!renamed) await fsp.rm(tmp, { force: true }).catch(() => {});
          }
        }
      }
      // The swiftc in /usr/bin is a stand-in that opens an install window when no developer tools are
      // there: it is not run then.
      const swiftc = await whichOn('swiftc');
      if (!swiftc || (swiftc === '/usr/bin/swiftc' && (await runProgram('/usr/bin/xcode-select', ['-p'])).code !== 0)) {
        throw Object.assign(new Error(`${called} cannot be built: no Swift compiler`), { need: 'extractor', missing: 'swiftc' });
      }
      log(`building ${called} (${tag})`);
      // A build, never at the QoS of what the owner is looking at, whoever asked first. But all reading
      // of footage waits for it: clamped, its 20 seconds of work took over 4 minutes on a full Mac.
      try {
        await withQos('nice', () => run(...nicedCmd('swiftc', ['-O', source, '-o', tmp]), { timeoutMs: BUILD_MS }));
        await fsp.chmod(tmp, 0o700);
        await fsp.rename(tmp, bin);
      } catch (e) {
        await fsp.rm(tmp, { force: true }).catch(() => {});
        if (e?.name === 'AbortError') throw e;
        const error = Object.assign(new Error(`${called} could not be built: ${String(e.stderr || e.message).split('\n').find((l) => /error:/.test(l)) ?? e.message}`), { need: 'extractor', stderr: e.stderr, slow: e.signal === 'SIGTERM', cause: e });
        t.failure = { at: Date.now(), error };
        throw error;
      }
      t.failure = null;
      if (resolvedCache && path.resolve(binDir) !== resolvedCache) {
        const cached = path.join(resolvedCache, name);
        const ctmp = `${cached}.part-${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
        try {
          let dirCheck = safeCacheDir(resolvedCache);
          if (!dirCheck.ok && dirCheck.missing) {
            fs.mkdirSync(resolvedCache, { recursive: true, mode: 0o700 });
            dirCheck = safeCacheDir(resolvedCache);
          }
          if (!dirCheck.ok) {
            log(`could not save ${called} (${tag}) to cache: ${dirCheck.why}`);
          } else {
            await fsp.copyFile(bin, ctmp);
            await fsp.chmod(ctmp, 0o700);
            await fsp.rename(ctmp, cached);
          }
        } catch (e) {
          await fsp.rm(ctmp, { force: true }).catch(() => {});
          log(`could not save ${called} (${tag}) to cache: ${e.message}`);
        }
      }
      return bin;
    })();
    t.building.catch(() => { t.building = null; });
    return t.building;
  }

  // Tool names and versions, for every extractor run's registration. Kept once every tool answered:
  // one that is not there is looked for again the next time.
  async function info() {
    if (versions) return versions;
    const ff = await toolVersion();
    let sw = null;
    try {
      const bin = await tool();
      const { stdout } = await run(bin, ['version'], { timeoutMs: 20000 });
      sw = JSON.parse(stdout.trim().split('\n').pop());
    } catch (e) {
      if (unavailable !== e.message) log(`cut0-extract unavailable: ${e.message}`);
      unavailable = e.message;
    }
    const found = {
      ffmpeg: ff,
      extract: sw ? `cut0-extract ${sw.version}` : null,
      os: sw?.os ?? null,
      speech_available: !!sw?.speech_available,
    };
    if (sw && ff !== 'unknown') versions = found;
    return found;
  }

  // Decode a sound stream to mono WAV in the work folder: 16 kHz for SoundAnalysis and Speech. The
  // [t, t_end] ranges in `mute` (seconds of the clip) are silent in it. A sound that begins later than the picture begins as
  // much later in it, so that what is heard in it is at the clip's own seconds.
  async function wav(file, key, { start, duration, stream = 0, rate = 16000, mute = [] } = {}) {
    fs.mkdirSync(workDir, { recursive: true, mode: 0o700 });
    const out = path.join(workDir, `${key}.wav`);
    if (fs.existsSync(out)) return out;
    const tmp = `${out}.part-${process.pid}-${++tempSeq}.wav`;
    const args = ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y'];
    if (start !== undefined) args.push('-ss', String(start));
    args.push(...inputOf(file));
    if (duration !== undefined) args.push('-t', String(duration));
    args.push('-map', `0:a:${stream}`);
    // Muted after the resampling, in frames of MUTE_FRAME samples timed from the first sample: a
    // frame is silent when any of it is in a range, so nothing of a range is heard, and the silence
    // begins and ends at most one frame (under 6 ms at MUSIC_RATE) outside it. In fixed point, so the
    // downmix after it is the one an unmuted decode gets: outside the ranges the two are the same.
    const placed = `aresample=${rate}:first_pts=0`;
    if (!mute.length) args.push('-af', placed); else args.push('-af', `${placed},asetpts=N/SR/TB,asetnsamples=n=${MUTE_FRAME}:p=0,volume=0:precision=fixed:enable='${whileIn(mute, { before: MUTE_FRAME / rate })}'`);
    args.push('-ac', '1', '-ar', String(rate), '-c:a', 'pcm_s16le', '-f', 'wav', tmp);
    try {
      await ffmpeg(args);
      await fsp.rename(tmp, out);
    } catch (e) {
      await fsp.rm(tmp, { force: true }).catch(() => {});
      throw e;
    }
    return out;
  }

  // The WAV of a key is no longer needed once sound and speech are done with it.
  async function dropWav(key) {
    await fsp.rm(path.join(workDir, `${key}.wav`), { force: true });
  }

  // The path of an open file as the kernel has it now, for a descriptor this process holds: the
  // Swift tool inherits it as its fd 3. Null when the tool cannot tell. Until the tool is built (the
  // first use of a new version builds it, which takes seconds), and when it was ended before it had
  // answered (a Mac so full that it did not come to it), lsof tells it instead.
  let built = null;
  async function fdPath(fd) {
    if (!built) {
      tool().then((b) => { built = b; }, () => {});
      return lsofPath(fd);
    }
    const bin = built;
    return new Promise((resolve) => {
      const child = spawn(bin, ['fdpath', '3'], { stdio: ['ignore', 'pipe', 'ignore', fd] });
      let out = '';
      const timer = setTimeout(() => child.kill('SIGKILL'), 10000);
      child.stdout.on('data', (c) => { out += c; });
      // A tool that is gone from the data folder is made again by the next step that needs it; until
      // then lsof tells.
      child.on('error', () => { clearTimeout(timer); built = null; resolve(lsofPath(fd)); });
      child.on('close', (code, signal) => {
        clearTimeout(timer);
        const line = out.split('\n').map((l) => { try { return JSON.parse(l); } catch { return null; } }).find((l) => l?.fd === 3);
        resolve(typeof line?.path === 'string' ? line.path : signal ? lsofPath(fd) : null);
      });
    });
  }

  return {
    tool,
    info,
    // Whether the last build of the Swift tool failed with the developer tools there, and why; and
    // to build it again the next time it is needed, however soon that is.
    failed: () => (reader.failure ? { slow: reader.failure.error.slow === true } : null),
    forget() { reader.failure = voices.failure = null; },
    wav,
    dropWav,
    fdPath,

    // Loudness: momentary loudness (400 ms) every 50 ms from K-weighted block powers, plus
    // integrated loudness, loudness range and true peak from ffmpeg's ebur128 on the same pass.
    async loudness(file, { duration, key, onProgress, stream = 0 }) {
      fs.mkdirSync(workDir, { recursive: true, mode: 0o700 });
      const blocksFile = path.join(workDir, `${key}-${++tempSeq}.k50`);
      const graph = `[0:a:${stream}]aresample=48000,asplit=2[k][e];[k]${K_WEIGHT},asetnsamples=n=2400:p=0,`
        + `astats=metadata=1:reset=1:measure_perchannel=RMS_level:measure_overall=none,ametadata=mode=print:file='${graphPath(blocksFile)}'[ko];`
        + '[e]ebur128=peak=true:framelog=quiet[eo]';
      let stderr;
      let text;
      try {
        ({ stderr } = await ffmpeg(['-nostdin', '-hide_banner', '-loglevel', 'info', ...inputOf(file), '-filter_complex', graph,
          '-map', '[ko]', '-f', 'null', '-', '-map', '[eo]', '-f', 'null', '-'], { onProgress, duration }));
        text = await fsp.readFile(blocksFile, 'utf8');
      } finally {
        await fsp.rm(blocksFile, { force: true }).catch(() => {});
      }
      // One mean square per 50 ms block: the sum over channels of 10^(RMS_dB/10).
      const blocks = [];
      let cur = null;
      for (const l of text.split('\n')) {
        let m = /^frame:\d+\s+pts:\d+\s+pts_time:([\d.]+)/.exec(l);
        if (m) { if (cur) blocks.push(cur); cur = { t: Number(m[1]), ms: 0 }; continue; }
        m = /^lavfi\.astats\.\d+\.RMS_level=(.+)$/.exec(l);
        if (m && cur && m[1] !== '-inf' && m[1] !== 'nan') cur.ms += 10 ** (Number(m[1]) / 10);
      }
      if (cur) blocks.push(cur);
      const momentary = [];
      for (let i = 7; i < blocks.length; i++) {
        let s = 0;
        for (let j = i - 7; j <= i; j++) s += blocks[j].ms;
        const v = lufs(s / 8);
        momentary.push(Number.isFinite(v) ? Math.max(-120, r2(v)) : -120);
      }
      const summary = /Integrated loudness:\s+I:\s+(-?[\d.]+|-inf) LUFS[\s\S]*?Loudness range:\s+LRA:\s+(-?[\d.]+) LU[\s\S]*?True peak:\s+Peak:\s+(-?[\d.]+|-inf) dBFS/.exec(stderr);
      const num = (s) => (s === undefined || s === '-inf' ? null : Number(s));
      // The same integrated loudness from our own blocks (BS.1770 gating), as a cross-check.
      const windows = [];
      for (let i = 7; i < blocks.length; i += 2) {
        let s = 0;
        for (let j = i - 7; j <= i; j++) s += blocks[j].ms;
        windows.push(s / 8);
      }
      const gated = windows.filter((w) => lufs(w) > -70);
      let own = null;
      if (gated.length) {
        const rel = lufs(gated.reduce((a, b) => a + b, 0) / gated.length) - 10;
        const kept = gated.filter((w) => lufs(w) > rel);
        if (kept.length) own = r2(lufs(kept.reduce((a, b) => a + b, 0) / kept.length));
      }
      return {
        integrated: num(summary?.[1]), lra: num(summary?.[2]), true_peak: num(summary?.[3]), integrated_blocks: own,
        // The first value is the window that ends at 0.4 s.
        momentary: { t0: r3(8 * BLOCK), step: BLOCK, values: momentary },
      };
    },

    // Motion: the mean change in luma from the frame before (signalstats YDIF), for every frame,
    // and the frames held when the picture around them moves (a duplicated or frozen frame).
    async motion(file, { duration, key, interlaced = false, onProgress, stream = 0 }) {
      fs.mkdirSync(workDir, { recursive: true, mode: 0o700 });
      const out = path.join(workDir, `${key}-${++tempSeq}.ydif`);
      const vf = [interlaced ? 'bwdif=mode=send_field' : null, 'scale=320:-2:flags=fast_bilinear', 'format=yuv420p', 'signalstats',
        `metadata=mode=print:key=lavfi.signalstats.YDIF:file='${graphPath(out)}'`].filter(Boolean).join(',');
      const args = (hw) => ['-nostdin', '-hide_banner', '-loglevel', 'error', ...(hw ? ['-hwaccel', 'videotoolbox'] : []), ...inputOf(file),
        '-map', `0:v:${stream}`, '-vf', vf, '-f', 'null', '-'];
      try {
        await ffmpeg(args(true), { onProgress, duration });
      } catch {
        await ffmpeg(args(false), { onProgress, duration });
      }
      const text = await fsp.readFile(out, 'utf8');
      await fsp.rm(out, { force: true });
      const t = [];
      const y = [];
      let n = null;
      for (const l of text.split('\n')) {
        let m = /^frame:(\d+)\s+pts:\S+\s+pts_time:(\S+)/.exec(l);
        if (m) { n = Number(m[1]); t[n] = Number(m[2]); continue; }
        m = /^lavfi\.signalstats\.YDIF=(.+)$/.exec(l);
        if (m && n !== null) y[n] = Number(m[1]);
      }
      const ydif = y.map((v) => (Number.isFinite(v) ? r2(v) : 0));
      const times = t.map((v) => r3(v ?? 0));
      return { times, ydif, held: heldFrames(ydif, times) };
    },

    // SoundAnalysis over the file's sound: the top classes and the speech confidence per 1 s window (0.5 s hop).
    async sound(wavFile) {
      const { done, items } = await runSwift('sound', [wavFile]);
      return { windows: items, seconds: done.seconds, wall_s: done.wall_s, classifier: done.classifier };
    },

    // SpeechTranscriber on the given pieces of sound ({ file, offset }). Throws code 3 when no model is installed.
    async speech(pieces, { locale = 'auto', onProgress } = {}) {
      const bin = await tool();
      const input = pieces.map((p) => `${p.file}\t${p.offset}`).join('\n') + '\n';
      const { done, items, head } = await runLines(bin, ['speech', '--locale', locale], { input, onProgress });
      return {
        locale: head?.locale ?? done.locale,
        installed: head?.installed ?? [],
        files: items,
        speakers: done.speakers ?? 0,
        turns: Array.isArray(done.turns) ? done.turns : [],
        audio_s: done.audio_s,
        wall_s: done.wall_s,
      };
    },

    // When each word of the given pieces of sound ({ file, offset }) is said, by the recogniser of dictation, which has that far
    // better than the one above and mishears more of them: one list of [in_s, out_s, word, how sure] for each piece, null for one
    // it could not hear. Null where no model of dictation is installed for that language (word-times.mjs then goes by the sound).
    async wordTimes(pieces, { locale = 'en-US' } = {}) {
      const { done, items } = await runLines(await voiceTool(), ['times', '--locale', locale], { input: `${pieces.map((p) => `${p.file}\t${p.offset}`).join('\n')}\n` });
      if (!done.locale) return null;
      const out = pieces.map(() => null);
      for (const f of items) if (Array.isArray(f.words)) out[f.file] = f.words;
      return out;
    },

    // What was said in the given pieces of sound with what else may have been said, by the recogniser of speech(): one list of
    // [in_s, out_s, text, [others]] for each piece, null for one it could not hear (word-guesses.mjs reads them). Null where no
    // model is installed for that language.
    async guesses(pieces, { locale = 'en-US' } = {}) {
      const { done, items } = await runLines(await voiceTool(), ['guesses', '--locale', locale], { input: `${pieces.map((p) => `${p.file}\t${p.offset}`).join('\n')}\n` });
      if (!done.locale) return null;
      const out = pieces.map(() => null);
      for (const f of items) if (Array.isArray(f.heard)) out[f.file] = f.heard;
      return out;
    },

    // The voice of each file without what is around it, as a WAV beside: [{ from, to }]. much: how much of what is around goes, in
    // percent. bits: of a sample, 24 or 16. Throws where this Mac cannot.
    async isolate(files, { much = 100, bits = 24 } = {}) {
      const { items } = await runLines(await voiceTool(), ['isolate', '--much', String(much), '--bits', String(bits)], { input: `${files.map((f) => `${f.from}\t${f.to}`).join('\n')}\n` });
      const bad = items.find((f) => f.error);
      if (bad) throw new Error(bad.error);
      return files;
    },

    // Talking, and what else a person is heard to do (laughing, breathing, coughing), in the windows sound() has: one list of
    // { t, d, speech, top } for each file, null for one that could not be read.
    async personSounds(files) {
      const { items } = await runLines(await voiceTool(), ['sounds'], { input: `${files.join('\n')}\n` });
      const out = files.map(() => null);
      for (const f of items) if (Array.isArray(f.windows)) out[f.file] = f.windows;
      return out;
    },

    // Local unnamed speaker turn clustering over explicit [start, end] segments of one WAV file.
    async speakers(wavFile, segments) {
      const segArg = segments.map(([a, b]) => `${a}:${b}`).join(',');
      const { done } = await runSwift('speakers', ['--segments', segArg, wavFile]);
      return { speakers: done.speakers ?? 0, segments: done.segments ?? [], turns: done.turns ?? [] };
    },

    // The shape of a song (cut0-extract music): tempo, beats, downbeats, sections, stops, lifts
    // and drops. The sound stream is decoded to MUSIC_RATE mono first (any format ffmpeg reads), at
    // most MUSIC_MAX_S of it, with the ranges in `mute` silent, and the sound a decode can carry out
    // of them (pad, sourceRate: see muteSpan), so the analysis never hears them; what was silent comes back as
    // muted. The decoded file is deleted after, and one left from before first (it may have other
    // ranges silent). The analysis is stopped after MUSIC_TIMEOUT_MS.
    async music(file, { key, stream = 0, mute = [], pad = 0, sourceRate, onProgress } = {}) {
      const bin = await tool();
      const musicKey = `${key}-music-${++tempSeq}`;
      await dropWav(musicKey);
      const rate = sourceRate > 0 ? sourceRate : mute.length ? await soundRateOf(file, stream) : undefined;
      const span = muteSpan(mute, { pad, rate: MUSIC_RATE, sourceRate: rate });
      const decoded = await wav(file, musicKey, { stream, rate: MUSIC_RATE, duration: MUSIC_MAX_S, mute: span.mute });
      try {
        const { done } = await runSwift('music', [decoded], { onProgress, timeoutMs: MUSIC_TIMEOUT_MS });
        const { done: _d, ...out } = done;
        return { ...out, muted: span.muted };
      } finally {
        await dropWav(musicKey);
      }
    },

    // A song as a cutter needs it (song-cutter.mjs): how loud all of it and the voice alone are, twenty times a second, and what each
    // second is taken for. mute and pad as in music(). Nothing of the voice is written down.
    voiceTool,
    async songHeard(file, { key, stream = 0, mute = [], pad = 0, sourceRate } = {}) {
      const bin = await voiceTool(); const wavKey = `${key}-song-${++tempSeq}`; const rate = sourceRate > 0 ? sourceRate : mute.length ? await soundRateOf(file, stream) : undefined;
      const span = muteSpan(mute, { pad, rate: EAR_RATE, sourceRate: rate }); const decoded = await wav(file, wavKey, { stream, rate: EAR_RATE, duration: EAR_MAX_S, mute: span.mute });
      try { const ear = startEar(bin); try { ear.push(wavSamples(await fsp.readFile(decoded)).samples); return { ...withoutParts(heardIn(await ear.end()), span.muted), muted: span.muted }; } finally { ear.stop(); } } finally { await dropWav(wavKey); }
    },

    // What a still says about itself (ImageIO): make, model, software, lens, when and where it was taken.
    async meta(file) {
      const { done } = await runSwift('meta', [file]);
      const { done: _d, ...fields } = done;
      return fields;
    },

    // Vision on one frame a second (a still is one frame). With a tolerance, each sample is the
    // nearest frame that decodes cheaply within that many seconds; its own time is reported. failed: those that could not be
    // decoded; where that is all of them it throws, as every look at a movie does.
    async vision(file, { every = 1, size = 512, tolerance = 0, onProgress } = {}) {
      const { done, items } = await runSwift('vision', ['--every', String(every), '--size', String(size), '--tolerance', String(tolerance), file], { onProgress });
      return { frames: items, failed: done.failed ?? 0, wall_s: done.wall_s, ms_per_frame: done.ms_per_frame ?? null };
    },

    // Local unnamed face feature prints per frame (opt-in only; Apple Vision on this Mac, no names).
    async faces(file, { every = 1, size = 768, tolerance = 0, onProgress } = {}) {
      const { done, items } = await runSwift('faces', ['--every', String(every), '--size', String(size), '--tolerance', String(tolerance), file], { onProgress });
      return { frames: items, failed: done.failed ?? 0, faces: done.faces ?? 0, dims: done.dims ?? 128, wall_s: done.wall_s };
    },

    // What moves in a movie, ten times a second, and where people are five times a second (clip-tracks.mjs reads it).
    async follow(file, { step = 0.1, people = 2, size = 640, skip = [], onProgress } = {}) {
      const { done, items } = await runSwift('follow', ['--step', String(step), '--people', String(people), '--size', String(size), ...(skip.length ? ['--skip', skip.map(([a, b]) => `${a}:${b}`).join(',')] : []), file], { onProgress });
      return { ...(items.find((x) => x.follow)?.follow ?? { step, moves: [], people: [] }), looked: done.looked ?? 0, wall_s: done.wall_s };
    },
    // How far the lips of every face are apart, fps times a second within the spans ([in, out] in seconds); never who.
    async mouths(file, spans, { fps = 15, size = 768, onProgress } = {}) {
      const { done, items } = await runSwift('mouths', ['--spans', spans.map(([a, b]) => `${a}:${b}`).join(','), '--fps', String(fps), '--size', String(size), file], { onProgress });
      return { frames: items, looked: done.frames ?? 0, fps: done.fps ?? fps };
    },

    // Local 512-d AuraFace/ArcFace face re-ID via onnxruntime CoreML EP (strictly local, unnamed).
    async facesReid(file, { timestamps = null, step = 1.0, maxFrames = 90, isImage = false, modelsDir = null } = {}) {
      const mDir = modelsDir ?? (resolvedDataDir ? path.join(resolvedDataDir, 'models', 'auraface-v1') : null);
      if (!mDir || !fs.existsSync(path.join(mDir, 'scrfd_10g_bnkps.onnx')) || !fs.existsSync(path.join(mDir, 'glintr100.onnx'))) {
        throw new Error(`AuraFace models not found in ${mDir ?? '(no dataDir)'}`);
      }
      return callFacesReidWorker(mDir, { path: file, timestamps, step, max_frames: maxFrames, is_image: isImage });
    },

    async facesReidInfo(modelsDir = null) {
      const mDir = modelsDir ?? (resolvedDataDir ? path.join(resolvedDataDir, 'models', 'auraface-v1') : null);
      if (!mDir || !fs.existsSync(path.join(mDir, 'glintr100.onnx'))) return null;
      const py = findOnnxPython();
      const { stdout } = await run(py, [FACES_REID_SCRIPT, '--models', mDir, '--info'], { timeoutMs: 30000 });
      return JSON.parse(stdout.trim().split('\n').pop());
    },

    closeWorkers() {
      stopSwiftWorkers();
      stopFacesReidWorker();
    },

    workerStats() {
      let busy = 0;
      for (const w of swiftWorkers) if (w.current) busy++;
      return {
        swift_workers: swiftWorkers.size,
        swift_max_workers: maxSwiftWorkers,
        swift_busy: busy,
        swift_queued: swiftWaiters.length,
        batch_supported: batchSupportedBin !== false,
        batch_calls: swiftBatchCalls,
        fallback_calls: swiftFallbackCalls,
      };
    },

    // The shots inside a clip (clip-read.mjs).
    // What was put on a clip (clip-marks-read.mjs); the words in its frames are read by the Swift tool.
    marks: (file, opts) => { fs.mkdirSync(workDir, { recursive: true, mode: 0o700 }); return readMarks(file, { ...opts, workDir, words: async (at, w, h, frames) => (await runSwift('words', ['--size', `${w}x${h}`, '--frames', frames.join(','), at])).items }); },
    shots: (file, opts) => { fs.mkdirSync(workDir, { recursive: true, mode: 0o700 }); return readShots(file, { ...opts, workDir }); },

    // Frame prints of a movie (every `every` seconds, each the nearest frame within the
    // tolerance) or a still, written to `out`; none inside the skip ranges ([[t, t_end], ...]).
    async prints(file, { every = 1, tolerance = 0, size = 512, bands = true, skip = [], out, onProgress } = {}) {
      const args = ['--every', String(every || 1), '--tolerance', String(tolerance), '--size', String(size), '--out', out];
      if (bands) args.push('--bands');
      if (skip.length) args.push('--skip', skip.map(([a, b]) => `${a}:${b}`).join(','));
      const { done } = await runSwift('prints', [...args, file], { onProgress });
      return done;
    },

    // One frame lookup (see frame-lookup.mjs for the request): the tool's answer line.
    async lookup(request, { timeoutMs = 5 * 60 * 1000 } = {}) {
      const bin = await tool();
      const { done } = await runLines(bin, ['lookup'], { input: JSON.stringify(request), timeoutMs });
      return done;
    },
  };
}

// A frame is held when it barely changes (under 15 percent of the median change of the four frames
// on each side) while the picture around it moves (that median is 1.0 or more), and no other frame
// within two of it is low too: regular pairs from deinterlaced fields are not held frames.
export function heldFrames(y, times = []) {
  const low = new Array(y.length).fill(false);
  const med = new Array(y.length).fill(0);
  for (let i = 1; i < y.length; i++) {
    const nb = [];
    for (let j = Math.max(1, i - 4); j <= Math.min(y.length - 1, i + 4); j++) if (j !== i) nb.push(y[j]);
    if (!nb.length) continue;
    nb.sort((a, b) => a - b);
    med[i] = nb.length % 2 ? nb[(nb.length - 1) / 2] : (nb[nb.length / 2 - 1] + nb[nb.length / 2]) / 2;
    low[i] = med[i] >= 1.0 && y[i] < 0.15 * med[i];
  }
  const out = [];
  for (let i = 1; i < y.length; i++) {
    if (!low[i]) continue;
    let lone = true;
    for (let j = Math.max(1, i - 2); j <= Math.min(y.length - 1, i + 2); j++) if (j !== i && low[j]) lone = false;
    if (lone) out.push({ frame: i, t: times[i] ?? null, ydif: y[i], around: r2(med[i]) });
  }
  return out;
}
