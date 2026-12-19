// What cut0 counts and finds by itself in a film is said to a chat beside what it has to hear, and never
// keeps that from it: when one record of the footage cannot be read, the line it would have made is left
// out, the rest is said, and cut0's own log names the film and what was left out, once.
import { Refusal } from '../refusal.mjs';
import { notJustNow } from '../sqlite-safe.mjs';

const MOST_TOLD = 1000;

// What kind of fault it was and where in the code, without its words: they may repeat the owner's.
export function faultAt(e) {
  const at = /^ {4}at .*?([\w-]+\.mjs:\d+):\d+\)?$/m.exec(e?.stack ?? '')?.[1];
  return `${e?.name ?? 'fault'}${at ? ` at ${at}` : ''}`;
}

// aside(project, what, read): what read gives, or null where the reader may not have it or it cannot be
// read. A database that cannot be used just now goes up: all of it is asked for again.
export function createAside(log = () => {}) {
  const told = new Set();
  return (project, what, read) => {
    try { return read(); } catch (e) {
      if (e instanceof Refusal) return null;
      if (notJustNow(e)) throw e;
      const line = `${what} of the film ${project} could not be read (${faultAt(e)}): chats are not told of it. The rest is told.`;
      if (!told.has(line)) { if (told.size >= MOST_TOLD) told.clear(); told.add(line); log(line); }
      return null;
    }
  };
}
