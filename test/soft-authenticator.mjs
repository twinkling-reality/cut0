// A software authenticator and client for unit tests: builds clientDataJSON as 5.8.1.1 does,
// authenticator data as 6.1 lays it out, "none" attestation objects (8.7) and assertion
// signatures over authData || SHA-256(clientDataJSON) (6.3.3). Never used outside tests.
import { generateKeyPairSync, sign, randomBytes, constants } from 'node:crypto';
import { encode } from '../src/owner/cbor.mjs';
import { b64u, fromB64u, sha256 } from '../src/owner/util.mjs';

export const clientData = ({ type, challenge, origin, crossOrigin = false, extra = '' }) =>
  Buffer.from(`{"type":${JSON.stringify(type)},"challenge":${JSON.stringify(challenge)},"origin":${JSON.stringify(origin)},"crossOrigin":${crossOrigin}${extra}}`, 'utf8');

export function flagsByte({ up = true, uv = true, be = false, bs = false, at = false, ed = false } = {}) {
  return (up ? 0x01 : 0) | (uv ? 0x04 : 0) | (be ? 0x08 : 0) | (bs ? 0x10 : 0) | (at ? 0x40 : 0) | (ed ? 0x80 : 0);
}

export function softAuthenticator({ alg = -7, rpId = 'localhost' } = {}) {
  const pair = alg === -7 ? generateKeyPairSync('ec', { namedCurve: 'P-256' }) : generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = pair.publicKey.export({ format: 'jwk' });
  const cose = alg === -7
    ? new Map([[1, 2], [3, -7], [-1, 1], [-2, fromB64u(jwk.x)], [-3, fromB64u(jwk.y)]])
    : new Map([[1, 3], [3, -257], [-1, fromB64u(jwk.n)], [-2, fromB64u(jwk.e)]]);
  const credentialId = randomBytes(16);
  let counter = 0;
  const rpIdHash = sha256(Buffer.from(rpId));

  const authData = (flags, count, attested) => {
    const head = Buffer.alloc(37);
    rpIdHash.copy(head, 0);
    head[32] = flagsByte(flags);
    head.writeUInt32BE(count, 33);
    return attested ? Buffer.concat([head, attested]) : head;
  };
  const signWith = (data) => (alg === -7 ? sign('sha256', data, { key: pair.privateKey, dsaEncoding: 'der' }) : sign('sha256', data, { key: pair.privateKey, padding: constants.RSA_PKCS1_PADDING }));

  return {
    credentialId: b64u(credentialId),
    privateKey: pair.privateKey,
    cose,
    register({ challenge, origin, flags = {}, fmt = 'none', attStmt = new Map(), idOverride, coseOverride }) {
      const idLen = Buffer.alloc(2); idLen.writeUInt16BE(credentialId.length);
      const attested = Buffer.concat([Buffer.alloc(16), idLen, credentialId, encode(coseOverride ?? cose)]);
      const ad = authData({ ...flags, at: true }, counter, attested);
      const cdj = clientData({ type: 'webauthn.create', challenge, origin, ...(flags.client || {}) });
      const attestationObject = encode(new Map([['fmt', fmt], ['attStmt', attStmt], ['authData', ad]]));
      return { id: idOverride ?? b64u(credentialId), rawId: idOverride ?? b64u(credentialId), type: 'public-key', response: { clientDataJSON: b64u(cdj), attestationObject: b64u(attestationObject), transports: ['internal'] }, clientExtensionResults: {} };
    },
    assert({ challenge, origin, flags = {}, client = {}, count, rpIdHashOverride, userHandle }) {
      counter = count ?? counter + 1;
      const ad = authData(flags, counter);
      if (rpIdHashOverride) rpIdHashOverride.copy(ad, 0);
      const cdj = clientData({ type: 'webauthn.get', challenge, origin, ...client });
      const sig = signWith(Buffer.concat([ad, sha256(cdj)]));
      return { id: b64u(credentialId), rawId: b64u(credentialId), type: 'public-key', response: { clientDataJSON: b64u(cdj), authenticatorData: b64u(ad), signature: b64u(sig), ...(userHandle ? { userHandle } : {}) }, clientExtensionResults: {} };
    },
  };
}
