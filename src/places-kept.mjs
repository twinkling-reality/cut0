// Which places of the films have a copy of their own (place-copies.mjs), and when it is made: every one that they liked or turned down, what
// they keep for all their films, and each movie they were sent (tries.mjs), a few seconds after the words are in the log, and once after the start.
//
// One is made at a time, behind the gate for heavy work and after all else that waits. What cannot be made now, as its movie is not there, is
// looked for again at the next start and when something new is said. One that was stopped for somebody who waits comes again a minute later, after
// the others, and after a longer and longer while where that happens again. A place they like never goes by itself; of those turned down the
// oldest go where all of them take too much room.
import fs from 'node:fs';
import path from 'node:path';
import { setImmediate as breathe } from 'node:timers/promises';
import { openGate } from './heavy/gate.mjs';
import { keptForAll } from './loved.mjs';
import { withJobSignal, withQos } from './media.mjs';
import { VERSION, copyIn, makePlaceCopy, placeKey, readCopy } from './place-copies.mjs';
import { movieOf, placesOf } from './places.mjs';
import { stretchOfTry } from './tries.mjs';

const KEPT_BYTES = 2 * 1024 ** 3;
const AFTER_MS = 5000;
const AGAIN_MS = 3600000;
const LEFT_MS = 30 * 24 * 3600 * 1000;
const WAIT_MS = 60000;
// Why the gate stopped a job (heavy/gate.mjs) that is no fault of the job: it made room, or the Mac was short of memory.
const NOT_ITS_OWN = new Set(['turn', 'mac']);
const KEY = /^[0-9a-f]{24}$/;

const sizeOf = (dir) => { let n = 0; try { for (const f of fs.readdirSync(dir)) n += fs.statSync(path.join(dir, f)).size; } catch { /* gone meanwhile */ } return n; };

