// The owner's passkeys: WebAuthn with rpId localhost, bound to the board's exact origin. They live
// in the event log as owner events of kind "passkey", read from the log at every start like tokens
// and settings, never from a file beside it. Each event's payload says what it did:
//
//   enrol      the first passkey: through the owner's session, and only while none is enrolled
//   authorise  a touch on an enrolled passkey that lets one more be added: a one-time ticket
//   add        a further passkey, registered with that ticket (for example in another browser)
//   codes      a new set of recovery codes, replacing the set before it
//   recover    a passkey registered with a recovery code: it replaces every enrolled passkey
//   remove     an enrolled passkey taken off (never the last one)
//
// enrol, add and recover carry the registration as their proof; authorise, codes and remove are
// owner actions like any other, signed with an enrolled passkey through begin and finish. Once a
// passkey is enrolled, every owner write needs an assertion from one over the owner challenge
// (store.ownerBegin), and the session alone is refused. A credential's fingerprint and the
// recovery codes are in one reply only; the log keeps the codes as salted SHA-256 hashes.
import crypto from 'node:crypto';
import { Refusal } from './refusal.mjs';
import { requestMeta, SESSION_KINDS } from './store.mjs';
import { relyingParty, WebAuthnError } from './owner/webauthn.mjs';
import { challengeStore, challengeFromClientData, CHALLENGE_TTL_MS } from './owner/owner.mjs';
import { b64u, fromB64u, sha256, sha256hex, canonicalJSON } from './owner/util.mjs';

export const PASSKEY_DOMAIN = 'cut0.passkey.v1';
export const RECOVERY_COUNT = 10;
// 120 bits from the system's random generator: above the 112 bits for which NIST SP 800-63B-4
// (3.1.2.2) allows a plain approved hash; each set is salted all the same.
const SECRET_BYTES = 15;
export const TICKET_TTL_MS = 10 * 60 * 1000;
// Wrong tickets or recovery codes allowed in one run of the daemon before all are refused.
export const GRANT_ATTEMPTS = 10;
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

// Crockford base32, upper case, in groups of four: 24 characters for 120 bits.
export function base32(bytes) {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const b of bytes) {
    value = ((value << 8) | b) & 0xffff;
    bits += 8;
    while (bits >= 5) { bits -= 5; out += ALPHABET[(value >> bits) & 31]; }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
}
const grouped = (s) => s.match(/.{1,4}/g).join('-');
// What the owner typed, as the code it was printed as: case, spaces and dashes do not matter, and
// O, I and L read as 0, 1 and 1. Null when it cannot be one.
export function normaliseSecret(text) {
  if (typeof text !== 'string' || text.length > 64) return null;
  const s = text.toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  return s.length === 24 && [...s].every((c) => ALPHABET.includes(c)) ? s : null;
}
const newSecret = () => base32(crypto.randomBytes(SECRET_BYTES));
export const ticketHash = (t) => sha256hex(`${PASSKEY_DOMAIN}\nticket\n${t}`);
export const codeHash = (salt, c) => sha256hex(`${PASSKEY_DOMAIN}\nrecovery\n${salt}\n${c}`);

// A short fingerprint of a credential, for the owner to keep: SHA-256 over its id and public key,
// the first 128 bits in eight groups of four hex digits.
export function fingerprint({ id, publicKey }) {
  return sha256hex(`${PASSKEY_DOMAIN}\nfingerprint\n${id}\n${publicKey}`).slice(0, 32).match(/.{4}/g).join(' ');
}

// A new set of recovery codes: the codes to show once, and what the log keeps.
export function newRecoveryCodes(count = RECOVERY_COUNT) {
  const salt = b64u(crypto.randomBytes(16));
  const plain = Array.from({ length: count }, newSecret);
  return { plain: plain.map(grouped), record: { set: b64u(crypto.randomBytes(9)), salt, hashes: plain.map((c) => codeHash(salt, c)) } };
}

// The registration challenge: what it is for, the log head, a nonce, the owner's user handle and
// the ticket or recovery code (by hash) that allowed it.
export function registrationChallenge({ purpose, head, nonce, user, grant }) {
  return sha256(`${PASSKEY_DOMAIN}\n${purpose}\n${head}\n${nonce}\n${canonicalJSON({ user, grant: grant ?? null })}`);
}

// Events the session alone signs (store.mjs checks each one again as it writes it).
const sessionOnly = (events) => Array.isArray(events) && events.length > 0 && events.every((e) => SESSION_KINDS.includes(e?.kind));
const credentialOf = (r) => ({ id: r.id, publicKey: r.publicKey, alg: r.alg, aaguid: r.aaguid, backupEligible: r.backupEligible, backupState: r.backupState, transports: r.transports, signCount: r.signCount });

