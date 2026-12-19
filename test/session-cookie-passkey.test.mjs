// Survivable owner session: persisted session secret across daemon restarts, host-only HttpOnly
// SameSite=Strict cookie (never readable by page script), WebAuthn passkey sign-in on first page
// when no session cookie exists, and continued passkey enforcement on all owner writes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { tmpDir, startTestDaemon, request, forged } from './helpers.mjs';
import { softAuthenticator } from './soft-authenticator.mjs';
import { DAEMON } from '../src/store.mjs';

const cookiePairOf = (res) => {
  const sc = res.headers['set-cookie'];
  const list = Array.isArray(sc) ? sc : sc ? [sc] : [];
  assert.ok(list.length >= 1, 'expected Set-Cookie header');
  const first = list[0];
  assert.match(first, /;\s*HttpOnly\b/i);
  assert.match(first, /;\s*SameSite=Strict\b/i);
  assert.match(first, /;\s*Path=\//i);
  assert.ok(!/;\s*Domain=/i.test(first), 'cookie must be host-only (no Domain attribute)');
  return first.split(';')[0];
};

test('HttpOnly cookie survives reload, second tab, and daemon restart, and passkey sign-in works without exposing session', async () => {
  const dir = tmpDir('session-cookie-passkey');
  const dataDir = path.join(dir, 'data');
  const keyDir = path.join(dir, 'keys');

  let d = await startTestDaemon('session-1', { dataDir, keyDir });
  const port = d.port;
  d.store.createProject(DAEMON, { id: 'demo', title: 'Demo' });

  try {
    // Before signing in: status reports signed_in: false and passkey_enrolled: false.
    const st0 = await request(`http://127.0.0.1:${port}/api/session/status`, { headers: forged(d) });
    assert.equal(st0.status, 200, st0.text);
    assert.equal(st0.json.signed_in, false);
    assert.equal(st0.json.passkey_enrolled, false);
    assert.equal(st0.json.can_passkey_signin, false);

    // Trade one-time bootstrap code: receives HttpOnly SameSite=Strict localhost-only cookie.
    const code = new URL(d.bootstrap).hash.slice('#code='.length);
    const open = await request(`http://127.0.0.1:${port}/api/session`, {
      method: 'POST',
      headers: forged(d),
      body: { code },
    });
    assert.equal(open.status, 200, open.text);
    const cookie = cookiePairOf(open);
    const secret1 = d.ownerSession;
    assert.ok(!open.text.includes(secret1), 'the link never gives page script the session either');

    // Cookie alone (NO X-Cut0-Session header!) authenticates reloads / second tabs on board reads.
    const st1 = await request(`http://127.0.0.1:${port}/api/session/status`, { headers: { ...forged(d), cookie } });
    assert.equal(st1.status, 200, st1.text);
    assert.equal(st1.json.signed_in, true);

    const state1 = await request(`http://127.0.0.1:${port}/api/board/state`, { headers: { ...forged(d), cookie } });
    assert.equal(state1.status, 200, state1.text);
    assert.ok(state1.json.projects.some((p) => p.id === 'demo'));

    // Cross-origin request with the valid cookie is still refused (403).
    const cross = await request(`http://127.0.0.1:${port}/api/board/state`, {
      headers: { host: `localhost:${port}`, origin: 'http://evil.example', 'sec-fetch-site': 'cross-site', cookie },
    });
    assert.equal(cross.status, 403, cross.text);

    // Enrol a passkey using the cookie session.
    const auth = softAuthenticator({ rpId: 'localhost' });
    const regBegin = await request(`http://127.0.0.1:${port}/api/owner/passkey/begin`, {
      method: 'POST',
      headers: { ...forged(d), cookie },
      body: {},
    });
    assert.equal(regBegin.status, 200, regBegin.text);
    const userHandle = regBegin.json.publicKey.user.id;
    const regFin = await request(`http://127.0.0.1:${port}/api/owner/passkey/finish`, {
      method: 'POST',
      headers: { ...forged(d), cookie },
      body: { response: auth.register({ challenge: regBegin.json.publicKey.challenge, origin: d.origin }) },
    });
    assert.equal(regFin.status, 201, regFin.text);

    // Restart the daemon on the same port/dataDir/keyDir: persisted session survives!
    await d.stop();
    http.globalAgent.destroy();
    d = await startTestDaemon('session-2', { port, dataDir, keyDir });
    assert.equal(d.ownerSession, secret1, 'session secret persisted across daemon restart');

    // Old browser cookie still works immediately after restart!
    const afterRestart = await request(`http://127.0.0.1:${port}/api/board/state`, { headers: { ...forged(d), cookie } });
    assert.equal(afterRestart.status, 200, afterRestart.text);

    // Fresh page with NO cookie and NO #code=: status shows can_passkey_signin: true.
    const stNoCookie = await request(`http://127.0.0.1:${port}/api/session/status`, { headers: forged(d) });
    assert.equal(stNoCookie.status, 200, stNoCookie.text);
    assert.equal(stNoCookie.json.signed_in, false);
    assert.equal(stNoCookie.json.passkey_enrolled, true);
    assert.equal(stNoCookie.json.can_passkey_signin, true);

    // Sign in with passkey on first page (no session cookie, no #code=).
    const pkBegin = await request(`http://127.0.0.1:${port}/api/session/passkey/begin`, {
      method: 'POST',
      headers: forged(d),
      body: {},
    });
    assert.equal(pkBegin.status, 200, pkBegin.text);
    const signInAssertion = auth.assert({ challenge: pkBegin.json.publicKey.challenge, origin: d.origin, userHandle });
    const pkFin = await request(`http://127.0.0.1:${port}/api/session/passkey/finish`, {
      method: 'POST',
      headers: forged(d),
      body: { assertion: signInAssertion },
    });
    assert.equal(pkFin.status, 200, pkFin.text);
    assert.equal(pkFin.json.signed_in, true);
    assert.equal(pkFin.json.session, undefined, 'passkey sign-in never exposes raw session secret to JS');
    const pkCookie = cookiePairOf(pkFin);

    // Cookie issued by passkey sign-in authenticates board reads.
    const state2 = await request(`http://127.0.0.1:${port}/api/board/state`, { headers: { ...forged(d), cookie: pkCookie } });
    assert.equal(state2.status, 200, state2.text);

    // Owner writes STILL require a passkey assertion even with a valid session cookie!
    const writeBegin = await request(`http://127.0.0.1:${port}/api/owner/begin`, {
      method: 'POST',
      headers: { ...forged(d), cookie: pkCookie },
      body: { ops: [{ op: 'setting', project: 'demo', name: 'share.speech', value: true }] },
    });
    assert.equal(writeBegin.status, 200, writeBegin.text);
    assert.equal(writeBegin.json.sign, 'passkey');

    const writeNoAssert = await request(`http://127.0.0.1:${port}/api/owner/finish`, {
      method: 'POST',
      headers: { ...forged(d), cookie: pkCookie },
      body: { challenge: writeBegin.json.challenge, events: writeBegin.json.events },
    });
    assert.equal(writeNoAssert.status, 401, writeNoAssert.text);
    assert.equal(writeNoAssert.json.problems[0].code, 'passkey-required');

    // Signing the owner write with the passkey succeeds.
    const writeBegin2 = await request(`http://127.0.0.1:${port}/api/owner/begin`, {
      method: 'POST',
      headers: { ...forged(d), cookie: pkCookie },
      body: { ops: [{ op: 'setting', project: 'demo', name: 'share.speech', value: true }] },
    });
    const writeAssertion = auth.assert({ challenge: writeBegin2.json.publicKey.challenge, origin: d.origin, userHandle });
    const writeOk = await request(`http://127.0.0.1:${port}/api/owner/finish`, {
      method: 'POST',
      headers: { ...forged(d), cookie: pkCookie },
      body: { challenge: writeBegin2.json.challenge, events: writeBegin2.json.events, assertion: writeAssertion },
    });
    assert.equal(writeOk.status, 201, writeOk.text);
    assert.equal(d.store.settingsOf('demo')['share.speech'], true);

    // Logout with rotate invalidates old cookie immediately.
    const logout = await request(`http://127.0.0.1:${port}/api/session/logout`, {
      method: 'POST',
      headers: { ...forged(d), cookie: pkCookie },
      body: { rotate: true },
    });
    assert.equal(logout.status, 200, logout.text);
    assert.equal(logout.json.rotated, true);
    assert.notEqual(d.ownerSession, secret1);

    const stale = await request(`http://127.0.0.1:${port}/api/board/state`, { headers: { ...forged(d), cookie: pkCookie } });
    assert.equal(stale.status, 401, stale.text);
  } finally {
    await d?.stop();
  }
});
