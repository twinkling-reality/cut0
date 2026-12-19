// The owner's passkeys over the daemon's routes, with a software authenticator: enrolment through
// the owner's session only while none exists, the fingerprint and recovery codes shown once, a
// second passkey only with a ticket signed by an enrolled one, recovery with a one-time code, and
// once enrolled, every owner write signed and the session alone refused.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { DatabaseSync } from 'node:sqlite';
import { startTestDaemon, request, board, forged, bearer, mint, ownerPost, tmpDir, ROOT } from './helpers.mjs';
import { softAuthenticator } from './soft-authenticator.mjs';
import { openStore, DAEMON } from '../src/store.mjs';
import { createPasskeys, normaliseSecret, base32, fingerprint, TICKET_TTL_MS, GRANT_ATTEMPTS } from '../src/passkeys.mjs';
import { auditPasskeys } from '../src/passkey-audit.mjs';
import { CHALLENGE_TTL_MS } from '../src/owner/owner.mjs';

const FINGERPRINT = /^[0-9a-f]{4}( [0-9a-f]{4}){7}$/;
const CODE = /^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){5}$/;
let d;
let lane;
before(async () => {
  d = await startTestDaemon('passkeys');
  d.store.createProject(DAEMON, { id: 'demo', title: 'Demo' });
  lane = await mint(d, 'lane-a');
});
after(async () => { await d?.stop(); });

const api = (dd, p, body, headers = board(dd)) => request(`http://127.0.0.1:${dd.port}${p}`, { method: 'POST', body, headers });
const view = async (dd) => (await request(`http://127.0.0.1:${dd.port}/api/board/passkeys`, { headers: board(dd) })).json;
const setting = (dd) => dd.store.settingsOf('demo')['share.speech'];
const users = new Map();
async function enrol(dd, auth, grant = {}, { origin = dd.origin } = {}) {
  const begin = await api(dd, '/api/owner/passkey/begin', grant);
  if (begin.status !== 200) return { begin, finish: begin };
  users.set(auth, begin.json.publicKey.user.id);
  const finish = await api(dd, '/api/owner/passkey/finish', { response: auth.register({ challenge: begin.json.publicKey.challenge, origin }) });
  return { begin, finish };
}
// One owner action signed with `auth`; `twist` changes what is signed or sent.
async function signed(dd, auth, ops, twist = {}) {
  const begin = await api(dd, '/api/owner/begin', { ops });
  if (begin.status !== 200) return { begin, finish: begin };
  const assertion = auth.assert({ challenge: twist.challenge ?? begin.json.publicKey.challenge, origin: twist.origin ?? dd.origin, flags: twist.flags, userHandle: users.get(auth) });
  const body = { challenge: begin.json.challenge, events: twist.events ? twist.events(begin.json.events) : begin.json.events, assertion };
  return { begin, body, finish: await api(dd, '/api/owner/finish', body) };
}
const speech = (value) => [{ op: 'setting', project: 'demo', name: 'share.speech', value }];
const eventCount = (dd) => dd.store.head().id;

test('recovery codes and tickets: 120 bits in Crockford base32, read back whatever the case or dashes', () => {
  assert.equal(base32(Buffer.alloc(15, 0xff)), 'Z'.repeat(24));
  assert.equal(base32(Buffer.from([0, 0, 0, 0, 0])), '00000000');
  assert.equal(normaliseSecret('abcd-efgh-jkmn-pqrs-tvwx-yz01'), 'ABCDEFGHJKMNPQRSTVWXYZ01');
  assert.equal(normaliseSecret('ABCD EFGH JKMN PQRS TVWX YZOI'), 'ABCDEFGHJKMNPQRSTVWXYZ01');
  for (const bad of ['', 'ABCD', 'ABCD-EFGH-JKMN-PQRS-TVWX-YZ0U', 42, null, 'A'.repeat(65)]) assert.equal(normaliseSecret(bad), null, String(bad));
  assert.match(fingerprint({ id: 'x', publicKey: 'y' }), FINGERPRINT);
});

