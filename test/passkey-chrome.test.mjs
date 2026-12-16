// End to end in headless Chrome with its virtual authenticator over the DevTools protocol: the
// board's origin trades the one-time code for the owner session, enrols a passkey, signs owner
// actions with it, adds a second passkey in another tab with a ticket, and recovers with a code.
// Chrome runs with a throwaway profile and a mock keychain; every tab has a virtual authenticator
// before it loads a page, so no real passkey or Touch ID is used. Skipped when Chrome is not
// installed (CUT0_CHROME names another binary) or CUT0_TEST_CHROME=0.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import crypto from 'node:crypto';
import { startTestDaemon, request, board } from './helpers.mjs';
import { launchChrome, CHROME } from './cdp.mjs';
import { DAEMON } from '../src/store.mjs';

const skip = process.env.CUT0_TEST_CHROME === '0' ? 'CUT0_TEST_CHROME=0' : !fs.existsSync(CHROME) && 'Google Chrome is not installed';

// What the board page does, run inside the page: the session from the one-time code, then begin,
// the browser's WebAuthn call and finish. Never a hook in the page itself.
const FLOWS = `(() => {
  const post = async (path, body) => {
    const r = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json', ...(window.session ? { 'x-cut0-session': window.session } : {}) }, body: JSON.stringify(body) });
    return { status: r.status, body: await r.json() };
  };
  const call = async (fn) => { try { return { cred: (await fn()).toJSON() }; } catch (e) { return { client: e.name + ': ' + e.message }; } };
  window.flows = {
    async session(code) { const r = await post('/api/session', { code }); window.session = r.body.session; return r.status; },
    post,
    async register(grant) {
      const begin = await post('/api/owner/passkey/begin', grant);
      if (begin.status !== 200) return { begin };
      const c = await call(() => navigator.credentials.create({ publicKey: PublicKeyCredential.parseCreationOptionsFromJSON(begin.body.publicKey) }));
      if (!c.cred) return { begin, client: c.client };
      return { begin, cred: c.cred, finish: await post('/api/owner/passkey/finish', { response: c.cred }) };
    },
    async get(options) { return call(() => navigator.credentials.get({ publicKey: PublicKeyCredential.parseRequestOptionsFromJSON(options) })); },
    async sign(ops, tweak = {}) {
      const begin = await post('/api/owner/begin', { ops });
      if (begin.status !== 200) return { begin };
      const body = { challenge: begin.body.challenge, events: begin.body.events };
      if (begin.body.publicKey) {
        const g = await window.flows.get({ ...begin.body.publicKey, timeout: 5000, ...tweak });
        if (!g.cred) return { begin, client: g.client };
        body.assertion = g.cred;
      }
      return { begin, finish: await post('/api/owner/finish', body) };
    },
  };
  return true;
})()`;
const codeOf = (link) => new URL(link).hash.replace(/^#code=/, '');
const speech = (value) => [{ op: 'setting', project: 'demo', name: 'share.speech', value }];

test('passkeys in Chrome with its virtual authenticator', { skip, timeout: 240000 }, async (t) => {
  const d = await startTestDaemon('passkey-chrome', process.env.CUT0_TEST_PORT ? { port: Number(process.env.CUT0_TEST_PORT) } : {});
  d.store.createProject(DAEMON, { id: 'demo', title: 'Demo' });
  const rogue = http.createServer((req, res) => { res.writeHead(200, { 'content-type': 'text/html' }); res.end('<!doctype html><title>another page on localhost</title><p>another page</p>'); });
  await new Promise((r) => rogue.listen(0, '127.0.0.1', r));
  const roguePort = rogue.address().port;
  const chrome = await launchChrome();
  t.diagnostic(`${chrome.version.Browser}; board ${d.origin}; another page http://localhost:${roguePort}`);
  const settingEvents = () => d.store.db.prepare("SELECT count(*) AS n FROM events WHERE kind = 'setting'").get().n;
  const passkeyEvents = () => d.store.db.prepare("SELECT json_extract(payload, '$.action') AS a FROM events WHERE kind = 'passkey' ORDER BY id").all().map((r) => r.a);
  // A tab on the board's origin, holding the owner session it traded the board link's code for.
  const boardTab = async (options) => {
    const tab = await chrome.tab(options);
    await tab.navigate(`${d.origin}/`);
    await tab.evaluate(FLOWS);
    assert.equal(await tab.evaluate(`window.flows.session(${JSON.stringify(codeOf(d.bootstrap))})`), 200);
    return tab;
  };
  const run = (tab, js) => tab.evaluate(`(async () => ${js})()`);
  let codes;
  let first;
  try {
    const owner = await boardTab();

    await t.test('enrol: one passkey on the virtual authenticator, with its fingerprint and recovery codes once', async () => {
      const r = await run(owner, 'window.flows.register({})');
      assert.equal(r.finish?.status, 201, JSON.stringify(r));
      assert.match(r.finish.body.credential.fingerprint, /^[0-9a-f]{4}( [0-9a-f]{4}){7}$/);
      codes = r.finish.body.recovery_codes;
      assert.equal(codes.length, 10);
      const held = await owner.credentials();
      assert.equal(held.length, 1);
      assert.equal(held[0].rpId, 'localhost');
      assert.equal(held[0].isResidentCredential, true);
      first = Buffer.from(held[0].credentialId, 'base64').toString('base64url');
      assert.equal(first, r.finish.body.credential.id);
      assert.deepEqual(passkeyEvents(), ['enrol']);
    });

    await t.test('the session alone is refused once a passkey exists', async () => {
      const n = settingEvents();
      const r = await run(owner, `(async () => {
        const b = await window.flows.post('/api/owner/begin', { ops: ${JSON.stringify(speech(true))} });
        return window.flows.post('/api/owner/finish', { challenge: b.body.challenge, events: b.body.events });
      })()`);
      assert.equal(r.status, 401, JSON.stringify(r));
      assert.equal(r.body.problems[0].code, 'passkey-required');
      assert.equal(settingEvents(), n);
    });

    await t.test('a signed setting: one touch, verified, stored with its assertion', async () => {
      const r = await run(owner, `window.flows.sign(${JSON.stringify(speech(true))})`);
      assert.equal(r.begin.body.sign, 'passkey');
      assert.equal(r.finish?.status, 201, JSON.stringify(r));
      assert.equal(d.store.settingsOf('demo')['share.speech'], true);
      const proof = JSON.parse(d.store.db.prepare('SELECT payload FROM events WHERE id = ?').get(r.finish.body.id).payload).owner.proof;
      assert.deepEqual([proof.type, proof.credentialId], ['passkey', first]);
    });

    await t.test('another localhost port: Chrome signs for rpId localhost, the server refuses the origin', async () => {
      const other = await chrome.tab();
      for (const c of await owner.credentials()) await other.send('WebAuthn.addCredential', { authenticatorId: other.authenticatorId, credential: c });
      await other.navigate(`http://localhost:${roguePort}/`);
      await other.evaluate(FLOWS);
      // An agent that read the key folder starts the action with the session and hands the page the options.
      const begin = (await request(`http://127.0.0.1:${d.port}/api/owner/begin`, { method: 'POST', body: { ops: speech(false) }, headers: board(d) })).json;
      const g = await other.evaluate(`window.flows.get(${JSON.stringify({ ...begin.publicKey, timeout: 5000 })})`);
      assert.ok(g.cred, JSON.stringify(g));
      assert.equal(JSON.parse(Buffer.from(g.cred.response.clientDataJSON, 'base64url')).origin, `http://localhost:${roguePort}`);
      const r = await request(`http://127.0.0.1:${d.port}/api/owner/finish`, { method: 'POST', body: { challenge: begin.challenge, events: begin.events, assertion: g.cred }, headers: board(d) });
      assert.equal(r.status, 401);
      assert.equal(r.json.problems[0].code, 'origin', r.text);
      assert.equal(d.store.settingsOf('demo')['share.speech'], true);
    });

    await t.test('user verification off: Chrome refuses when it is required; asked for without it, the server refuses', async () => {
      await owner.send('WebAuthn.setUserVerified', { authenticatorId: owner.authenticatorId, isUserVerified: false });
      const strict = await run(owner, `window.flows.sign(${JSON.stringify(speech(false))})`);
      assert.match(strict.client ?? '', /NotAllowedError/, JSON.stringify(strict));
      const loose = await run(owner, `window.flows.sign(${JSON.stringify(speech(false))}, { userVerification: 'discouraged' })`);
      assert.equal(loose.finish?.status, 401, JSON.stringify(loose));
      assert.equal(loose.finish.body.problems[0].code, 'user-verified');
      await owner.send('WebAuthn.setUserVerified', { authenticatorId: owner.authenticatorId, isUserVerified: true });
      assert.equal(d.store.settingsOf('demo')['share.speech'], true);
    });

    await t.test('an agent with its own authenticator: no enrolled credential, so nothing it signs is taken', async () => {
      const agent = await boardTab();
      const enrol = await run(agent, 'window.flows.register({})');
      assert.equal(enrol.begin.status, 409, 'a second enrolment needs a ticket');
      const listed = await run(agent, `window.flows.sign(${JSON.stringify(speech(false))})`);
      assert.match(listed.client ?? '', /NotAllowedError/, 'Chrome finds none of the allowed credentials');
      // Its own discoverable credential for localhost, with the owner's user handle.
      const { privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
      const userHandle = (await owner.credentials())[0].userHandle;
      await agent.send('WebAuthn.addCredential', { authenticatorId: agent.authenticatorId, credential: {
        credentialId: crypto.randomBytes(16).toString('base64'), isResidentCredential: true, rpId: 'localhost', userHandle, signCount: 0,
        privateKey: privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64'),
      } });
      const discoverable = await run(agent, `window.flows.sign(${JSON.stringify(speech(false))}, { allowCredentials: [] })`);
      assert.equal(discoverable.finish?.status, 401, JSON.stringify(discoverable));
      assert.equal(discoverable.finish.body.problems[0].code, 'unknown-credential');
      assert.equal(d.store.settingsOf('demo')['share.speech'], true);
    });

    let second;
    await t.test('a second passkey: a ticket signed in the first tab, registered in another with its own authenticator', async () => {
      const pane = await boardTab();
      const auth = await run(owner, `window.flows.sign([{ op: 'passkey', action: 'authorise' }])`);
      assert.equal(auth.finish?.status, 201, JSON.stringify(auth));
      const { ticket } = auth.finish.body.passkey;
      const r = await run(pane, `window.flows.register({ ticket: ${JSON.stringify(ticket)} })`);
      assert.equal(r.finish?.status, 201, JSON.stringify(r));
      assert.equal(r.finish.body.purpose, 'add');
      second = r.finish.body.credential.id;
      assert.equal((await pane.credentials()).length, 1);
      const signed = await run(pane, `window.flows.sign(${JSON.stringify(speech(false))})`);
      assert.equal(signed.finish?.status, 201, JSON.stringify(signed));
      assert.equal(JSON.parse(d.store.db.prepare('SELECT payload FROM events WHERE id = ?').get(signed.finish.body.id).payload).owner.proof.credentialId, second);
      const again = await run(pane, `window.flows.register({ ticket: ${JSON.stringify(ticket)} })`);
      assert.equal(again.begin.status, 401, 'a ticket works once');
      assert.equal((await run(owner, `window.flows.sign(${JSON.stringify(speech(true))})`)).finish?.status, 201);
    });

    await t.test('recovery: a code enrols a passkey on a new authenticator and the earlier passkeys stop working', async () => {
      const fresh = await boardTab();
      const r = await run(fresh, `window.flows.register({ code: ${JSON.stringify(codes[0])} })`);
      assert.equal(r.finish?.status, 201, JSON.stringify(r));
      assert.equal(r.finish.body.purpose, 'recover');
      assert.equal(r.finish.body.recovery_codes.length, 10);
      const old = await run(owner, `window.flows.sign(${JSON.stringify(speech(false))})`);
      assert.match(old.finish?.body?.problems?.[0]?.code ?? old.client ?? '', /unknown-credential|NotAllowedError/, JSON.stringify(old));
      const ok = await run(fresh, `window.flows.sign(${JSON.stringify(speech(false))})`);
      assert.equal(ok.finish?.status, 201, JSON.stringify(ok));
      const reused = await run(fresh, `window.flows.register({ code: ${JSON.stringify(codes[0])} })`);
      assert.equal(reused.begin.status, 401);
      const view = (await request(`http://127.0.0.1:${d.port}/api/board/passkeys`, { headers: board(d) })).json;
      assert.deepEqual(view.passkeys.map((p) => p.how), ['recover']);
      assert.deepEqual(view.removed.map((p) => p.id).sort(), [first, second].sort());
    });

    await t.test('the log: every passkey event, and nothing from a refused attempt', async () => {
      assert.deepEqual(passkeyEvents(), ['enrol', 'authorise', 'add', 'recover']);
      // The settings that were signed: true by the first passkey, false by the second, true by the
      // first again, false by the one enrolled with a recovery code.
      assert.equal(settingEvents(), 4);
      const chain = d.store.verifyChain();
      assert.equal(chain.ok, true);
    });

    await t.test('Chrome tried no connection outside this Mac', () => {
      assert.deepEqual(chrome.outside, []);
    });
  } finally {
    await chrome.close();
    rogue.close();
    await d.stop();
  }
});