// made(): told when one is there, for the page.
// tries: what each film's folder has of what was sent ({ of(project), written() }).
export function createPlaceCopies({ store, dataDir, tries = null, heavy = openGate, log = () => {}, made = () => {}, make = makePlaceCopy, now = () => Date.now(), keptBytes = KEPT_BYTES, afterMs = AFTER_MS, waitMs = WAIT_MS }) {
  const dir = path.join(dataDir, 'places');
  const failed = new Map(); // key -> when, in this run
  const stopped = new Map(); // key -> how often it had to make room, in this run
  const stop = new AbortController();
  const faults = new Map(); // project -> what was said of it last, where its places could not be read
  let seen = null; let timer = null; let due = 0; let busy = null; let first = true; let begun = false;
  const newest = () => ({ ...store.db.prepare("SELECT (SELECT coalesce(max(event), 0) FROM precedents) AS said, (SELECT coalesce(max(event), 0) FROM level_records WHERE kind = 'reference') AS written").get(), sent: tries?.written() ?? 0 });

  const short = (e) => String(e?.message ?? e).split('\n')[0].slice(0, 200);

  // Every place that is to have one, those they like first and the newest first: [{ key, project, place, liked }]. A film that cannot be read
  // now is in faults, and the others have theirs.
  async function wanted() {
    const by = new Map();
    const take = (project, place, liked, event) => {
      if (!(place.cut || place.file) || !(place.until_s > place.from_s)) return;
      const key = placeKey(project, place); const had = by.get(key);
      if (!had || (liked && !had.liked)) by.set(key, { key, project, place, liked, event });
    };
    for (const r of keptForAll(store)) if (r.loved.place && r.project) take(r.project, r.loved.place, true, Infinity);
    for (const { id } of store.listProjects()) {
      await breathe();
      try {
        for (const p of placesOf(store, id)) if (!p.common) take(id, p, p.liked, p.event);
        // After those they spoke of by their time, the newest first.
        for (const t of tries?.of(id) ?? []) for (const f of t.files) { const at = stretchOfTry(f); if (at) take(id, at, t.answer === 'liked', Date.parse(t.at) / 1e15); }
        faults.delete(id);
      } catch (e) {
        if (faults.get(id) !== short(e)) log(`the places of ${id} could not be read: ${short(e)}`);
        faults.set(id, short(e));
      }
    }
    return [...by.values()].sort((a, b) => b.liked - a.liked || b.event - a.event);
  }
  async function one({ key, project, place }) {
    const to = path.join(dir, key); const was = readCopy(to);
    if (was?.v === VERSION) return false;
    // Measured anew from its own copy, so that it needs its film no more.
    const own = was && fs.existsSync(path.join(to, 'place.mp4')) ? path.join(to, 'place.mp4') : null;
    const movie = own ?? movieOf(store, project, place);
    if (!movie || !fs.existsSync(movie)) return false;
    fs.mkdirSync(dir, { recursive: true });
    const at = { project, ...(place.cut ? { cut: place.cut } : { in_file: place.file }), film_from_s: place.from_s, film_until_s: place.until_s };
    await heavy.run({ kind: 'keeping a place of a film', back: true, yields: true, film: project, signal: stop.signal }, () => withJobSignal(stop.signal, () => withQos('utility', () => make(movie, to, { ...(own ? { from_s: 0, until_s: was.long_s } : { from_s: place.from_s, until_s: place.until_s }), more: at }))));
    return true;
  }
  // A copy of what is no place any more (taken back, or written down anew) goes where the movie it was made of is there, so that nothing goes
  // that could not be made again: of a film whose folder is away, on a disk that is not connected, the copies are all there is.
  function mayGo(f) {
    const was = readCopy(path.join(dir, f));
    if (!was?.project || !store.getProject(was.project)) return true;
    if (faults.has(was.project)) return false;
    const movie = movieOf(store, was.project, was.cut ? { cut: was.cut } : { file: was.in_file });
    return !!movie && fs.existsSync(movie);
  }
  // Too much room: of those turned down the oldest. No place any more, and a month old: gone, as long as any place is known at all.
  function tidy(list) {
    const known = new Map(list.map((x) => [x.key, x]));
    let all = [];
    try { all = fs.readdirSync(dir).filter((f) => KEY.test(f)).map((f) => ({ f, bytes: sizeOf(path.join(dir, f)), at: fs.statSync(path.join(dir, f)).mtimeMs })); } catch { return; }
    for (const x of all) if (list.length && !known.has(x.f) && now() - x.at > LEFT_MS && mayGo(x.f)) { fs.rmSync(path.join(dir, x.f), { recursive: true, force: true }); x.bytes = 0; x.gone = true; }
    let bytes = all.reduce((n, x) => n + x.bytes, 0);
    for (const x of all.filter((y) => !y.gone && known.get(y.f)?.liked === false).sort((a, b) => a.at - b.at)) {
      if (bytes <= keptBytes) break;
      fs.rmSync(path.join(dir, x.f), { recursive: true, force: true }); failed.set(x.f, Infinity); bytes -= x.bytes;
    }
  }
  async function all() {
    const list = await wanted();
    let n = 0;
    const stops = (x) => stopped.get(x.key) ?? 0;
    for (const x of list.toSorted((a, b) => stops(a) - stops(b))) {
      if (stop.signal.aborted) return n;
      if (now() - (failed.get(x.key) ?? -Infinity) < AGAIN_MS) continue;
      await breathe();
      try { if (await one(x)) { n++; made(x); } } catch (e) {
        if (stop.signal.aborted) return n;
        // Stopped, and not by what it took itself: its turn comes again with the next look, which is a whole one.
        if (e?.over ? NOT_ITS_OWN.has(e.over.why) : e?.name === 'AbortError') { stopped.set(x.key, stops(x) + 1); seen = null; soon(Math.min(waitMs * 2 ** (stops(x) - 1), AGAIN_MS)); return n; }
        failed.set(x.key, now());
        log(`a place of ${x.project} could not be kept: ${short(e)}`);
      }
    }
    tidy(list);
    return n;
  }
  function go() {
    busy ??= (async () => {
      const at = JSON.stringify(newest());
      if (at === seen && !first) return 0;
      seen = at; first = false;
      return all();
    })().catch((e) => { log(`the places of the films could not be looked at: ${short(e)}`); return 0; }).finally(() => { busy = null; });
    return busy;
  }
  // Something may be new: looked at a little later, once for all that comes together, and sooner than a look that was put off for longer. Before the
  // first look (begin) nobody needs to say so.
  function soon(ms = afterMs) {
    const at = Date.now() + ms;
    if (stop.signal.aborted || !begun || (timer && due <= at)) return;
    clearTimeout(timer); due = at;
    timer = setTimeout(() => { timer = null; const was = busy; go().then(() => { if (was) soon(ms); }); }, ms); timer.unref?.();
  }
  return {
    dir, go, soon,
    // The first look comes so much later, when cut0 has its start behind it.
    begin(ms) { begun = true; soon(ms); },
    again() { first = true; return go(); },
    // A file of one for the page: the movie, its sheet or its picture.
    fileOf: (key, what) => { const x = KEY.test(String(key)) ? copyIn(path.join(dir, key)) : null; return x ? { movie: x.movie, sheet: x.sheet.file, picture: x.picture }[what] ?? null : null; },
    async close() { stop.abort(); clearTimeout(timer); await busy; },
  };
}
