// What they said no to, looked up before the same idea is put to them or made again: a question on the board
// (door-tools/board-lane.mjs), a version of a part that is begun (kit/try.mjs). By its words, by the question it answered and by
// what the version they turned down was to do, with no model: it says what is near, and decides nothing. A no to one moment
// or one clip is no idea turned down, and one they took back is none any more.
import { clock, quoted } from './agent-loop/words.mjs';
import { stem } from './footage/common.mjs';
import { terms } from './graph/schema.mjs';
import { parseNoteOrigin } from './note-origin.mjs';
import { wording } from './whose-words.mjs';

// Words that say nothing of an idea, and those that any idea may have, which alone make no two alike.
const EMPTY = new Set('no not never don doesn isn should shall may might must again please only very really much want need think know see show put go get come back thing things way look looks feel feels film video movie cut shot clip part scene version idea kind'.split(' '));
const ANY = new Set('open begin start first end close last middle music song sound title text'.split(' ').map(stem));
export const themes = (text) => [...new Set(terms(text).filter((w) => !EMPTY.has(w)).map(stem))];
const clauses = (text) => String(text ?? '').split(/[.!?;,:\n]+|\s[-\u2013]\s|\b(?:and|but|because|though)\b/i);

// [{ id, line }], the nearest first and at most three. seen: whether the reader may have what is of a class. whys: what each version was to
// do, by its name in small letters. quote: how their words are written where paths may not leave.
export function turnedDown(store, project, idea, { seen = (cls) => cls === 'D', whys = new Map(), quote = quoted } = {}) {
  const want = new Set(themes(idea));
  // Near is what has more than half of its own words in the idea.
  const near = (text) => Math.max(...clauses(text).map((c) => { const its = themes(c); const both = its.filter((w) => want.has(w)); return both.length * 2 > its.length && both.some((w) => !ANY.has(w)) ? both.length : 0; }));
  return store.listPrecedents({ project, kind: 'rejection', classes: ['D', 'P'].filter(seen) })
    .filter((p) => p.status === 'standing' && !p.superseded_by && !parseNoteOrigin(p.origin) && !/^clip:/.test(p.origin ?? '')).map((p) => {
      const text = p.words?.text ?? p.rejected.find((r) => r.reason)?.reason ?? null;
      const asked = p.question ?? (/\?\s*$/.test(p.context ?? '') ? p.context.replace(/^About .+?: /, '') : null);
      const named = p.rejected.flatMap((r) => [r.label, r.id]).filter(Boolean);
      const n = Math.max(...[text, asked, ...named, ...named.map((x) => whys.get(x.toLowerCase()))].map(near));
      const to = asked ?? named.find((x) => x !== text);
      return { id: p.id, n, time: p.time, line: `${text ? `${p.words?.text && wording(p).by ? 'an agent put it so: ' : ''}${quote(text, 200)}` : 'no'}${to ? ` to ${quote(to, 120)}` : ''} (${p.id}, ${clock(p.time)})` };
    }).filter((x) => x.n > 0).sort((a, b) => b.n - a.n || b.time.localeCompare(a.time)).slice(0, 3).map(({ id, line }) => ({ id, line }));
}
export const SAID_NO = 'They said no to something like it before';
