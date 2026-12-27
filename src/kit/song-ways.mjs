// How `cut0 kit lay` lies a song under a stretch that is shorter than the song, or longer, and is to end with it: joined where the same music
// comes again (src/song-cut.mjs), and not at whatever bar gives the length. The song is heard on a thread of its own, once for all lengths that are tried.
import { Worker } from 'node:worker_threads';
import { LIMITS } from '../song-cut.mjs';

const WORKER = new URL('../song-cut-worker.mjs', import.meta.url); const IDLE_MS = 3000;
const MOST_MS = 60000; // so long is waited for it: it takes a few seconds, and minutes where the Mac has too much to do
// One ask after another in the whole program, however many films are laid at once: each song that is heard takes a few hundred megabytes.
let turn = Promise.resolve(); const inTurn = (fn) => { const p = turn.then(fn); turn = p.catch(() => {}); return p; };

// song: { file (its whole path), seconds, hold, known() }. Gives (ask) => the ways as songWays has them, [] where there are none or the file can not be heard.
// ask: { long, from_s, big_s: the second of the stretch where it is to be big, big: where it is so in the song, keep: [seconds of it that have to be heard] }
// Its `slow` is true where that took too long, so there may be ways that it did not find, and `unheard` says why the song was not listened to at all.
export function joinerOf({ file, seconds, hold = [], known = () => ({}), most_ms = MOST_MS }) {
  let thread = null; let count = 0; let idle = null; const open = new Map(); const had = new Map();
  const end = () => { const t = thread; thread = null; for (const done of open.values()) done([]); open.clear(); t?.terminate(); };
  const ask = (asks) => inTurn(() => joined.slow ? [] : new Promise((done) => {
    clearTimeout(idle); if (!thread) { const t = new Worker(WORKER, { workerData: { file, hold, known: known() } }); thread = t; const gone = () => { if (thread === t) end(); }; t.on('error', gone); t.on('exit', gone); t.on('message', ({ n, ways = [], wrong }) => { if (wrong) joined.unheard = 'cut0 could not listen to its file'; open.get(n)?.(ways); open.delete(n); if (!open.size) { t.unref(); idle = setTimeout(end, IDLE_MS); idle.unref(); } }); }
    const late = setTimeout(() => { joined.slow = true; end(); }, most_ms); thread.ref(); open.set(++count, (ways) => { clearTimeout(late); done(ways); }); thread.postMessage({ n: count, asks });
  }));
  const joined = async (a) => {
    if (joined.slow || !(seconds <= LIMITS.song_s) || !(a.long >= LIMITS.least_s)) return []; const key = JSON.stringify(a); if (!had.has(key)) had.set(key, ask(asksOf(a)).then((ways) => ways.map((w) => asSpans(w, a)))); return had.get(key);
  };
  if (!(seconds <= LIMITS.song_s)) joined.unheard = `It is longer than ${LIMITS.song_s / 60} minutes`;
  return joined;
}

// What is asked of the song: begun where the story says, or so that it is big to the picture where the story says, from its own beginning or a bar if
// that can be had with it up to a second off, else from whatever second gives it; where it is big too soon for that, some of
// it twice before, or else it comes in later than the pictures; only where no join gives any of these, big within two seconds of it.
// Without what the shots have to land on, where it can not be had with it.
export function asksOf({ long, from_s, big_s, big, keep = [] }) {
  const by_big = big_s !== undefined && big !== null && big !== undefined; const late = by_big && big_s > big + 0.3 ? big_s - big : 0; const all = { length: long, ends: 'own', ways: 4 }; const there = { big, big_at: big_s, big_about: 0.35 };
  const starts = from_s !== undefined ? [{ start: from_s }] : !by_big ? [{}] : late ? [there, { ...there, big_about: 1 }, { start: 0, big, big_at: big, big_about: 0.35, length: long - late, late }, { big, big_at: big_s }] : [there, { ...there, big_about: 1 }, { start: Math.max(0, big - big_s), ...there }, { big, big_at: big_s }];
  return [...(keep.length ? starts.map((s) => ({ ...all, ...s, keep })) : []), ...starts.map((s) => ({ ...all, ...s }))];
}
// What a way costs beside one that is not joined at all, whose beginning costs up to 0.7 (songWays).
const COST = { joined: 0.05, join: 0.05, heard: 2, off: 0.1, part: 0.15, bar: 0.4 };
export function asSpans(w, a) {
  const late = w.late ?? 0; const joins = w.joins.map((j) => ({ out_s: j.out_s, in_s: j.in_s, at: late + j.at_s, heard: j.heard }));
  return { spans: w.pieces.map((p) => ({ from: p.from_s, to: p.to_s, at: late + p.at_s })), long: late + w.seconds, fixed: true, ...(w.starts.how === 'own' ? { own_start: true } : {}), ...(late ? { late } : {}), ...(joins.length ? { joins, heard: w.heard } : {}), ...(w.ends.fade_s ? { fade_s: w.ends.fade_s } : {}),
    cost: (joins.length ? COST.joined + COST.join * joins.length + COST.heard * w.heard : 0) + (late ? 3 : 0) + COST.off * Math.abs(w.off_s) + (a.from_s !== undefined || a.big_s !== undefined ? 0 : COST[w.starts.how] ?? 0) };
}
