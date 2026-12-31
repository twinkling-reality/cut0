// The last finished set of links of a film (story-links.mjs), and how a new one comes to be. To put them together reads everything that is
// known of the footage and takes seconds in a large film, so no question ever does that: it is done on a thread of its own
// (links-worker.mjs), which reads the records beside cut0, and what it made is kept whole. Who asks gets the last finished set, and is told
// where something of the footage changed since.
//
// A set can be older than a hold, so nothing of it goes out unseen: each link names every stretch its words come from (rests), and those are
// held against the holds of this moment. A set belongs to what its reader may have: who has words shared and who has not never get one
// another's. And what was put right or taken back since is left out for agents until the next set, with every link that rests on it.
//
//   lastSet(store, project, reader)            { list(), of(clip), has(clip), held, clipOf, words, marks, maybe(), made, stale } or null, at once. Asks for a new one where it is stale
//   setSoon(store, project, reader)            waits a moment for one that is of now, without holding anything up
//   outdate(store, project)                    something links rest on changed that is not in the log: marks, or what the model said
//   createLinkMaker({ store, onMade, log })    makes them, one after the other. stop() ends it
import { Worker } from 'node:worker_threads';
import { clipsOut } from './clips-out.mjs';
import { madeTables } from './link-verdicts.mjs';

// What was made by other rules than these is no set any more: it is made anew.
export const RULES = 3;
const WORKER = new URL('./links-worker.mjs', import.meta.url); const HEAP_MB = 3072; const THREAD_MS = 600000;
// The next set waits so many times as long as the last one took: a chat that writes all the time keeps no thread busy with it. After one that failed, longer.
const REST_TIMES = 8; const MOST_REST_MS = 300000; const FAILED_REST_MS = 60000;
// How long an answer waits: for the first set there is, and for a newer one where that takes no longer than this.
const FIRST_MS = 25000; const NEWER_MS = 2000;
const TABLE = 'CREATE TABLE IF NOT EXISTS link_sets (project TEXT NOT NULL, reader TEXT NOT NULL, rests INTEGER NOT NULL, old INTEGER NOT NULL DEFAULT 0, made TEXT NOT NULL, took_ms INTEGER NOT NULL, links TEXT NOT NULL, maybe TEXT NOT NULL, PRIMARY KEY (project, reader))';
const ready = new WeakSet(); const table = (store) => { const { db } = store; if (!ready.has(db)) { madeTables(store, TABLE); ready.add(db); } return db; };
const per = (map, key, make) => { let x = map.get(key); if (x === undefined) map.set(key, x = make()); return x; };

// ---------- whose it is ----------

export const kindOf = (reader, project) => (reader.owner ? 'O' : `A${Number(!!reader.seen(project, 'D'))}${Number(!!reader.seen(project, 'P'))}${Number(!!reader.speechSeen?.(project, 'P'))}`);
// Who the thread reads as: whoever asks for that kind. shown: what the holds let through.
export const readerFor = (kind, shown) => {
  if (kind === 'O') return { owner: true, seen: () => true, speechSeen: () => true, shown: () => true };
  const [d, p, words] = [...kind.slice(1)].map((x) => x === '1'); return { owner: false, seen: (_project, cls) => (cls === 'D' ? d : cls === 'P' && p), speechSeen: (_project, cls) => (cls === 'D' ? d : cls === 'P' && words), shown };
};

// ---------- what it rests on ----------

// The events links can come out otherwise after. What a chat that cuts writes is none of them: versions, notes, runs, what is asked and answered.
const HERE = "(project = ? OR project IS NULL OR kind IN ('asset', 'asset-path', 'asset-media', 'asset-hash', 'hold'))";
const FIXES = "kind IN ('range_fact', 'range_fact_check', 'happening', 'person_name', 'person_link', 'place_name', 'clip_answer', 'setup', 'payoff')";
const NOT_OF_CLIPS = ['fcp', 'project', 'export', 'made', 'music', 'deliver', 'reference', 'loudness'];
const MATTERS = `(${FIXES} OR kind IN ('asset', 'asset-path', 'asset-media', 'asset-hash', 'folder', 'connector', 'hold') OR (kind = 'setting' AND json_extract(payload, '$.name') = 'vision.faces')
  OR (kind = 'observation' AND NOT (${NOT_OF_CLIPS.map((x) => `json_extract(payload, '$.name') GLOB '${x}.*'`).join(' OR ')})))`;
