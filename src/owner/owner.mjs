// Owner proof for cut0-style owner events: one passkey assertion per owner action (one event,
// or a batch of comments sent with one touch). The challenge binds the canonical events, the log
// head they follow and a server nonce:
//
//   challenge = SHA-256("cut0.owner.v1" \n head \n nonce \n canonicalJSON([eventHash, ...]))
//   eventHash = SHA-256(canonicalJSON(event))
//
// The nonce keeps challenges unpredictable (WebAuthn L3 13.4.3). The assertion is stored with each
// event, so that every owner event can be checked later (../passkey-audit.mjs).
import { b64u, fromB64u, sha256, sha256hex, canonicalJSON } from './util.mjs';
import { WebAuthnError } from './webauthn.mjs';

export const OWNER_DOMAIN = 'cut0.owner.v1';

export const eventHash = (event) => sha256hex(canonicalJSON(event));

export function ownerChallenge({ head, nonce, hashes }) {
  return sha256(`${OWNER_DOMAIN}\n${head}\n${nonce}\n${canonicalJSON(hashes)}`);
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

// Reads the challenge out of clientDataJSON to find the pending entry. Untrusted until the
// relying party checks the signature; it only selects which pending challenge to compare against.
export function challengeFromClientData(response) {
  let C;
  try { C = JSON.parse(fromB64u(response?.response?.clientDataJSON ?? '', 'clientDataJSON').toString('utf8')); } catch { throw new WebAuthnError('malformed', '7.2 step 9', 'clientDataJSON is missing or not JSON'); }
  if (typeof C?.challenge !== 'string') throw new WebAuthnError('malformed', '7.2 step 11', 'clientDataJSON has no challenge');
  return C.challenge;
}