test('before any passkey: owner actions go with the session; the passkey actions refuse', async () => {
  const ok = await ownerPost(d, 'setting', { project: 'demo', name: 'share.speech', value: false });
  assert.equal(ok.status, 201, ok.text);
  const begin = await api(d, '/api/owner/begin', { ops: speech(true) });
  assert.equal(begin.json.sign, 'session');
  assert.equal(begin.json.publicKey, undefined);
  const op = await api(d, '/api/owner/begin', { ops: [{ op: 'passkey', action: 'authorise' }] });
  assert.equal(op.status, 409);
  assert.match(op.json.line, /no passkey is enrolled yet/);
  assert.deepEqual((await view(d)), { enrolled: false, passkeys: [], removed: [], recovery_codes_left: 0 });
});

test('enrolment needs the owner session on the board page: never a lane token or forged browser headers', async () => {
  const p = `http://127.0.0.1:${d.port}/api/owner/passkey/begin`;
  assert.equal((await request(p, { method: 'POST', body: {}, headers: bearer(lane) })).status, 403);
  assert.equal((await request(p, { method: 'POST', body: {}, headers: { ...bearer(lane), host: `localhost:${d.port}`, origin: d.origin, 'sec-fetch-site': 'same-origin' } })).status, 401);
  assert.equal((await request(p, { method: 'POST', body: {}, headers: forged(d) })).status, 401);
  assert.equal((await request(p, { method: 'POST', body: {}, headers: { ...board(d), origin: `http://localhost:${d.port + 1}` } })).status, 403);
  assert.equal((await view(d)).enrolled, false);
});

const A = softAuthenticator();
const B = softAuthenticator({ alg: -257 });
const C = softAuthenticator();
const attacker = softAuthenticator();
let codes;
const fps = {};

test('enrol: the first passkey, its fingerprint and ten recovery codes shown once; the log keeps only hashes', async () => {
  const { begin, finish } = await enrol(d, A);
  assert.equal(begin.status, 200, begin.text);
  const o = begin.json.publicKey;
  assert.equal(begin.json.purpose, 'enrol');
  assert.equal(o.rp.id, 'localhost');
  assert.equal(o.attestation, 'none');
  assert.equal(o.authenticatorSelection.userVerification, 'required');
  assert.deepEqual(o.excludeCredentials, []);
  assert.deepEqual([begin.json.expires_in_s, o.timeout], [300, 300000]);
  assert.equal(finish.status, 201, finish.text);
  assert.equal(finish.json.purpose, 'enrol');
  assert.equal(finish.json.credential.id, A.credentialId);
  assert.match(finish.json.credential.fingerprint, FINGERPRINT);
  fps.A = finish.json.credential.fingerprint;
  codes = finish.json.recovery_codes;
  assert.equal(codes.length, 10);
  for (const c of codes) assert.match(c, CODE);
  assert.equal(new Set(codes).size, 10);
  // Shown once: the board's view has no fingerprint, key or code, and neither has the log.
  const v = await view(d);
  assert.equal(v.enrolled, true);
  assert.deepEqual(v.passkeys.map((x) => [x.id, x.how]), [[A.credentialId, 'enrol']]);
  assert.equal(v.recovery_codes_left, 10);
  const text = JSON.stringify(v);
  assert.ok(!text.includes(finish.json.credential.fingerprint.split(' ')[0]) && !text.includes('publicKey'));
  const ev = d.store.db.prepare("SELECT * FROM events WHERE kind = 'passkey'").get();
  assert.deepEqual([ev.actor, ev.actor_type, ev.class, ev.project], ['owner', 'owner', 'N', null]);
  const raw = d.store.db.prepare('SELECT group_concat(payload) AS all_ FROM events').get().all_;
  for (const c of codes) assert.ok(!raw.includes(c) && !raw.includes(normaliseSecret(c)), 'no recovery code in the log');
  const p = JSON.parse(ev.payload);
  assert.equal(p.action, 'enrol');
  assert.equal(p.recovery.hashes.length, 10);
  assert.equal(p.owner.proof.type, 'registration');
});

test('only while none is enrolled: a second enrolment without a ticket is refused, so is a wrong ticket', async () => {
  const n = eventCount(d);
  const again = await api(d, '/api/owner/passkey/begin', {});
  assert.equal(again.status, 409);
  assert.match(again.json.line, /ticket/);
  const wrong = await api(d, '/api/owner/passkey/begin', { ticket: 'AAAA-AAAA-AAAA-AAAA-AAAA-AAAA' });
  assert.equal(wrong.status, 401);
  assert.equal(eventCount(d), n);
});

