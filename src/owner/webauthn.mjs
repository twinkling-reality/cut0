// A minimal WebAuthn relying party in Node built-ins, following W3C WebAuthn Level 3
// (W3C Recommendation, 25 Aug 2026, https://www.w3.org/TR/webauthn-3/).
// Registration: 7.1 "Registering a New Credential". Assertion: 7.2 "Verifying an Authentication
// Assertion". Step numbers in comments are the spec's. Attestation: "none" only (8.7).
import { timingSafeEqual } from 'node:crypto';
import { decode } from './cbor.mjs';
import { parseAuthData } from './authdata.mjs';
import { coseToKey, verifySignature, SUPPORTED } from './cose.mjs';
import { b64u, fromB64u, sha256 } from './util.mjs';

export class WebAuthnError extends Error {
  constructor(code, step, message) {
    super(message);
    this.code = code;
    this.step = step;
  }
}
const fail = (code, step, message) => { throw new WebAuthnError(code, step, message); };

const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: false });

export function relyingParty({ rpId = 'localhost', rpName = 'cut0', origins = ['http://localhost:4762'], requireUV = true, algs = SUPPORTED, timeout = 120000 } = {}) {
  const originSet = new Set(origins);
  const rpIdHash = sha256(Buffer.from(rpId, 'utf8'));

  // 5.8.1.2 Limited Verification Algorithm: the exact byte prefix a conforming client writes
  // (5.8.1.1). Run in addition to the JSON checks so odd encodings (duplicate keys, reordering,
  // whitespace) are refused rather than interpreted.
  function limitedVerify(bytes, type, challenge, origin) {
    const expected = Buffer.from(`{"type":${JSON.stringify(type)},"challenge":${JSON.stringify(b64u(challenge))},"origin":${JSON.stringify(origin)},"crossOrigin":false`, 'utf8');
    if (bytes.length <= expected.length || !bytes.subarray(0, expected.length).equals(expected)) return false;
    const next = bytes[expected.length];
    return next === 0x7d || next === 0x2c;
  }

  // Steps shared by 7.1 (5 to 11) and 7.2 (8 to 14).
  function checkClientData(clientDataJSON, type, expectedChallenge, steps) {
    let text;
    try { text = utf8.decode(clientDataJSON); } catch { fail('client-data', steps.decode, 'clientDataJSON is not valid UTF-8'); }
    let C;
    try { C = JSON.parse(text); } catch { fail('client-data', steps.parse, 'clientDataJSON is not JSON'); }
    if (!C || typeof C !== 'object') fail('client-data', steps.parse, 'clientDataJSON is not an object');
    if (C.type !== type) fail('type', steps.type, `client data type is ${JSON.stringify(C.type)}, expected ${type}`);
    const sent = Buffer.from(b64u(expectedChallenge));
    const got = Buffer.from(String(C.challenge ?? ''));
    if (got.length !== sent.length || !timingSafeEqual(got, sent)) fail('challenge', steps.challenge, 'client data challenge does not match the challenge this server issued');
    if (!originSet.has(C.origin)) fail('origin', steps.origin, `origin ${JSON.stringify(C.origin)} is not expected (expected ${[...originSet].join(', ')})`);
    if (C.crossOrigin === true) fail('cross-origin', steps.crossOrigin, 'credential was used in a cross-origin iframe; this relying party never embeds its page');
    if (C.topOrigin !== undefined) fail('top-origin', steps.topOrigin, 'topOrigin is present; this relying party never embeds its page');
    if (!limitedVerify(clientDataJSON, type, expectedChallenge, C.origin)) fail('client-data', '5.8.1.2', 'clientDataJSON is not in the serialization of 5.8.1.1');
    return C;
  }

  function checkFlags(flags, steps) {
    if (!flags.up) fail('user-present', steps.up, 'UP flag is not set: no test of user presence');
    if (requireUV && !flags.uv) fail('user-verified', steps.uv, 'UV flag is not set: the authenticator did not verify the user (Touch ID or PIN)');
    if (!flags.be && flags.bs) fail('backup-flags', steps.be, 'BS is set while BE is not (6.1.3 forbids this)');
  }

  return {
    rpId, rpName, origins: [...originSet], requireUV, rpIdHash,

    registrationOptions({ challenge, user, exclude = [] }) {
      return {
        rp: { id: rpId, name: rpName },
        user: { id: b64u(user.id), name: user.name, displayName: user.displayName },
        challenge: b64u(challenge),
        pubKeyCredParams: algs.map((alg) => ({ type: 'public-key', alg })),
        timeout,
        excludeCredentials: exclude.map((id) => ({ type: 'public-key', id })),
        authenticatorSelection: { authenticatorAttachment: 'platform', residentKey: 'preferred', userVerification: requireUV ? 'required' : 'preferred' },
        hints: ['client-device'],
        attestation: 'none',
      };
    },

    assertionOptions({ challenge, allow }) {
      return {
        rpId,
        challenge: b64u(challenge),
        timeout,
        allowCredentials: allow.map((c) => ({ type: 'public-key', id: c.id, ...(c.transports?.length ? { transports: c.transports } : {}) })),
        userVerification: requireUV ? 'required' : 'preferred',
        hints: ['client-device'],
      };
    },

    // 7.1. `response` is the RegistrationResponseJSON the page sends (PublicKeyCredential.toJSON()).
    // `isRegistered(idB64u)` answers step 26.
    verifyRegistration({ response, expectedChallenge, isRegistered = () => false }) {
      if (!response || response.type !== 'public-key') fail('malformed', '7.1 step 3', 'credential type must be public-key');
      if (!response.response?.clientDataJSON || !response.response?.attestationObject) fail('malformed', '7.1 step 3', 'not an AuthenticatorAttestationResponse');
      const rawId = fromB64u(response.rawId ?? response.id, 'rawId');
      const clientDataJSON = fromB64u(response.response.clientDataJSON, 'clientDataJSON');
      checkClientData(clientDataJSON, 'webauthn.create', expectedChallenge, { decode: '7.1 step 5', parse: '7.1 step 6', type: '7.1 step 7', challenge: '7.1 step 8', origin: '7.1 step 9', crossOrigin: '7.1 step 10', topOrigin: '7.1 step 11' });
      const hash = sha256(clientDataJSON); // step 12
      let att;
      try { att = decode(fromB64u(response.response.attestationObject, 'attestationObject')); } catch (e) { fail('malformed', '7.1 step 13', e.message); } // step 13
      if (!(att instanceof Map)) fail('malformed', '7.1 step 13', 'attestationObject is not a CBOR map');
      const fmt = att.get('fmt');
      const authDataBytes = att.get('authData');
      const attStmt = att.get('attStmt');
      if (!(authDataBytes instanceof Uint8Array)) fail('malformed', '7.1 step 13', 'authData missing');
      let authData;
      try { authData = parseAuthData(authDataBytes); } catch (e) { fail('malformed', '7.1 step 13', e.message); }
      if (!authData.rpIdHash.equals(rpIdHash)) fail('rp-id', '7.1 step 14', `rpIdHash is not SHA-256 of "${rpId}"`);
      checkFlags(authData.flags, { up: '7.1 step 15', uv: '7.1 step 16', be: '7.1 step 17' });
      if (!authData.attested) fail('malformed', '7.1 step 13', 'AT flag not set: no attested credential data');
      let cose;
      try { cose = coseToKey(authData.attested.publicKey); } catch (e) { fail('alg', '7.1 step 20', e.message); }
      if (!algs.includes(cose.alg)) fail('alg', '7.1 step 20', `alg ${cose.alg} was not offered in pubKeyCredParams`);
      // Steps 21 to 24: only the "none" format (8.7): attStmt is an empty map, attestation type None.
      if (fmt !== 'none') fail('attestation-format', '7.1 step 21', `attestation format ${JSON.stringify(fmt)} is not supported; this relying party asks for "none"`);
      if (!(attStmt instanceof Map) || attStmt.size !== 0) fail('attestation-format', '8.7', 'a "none" attestation statement must be an empty map');
      const credentialId = authData.attested.credentialId;
      if (credentialId.length > 1023) fail('malformed', '7.1 step 25', 'credential id is over 1023 bytes');
      if (!credentialId.equals(rawId)) fail('malformed', '7.1 step 25', 'rawId does not match the credential id in authenticator data');
      const id = b64u(credentialId);
      if (isRegistered(id)) fail('already-registered', '7.1 step 26', 'this credential id is already registered');
      return { // step 27: the credential record
        type: 'public-key',
        id,
        publicKey: b64u(authData.attested.publicKeyBytes),
        alg: cose.alg,
        signCount: authData.signCount,
        uvInitialized: authData.flags.uv,
        transports: Array.isArray(response.response.transports) ? response.response.transports.filter((t) => typeof t === 'string') : [],
        backupEligible: authData.flags.be,
        backupState: authData.flags.bs,
        aaguid: authData.attested.aaguid.toString('hex'),
        attestationFormat: fmt,
        clientDataHash: b64u(hash),
      };
    },

    // 7.2. `credential` is the stored record. `allow` lists acceptable credential ids (step 5).
    // `checkCounter` false skips step 22 (used by verify-later, which checks counters in log order).
    verifyAssertion({ response, expectedChallenge, credential, allow, userHandle, checkCounter = true }) {
      if (!response || response.type !== 'public-key') fail('malformed', '7.2 step 3', 'credential type must be public-key');
      const r = response.response;
      if (!r?.clientDataJSON || !r?.authenticatorData || !r?.signature) fail('malformed', '7.2 step 3', 'not an AuthenticatorAssertionResponse');
      const rawId = fromB64u(response.rawId ?? response.id, 'rawId');
      const id = b64u(rawId);
      if (allow && !allow.includes(id)) fail('unknown-credential', '7.2 step 5', 'credential is not one of the allowed credentials');
      if (!credential || credential.id !== id) fail('unknown-credential', '7.2 step 6', 'no credential record for this credential id');
      if (r.userHandle && userHandle && r.userHandle !== userHandle) fail('unknown-credential', '7.2 step 6', 'userHandle does not match the owner');
      const cData = fromB64u(r.clientDataJSON, 'clientDataJSON'); // step 7
      const authDataBytes = fromB64u(r.authenticatorData, 'authenticatorData');
      const sig = fromB64u(r.signature, 'signature');
      checkClientData(cData, 'webauthn.get', expectedChallenge, { decode: '7.2 step 8', parse: '7.2 step 9', type: '7.2 step 10', challenge: '7.2 step 11', origin: '7.2 step 12', crossOrigin: '7.2 step 13', topOrigin: '7.2 step 14' });
      let authData;
      try { authData = parseAuthData(authDataBytes); } catch (e) { fail('malformed', '7.2 step 7', e.message); }
      if (authData.flags.at) fail('malformed', '6.1', 'AT must not be set in an assertion');
      if (!authData.rpIdHash.equals(rpIdHash)) fail('rp-id', '7.2 step 15', `rpIdHash is not SHA-256 of "${rpId}"`);
      checkFlags(authData.flags, { up: '7.2 step 16', uv: '7.2 step 17', be: '7.2 step 18' });
      if (authData.flags.be !== !!credential.backupEligible) fail('backup-flags', '7.2 step 19', 'backup eligibility changed since registration');
      const hash = sha256(cData); // step 20
      const { alg, key } = coseToKey(fromB64u(credential.publicKey, 'publicKey'));
      let ok = false;
      try { ok = verifySignature(alg, key, Buffer.concat([authDataBytes, hash]), sig); } catch { ok = false; }
      if (!ok) fail('signature', '7.2 step 21', 'signature does not verify with the enrolled public key');
      if (checkCounter && (authData.signCount !== 0 || credential.signCount !== 0) && authData.signCount <= credential.signCount) {
        fail('counter', '7.2 step 22', `signature counter ${authData.signCount} is not above the stored ${credential.signCount}: possible cloned authenticator or replay`);
      }
      return { id, signCount: authData.signCount, flags: authData.flags, backupState: authData.flags.bs }; // step 24 state
    },
  };
}
