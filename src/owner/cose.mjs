// COSE_Key (RFC 9052, RFC 9053) to node:crypto public keys, and signature checks.
// WebAuthn L3 6.5.1.1 examples: ES256 is {1: 2, 3: -7, -1: 1, -2: x, -3: y};
// RS256 is {1: 3, 3: -257, -1: n, -2: e}. 6.5.5: ES256 signatures are ASN.1 DER Ecdsa-Sig-Value,
// RS256 signatures are RSASSA-PKCS1-v1_5 and not ASN.1 wrapped.
import { createPublicKey, verify, constants } from 'node:crypto';
import { decode } from './cbor.mjs';
import { b64u } from './util.mjs';

export const ES256 = -7;
export const RS256 = -257;
export const SUPPORTED = [ES256, RS256];

export class CoseError extends Error {
  constructor(message) { super(`COSE key: ${message}`); this.code = 'cose'; }
}

const bytes = (m, label, name, len) => {
  const v = m.get(label);
  if (!(v instanceof Uint8Array)) throw new CoseError(`${name} (label ${label}) must be a byte string`);
  if (len !== undefined && v.length !== len) throw new CoseError(`${name} must be ${len} bytes, got ${v.length}`);
  return v;
};

// Accepts the decoded Map or the CBOR bytes. Returns { alg, kty, key (KeyObject), jwk }.
export function coseToKey(input) {
  const m = input instanceof Map ? input : decode(input);
  if (!(m instanceof Map)) throw new CoseError('not a map');
  const kty = m.get(1);
  const alg = m.get(3);
  if (alg === undefined) throw new CoseError('alg (label 3) is required (WebAuthn L3 6.5.1)');
  if (alg === ES256) {
    if (kty !== 2) throw new CoseError(`ES256 needs kty 2 (EC2), got ${kty}`);
    if (m.get(-1) !== 1) throw new CoseError(`ES256 needs crv 1 (P-256), got ${m.get(-1)}`);
    const x = bytes(m, -2, 'x', 32);
    const y = bytes(m, -3, 'y', 32);
    const jwk = { kty: 'EC', crv: 'P-256', x: b64u(x), y: b64u(y) };
    let key;
    try { key = createPublicKey({ key: jwk, format: 'jwk' }); } catch (e) { throw new CoseError(`not a valid P-256 point (${e.message})`); }
    return { alg, kty, key, jwk };
  }
  if (alg === RS256) {
    if (kty !== 3) throw new CoseError(`RS256 needs kty 3 (RSA), got ${kty}`);
    const n = bytes(m, -1, 'n');
    const e = bytes(m, -2, 'e');
    if (n.length < 256) throw new CoseError(`RSA modulus must be at least 2048 bits, got ${n.length * 8}`);
    const jwk = { kty: 'RSA', n: b64u(n), e: b64u(e) };
    let key;
    try { key = createPublicKey({ key: jwk, format: 'jwk' }); } catch (err) { throw new CoseError(`not a valid RSA key (${err.message})`); }
    return { alg, kty, key, jwk };
  }
  throw new CoseError(`algorithm ${alg} is not supported (supported: ES256 -7, RS256 -257)`);
}

export function verifySignature(alg, key, data, signature) {
  if (alg === ES256) return verify('sha256', data, { key, dsaEncoding: 'der' }, signature);
  if (alg === RS256) return verify('sha256', data, { key, padding: constants.RSA_PKCS1_PADDING }, signature);
  throw new CoseError(`algorithm ${alg} is not supported`);
}