const readOn = new WeakMap();
// The last event links rest on, with what was put right and held back: read on from where it was read to, begun at the set that is there.
function changedSince(store, project, from) {
  const m = per(per(readOn, store.db, () => new Map()), project, () => ({ from: Infinity })); const head = store.head().id; if (from < m.from) Object.assign(m, { from, upTo: from, last: from, fixes: [], holds: [] }); if (m.upTo >= head) return m;
  const last = store.db.prepare(`SELECT max(id) AS id FROM events WHERE id > ? AND id <= ? AND ${HERE} AND ${MATTERS}`).get(m.upTo, head, project).id; if (last !== null) m.last = last;
  if (last !== null) for (const r of store.db.prepare(`SELECT id, kind, about_asset, payload FROM events WHERE id > ? AND id <= ? AND ${HERE} AND (kind = 'hold' OR (${FIXES} AND actor_type != 'daemon'))`).all(m.upTo, head, project)) {
    if (r.kind === 'hold') m.holds.push({ id: r.id, file: r.about_asset }); else m.fixes.push({ id: r.id, names: ['person_name', 'person_link', 'place_name'].includes(r.kind), files: [r.about_asset, ...(r.payload.match(/\ba[0-9a-f]{16}\b/g) ?? []), ...lineOf(store, r)].filter(Boolean) });
  }
  m.upTo = head; return m;
}
// A word on a line that somebody wrote names the line, and not the clip it is of.
const lineOf = (store, r) => (r.payload.match(/"rf\d+"/g) ?? []).map((x) => store.db.prepare('SELECT asset FROM main.range_facts WHERE id = ?').get(x.slice(1, -1))?.asset);

// ---------- the last one ----------

