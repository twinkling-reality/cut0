// Verify later: every owner event in the log checked against the passkeys enrolled in it, and the
// passkeys against the fingerprints the owner kept when each was enrolled. It reads the events
// table only, so it runs on a copy or a backup as well, with no key and no daemon.
//
// Without pins this proves that each owner event after the first enrolment was signed by a passkey
// the log itself enrolled, and that each passkey after the first was allowed by a ticket an
// enrolled passkey signed, or by a recovery code. Someone who rewrote the whole log with keys of
// their own would pass that; the pins are what they cannot match.
import { relyingParty } from './owner/webauthn.mjs';
import { ownerChallenge, eventHash } from './owner/owner.mjs';
import { fromB64u, canonicalJSON } from './owner/util.mjs';
import { applyOwnerEvent, emptyState, fingerprint, registrationChallenge, ticketHash, codeHash } from './passkeys.mjs';
import { SESSION_KINDS } from './store.mjs';

export const normalisePin = (s) => String(s ?? '').toLowerCase().replace(/[^0-9a-f]/g, '');

// The event as it was signed (store.ownerBegin's signed form), rebuilt from its row. A ref made
// from the event's id (w12) was signed as a prefix, and an about was signed with or without its
// range: each way it can have been is tried against the signed hash.
function signedForms(row, payload) {
  const { owner, ...rest } = payload;
  const refs = [{ ref: row.ref }];
  const m = /^([a-z]+)(\d+)$/.exec(row.ref ?? '');
  if (m && Number(m[2]) === row.id) refs.push({ ref: null, ref_prefix: m[1] });
  const abouts = row.about_asset ? [{ asset: row.about_asset }, { asset: row.about_asset, in: row.about_in, out: row.about_out }] : [null];
  const out = [];
  for (const r of refs) for (const about of abouts) {
    out.push({ kind: row.kind, actor: 'owner', time: row.time, project: row.project ?? null, ref: r.ref ?? null, ...(r.ref_prefix ? { ref_prefix: r.ref_prefix } : {}), about, class: row.class, payload: rest });
  }
  return out;
}