// A WebAuthn refusal as the daemon answers it: 401, with the check that failed and the spec step.
function refusalOf(e, field) {
  if (e instanceof Refusal) return e;
  if (e instanceof WebAuthnError) return new Refusal({ field, code: e.code, step: e.step, fix: `${e.message} (WebAuthn ${e.step}).` }, e.code === 'malformed' ? 400 : 401);
  if (e instanceof TypeError) return new Refusal({ field, code: 'malformed', fix: `${e.message}.` }, 400);
  return e;
}

// The passkey state as the log says, from the owner's events in order.
export function emptyState() {
  return { user: null, credentials: new Map(), recovery: null, tickets: new Map() };
}
export function applyOwnerEvent(st, ev) {
  const p = typeof ev.payload === 'string' ? JSON.parse(ev.payload) : ev.payload;
  const proof = p?.owner?.proof;
  if (ev.kind === 'passkey') {
    const add = (how) => st.credentials.set(p.credential.id, {
      ...p.credential, signCount: p.credential.signCount ?? 0, how, event: ev.id, added: ev.time, lastUsed: null, active: true, removed: null,
    });
    const codes = (rec) => { st.recovery = rec ? { ...rec, used: new Set(), event: ev.id } : null; };
    switch (p.action) {
      case 'enrol': st.user = p.user; add('enrol'); codes(p.recovery); break;
      case 'authorise': st.tickets.set(p.ticket, { event: ev.id, expires: Date.parse(p.expires), used: null }); break;
      case 'add': {
        const t = st.tickets.get(p.ticket);
        if (t) t.used = ev.id;
        add('add');
        break;
      }
      case 'codes': codes(p.recovery); break;
      case 'recover':
        if (st.recovery?.set === p.code?.set) st.recovery.used.add(p.code.index);
        for (const c of st.credentials.values()) if (c.active) { c.active = false; c.removed = ev.id; }
        add('recover');
        codes(p.recovery);
        break;
      case 'remove': {
        const c = st.credentials.get(p.credential);
        if (c) { c.active = false; c.removed = ev.id; }
        break;
      }
      default: break;
    }
  }
  // Every assertion moves its credential's counter; the log keeps the authenticator data.
  if (proof?.type === 'passkey' && proof.credentialId && proof.assertion?.authenticatorData) {
    const c = st.credentials.get(proof.credentialId);
    try {
      const ad = fromB64u(proof.assertion.authenticatorData, 'authenticatorData');
      if (c && ad.length >= 37) { c.signCount = Math.max(c.signCount, ad.readUInt32BE(33)); c.lastUsed = ev.time; }
    } catch { /* checked when it was written */ }
  }
  return st;
}