const makers = new WeakMap(); const read = new WeakMap();
function rowOf(store, project, kind) {
  const row = table(store).prepare('SELECT rests, old, made, took_ms FROM link_sets WHERE project = ? AND reader = ?').get(project, kind); if (!row) return null; const by = per(read, store.db, () => new Map()); const key = `${project} ${kind}`; const was = by.get(key); if (was?.made === row.made && was.rests === row.rests) { was.old = row.old; return was; }
  const { list, clips, ...said } = JSON.parse(store.db.prepare('SELECT links FROM link_sets WHERE project = ? AND reader = ?').get(project, kind).links); const of = new Map(); for (const x of list) for (const c of new Set([x.a.clip, x.b.clip, ...x.also.map((e) => e.clip)])) per(of, c, () => []).push(x);
  if (said.rules !== RULES) return null;
  const set = { ...row, kind, ...said, list, of, files: new Map(clips.map((l) => [l[0], l])), clipOf: new Map(clips.flatMap((l) => l.map((f) => [f, l[0]]))) }; by.set(key, set); return set;
}
const inHold = (hold, from, to) => hold === true || (Array.isArray(hold) && hold.some(([a, b]) => a < to && b > from));
// More was shared with them just now: what was made for one who may have less is theirs too, until their own is there. Never the other way round.
const lesser = (store, project, kind) => (kind === 'O' ? null : table(store).prepare("SELECT reader FROM link_sets WHERE project = ? AND reader LIKE 'A%' ORDER BY made DESC").all(project).map((r) => r.reader).filter((r) => [...r].every((x, i) => x <= kind[i])).map((r) => rowOf(store, project, r)).find(Boolean) ?? null);
export function lastSet(store, project, reader) {
  const kind = kindOf(reader, project); const own = rowOf(store, project, kind); const set = own ?? lesser(store, project, kind); const since = set && changedSince(store, project, set.rests); const stale = !own || !!set.old || since.last > set.rests; if (stale) makers.get(store.db)?.want(project, kind, own); if (!set) return null;
  const inFilm = (file) => store.db.prepare('SELECT 1 FROM main.asset_paths WHERE project = ? AND asset = ?').get(project, file);
  // Something is held back that this set does not know: which of its clips it is another file of is not known either, so none is told of.
  if (!reader.owner && since.holds.some((h) => h.id > set.rests && !set.clipOf.has(h.file) && inFilm(h.file))) return null;
  const fixes = reader.owner ? [] : since.fixes.filter((f) => f.id > set.rests); const names = fixes.some((f) => f.names); const fixed = new Set(fixes.flatMap((f) => f.files.map((x) => set.clipOf.get(x) ?? x))); const out = clipsOut(store.db, project);
  const filesOf = (clip) => set.files.get(clip) ?? [clip]; const holds = new Map(); const holdsOf = (clip) => per(holds, clip, () => filesOf(clip).map((f) => store.heldOf(f)).filter(Boolean)); const held = (clip, from, to) => holdsOf(clip).some((h) => inHold(h, from, to));
  const here = (clip) => !out.size || filesOf(clip).some((f) => !out.has(f)); const may = (x) => x.rests.every(([c]) => here(c)) && (reader.owner || (!(names && x.named) && x.rests.every(([c, from, to]) => !fixed.has(c) && !held(c, from, to))));
  const told = (list) => list.filter(may).map((x) => (x.more?.length ? { ...x, more: x.more.filter(may) } : x));
  return { made: set.made, took_ms: own ? set.took_ms : 0, stale, words: own || kind.at(-1) === set.kind.at(-1) ? set.words : 'What people say was shared just now. Links made from it are being put together and are not in this answer.', marks: set.marks, clipOf: set.clipOf, off: set.off, moments: () => told(set.moments), held, has: (clip) => set.files.has(clip) && here(clip) && (reader.owner || !holdsOf(clip).includes(true)), list: () => told(set.list), of: (clip) => told(set.of.get(clip) ?? []),
    maybe: () => told(JSON.parse(store.db.prepare('SELECT maybe FROM link_sets WHERE project = ? AND reader = ?').get(project, set.kind).maybe)) };
}
export async function setSoon(store, project, reader, { first_ms = FIRST_MS, newer_ms = NEWER_MS } = {}) {
  const maker = makers.get(store.db); const kind = kindOf(reader, project); const began = Date.now();
  for (;;) {
    const set = lastSet(store, project, reader); if (!maker || maker.over() || (set && (!set.stale || set.took_ms > newer_ms))) return set; const left = began + (set ? newer_ms : first_ms) - Date.now(); if (left <= 0 || maker.failed(project, kind)) return set;
    let timer; await Promise.race([maker.want(project, kind, null), new Promise((go) => { timer = setTimeout(go, left); timer.unref?.(); })]); clearTimeout(timer);
  }
}
// How many clips have no marks yet, as the last set of any reader has it: null where none is of now.
export function leftIn(store, project) {
  const row = table(store).prepare('SELECT reader FROM link_sets WHERE project = ? AND old = 0 ORDER BY made DESC LIMIT 1').get(project); return row ? rowOf(store, project, row.reader)?.marks ?? null : null;
}
const turns = new WeakMap(); const turnOf = (store, project) => per(turns, store.db, () => new Map()).get(project) ?? 0;
export function outdate(store, project) { turnOf(store, project); turns.get(store.db).set(project, turnOf(store, project) + 1); table(store).prepare('UPDATE link_sets SET old = 1 WHERE project = ?').run(project); }

// ---------- made ----------

