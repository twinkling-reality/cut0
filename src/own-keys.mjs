import crypto from 'node:crypto';

// A key cut0 gives a lane or a chat (store.mjs mintToken): 24 random bytes, in letters, digits, - and _.
export const isKey = (text) => typeof text === 'string' && /^cut0_[A-Za-z0-9_-]{32}$/.test(text);

// Two texts compared in the same time whatever they hold. Their bytes are counted, not their letters:
// a letter outside ASCII takes more than one.
export function sameText(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const [x, y] = [Buffer.from(a), Buffer.from(b)];
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
