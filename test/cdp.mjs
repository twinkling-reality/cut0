// A small Chrome DevTools protocol client for the tests in a real browser: headless Chrome with a
// throwaway profile and a mock keychain, so it never reads the Mac's keychain, and flat sessions
// per tab. Every tab gets Chrome's virtual authenticator before it loads a page, so no real
// passkey, Touch ID or security key is ever reached.
//
// Chrome cannot connect outside this Mac. Its proxy is a listener on 127.0.0.1 that records the
// host Chrome asked for and closes the connection; it never connects anywhere. Every name but
// localhost resolves to nothing, so no lookup leaves the Mac either. Loopback addresses bypass the
// proxy, so pages on 127.0.0.1, localhost and [::1] load directly. WebRTC sends no UDP outside
// the proxy, and the switches below turn off Chrome's own background requests, so the proxy sees
// nothing Chrome does by itself (test/chrome-offline.test.mjs proves both).
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

function findTestChrome() {
  if (process.env.CUT0_CHROME) return process.env.CUT0_CHROME;
  const cache = process.env.PLAYWRIGHT_BROWSERS_PATH
    || path.join(os.homedir(), process.platform === 'darwin' ? 'Library/Caches/ms-playwright' : '.cache/ms-playwright');
  const revOf = (name) => Number(name.split('-').pop()) || 0;
  const scan = (prefix, rels) => {
    let entries;
    try { entries = fs.readdirSync(cache); } catch { return null; }
    const dirs = entries.filter((e) => e.startsWith(prefix)).sort((a, b) => revOf(b) - revOf(a));
    for (const d of dirs) {
      for (const rel of rels) {
        const p = path.join(cache, d, rel);
        if (fs.existsSync(p)) return p;
      }
    }
    return null;
  };
  return scan('chromium_headless_shell-', [
    'chrome-headless-shell-mac-arm64/chrome-headless-shell',
    'chrome-headless-shell-mac-x64/chrome-headless-shell',
    'chrome-headless-shell-mac/chrome-headless-shell',
    'chrome-headless-shell-linux64/chrome-headless-shell',
    'chrome-linux/headless_shell',
  ])
    ?? scan('chromium-', [
      'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
      'chrome-mac-x64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
      'chrome-mac/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
      'chrome-mac/Chromium.app/Contents/MacOS/Chromium',
      'chrome-linux/chrome',
    ])
    ?? [
      '/Applications/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
    ].find((p) => fs.existsSync(p))
    ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
}

export const CHROME = findTestChrome();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Features that make requests of their own, off by name.
const QUIET = [
  'NetworkTimeServiceQuerying', // network time from clients2.google.com
  'OptimizationHints', // hints from optimizationguide-pa.googleapis.com
  'SafeBrowsingHashPrefixRealTimeLookups', // the Safe Browsing relay keys from www.gstatic.com
  'AimEnabled', // the AI Mode eligibility check on www.google.com
  'PreconnectToSearch', 'Translate', 'AutofillServerCommunication', // the search engine, translate, autofill
  'MediaRouter', 'DialMediaRouteProvider', 'CastMediaRouteProvider', // Cast and DIAL discovery on the local network
  'WebRtcHideLocalIpsWithMdns', // WebRTC's mDNS responder, which multicasts on the local network
];
// With no Google cookie in the throwaway profile, sign-in does not ask accounts.google.com for
// the accounts in it.
const ON = ['SkipListAccountsWithoutGaiaCookies'];

// The switches Chrome is started with; `proxyPort` is the recording listener on 127.0.0.1.
export function chromeFlags(proxyPort) {
  return [
    '--headless=new', '--remote-debugging-port=0',
    // A test plays sounds and is never heard.
    '--mute-audio',
    '--use-mock-keychain', '--password-store=basic',
    // No connection outside the Mac: everything that is not loopback goes to the recording
    // listener, and no name but localhost resolves.
    `--proxy-server=http://127.0.0.1:${proxyPort}`,
    '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE localhost , EXCLUDE 127.0.0.1 , EXCLUDE ::1',
    '--disable-quic', '--webrtc-ip-handling-policy=disable_non_proxied_udp', '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
    // Nothing of Chrome's own: first run, default browser, sync and sign-in, component and
    // variations updates, background services, pings, domain reliability, crash reports.
    '--no-first-run', '--no-default-browser-check', '--disable-search-engine-choice-screen', '--disable-default-apps',
    '--disable-extensions', '--disable-sync', '--allow-browser-signin=false',
    '--disable-background-networking', '--disable-component-update', '--disable-variations-seed-fetch',
    '--no-pings', '--disable-domain-reliability', '--metrics-recording-only', '--disable-breakpad',
    `--disable-features=${QUIET.join(',')}`, `--enable-features=${ON.join(',')}`,
  ];
}

