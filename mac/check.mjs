// Walks the Mac app as a new person and as one who has a cut0 already, with no hand on the mouse and
// nothing taken from the screen: the app's own window gives its pictures. It is for a build made with
// --check, which knows nothing of the person whose Mac it is: a made-up home, a port and a web store of
// its own. Nothing is registered with the Mac: opening at login is a file there.
//   node mac/check.mjs <cut0.app> <folder for the pictures> --footage <folder of clips> [--port 4940] [--own]
// --own: for an app with its own Node.js and FFmpeg. It runs where nothing that Homebrew put on this Mac
// can be read, as on a Mac that has none.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const arg = (n, d) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : d; };
const APP = path.resolve(process.argv[2] ?? '');
const OUT = path.resolve(process.argv[3] ?? '');
const FOOTAGE = path.resolve(arg('--footage', ''));
const PORT = Number(arg('--port', 4940));
if (!fs.existsSync(path.join(APP, 'Contents/MacOS/cut0')) || !process.argv[3] || !arg('--footage')) { console.error('Usage: node mac/check.mjs <cut0.app> <folder for the pictures> --footage <folder of clips>'); process.exit(2); }
fs.mkdirSync(OUT, { recursive: true });
const CLONE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIR = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cut0-app-check-')));
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
async function until(what, fn, ms = 60000) {
  const end = Date.now() + ms;
  for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error(`not so after ${ms / 1000} s: ${what}`); await pause(100); }
}
const answers = async (port) => { try { return (await fetch(`http://127.0.0.1:${port}/api/status`)).status === 401; } catch { return false; } };

// No real agent program is ever started from here: one that does nothing comes first in the path.
const STAND_IN = path.join(DIR, 'programs');
fs.mkdirSync(STAND_IN);
// With a file beside it, it says of itself that nobody is signed in.
fs.writeFileSync(path.join(STAND_IN, 'claude'), '#!/bin/sh\n[ -f "$0.out" ] || exit 1\n[ "$1" = --version ] && echo "9.9.9 (made up)" && exit 0\n[ "$1" = auth ] && echo \'{"loggedIn": false}\'\nexit 1\n', { mode: 0o755 });
// What macOS says of Claude's own app: the one that is open here is a made-up one, never the person's.
fs.writeFileSync(path.join(STAND_IN, 'lsappinfo'), '#!/bin/sh\n[ -f "$0.pid" ] && echo "\\"pid\\"=$(cat "$0.pid")"\nexit 0\n', { mode: 0o755 });
// cut0 reads footage in when the Mac is not busy. One that is builds and tests all day, so it is told
// here that it is not.
const QUIET = path.join(DIR, 'quiet.mjs');
fs.writeFileSync(QUIET, "import os from 'node:os';\nimport { syncBuiltinESMExports } from 'node:module';\nos.loadavg = () => [1, 1, 1];\nsyncBuiltinESMExports();\n");

const OWN = process.argv.includes('--own') ? ['/usr/bin/sandbox-exec', '-p', '(version 1)(allow default)(deny file-read* (subpath "/opt/homebrew") (subpath "/usr/local"))'] : [];
if (OWN.length) for (const d of ['/opt/homebrew', '/usr/local']) assert.notEqual(spawnSync(OWN[0], [...OWN.slice(1), '/bin/ls', d]).status, 0, `${d} cannot be read`);

