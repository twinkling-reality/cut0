// Owner proof for cut0-style owner events: one passkey assertion per owner action (one event,
// or a batch of comments sent with one touch). The challenge binds the canonical events, the log
// head they follow and a server nonce:
//
//   challenge = SHA-256("cut0.owner.v1" \n head \n nonce \n canonicalJSON([eventHash, ...]))
//   eventHash = SHA-256(canonicalJSON(event))
//
// The nonce keeps challenges unpredictable (WebAuthn L3 13.4.3). The assertion is stored with each
// event, so verifyLater() can check every owner event from the log file alone.
import { randomBytes } from 'node:crypto';
import { appendFileSync, readFileSync, writeFileSync, existsSync, mkdirSync, chmodSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { b64u, fromB64u, sha256, sha256hex, canonicalJSON } from './util.mjs';
import { WebAuthnError } from './webauthn.mjs';

export const GENESIS = '0'.repeat(64);
export const OWNER_DOMAIN = 'cut0.owner.v1';
export const ENROL_DOMAIN = 'cut0.enrol.v1';

export const eventHash = (event) => sha256hex(canonicalJSON(event));

export function ownerChallenge({ head, nonce, hashes }) {
  return sha256(`${OWNER_DOMAIN}\n${head}\n${nonce}\n${canonicalJSON(hashes)}`);
}
export function enrolChallenge({ head, nonce, user }) {
  return sha256(`${ENROL_DOMAIN}\n${head}\n${nonce}\n${canonicalJSON(user)}`);
}

// How long a challenge can be answered: five minutes, the low end of the 300000 to 600000 ms
// WebAuthn Level 3 recommends for a ceremony's timeout, so the owner has time to read what is signed.
export const CHALLENGE_TTL_MS = 5 * 60 * 1000;

// Pending challenges: single use, short expiry. Keyed by the challenge in base64url, which is
// what comes back inside clientDataJSON.
export function challengeStore({ ttlMs = CHALLENGE_TTL_MS, now = () => Date.now() } = {}) {
  const pending = new Map();
  const sweep = () => { const t = now(); for (const [k, v] of pending) if (v.expires <= t) pending.delete(k); };
  return {
    issue(entry) {
      sweep();
      const key = b64u(entry.challenge);
      pending.set(key, { ...entry, expires: now() + ttlMs });
      return key;
    },
    // Consumes the entry on any attempt, so a failed or replayed assertion cannot be retried.
    take(key) {
      const entry = pending.get(key);
      pending.delete(key);
      if (!entry) throw new WebAuthnError('challenge', '13.4.3', 'challenge is unknown or was already used');
      if (entry.expires <= now()) throw new WebAuthnError('challenge', '13.4.3', 'challenge expired');
      return entry;
    },
    size: () => { sweep(); return pending.size; },
  };
}

// Append-only, hash-chained log in JSON lines. Entry hash covers seq, prev, event and proof.
export const entryHash = (prev, seq, event, proof) => sha256hex(`${prev}\n${canonicalJSON({ seq, event, proof })}`);

export function openLog(dir) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = join(dir, 'log.jsonl');
  const entries = existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
  const head = () => (entries.length ? entries[entries.length - 1].hash : GENESIS);
  return {
    file,
    head,
    entries: () => entries.slice(),
    // Appends events atomically in order; proofFor(i) gives each event's proof.
    append(events, proofFor) {
      const lines = [];
      const out = [];
      let prev = head();
      events.forEach((event, i) => {
        const seq = entries.length + out.length + 1;
        const proof = proofFor(i);
        const hash = entryHash(prev, seq, event, proof);
        const entry = { seq, prev, hash, event, proof };
        out.push(entry);
        lines.push(JSON.stringify(entry));
        prev = hash;
      });
      appendFileSync(file, `${lines.join('\n')}\n`, { mode: 0o600 });
      chmodSync(file, 0o600);
      entries.push(...out);
      return out;
    },
  };
}

// Mutable relying party state: the owner's user handle and credential records (counters move).
export function openState(dir) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = join(dir, 'state.json');
  const state = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { userId: b64u(randomBytes(16)), credentials: [] };
  const save = () => {
    const tmp = `${file}.tmp`;
    writeFileSync(tmp, JSON.stringify(state, null, 2), { mode: 0o600 });
    renameSync(tmp, file);
  };
  if (!existsSync(file)) save();
  return { state, save };
}

