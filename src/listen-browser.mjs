// A browser of cut0's own for listening to a public video page: the installed Google Chrome,
// started headless with a new throwaway profile (never the owner's profile, and never the Chrome
// the owner has open), driven over the DevTools protocol. It starts on a silent page of its own so
// it can be tapped first, then opens the page, lets the player start,
// waits out an ad or presses the player's own skip button when it offers one, seeks to the start
// and reports where the video is. It never signs in, never accepts terms and never works around a
// bot check: a page that blocks playback is refused with what blocked it. close() quits that
// browser and removes its profile folder.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Refusal } from './refusal.mjs';
import { checkPublicUrl, NOT_PUBLIC } from './listen-address.mjs';

const hostOf = (url) => { try { return new URL(url).hostname; } catch { return 'the page'; } };

export const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });

// What the page shows, read in the page: the first video element, the player's ad state and
// skip button, and whether a sign-in, consent page, bot check or refusal stands in the way.
const STATE = `(() => {
  const v = document.querySelector('video');
  const p = document.querySelector('#movie_player, .html5-video-player');
  const skip = [...document.querySelectorAll('.ytp-skip-ad-button, .ytp-ad-skip-button, .ytp-ad-skip-button-modern')]
    .find((b) => b.offsetParent !== null && !b.disabled);
  const text = (document.body?.innerText ?? '').slice(0, 20000);
  const said = (re) => re.test(text);
  const blocked = /^consent\\./.test(location.hostname) || said(/Before you continue to/i) ? 'a consent page'
    : said(/confirm you.re not a bot|unusual traffic from your computer/i) ? 'a bot check'
    : said(/Sign in to confirm your age|age-restricted/i) ? 'an age check that needs a sign-in'
    : said(/Playback on other websites has been disabled|Video unavailable|This video is private|This video isn.t available/i) ? 'the page says the video is unavailable'
    : said(/Sign in to (watch|continue)/i) ? 'a sign-in' : null;
  return {
    title: document.title, host: location.hostname, video: !!v, paused: v ? v.paused : null, ended: v ? v.ended : null,
    t: v ? v.currentTime : null, duration: v && Number.isFinite(v.duration) ? v.duration : null, muted: v ? v.muted || v.volume === 0 : null,
    ad: !!p && (p.classList.contains('ad-showing') || p.classList.contains('ad-interrupting')), skip: !!skip, blocked,
    error: [...document.querySelectorAll('.ytp-error')].some((e) => e.offsetParent !== null),
  };
})()`;
const SKIP = `(() => { const b = [...document.querySelectorAll('.ytp-skip-ad-button, .ytp-ad-skip-button, .ytp-ad-skip-button-modern')]
  .find((x) => x.offsetParent !== null && !x.disabled); if (b) b.click(); return !!b; })()`;
const PLAY = `(() => { const v = document.querySelector('video'); if (!v) return 'none'; v.muted = false; if (v.volume === 0) v.volume = 1;
  return v.play().then(() => 'playing', (e) => String(e && e.name || e)); })()`;

// What the player's own error means for a browser of cut0's own: YouTube stops playback this way,
// after about 45 s, in a fresh browser it takes for an automated client.
export const PLAYER_ERROR = 'the player\'s own error (a site stops playback this way for a browser it takes for automated)';
export const OWNER_WAY = 'cut0 asks the owner whether to play it in their own browser instead.';
const blockedBy = (what, url) => new Refusal({ field: 'url', fix: `${what} blocks playback of ${hostOf(url)}. cut0 never signs in, accepts terms or works around a bot check: pick a page that plays without them.` }, 409);

const GUARD = fileURLToPath(new URL('./listen-guard.mjs', import.meta.url));
// A page of cut0's own that opens sound output, silent, so Chrome's audio process registers with
// Core Audio and can be tapped before the page is loaded.
const PRIME = 'data:text/html,<title>cut0</title><script>new AudioContext()</script>';
const PROFILE_PREFIX = 'cut0-listen-chrome-';

// Profile folders of cut0's own Chrome left by a crash: removed once their Chrome is gone (the
// pid in Chrome's own SingletonLock) and they are older than olderMs.
export function sweepProfiles(dir = os.tmpdir(), olderMs = 60000) {
  let n = 0;
  const running = (p) => {
    try {
      const pid = Number(/-(\d+)$/.exec(fs.readlinkSync(path.join(p, 'SingletonLock')))?.[1]);
      if (!pid) return false;
      process.kill(pid, 0);
      return true;
    } catch (e) { return e.code === 'EPERM'; }
  };
  for (const f of fs.readdirSync(dir)) {
    if (!f.startsWith(PROFILE_PREFIX)) continue;
    const p = path.join(dir, f);
    try { if (Date.now() - fs.statSync(p).mtimeMs > olderMs && !running(p)) { fs.rmSync(p, { recursive: true, force: true }); n++; } } catch { /* gone */ }
  }
  return n;
}

