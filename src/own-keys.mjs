import crypto from 'node:crypto';

// Two texts compared in the same time whatever they hold. Their bytes are counted, not their letters:
// a letter outside ASCII takes more than one.
export function sameText(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const [x, y] = [Buffer.from(a), Buffer.from(b)];
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
