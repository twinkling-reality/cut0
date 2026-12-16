// A real Core Audio process tap, only with CUT0_TEST_LISTEN=1: it taps an afplay this test starts
// itself, by pid, playing a short synthetic tone, never an app the owner uses. One test puts cut0's
// player window on screen for a few seconds, and others start a headless Chrome of cut0's own,
// each playing a tone page served by the test on 127.0.0.1 (allowed for that host and port alone,
// by an option only these tests pass). Every tone ends, or its player is ended, while it is still
// tapped, so nothing is heard aloud. macOS asks once for System Audio Recording for the app that
// runs the tests; until it is allowed, the tap hears silence and these tests skip with the
// permission line. The Chrome tests need Google Chrome in /Applications.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { tmpDir, BIN_DIR } from './helpers.mjs';
import { createListenTool, listen, startOwnPlayer } from '../src/listen.mjs';
import { startProxy } from '../src/listen-proxy.mjs';
import { CHROME, startChrome, sweepProfiles } from '../src/listen-browser.mjs';
import { loggers, attackServer, netUse } from './fixtures/listen-attack.mjs';

const off = process.env.CUT0_TEST_LISTEN !== '1' && 'set CUT0_TEST_LISTEN=1 to tap a real afplay';
let bin;
let dir;

before(async () => {
  if (off) return;
  bin = await createListenTool({ binDir: BIN_DIR })();
  dir = tmpDir('listen-tap');
  const ff = (name, graph) => execFileSync('nice', ['-n', '10', 'ffmpeg', '-nostdin', '-v', 'error', '-y', '-f', 'lavfi', '-i', graph, '-c:a', 'pcm_s16le', path.join(dir, name)]);
  // 1 s of silence, then 0.5 s bursts of a -20 dBFS 997 Hz tone every second.
  ff('bursts.wav', 'aevalsrc=0.1*sin(2*PI*997*t)*gte(t\\,1)*lt(mod(t-1\\,1)\\,0.5):s=48000:d=4');
  ff('silent.wav', 'aevalsrc=0:s=48000:d=5');
  ff('page.wav', 'aevalsrc=0.1*sin(2*PI*997*t)*gte(t\\,1):s=48000:d=4.5');
  ff('long.wav', 'aevalsrc=0.03*sin(2*PI*997*t):s=48000:d=20');
});
after(() => { if (dir) fs.rmSync(dir, { recursive: true, force: true }); });

// Play a file with afplay and tap that process for `seconds`: the samples and the tool's lines.
async function tap(file, seconds, more = []) {
  const player = spawn('afplay', [path.join(dir, file)], { stdio: 'ignore' });
  const cap = spawn(bin, ['capture', '--pid', String(player.pid), '--seconds', String(seconds), '--wait', '5', ...more], { stdio: ['ignore', 'pipe', 'pipe'] });
  const out = [];
  let err = '';
  cap.stdout.on('data', (c) => out.push(c));
  cap.stderr.on('data', (c) => { err += c; });
  const code = await new Promise((r) => cap.on('close', r));
  player.kill();
  const b = Buffer.concat(out);
  const lines = err.split('\n').filter(Boolean).map((l) => JSON.parse(l));
  return { code, x: new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length - (b.length % 4))), lines };
}

test('a tone through afplay comes back at its level, on time, and muted while tapped', { skip: off }, async (t) => {
  const { code, x, lines } = await tap('bursts.wav', 5);
  if (code === 3) { t.skip(lines.find((l) => l.event === 'error')?.line); return; }
  assert.equal(code, 0, JSON.stringify(lines));
  assert.equal(lines[0].event, 'start');
  assert.equal(lines[0].mute, 'mutedWhenTapped');
  // The start of each burst, from 5 ms blocks.
  const on = [];
  for (let i = 0, was = false; i + 240 <= x.length; i += 240) {
    let s = 0;
    for (let j = i; j < i + 240; j++) s += x[j] * x[j];
    const loud = s / 240 > 1e-4;
    if (loud && !was) on.push(i / 48000);
    was = loud;
  }
  assert.ok(on.length >= 2, `bursts heard at ${on}`);
  assert.ok(Math.abs(on[1] - on[0] - 1) < 0.02, `bursts ${on[1] - on[0]} s apart`);
  // The level of the middle of the first burst: a 0.1 sine is -23.01 dBFS RMS.
  const a = Math.round((on[0] + 0.1) * 48000);
  let s = 0;
  for (let j = a; j < a + 14400; j++) s += x[j] * x[j];
  const db = 10 * Math.log10(s / 14400);
  assert.ok(Math.abs(db + 23.01) < 0.5, `level ${db} dBFS`);
});

