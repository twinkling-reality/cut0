// Listening: an agent measures a clip's sound while it plays on this Mac, with nothing downloaded.
// The sound comes from a Core Audio process tap (tools/listen/cut0-listen.swift, built on first use
// with swiftc): of a browser of cut0's own playing a public page (listen-browser.mjs), or of one
// app the owner names by bundle id. The tapped processes are muted while tapped. The sound is split
// live into speech, music and effects by a local model (tools/separate/separate_stream.py), and
// only numbers are kept (listen-measure.mjs). No sound is written to disk or sent anywhere: it
// passes through pipes and memory, and each window is let go once it is measured.
//
// Separation runs on rolling windows: 24 s windows every 16 s. Of each window only the middle is
// kept, 4 s in from each inner edge, so every kept sample had sound on both sides of it; the first
// window keeps its start, and the last, which ends where the sound ends, keeps its end.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { run, nicedCmd, withQos } from './media.mjs';
import { Refusal, isStr } from './refusal.mjs';
import { extractorActor, requestMeta } from './store.mjs';
import { checkShape } from './door-filter.mjs';
import { lineFor } from './activity-lines.mjs';
import { RATE, createMeter, measureClip } from './listen-measure.mjs';
import { startChrome, sweepProfiles, CHROME, PLAYER_ERROR } from './listen-browser.mjs';
import { checkPublicUrl, NOT_PUBLIC } from './listen-address.mjs';
import { startProxy } from './listen-proxy.mjs';
import { startEar } from './song-ear.mjs';
import { heardIn } from './song-cutter.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const LISTEN_SOURCE = path.join(HERE, '..', 'tools', 'listen', 'cut0-listen.swift');
export const SEPARATE_SCRIPT = path.join(HERE, '..', 'tools', 'separate', 'separate_stream.py');
export const WINDOW_S = 24;
export const HOP_S = 16;
export const EDGE_S = 4;
export const MAX_SECONDS = 600;
// How long a browser cut0 opened a page in stays muted after the stretch while it still plays.
export const HOLD_S = 60;
// Browsers cut0 may open a page in for the owner (their default browser, or one named in
// listen-check --browser): never any other app.
export const BROWSERS = Object.freeze({
  'com.apple.Safari': 'Safari', 'com.google.Chrome': 'Google Chrome', 'org.mozilla.firefox': 'Firefox',
  'com.microsoft.edgemac': 'Microsoft Edge', 'com.brave.Browser': 'Brave Browser', 'company.thebrowser.Browser': 'Arc',
});
// Apps cut0 never taps: Final Cut Pro, and call and meeting apps, whose sound is other people.
export const REFUSED_APPS = Object.freeze([
  'com.apple.FinalCut', 'com.apple.FinalCutTrial', 'com.apple.FaceTime', 'us.zoom.xos', 'com.microsoft.teams', 'com.microsoft.teams2',
  'com.tinyspeck.slackmacgap', 'com.hnc.Discord', 'com.cisco.webexmeetingsapp', 'Cisco-Systems.Spark', 'com.skype.skype', 'net.whatsapp.WhatsApp',
  'ru.keepcoder.Telegram', 'org.whispersystems.signal-desktop', 'com.google.meet', 'com.apple.iChat',
]);
// Web apps installed from a browser (Meet, Teams and the like as their own app) are refused too.
const WEB_APP_PREFIXES = ['com.google.chrome.app.', 'com.microsoft.edgemac.app.', 'com.brave.browser.app.', 'com.apple.safari.webapp.', 'company.thebrowser.browser.app.'];
export const refusedApp = (bundle) => REFUSED_APPS.some((b) => b.toLowerCase() === bundle.toLowerCase()) || WEB_APP_PREFIXES.some((p) => bundle.toLowerCase().startsWith(p));
// One answer whether an app is not installed, not running or not allowed.
export const APP_UNAVAILABLE = (bundle) => `cut0 cannot listen to ${bundle}: name an app that is open and playing, other than Final Cut Pro or a call or meeting app.`;
const SPLIT_TIMEOUT_MS = 120000;
const READY_TIMEOUT_MS = 120000;
const nice = (cmd) => ['nice', '-n', '10', ...cmd];

// The capture tool, built once per source version into binDir and named by the source's hash.
export function createListenTool({ binDir = path.join(os.tmpdir(), 'cut0-bin'), log = () => {} } = {}) {
  let building = null;
  return function tool() {
    if (building) return building;
    building = (async () => {
      const src = await fsp.readFile(LISTEN_SOURCE);
      const tag = crypto.createHash('sha256').update(src).digest('hex').slice(0, 12);
      fs.mkdirSync(binDir, { recursive: true, mode: 0o700 });
      const bin = path.join(binDir, `cut0-listen-${tag}`);
      if (fs.existsSync(bin)) return bin;
      const tmp = `${bin}.part-${process.pid}`;
      log(`building cut0-listen (${tag})`);
      const arch = process.arch === 'arm64' ? 'arm64' : 'x86_64';
      await withQos('nice', () => run(...nicedCmd('swiftc', ['-O', '-target', `${arch}-apple-macos13.0`, LISTEN_SOURCE, '-o', tmp]), { timeoutMs: 5 * 60 * 1000 }));
      await fsp.rename(tmp, bin);
      return bin;
    })();
    building.catch(() => { building = null; });
    return building;
  };
}

// The separation command from a folder laid out as .venv/bin/python, code/ and
// weights/checkpoint-multi.ckpt.
export function separateCommand(dir, device = 'mps') {
  const d = path.resolve(dir);
  return [path.join(d, '.venv', 'bin', 'python'), '-I', SEPARATE_SCRIPT, path.join(d, 'code'), path.join(d, 'weights', 'checkpoint-multi.ckpt'), device];
}

// The capture tool's answer to `app <bundle>`: whether the app runs, and its name.
export async function appInfo(cmd, bundle) {
  const [bin, ...pre] = cmd;
  const { stdout } = await run(bin, [...pre, 'app', bundle], { timeoutMs: 20000 }).catch((e) => {
    const line = String(e.stderr ?? '').split('\n').map((l) => { try { return JSON.parse(l); } catch { return null; } }).find((o) => o?.line);
    throw new Refusal({ field: 'app', fix: line?.line ?? `could not ask about ${bundle}.` });
  });
  return JSON.parse(stdout.trim().split('\n').pop());
}