// One thing asked of the thread. take: what it hands over on the way, and it goes on once that was taken, or ends where the answer is false.
export function onThread(store, job, { take = async () => {}, signal = null } = {}) {
  const file = store.db.location(); if (!file) return Promise.reject(new Error('links are made of records in a file'));
  return new Promise((resolve, reject) => {
    const w = new Worker(WORKER, { workerData: { file, ...job }, resourceLimits: { maxOldGenerationSizeMb: HEAP_MB } }); let timer = null;
    const end = (go, v) => { clearTimeout(timer); signal?.removeEventListener('abort', gone); w.removeAllListeners(); w.on('error', () => {}); w.terminate().then(() => go(v)); }; const gone = () => end(resolve, { stopped: true });
    timer = setTimeout(() => end(reject, new Error('the links took too long')), THREAD_MS); timer.unref?.(); if (signal?.aborted) { gone(); return; } signal?.addEventListener('abort', gone, { once: true });
    w.on('message', (m) => { if (m.done) end(resolve, m.done); else if (m.error) end(reject, new Error(m.error)); else Promise.resolve(m.part).then(take).then((x) => { if (x === false) gone(); else w.postMessage('on'); }).catch((e) => end(reject, e)); });
    w.once('error', (e) => end(reject, e)); w.once('exit', (code) => end(reject, new Error(`the thread of the links ended with ${code}`)));
  });
}
function keepSet(store, project, kind, { rests, took_ms, old, links, maybe }) {
  table(store).prepare('INSERT OR REPLACE INTO link_sets (project, reader, rests, old, made, took_ms, links, maybe) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(project, kind, rests, Number(old), new Date().toISOString(), took_ms, links, maybe);
}
export function createLinkMaker({ store, onMade = () => {}, log = () => {} }) {
  const wants = new Map(); const last = new Map(); let busy = null; let timer = null; let ended = false; const stop = new AbortController(); const keyOf = (project, kind) => `${project} ${kind}`;
  async function make(w) {
    const began = performance.now(); const turn = turnOf(store, w.project); let failed = false;
    try { const s = await onThread(store, { do: 'set', project: w.project, kind: w.kind }, { signal: stop.signal }); if (!s.stopped && !ended) { keepSet(store, w.project, w.kind, { ...s, took_ms: Math.round(performance.now() - began), old: turn !== turnOf(store, w.project) }); onMade(w.project); } } catch (e) { failed = true; if (!ended) log(`the links of ${w.project} could not be put together: ${String(e?.message ?? e).split('\n')[0].slice(0, 200)}`); }
    last.set(w.key, { at: Date.now(), took: performance.now() - began, failed }); busy = null; w.done(); next();
  }
  function next() {
    clearTimeout(timer); timer = null; if (busy || ended || !wants.size) return; const [w] = [...wants.values()].sort((a, b) => a.at - b.at); const wait = w.at - Date.now(); if (wait > 0) { timer = setTimeout(next, wait); timer.unref?.(); return; } wants.delete(w.key); busy = w; make(w);
  }
  // Ends when it is made. set: the one there is, which will do for a while. Without one it is made at once.
  function want(project, kind, set) {
    if (ended) return Promise.resolve(); const key = keyOf(project, kind); if (busy?.key === key) return busy.made; const was = last.get(key); const at = !was ? 0 : was.failed ? was.at + FAILED_REST_MS : set ? was.at + Math.min(MOST_REST_MS, was.took * REST_TIMES) : 0;
    const w = per(wants, key, () => { const x = { key, project, kind, at }; x.made = new Promise((go) => { x.done = go; }); return x; }); w.at = Math.min(w.at, at); if (!busy) next(); return w.made;
  }
  const maker = { want, over: () => ended, failed: (project, kind) => !!last.get(keyOf(project, kind))?.failed && busy?.key !== keyOf(project, kind), async stop() { ended = true; clearTimeout(timer); stop.abort(); for (const w of wants.values()) w.done(); wants.clear(); await busy?.made; } };
  makers.set(store.db, maker); return maker;
}