// A build for checking takes no address of cut0's on this Mac.
assert.notEqual(spawnSync('/usr/bin/plutil', ['-extract', 'CFBundleURLTypes', 'raw', path.join(APP, 'Contents', 'Info.plist')]).status, 0, 'this is no build for checking: make one with --check');
let n = 0;
const started = new Set();
function person(name, port) {
  const home = path.join(DIR, name);
  const talk = path.join(DIR, `${name}-talk`);
  for (const d of [home, talk]) fs.mkdirSync(d);
  const data = path.join(home, 'Library', 'Application Support', 'cut0', 'data');
  const p = {
    home, data,
    open(app = APP, more = {}, args = [], box = OWN) {
      const [program, ...before] = [...box, path.join(app, 'Contents/MacOS/cut0')];
      const c = spawn(program, [...before, ...args], { cwd: home, stdio: ['ignore', 'ignore', 'inherit'],
        env: { HOME: home, CFFIXED_USER_HOME: home, TMPDIR: os.tmpdir(), PATH: '/usr/bin:/bin', CUT0_CHECK_HOME: home, CUT0_CHECK_PORT: String(port), CUT0_CHECK_TALK: talk, CUT0_CHECK_PATH: [OWN.length ? null : process.env.CUT0_CHECK_PATH, STAND_IN].filter(Boolean).join(':'), CUT0_CHECK_NODE: `--import ${QUIET}`, ...more } });
      started.add(c.pid);
      c.over = new Promise((r) => c.once('exit', (code, sig) => r(code ?? sig)));
      return c;
    },
    async ask(what, a = '') {
      const id = ++n;
      const part = path.join(talk, `${id}.part`);
      fs.writeFileSync(part, JSON.stringify([what, a]));
      fs.renameSync(part, path.join(talk, `${id}.ask`));
      const f = path.join(talk, `${id}.answer`);
      await until(`an answer to ${what}`, () => fs.existsSync(f));
      return JSON.parse(fs.readFileSync(f, 'utf8')).is;
    },
    state: () => p.ask('state'),
    is: (what, fn, ms) => until(what, async () => { const s = await p.state(); return fn(s) ? s : null; }, ms),
    js: (code) => p.ask('js', code),
    key: (k) => p.ask('js', `(document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(k)}, bubbles: true, cancelable: true })); return true;`),
    wait: (code, ms) => until(code, async () => (await p.js(code)) === true, ms),
    shot: (file) => p.ask('shot', path.join(OUT, `${file}.png`)),
    cut0: () => { try { return JSON.parse(fs.readFileSync(path.join(data, 'running.json'), 'utf8')).pid; } catch { return null; } },
  };
  return p;
}
const FIRST = (s) => `return document.querySelector('#board')?.dataset.first === '${s}'`;
const all = [];
let failed = true;
let person0 = null;
const held = (line) => { all.push(line); console.log(`ok  ${line}`); };