test('once enrolled, the session alone is refused: at finish, and in the store itself', async () => {
  const n = eventCount(d);
  const r = await ownerPost(d, 'setting', { project: 'demo', name: 'share.speech', value: true });
  assert.equal(r.status, 401);
  assert.equal(r.json.problems[0].code, 'passkey-required');
  assert.throws(() => d.store.ownerSetting({ project: 'demo', name: 'share.speech', value: true }), /passkey is enrolled/);
  assert.throws(() => d.store.ownerFinish({ challenge: 'x', events: [] }, { type: 'session' }), /challenge/);
  const b = d.store.ownerBegin(speech(true), {});
  assert.throws(() => d.store.ownerFinish({ challenge: b.challenge, events: b.events }, { type: 'session' }), /passkey is enrolled/);
  assert.equal(eventCount(d), n);
  assert.equal(setting(d), false);
});

test('a signed owner action: begin asks for the enrolled passkey, finish verifies it and records the proof', async () => {
  const { begin, finish } = await signed(d, A, speech(true));
  assert.equal(begin.json.sign, 'passkey');
  assert.equal(begin.json.publicKey.rpId, 'localhost');
  assert.equal(begin.json.publicKey.challenge, begin.json.challenge);
  assert.deepEqual(begin.json.publicKey.allowCredentials.map((c) => c.id), [A.credentialId]);
  assert.equal(begin.json.publicKey.userVerification, 'required');
  assert.equal(begin.json.expires_in_s, 300, 'five minutes to answer');
  assert.equal(begin.json.publicKey.timeout, 300000, 'and the browser waits as long');
  assert.equal(finish.status, 201, finish.text);
  assert.equal(setting(d), true);
  const ev = d.store.db.prepare('SELECT payload FROM events WHERE id = ?').get(finish.json.id);
  const proof = JSON.parse(ev.payload).owner.proof;
  assert.deepEqual([proof.type, proof.credentialId, proof.batch.length, proof.index], ['passkey', A.credentialId, 1, 0]);
  assert.ok(proof.assertion.signature && proof.assertion.authenticatorData && proof.assertion.clientDataJSON);
});

test('refused assertions write nothing: replay, other origin, no UV, unknown key, wrong key, altered events', async () => {
  const n = eventCount(d);
  const first = await signed(d, A, speech(false));
  assert.equal(first.finish.status, 201);
  const replay = await api(d, '/api/owner/finish', first.body);
  assert.equal(replay.status, 401, 'replayed');
  const cases = [
    ['another localhost port', A, { origin: `http://localhost:${d.port + 1}` }, 'origin'],
    ['127.0.0.1', A, { origin: `http://127.0.0.1:${d.port}` }, 'origin'],
    ['no user verification', A, { flags: { uv: false } }, 'user-verified'],
    ['no user presence', A, { flags: { up: false } }, 'user-present'],
    ['an authenticator nobody enrolled', attacker, {}, 'unknown-credential'],
  ];
  for (const [name, auth, twist, code] of cases) {
    const { finish } = await signed(d, auth, speech(true), twist);
    assert.equal(finish.status, 401, name);
    assert.equal(finish.json.problems[0].code, code, `${name}: ${finish.text}`);
  }
  // The enrolled id with another key: the signature does not verify with the enrolled public key.
  const forger = softAuthenticator();
  const begin = await api(d, '/api/owner/begin', { ops: speech(true) });
  const a = forger.assert({ challenge: begin.json.publicKey.challenge, origin: d.origin });
  const wrongKey = await api(d, '/api/owner/finish', { challenge: begin.json.challenge, events: begin.json.events, assertion: { ...a, id: A.credentialId, rawId: A.credentialId } });
  assert.equal(wrongKey.json.problems[0].code, 'signature', wrongKey.text);
  const altered = await signed(d, A, speech(true), { events: (evs) => evs.map((e) => ({ ...e, payload: { ...e.payload, value: false } })) });
  assert.equal(altered.finish.status, 409);
  assert.equal(eventCount(d), n + 1);
  assert.equal(setting(d), false);
});