// The owner flow on top of a relying party, a log and a state file.
export function ownerProof({ rp, dir, ttlMs, now }) {
  const log = openLog(dir);
  const { state, save } = openState(dir);
  const store = challengeStore({ ttlMs, now });
  const user = () => ({ id: fromB64u(state.userId), name: 'owner', displayName: 'cut0 owner' });
  const allow = () => state.credentials.map((c) => ({ id: c.id, transports: c.transports }));

  return {
    rp, log, state, store,
    enrolled: () => state.credentials.length > 0,

    // First run only (trust on first use). Adding a second passkey would need a touch on the first.
    beginEnrol() {
      if (state.credentials.length) throw new WebAuthnError('already-enrolled', 'enrolment', 'a passkey is already enrolled; adding another needs a touch on the enrolled one');
      const head = log.head();
      const nonce = b64u(randomBytes(16));
      const u = { id: state.userId, name: 'owner', displayName: 'cut0 owner' };
      const challenge = enrolChallenge({ head, nonce, user: u });
      store.issue({ purpose: 'enrol', challenge, head, nonce, user: u });
      return { options: rp.registrationOptions({ challenge, user: user(), exclude: state.credentials.map((c) => c.id) }) };
    },

    finishEnrol({ response }) {
      const key = challengeFromClientData(response);
      const entry = store.take(key);
      if (entry.purpose !== 'enrol') throw new WebAuthnError('challenge', '13.4.3', 'challenge was issued for another purpose');
      if (state.credentials.length) throw new WebAuthnError('already-enrolled', 'enrolment', 'a passkey is already enrolled');
      if (entry.head !== log.head()) throw new WebAuthnError('stale-head', 'owner', 'the log moved since this challenge was issued');
      const record = rp.verifyRegistration({ response, expectedChallenge: entry.challenge, isRegistered: (id) => state.credentials.some((c) => c.id === id) });
      const event = { kind: 'enrol', actor: 'owner', time: new Date(now ? now() : Date.now()).toISOString(), credential: { id: record.id, publicKey: record.publicKey, alg: record.alg, aaguid: record.aaguid, backupEligible: record.backupEligible, transports: record.transports } };
      const proof = { type: 'registration', v: 1, head: entry.head, nonce: entry.nonce, user: entry.user, response: { clientDataJSON: response.response.clientDataJSON, attestationObject: response.response.attestationObject } };
      const [logged] = log.append([event], () => proof);
      state.credentials.push({ ...record, userHandle: state.userId, enrolledAt: event.time, seq: logged.seq });
      save();
      return { credential: record, entry: logged };
    },

    // `drafts` are what the owner is about to do: [{ kind, ref, payload }]. The server fills in
    // actor and time, so the page signs exactly what will be stored.
    beginOwner(drafts) {
      if (!state.credentials.length) throw new WebAuthnError('not-enrolled', 'owner', 'no passkey is enrolled yet');
      if (!Array.isArray(drafts) || drafts.length < 1 || drafts.length > 50) throw new WebAuthnError('malformed', 'owner', 'send 1 to 50 events');
      const time = new Date(now ? now() : Date.now()).toISOString();
      const events = drafts.map((d) => ({ kind: String(d.kind), actor: 'owner', time, ref: d.ref ?? null, payload: d.payload ?? {} }));
      const hashes = events.map(eventHash);
      const head = log.head();
      const nonce = b64u(randomBytes(16));
      const challenge = ownerChallenge({ head, nonce, hashes });
      store.issue({ purpose: 'owner', challenge, head, nonce, hashes });
      return { events, hashes, head, options: rp.assertionOptions({ challenge, allow: allow() }) };
    },

    // `events` come back from the page; they must hash to what the challenge was built over.
    finishOwner({ events, response }) {
      const key = challengeFromClientData(response);
      const entry = store.take(key);
      if (entry.purpose !== 'owner') throw new WebAuthnError('challenge', '13.4.3', 'challenge was issued for another purpose');
      if (entry.head !== log.head()) throw new WebAuthnError('stale-head', 'owner', 'the log moved since this challenge was issued; sign again');
      if (!Array.isArray(events) || events.length !== entry.hashes.length) throw new WebAuthnError('altered-event', 'owner', 'the events differ from the ones the challenge was issued for');
      const hashes = events.map(eventHash);
      const recomputed = ownerChallenge({ head: entry.head, nonce: entry.nonce, hashes });
      if (!recomputed.equals(entry.challenge)) throw new WebAuthnError('altered-event', 'owner', 'the events differ from the ones the challenge was issued for');
      const id = response.rawId ?? response.id;
      const credential = state.credentials.find((c) => c.id === id);
      const result = rp.verifyAssertion({ response, expectedChallenge: entry.challenge, credential, allow: state.credentials.map((c) => c.id), userHandle: state.userId });
      credential.signCount = result.signCount;
      credential.backupState = result.backupState;
      credential.lastUsed = new Date(now ? now() : Date.now()).toISOString();
      const assertion = { clientDataJSON: response.response.clientDataJSON, authenticatorData: response.response.authenticatorData, signature: response.response.signature, ...(response.response.userHandle ? { userHandle: response.response.userHandle } : {}) };
      const logged = log.append(events, (i) => ({ type: 'passkey', v: 1, credentialId: result.id, head: entry.head, nonce: entry.nonce, batch: hashes, index: i, assertion }));
      save();
      return { entries: logged, signCount: result.signCount };
    },
  };
}