// cut0's own player: a small window of the capture tool (`play`) that is its own process, so a
// tap by its pid hears that page alone. It starts on a silent page of its own and loads the page
// only on go(), once the caller's tap is up; nothing is pressed or skipped. Its stdin is ours: when
// the daemon goes, so does the player, and it ends by its own timer after maxS in any case.
// Resolves to { pid, go(), state(), close() }; go() waits up to waitMs for the video to play with
// no ad showing and resolves to the state, or throws a Refusal naming what stopped it.
export async function startOwnPlayer(cmd, url, { maxS = 900, waitMs = 20000, log = () => {}, proxyPort, proxySecret, testHost = null } = {}) {
  const [bin, ...pre] = cmd;
  const child = spawn(bin, [...pre, 'play', '--max', String(Math.ceil(maxS)), '--proxy', `127.0.0.1:${proxyPort}`, ...(testHost ? ['--test-host', testHost] : []), '--', url], { stdio: ['pipe', 'pipe', 'pipe'] });
  child.stdin.on('error', () => {});
  // The proxy's secret goes on stdin, never in the arguments, which every user of this Mac can read.
  child.stdin.write(`${proxySecret}\n`);
  let last = null;
  let lastAt = 0;
  let pid = null;
  let ready = false;
  let failed = null;
  let exited = false;
  const lines = (stream, on) => { let buf = ''; stream.on('data', (c) => { buf += c; let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); try { on(JSON.parse(l)); } catch { /* not JSON */ } } }); };
  lines(child.stdout, (o) => { if (o.event === 'state') { last = o; lastAt = Date.now(); } });
  lines(child.stderr, (o) => { if (o.event === 'player') pid = o.pid; else if (o.event === 'ready') ready = true; else if (o.event === 'error') failed = o; else log(o.line ?? ''); });
  let closing = false;
  const deaths = [];
  child.on('close', () => { exited = true; if (!closing) deaths.splice(0).forEach((f) => f('cut0\'s player ended')); });
  const close = async () => {
    closing = true;
    if (exited) return;
    child.kill('SIGTERM');
    await new Promise((r) => { const t = setTimeout(() => { child.kill('SIGKILL'); r(); }, 2000); child.once('close', () => { clearTimeout(t); r(); }); });
  };
  const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });
  const until = Date.now() + 20000;
  while (!(pid && ready)) {
    if (failed || exited || Date.now() > until) { await close(); throw new Error(failed?.line ?? 'cut0\'s player did not start.'); }
    await sleep(20);
  }
  async function go() {
    child.stdin.write('go\n');
    const end = Date.now() + waitMs;
    while (!(last?.video && last.t > 0 && !last.paused && !last.ad && !last.error)) {
      if (failed?.error === 'address') throw new Refusal({ field: 'url', fix: NOT_PUBLIC }, 409);
      const why = failed?.line ?? (exited ? 'cut0\'s player closed' : last?.error ? `the player's own error ("${last.error.trim()}")` : null);
      if (why || Date.now() > end) {
        const fix = why ? `${why} stopped playback of ${hostOf(url)} in cut0's player.` : last?.video ? `the video on ${hostOf(url)} did not start playing in cut0's player within ${Math.round(waitMs / 1000)} s${last.ad ? ' (an ad was showing)' : ''}.` : `no video played on ${hostOf(url)} in cut0's player within ${Math.round(waitMs / 1000)} s.`;
        throw new Refusal({ field: 'url', fix }, 409);
      }
      await sleep(100);
    }
    return last;
  }
  return { pid, go, state: async () => (Date.now() - lastAt < 5000 ? last : null), close, onDeath: (f) => { if (exited) f('cut0\'s player ended'); else deaths.push(f); }, get refused() { return failed?.error === 'address'; } };
}

// The app this Mac opens web pages in: { bundle, name }.
export async function defaultBrowser(cmd) {
  const [bin, ...pre] = cmd;
  const { stdout } = await run(bin, [...pre, 'browser'], { timeoutMs: 20000 });
  return JSON.parse(stdout.trim().split('\n').pop());
}

// A page address that starts at start_s, where the site takes a start time in the address
// (YouTube's t=); null where it does not.
export function urlAt(url, start_s = 0) {
  const u = new URL(url);
  const host = u.hostname.replace(/^(www|m)\./, '');
  if (!start_s) return u.href;
  if (host !== 'youtube.com' && host !== 'youtu.be') return null;
  u.searchParams.set('t', `${Math.floor(start_s)}s`);
  return u.href;
}

// Rolling windows over sound that arrives in chunks. onWindow(start, samples, keepFrom, keepTo) is
// called with each window, in order; keep ranges tile the sound from 0 to its end exactly.
export function createWindows(onWindow, { window = WINDOW_S * RATE, hop = HOP_S * RATE, edge = EDGE_S * RATE } = {}) {
  let buf = new Float32Array(0);
  let bufStart = 0;
  let received = 0;
  let next = 0;
  let kept = 0;
  const slice = (a, b) => buf.slice(a - bufStart, b - bufStart);
  return {
    push(chunk) {
      const grown = new Float32Array(buf.length + chunk.length);
      grown.set(buf);
      grown.set(chunk, buf.length);
      buf = grown;
      received += chunk.length;
      // A window that ends exactly at what has come waits: if nothing more comes, end() takes it.
      while (received > next + window) {
        const to = next + window - edge;
        onWindow(next, slice(next, next + window), kept, to);
        kept = to;
        next += hop;
      }
      // Keep what a later window can still need: from the next start, or a full window back.
      const need = Math.max(0, Math.min(next, received - window));
      if (need - bufStart > hop) { buf = buf.slice(need - bufStart); bufStart = need; }
    },
    end() {
      if (received > kept) {
        const start = Math.max(0, received - window);
        onWindow(start, slice(start, received), kept, received);
        kept = received;
      }
      buf = new Float32Array(0);
      return received;
    },
  };
}

// The separation process, model loaded once: split(samples) gives { speech, music, sfx }.
export function startSeparator(cmd, { log = () => {} } = {}) {
  const child = spawn(...(([a, ...b]) => [a, b])(nice(cmd)), { stdio: ['pipe', 'pipe', 'pipe'] });
  let err = '';
  let out = Buffer.alloc(0);
  let pending = null;
  let failed = null;
  let readyResolve;
  let readyReject;
  const ready = new Promise((resolve, reject) => { readyResolve = resolve; readyReject = reject; });
  ready.catch(() => {});
  const fail = (e) => {
    if (failed) return;
    failed = e;
    readyReject(e);
    if (pending) { clearTimeout(pending.timer); pending.reject(e); pending = null; }
  };
  const readyTimer = setTimeout(() => { fail(new Error('the separation model did not load in time')); child.kill('SIGKILL'); }, READY_TIMEOUT_MS);
  child.stderr.on('data', (d) => {
    err = (err + d).slice(-4000);
    if (/(^|\n)ready\n/.test(err)) { clearTimeout(readyTimer); readyResolve(); }
  });
  child.stdin.on('error', () => {});
  child.on('error', (e) => fail(e));
  child.on('close', (code) => {
    clearTimeout(readyTimer);
    log(`separation: ${err.split('\n').filter((l) => l && !/^torch\.Size/.test(l)).slice(-2).join(' ')}`);
    fail(new Error(`the separation stopped (exit ${code}).`));
  });
  const take = () => {
    if (!pending || out.length < 4) return;
    const n = out.readUInt32LE(0);
    if (n !== pending.n) { fail(new Error(`the separation answered ${n} samples for ${pending.n}`)); return; }
    const size = 4 + 12 * n;
    if (out.length < size) return;
    const body = out.subarray(4, size);
    const stem = (k) => new Float32Array(body.buffer.slice(body.byteOffset + 4 * n * k, body.byteOffset + 4 * n * (k + 1)));
    const p = pending;
    pending = null;
    out = out.subarray(size);
    clearTimeout(p.timer);
    p.resolve({ speech: stem(0), music: stem(1), sfx: stem(2) });
  };
  child.stdout.on('data', (d) => { out = Buffer.concat([out, d]); take(); });
  return {
    ready,
    async split(samples) {
      await ready;
      if (failed) throw failed;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => { fail(new Error('the separation took too long on one window')); child.kill('SIGKILL'); }, SPLIT_TIMEOUT_MS);
        pending = { n: samples.length, resolve, reject, timer };
        const head = Buffer.alloc(4);
        head.writeUInt32LE(samples.length);
        child.stdin.write(head);
        child.stdin.write(Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength));
      });
    },
    async stop() {
      if (child.exitCode !== null || child.signalCode !== null) return;
      const head = Buffer.alloc(4);
      child.stdin.end(head);
      await new Promise((r) => { const t = setTimeout(() => { child.kill('SIGKILL'); r(); }, 5000); child.once('close', () => { clearTimeout(t); r(); }); });
    },
    kill() { if (child.exitCode === null) child.kill('SIGKILL'); },
  };
}