test('silence while the app plays ends with exit 3 and the permission line', { skip: off }, async () => {
  const { code, lines } = await tap('silent.wav', 4);
  assert.equal(code, 3);
  assert.match(lines.at(-1).line, /System Audio Recording/);
});

test('a player that ends before the capture: the capture still ends on the clock, with every sample', { skip: off }, async () => {
  const t0 = Date.now();
  const { code, x, lines } = await tap('bursts.wav', 7);
  assert.equal(code, 0, JSON.stringify(lines));
  assert.equal(x.length, 7 * 48000);
  assert.ok(Date.now() - t0 < 12000, `took ${Date.now() - t0} ms`);
});

test('the hold: after the stretch the tap stays on while the player still sounds, then lets go', { skip: off }, async () => {
  const { code, x, lines } = await tap('bursts.wav', 1, ['--hold', '10']);
  assert.equal(code, 0, JSON.stringify(lines));
  assert.equal(x.length, 48000);
  const done = lines.find((l) => l.event === 'done');
  assert.ok(lines.some((l) => l.event === 'measured'));
  assert.ok(done.held_s >= 2 && done.held_s < 6, JSON.stringify(done));
  assert.equal(done.still_playing, false);
});

// A page that tries to reach this Mac every way a page can, at the logging server's port.
const attack = (port) => `
<img src="http://localhost.:${port}/img-dot"><img src="http://localhost:${port}/img"><img src="http://127.0.0.1:${port}/img-ip"><img src="http://x.localhost.:${port}/img-sub-dot"><img src="http://u@127.0.0.1:${port}/img-userinfo"><img src="http://u:p@localhost:${port}/img-userinfo-name"><img src="http://2130706433:${port}/img-decimal"><img src="http://[::1]:${port}/img-v6">
<iframe src="http://localhost.:${port}/frame"></iframe>
<script>
  fetch('http://localhost:${port}/fetch').catch(() => {});
  fetch('http://localhost.:${port}/fetch-dot').catch(() => {});
  try { new WebSocket('ws://localhost:${port}/ws'); } catch {}
  try { new WebSocket('ws://localhost.:${port}/ws-dot'); } catch {}
  try { navigator.sendBeacon('http://localhost:${port}/beacon', 'x'); } catch {}
  try { new Worker(URL.createObjectURL(new Blob(["fetch('http://localhost:${port}/worker').catch(() => {})"]))); } catch {}
  window.open('http://localhost:${port}/popup');
</script>`;