// Reads the challenge out of clientDataJSON to find the pending entry. Untrusted until the
// relying party checks the signature; it only selects which pending challenge to compare against.
export function challengeFromClientData(response) {
  let C;
  try { C = JSON.parse(fromB64u(response?.response?.clientDataJSON ?? '', 'clientDataJSON').toString('utf8')); } catch { throw new WebAuthnError('malformed', '7.2 step 9', 'clientDataJSON is missing or not JSON'); }
  if (typeof C?.challenge !== 'string') throw new WebAuthnError('malformed', '7.2 step 11', 'clientDataJSON has no challenge');
  return C.challenge;
}

// Verify later: anyone holding the log can check every owner event. `trusted` pins credential
// ids (and optionally public keys) learned out of band; without it, the log's own enrolment is
// trusted, which proves nothing against someone who rewrote the whole file.
export function verifyLater(entries, { rp, trusted = null } = {}) {
  const results = [];
  const credentials = new Map();
  const counters = new Map();
  let prev = GENESIS;
  const byBatch = new Map();
  for (const e of entries) {
    const r = { seq: e.seq, kind: e.event?.kind, ok: true, reasons: [] };
    const bad = (why) => { r.ok = false; r.reasons.push(why); };
    if (e.prev !== prev) bad(`chain: prev ${String(e.prev).slice(0, 12)} is not the hash of the entry before`);
    const h = entryHash(e.prev, e.seq, e.event, e.proof);
    if (h !== e.hash) bad('chain: entry hash does not match its contents (edited after writing)');
    prev = e.hash;
    if (e.event?.kind === 'enrol') {
      const c = e.event.credential;
      if (trusted && !trusted.some((t) => t.id === c.id && (!t.publicKey || t.publicKey === c.publicKey))) bad('enrolment of a credential that is not pinned as trusted');
      else credentials.set(c.id, { ...c, signCount: 0 });
      try {
        const expectedChallenge = enrolChallenge({ head: e.proof.head, nonce: e.proof.nonce, user: e.proof.user });
        const rec = rp.verifyRegistration({ response: { type: 'public-key', id: c.id, rawId: c.id, response: e.proof.response }, expectedChallenge });
        if (rec.publicKey !== c.publicKey) bad('enrolment: public key differs from the registration response');
        if (e.proof.head !== e.prev) bad('enrolment: challenge head is not the entry before');
      } catch (err) { bad(`enrolment: ${err.message}`); }
    } else if (e.event?.actor === 'owner') {
      const p = e.proof;
      if (p?.type !== 'passkey') bad('owner event without a passkey proof');
      else {
        if (p.batch?.[p.index] !== eventHash(e.event)) bad('event does not match the hash that was signed (altered)');
        const first = e.seq - p.index;
        const before = entries.find((x) => x.seq === first - 1);
        if (p.head !== (before ? before.hash : GENESIS)) bad('signed head is not the log head before this batch (moved or replayed)');
        const key = `${first}:${p.nonce}`;
        if (!byBatch.has(key)) byBatch.set(key, { first, batch: p.batch });
        for (let j = 0; j < p.batch.length; j++) {
          const other = entries.find((x) => x.seq === first + j);
          if (!other || eventHash(other.event) !== p.batch[j]) { bad(`batch member ${j + 1} of ${p.batch.length} is missing or altered`); break; }
        }
        const cred = credentials.get(p.credentialId);
        if (!cred) bad('signed by a credential that was never enrolled (or is not trusted)');
        else {
          try {
            const expectedChallenge = ownerChallenge({ head: p.head, nonce: p.nonce, hashes: p.batch });
            const res = rp.verifyAssertion({ response: { type: 'public-key', id: p.credentialId, rawId: p.credentialId, response: p.assertion }, expectedChallenge, credential: { ...cred, signCount: 0 }, checkCounter: false });
            const last = counters.get(p.credentialId);
            if (last && last.key !== key && (res.signCount !== 0 || last.count !== 0) && res.signCount <= last.count) bad(`counter ${res.signCount} not above ${last.count}: assertion reused or cloned authenticator`);
            if (!last || last.key !== key) counters.set(p.credentialId, { key, count: res.signCount });
          } catch (err) { bad(`assertion: ${err.message}`); }
        }
      }
    }
    results.push(r);
  }
  return { ok: results.every((r) => r.ok), results };
}

export function readLogFile(file) {
  return readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
}