// One capture: the tool's stdout as float32 chunks to onSamples, its stderr JSON lines to onEvent.
// Spawned in its own process group so a group SIGKILL to the daemon does not drop the Core Audio
// tap before Chrome or the player finishes quitting (the tool keeps muting on stdout EOF until
// every tapped process is gone, up to 2 s). stop() ends it early (SIGTERM, SIGKILL fallback).
function startCapture(cmd, args, { onSamples, onEvent }) {
  const [bin, ...pre] = nice(cmd);
  const child = spawn(bin, [...pre, ...args], { detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let rest = Buffer.alloc(0);
  let lines = '';
  let error = null;
  child.stdout.on('data', (d) => {
    const b = rest.length ? Buffer.concat([rest, d]) : d;
    const whole = b.length - (b.length % 4);
    rest = Buffer.from(b.subarray(whole));
    if (whole) onSamples(new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + whole)));
  });
  child.stderr.on('data', (d) => {
    lines += d;
    let i;
    while ((i = lines.indexOf('\n')) >= 0) {
      const l = lines.slice(0, i);
      lines = lines.slice(i + 1);
      let o;
      try { o = JSON.parse(l); } catch { continue; }
      if (o.event === 'error') error = o;
      onEvent(o);
    }
  });
  const done = new Promise((resolve) => {
    child.on('error', (e) => resolve({ code: -1, error: { error: 'spawn', line: `the capture tool could not start: ${e.message}` } }));
    child.on('close', (code) => resolve({ code, error }));
  });
  const stop = () => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    try { child.kill('SIGTERM'); } catch { /* gone */ }
    const t = setTimeout(() => { if (child.exitCode === null && child.signalCode === null) try { child.kill('SIGKILL'); } catch { /* gone */ } }, 2000);
    t.unref();
    child.once('close', () => clearTimeout(t));
  };
  return { done, stop, pid: child.pid };
}

const plain = (e) => (e instanceof Refusal ? e.problems.map((p) => p.fix).join(' ') : e.message);