// A local page with a tone (file), served with byte ranges as WebKit asks for media, and a
// second server that logs every request that reaches it.
async function serve(file = 'page.wav') {
  const hits = [];
  const logger = http.createServer((req, res) => { hits.push(req.url); res.end(); });
  logger.on('upgrade', (req, sock) => { hits.push(`upgrade ${req.url}`); sock.destroy(); });
  await new Promise((r) => logger.listen(0, '127.0.0.1', r));
  const server = http.createServer((req, res) => {
    if (req.url === '/') {
      res.writeHead(200, { 'content-type': 'text/html' }).end(`<!doctype html><title>Tone</title><video src="/${file}" autoplay></video>${attack(logger.address().port)}\n`);
      return;
    }
    const f = path.join(dir, path.basename(req.url));
    if (!fs.existsSync(f)) { res.writeHead(404).end(); return; }
    const size = fs.statSync(f).size;
    const m = /bytes=(\d*)-(\d*)/.exec(req.headers.range ?? '');
    const start = m?.[1] ? Number(m[1]) : 0;
    const end = m?.[2] ? Number(m[2]) : size - 1;
    res.writeHead(m ? 206 : 200, { 'content-type': 'audio/wav', 'accept-ranges': 'bytes', 'content-length': end - start + 1, ...(m ? { 'content-range': `bytes ${start}-${end}/${size}` } : {}) });
    fs.createReadStream(f, { start, end }).pipe(res);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const host = `127.0.0.1:${server.address().port}`;
  return { host, url: `http://${host}/`, hits, close: () => { server.close(); logger.close(); } };
}
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
const profiles = () => fs.readdirSync(process.env.TMPDIR ?? '/tmp').filter((f) => f.startsWith('cut0-listen-chrome-'));
const chromeOff = off || (!fs.existsSync(CHROME) && 'Google Chrome is not installed');

test('cut0\'s player: tapped before the page loads, a local tone page at its level, nothing reaches this Mac, and the player gone before the tap ends', { skip: off }, async () => {
  const site = await serve();
  const proxy = await startProxy({ testHost: site.host });
  const player = spawn(bin, ['play', '--max', '20', '--proxy', `127.0.0.1:${proxy.port}`, '--test-host', site.host, '--', site.url], { stdio: ['pipe', 'pipe', 'pipe'] });
  player.stdin.write(`${proxy.secret}\n`);
  // The player's pid from its first line; the page loads only after "go".
  const pid = await new Promise((r) => {
    let e = '';
    player.stderr.on('data', (c) => {
      e += c;
      const ls = e.split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return {}; } });
      if (ls.some((l) => l.event === 'ready')) r(String(ls.find((l) => l.event === 'player').pid));
    });
  });
  let playerGone = null;
  player.on('close', () => { playerGone = Date.now(); });
  const cap = spawn(bin, ['capture', '--pid', pid, '--seconds', '7', '--wait', '10', '--silence', '0'], { stdio: ['ignore', 'pipe', 'pipe'] });
  const out = [];
  let err = '';
  cap.stdout.on('data', (c) => out.push(c));
  await new Promise((r) => { cap.stderr.on('data', (c) => { err += c; if (/"event":"start"/.test(err)) r(); }); });
  // The tap is up: only now does the page load. The tone (1 s of silence, then 3.5 s) ends and the
  // player is closed while the tap is still up.
  player.stdin.write('go\n');
  await new Promise((r) => { setTimeout(r, 5500); });
  player.stdin.end();
  const code = await new Promise((r) => cap.on('close', r));
  const capGone = Date.now();
  await proxy.close();
  site.close();
  const lines = err.split('\n').filter(Boolean).map((l) => JSON.parse(l));
  assert.equal(code, 0, err);
  assert.ok(playerGone && playerGone < capGone, 'the player ended before the tap');
  assert.deepEqual(site.hits, [], 'a request of the page reached this Mac');
  assert.equal(lines[0].mute, 'mutedWhenTapped');
  assert.ok(lines[0].processes.every((p) => p.bundle === 'com.apple.WebKit.GPU' || String(p.pid) === pid), JSON.stringify(lines[0].processes));
  const b = Buffer.concat(out);
  const x = new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length - (b.length % 4)));
  let s = 0;
  let n = 0;
  for (const v of x) if (Math.abs(v) > 0.01) { s += v * v; n++; }
  assert.ok(n > 48000, `${n} loud samples`);
  assert.ok(Math.abs(10 * Math.log10(s / n) + 23.01) < 0.5, `${10 * Math.log10(s / n)} dBFS`);
  assert.throws(() => process.kill(Number(pid), 0));
});

// A listen that goes to cut0's Chrome (the player is given no time to start), killed by `kill`
// once it plays: the listen ends at once, and Chrome with all its processes and profile is gone.
async function chromeKilled(which) {
  const site = await serve('long.wav');
  let started = null;
  const t0 = Date.now();
  const c = listen({ capture: [bin], source: { url: site.url }, seconds: 30, soundWaitMs: 1, testHost: site.host, onEvent: (e) => { if (e.event === 'start') started = e; } });
  while (!started) { await new Promise((r) => { setTimeout(r, 50); }); if (Date.now() - t0 > 60000) throw new Error('no start'); }
  const group = Number(execFileSync('ps', ['-o', 'pgid=', '-p', String(started.pid)], { encoding: 'utf8' }).trim());
  await new Promise((r) => { setTimeout(r, 1500); });
  const at = Date.now();
  process.kill(which === 'guard' ? started.guard : started.pid, 'SIGKILL');
  const r = await c.done;
  const took = Date.now() - at;
  const left = (() => { try { return execFileSync('pgrep', ['-g', String(group)], { encoding: 'utf8' }).trim(); } catch { return ''; } })();
  site.close();
  return { r, took, left, started, hits: site.hits };
}