let ticket;
test('a second passkey: a ticket signed with the first, then registered once with it', async () => {
  const auth = await signed(d, A, [{ op: 'passkey', action: 'authorise' }]);
  assert.equal(auth.finish.status, 201, auth.finish.text);
  ticket = auth.finish.json.passkey.ticket;
  assert.match(ticket, CODE);
  const payload = JSON.parse(d.store.db.prepare('SELECT payload FROM events WHERE id = ?').get(auth.finish.json.id).payload);
  assert.equal(payload.action, 'authorise');
  assert.notEqual(payload.ticket, ticket);
  assert.ok(!JSON.stringify(payload).includes(normaliseSecret(ticket)), 'the log keeps the ticket hashed');
  const { begin, finish } = await enrol(d, B, { ticket: ticket.toLowerCase() });
  assert.equal(begin.json.purpose, 'add');
  assert.deepEqual(begin.json.publicKey.excludeCredentials.map((c) => c.id), [A.credentialId]);
  assert.equal(finish.status, 201, finish.text);
  assert.equal(finish.json.purpose, 'add');
  assert.match(finish.json.credential.fingerprint, FINGERPRINT);
  fps.B = finish.json.credential.fingerprint;
  assert.equal(finish.json.recovery_codes, undefined);
  assert.deepEqual((await view(d)).passkeys.map((x) => [x.id, x.how]), [[A.credentialId, 'enrol'], [B.credentialId, 'add']]);
  // Both sign; the ticket works once.
  assert.equal((await signed(d, B, speech(true))).finish.status, 201);
  assert.equal((await signed(d, A, speech(false))).finish.status, 201);
  const reuse = await enrol(d, softAuthenticator(), { ticket });
  assert.equal(reuse.begin.status, 401);
});

test('the authorise request itself needs a touch: with the session alone no ticket is made', async () => {
  const begin = await api(d, '/api/owner/begin', { ops: [{ op: 'passkey', action: 'authorise' }] });
  const r = await api(d, '/api/owner/finish', { challenge: begin.json.challenge, events: begin.json.events });
  assert.equal(r.status, 401);
  assert.equal(r.json.passkey, undefined);
});

test('remove: one passkey taken off with a touch on another, never the last one', async () => {
  const n = await signed(d, A, [{ op: 'passkey', action: 'remove', credential: B.credentialId }]);
  assert.equal(n.finish.status, 201, n.finish.text);
  assert.equal(n.finish.json.passkey.removed, B.credentialId);
  const gone = await signed(d, B, speech(true));
  assert.equal(gone.finish.json.problems[0].code, 'unknown-credential');
  const last = await api(d, '/api/owner/begin', { ops: [{ op: 'passkey', action: 'remove', credential: A.credentialId }] });
  assert.equal(last.status, 409);
  assert.match(last.json.line, /only passkey/);
});

test('new recovery codes: signed, shown once, and the earlier ones stop working', async () => {
  const r = await signed(d, A, [{ op: 'passkey', action: 'codes' }]);
  assert.equal(r.finish.status, 201, r.finish.text);
  const fresh = r.finish.json.passkey.recovery_codes;
  assert.equal(fresh.length, 10);
  assert.equal(fresh.filter((c) => codes.includes(c)).length, 0);
  const old = await api(d, '/api/owner/passkey/begin', { code: codes[0] });
  assert.equal(old.status, 401);
  codes = fresh;
});

test('recovery: a code enrols a new passkey in place of every one before it, once', async () => {
  const wrong = await api(d, '/api/owner/passkey/begin', { code: 'ZZZZ-ZZZZ-ZZZZ-ZZZZ-ZZZZ-ZZZZ' });
  assert.equal(wrong.status, 401);
  const { begin, finish } = await enrol(d, C, { code: codes[3].toLowerCase().replace(/-/g, ' ') });
  assert.equal(begin.json.purpose, 'recover');
  assert.equal(finish.status, 201, finish.text);
  assert.equal(finish.json.purpose, 'recover');
  assert.match(finish.json.line, /every earlier passkey is removed/);
  fps.C = finish.json.credential.fingerprint;
  const fresh = finish.json.recovery_codes;
  assert.equal(fresh.length, 10);
  const v = await view(d);
  assert.deepEqual(v.passkeys.map((x) => [x.id, x.how]), [[C.credentialId, 'recover']]);
  assert.deepEqual(v.removed.map((x) => x.id).sort(), [A.credentialId, B.credentialId].sort());
  assert.equal((await signed(d, A, speech(true))).finish.json.problems[0].code, 'unknown-credential');
  assert.equal((await signed(d, C, speech(true))).finish.status, 201);
  for (const c of [codes[3], codes[4]]) assert.equal((await api(d, '/api/owner/passkey/begin', { code: c })).status, 401, 'the used code, and its set, are void');
  const ev = JSON.parse(d.store.db.prepare("SELECT payload FROM events WHERE kind = 'passkey' ORDER BY id DESC LIMIT 1").get().payload);
  assert.equal(ev.action, 'recover');
  assert.deepEqual(ev.replaces, [A.credentialId]);
  codes = fresh;
});

