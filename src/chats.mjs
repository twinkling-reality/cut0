// The chats connected to a film with a key of their own, as the owner hears of them: whether each
// has been heard from since it was connected, and whether its calls are refused because its key has
// ended. The chat itself is only ever told to send its key, the same words whatever is wrong with it.
//
//   GET /api/board/chats?project=   { project, chats, everywhere, elsewhere, unknown_keys }
//     chats         each chat that writes only in this film (the owner's connect, or cut0 connect
//                   --project) and has a key that works, or whose ended key was refused since:
//                   { lane, title, role, connected, live, heard, refused, agents, hears, folders }
//       connected   when its newest key was made
//       live        whether that key works
//       heard       when a call last came with that key, or null
//       refused     { times, first, last }: calls with a key of this chat that has ended, since it
//                   was last connected or disconnected; null when there were none
//       agents      how many agents with a working key it connected in turn, which end with it
//       hears       the titles of the films it hears of (own-film.mjs), or null for all of them
//       folders     the folders cut0 knows it by, where a new key of it is put by cut0 itself: one
//                   disconnected is still given while there is one, so that it can be connected again
//     everywhere    the chats made for no film, which hear of all of them: the same of each
//     elsewhere     the chats with a key that works that write only in another film: { lane, title,
//                   role, film }, film its title
//     allowed       what a chat may because the person typed yes in it (said-yes.mjs): [{ lane, name, at }],
//                   and left out where there is none
//     unknown_keys  { times, last }: calls with a key cut0 never made, counted and nothing more
//
// Kept in <data>/chats.json: names of lanes, counts and times. No key or any part of one is kept,
// logged or given out. One entry a chat, MOST of them, written at most once in WRITE_MS, so a chat
// that calls in a loop changes two numbers and never grows the file.
import path from 'node:path';
import { checkLane, checkProjectId } from './refusal.mjs';
import { openRegularNoFollow, writeFileAtomic } from './io-safe.mjs';
import { createOwnFilm } from './own-film.mjs';
import { writeScopeOf } from './scene-work.mjs';
import { treesOf } from './trees.mjs';
import { foldersOf } from './agent-loop/connection.mjs';

export const FILE = 'chats.json';
export const WRITE_MS = 5000;
// The most chats kept; past it the one that has been quiet longest goes.
export const MOST = 500;
// A call heard is written down when the time on file is this old, so a busy chat does not rewrite the file.
const HEARD_MS = 60000;
const BEARER = /^Bearer\s+(\S+)$/i;
// cut0's own lanes are no one's chat.
const isChat = (lane) => lane !== 'lead' && !/^run-/.test(lane);
const iso = (ms) => new Date(ms).toISOString();
const timeOf = (v) => (typeof v === 'string' && Number.isFinite(Date.parse(v)) ? iso(Date.parse(v)) : null);
const isLane = (v) => { try { return checkLane(v) === v; } catch { return false; } };
const timesOf = (v) => (Number.isSafeInteger(v) && v > 0 ? v : 0);