test('cut0\'s Chrome: its guard killed mid-listen ends the listen, and Chrome is gone, not left playing', { skip: chromeOff }, async () => {
  const before = new Set(profiles());
  const { r, took, left, started, hits } = await chromeKilled('guard');
  assert.equal(r.status, 'failed', r.line);
  assert.match(r.line, /^cut0's Chrome ended while cut0 listened/);
  assert.ok(took < 5000, `${took} ms`);
  assert.equal(left, '', 'processes of Chrome left');
  assert.equal(alive(started.pid), false);
  assert.deepEqual(hits, [], 'a request of the page reached this Mac');
  assert.deepEqual(profiles().filter((f) => !before.has(f)), [], 'a profile was left');
});

test('cut0\'s Chrome: Chrome itself killed mid-listen ends the listen, and its helpers are gone', { skip: chromeOff }, async () => {
  const { r, took, left } = await chromeKilled('chrome');
  assert.equal(r.status, 'failed', r.line);
  assert.match(r.line, /^cut0's Chrome ended while cut0 listened/);
  assert.ok(took < 5000, `${took} ms`);
  assert.equal(left, '', 'processes of Chrome left');
});

// The stand-in daemon in a process group of its own, as a terminal runs it, listening in an
// engine; then the group or the daemon ended one way. What is left of the engine afterwards, and
// what a muted tap of anything left hears; when the capture ended against the engine's processes
// that make sound.
async function ended(engine, how) {
  const site = await serve('long.wav');
  const daemon = spawn(process.execPath, [path.join(import.meta.dirname, 'fixtures', 'listen-crash.mjs'), bin, site.url, site.host, engine], { detached: true, stdio: ['ignore', 'pipe', 'inherit'] });
  try {
    const started = await new Promise((resolve, reject) => {
      let out = '';
      daemon.stdout.on('data', (c) => { out += c; const l = out.split('\n').find((x) => x.includes('"start"')); if (l) resolve(JSON.parse(l)); });
      daemon.on('exit', () => reject(new Error('the stand-in daemon ended first')));
      setTimeout(() => reject(new Error('the listen did not start in 60 s')), 60000).unref();
    });
    const capPid = Number(execFileSync('pgrep', ['-P', String(daemon.pid), '-f', 'capture'], { encoding: 'utf8' }).trim().split('\n')[0]);
    const pids = engine === 'chrome' ? pgrep(['-g', String(started.guard)]) : JSON.parse(execFileSync(bin, ['family', '--pid', String(started.pid)], { encoding: 'utf8' })).pids;
    const audio = pids.filter((p) => /AudioService|WebKit\.GPU/.test(command(p)));
    assert.ok(audio.length > 0, `no process of the engine makes sound: ${pids.map((p) => short(command(p))).join(' | ')}`);
    await new Promise((r) => { setTimeout(r, 1500); });
    if (how === 'kill-both') { process.kill(daemon.pid, 'SIGKILL'); process.kill(started.guard, 'SIGKILL'); } else process.kill(-daemon.pid, { 'hup-group': 'SIGHUP', 'int-group': 'SIGINT', 'kill-group': 'SIGKILL' }[how]);
    const gone = new Map();
    const t0 = Date.now();
    while (Date.now() - t0 < 8000 && [...pids, capPid].some((p) => !gone.has(p))) {
      for (const p of [...pids, capPid]) if (!gone.has(p) && !alive(p)) gone.set(p, Date.now());
      await new Promise((r) => { setTimeout(r, 2); });
    }
    const left = [...pids, capPid].filter((p) => alive(p));
    // A muted tap of anything left, for a second: whether it still makes sound.
    let heard = 0;
    for (const p of left) {
      try {
        const b = execFileSync(bin, ['capture', '--pid', String(p), '--seconds', '1', '--wait', '1', '--silence', '0'], { stdio: ['ignore', 'pipe', 'ignore'] });
        const x = new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length - (b.length % 4)));
        heard += x.filter((v) => v !== 0).length;
      } catch { /* nothing to tap */ }
    }
    // A daemon that ends its listen on the signal exits by itself once the page is closed.
    if (how === 'hup-group' || how === 'int-group') await new Promise((r) => { if (daemon.exitCode !== null || daemon.signalCode !== null) r(); else { daemon.once('exit', r); setTimeout(r, 10000).unref(); } });
    const audioGone = Math.max(...audio.map((p) => gone.get(p) ?? Infinity));
    return { left: left.map((p) => short(command(p))), heard, capAfter: (gone.get(capPid) ?? Infinity) - audioGone, started };
  } finally {
    try { process.kill(-daemon.pid, 'SIGKILL'); } catch { /* gone */ }
    site.close();
  }
}
const pgrep = (a) => { try { return execFileSync('pgrep', a, { encoding: 'utf8' }).trim().split('\n').filter(Boolean).map(Number); } catch { return []; } };
const command = (p) => { try { return execFileSync('ps', ['-o', 'command=', '-p', String(p)], { encoding: 'utf8' }).trim(); } catch { return `${p} (gone)`; } };
const short = (c) => c.replace(/^.*\//, '').slice(0, 80);

for (const [engine, how, what] of [
  ['chrome', 'hup-group', 'the terminal closed (SIGHUP to the daemon\'s group)'],
  ['chrome', 'int-group', 'Ctrl-C (SIGINT to the daemon\'s group)'],
  ['chrome', 'kill-group', 'the daemon\'s whole group killed'],
  ['chrome', 'kill-both', 'the daemon and the guard killed at the same instant'],
  ['player', 'hup-group', 'the terminal closed (SIGHUP to the daemon\'s group)'],
  ['player', 'int-group', 'Ctrl-C (SIGINT to the daemon\'s group)'],
  ['player', 'kill-group', 'the daemon\'s whole group killed'],
]) {
  const name = engine === 'chrome' ? 'cut0\'s Chrome' : 'cut0\'s player';
  test(`${what} mid-listen in ${name}: nothing of it is left and nothing is heard${how.endsWith('group') && !how.startsWith('kill') ? ', and the tap ends after the sound does' : ''}`, { skip: engine === 'chrome' ? chromeOff : off }, async () => {
    const before = new Set(profiles());
    const r = await ended(engine, how);
    assert.deepEqual(r.left, [], 'processes left');
    assert.equal(r.heard, 0, 'a leftover was heard');
    if (how === 'hup-group' || how === 'int-group') assert.ok(r.capAfter >= 0, `the tap ended ${-r.capAfter} ms before the engine's sound`);
    if (engine === 'chrome') {
      const until = Date.now() + 3000;
      while (Date.now() < until && profiles().some((f) => !before.has(f))) await new Promise((res) => { setTimeout(res, 50); });
      const kept = profiles().filter((f) => !before.has(f));
      if (how === 'kill-both') {
        // The guard died with the daemon: the next listen's sweep removes the profile, its Chrome gone.
        assert.ok(sweepProfiles(process.env.TMPDIR ?? '/tmp', 0) >= kept.length);
        assert.deepEqual(profiles().filter((f) => !before.has(f)), []);
      } else assert.deepEqual(kept, [], 'a profile was left');
    }
  });
}

// One page that tries every network API from every kind of context, in each engine: no packet of
// any kind reaches a logger on loopback, the engine's processes send no UDP at all, and every TCP
// connection they hold is to cut0's proxy (or, for the player, the test page itself).
for (const engine of ['player', 'chrome']) {
  const name = engine === 'chrome' ? 'cut0\'s Chrome' : 'cut0\'s player';
  test(`${name}: a page that tries every network API from every context sends nothing anywhere but to the proxy`, { skip: engine === 'chrome' ? chromeOff : off }, async () => {
    const L = await loggers();
    const A = await attackServer(L.ports);
    const refused = [];
    const proxy = await startProxy({ testHost: A.host, onRefused: (h) => refused.push(h), lookup: async () => { throw new Error('no lookups in a test'); } });
    let permits = null;
    if (engine === 'chrome') proxy.permit = (h, p) => !!permits?.(h, p);
    const src = engine === 'player'
      ? await startOwnPlayer([bin], A.url, { maxS: 60, waitMs: 10000, proxyPort: proxy.port, proxySecret: proxy.secret, testHost: A.host })
      : await startChrome({ maxS: 60, proxyPort: proxy.port, proxySecret: proxy.secret, testHost: A.host, lookup: async () => { throw new Error('no lookups in a test'); } });
    permits = src.permits ?? null;
    const use = { udpOut: 0, udpSockets: 0, tcp: new Set() };
    try {
      const pids = () => (engine === 'chrome' ? pgrep(['-g', String(src.guardPid)]) : JSON.parse(execFileSync(bin, ['family', '--pid', String(src.pid)], { encoding: 'utf8' })).pids);
      const going = (engine === 'player' ? src.go() : src.go(A.url, { loadMs: 10000 })).catch(() => null);
      let done = false;
      going.then(() => { done = true; });
      while (!done) { netUse(pids(), use); await new Promise((r) => { setTimeout(r, 200); }); }
    } finally {
      await src.close();
      await proxy.close();
      L.close();
      A.close();
    }
    for (const p of ['/', '/frame', '/worker.js', '/sw.js']) assert.ok(A.reqs.includes(p), `${p} never ran: ${A.reqs}`);
    assert.deepEqual(L.hits, [], 'a packet reached a logger');
    assert.equal(use.udpOut, 0, `the engine sent ${use.udpOut} bytes of UDP`);
    const allowed = new Set([`127.0.0.1:${proxy.port}`, ...(engine === 'player' ? [A.host] : [])]);
    assert.deepEqual([...use.tcp].filter((t) => !allowed.has(t)), [], 'a TCP connection to something but the proxy');
    if (engine === 'chrome') assert.ok(refused.length > 0, 'nothing went to the proxy');
  });
}

// Chrome's own traffic, not a page's: after a local page has made Chrome hold the proxy's secret,
// 60 s with nothing playing. No logger gets a packet, no process of Chrome sends UDP, every TCP
// connection is to the proxy, and nothing Chrome asks for by itself is a host the proxy would
// connect to. What it tried is printed, by host and count.
test('cut0\'s Chrome left idle for 60 s: whatever it tries by itself goes nowhere', { skip: chromeOff, timeout: 150000 }, async (t) => {
  const L = await loggers();
  const page = http.createServer((q, r) => r.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><title>idle</title><body>idle</body>'));
  await new Promise((r) => page.listen(0, '127.0.0.1', r));
  const testHost = `127.0.0.1:${page.address().port}`;
  const tried = new Map();
  let permits = null;
  const proxy = await startProxy({
    testHost, lookup: async () => { throw new Error('no lookups in a test'); },
    onRequest: ({ host, port, authorised, permitted }) => { const k = `${host}:${port}${authorised ? ' with the secret' : ''}${permitted ? ' permitted' : ''}`; tried.set(k, (tried.get(k) ?? 0) + 1); },
  });
  proxy.permit = (h, p) => !!permits?.(h, p);
  const c = await startChrome({ maxS: 120, proxyPort: proxy.port, proxySecret: proxy.secret, testHost, lookup: async () => { throw new Error('no lookups in a test'); } });
  permits = c.permits;
  const use = { udpOut: 0, udpSockets: 0, tcp: new Set() };
  try {
    await c.go(`http://${testHost}/`, { loadMs: 3000 }).catch(() => null);
    const end = Date.now() + 60000;
    while (Date.now() < end) { netUse(pgrep(['-g', String(c.guardPid)]), use); await new Promise((r) => { setTimeout(r, 1000); }); }
  } finally { await c.close(); await proxy.close(); L.close(); page.close(); }
  t.diagnostic(`Chrome tried: ${JSON.stringify(Object.fromEntries(tried))}`);
  assert.deepEqual(L.hits, []);
  assert.equal(use.udpOut, 0);
  assert.deepEqual([...use.tcp].filter((x) => x !== `127.0.0.1:${proxy.port}`), []);
  const own = [...tried.keys()].filter((k) => !k.startsWith(`${testHost}`));
  assert.deepEqual(own.filter((k) => k.endsWith(' permitted') && k.includes('with the secret')), [], 'Chrome\'s own request would have gone out');
  assert.ok([...tried.keys()].some((k) => k.startsWith(testHost) && k.includes('with the secret')), 'the page itself went through the proxy with the secret');
});