test('a lane can never change an owner setting, nor enrol, add or remove a passkey', async () => {
  const before = setting(d);
  const n = eventCount(d);
  const tries = [
    ['/api/owner/begin', { ops: speech(!before) }],
    ['/api/owner/finish', { challenge: 'x', events: [] }],
    ['/api/owner/passkey/begin', {}],
    ['/api/owner/passkey/begin', { code: codes[0] }],
    ['/api/owner/passkey/finish', { response: {} }],
    ['/api/owner/setting', { project: 'demo', name: 'share.speech', value: !before }],
  ];
  // Neither a lane nor the lead, whose token can relay the owner's words but never a setting.
  for (const token of [lane, d.leadToken]) {
    for (const [p, body] of tries) {
      const r = await api(d, p, body, bearer(token));
      assert.equal(r.status, 403, p);
    }
    for (const name of ['setting', 'owner_setting', 'passkey', 'relay']) {
      const r = await request(`${d.api}/api/tools/${name}`, { method: 'POST', body: { project: 'demo', name: 'share.speech', value: !before, post: 'p1', text: 'share.speech on' }, headers: bearer(token) });
      assert.ok(r.status >= 400, `${name}: ${r.status}`);
    }
  }
  // A process with the database open, writing as a lane: the database refuses.
  const raw = (kind, actor, type) => d.store.db.prepare(`INSERT INTO events (time, schema, kind, project, actor, actor_type, derived_from, class, payload, prev, hash)
    VALUES ('t', 1, ?, 'demo', ?, ?, '[]', 'D', '{"action":"enrol"}', 'x', 'y')`).run(kind, actor, type);
  for (const kind of ['passkey', 'setting']) {
    assert.throws(() => raw(kind, 'lane-a', 'agent'), /may not write|only the owner/, kind);
    assert.throws(() => raw(kind, 'cut0.daemon', 'daemon'), /may not write|only the owner/, kind);
    assert.throws(() => raw(kind, 'owner', 'agent'), /only the owner|may not write/, kind);
  }
  assert.throws(() => d.store.ownerPasskey({ action: 'enrol' }, { type: 'session' }), /registration/);
  assert.equal(eventCount(d), n);
  assert.equal(setting(d), before);
});

test('verify later: every owner event against the passkeys in the log, and the passkeys against the pins', async () => {
  const all = auditPasskeys(d.store.db, { pins: [fps.A, fps.B.toUpperCase(), fps.C.replace(/ /g, '')] });
  assert.equal(all.ok, true, JSON.stringify(all.problems));
  assert.deepEqual(all.credentials.map((c) => [c.how, c.active, c.pinned]), [['enrol', false, true], ['add', false, true], ['recover', true, true]]);
  assert.equal(all.before_enrolment, 1);
  assert.equal(all.signed, 8, 'two settings by A, the ticket, one each by B and A, the removal, new codes, one by C');
  const none = auditPasskeys(d.store.db);
  assert.equal(none.ok, true);
  assert.ok(none.credentials.every((c) => c.pinned === null));
  const some = auditPasskeys(d.store.db, { pins: [fps.A] });
  assert.equal(some.ok, false);
  assert.deepEqual(some.credentials.map((c) => c.pinned), [true, false, false]);
  // The command line: the database alone, read only; never a fingerprint in what it prints.
  const cli = (...pins) => promisify(execFile)(process.execPath, [path.join(ROOT, 'bin', 'cut0.mjs'), 'passkeys', 'verify', '--data', d.dataDir, ...pins.flatMap((x) => ['--pin', x])]).then((r) => ({ code: 0, out: r.stdout }), (e) => ({ code: e.code, out: e.stdout }));
  const good = await cli(fps.A, fps.B, fps.C);
  assert.equal(good.code, 0, good.out);
  assert.match(good.out, /Passkeys in the log: 3, 1 enrolled now/);
  assert.match(good.out, /No problems found/);
  for (const f of Object.values(fps)) assert.ok(!good.out.includes(f) && !good.out.includes(f.split(' ')[1]), 'no fingerprint printed');
  const short = await cli(fps.C);
  assert.equal(short.code, 2);
  assert.match(short.out, /NOT PINNED/);
});