// Non-blocking background version of sweepProfiles so daemon startup never stalls on large temp directories.
export async function sweepProfilesAsync(dir = os.tmpdir(), olderMs = 60000) {
  let n = 0;
  let names;
  try { names = await fs.promises.readdir(dir); } catch { return 0; }
  const running = async (p) => {
    try {
      const link = await fs.promises.readlink(path.join(p, 'SingletonLock'));
      const pid = Number(/-(\d+)$/.exec(link)?.[1]);
      if (!pid) return false;
      process.kill(pid, 0);
      return true;
    } catch (e) { return e.code === 'EPERM'; }
  };
  for (const f of names) {
    if (!f.startsWith(PROFILE_PREFIX)) continue;
    const p = path.join(dir, f);
    try {
      const st = await fs.promises.lstat(p);
      if (!st.isDirectory()) continue;
      if (Date.now() - st.mtimeMs > olderMs && !(await running(p))) {
        await fs.promises.rm(p, { recursive: true, force: true });
        n++;
      }
    } catch { /* gone */ }
  }
  return n;
}

// Start a browser of cut0's own on a silent page of its own, so the caller can tap it by pid
// before any page plays. Resolves to { pid, go(url, start_s), state(), close() }: go opens the page
// and gets its video playing from start_s, past any ad, and resolves to the state; pid is the
// browser's, whose process tree plays the sound. Chrome quits when the daemon is gone (the end of
// its DevTools pipe), and a guard process in Chrome's own process group ends the rest of it and
// removes its profile when the daemon's end of its stdin closes or after maxS. The page session's
// requests are also checked by DevTools interception, so a main-frame navigation to an address
// that is not public ends the listen; downloads are denied and other tabs closed.
// Every connection goes through cut0's proxy (listen-proxy.mjs, at proxyPort, with the listen's
// proxySecret), loopback included; WebRTC sends no UDP, QUIC is off and Chrome resolves no name
// itself. close() ends Chrome's whole process group itself, whether or not the guard is still
// there, and removes the profile only once Chrome is gone; onDeath(fn) is called if the guard or
// Chrome ends before close().
export async function startChrome({ chrome = CHROME, maxS = 900, log = () => {}, lookup, testHost = null, proxyPort, proxyUser = 'cut0', proxySecret } = {}) {
  if (!proxyPort || !proxySecret) throw new Error('cut0\'s Chrome needs cut0\'s proxy');
  if (!fs.existsSync(chrome)) throw new Refusal({ field: 'url', fix: 'listening to a page in cut0\'s Chrome needs Google Chrome installed in /Applications.' }, 409);
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), PROFILE_PREFIX));
  // WebRTC is held in the engine by the profile's own preference, written before Chrome starts:
  // with "disable_non_proxied_udp" it gathers no address of this Mac, sends no UDP and announces
  // nothing by mDNS, and may only reach a peer through the proxy, which checks it.
  fs.mkdirSync(path.join(profile, 'Default'), { recursive: true });
  fs.writeFileSync(path.join(profile, 'Default', 'Preferences'), JSON.stringify({ webrtc: { ip_handling_policy: 'disable_non_proxied_udp', multiple_routes_enabled: false, nonproxied_udp_enabled: false } }));
  // The guard leads a process group of its own and starts Chrome in it; Chrome talks DevTools over
  // fds 3 and 4, whose other ends only the daemon holds, so Chrome quits when the daemon is gone.
  // QUIC (and so HTTP/3 and WebTransport) is off, and Chrome resolves no name itself (only the
  // proxy's own address is left out of the rule): every name goes to the proxy, which resolves and
  // checks it.
  const guard = spawn(process.execPath, [GUARD, '--pipe', String(Math.ceil(maxS)), profile, '--', chrome, '--headless=new', `--user-data-dir=${profile}`, '--remote-debugging-pipe',
    '--use-mock-keychain', '--password-store=basic', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-sync',
    '--disable-component-update', '--disable-background-networking', '--autoplay-policy=no-user-gesture-required',
    `--proxy-server=http://127.0.0.1:${proxyPort}`, '--proxy-bypass-list=<-loopback>', '--disable-quic', '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1', PRIME],
  { detached: true, stdio: ['pipe', 'pipe', 'ignore', 'pipe', 'pipe'] });
  guard.stdin.on('error', () => {});
  const toChrome = guard.stdio[3];
  const fromChrome = guard.stdio[4];
  toChrome.on('error', () => {});
  fromChrome.on('error', () => {});
  let closed = false;
  let refused = null;
  let chromePid = null;
  const deaths = [];
  const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
  const group = (sig) => { try { process.kill(-guard.pid, sig); } catch { /* gone */ } };
  guard.once('exit', () => { if (!closed) deaths.splice(0).forEach((f) => f('cut0\'s Chrome ended')); });
  async function close() {
    if (closed) return;
    closed = true;
    try { toChrome.end(); fromChrome.destroy(); } catch { /* closed */ }
    if (guard.exitCode === null && guard.signalCode === null) guard.stdin.end();
    // Chrome's group is ended here too, so a guard that is gone leaves nothing playing.
    if (chromePid) {
      const end = Date.now() + 2000;
      while (alive(chromePid) && Date.now() < end) await sleep(20);
      group('SIGKILL');
      while (alive(chromePid)) await sleep(20);
    }
    // A helper may still be writing as it goes: try again for up to 3 s.
    for (let i = 0; i < 30 && fs.existsSync(profile); i++) {
      try { fs.rmSync(profile, { recursive: true, force: true }); } catch { await sleep(100); }
    }
    if (fs.existsSync(profile)) log('listen: cut0\'s Chrome profile could not be removed yet; the next listen removes it');
    if (guard.exitCode === null && guard.signalCode === null) {
      await new Promise((r) => { const t = setTimeout(() => { guard.kill('SIGKILL'); r(); }, 3000); guard.once('exit', () => { clearTimeout(t); r(); }); });
    }
  }
  try {
    const pid = await new Promise((resolve, reject) => {
      let out = '';
      guard.stdout.on('data', (c) => { out += c; const m = /"pid":(\d+)/.exec(out); if (m) resolve(Number(m[1])); });
      guard.once('exit', () => reject(new Error('Chrome did not start')));
    });
    chromePid = pid;
    // DevTools over the pipe: one JSON message per NUL; sessions are flat.
    let id = 0;
    let buf = '';
    const waiting = new Map();
    const handlers = [];
    fromChrome.setEncoding('utf8');
    fromChrome.on('data', (c) => {
      buf += c;
      for (let i = buf.indexOf('\0'); i >= 0; i = buf.indexOf('\0')) {
        let m = null;
        try { m = JSON.parse(buf.slice(0, i)); } catch { /* not ours */ }
        buf = buf.slice(i + 1);
        if (!m) continue;
        if (m.id && waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); } else if (m.method) handlers.forEach((h) => h(m));
      }
    });
    const call = (method, params = {}, sessionId) => new Promise((resolve) => {
      if (closed || toChrome.destroyed) { resolve({}); return; }
      const i = ++id;
      waiting.set(i, resolve);
      toChrome.write(`${JSON.stringify({ id: i, method, params, ...(sessionId ? { sessionId } : {}) })}\0`);
    });
    let page = null;
    for (let i = 0; i < 200 && !page && guard.exitCode === null; i++) {
      page = ((await Promise.race([call('Target.getTargets'), sleep(1000).then(() => ({}))])).result?.targetInfos ?? []).find((t) => t.type === 'page');
      if (!page) await sleep(100);
    }
    if (!page) throw new Error('Chrome did not start');
    // The browser: no downloads, no tabs but this one.
    handlers.push((m) => {
      if (m.method === 'Target.targetCreated' && m.params.targetInfo.type === 'page' && m.params.targetInfo.targetId !== page.targetId) call('Target.closeTarget', { targetId: m.params.targetInfo.targetId });
    });
    await call('Browser.setDownloadBehavior', { behavior: 'deny' });
    await call('Target.setDiscoverTargets', { discover: true });
    const sessionId = (await call('Target.attachToTarget', { targetId: page.targetId, flatten: true })).result?.sessionId;
    if (!sessionId) throw new Error('Chrome did not start');
    const send = (method, params = {}) => call(method, params, sessionId);
    // The page: every request checked against public addresses before it goes; the proxy asks for
    // the listen's secret, given only to the proxy.
    const hosts = new Map();
    const allowed = (url) => {
      let host = null;
      try { host = new URL(url).hostname; } catch { return Promise.resolve(false); }
      if (!hosts.has(host)) hosts.set(host, checkPublicUrl(url, { ...(lookup ? { lookup } : {}), testHost }).then(() => true, () => false));
      return hosts.get(host);
    };
    let mainFrame = null;
    // Every target the page makes (frames, workers, shared and service workers) is attached too,
    // paused until its own checks are on. Only what DevTools sees one of them ask for becomes a
    // host the proxy will connect to (permits), so Chrome's own requests (sign-in, updates,
    // optimization hints and the like) go nowhere, though they may carry the secret Chrome keeps.
    const permitted = new Set();
    const sessions = new Set([sessionId]);
    const hostKey = (u) => `${u.hostname.replace(/^\[|\]$/g, '')}:${u.port || ({ 'http:': 80, 'ws:': 80, 'https:': 443, 'wss:': 443 }[u.protocol] ?? 0)}`;
    const watch = async (sid) => {
      await call('Fetch.enable', { handleAuthRequests: true, patterns: [{ urlPattern: '*', requestStage: 'Request' }] }, sid);
      await call('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true }, sid);
    };
    handlers.push(async (m) => {
      // An attach from the browser (no session) or from a session of ours; never another's.
      if (m.method === 'Target.attachedToTarget' && (!m.sessionId || sessions.has(m.sessionId))) {
        const sid = m.params.sessionId;
        sessions.add(sid);
        await watch(sid);
        call('Runtime.runIfWaitingForDebugger', {}, sid);
        return;
      }
      if (!sessions.has(m.sessionId)) return;
      const sid = m.sessionId;
      if (m.method === 'Fetch.authRequired') {
        const proxyAsks = m.params.authChallenge?.source === 'Proxy' && m.params.authChallenge?.origin === `http://127.0.0.1:${proxyPort}`;
        call('Fetch.continueWithAuth', { requestId: m.params.requestId, authChallengeResponse: proxyAsks ? { response: 'ProvideCredentials', username: proxyUser, password: proxySecret } : { response: 'CancelAuth' } }, sid);
        return;
      }
      if (m.method !== 'Fetch.requestPaused') return;
      const { requestId, request, resourceType, frameId } = m.params;
      if (await allowed(request.url)) {
        try { permitted.add(hostKey(new URL(request.url))); } catch { /* no host */ }
        call('Fetch.continueRequest', { requestId }, sid);
        return;
      }
      call('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' }, sid);
      if (sid === sessionId && resourceType === 'Document' && frameId === mainFrame) refused = new URL(request.url).hostname;
    });
    mainFrame = (await send('Page.getFrameTree')).result?.frameTree?.frame?.id ?? null;
    await watch(sessionId);
    // Shared and service workers belong to the browser, not the page: attached from there.
    await call('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true, filter: [{ type: 'page', exclude: true }, { type: 'tab', exclude: true }, {}] });
    const evaluate = async (expression) => {
      const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture: true });
      return r.result?.exceptionDetails ? null : r.result?.result?.value ?? null;
    };
    const state = () => evaluate(STATE);
    async function go(url, { start_s = 0, loadMs = 45000 } = {}) {
      await send('Page.navigate', { url });
      // Playing means: not paused, past an ad, and the time moving.
      const until = async (want, ms, what) => {
        const end = Date.now() + ms;
        let s = null;
        while (Date.now() < end) {
          await sleep(500);
          if (refused) throw new Refusal({ field: 'url', fix: NOT_PUBLIC }, 409);
          s = await state();
          if (!s) continue;
          if (s.ad) {
            if (s.skip && await evaluate(SKIP)) log('pressed the player\'s skip button');
            continue;
          }
          if (want(s)) return s;
          if (s.error) throw new Refusal({ field: 'url', fix: `${PLAYER_ERROR} stopped playback of ${hostOf(url)}.` }, 409);
          if (s.blocked && (!s.video || s.paused)) throw blockedBy(s.blocked, url);
          if (s.video && s.paused && !s.ended) await evaluate(PLAY);
        }
        if (s?.blocked) throw blockedBy(s.blocked, url);
        throw new Refusal({ field: 'url', fix: s?.video ? `the video on ${hostOf(url)} did not ${what} in cut0's Chrome within ${Math.round(ms / 1000)} s.` : `no video played on ${hostOf(url)} in cut0's Chrome within ${Math.round(ms / 1000)} s.` }, 409);
      };
      let s = await until((x) => x.video && !x.paused && x.t > 0.2, loadMs, 'start playing');
      if (s.duration !== null && start_s >= s.duration) throw new Refusal({ field: 'start_s', fix: `the video is ${Math.floor(s.duration)} s long: start_s is within it.` });
      if (start_s > 0) {
        await evaluate(`(() => { document.querySelector('video').currentTime = ${Number(start_s)}; return true; })()`);
        s = await until((x) => x.video && !x.paused && x.t >= start_s && x.t < start_s + 5, loadMs, 'play from the start time');
      }
      return s;
    }
    return { pid, guardPid: guard.pid, permits: (host, port) => permitted.has(`${String(host).replace(/^\[|\]$/g, '').toLowerCase()}:${port}`), go, state, close, onDeath: (f) => { if (guard.exitCode !== null || guard.signalCode !== null) f('cut0\'s Chrome ended'); else deaths.push(f); }, get refused() { return refused; } };
  } catch (e) {
    await close();
    throw e;
  }
}