// The proxy Chrome is given: it records the host of each request (CONNECT host:port, or the host
// of an absolute URL) and closes the connection.
async function recordingProxy() {
  const attempts = [];
  const server = net.createServer((sock) => {
    let head = '';
    sock.on('error', () => {});
    sock.on('data', (d) => {
      head += d.toString('latin1');
      if (!head.includes('\r\n') && head.length < 8192) return;
      const [method = '', target = ''] = head.split('\r\n')[0].split(' ');
      let host = target;
      try { if (method !== 'CONNECT') host = new URL(target).host; } catch { /* kept as sent */ }
      // What asks a proxy names a host. A path alone is a page of another test that still calls its closed cut0, whose port this one was given.
      if (method === 'CONNECT' || !target.startsWith('/')) attempts.push({ method, host });
      sock.destroy();
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { port: server.address().port, attempts, close: () => new Promise((r) => server.close(r)) };
}

export async function launchChrome() {
  const proxy = await recordingProxy();
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'cut0-chrome-'));
  const proc = spawn('nice', ['-n', '10', CHROME, `--user-data-dir=${profile}`, ...chromeFlags(proxy.port), 'about:blank'], { stdio: 'ignore' });
  const portFile = path.join(profile, 'DevToolsActivePort');
  const cleanup = async () => {
    try { proc.kill(); } catch { /* gone */ }
    await new Promise((r) => { if (proc.exitCode !== null) r(); else { proc.once('exit', r); setTimeout(r, 1500); } });
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    await proxy.close();
  };
  let version = null;
  let ws;
  try {
    let port = '';
    for (let i = 0; i < 200; i++) {
      if (fs.existsSync(portFile)) {
        const line = fs.readFileSync(portFile, 'utf8').split('\n')[0].trim();
        if (/^\d+$/.test(line)) { port = line; break; }
      }
      await sleep(100);
    }
    if (!port) throw new Error('Chrome did not start');
    let lastErr = null;
    for (let i = 0; i < 50; i++) {
      try {
        const res = await fetch(`http://127.0.0.1:${port}/json/version`);
        if (res.ok) { version = await res.json(); break; }
      } catch (e) { lastErr = e; }
      await sleep(100);
    }
    if (!version) throw lastErr ?? new Error('Chrome DevTools version endpoint unavailable');
    ws = new WebSocket(version.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { ws.addEventListener('open', resolve, { once: true }); ws.addEventListener('error', reject, { once: true }); });
  } catch (e) {
    try { ws?.close(); } catch { /* not open */ }
    await cleanup();
    throw e;
  }
  let id = 0;
  const waiting = new Map();
  const listeners = new Map();
  ws.addEventListener('message', (ev) => {
    const m = JSON.parse(ev.data);
    if (m.method) for (const f of listeners.get(`${m.sessionId}\u0000${m.method}`) ?? []) f(m.params);
    if (!m.id || !waiting.has(m.id)) return;
    const { resolve, reject, method } = waiting.get(m.id);
    waiting.delete(m.id);
    if (m.error) reject(new Error(`${method}: ${m.error.message}`));
    else resolve(m.result);
  });
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    const i = ++id;
    waiting.set(i, { resolve, reject, method });
    ws.send(JSON.stringify({ id: i, method, params, ...(sessionId ? { sessionId } : {}) }));
  });

  // A tab with its own virtual authenticator (CDP WebAuthn.VirtualAuthenticatorOptions).
  async function tab(authenticator = {}) {
    const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    const s = (method, params) => send(method, params, sessionId);
    await s('Page.enable');
    await s('Runtime.enable');
    await s('WebAuthn.enable', { enableUI: false });
    const { authenticatorId } = await s('WebAuthn.addVirtualAuthenticator', {
      options: { protocol: 'ctap2', ctap2Version: 'ctap2_1', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true, ...authenticator },
    });
    // The virtual authenticator answers before any page can ask for a passkey.
    await s('WebAuthn.getCredentials', { authenticatorId });
    const evaluate = async (expression) => {
      const r = await s('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
      if (r.exceptionDetails) throw new Error(`page: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`);
      return r.result.value;
    };
    const navigate = async (url) => {
      await s('Page.navigate', { url });
      for (let i = 0; i < 100; i++) {
        await sleep(100);
        const at = await evaluate('document.readyState === "complete" && location.href').catch(() => false);
        if (at && at.startsWith(url.split('#')[0])) return;
      }
      throw new Error(`timed out loading ${url}`);
    };
    const credentials = async () => (await s('WebAuthn.getCredentials', { authenticatorId })).credentials;
    // A tab can listen for the protocol's events.
    const on = (method, f) => {
      const k = `${sessionId}\u0000${method}`;
      listeners.set(k, [...(listeners.get(k) ?? []), f]);
    };
    return { targetId, authenticatorId, send: s, evaluate, navigate, credentials, on };
  }

  async function close() {
    try { ws.close(); } catch { /* closed */ }
    proc.kill();
    await new Promise((r) => { if (proc.exitCode !== null) r(); else { proc.once('exit', r); setTimeout(r, 3000); } });
    // Chrome may still write into it for a moment after it is gone.
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    await proxy.close();
  }
  // `outside`: every request Chrome sent to the proxy, that is every connection it tried to an
  // address outside this Mac, as { method, host }.
  return { version, pid: proc.pid, tab, close, outside: proxy.attempts };
}