// Listen once and measure. source:
//   { url, start_s }: a public page in cut0's own player, or, where it does not play there, in a
//     headless Chrome of cut0's own. Each starts on a silent page of its own; the tap is up, by
//     pid, before the page loads, samples count from when the video plays, and the player or
//     Chrome is closed while the tap is still up, so nothing is heard aloud. A failed result with
//     own_failed: true means the page played in neither.
//   { url, start_s, browser: 'default' | <bundle id> }: the owner's own browser, opened with opener
//     (`open` by default) and tapped by bundle id once it makes sound. Whatever it plays is
//     measured, an ad included; refused while it already makes sound, as every tab is heard.
//     cut0 cannot stop the page: after the stretch the browser stays muted while it still makes
//     sound, up to HOLD_S, and the tab stays open.
//   { bundle } (an app by bundle id) or { pid } (a process and those under it): the owner's CLI.
// With a separation command the sound is split and measured by stem; without, only the mix is
// measured. onEvent gets { event: 'start' | 'end', line, ... } as it happens. Resolves to
// { status, line, heard_s, from_s, title, name, measures }, status one of done, silent, stopped,
// failed.
// testHost ("127.0.0.1:<port>") lets the real-tap test serve its own page: only that test passes
// it, and createListener never does.
export function listen({ capture, separate = null, songEar = null, source, seconds, chrome = CHROME, opener = ['open'], soundWaitMs = 20000, loadMs = 45000, lookup, testHost = null, browsers = BROWSERS, log = () => {}, onEvent = () => {} }) {
  const addr = { ...(lookup ? { lookup } : {}), testHost };
  let proxy = null;
  let stopped = false;
  let current = null;
  let separator = null; let ear = null;
  const control = { stop() { stopped = true; current?.stop(); } };
  control.done = (async () => {
    const meters = { mix: createMeter(), speech: createMeter(), music: createMeter(), sfx: createMeter(), rest: createMeter() };
    let queue = Promise.resolve();
    let splitError = null;
    const windows = createWindows((start, samples, from, to) => {
      queue = queue.then(async () => {
        if (splitError || !separator) return;
        try {
          const s = await separator.split(samples);
          const a = from - start;
          const b = to - start;
          meters.speech.push(s.speech.subarray(a, b));
          meters.music.push(s.music.subarray(a, b));
          meters.sfx.push(s.sfx.subarray(a, b));
          const rest = new Float32Array(b - a);
          for (let i = 0; i < rest.length; i++) rest[i] = s.speech[a + i] + s.sfx[a + i];
          meters.rest.push(rest);
        } catch (e) { splitError = e; }
      });
    });
    const need = Math.round(seconds * RATE);
    let samples = 0;
    const take = (x) => {
      const part = x.length > need - samples ? x.subarray(0, need - samples) : x;
      if (!part.length) return;
      samples += part.length;
      meters.mix.push(part);
      if (separator) windows.push(part);
      ear?.push(part);
    };
    // The end of what was heard: measured, or why nothing was kept.
    const measure = async ({ name, title = null, fromS = null, extra = {}, tail = '' }) => {
      windows.end();
      const heard = samples / RATE;
      await queue;
      if (splitError) return { status: 'failed', line: splitError.message, heard_s: heard };
      const m = separator ? meters : { mix: meters.mix };
      const measures = measureClip(Object.fromEntries(Object.entries(m).map(([k, v]) => [k, v.blocks])));
      // A song for a cut (song-cutter.mjs): numbers too. Without them the rest is kept all the same.
      const song = ear ? await ear.end().then(heardIn).catch((e) => { log(`listen: where the voice of the song is: ${e.message}`); return null; }) : null;
      return { status: 'done', ...(song ? { song } : {}), line: `Listened to ${name ?? 'the clip'} for ${Math.round(heard)} s.${tail}`, heard_s: heard, from_s: fromS, title, name, separated: !!separator, measures, ...extra };
    };

    // cut0's player or cut0's Chrome: tap first, then the page; close it before the tap ends.
    async function own(kind) {
      const at = kind === 'player' ? urlAt(source.url, source.start_s ?? 0) : source.url;
      if (!at) throw new Refusal({ field: 'start_s', fix: 'cut0\'s player cannot start this site partway: it takes no start time in its address.' }, 409);
      const maxS = seconds + (kind === 'player' ? soundWaitMs : loadMs * 2) / 1000 + 60;
      proxy ??= await startProxy({ lookup, testHost, log });
      // In Chrome the proxy connects only to what DevTools saw the page ask for, from before Chrome
      // starts; WebKit gives no such view, and the player's own rules hold it instead.
      let permits = null;
      proxy.permit = kind === 'chrome' ? (h, p) => !!permits?.(h, p) : null;
      const src = kind === 'player'
        ? await startOwnPlayer(capture, at, { maxS, waitMs: soundWaitMs, log, proxyPort: proxy.port, proxySecret: proxy.secret, testHost })
        : await startChrome({ chrome, maxS, log, lookup, testHost, proxyPort: proxy.port, proxySecret: proxy.secret });
      permits = src.permits ?? null;
      let cap = null;
      let watch = null;
      let recording = false;
      let interrupted = null;
      let permission = '';
      let zeroRun = 0;
      let finish = null;
      const ended = new Promise((r) => { finish = r; });
      // The player or Chrome ending on its own (killed, crashed) ends the listen at once.
      let died = null;
      const death = new Promise((r) => { src.onDeath((why) => { died = src.refused ? NOT_PUBLIC : why; interrupted = died; finish('interrupted'); r(); }); });
      // Close the page while the tap is still up, then end the tap: what plays after the stretch
      // is never heard aloud.
      const shut = async () => { clearInterval(watch); await src.close().catch(() => {}); cap?.stop(); };
      current = { stop: () => finish('stopped') };
      try {
        if (stopped) return { status: 'stopped', line: 'Stopped before listening began.', heard_s: 0 };
        let tapUp = null;
        const up = new Promise((r) => { tapUp = r; });
        cap = startCapture(capture, ['capture', '--pid', String(src.pid), '--seconds', String(Math.ceil(maxS)), '--silence', '0', '--wait', '15'], {
          onSamples: (x) => {
            if (!recording) return;
            // Zeros from the start while the page plays: macOS giving silence (no permission).
            if (zeroRun >= 0) { if (x.some((v) => v !== 0)) zeroRun = -1; else zeroRun += x.length; }
            take(x);
            if (samples >= need) finish('done');
          },
          onEvent: (o) => { if (o.event === 'start') { permission = o.permission_app ?? ''; tapUp(o); } },
        });
        const first = await Promise.race([up, cap.done.then((d) => ({ dead: d }))]);
        if (first.dead) throw new Error(first.dead.error?.line ?? 'the capture tool ended before the tap was up.');
        const dying = death.then(() => { throw new Refusal({ field: 'url', fix: died === NOT_PUBLIC ? NOT_PUBLIC : `${died} before the page played.` }, 409); });
        dying.catch(() => {});
        const going = kind === 'player' ? src.go() : src.go(source.url, { start_s: source.start_s ?? 0, loadMs });
        going.catch(() => {});
        const s = await Promise.race([going, dying]);
        if (stopped) { await shut(); return { status: 'stopped', line: 'Stopped before listening began.', heard_s: 0 }; }
        const fromS = s.t ?? null;
        const startedAt = Date.now();
        zeroRun = 0;
        recording = true;
        onEvent({ event: 'start', line: `Listening to ${s.title ?? 'the page'} for ${seconds} s, muted while tapped`, mute: 'mutedWhenTapped', pid: src.pid, ...(src.guardPid ? { guard: src.guardPid } : {}) });
        // An ad, a pause, the end, the player's error, a stall, or a page that stops answering.
        watch = setInterval(async () => {
          const st = await src.state().catch(() => null);
          if (src.refused) { interrupted = NOT_PUBLIC; finish('interrupted'); return; }
          if (!st) { if (Date.now() - startedAt > 5000) { interrupted = 'the page stopped answering'; finish('interrupted'); } return; }
          const drift = (Date.now() - startedAt) / 1000 - (st.t - fromS);
          const why = st.ad ? 'an ad began' : st.error ? `the player stopped with ${PLAYER_ERROR}` : st.ended ? 'the video ended' : st.paused ? 'the video paused' : drift > 1.5 ? 'the video stopped to load' : null;
          if (why) {
            // A page sent off the public web shows a stall or an error first: the refusal, when it
            // comes within a second, is the one answer.
            clearInterval(watch);
            for (let i = 0; i < 10 && !src.refused; i++) await new Promise((r) => { setTimeout(r, 100); });
            interrupted = src.refused ? NOT_PUBLIC : why;
            finish('interrupted');
            return;
          }
          if (zeroRun >= 3 * RATE) { interrupted = 'silent'; finish('silent'); }
        }, 500);
        cap.done.then(() => finish('capture'));
        const how = await ended;
        await shut();
        const { code, error } = await cap.done;
        const heard = samples / RATE;
        if (how === 'stopped') return { status: 'stopped', line: `Stopped listening after ${Math.round(heard)} s; nothing was kept.`, heard_s: heard };
        if (how === 'silent') {
          return { status: 'silent', heard_s: heard, app: permission || null, line: `The page was playing, but every sample cut0 heard for 3 s was zero. macOS gives silence when System Audio Recording is not allowed: allow it for ${permission || 'the app that started cut0'} in System Settings > Privacy & Security > Screen & System Audio Recording (System Audio Recording Only), then listen again.` };
        }
        if (how === 'interrupted' && interrupted === NOT_PUBLIC) return { status: 'failed', line: NOT_PUBLIC, heard_s: heard };
        if (how === 'interrupted') return { status: 'failed', line: `${interrupted} while cut0 listened, after ${Math.round(heard)} s; nothing was kept.`, heard_s: heard };
        if (how === 'capture' && samples < need) return { status: 'failed', line: error?.line ?? `the capture tool exited with code ${code} after ${Math.round(heard)} s.`, heard_s: heard };
        return measure({ name: s.title, title: s.title, fromS, extra: { via: kind === 'player' ? 'cut0 player' : 'cut0 chrome' } });
      } finally {
        await shut();
        current = null;
      }
    }

    async function owner() {
      await checkPublicUrl(source.url, addr);
      const named = source.browser !== 'default';
      const browser = named ? { bundle: source.browser } : await defaultBrowser(capture);
      if (!Object.hasOwn(browsers, browser.bundle)) throw new Refusal({ field: 'browser', fix: `cut0 opens a page for you only in one of these browsers: ${Object.values(browsers).join(', ')}.` }, 409);
      browser.name = browsers[browser.bundle];
      const at = urlAt(source.url, source.start_s ?? 0);
      if (!at) throw new Refusal({ field: 'start_s', fix: 'this site takes no start time in its address: give start_s 0, or use the start of the clip.' });
      const info = await appInfo(capture, browser.bundle);
      browser.name = browser.name ?? info.name ?? browser.bundle;
      if (info.installed === false) throw new Refusal({ field: 'browser', fix: `${browser.name} is not installed on this Mac.` }, 409);
      // A browser plays sound from helper processes; where macOS does not say which app a helper
      // works for, cut0 cannot be sure it hears this browser alone.
      if (info.isolation !== 'responsible') throw new Refusal({ field: 'browser', fix: `cut0 cannot tie ${browser.name}'s helper processes to it on this Mac, so it cannot hear that browser alone.` }, 409);
      // A tap of the browser hears every tab: one already making sound would be measured too.
      if (info.playing) throw new Refusal({ field: 'url', fix: `${browser.name} is already making sound, and cut0 would hear it with the page: pause what plays there, then ask again.` }, 409);
      await run(opener[0], [...opener.slice(1), ...(named ? ['-b', browser.bundle] : []), at], { timeoutMs: 20000 });
      // Wait for the browser to make sound, then tap it. cut0 never clicks in the browser: a page
      // that does not start by itself is reported, not pressed.
      const until = Date.now() + soundWaitMs;
      while (!(await appInfo(capture, browser.bundle)).playing) {
        if (stopped) return { status: 'stopped', line: 'Stopped before listening began.', heard_s: 0 };
        if (Date.now() > until) throw new Refusal({ field: 'url', fix: `the page did not start playing in ${browser.name} within ${Math.round(soundWaitMs / 1000)} s of cut0 opening it (a browser may hold back sound on a page opened from outside until someone presses play): nothing was kept. The tab stays open.` }, 409);
        await new Promise((r) => { setTimeout(r, 500); });
      }
      return byCapture(['--bundle', browser.bundle, '--hold', String(HOLD_S)], browser);
    }

    // An app or a process, or the owner's browser, tapped as it plays: the tool's clock ends it.
    async function byCapture(args, browser = null) {
      if (stopped) return { status: 'stopped', line: 'Stopped before listening began.', heard_s: 0 };
      let padded = 0;
      let held = null;
      let name = browser?.name ?? null;
      const cap = startCapture(capture, ['capture', ...args, '--seconds', String(seconds)], {
        onSamples: take,
        onEvent: (o) => {
          if (o.event === 'done') { padded = o.padded_s ?? 0; held = { s: o.held_s ?? 0, playing: !!o.still_playing }; }
          if (o.event === 'start') { name ??= o.name; onEvent({ event: 'start', line: o.line, mute: o.mute }); }
        },
      });
      current = { stop: () => cap.stop() };
      const { code, error } = await cap.done;
      current = null;
      const heard = samples / RATE;
      if (stopped) return { status: 'stopped', line: `Stopped listening after ${Math.round(heard)} s; nothing was kept.`, heard_s: heard };
      if (code === 3) return { status: 'silent', line: error?.line ?? 'Every sample heard was zero.', heard_s: heard, app: error?.app ?? null };
      if (code !== 0) return { status: 'failed', line: error?.line ?? `the capture tool exited with code ${code}.`, heard_s: heard };
      const tail = padded > 0 ? ` ${name ?? 'The app'} sent no sound for the last ${Math.round(padded)} s, measured as silence.` : '';
      if (!browser) return measure({ name, tail, extra: { silent_tail_s: padded } });
      const kept = held ? (held.playing ? ` cut0 kept ${browser.name} muted for ${Math.round(held.s)} s more, and it was still making sound when cut0 let go: the page plays on aloud.` : ` cut0 kept ${browser.name} muted for ${Math.round(held.s)} s more, until it went quiet.`) : '';
      return measure({
        name, fromS: source.start_s ?? 0, tail: `${tail} This is whatever ${browser.name} played in that time: cut0 cannot tell an ad from the video there.${kept} The tab stays open.`,
        extra: { silent_tail_s: padded, ...(held ? { muted_after_s: Math.round(held.s * 10) / 10, still_playing: held.playing } : {}), via: source.browser === 'default' ? 'default browser' : 'named browser', browser: browser.name },
      });
    }

    try {
      if (songEar) ear = await songEar().then((bin) => startEar(bin)).catch((e) => { log(`listen: where the voice of the song is: ${e.message}`); return null; });
      if (separate) { separator = startSeparator(separate, { log }); await separator.ready; }
      if (source.url && source.browser) return await owner();
      if (source.url) {
        await checkPublicUrl(source.url, addr);
        let first = null;
        try {
          return await own('player');
        } catch (e) {
          if (!(e instanceof Refusal) || e.problems?.[0]?.fix === NOT_PUBLIC || stopped) throw e;
          first = e;
          log(`listen: cut0's player: ${plain(e)}`);
        }
        try {
          return await own('chrome');
        } catch (e) {
          if (!(e instanceof Refusal) || e.problems?.[0]?.fix === NOT_PUBLIC || stopped) throw e;
          return { status: 'failed', own_failed: true, heard_s: 0, line: `The page did not play in cut0's player (${plain(first)}) or in cut0's Chrome (${plain(e)}).` };
        }
      }
      if (source.bundle) {
        const refused = refusedApp(source.bundle);
        const info = refused ? null : await appInfo(capture, source.bundle).catch(() => null);
        if (!info || info.installed === false || !info.running) throw new Refusal({ field: 'app', fix: APP_UNAVAILABLE(source.bundle) }, 409);
        return await byCapture(['--bundle', source.bundle]);
      }
      return await byCapture(['--pid', String(source.pid)]);
    } catch (e) {
      if (!(e instanceof Refusal) && !(e instanceof Error)) throw e;
      return { status: 'failed', line: plain(e), heard_s: samples / RATE, ...(e instanceof Refusal ? { refusal: e } : {}) };
    } finally {
      await proxy?.close().catch(() => {}); ear?.stop();
      if (separator) { await separator.stop().catch(() => {}); separator.kill(); }
      onEvent({ event: 'end' });
    }
  })();
  return control;
}

