// cut0's own keys and secrets: what a key looks like, that none is kept in a text, and how two
// secrets are compared.
import crypto from 'node:crypto';
import { Refusal } from './refusal.mjs';

// A key cut0 gives a lane or a chat (store.mjs mintToken): 24 random bytes, in letters, digits, - and _.
export const isKey = (text) => typeof text === 'string' && /^cut0_[A-Za-z0-9_-]{32}$/.test(text);

// Two texts compared in the same time whatever they hold. Their bytes are counted, not their letters:
// a letter outside ASCII takes more than one.
export function sameText(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const [x, y] = [Buffer.from(a), Buffer.from(b)];
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

// What of cut0's own a text holds: 'key' (what a lane or a chat calls cut0 with), 'link' (the one-time
// code that opens the board as the owner) or null. 32 random letters have both cases in all but one
// key in ten million, and a name such as cut0_take-three-of-the-long-interview does not.
const KEY = /cut0_(?=[a-z0-9_-]{0,31}[A-Z])(?=[A-Z0-9_-]{0,31}[a-z])[A-Za-z0-9_-]{32}/;
const LINK = /#code=[A-Za-z0-9_-]{22}/;
export function keyIn(text) {
  if (typeof text !== 'string') return null;
  if (text.includes('cut0_') && KEY.test(text)) return 'key';
  return text.includes('#code=') && LINK.test(text) ? 'link' : null;
}
// The text without them, for what is kept of a call or a run whatever it says.
const ALL = [new RegExp(KEY, 'g'), new RegExp(LINK, 'g')];
export const withoutKeys = (text) => (keyIn(text) ? ALL.reduce((t, re) => t.replace(re, '[secret]'), text) : text);

// The log cannot be edited and every agent may read what is kept, so a text with one in it is never
// kept. The refusal says what it was and what to do, and never repeats it. 'kept' is another key cut0
// keeps secret (activity.mjs).
const SAID = {
  kept: { why: 'secret', fix: 'a key cut0 keeps secret was in the text, so it was not saved: take the key out and send it again.' },
  key: { why: 'own_key', fix: 'a key to cut0 was in the text, so it was not saved: whoever reads it could act as the chat it belongs to. Take it out and send it again. If it was shown to anyone, disconnect that chat and connect it again.' },
  link: { why: 'own_link', fix: 'a link that opens the board as the owner was in the text, so it was not saved. Take it out and send it again. If it was shown to anyone, open it yourself: it works once.' },
};
export const keyRefusal = (which, field = 'text') => new Refusal({ field, ...SAID[which] });