test('after a restart the passkeys come back from the log: the session alone is still refused', async () => {
  const dataDir = d.dataDir;
  await d.stop();
  d = await startTestDaemon('passkeys', { dataDir });
  const v = await view(d);
  assert.deepEqual(v.passkeys.map((x) => x.id), [C.credentialId]);
  assert.equal(v.recovery_codes_left, 10);
  assert.equal((await ownerPost(d, 'setting', { project: 'demo', name: 'share.speech', value: false })).status, 401);
  const ok = await signed(d, C, speech(false));
  assert.equal(ok.finish.status, 201, ok.finish.text);
  // The counter read back from the log: an assertion with an old count is refused.
  const begin = await api(d, '/api/owner/begin', { ops: speech(true) });
  const stale = C.assert({ challenge: begin.json.publicKey.challenge, origin: d.origin, count: 1 });
  const r = await api(d, '/api/owner/finish', { challenge: begin.json.challenge, events: begin.json.events, assertion: stale });
  assert.equal(r.json.problems[0].code, 'counter', r.text);
});

// The module on its own, with a clock the test moves.
function offline(name) {
  const clock = { t: Date.parse('2026-12-14T12:00:00Z') };
  const store = openStore(path.join(tmpDir(name), 'cut0.db'), { now: () => clock.t });
  store.createProject(DAEMON, { id: 'demo', title: 'Demo' });
  const origin = 'http://localhost:4769';
  const pk = createPasskeys({ store, origin, now: () => clock.t });
  const auth = softAuthenticator();
  const b = pk.route('begin', {}, {}).body;
  const enrolled = pk.route('finish', { response: auth.register({ challenge: b.publicKey.challenge, origin }) }).body;
  const sign = (ops) => {
    const begun = pk.begun(store.ownerBegin(ops, {}));
    const written = store.ownerFinish({ challenge: begun.challenge, events: begun.events }, pk.proof({ assertion: auth.assert({ challenge: begun.publicKey.challenge, origin }) }));
    return pk.written(written);
  };
  return { store, pk, clock, origin, auth, sign, codes: enrolled.recovery_codes };
}

test('sign-ins begun are counted: so many a minute, then none until it has passed, and one begun in time still finishes', () => {
  const o = offline('passkey-signins');
  const first = o.pk.signInBegin();
  let more = 0;
  assert.throws(() => { for (; more < 1000; more++) o.pk.signInBegin(); }, (e) => e.status === 429 && /too many passkey sign-ins were begun in the last minute/.test(e.message) && /board-link/.test(e.message));
  assert.ok(more >= 10 && more < 60, `${more} more were begun`);
  // The owner's own, begun before another program used up the minute.
  assert.equal(o.pk.signInFinish({ assertion: o.auth.assert({ challenge: first.publicKey.challenge, origin: o.origin }) }).ok, true);
  o.clock.t += 59_000;
  assert.throws(() => o.pk.signInBegin(), (e) => e.status === 429);
  o.clock.t += 1_000;
  assert.ok(o.pk.signInBegin().challenge);
  o.store.close();
});

test('two enrolments begun at once: the first to finish enrols, the other is refused', () => {
  const store = openStore(path.join(tmpDir('passkey-race'), 'cut0.db'));
  const origin = 'http://localhost:4769';
  const pk = createPasskeys({ store, origin });
  const [x, y] = [softAuthenticator(), softAuthenticator()];
  const bx = pk.route('begin', {}, {}).body;
  const by = pk.route('begin', {}, {}).body;
  assert.equal(pk.route('finish', { response: y.register({ challenge: by.publicKey.challenge, origin }) }).status, 201);
  assert.throws(() => pk.route('finish', { response: x.register({ challenge: bx.publicKey.challenge, origin }) }), /enrolled since this began/);
  assert.deepEqual(pk.view().passkeys.map((c) => c.id), [y.credentialId]);
  store.close();
});