// ---------- the door tool, the owner's yes, and what is kept ----------

export const LISTEN_TOOL = {
  name: 'listen', title: 'Listen to a clip and measure its sound',
  description: 'Measure the sound of a public video page while it plays on this Mac, with nothing downloaded: when music enters, how fast it rises, how far under the voices it sits, and loudness over time for the mix, speech, music and effects. '
    + `Give url (a public http(s) page that plays without a sign-in), start_s, seconds (1 to ${MAX_SECONDS}) and label (the clip in your own words). `
    + 'cut0 plays the page in a small player window of its own, or where it does not play there in a headless Chrome of its own, muted, listens in real time, and closes it after. Only numbers are kept. Where the owner set up the local model for it the sound is split into speech, music and effects; without it you get the whole sound\'s loudness over time, with music null. '
    + 'Nothing plays until the owner says yes, to this page or once to the songs of the film (song: true): you get {id, status: "waiting"}. Call again with {id} for the status; once done it gives the numbers and the ids of the observations (listen.music, listen.loudness) to read. '
    + 'If the page plays in neither, cut0 itself asks the owner whether to play it in their own browser, and the status names that new listen.',
  inputSchema: {
    type: 'object',
    properties: {
      project: { type: 'string' }, url: { type: 'string', description: 'a public http(s) page with the video' },
      start_s: { type: 'number', minimum: 0, description: 'where in the video to start, in seconds (0 by default)' },
      seconds: { type: 'integer', minimum: 1, maximum: MAX_SECONDS },
      label: { type: 'string', description: 'what the clip is, in a few words' }, song: { type: 'boolean', description: 'true for a song you may cut to: also measures where somebody sings and where it can stop (cut0://song)' }, id: { type: 'string', description: 'a listen id, to read its status' },
    },
    additionalProperties: false,
  },
};

