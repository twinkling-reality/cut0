// The words for what chats did, in the panel of the one button (one-place.js). Nothing here draws.

const plural = (n, one) => `${n.toLocaleString('en-US')} ${one}${n === 1 ? '' : 's'}`;

// How long something has gone on, beside agoOf's "8 min ago": "for 8 min".
export function forOf(time, now = Date.now()) {
  const min = Math.max(1, Math.floor((now - Date.parse(time)) / 60000));
  return min < 60 ? `for ${min} min` : `for ${Math.floor(min / 60)} h`;
}

// The record a thing that waits (next.js) is about, as the engine names it; null for one of no record.
export function recordOf(x) {
  const id = x.kind === 'kept' || x.kind === 'lock' ? x.version : x.key.slice(x.key.indexOf(':') + 1);
  return /^(?:(?:sp|[a-z])\d+|run-[a-z0-9-]+)$/.test(id ?? '') ? id : null;
}

// A version's name where versions of many parts stand together: one that is only a number says its part.
export const calledIn = (name, part) => (part && /^v\d+$/i.test(name ?? '') ? `${part} ${name}` : name);

// A thing a chat made (src/agent-work.mjs `made`), as it is called: `name`, a version's own name where
// the film has one.
export function madeWords(x, name = null) {
  if (x.kind === 'version') return `Made ${name ?? x.text ?? 'a version'}`;
  if (x.kind === 'question') return `Asked about ${x.place ?? 'the film'}`;
  if (x.kind === 'rule') return 'Suggested a rule';
  if (x.kind === 'change') return `Suggested a change to ${x.place ?? 'the film'}`;
  return x.kind === 'post' ? 'Posted a note' : 'Exported a file';
}

// What a chat works on: a sentence of its own, else how much it reads while it works, else nothing.
export const doingOf = (c) => c.doing?.text ?? (c.working && c.read ? `Reading ${plural(c.read, 'clip')}` : null);
