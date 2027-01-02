// Which films a call hears of, and the one place that says so. A chat connected to a film hears of that
// film, and of another while its owner has given it work there; a run of cut0's own hears of the film its
// key names; the lead, and a lane made for no film, hear of all of them. Somebody who cuts films for
// several people connects a chat to one of them and can trust that it never hears of the others.
//
// It is read from what the log holds of the lane, not from its key, so a chat connected before this was
// here is held to its film too, with nothing to connect again.
//
//   filmsOf(ctx)   the films of a call, or null for all of them
//   hears(film)    whether the call being answered hears of a film; of what is no film's, always. Outside
//                  a call (the owner's page, work in the background) every film is heard of
//   hearsOfWork(film), hearsMaker(db, lane)   the same of what an agent did, and of what it made of no film
//   heardKey()     what a saved answer depends on beside its reader's classes: two readers who hear of
//                  other films never share one
//   jobTold(x)     an answer without the numbers of the jobs in it, for a call that does not hear of every film
//   hiding         an id of a film that is not heard of, read as the id of nothing (below)
//
// What a call may name is checked in bound.mjs (the gate), before anything is looked up; what an answer
// holds goes by hears(), in door-graph.mjs (seen) and wherever records of several films are listed.
import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';

const hearing = new AsyncLocalStorage();
// films: the films fn hears of, or null for all; run: it is a run of cut0's own.
export const within = (films, fn, { run = false } = {}) => hearing.run(films ? { films, run } : null, fn);
export const heard = () => hearing.getStore()?.films ?? null;
export function hears(film) {
  const films = heard();
  return !films || film === null || film === undefined || films.includes(film);
}
// Jobs are numbered over all films, so the number of one tells how much was done in the others. No call takes one.
export function jobTold(x) { if (!heard() || !x || typeof x !== 'object') return x; const { job, jobs, ...rest } = x; return rest; }
export const heardKey = () => (heard() ? `${heard().join('\0')}${hearing.getStore().run ? '\0run' : ''}` : '');
// What an agent did, of which the film is known or not: one that hears of some films alone is told of what
// was done in those, and of nothing else.
export const hearsOfWork = (film) => !heard() || (typeof film === 'string' && hears(film));
// What is checked of a clip holds wherever the clip is: one of cut0's own runs, which finds shots, is told
// it of a clip its film shares with another, without where it comes from. A chat is not.
export const hearsOfClip = (film) => hears(film) || hearing.getStore()?.run === true;
// Whether a call hears of what a lane made that is of no film, like a word it added to the glossary: yes,
// unless the lane was put on a film that is not heard of.
export function hearsMaker(db, lane) {
  if (!heard() || typeof lane !== 'string' || ['owner', 'lead'].includes(lane)) return true;
  return hears(db.prepare('SELECT project FROM role_joins WHERE lane = ? AND project IS NOT NULL ORDER BY event DESC LIMIT 1').get(lane)?.project);
}

export function createOwnFilm({ store }) {
  const joined = store.db.prepare("SELECT project FROM role_joins WHERE lane = ? AND source = 'mint' ORDER BY event DESC LIMIT 1");
  let memo = { head: null, of: new Map() };
  function filmsOf(ctx) {
    if (typeof ctx?.budget?.project === 'string') return [ctx.budget.project];
    const lane = ctx?.lane;
    if (typeof lane !== 'string' || lane === 'lead') return null;
    const head = store.head().hash;
    if (memo.head !== head) memo = { head, of: new Map() };
    if (!memo.of.has(lane)) {
      const film = joined.get(lane)?.project ?? null;
      const work = film ? store.workOf(lane) : null;
      memo.of.set(lane, film ? Object.freeze([...new Set([film, ...(work?.project && (work.scene || work.thread) ? [work.project] : [])])]) : null);
    }
    return memo.of.get(lane);
  }
  return { filmsOf };
}

// Words people and agents write, which name no record: they are never looked up by an id, so one that
// happens to read like an id stays as it is.
const WORDS = new Set(['text', 'phrasings', 'pieces', 'q', 'speech_q', 'vlm_q', 'visual_q', 'seen', 'sound', 'not_seen', 'place', 'label', 'labels', 'name', 'names', 'title', 'question', 'note', 'why', 'reason', 'rationale',
  'do', 'check', 'goal', 'value', 'words', 'quote', 'camera', 'device', 'person', 'speaker', 'topics', 'session', 'helper', 'heard', 'model', 'said', 'done', 'next', 'open_questions', 'body', 'line', 'premise', 'event', 'raw', 'key', 'choice', 'cwd']);
const ID = /(?<![A-Za-z0-9])(?:[a-z]{1,2}\d{1,15}|[av][0-9a-f]{16})(?![A-Za-z0-9])/g;
const one = /^(?:[a-z]{1,2}\d{1,15}(?:-\d{1,3})?|[av][0-9a-f]{16})$/;

// The arguments of a call, or an address, in which every id of a film that is not heard of is the id of
// nothing, so that whatever looks it up finds nothing there and says what it says of any such id; and what
// gives the ids their own names again in the answer. elsewhere(id): whether an id is one of those.
export function hide(asked, elsewhere) {
  const swapped = new Map();
  const nothing = (id) => {
    if (!elsewhere(id)) return id;
    const hash = createHash('sha256').update(`nothing ${id}`).digest('hex');
    const letters = /^[a-z]+/.exec(id)[0];
    const as = /^[av][0-9a-f]{16}$/.test(id) ? `${id[0]}${hash.slice(0, 16)}` : `${letters}9${String(parseInt(hash.slice(0, 11), 16)).padStart(11, '0').slice(-11)}`;
    swapped.set(as, id);
    return as;
  };
  const ids = (s) => s.replace(ID, nothing);
  const address = (s) => {
    const [at, query] = s.split(/\?(.*)/s);
    return query === undefined ? ids(at) : `${ids(at)}?${query.split('&').map((p) => (WORDS.has(p.split('=')[0]) ? p : ids(p))).join('&')}`;
  };
  const walk = (v, depth = 0) => {
    if (depth > 32) return v;
    if (typeof v === 'string') return v.startsWith('cut0://') ? address(v) : v.length <= 40 && one.test(v) ? ids(v) : v;
    if (Array.isArray(v)) return v.map((x) => walk(x, depth + 1));
    if (!v || typeof v !== 'object') return v;
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, WORDS.has(k) ? x : walk(x, depth + 1)]));
  };
  const args = walk(asked);
  const call = hearing.getStore();
  if (call && swapped.size) call.swapped = swapped;
  return { args, swapped };
}
// What is written down in the call being answered, with the ids as the agent wrote them (store.mjs append);
// and what a refusal cuts short, before it does: half an id of nothing is no longer found in the answer.
export const asTyped = (v) => shownAgain(v, hearing.getStore()?.swapped);
// The ids in an answer or a refusal as they were asked.
export function shownAgain(v, swapped) {
  if (!swapped?.size) return v;
  const names = new RegExp([...swapped.keys()].join('|'), 'g');
  const back = (x) => {
    if (typeof x === 'string') return x.replace(names, (m) => swapped.get(m));
    if (Array.isArray(x)) return x.map(back);
    if (!x || typeof x !== 'object') return x;
    return Object.fromEntries(Object.entries(x).map(([k, y]) => [back(k), back(y)]));
  };
  return back(v);
}