// One yes for the songs of a film (setting agent.songs): a listen with song: true starts by itself on a page of one of these, where songs and
// videos are, and under them. Any other page waits for the owner's yes, and so does a page in the owner's own browser. What the guard
// of addresses refuses stays refused, and the owner can stop a listen that runs.
export const SONGS_YES = 'agent.songs';
export const SONG_PAGES = Object.freeze(['youtube.com', 'youtu.be', 'vimeo.com', 'soundcloud.com', 'bandcamp.com', 'freemusicarchive.org', 'artlist.io', 'epidemicsound.com', 'musicbed.com']);
export const songPage = (url) => { const h = hostOf(url); return !!h && url.startsWith('https:') && SONG_PAGES.some((x) => h === x || h.endsWith(`.${x}`)); };

const LISTEN_ID = /^listen-[1-9]\d{0,8}$/;
const WAITING_MAX = 5;
const ENDED_KEEP = 50;
const ASK_KEYS = new Set(['project', 'url', 'start_s', 'seconds', 'label', 'song', 'id']);
// Seconds since 2026: an id floor that keeps rising across restarts, so ids never repeat.
const idFloor = () => Math.max(1, Math.floor((Date.now() - Date.UTC(2026, 0, 1)) / 1000));
// Where a page is, for every lane: its host. The full address stays with the asking lane and the owner.
export const hostOf = (url) => { try { return new URL(url).hostname; } catch { return null; } };
// A door call's arguments as the activity log keeps them: the page's host and a hash, not its address.
export function listenArgsForLog(args) {
  if (!args || typeof args !== 'object' || typeof args.url !== 'string') return args;
  return { ...args, url: { host: hostOf(args.url), sha256: crypto.createHash('sha256').update(args.url).digest('hex') } };
}
const EXPIRES_MS = 10 * 60 * 1000;
const LABEL_MAX = 120;
const URL_MAX = 2000;
const TAP_DARWIN = [23, 2];