export function auditPasskeys(db, { pins = null } = {}) {
  const pinned = pins ? new Set(pins.map(normalisePin)) : null;
  const st = emptyState();
  const problems = [];
  const rps = new Map();
  const batches = new Map();
  const counters = new Map();
  let ownerEvents = 0;
  let signed = 0;
  let beforeEnrolment = 0;
  const enrolled = () => [...st.credentials.values()].some((c) => c.active);
  // The relying party of the board the ceremony ran on: http://localhost on any port.
  const rpFor = (clientDataJSON) => {
    const origin = JSON.parse(fromB64u(clientDataJSON, 'clientDataJSON').toString('utf8')).origin;
    if (!/^http:\/\/localhost:\d{1,5}$/.test(String(origin))) throw new Error(`origin ${JSON.stringify(origin)} is not a board on http://localhost`);
    if (!rps.has(origin)) rps.set(origin, relyingParty({ origins: [origin] }));
    return rps.get(origin);
  };

  for (const row of db.prepare("SELECT * FROM events WHERE actor_type = 'owner' ORDER BY id").iterate()) {
    ownerEvents++;
    const payload = JSON.parse(row.payload);
    const proof = payload.owner?.proof ?? null;
    const bad = (why) => problems.push({ event: row.id, kind: row.kind, why });
    try {
      if (row.kind === 'passkey' && proof?.type === 'registration') {
        const p = payload;
        if (proof.purpose !== p.action) bad(`registered for ${proof.purpose} but logged as ${p.action}`);
        let grant = null;
        if (p.action === 'enrol') {
          if (st.credentials.size) bad('a first enrolment after passkeys were enrolled');
          if (proof.user !== p.user) bad('enrolment: the user handle differs from the one registered');
        } else if (p.action === 'add') {
          const t = st.tickets.get(p.ticket);
          grant = { ticket: p.ticket };
          if (!t) bad('added without a ticket signed by an enrolled passkey');
          else if (t.used) bad(`added with a ticket already used by event ${t.used}`);
          else if (Date.parse(row.time) > t.expires) bad('added after its ticket expired');
          if (ticketHash(proof.secret) !== p.ticket) bad('the ticket kept with the registration is not the one that was signed');
        } else if (p.action === 'recover') {
          const rec = st.recovery;
          grant = p.code;
          if (!rec || rec.set !== p.code?.set) bad('recovered with a code that is not from the newest set');
          else if (rec.used.has(p.code.index) || codeHash(rec.salt, proof.secret) !== rec.hashes[p.code.index]) bad('recovered with a code that is wrong or was used');
        } else bad(`a registration logged as ${p.action}`);
        if (p.action !== 'enrol' && proof.user !== st.user) bad('registered for another user handle');
        if (canonicalJSON(proof.grant ?? null) !== canonicalJSON(grant)) bad('the registration was made for another ticket or code');
        const expectedChallenge = registrationChallenge({ purpose: proof.purpose, head: proof.head, nonce: proof.nonce, user: proof.user, grant: proof.grant });
        const rec = rpFor(proof.response.clientDataJSON).verifyRegistration({ response: { type: 'public-key', id: p.credential.id, rawId: p.credential.id, response: proof.response }, expectedChallenge, isRegistered: (id) => st.credentials.has(id) });
        if (rec.publicKey !== p.credential.publicKey) bad('the public key differs from the one in the registration');
      } else if (enrolled() && !SESSION_KINDS.includes(row.kind)) {
        if (proof?.type !== 'passkey') bad(`an owner event with proof ${JSON.stringify(proof?.type ?? 'none')} after a passkey was enrolled`);
        else {
          if (!signedForms(row, payload).some((f) => eventHash(f) === proof.batch?.[proof.index])) bad('the event differs from the one that was signed');
          const key = `${proof.nonce}:${proof.head}`;
          if (!batches.has(key)) batches.set(key, { first: row.id, size: proof.batch.length, seen: new Set() });
          batches.get(key).seen.add(proof.index);
          const cred = st.credentials.get(proof.credentialId);
          if (!cred?.active) bad('signed by a passkey that is not enrolled at this point');
          else {
            const res = rpFor(proof.assertion.clientDataJSON).verifyAssertion({
              response: { type: 'public-key', id: proof.credentialId, rawId: proof.credentialId, response: proof.assertion },
              expectedChallenge: ownerChallenge({ head: proof.head, nonce: proof.nonce, hashes: proof.batch }),
              credential: { ...cred, signCount: 0 }, allow: null, userHandle: st.user, checkCounter: false,
            });
            const last = counters.get(cred.id);
            if (last && last.key !== key && (res.signCount !== 0 || last.count !== 0) && res.signCount <= last.count) bad(`counter ${res.signCount} is not above ${last.count}: an assertion used twice, or a cloned authenticator`);
            if (!last || last.key !== key) counters.set(cred.id, { key, count: res.signCount });
            signed++;
          }
        }
      } else beforeEnrolment++;
    } catch (e) { bad(e.message); }
    applyOwnerEvent(st, row);
  }
  for (const b of batches.values()) if (b.seen.size !== b.size) problems.push({ event: b.first, kind: 'batch', why: `${b.size - b.seen.size} of the ${b.size} events signed together are missing` });

  const credentials = [...st.credentials.values()].map((c) => ({ id: c.id, how: c.how, added: c.added, active: c.active, pinned: pinned ? pinned.has(normalisePin(fingerprint(c))) : null }));
  const unpinned = credentials.filter((c) => c.pinned === false);
  return { ok: problems.length === 0 && unpinned.length === 0, owner_events: ownerEvents, signed, before_enrolment: beforeEnrolment, credentials, problems };
}