test('verify later finds an event edited, a batch cut short, and an unsigned owner event, in a copy of the log', () => {
  const o = offline('passkey-audit');
  o.sign([{ op: 'setting', project: 'demo', name: 'share.speech', value: true }, { op: 'setting', project: 'demo', name: 'share.private', value: true }]);
  o.sign([{ op: 'setting', project: 'demo', name: 'share.speech', value: false }]);
  assert.equal(auditPasskeys(o.store.db).ok, true);
  const copy = path.join(tmpDir('passkey-audit-copy'), 'copy.db');
  o.store.db.exec(`VACUUM INTO '${copy}'`);
  const db = new DatabaseSync(copy);
  // Someone with the file and no passkey: the triggers dropped, the rows changed.
  for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger'").all()) db.exec(`DROP TRIGGER ${name}`);
  const rows = db.prepare("SELECT id, payload FROM events WHERE kind = 'setting' ORDER BY id").all();
  const edited = JSON.parse(rows[2].payload);
  edited.value = true;
  db.prepare('UPDATE events SET payload = ? WHERE id = ?').run(JSON.stringify(edited), rows[2].id);
  db.prepare('DELETE FROM events WHERE id = ?').run(rows[1].id);
  const forged = JSON.parse(rows[2].payload);
  forged.owner = { proof: { type: 'session' } };
  db.prepare(`INSERT INTO events (time, schema, kind, project, actor, actor_type, derived_from, class, payload, prev, hash)
    VALUES (?, 1, 'setting', 'demo', 'owner', 'owner', '[]', 'D', ?, 'x', 'y')`).run(new Date().toISOString(), JSON.stringify(forged));
  const r = auditPasskeys(db);
  db.close();
  assert.equal(r.ok, false);
  const whys = r.problems.map((p) => p.why).join('\n');
  assert.match(whys, /differs from the one that was signed/);
  assert.match(whys, /1 of the 2 events signed together are missing/);
  assert.match(whys, /proof "session" after a passkey was enrolled/);
  fs.rmSync(copy, { force: true });
  o.store.close();
});

test('challenges last five minutes, owner and registration alike; a ticket lasts ten', () => {
  assert.equal(CHALLENGE_TTL_MS, 5 * 60 * 1000);
  const o = offline('passkey-clock');
  const speechTo = (value) => [{ op: 'setting', project: 'demo', name: 'share.speech', value }];
  // An owner challenge: answered at 4 min 59 s it is written; at 5 min 1 s it has expired.
  const answer = (after, value) => {
    const begun = o.pk.begun(o.store.ownerBegin(speechTo(value), {}));
    assert.equal(begun.expires_in_s, 300);
    const assertion = o.auth.assert({ challenge: begun.publicKey.challenge, origin: o.origin });
    o.clock.t += after;
    return () => o.store.ownerFinish({ challenge: begun.challenge, events: begun.events }, o.pk.proof({ assertion }));
  };
  assert.equal(answer(299000, true)().length, 1);
  assert.equal(o.store.settingsOf('demo')['share.speech'], true);
  assert.throws(answer(301000, false), /expired/);
  assert.equal(o.store.settingsOf('demo')['share.speech'], true);
  // A registration challenge, with a ticket: the same five minutes.
  const register = (after) => {
    const { ticket } = o.sign([{ op: 'passkey', action: 'authorise' }]).passkey;
    const b = o.pk.route('begin', { ticket }, {}).body;
    assert.equal(b.expires_in_s, 300);
    o.clock.t += after;
    return () => o.pk.route('finish', { response: softAuthenticator().register({ challenge: b.publicKey.challenge, origin: o.origin }) });
  };
  assert.throws(register(301000), /expired/);
  assert.equal(register(299000)().status, 201);
  // The ticket itself: ten minutes from when it was signed.
  const { ticket } = o.sign([{ op: 'passkey', action: 'authorise' }]).passkey;
  o.clock.t += TICKET_TTL_MS + 1000;
  assert.throws(() => o.pk.route('begin', { ticket }, {}), /wrong, used or expired/);
  o.store.close();
});

test(`wrong tickets and codes are limited: after ${GRANT_ATTEMPTS}, none is taken until a restart`, () => {
  const o = offline('passkey-limit');
  for (let i = 0; i < GRANT_ATTEMPTS; i++) assert.throws(() => o.pk.route('begin', { code: `${String(i).padStart(4, '0')}-0000-0000-0000-0000-0000` }, {}), (e) => e.status === 401);
  assert.throws(() => o.pk.route('begin', { code: o.codes[0] }, {}), (e) => e.status === 429);
  const again = createPasskeys({ store: o.store, origin: o.origin, now: () => o.clock.t });
  assert.equal(again.route('begin', { code: o.codes[0] }, {}).body.purpose, 'recover');
  o.store.close();
});