// The listener: requests from agents held in memory until the owner says yes (op listen_go) or
// no, one listen at a time, the line in the live stream while it runs, and the numbers kept as
// observations of an extractor run (cut0.listen) when it ends. capture: the capture command (the
// built tool by default); separate: the separation command, or null when none is set up.
export function createListener({ store, binDir, log = () => {}, capture = null, separate = null, songEar = null, chrome = CHROME, opener = ['open'], osRelease = os.release(), platform = os.platform(), lookup, browsers = BROWSERS, expiresMs = EXPIRES_MS } = {}) {
  const built = createListenTool({ binDir, log });
  const captureCmd = async () => capture ?? [await built()];
  // Built when the daemon starts with a separation set up, else once the owner said yes to a listen; never on an agent's ask.
  if (separate && !capture) built().catch((e) => log(`listen: building the capture tool: ${e.message}`));
  sweepProfiles().catch(() => {});
  const listens = new Map();
  let counter = 0; let closing = false;
  const db = store.db;
  const q = {
    max: db.prepare("SELECT max(CAST(substr(json_extract(result, '$.id'), 8) AS INTEGER)) AS n FROM calls WHERE tool = 'listen'"),
    maxKey: db.prepare("SELECT max(CAST(substr(key, 8, instr(key, ':') - 8) AS INTEGER)) AS n FROM call_keys WHERE key LIKE 'listen-%:%'"),
    end: db.prepare("SELECT * FROM calls WHERE via = 'listen' AND tool = 'listen_end' AND json_extract(args, '$.listen') = ? ORDER BY id DESC LIMIT 1"),
    event: db.prepare('SELECT id, kind, payload FROM events WHERE id = ?'),
    yes: db.prepare("SELECT id FROM events WHERE kind = 'setting' AND json_extract(payload, '$.name') = ? AND project IN (?, '*') ORDER BY (project = '*'), id DESC LIMIT 1"),
  };
  const running = () => [...listens.values()].find((l) => l.status === 'running') ?? null;
  const waitingList = () => [...listens.values()].filter((l) => l.status === 'waiting');
  // Whether the owner's one yes for the songs of this film covers it, asked anew each time, so that it ends when it is turned off.
  const covered = (l) => l.song === true && !l.browser && songPage(l.url) && store.settingOf(l.project, SONGS_YES) === true;
  // Starts the next one it covers, where nothing runs.
  function goOn() {
    if (running()) return; const l = waitingList().find(covered); if (!l) return;
    l.allowed = SONGS_YES; begin(l, { id: q.yes.get(SONGS_YES, l.project)?.id ?? null });
  }
  // Ended listens past the last ENDED_KEEP are let go (their end stays in the activity log).
  function prune() {
    const ended = [...listens.values()].filter((l) => !['waiting', 'running'].includes(l.status));
    for (const l of ended.slice(0, Math.max(0, ended.length - ENDED_KEEP))) listens.delete(l.id);
  }
  const nextId = () => {
    counter = Math.max(counter + 1, idFloor(), (q.max.get().n ?? 0) + 1, (q.maxKey.get().n ?? 0) + 1);
    return `listen-${counter}`;
  };

  function note(l, tool, args) {
    try {
      store.activity.external({ key: `${l.id}:${tool}`, time: new Date().toISOString(), lane: l.lane, via: 'listen', tool, project: l.project, args, result: { line: lineFor(tool, args) }, cls: 'D' });
    } catch (e) { log(`listen: activity log: ${e.message}`); }
  }
  store.activity.addRunning?.(() => {
    const l = running();
    return l?.since ? [{ lane: l.lane, tool: 'listen', line: `Listening to ${l.name} for ${l.seconds} s`, since: l.since, project: l.project }] : [];
  });

  // Requests that waited too long are let go.
  function sweep() {
    let gone = false;
    for (const l of waitingList()) {
      if (Date.now() >= l.expires && !covered(l)) { l.status = 'expired'; note(l, 'listen_end', { listen: l.id, project: l.project, status: 'expired' }); gone = true; }
    }
    if (gone) store.activity.changed?.();
  }
  const timer = setInterval(sweep, 30000);
  timer.unref?.();

  // What saying yes does, shown to the owner before they answer: the page (host first),
  // the length, and the app that will play it.
  const consent = (l) => {
    const page = `${hostOf(l.url)} (${l.url})`;
    if (l.browser) {
      return `cut0 opens ${page} in ${l.browserName}, your own browser, and listens for ${l.seconds} s, muted while it listens, keeping only numbers. It hears whatever ${l.browserName} plays (an ad included) and cannot stop the page: it plays on after, kept muted up to ${HOLD_S} s while it still makes sound, and the tab stays open for you to close.`;
    }
    return `cut0 plays ${page} for ${l.seconds} s in a small player window of its own, or where the page does not play there in a headless Chrome of its own, muted, keeps only numbers, and closes it after.`;
  };
  const view = (l) => ({
    id: l.id, status: l.status, project: l.project, lane: l.lane,
    by: { lane: l.lane, ...(store.roleOfLane?.(l.lane) ?? { role: null, name: null, mark: null }) },
    url: l.url, host: hostOf(l.url), name: l.name,
    ...(l.browser ? { browser: l.browserName, asked_by: 'cut0', ...(l.fallbackOf ? { after: l.fallbackOf } : {}) } : {}), start_s: l.start_s, seconds: l.seconds, label: l.label, ...(l.song ? { song: true } : {}), ...(l.allowed ? { allowed_by: `the owner's yes to the songs of this film (${l.allowed})` } : {}), time: l.time, ...(l.status === 'waiting' ? { expires: new Date(l.expires).toISOString() } : {}),
    ...(l.result ? { result: l.result } : {}), ...(l.next ? { next: l.next } : {}), line: l.line, consent: consent(l),
  });

  function check(a) {
    for (const k of Object.keys(a)) {
      if (!ASK_KEYS.has(k)) throw new Refusal({ field: k, fix: 'listen takes a page (url), start_s, seconds and label: cut0 chooses how to play it.' });
    }
    store.needProject(a.project);
    if (typeof a.url !== 'string' || a.url.length > URL_MAX) throw new Refusal({ field: 'url', fix: NOT_PUBLIC });
    if (!Number.isInteger(a.seconds) || a.seconds < 1 || a.seconds > MAX_SECONDS) throw new Refusal({ field: 'seconds', fix: `seconds is how long to listen, a whole number from 1 to ${MAX_SECONDS}.` });
    if (a.start_s !== undefined && (typeof a.start_s !== 'number' || !Number.isFinite(a.start_s) || a.start_s < 0 || a.start_s > 86400)) throw new Refusal({ field: 'start_s', fix: 'start_s is where in the video to start, in seconds, 0 or more.' });
    if (!isStr(a.label) || a.label.length > LABEL_MAX) throw new Refusal({ field: 'label', fix: `label names the clip in a few words, up to ${LABEL_MAX} characters.` });
    checkShape(a.label, 'label');
    if (a.song !== undefined && typeof a.song !== 'boolean') throw new Refusal({ field: 'song', fix: 'song is true for a song that may go into the cut, or left out.' });
    const [maj, min] = String(osRelease).split('.').map(Number);
    if (platform !== 'darwin' || maj < TAP_DARWIN[0] || (maj === TAP_DARWIN[0] && min < TAP_DARWIN[1])) {
      throw new Refusal({ field: 'tool', fix: 'listening needs macOS 14.2 or later, which has Core Audio process taps.' }, 409);
    }
  }

  // An agent's request, or with id alone, where one stands.
  async function request(ctx, a = {}) {
    if (a.id !== undefined) {
      if (typeof a.id !== 'string' || !LISTEN_ID.test(a.id)) throw new Refusal({ field: 'id', fix: 'id is the id listen gave, e.g. "listen-3".' });
      sweep();
      // A run's token sees its project's listens alone: another project's answers as none.
      const bound = typeof ctx?.budget?.project === 'string' ? ctx.budget.project : null;
      const l = listens.get(a.id);
      if (l && l.lane === ctx.lane && (!bound || l.project === bound)) return view(l);
      const end = q.end.get(a.id);
      if (!end || end.lane !== ctx.lane || (bound && end.project !== bound)) throw new Refusal({ field: 'id', fix: `no listen ${a.id} of yours.` }, 404);
      const e = JSON.parse(end.args);
      return { id: a.id, status: e.status, project: end.project, ...(e.result ? { result: e.result } : {}), line: JSON.parse(end.result ?? '{}').line ?? null };
    }
    check(a);
    sweep();
    // One listen per lane from ask to end: a waiting or running one, cut0's own ask included.
    if ([...listens.values()].some((x) => x.lane === ctx.lane && ['waiting', 'running'].includes(x.status))) throw new Refusal({ field: 'tool', fix: 'a listen of yours waits for the owner or runs already: wait for it to end.' }, 429);
    if (waitingList().length >= WAITING_MAX) throw new Refusal({ field: 'tool', fix: `${WAITING_MAX} listens wait for the owner already: wait for an answer.` }, 429);
    const { url } = await checkPublicUrl(a.url, lookup ? { lookup } : {});
    const id = nextId();
    const l = {
      id, lane: ctx.lane, project: a.project, url, name: `a page on ${hostOf(url)}`, browser: null, start_s: a.start_s ?? 0, seconds: a.seconds, label: a.label.trim(), ...(a.song ? { song: true } : {}),
      time: new Date().toISOString(), expires: Date.now() + expiresMs, status: 'waiting',
    };
    if (covered(l)) {
      listens.set(id, l); l.line = `${id} waits until cut0 is done listening to ${running()?.name}: the owner lets it listen to the songs of this film.`; goOn(); prune(); return view(l);
    }
    l.line = `Asked the owner to let cut0 listen to ${l.name} for ${a.seconds} s: ${id} waits for the owner's yes.`;
    listens.set(id, l);
    prune();
    return view(l);
  }

  const need = (id) => {
    if (typeof id !== 'string' || !LISTEN_ID.test(id)) throw new Refusal({ field: 'listen', fix: 'listen is the id of a listen, e.g. "listen-3".' });
    sweep();
    const l = listens.get(id);
    if (!l) throw new Refusal({ field: 'listen', fix: `no listen ${id} waits.` }, 404);
    return l;
  };
  // The owner's yes: an owner event (listen_decision), written at finish like any owner write.
  // A yes that could not start a listen is refused before it is written, so it leaves no event.
  // The event is class P: it names the full page address.
  function goDraft(input, request) {
    const l = need(input?.listen);
    const can = () => {
      if (l.status === 'waiting' && Date.now() >= l.expires) throw new Refusal({ field: 'listen', fix: `${l.id} has expired, not waiting.` }, 409);
      if (l.status !== 'waiting') throw new Refusal({ field: 'listen', fix: `${l.id} is ${l.status}, not waiting.` }, 409);
      if (running()) throw new Refusal({ field: 'listen', fix: `cut0 is listening to ${running().name} now: say yes once it ends.` }, 409);
    };
    can();
    return {
      kind: 'listen_decision', project: l.project, ref: l.id, about: null, class: 'P',
      payload: { action: 'go', listen: l.id, url: l.url, host: hostOf(l.url), ...(l.browser ? { browser: l.browserName } : {}), name: l.name, start_s: l.start_s, seconds: l.seconds, label: l.label, lane: l.lane, consent: consent(l), request: requestMeta(request) },
      check(before) {
        can();
        if (before.some((d) => d.kind === 'listen_decision')) throw new Refusal({ field: 'listen', fix: 'cut0 listens to one page at a time: say yes to one listen per answer.' }, 409);
      },
    };
  }
  store.ownerOp?.('listen_go', goDraft);

  function begin(l, ev) {
    if (l.status !== 'waiting') throw new Refusal({ field: 'listen', fix: `${l.id} is ${l.status}, not waiting.` }, 409);
    if (running()) throw new Refusal({ field: 'listen', fix: `cut0 is listening to ${running().name} now.` }, 409);
    l.status = 'running';
    l.event = ev.id;
    l.line = `Listening to ${l.name} for ${l.seconds} s.`;
    l.control = { stop() { l.stopped = true; } };
    l.done = (async () => {
      let r;
      try {
        l.control = listen({
          capture: await captureCmd(), separate, songEar: l.song ? songEar : null, chrome, opener, log, lookup, browsers, seconds: l.seconds,
          source: { url: l.url, start_s: l.start_s, ...(l.browser ? { browser: l.browser } : {}) },
          onEvent: (e) => {
            if (e.event !== 'start') return;
            l.since = new Date().toISOString();
            note(l, 'listen_start', { listen: l.id, project: l.project, name: l.name, seconds: l.seconds, by: 'owner', event: ev.id });
            store.activity.changed?.();
          },
        });
        if (l.stopped) l.control.stop();
        r = await l.control.done;
      } catch (e) { r = { status: 'failed', line: e.message, heard_s: 0 }; }
      // cut0's own ask is made while this listen still runs, so the lane's one slot passes from
      // this listen to the ask with no moment between them.
      const next = r.own_failed && !l.browser ? await ownerAsk(l).catch((e) => { log(`listen: ${l.id}: ${e.message}`); return null; }) : null;
      finish(l, r, next);
    })();
    return { listen: l.id, status: 'running', line: l.line };
  }

  function finish(l, r, next = null) {
    l.status = r.status;
    l.line = r.line + (next?.line ?? '');
    if (next?.id) l.next = next.id;
    l.since = null;
    if (r.status === 'done') {
      try {
        const m = r.measures;
        const run = store.startRun(extractorActor('listen', 'cut0-listen', '1'), l.project, {
          params: { listen: l.id, host: hostOf(l.url), start_s: l.start_s, seconds: l.seconds, label: l.label, event: l.event, ...(l.allowed ? { allowed: l.allowed } : {}) },
        });
        const about = { label: l.label, host: hostOf(l.url), title: r.title, from_s: r.from_s, heard_s: r.heard_s, ...(r.via ? { via: r.via } : {}) };
        const [music, loudness, song] = store.observe(run, [
          { name: 'listen.music', value: { ...about, split: r.separated, first_sound_s: m.first_sound_s, ...(m.music ?? { music: null }), integrated: m.integrated }, text: l.label },
          { name: 'listen.loudness', value: { ...about, split: r.separated, ...m.loudness, seconds: m.seconds_loudness }, text: l.label },
          ...(r.song ? [{ name: 'listen.song', value: { ...about, heard: r.song }, text: l.label }] : []),
        ]);
        l.result = { run, observations: { music, loudness, ...(song ? { song } : {}) }, ...(r.via ? { via: r.via, browser: r.browser } : {}), title: r.title, from_s: r.from_s, heard_s: r.heard_s, split: r.separated, first_sound_s: m.first_sound_s, music: m.music, integrated: m.integrated };
        l.line = `${r.line} Read cut0://observation/${music} and cut0://observation/${loudness}.${song ? ` Before you cut it: cut0://song/${encodeURIComponent(l.project)}/${song}?at=<seconds>.` : ''}${r.separated ? '' : ' The sound was not split: what in it is music and what a voice is not known.'}`;
      } catch (e) {
        log(`listen: ${l.id}: ${e.message}`);
        l.status = 'failed';
        l.line = 'The numbers could not be kept.';
      }
    }
    note(l, 'listen_end', { listen: l.id, project: l.project, status: l.status, heard_s: Math.round(r.heard_s ?? 0), ...(l.result ? { result: l.result } : {}) });
    prune();
    store.activity.changed?.();
    if (!closing) goOn();
  }

  // A new listen that cut0 itself puts to the owner: the same page in the owner's default
  // browser, named before the yes. An agent cannot ask for this.
  async function ownerAsk(l) {
    if (!urlAt(l.url, l.start_s)) return { line: ' The owner\'s browser cannot start this site partway, so cut0 does not offer it.' };
    const b = await defaultBrowser(await captureCmd());
    if (!Object.hasOwn(browsers, b.bundle)) return { line: ' The owner\'s default browser is not one cut0 can listen to, so cut0 does not offer it.' };
    // cut0's own ask waits with the agents' asks, under the same cap.
    sweep();
    if (waitingList().length >= WAITING_MAX) return { line: ` ${WAITING_MAX} listens wait for the owner already, so cut0 does not offer the owner's browser now.` };
    const id = nextId();
    const n = {
      id, lane: l.lane, project: l.project, url: l.url, name: l.name, browser: b.bundle, browserName: b.name ?? b.bundle, fallbackOf: l.id,
      start_s: l.start_s, seconds: l.seconds, label: l.label, ...(l.song ? { song: true } : {}), time: new Date().toISOString(), expires: Date.now() + expiresMs, status: 'waiting',
    };
    n.line = `cut0 asked the owner whether to play ${n.name} in ${n.browserName}: ${id} waits for the owner's yes.`;
    listens.set(id, n);
    store.activity.changed?.();
    return { id, line: ` cut0 asked the owner whether to play it in their own browser instead: read ${id}.` };
  }

  // The listen decisions among owner events just written, carried out in order.
  function applied(written) {
    const out = [];
    for (const w of written ?? []) {
      const row = q.event.get(w.id);
      if (row?.kind !== 'listen_decision') continue;
      const p = JSON.parse(row.payload);
      try { out.push(begin(need(p.listen), { id: row.id })); } catch (e) {
        if (!(e instanceof Refusal)) throw e;
        out.push({ listen: p.listen, refused: e.problems, status: e.status, line: e.problems?.[0]?.fix ?? 'refused' });
      }
    }
    return out;
  }
  // listen/go as a single route, as runner.mjs does for run/go.
  function decide(body, request) {
    const begun = store.ownerBegin([{ ...(body && typeof body === 'object' ? body : {}), op: 'listen_go' }], request);
    let written;
    try { written = store.ownerFinish({ challenge: begun.challenge, events: begun.events }, { type: 'session' }); } catch (e) {
      if (e instanceof Refusal && e.problems?.some((x) => x.code === 'passkey-required')) {
        throw new Refusal({ field: 'assertion', code: 'passkey-required', fix: 'a passkey is enrolled: send {"op": "listen_go", "listen": ...} through POST /api/owner/begin, sign the challenge with the passkey, then POST /api/owner/finish.' }, 401);
      }
      throw e;
    }
    const [out] = applied(written);
    if (out?.refused) throw new Refusal(out.refused, out.status ?? 409);
    return out;
  }
  // The owner's no to a waiting listen, or a stop of the running one: nothing is kept.
  async function stop(body) {
    const l = need(body?.listen);
    if (l.status === 'waiting') {
      l.status = 'declined';
      l.line = `The owner said no to ${l.id}.`;
      note(l, 'listen_end', { listen: l.id, project: l.project, status: 'declined' });
      store.activity.changed?.();
      return { listen: l.id, status: 'declined', line: l.line };
    }
    if (l.status !== 'running') throw new Refusal({ field: 'listen', fix: `${l.id} has ended already.` }, 409);
    l.control.stop();
    await l.done;
    return { listen: l.id, status: l.status, line: l.line };
  }

  return {
    request,
    // After POST /api/owner/finish: the listen decisions among the events written, carried out.
    written(list) { const out = applied(list); return out.length ? { listens: out } : {}; },
    // The owner's routes under /api/owner/: listen/go and listen/stop. Undefined for any other.
    async owner(what, body, request) {
      if (what === 'listen/go') return { status: 202, body: decide(body ?? {}, request) };
      if (what === 'listen/stop') return { status: 200, body: await stop(body) };
      return undefined;
    },
    // The listens waiting for the owner's yes, for the live stream.
    waiting() { sweep(); return waitingList().filter((l) => !covered(l)).map(view); },
    // GET /api/board/listens: every listen since the daemon started, newest first.
    view(p) { if (p !== '/api/board/listens') return undefined; sweep(); return { listens: [...listens.values()].reverse().map(view) }; },
    async stopAll() {
      closing = true;
      clearInterval(timer);
      const l = running();
      if (l) { l.control.stop(); await l.done; }
    },
  };
}