try {
  const a = person0 = person('new', PORT);
  let app = a.open();
  if ((await a.is('it says that cut0 starts', (x) => x.lines.includes('Starting cut0'))).said) await a.shot('0-starting');
  let s = await a.is('cut0 is on', (x) => x.word.state === 'up' && !x.covered);
  await a.wait(FIRST('nothing'));
  assert.deepEqual([s.word.ours, s.visible, s.dock, s.menu[0], s.word.port], [true, true, true, 'cut0 is on', PORT]);
  assert.equal(fs.existsSync(path.join(a.data, 'cut0.db')), true);
  await a.shot('1-new');
  held('a new person opens the app and is in cut0, with its data in the place for app data');

  await a.ask('folder', FOOTAGE);
  await a.key('j');
  await a.wait(`return document.querySelector('#board')?.dataset.first === 'ready' || document.querySelector('#board')?.dataset.first === 'reading'`, 120000);
  await a.wait(`return document.querySelectorAll('.before-wall img, .item img').length >= 1`, 120000);
  await pause(800);
  await a.shot('2-clips');
  held('one key, one folder chosen in the Mac\'s own window, and the clips stand on the screen');

  // Empirical WKWebView video playback + seeking check + WebAuthn/passkey capability probe.
  const webauthn = await a.js(`return { hasPKC: typeof window.PublicKeyCredential !== 'undefined', hasCreds: Boolean(navigator.credentials && navigator.credentials.get) };`);
  console.log('info  WKWebView WebAuthn:', JSON.stringify(webauthn));
  const readyClipUrl = await until('a ready video clip', async () => a.js(`
    let proj = new URLSearchParams(location.search).get('project') || '';
    if (!proj) {
      const st = await fetch('/api/board/state', { credentials: 'same-origin' }).then(r => r.json()).catch(() => null);
      proj = st?.projects?.[0]?.id || '';
    }
    if (!proj) return null;
    const media = await fetch('/api/board/media?project=' + encodeURIComponent(proj), { credentials: 'same-origin' }).then(r => r.json()).catch(() => null);
    const clip = ((media && media.assets) || []).find(x => x.type === 'video' && x.url && x.status === 'ready');
    return clip ? clip.url : null;
  `), 90000);
  const vidCheck = await a.js(`
    const v = document.createElement('video');
    v.muted = true;
    v.playsInline = true;
    v.preload = 'auto';
    v.src = ${JSON.stringify(readyClipUrl)};
    document.body.appendChild(v);
    try {
      await new Promise((res, rej) => {
        const t = setTimeout(() => rej(new Error('load timeout readyState=' + v.readyState)), 15000);
        v.onloadeddata = () => { clearTimeout(t); res(); };
        v.onerror = () => { clearTimeout(t); rej(new Error('media error ' + (v.error && v.error.code))); };
      });
      await v.play();
      const t0 = v.currentTime;
      await new Promise(r => setTimeout(r, 400));
      const t1 = v.currentTime;
      v.currentTime = Math.min(1.0, (v.duration || 2) / 2);
      await new Promise((res, rej) => {
        const t = setTimeout(() => rej(new Error('seek timeout')), 10000);
        v.onseeked = () => { clearTimeout(t); res(); };
      });
      return { ok: v.readyState >= 2 && v.videoWidth > 0 && !v.error && t1 > t0, readyState: v.readyState, width: v.videoWidth, height: v.videoHeight, t0, t1, afterSeek: v.currentTime, error: v.error ? v.error.code : null, paused: v.paused };
    } catch (e) {
      return { ok: false, why: String(e), readyState: v.readyState, error: v.error ? v.error.code : null, src: ${JSON.stringify(readyClipUrl)} };
    } finally {
      window.__cut0TestVideo = v;
    }
  `);
  assert.equal(vidCheck.ok, true, `WKWebView video playback failed: ${JSON.stringify(vidCheck)}`);
  held(`WKWebView plays and seeks H.264 video (${vidCheck.width}x${vidCheck.height}, t: ${vidCheck.t0.toFixed(2)}->${vidCheck.t1.toFixed(2)}, seek: ${vidCheck.afterSeek.toFixed(2)})`);

  // Closing the window pauses any active video/audio while keeping cut0 running.
  await a.ask('close');
  s = await a.state();
  assert.deepEqual([s.visible, s.dock, s.word.state], [false, false, 'up']);
  assert.equal(await a.js('return window.__cut0TestVideo.paused === true'), true, 'closing window pauses playing media');
  await a.js('window.__cut0TestVideo.remove(); delete window.__cut0TestVideo; return true;');
  await a.ask('open');
  s = await a.state();
  assert.deepEqual([s.visible, s.dock, s.covered], [true, true, false]);
  held('closing window pauses media and keeps cut0 running; reopening restores the same page');

  // cut0 starts no agent on a film in the temp folder; verify the press that opens Claude Code.
  await a.js("webkit.messageHandlers.folder.postMessage('claude'); return true;");
  await a.is('the program is opened for them', (x) => /claude with Terminal\.app$/.test(x.noted));
  held('the app opens Claude Code in its own window at one press');

  // Unconfirmed page scripts cannot close Claude or trigger a backup restore.
  const bridgeGuard = await a.js(`
    const out = {};
    try { await webkit.messageHandlers.folder.postMessage('claude closed'); out.claudeClosed = 'allowed'; } catch (e) { out.claudeClosed = 'rejected'; }
    try { await webkit.messageHandlers.folder.postMessage('claude open'); out.claudeOpen = 'allowed'; } catch (e) { out.claudeOpen = 'rejected'; }
    out.backQuery = await webkit.messageHandlers.folder.postMessage('back');
    out.backTrigger = await webkit.messageHandlers.folder.postMessage('back cut0-20260101T000000Z-e1.db');
    return out;
  `);
  assert.deepEqual(bridgeGuard, { claudeClosed: 'rejected', claudeOpen: 'rejected', backQuery: true, backTrigger: false });
  assert.equal((await a.state()).word.state, 'up');
  held('page scripts cannot close Claude or start a restore without confirmation');

  // The address an agent gives, sent on by a browser that knows nobody, with the window closed.
  await a.ask('close');
  await a.ask('link', 'cut0://see/s1');
  await a.is('window reopens for cut0:// link', (x) => x.visible === true);
  await a.ask('link', 'cut0://see/..%2F..%2Fapi');
  await a.ask('link', 'cut0://else/s1');
  await a.ask('link', 'cut0://at/no-such-film/settings/permissions?turn=on');
  await a.ask('link', 'cut0://at/no-such-film/api/permissions');
  assert.equal((await a.state()).page.includes('api'), false);
  held('a link an agent gave reopens the app, and malformed/foreign links are ignored');

  let one = a.cut0();
  await a.ask('close');
  s = await a.state();
  assert.deepEqual([s.visible, s.dock, s.word.state], [false, false, 'up']);
  await pause(1500);
  assert.deepEqual([await answers(PORT), a.cut0()], [true, one]);
  await a.ask('open');
  s = await a.state();
  assert.deepEqual([s.visible, s.dock, s.covered], [true, true, false]);
  held('the window closes and cut0 stays on; it opens again on the same page');

  await a.ask('pick', 'Open at Login');
  await a.is('set to open at login', (x) => x.login);
  await a.ask('pick', 'Open at Login');
  await a.is('not any more', (x) => !x.login);
  await a.ask('woke');
  await pause(2500);
  assert.deepEqual([a.cut0(), (await a.state()).word.state], [one, 'up']);
  held('opening at login is the person\'s own switch, and waking up starts nothing again');

  await a.js("window.same = true; return true;");
  process.kill(one, 'SIGKILL');
  s = await a.is('it says so', (x) => x.covered, 30000);
  await a.shot('3-ended');
  await a.is('it is on again', (x) => x.word.state === 'up' && !x.covered);
  assert.equal(await a.js('return window.same === true'), true, 'the page was not loaded again');
  one = a.cut0();
  held('cut0 ends by itself, and is there again a moment later with the same page');

  process.kill(one, 'SIGTERM');
  s = await a.is('it stands still', (x) => x.word.state === 'off', 30000);
  assert.deepEqual([s.said, s.button], ['cut0 was stopped.', 'Start cut0']);
  await a.shot('4-stopped');
  await a.ask('press');
  await a.is('it is on again', (x) => x.word.state === 'up' && !x.covered);
  held('cut0 is stopped by somebody, and starts again at a press');

  // It stops over and over: there is no use in trying for ever, and the log is one press away.
  for (let i = 0; i < 8 && (await a.state()).word.state !== 'off'; i++) {
    const pid = a.cut0();
    if (pid && alive(pid)) process.kill(pid, 'SIGKILL');
    await a.is('it is on again, or stands still', (x) => x.word.state === 'off' || (x.word.state === 'up' && a.cut0() !== pid), 60000);
  }
  s = await a.state();
  assert.deepEqual([s.said, s.under, s.button], ['cut0 keeps stopping right after it starts.', ['It gave no reason.'], 'Show the log']);
  await a.shot('12-keeps-stopping');
  await a.ask('press');
  s = await a.is('it can be started', (x) => x.button === 'Start cut0');
  assert.match(s.noted, /^opened .*daemon\.log/);

  // Its film cannot be opened: one press goes back to the last good copy, and nothing is thrown away.
  await a.ask('press');
  await a.is('it is on again', (x) => x.word.state === 'up' && !x.covered);
  const copied = spawnSync(...((c) => [c[0], c.slice(1)])([process.execPath, path.join(CLONE, 'bin', 'cut0.mjs'), 'backup', '--data', a.data, '--keys', path.join(path.dirname(a.data), 'keys')]), { encoding: 'utf8', env: { HOME: a.home, TMPDIR: os.tmpdir(), PATH: process.env.PATH } });
  assert.equal(copied.status, 0, copied.stderr);
  process.kill(a.cut0(), 'SIGTERM');
  await a.is('it stands still', (x) => x.word.state === 'off', 30000);
  const db = path.join(a.data, 'cut0.db');
  const hurt = 'made up: not a database any more'.repeat(200);
  for (const x of ['-wal', '-shm']) fs.rmSync(db + x, { force: true });
  fs.writeFileSync(db, hurt);
  await a.ask('press');
  s = await a.is('it says so', (x) => x.button === 'Go back to the last good copy', 60000);
  assert.equal(s.said, 'cut0 cannot open your film.');
  assert.match(s.under.join('\n'), /^Last good copy: today, \d\d:\d\d\. What came after it is kept in a folder, nothing is deleted\.$/);
  await a.shot('13-go-back');
  await a.ask('press');
  await a.is('it is on again', (x) => x.word.state === 'up' && !x.covered, 60000);
  await a.wait("return document.querySelectorAll('.before-wall img, .item img').length > 0", 60000);
  const kept = fs.readdirSync(a.data).filter((f) => /^cut0\.db\.replaced-[^-]*$/.test(f));
  assert.deepEqual(kept.map((f) => fs.readFileSync(path.join(a.data, f), 'utf8') === hurt), [true]);
  held('cut0 keeps stopping, or cannot open the film: the window names it, and one press shows the log or goes back to the last good copy');

  // Another copy of the app in this one's place, as an update puts it there.
  const place = path.join(DIR, 'Applications');
  fs.mkdirSync(place);
  await a.ask('pick', 'Quit cut0');
  assert.equal(await app.over, 0);
  await until('its cut0 has ended', async () => !(await answers(PORT)));
  held('the app quits and takes its cut0 with it');

  const its = path.join(place, 'cut0.app');
  fs.cpSync(APP, its, { recursive: true, verbatimSymlinks: true });
  // Not in the box: macOS lets no program in one open another with words of its own, as an update does.
  app = a.open(its, {}, [], []);
  await a.is('cut0 is on', (x) => x.word.state === 'up' && !x.covered);
  assert.equal((await a.state()).word.port, PORT);
  await a.wait("return document.querySelectorAll('.before-wall img, .item img').length > 0", 60000);
  held('opened again, the film is there and the port is the one it had');
  one = a.cut0();
  const newer = path.join(place, 'newer.app');
  fs.cpSync(APP, newer, { recursive: true, verbatimSymlinks: true });
  fs.renameSync(its, path.join(place, 'old.app'));
  fs.renameSync(newer, its);
  const before = app.pid;
  assert.equal(await app.over, 0);
  s = await a.is('the new one is on', (x) => x.pid !== before && x.word.state === 'up' && !x.covered, 120000);
  started.add(s.pid);
  assert.notEqual(a.cut0(), one);
  assert.deepEqual([s.word.port, s.visible, alive(one)], [PORT, true, false]);
  held('a newer app is put in its place: cut0 stops, the new app opens and starts it on the same film');
  fs.renameSync(its, path.join(DIR, 'elsewhere.app'));
  await a.is('it says it was moved', (x) => /^cut0 was moved while it was open/.test(x.noted), 60000);
  assert.equal((await a.state()).word.state, 'up');
  held('the app is moved while it is open: it says to quit and open it again, and goes on');
  await a.ask('pick', 'Quit cut0');
  await until('the app has ended', () => !alive(s.pid));

  // A port another program has.
  const other = http.createServer((_q, r) => r.end('another program'));
  await new Promise((r) => other.listen(PORT, '127.0.0.1', r));
  app = a.open();
  s = await a.is('it waits', (x) => /is using port/.test(x.said));
  assert.equal(s.turns, false, 'nothing is at work: cut0 waits for the person');
  await a.shot('5-port');
  await new Promise((r) => { other.closeAllConnections(); other.close(r); });
  await a.is('it is on', (x) => x.word.state === 'up' && !x.covered);
  held('another program has the port: it is named, and cut0 starts when the port is free');

  // The example film beside the person's own, and back.
  const examples = () => fs.readdirSync(os.tmpdir()).filter((f) => /^cut0-app-[0-9A-F]{8}-/.test(f));
  const before6 = examples();
  await a.ask('pick', 'Example Film');
  await a.is('the example film', (x) => !x.covered && x.page && !x.page.includes(`:${PORT}/`), 180000);
  await a.wait("const all = [...document.querySelectorAll('.item img')]; return all.length > 3 && all.every((i) => i.complete && i.naturalWidth)", 120000);
  await pause(600);
  await a.shot('6-example');
  assert.equal(await answers(PORT), true);
  await a.ask('pick', 'My Film');
  await a.is('my film', (x) => !x.covered && x.page.includes(`:${PORT}/`));
  await until('the example film\'s folder is taken away', () => examples().every((f) => before6.includes(f)));
  held('the example film opens beside the person\'s own cut0, and their film is there again after it');
  app.kill('SIGKILL');
  await until('cut0 stopped with the app', async () => !(await answers(PORT)));
  held('the app is killed, and its cut0 stops by itself');

  // One that was started by hand from a clone, on data of its own.
  const h = person('by-hand', PORT + 2);
  const elsewhere = path.join(h.home, 'films');
  const byHand = () => { const c = spawn(process.execPath, [path.join(CLONE, 'bin', 'cut0.mjs'), 'serve', '--port', String(PORT + 2), '--data', elsewhere], { cwd: h.home, stdio: 'ignore', env: { HOME: h.home, TMPDIR: os.tmpdir(), PATH: [process.env.CUT0_CHECK_PATH, STAND_IN, '/opt/homebrew/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin'].filter(Boolean).join(':') } }); started.add(c.pid); c.over = new Promise((r) => c.once('exit', r)); return c; };
  const hand = byHand();
  await until('it answers', () => answers(PORT + 2));
  app = h.open();
  s = await h.is('it is joined', (x) => x.word.state === 'up' && !x.covered);
  assert.deepEqual([s.word.ours, s.word.port, fs.existsSync(h.data)], [false, PORT + 2, false]);
  await h.ask('pick', 'Quit cut0');
  assert.equal(await app.over, 0);
  assert.equal(await answers(PORT + 2), true);
  held('a cut0 that runs already is joined, and goes on when the app quits');
  hand.kill('SIGTERM');
  await hand.over;
  app = h.open();
  s = await h.is('it asks', (x) => x.button === 'Start cut0');
  assert.match(s.under.join('\n'), /^Your films stay where they are\. .*\nLast started from /);
  await h.shot('9-asks');
  assert.equal(await answers(PORT + 2), false);
  await h.ask('press');
  s = await h.is('it is on', (x) => x.word.state === 'up' && !x.covered);
  assert.deepEqual([s.word.ours, s.word.port, fs.existsSync(h.data)], [true, PORT + 2, false]);
  await h.ask('pick', 'Quit cut0');
  assert.equal(await app.over, 0);
  held('one that does not run is started when the person says so, where its data is');

  // Another cut0 taking the same port with a different key folder forces a fresh page load.
  const otherDir = path.join(h.home, 'other-films');
  const otherKeys = path.join(h.home, 'other-keys');
  const hand1 = byHand();
  await until('first cut0 answers', () => answers(PORT + 2));
  app = h.open();
  await h.is('joined first cut0', (x) => x.word.state === 'up' && !x.covered);
  await h.js("window.__samePortMarker = 'first'; return true;");
  hand1.kill('SIGTERM');
  await hand1.over;
  await h.is('first cut0 stopped', (x) => x.word.state === 'off');
  const hand2 = spawn(process.execPath, [path.join(CLONE, 'bin', 'cut0.mjs'), 'serve', '--port', String(PORT + 2), '--data', otherDir, '--keys', otherKeys], { cwd: h.home, stdio: 'ignore', env: { HOME: h.home, TMPDIR: os.tmpdir(), PATH: [process.env.CUT0_CHECK_PATH, STAND_IN, '/opt/homebrew/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin'].filter(Boolean).join(':') } });
  started.add(hand2.pid);
  hand2.over = new Promise((r) => hand2.once('exit', r));
  await until('second cut0 answers on same port', () => answers(PORT + 2));
  await h.is('joined second cut0 on same port', (x) => x.word.state === 'up' && !x.covered);
  await h.wait("return window.__samePortMarker === undefined;");
  await h.ask('pick', 'Quit cut0');
  assert.equal(await app.over, 0);
  hand2.kill('SIGTERM');
  await hand2.over;
  held('another cut0 taking the same port reloads the page with the new key folder');

  // A folder macOS keeps from this app: macOS's own page is one press away.
  const g = person('kept-out', PORT + 3);
  const shut = path.join(g.home, 'Shut away');
  fs.cpSync(FOOTAGE, shut, { recursive: true });
  const out = `(deny file-read-data (subpath "${fs.realpathSync(shut)}"))`;
  app = g.open(APP, {}, [], ['/usr/bin/sandbox-exec', '-p', OWN.length ? `${OWN[2]}${out}` : `(version 1)(allow default)${out}`]);
  await g.is('cut0 is on', (x) => x.word.state === 'up' && !x.covered);
  await g.wait(FIRST('nothing'));
  await g.ask('folder', shut);
  await g.key('j');
  await g.wait("return /macOS does not let cut0 read this folder\\./.test(document.querySelector('.first-no')?.textContent)");
  await g.shot('14-folder-shut');
  await g.key('j');
  await g.is('that page is opened', (x) => /^opened x-apple\.systempreferences:.*Privacy_FilesAndFolders$/.test(x.noted));
  await g.ask('pick', 'Quit cut0');
  assert.equal(await app.over, 0);
  held('a folder macOS does not let the app read is named as that, and macOS\'s own page for it opens at one press');

  // Opened where it was downloaded.
  const b = person('borrowed', PORT + 1);
  app = b.open(APP, { CUT0_CHECK_BORROWED: '1' });
  s = await b.is('it says where to put it', (x) => /Applications folder/.test(x.said));
  await b.shot('7-move-first');
  assert.equal(fs.existsSync(b.data), false);
  await b.ask('pick', 'Quit cut0');
  assert.equal(await app.over, 0);
  held('opened where it was downloaded, it asks to be moved first and starts nothing');
  failed = false;
  console.log(`\n${all.length} checks hold. Pictures: ${OUT}`);
} finally {
  const last = failed && person0 ? await person0.state().catch(() => null) : null;
  if (last) { console.log(last); await person0.shot('failed').catch(() => {}); console.log(await person0.js("return document.body.innerText").catch(() => '')); }
  for (const pid of started) { try { process.kill(pid, 'SIGTERM'); } catch { /* it has ended */ } }
  await pause(3000);
  fs.rmSync(DIR, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
}