export function createPasskeys({ store, origin, now = () => Date.now(), ttlMs = CHALLENGE_TTL_MS, ticketTtlMs = TICKET_TTL_MS }) {
  const rp = relyingParty({ rpId: 'localhost', rpName: 'cut0', origins: [origin], timeout: ttlMs });
  const pending = challengeStore({ ttlMs, now });
  // Tickets and codes made at begin, shown once when the signed action is written.
  const secrets = new Map();
  let failures = 0;
  const signInAttempts = [];
  const SIGNIN_WINDOW_MS = 60 * 1000;
  const SIGNIN_MAX_PER_MIN = 30;
  // Sign-ins begun in the last minute: a begin needs no session, and each is kept until it expires.
  const signInsBegun = [];
  const st = emptyState();
  const readEvent = store.db.prepare('SELECT id, time, kind, payload FROM events WHERE id = ?');
  if (!store.hasPasskey || store.hasPasskey()) {
    for (const ev of store.db.prepare("SELECT id, time, kind, payload FROM events WHERE actor_type = 'owner' ORDER BY id").iterate()) applyOwnerEvent(st, ev);
  }

  const active = () => [...st.credentials.values()].filter((c) => c.active);
  const enrolled = () => active().length > 0;
  const iso = () => new Date(now()).toISOString();
  const user = (id) => ({ id: fromB64u(id), name: 'owner', displayName: 'cut0 owner' });
  const sweep = () => { const t = now(); for (const [k, v] of secrets) if (v.expires <= t) secrets.delete(k); };
  const refuse = (field, fix, status = 409) => new Refusal({ field, fix }, status);
  const counted = () => {
    if (failures >= GRANT_ATTEMPTS) throw refuse('grant', `${GRANT_ATTEMPTS} wrong tickets or recovery codes since cut0 started: no more are taken until it is restarted.`, 429);
  };
  const wrong = (field, fix) => { failures++; return refuse(field, fix, 401); };

  // The signed owner action "passkey": authorise, codes or remove. Built at begin, like any other.
  store.ownerOp('passkey', (input, request) => {
    if (!enrolled()) throw refuse('op', 'no passkey is enrolled yet: enrol the first one with POST /api/owner/passkey/begin, then finish.');
    const base = { kind: 'passkey', project: null, ref: null, about: null, class: 'N' };
    const meta = requestMeta(request);
    sweep();
    const keep = now() + ttlMs + 5000;
    switch (input?.action) {
      case 'authorise': {
        const ticket = newSecret();
        const hash = ticketHash(ticket);
        secrets.set(`ticket:${hash}`, { value: grouped(ticket), expires: keep });
        return { ...base, payload: { action: 'authorise', ticket: hash, expires: new Date(now() + ticketTtlMs).toISOString(), request: meta } };
      }
      case 'codes': {
        const c = newRecoveryCodes();
        secrets.set(`codes:${c.record.set}`, { value: c.plain, expires: keep });
        return { ...base, payload: { action: 'codes', recovery: c.record, request: meta } };
      }
      case 'remove': {
        const c = st.credentials.get(input.credential);
        if (!c?.active) throw refuse('credential', `no enrolled passkey ${JSON.stringify(input.credential)}: GET /api/board/passkeys lists them.`, 404);
        if (active().length < 2) throw refuse('credential', 'this is the only passkey: add another first, or replace it with a recovery code.');
        return { ...base, payload: { action: 'remove', credential: c.id, request: meta } };
      }
      default: throw refuse('action', 'action is authorise (a ticket to add one more passkey), codes (new recovery codes) or remove.', 422);
    }
  });

  // ---------- registration: the first passkey, one more with a ticket, or one with a recovery code ----------

  function registerBegin(body = {}, request) {
    let purpose = 'enrol';
    let grant = null;
    let secret = null;
    if (enrolled()) {
      if (body.ticket === undefined && body.code === undefined) {
        throw refuse('ticket', 'a passkey is enrolled already. To add one more, sign op passkey, action authorise with it (begin, then finish) and send the ticket it gives; if every passkey is lost, send a recovery code as code.');
      }
      counted();
      if (body.ticket !== undefined) {
        secret = normaliseSecret(body.ticket);
        const t = secret && st.tickets.get(ticketHash(secret));
        if (!t || t.used || t.expires <= now()) throw wrong('ticket', 'that ticket is wrong, used or expired: sign a new one with an enrolled passkey.');
        purpose = 'add';
        grant = { ticket: ticketHash(secret) };
      } else {
        secret = normaliseSecret(body.code);
        const rec = st.recovery;
        const index = secret && rec ? rec.hashes.findIndex((h) => crypto.timingSafeEqual(Buffer.from(h), Buffer.from(codeHash(rec.salt, secret)))) : -1;
        if (index < 0 || rec.used.has(index)) throw wrong('code', 'that recovery code is wrong or was used. Codes are 24 letters and digits, from the newest set only.');
        purpose = 'recover';
        grant = { set: rec.set, index };
      }
    }
    const userId = st.user ?? b64u(crypto.randomBytes(16));
    const head = store.head().hash;
    const nonce = b64u(crypto.randomBytes(16));
    const challenge = registrationChallenge({ purpose, head, nonce, user: userId, grant });
    const key = pending.issue({ purpose: 'register', kind: purpose, challenge, head, nonce, userId, grant, secret, request });
    // A recovery may run on the authenticator that held a lost passkey: nothing is excluded.
    const exclude = purpose === 'recover' ? [] : active().map((c) => c.id);
    return { purpose, challenge: key, publicKey: rp.registrationOptions({ challenge, user: user(userId), exclude }), expires_in_s: Math.round(ttlMs / 1000) };
  }

  function registerFinish(body = {}) {
    const response = body.response;
    let entry;
    try { entry = pending.take(challengeFromClientData(response)); } catch (e) { throw refusalOf(e, 'response'); }
    if (entry.purpose !== 'register') throw refuse('response', 'that challenge was not issued for a registration: begin again.', 401);
    // What allowed the registration must still hold: another may have been written since begin.
    if (entry.kind === 'enrol' && enrolled()) throw refuse('response', 'a passkey was enrolled since this began: add one more with a ticket from it.');
    const t = entry.kind === 'add' ? st.tickets.get(entry.grant.ticket) : null;
    if (entry.kind === 'add' && (!t || t.used || t.expires <= now())) throw refuse('ticket', 'that ticket was used or expired since this began: sign a new one.', 401);
    if (entry.kind === 'recover' && (st.recovery?.set !== entry.grant.set || st.recovery.used.has(entry.grant.index))) throw refuse('code', 'that recovery code was used or replaced since this began.', 401);
    let record;
    try { record = rp.verifyRegistration({ response, expectedChallenge: entry.challenge, isRegistered: (id) => st.credentials.has(id) }); } catch (e) { throw refusalOf(e, 'response'); }
    const credential = credentialOf(record);
    const codes = entry.kind === 'add' ? null : newRecoveryCodes();
    const payload = {
      action: entry.kind, credential,
      ...(entry.kind === 'enrol' ? { user: entry.userId } : {}),
      ...(entry.kind === 'add' ? { ticket: entry.grant.ticket, authorised: t.event } : {}),
      ...(entry.kind === 'recover' ? { code: entry.grant, replaces: active().map((c) => c.id) } : {}),
      ...(codes ? { recovery: codes.record } : {}),
      request: requestMeta(entry.request),
    };
    // The proof is the registration itself, with what allowed it: the ticket or code, now used.
    const proof = {
      type: 'registration', v: 1, purpose: entry.kind, head: entry.head, nonce: entry.nonce, user: entry.userId, grant: entry.grant,
      ...(entry.secret ? { secret: entry.secret } : {}),
      response: { clientDataJSON: response.response.clientDataJSON, attestationObject: response.response.attestationObject },
    };
    const written = store.ownerPasskey(payload, proof);
    applyOwnerEvent(st, readEvent.get(written.id));
    const line = {
      enrol: 'Passkey enrolled. Keep its fingerprint and the recovery codes somewhere safe, such as a password manager: they are shown this once. From now on every owner action is signed with a passkey.',
      add: 'Passkey added. Keep its fingerprint: it is shown this once.',
      recover: 'Passkey enrolled with a recovery code; every earlier passkey is removed and the earlier codes no longer work. Keep the fingerprint and the new codes: they are shown this once.',
    }[entry.kind];
    return { id: written.id, time: written.time, purpose: entry.kind, credential: { id: record.id, fingerprint: fingerprint(credential) }, ...(codes ? { recovery_codes: codes.plain } : {}), line };
  }

  function signInBegin() {
    if (!enrolled()) {
      throw refuse('passkey', 'no passkey is enrolled yet: open the board from the link cut0 printed (cut0 board-link).', 409);
    }
    const t = now();
    while (signInAttempts.length && t - signInAttempts[0] >= SIGNIN_WINDOW_MS) signInAttempts.shift();
    if (signInAttempts.length >= SIGNIN_MAX_PER_MIN) {
      throw refuse('passkey', 'too many passkey sign-in attempts in the last minute: try again shortly.', 429);
    }
    while (signInsBegun.length && t - signInsBegun[0] >= SIGNIN_WINDOW_MS) signInsBegun.shift();
    if (signInsBegun.length >= SIGNIN_MAX_PER_MIN) {
      throw refuse('passkey', 'too many passkey sign-ins were begun in the last minute: try again in a minute, or open the board from the link node bin/cut0.mjs board-link prints.', 429);
    }
    signInsBegun.push(t);
    const bytes = crypto.randomBytes(32);
    const key = pending.issue({ purpose: 'signin', challenge: bytes });
    return {
      challenge: key,
      publicKey: rp.assertionOptions({ challenge: bytes, allow: active() }),
      expires_in_s: Math.round(ttlMs / 1000),
    };
  }

  function signInFinish(body = {}) {
    if (!enrolled()) {
      throw refuse('passkey', 'no passkey is enrolled yet: open the board from the link cut0 printed (cut0 board-link).', 409);
    }
    const t = now();
    while (signInAttempts.length && t - signInAttempts[0] >= SIGNIN_WINDOW_MS) signInAttempts.shift();
    if (signInAttempts.length >= SIGNIN_MAX_PER_MIN) {
      throw refuse('passkey', 'too many passkey sign-in attempts in the last minute: try again shortly.', 429);
    }
    const response = body?.assertion ?? body?.response;
    if (!response || typeof response !== 'object') {
      signInAttempts.push(t);
      throw refuse('assertion', 'send the passkey assertion from navigator.credentials.get as assertion.', 400);
    }
    let entry;
    try { entry = pending.take(challengeFromClientData(response)); } catch (e) { signInAttempts.push(t); throw refusalOf(e, 'assertion'); }
    if (entry.purpose !== 'signin') {
      signInAttempts.push(t);
      throw refuse('assertion', 'that challenge was not issued for sign-in: begin again.', 401);
    }
    try {
      const id = response.rawId ?? response.id;
      const c = typeof id === 'string' ? st.credentials.get(id) : null;
      const credential = c?.active ? c : null;
      const r = rp.verifyAssertion({ response, expectedChallenge: entry.challenge, credential, allow: active().map((x) => x.id), userHandle: st.user });
      credential.signCount = r.signCount;
      credential.backupState = r.backupState;
      credential.lastUsed = iso();
      return { ok: true, credential: r.id };
    } catch (e) {
      signInAttempts.push(t);
      throw refusalOf(e, 'assertion');
    }
  }

  return {
    rp,
    enrolled,
    state: st,
    signInBegin,
    signInFinish,

    // The begin reply of an owner action, with the assertion request when a passkey is enrolled.
    begun(out) {
      if (!enrolled() || sessionOnly(out.events)) return { ...out, sign: 'session' };
      return { ...out, sign: 'passkey', publicKey: rp.assertionOptions({ challenge: fromB64u(out.challenge), allow: active() }) };
    },

    // What store.ownerFinish writes as each event's proof. Once a passkey is enrolled, an assertion
    // over the challenge from begin, by an enrolled passkey, or nothing is written.
    proof(body = {}) {
      if (!enrolled() || sessionOnly(body.events)) return { type: 'session' };
      const response = body.assertion;
      if (!response || typeof response !== 'object') {
        throw new Refusal({ field: 'assertion', code: 'passkey-required', fix: 'a passkey is enrolled: sign the challenge from begin with it (navigator.credentials.get with publicKey) and send the result as assertion. The session alone is refused.' }, 401);
      }
      return {
        type: 'passkey',
        verify(entry) {
          try {
            const id = response.rawId ?? response.id;
            const c = typeof id === 'string' ? st.credentials.get(id) : null;
            const credential = c?.active ? c : null;
            const r = rp.verifyAssertion({ response, expectedChallenge: entry.challenge, credential, allow: active().map((x) => x.id), userHandle: st.user });
            credential.signCount = r.signCount;
            credential.backupState = r.backupState;
            credential.lastUsed = iso();
            const a = response.response;
            return { credentialId: r.id, assertion: { clientDataJSON: a.clientDataJSON, authenticatorData: a.authenticatorData, signature: a.signature, ...(a.userHandle ? { userHandle: a.userHandle } : {}) } };
          } catch (e) { throw refusalOf(e, 'assertion'); }
        },
      };
    },

    // After an owner action is written: apply its passkey events, and give the ticket or the
    // recovery codes it made, this once.
    written(list) {
      const out = {};
      for (const w of list) {
        const ev = readEvent.get(w.id);
        if (!ev || ev.kind !== 'passkey') continue;
        applyOwnerEvent(st, ev);
        const p = JSON.parse(ev.payload);
        if (p.action === 'authorise') {
          const s = secrets.get(`ticket:${p.ticket}`);
          secrets.delete(`ticket:${p.ticket}`);
          if (s) out.passkey = { ticket: s.value, expires: p.expires, line: `Add the other passkey within ${Math.round(ticketTtlMs / 60000)} minutes: open the board there, then POST /api/owner/passkey/begin with this ticket. It works once and is shown this once.` };
        } else if (p.action === 'codes') {
          const s = secrets.get(`codes:${p.recovery.set}`);
          secrets.delete(`codes:${p.recovery.set}`);
          if (s) out.passkey = { recovery_codes: s.value, line: 'New recovery codes; the earlier ones no longer work. They are shown this once.' };
        } else if (p.action === 'remove') out.passkey = { removed: p.credential, line: 'Passkey removed.' };
      }
      return out;
    },

    // POST /api/owner/passkey/begin and /finish.
    route(what, body, request) {
      if (what === 'begin') return { status: 200, body: registerBegin(body, request) };
      if (what === 'finish') return { status: 201, body: registerFinish(body) };
      return null;
    },

    // What the board shows: never a fingerprint, a public key or a code.
    view() {
      const list = [...st.credentials.values()];
      return {
        enrolled: enrolled(),
        passkeys: list.filter((c) => c.active).map((c) => ({ id: c.id, how: c.how, added: c.added, last_used: c.lastUsed, backup_eligible: !!c.backupEligible, transports: c.transports ?? [] })),
        removed: list.filter((c) => !c.active).map((c) => ({ id: c.id, added: c.added, removed_by: c.removed })),
        recovery_codes_left: st.recovery ? st.recovery.hashes.length - st.recovery.used.size : 0,
      };
    },
  };
}
