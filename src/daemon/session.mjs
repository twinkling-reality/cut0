// Daemon owner session management, media URL signing, and /api/session/* routes.
import crypto from 'node:crypto';
import path from 'node:path';
import { sameText as same } from '../own-keys.mjs';
import { browserSaid, createSignedIn, signedInFile } from '../sign-in-ask.mjs';
import { doctorLine, linkLine } from '../agent-loop/lines.mjs';
import { sendJson } from '../media.mjs';
import {
  SESSION_HEADER, SESSION_COOKIE_MAX_AGE_S,
  parseCookie, writeSecret, loadOrCreateSession, readJson,
} from './http-utils.mjs';

const MEDIA_TTL_S = 3600;

export function createSessionManager({ store, realKeys, realData, port, boardOrigin, passkeys, asks, started, log }) {
  const sessionFile = path.join(realKeys, 'session');
  let session = loadOrCreateSession(sessionFile);
  let sessionKey = crypto.createSecretKey(Buffer.from(session));
  const sessionCookieName = `cut0_session_${port}`;
  const sessionCookieHeader = () => `${sessionCookieName}=${session}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_COOKIE_MAX_AGE_S}`;
  const clearCookieHeaders = () => [
    `${sessionCookieName}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`,
    'cut0_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0',
  ];
  const signedInBy = createSignedIn({ file: signedInFile(realKeys), log });

  // Media URLs for the board's <video> and <img>, signed with the session and an expiry an hour on.
  const sign = (p, exp) => crypto.createHmac('sha256', sessionKey).update(`media\n${p}\n${exp}`).digest('base64url');
  let signBucket = -1;
  const signCache = new Map();
  const signed = (p) => {
    const bucket = Math.floor(Date.now() / 30000);
    if (bucket !== signBucket) { signBucket = bucket; signCache.clear(); }
    let hit = signCache.get(p);
    if (!hit) {
      const exp = bucket * 30 + MEDIA_TTL_S;
      hit = `${p}?exp=${exp}&sig=${sign(p, exp)}`;
      if (signCache.size >= 8192) signCache.clear();
      signCache.set(p, hit);
    }
    return hit;
  };
  const signedNow = (p, url) => {
    const exp = Number(url.searchParams.get('exp'));
    const now = Math.floor(Date.now() / 1000);
    return Number.isSafeInteger(exp) && exp >= now && exp <= now + MEDIA_TTL_S && same(url.searchParams.get('sig'), sign(p, exp));
  };

  const rotateSession = () => {
    session = crypto.randomBytes(32).toString('base64url');
    writeSecret(sessionFile, `${session}\n`);
    sessionKey = crypto.createSecretKey(Buffer.from(session));
    signCache.clear();
  };

  let code = null;
  const newCode = () => {
    code = crypto.randomBytes(16).toString('base64url');
    writeSecret(path.join(realKeys, 'board-link'), `${boardOrigin}/#code=${code}\n`);
    return `${boardOrigin}/#code=${code}`;
  };
  newCode();

  const cookieSession = (req) => parseCookie(req.headers.cookie, sessionCookieName) ?? parseCookie(req.headers.cookie, 'cut0_session');
  // When the person last had cut0 open in a browser: kept in memory, and after a start told by what they did last.
  let openedAt = 0;
  const newestOwner = store.db.prepare("SELECT time FROM events WHERE actor_type = 'owner' ORDER BY id DESC LIMIT 1");
  const signedIn = () => Date.now() - Math.max(openedAt, Date.parse(newestOwner.get()?.time ?? 0) || 0) < SESSION_COOKIE_MAX_AGE_S * 1000;
  const hasSession = (req) => {
    const is = same(req.headers[SESSION_HEADER], session) || same(cookieSession(req), session);
    if (is) openedAt = Date.now();
    return is;
  };
  const refreshCookie = (req, res, p) => {
    // A browser that is signed in stays so for as long as it is used.
    if ((p === '/' || p === '/api/session/status' || p === '/api/board/state') && same(cookieSession(req), session)) {
      res.setHeader('set-cookie', sessionCookieHeader());
    }
  };
  const noSession = (res) => sendJson(res, 401, { error: 'no owner session', line: 'This needs the owner\'s board session. Open the board from the link cut0 printed when it started (cut0 board-link prints a fresh one).' });
  // The owner's browser on the board's own origin. Scripts outside a browser can forge these
  // headers, so owner and board routes also need the owner session (hasSession).
  const fromBoard = (req) => req.headers.host === `localhost:${port}` && req.headers['sec-fetch-site'] === 'same-origin';
  const notBoard = (res) => sendJson(res, 403, { error: 'board only', line: `Only the board page at ${boardOrigin} reads this. Agents use MCP or the API with a lane token.` });
  const meta = (req) => ({ sec_fetch_site: req.headers['sec-fetch-site'], sec_fetch_mode: req.headers['sec-fetch-mode'], user_agent: req.headers['user-agent'] });

  async function route(req, res, p, origin) {
    if (p === '/api/session/status') {
      if (req.method !== 'GET') { sendJson(res, 405, { error: 'method not allowed' }); return true; }
      if (!fromBoard(req) || (origin !== undefined && origin !== boardOrigin)) { notBoard(res); return true; }
      const enrolled = passkeys.enrolled();
      sendJson(res, 200, {
        signed_in: hasSession(req),
        passkey_enrolled: enrolled,
        can_passkey_signin: enrolled,
        can_ask: asks.can,
        link_line: linkLine(realKeys),
        ...(hasSession(req) ? { started } : {}),
        // While the log does not hold together: the whole line for Terminal that says how it is put right. Not in
        // the stream, whose paths are held back.
        ...(store.logTrouble?.() && hasSession(req) ? { doctor_line: doctorLine(realData) } : {}),
        cookie: true,
      });
      return true;
    }

    // This Mac asks the person whether this browser may come in, and then the page for the answer.
    if (p === '/api/session/ask' || p === '/api/session/ask/wait') {
      if (req.method !== 'POST') { sendJson(res, 405, { error: 'method not allowed' }); return true; }
      if (!fromBoard(req) || origin !== boardOrigin) { notBoard(res); return true; }
      const body = await readJson(req);
      if (p === '/api/session/ask') {
        const r = await asks.begin({ port: req.socket.remotePort, ua: String(req.headers['user-agent'] ?? '') });
        sendJson(res, r.status, r.body);
        return true;
      }
      const r = await asks.wait(body?.ask, res);
      if (r.state !== 'yes') { sendJson(res, 200, { state: r.state }); return true; }
      signedInBy('mac', r.browser);
      sendJson(res, 200, { state: 'yes', signed_in: true }, { 'set-cookie': sessionCookieHeader() });
      return true;
    }

    if (p === '/api/session/passkey/begin') {
      if (req.method !== 'POST') { sendJson(res, 405, { error: 'method not allowed' }); return true; }
      if (!fromBoard(req) || origin !== boardOrigin) { notBoard(res); return true; }
      await readJson(req);
      sendJson(res, 200, passkeys.signInBegin());
      return true;
    }

    if (p === '/api/session/passkey/finish') {
      if (req.method !== 'POST') { sendJson(res, 405, { error: 'method not allowed' }); return true; }
      if (!fromBoard(req) || origin !== boardOrigin) { notBoard(res); return true; }
      const body = await readJson(req);
      const out = passkeys.signInFinish(body);
      signedInBy('passkey', browserSaid(req.headers['user-agent']));
      sendJson(res, 200, {
        signed_in: true,
        credential: out.credential,
        line: 'Signed in with passkey. Owner writes still require your passkey.',
      }, { 'set-cookie': sessionCookieHeader() });
      return true;
    }

    if (p === '/api/session/logout') {
      if (req.method !== 'POST') { sendJson(res, 405, { error: 'method not allowed' }); return true; }
      if (!fromBoard(req) || origin !== boardOrigin) { notBoard(res); return true; }
      const body = await readJson(req);
      const rotated = body?.rotate === true && hasSession(req);
      if (rotated) rotateSession();
      sendJson(res, 200, { signed_in: false, rotated }, { 'set-cookie': clearCookieHeaders() });
      return true;
    }

    if (p === '/api/session') {
      if (req.method !== 'POST') { sendJson(res, 405, { error: 'method not allowed' }); return true; }
      if (!fromBoard(req) || origin !== boardOrigin) { notBoard(res); return true; }
      const body = await readJson(req);
      if (!same(body.code, code)) { sendJson(res, 403, { error: 'bad code', line: 'That board link was used already or is wrong. Open the newest one: cut0 board-link prints it.' }); return true; }
      newCode();
      signedInBy('link', browserSaid(req.headers['user-agent']));
      // The session goes in the cookie alone, where no page script can read it.
      sendJson(res, 200, {
        signed_in: true,
        line: 'Session cookie set (HttpOnly, SameSite=Strict, localhost only); X-Cut0-Session also accepted.',
      }, { 'set-cookie': sessionCookieHeader() });
      return true;
    }

    return false;
  }

  return {
    getSession: () => session,
    getBootstrap: () => `${boardOrigin}/#code=${code}`,
    signedIn, hasSession, signed, signedNow, refreshCookie,
    fromBoard, notBoard, noSession, meta, route,
  };
}