export function createChats({ store, dataDir, keyDir = null, allowed = () => [], log = () => {}, now = () => Date.now(), writeMs = WRITE_MS, most = MOST }) {
  const file = path.join(dataDir, FILE);
  const kept = new Map(); // lane: { heard, refused: { times, first, last } | null }
  const unknown = { times: 0, last: null };
  const onFile = new Map(); // lane: the time heard that is on file, in ms
  let timer = null;
  let failed = false;
  let stopped = false;

  // What the file says, entry by entry; anything else in it is left out.
  try {
    const s = JSON.parse(openRegularNoFollow(file, { maxBytes: 1024 * 1024, encoding: 'utf8' }));
    unknown.times = timesOf(s?.unknown?.times);
    unknown.last = timeOf(s?.unknown?.last);
    for (const [lane, k] of Object.entries(s?.chats ?? {}).slice(0, most)) {
      if (!isLane(lane) || !isChat(lane)) continue;
      const refused = timesOf(k?.refused?.times) && timeOf(k.refused.last) ? { times: k.refused.times, first: timeOf(k.refused.first) ?? timeOf(k.refused.last), last: timeOf(k.refused.last) } : null;
      kept.set(lane, { heard: timeOf(k?.heard), refused });
    }
  } catch { /* none yet, or not readable: counted from now on */ }

  function write() {
    clearTimeout(timer);
    timer = null;
    for (const [lane, k] of kept) if (k.heard) onFile.set(lane, Date.parse(k.heard));
    try {
      writeFileAtomic(file, `${JSON.stringify({ v: 1, unknown, chats: Object.fromEntries(kept) })}\n`, { mode: 0o600, fsync: false });
      failed = false;
    } catch (e) {
      if (!failed) log(`the chats' last calls could not be written down: ${e.code ?? 'error'}`);
      failed = true;
    }
  }
  const soon = () => { if (!stopped) timer ??= setTimeout(write, writeMs).unref(); };
  const newest = (k) => [k.heard, k.refused?.last].filter(Boolean).sort().at(-1) ?? '';
  function entry(lane) {
    let k = kept.get(lane);
    if (!k) {
      if (kept.size >= most) { const quiet = [...kept].sort((a, b) => newest(a[1]).localeCompare(newest(b[1])))[0][0]; kept.delete(quiet); onFile.delete(quiet); }
      kept.set(lane, k = { heard: null, refused: null });
    }
    return k;
  }
  function count(authorization) {
    const key = BEARER.exec(String(authorization ?? ''))?.[1];
    if (!key) return;
    const lane = store.laneOfKey(key);
    if (lane && !isChat(lane)) return;
    const at = iso(now());
    if (!lane) { unknown.times += 1; unknown.last = at; } else {
      const k = entry(lane);
      k.refused = { times: (k.refused?.times ?? 0) + 1, first: k.refused?.first ?? at, last: at };
    }
    soon();
  }

  const lastCall = store.db.prepare('SELECT time FROM calls WHERE lane = ? ORDER BY id DESC LIMIT 1');
  const works = (t) => !t.revoked && !(t.expires && Date.parse(t.expires) <= now());
  const { filmsOf } = createOwnFilm({ store });
  const titleOf = (film) => store.getProject(film)?.title ?? film;
  function view(project) {
    const keys = new Map();
    for (const t of store.tokens()) if (isChat(t.lane)) keys.set(t.lane, t);
    const trees = treesOf(store);
    const chats = [];
    const everywhere = [];
    const elsewhere = [];
    for (const [lane, t] of keys) {
      const k = kept.get(lane);
      const live = works(t);
      // A lane that a chat connected ends with that chat, so it is told of as that chat's.
      const folders = keyDir ? foldersOf(keyDir, lane).map((f) => f.folder) : [];
      if ((!live && !k?.refused && !folders.length) || trees.headOf(lane) !== lane) continue;
      const films = filmsOf({ lane });
      const film = writeScopeOf(store, lane)?.project ?? (films ? films[0] : null);
      // Calls refused before an older backup was put back, with a key that works again since.
      const since = store.lostSpan?.()?.to ?? null;
      const refused = k?.refused && !(live && since && k.refused.last <= since) ? { ...k.refused } : null;
      const work = store.workOfLane(lane);
      const named = { lane, title: work?.title ?? null, role: work && work.name !== lane ? work.name : null };
      if (film && film !== project) { if (live) elsewhere.push({ ...named, film: titleOf(film) }); continue; }
      const heard = [k?.heard, lastCall.get(lane)?.time].filter((x) => x && x >= t.time).sort().at(-1) ?? null;
      (film ? chats : everywhere).push({
        ...named, connected: t.time, live, heard, refused, hears: films && films.map(titleOf),
        agents: trees.under(lane).filter((l) => !trees.revoked(l)).length, folders,
      });
    }
    for (const list of [chats, everywhere]) list.sort((a, b) => b.connected.localeCompare(a.connected) || b.lane.localeCompare(a.lane, 'en', { numeric: true }));
    const may = allowed(project);
    return { project, chats, everywhere, elsewhere, unknown_keys: { ...unknown }, ...(may.length ? { allowed: may } : {}) };
  }

  return {
    // A call that came with no key that works. It is counted once its answer has gone out, and by the
    // same steps whichever key it was, so neither the answer nor its time says which.
    refused(authorization) { setImmediate(count, authorization); },
    // A call that came with a lane's working key.
    heard(lane) {
      if (!isChat(lane)) return;
      const k = entry(lane);
      const at = now();
      k.heard = iso(at);
      if (at - (onFile.get(lane) ?? 0) > HEARD_MS) soon();
    },
    refusedOf: (lane) => kept.get(lane)?.refused ?? null,
    // The chat was connected again or disconnected: what is counted starts over.
    forget(lane) { if (kept.delete(lane)) { onFile.delete(lane); soon(); } },
    route(p, q) {
      if (p !== '/api/board/chats') return undefined;
      const project = checkProjectId(q.get('project'), 'project');
      store.needProject(project);
      return view(project);
    },
    view,
    stop() { stopped = true; if (timer) write(); },
  };
}
