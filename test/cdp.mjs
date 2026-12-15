// A small Chrome DevTools protocol client for the passkey end to end test: headless Chrome with a
// throwaway profile and a mock keychain, so it never reads the Mac's keychain, and flat sessions
// per tab. Every tab gets Chrome's virtual authenticator before it loads a page, so no real
// passkey, Touch ID or security key is ever reached.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const CHROME = process.env.CUT0_CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function launchChrome() {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'cut0-chrome-'));
  const proc = spawn('nice', ['-n', '10', CHROME, '--headless=new', `--user-data-dir=${profile}`, '--remote-debugging-port=0',
    '--use-mock-keychain', '--password-store=basic', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-sync',
    '--disable-background-networking', '--disable-component-update', 'about:blank'], { stdio: 'ignore' });
  const portFile = path.join(profile, 'DevToolsActivePort');
  for (let i = 0; i < 200 && !fs.existsSync(portFile); i++) await sleep(100);
  if (!fs.existsSync(portFile)) { proc.kill(); fs.rmSync(profile, { recursive: true, force: true }); throw new Error('Chrome did not start'); }
  const port = fs.readFileSync(portFile, 'utf8').split('\n')[0];
  const version = await fetch(`http://127.0.0.1:${port}/json/version`).then((r) => r.json());
  const ws = new WebSocket(version.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.addEventListener('open', resolve, { once: true }); ws.addEventListener('error', reject, { once: true }); });
  let id = 0;
  const waiting = new Map();
  ws.addEventListener('message', (ev) => {
    const m = JSON.parse(ev.data);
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
    return { targetId, authenticatorId, send: s, evaluate, navigate, credentials };
  }

  async function close() {
    try { ws.close(); } catch { /* closed */ }
    proc.kill();
    await new Promise((r) => { if (proc.exitCode !== null) r(); else { proc.once('exit', r); setTimeout(r, 3000); } });
    fs.rmSync(profile, { recursive: true, force: true });
  }
  return { version, tab, close };
}
