// Authenticator data (WebAuthn L3 6.1) and attested credential data (6.5.1).
// Layout: rpIdHash (32) | flags (1) | signCount (4, big-endian) | attestedCredentialData if AT |
// extensions (CBOR map) if ED. Flags, bit 0 least significant: UP 0, UV 2, BE 3, BS 4, AT 6, ED 7.
import { decodeFirst } from './cbor.mjs';

export class AuthDataError extends Error {
  constructor(message) { super(`authenticator data: ${message}`); this.code = 'authdata'; }
}

export function parseAuthData(input) {
  const buf = Buffer.from(input);
  if (buf.length < 37) throw new AuthDataError(`must be at least 37 bytes, got ${buf.length}`);
  const rpIdHash = buf.subarray(0, 32);
  const flagsByte = buf[32];
  const flags = {
    up: !!(flagsByte & 0x01),
    rfu1: !!(flagsByte & 0x02),
    uv: !!(flagsByte & 0x04),
    be: !!(flagsByte & 0x08),
    bs: !!(flagsByte & 0x10),
    rfu2: !!(flagsByte & 0x20),
    at: !!(flagsByte & 0x40),
    ed: !!(flagsByte & 0x80),
  };
  const signCount = buf.readUInt32BE(33);
  let pos = 37;
  let attested = null;
  if (flags.at) {
    if (buf.length < pos + 18) throw new AuthDataError('AT is set but attested credential data is truncated');
    const aaguid = buf.subarray(pos, pos + 16); pos += 16;
    const idLength = buf.readUInt16BE(pos); pos += 2;
    if (idLength > 1023) throw new AuthDataError(`credentialIdLength ${idLength} is over 1023 (6.5.1)`);
    if (buf.length < pos + idLength) throw new AuthDataError('credentialId is truncated');
    const credentialId = buf.subarray(pos, pos + idLength); pos += idLength;
    const { value: publicKey, end } = decodeFirst(buf, pos);
    if (!(publicKey instanceof Map)) throw new AuthDataError('credentialPublicKey is not a CBOR map');
    const publicKeyBytes = buf.subarray(pos, end);
    pos = end;
    attested = { aaguid: Buffer.from(aaguid), credentialId: Buffer.from(credentialId), publicKey, publicKeyBytes: Buffer.from(publicKeyBytes) };
  }
  let extensions = null;
  if (flags.ed) {
    const { value, end } = decodeFirst(buf, pos);
    if (!(value instanceof Map)) throw new AuthDataError('extensions are not a CBOR map');
    extensions = value;
    pos = end;
  }
  if (pos !== buf.length) throw new AuthDataError(`${buf.length - pos} unexpected trailing bytes`);
  return { rpIdHash: Buffer.from(rpIdHash), flags, flagsByte, signCount, attested, extensions };
}
