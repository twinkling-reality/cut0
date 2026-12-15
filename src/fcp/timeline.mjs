// A working copy of a timeline, changed as Final Cut Pro changes it while the steps are made. The
// steps read every time, target and "the clip at" from it, and each step is done on it as it is
// written, so a step is right for the timeline as it stands when it runs, not as it was before the
// steps or will be after them.
//
// A storyline (the primary storyline, or a connected one) holds its items in order, each as long as
// it is; a transition sits on an edit point and takes no time, as in FCPXML. A connected item hangs
// on an item of the primary storyline at an anchor in that item's own time (its source time, for a
// clip), as FCPXML has it, so trimming the start of its parent keeps it on the same frame of the
// parent. A marker is anchored in its item's own time the same way. A retimed clip keeps its time
// map (map: its own time at its start, and the map from its own time to its source, as the FCPXML
// reader gives them), so a piece cut from it shows the source the map gives. Each edit says what
// Final Cut does; test/fcp-sim.mjs, written apart from this, checks the steps against the same rules.

import { Q } from '../time.mjs';
import { Refusal } from '../refusal.mjs';

const ZERO = new Q(0n);
// Two connected items of a lane share time when the time they share is at least this long: one frame
// of the project, given to the timeline; with none given, 1.5 ms, as two times this close are one.
const TOUCH = new Q(3n, 2000n);
export const PRIMARY = '';
// The first frame of source a clip shows: through its time map when it is retimed, the lower end
// for one that plays backwards.
const sourceIn = (x) => {
  if (!x.map) return x.src;
  const a = x.map.through(x.map.start); const b = x.map.through(x.map.start.add(x.dur));
  return a.cmp(b) <= 0 ? a : b;
};
const resize = (x, d) => { x.dur = Q.of(d); x.src = sourceIn(x); };
const SLACK = 1; // seconds: a search by floats looks this much further
// Floats summed from exact lengths are off by far less than this (in seconds): they decide
// whether two items share time unless it is this near.
const FLOAT = 1e-4;
const BLOCK = 64; // a lane keeps the latest end of each run of this many of its items
const pairKey = (p, q) => (p < q ? `${p}\n${q}` : `${q}\n${p}`);
// the time two stretches [a, b) and [c, d) share (none: zero or less)
const common = (a, b, c, d) => (b.cmp(d) < 0 ? b : d).sub(a.cmp(c) > 0 ? a : c);
// the first place in a sorted list of floats whose value is later than v
const after = (list, v) => { let lo = 0; let hi = list.length; while (lo < hi) { const mid = (lo + hi) >> 1; if (list[mid] <= v) lo = mid + 1; else hi = mid; } return lo; };

// Thrown when the work given to the timelines of one guide is spent.
export class Spent extends Refusal {
  constructor() { super({ field: 'timeline', fix: 'working out the steps takes more than cut0 gives one guide' }, 503); }
}

// A map (or set) that reads through to another and keeps its own changes: a copy that costs only
// what changes in it. What it hands out is copied (copy) the first time, so a change to it stays here.
class Over {
  constructor(under, copy = null) { this.under = under; this.mine = new Map(); this.gone = new Set(); this.copy = copy; }
  has(k) { return this.mine.has(k) || (!this.gone.has(k) && this.under.has(k)); }
  // what it holds, not copied: to read only
  peek(k) { return this.mine.has(k) ? this.mine.get(k) : this.gone.has(k) ? undefined : this.under.get(k); }
  get(k) {
    if (this.mine.has(k) || this.gone.has(k) || !this.under.has(k)) return this.mine.get(k);
    const v = this.under.get(k);
    if (!this.copy) return v;
    const c = this.copy(v);
    this.mine.set(k, c);
    return c;
  }
  set(k, v) { this.gone.delete(k); this.mine.set(k, v); return this; }
  add(k) { return this.set(k, true); }
  delete(k) { const had = this.has(k); this.mine.delete(k); this.gone.add(k); return had; }
  *keys() { yield* this.mine.keys(); for (const k of this.under.keys()) if (!this.mine.has(k) && !this.gone.has(k)) yield k; }
  *values() { for (const k of this.keys()) yield this.get(k); }
  *[Symbol.iterator]() { for (const k of this.keys()) yield [k, this.get(k)]; }
}
const peek = (m, k) => (m instanceof Over ? m.peek(k) : m.get(k));

export class Timeline {
  // placements: steps.mjs placementsOf of a version, in storyline order. marks: the version's
  // markers ({ id, on, local }, local in seconds from its item's start). work: what the searches
  // and edits may take, in items looked at ({ left }, shared by the timelines of one guide); past
  // it they throw Spent. frame: the project's frame duration, the least time two connected items
  // of a lane share for them to be over each other.
  constructor(placements, marks = [], work = { left: Infinity }, frame = TOUCH) {
    this.work = work;
    this.frame = Q.of(frame);
    this.frameN = this.frame.toNumber();
    this.noted = []; // the pairs of connected items over each other that edits made or worked on
    this.shares = new Map(); // pairs that may be over each other, by pairKey: the lanes they may share
    this.items = new Map();
    this.lines = new Map([[PRIMARY, []]]);
    this.trans = new Map();
    this.marks = new Map();
    this.conn = new Set(); // the connected items
    this.offs = new Map(); // each storyline's offsets and places, as far as they are worked out
    this.rough = new Map(); // each connected item's offset from its parent's start, as a float
    this.floats = new WeakMap(); // lengths as floats
    this.base = null; // where the primary storyline starts
    const last = new Map(); // each storyline's latest item, and a transition waiting for the next
    const waiting = new Map();
    for (const p of placements.values()) {
      const line = p.rel === 'contained' ? p.parent ?? PRIMARY : null;
      if (p.kind === 'transition') {
        if (line === null) continue;
        const t = { id: p.id, line, l: last.get(line) ?? null, r: null, dur: p.duration, item: p.item };
        this.trans.set(p.id, t);
        waiting.set(line, t);
        continue;
      }
      const node = { id: p.id, kind: p.kind, assets: p.assets, src: p.sourceIn, own0: p.sourceIn ?? ZERO, dur: p.duration, lane: p.lane, item: p.item, map: p.item?._retime ?? null, sourceRate: p.sourceRate, sourceDrop: p.sourceDrop, kids: [], parent: null, anchor: null, line };
      if (line !== null) {
        if (!this.lines.has(line)) this.lines.set(line, []);
        this.lines.get(line).push(p.id);
        if (waiting.has(line)) { waiting.get(line).r = p.id; waiting.delete(line); }
        last.set(line, p.id);
        if (line === PRIMARY && this.base === null) this.base = p.start;
      } else if (p.rel === 'connected' && this.items.has(p.parent)) {
        const host = this.items.get(p.parent);
        node.parent = p.parent;
        node.anchor = host.own0.add(p.start.sub(placements.get(p.parent).start));
        host.kids.push(p.id);
        this.conn.add(p.id);
        if (p.kind === 'storyline') this.lines.set(p.id, []);
      } else continue;
      this.items.set(p.id, node);
    }
    this.base ??= ZERO;
    this.baseN = this.base.toNumber();
    this.marked = new Map(); // the markers on each item
    for (const m of marks) if (this.items.has(m.on)) this.putMark({ id: m.id, on: m.on, at: this.items.get(m.on).own0.add(Q.of(m.local)), item: m });
    this.lanes = new Map(); // each lane's connected items, in the order they start
    this.at = new Map(); // the lane of each connected item there
    this.log = null; // when a list: the connected items that move, change length or go (PRIMARY: any may)
    const by = new Map();
    for (const id of this.conn) {
      const n = this.items.get(id).lane;
      this.at.set(id, n);
      if (this.within(id)) { if (!by.has(n)) by.set(n, []); by.get(n).push([this.roughStart(id), id]); } else this.looseAdd(this.lane(n), id);
    }
    for (const [n, list] of by) this.lane(n).ids = list.sort((a, b) => a[0] - b[0]).map((p) => p[1]);
  }

  // spends work: past what was given, Spent
  spend(n) { if ((this.work.left -= n) < 0) throw new Spent(); }

  // ---- reading ----
  has(id) { return this.items.has(id); }
  get(id) { return this.items.get(id); }
  line(key) { return this.lines.get(key) ?? []; }
  duration(id) {
    const x = this.items.get(id);
    if (x.kind !== 'storyline') return x.dur;
    const n = this.line(id).length;
    return this.offsets(id, n)[n];
  }
  // Where things are. Each storyline keeps its items' places and their offsets from its start,
  // worked out as far as they are asked for; an edit puts them out of date from the place it
  // changes, so steps made from a storyline's start to its end work each out about once.
  kept(key) {
    let o = this.offs.get(key);
    if (!o) this.offs.set(key, (o = { at: [ZERO], ok: 1, num: [0], nok: 1, where: new Map(), seen: 0 }));
    return o;
  }
  offsets(key, upto) {
    const o = this.kept(key);
    const L = this.line(key);
    if (o.ok <= upto) this.spend(upto - o.ok + 1);
    for (; o.ok <= upto; o.ok++) o.at[o.ok] = o.at[o.ok - 1].add(this.items.get(L[o.ok - 1]).dur);
    return o.at;
  }
  // an offset as a float, summed from floats: off by far less than a frame
  roughOffset(key, i) {
    const o = this.kept(key);
    const L = this.line(key);
    if (o.nok <= i) this.spend(i - o.nok + 1);
    for (; o.nok <= i; o.nok++) {
      o.num[o.nok] = o.num[o.nok - 1] + this.float(this.items.get(L[o.nok - 1]).dur);
    }
    return o.num[i];
  }
  float(d) { let n = this.floats.get(d); if (n === undefined) this.floats.set(d, (n = d.toNumber())); return n; }
  // Where a connected item starts, as a float: near enough to rule it out of a search, and kept
  // until its anchor or its parent's own time changes.
  roughStart(id) {
    const x = this.items.get(id); const h = this.items.get(x.parent);
    let r = this.rough.get(id);
    if (!r || r.anchor !== x.anchor || r.own0 !== h.own0) this.rough.set(id, (r = { anchor: x.anchor, own0: h.own0, off: x.anchor.sub(h.own0).toNumber() }));
    if (h.line !== PRIMARY) return this.start(h.id).toNumber() + r.off;
    return this.baseN + this.roughOffset(PRIMARY, this.place(PRIMARY, h.id)) + r.off;
  }
  // an item's place in a storyline (-1: not in it)
  place(key, id) {
    const o = this.kept(key);
    const L = this.line(key);
    const j = o.where.get(id);
    if (j !== undefined && j < o.seen && L[j] === id) return j;
    const from = o.seen;
    for (; o.seen < L.length; o.seen++) { o.where.set(L[o.seen], o.seen); if (L[o.seen] === id) { this.spend(o.seen - from + 1); return o.seen++; } }
    this.spend(o.seen - from);
    return -1;
  }
  // an edit at place i of a storyline: the offsets after it are out of date, and the places from
  // it on unless only its length changes (moved false); so are where the connected items from
  // there on start, or a connected storyline's length. A trial keeps the places it changes (edits).
  touch(key, i, moved = true) {
    if (this.edits) { const r = this.edits.get(key); this.edits.set(key, r ? [Math.min(r[0], i), Math.max(r[1], i)] : [i, i]); }
    if (key === PRIMARY) this.staleFrom(i);
    else if (this.at.has(key)) this.stale(key);
    const o = this.offs.get(key);
    if (!o) return;
    o.ok = Math.max(1, Math.min(o.ok, i + 1));
    o.nok = Math.max(1, Math.min(o.nok, i + 1));
    if (moved) o.seen = Math.max(0, Math.min(o.seen, i));
  }
  // the place in a storyline of the last item that starts at or before an offset (-1: none)
  placeAt(key, u) {
    const L = this.line(key);
    const o = this.kept(key);
    while (o.ok <= L.length && o.at[o.ok - 1].cmp(u) <= 0) this.offsets(key, o.ok);
    let lo = -1; let hi = Math.min(L.length, o.ok) - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (o.at[mid].cmp(u) <= 0) lo = mid; else hi = mid - 1; }
    return lo;
  }
  lineStart(key) { return key === PRIMARY ? this.base : this.start(key); }
  start(id) {
    const x = this.items.get(id);
    if (!x) throw new Refusal({ field: 'timeline', fix: 'an item these steps work on is not in cut0\'s copy of the timeline, so cut0 cannot give the steps for this change' });
    if (x.line !== null) { const i = this.place(x.line, id); return this.lineStart(x.line).add(this.offsets(x.line, i)[i]); }
    return this.start(x.parent).add(x.anchor.sub(this.items.get(x.parent).own0));
  }
  end(id) { return this.start(id).add(this.duration(id)); }
  get length() { const n = this.line(PRIMARY).length; return this.offsets(PRIMARY, n)[n]; }
  // every item's start at once
  layout() {
    const pos = new Map();
    const along = (key, base) => { const L = this.line(key); const at = this.offsets(key, L.length); L.forEach((id, i) => pos.set(id, base.add(at[i]))); };
    along(PRIMARY, this.base);
    for (const id of this.conn) {
      const x = this.items.get(id);
      const s = (pos.get(x.parent) ?? this.start(x.parent)).add(x.anchor.sub(this.items.get(x.parent).own0));
      pos.set(id, s);
      if (x.kind === 'storyline') along(id, s);
    }
    return pos;
  }
  // the item of the primary storyline under a time: the later one at an edit point, the last at the end
  under(t) {
    const L = this.line(PRIMARY);
    if (!L.length) return null;
    const u = Q.of(t).sub(this.base);
    const i = this.placeAt(PRIMARY, u);
    return i >= 0 && this.offsets(PRIMARY, i + 1)[i + 1].cmp(u) > 0 ? L[i] : L.at(-1);
  }
  // The items that may start near a time or run over it (near: whether two times are one): in the
  // primary storyline and each connected storyline within a second of it, the item under the time
  // and those next to it that start near it; and the connected items within a second of it for
  // which test(item, id) holds.
  nearby(t, near, test = () => true) {
    const out = [];
    const T = Q.of(t); const u = T.toNumber();
    const close = [...this.lanes.keys()].flatMap((n) => this.span(n, u - SLACK, u + SLACK).map(([id]) => id));
    for (const key of [PRIMARY, ...close.filter((id) => this.lines.has(id))]) {
      const L = this.line(key); const base = this.lineStart(key);
      const i = this.placeAt(key, T.sub(base));
      const at = (j) => base.add(this.offsets(key, j)[j]);
      if (i >= 0) out.push(L[i]);
      for (let j = i - 1; j >= 0 && near(at(j), T); j--) out.push(L[j]);
      for (let j = i + 1; j < L.length && near(at(j), T); j++) out.push(L[j]);
    }
    for (const id of close) if (test(this.items.get(id), id)) out.push(id);
    return out;
  }
  // what holds an item: a storyline's key and its place in it, or the item it is connected to
  where(id) {
    const x = this.items.get(id);
    if (x.line !== null) return { line: x.line, index: this.line(x.line).indexOf(id) };
    return { parent: x.parent, lane: x.lane };
  }

  // ---- each lane's connected items ----
  // A lane keeps its connected items in the order they start, with each one's start and end, the
  // latest end of those up to it, and the latest end of each run of BLOCK of them, as floats,
  // worked out as far as they are asked for (ok); an edit puts them out of date from where it is.
  // The order holds while each starts within the item of the primary storyline it is connected
  // to, as Final Cut Pro keeps it; one that does not is loose, and kept apart (looseAdd). Items of
  // a lane may share time (a library holds such lanes below the primary storyline), so a search
  // passes over a run none of whose items reaches it.
  lane(n) {
    let x = this.lanes.get(n);
    if (!x) this.lanes.set(n, (x = { ids: [], s: [], e: [], m: [], mi: [], b: [], g: [], ok: 0, dk: 0, loose: new Set(), lz: { ids: [], s: [], e: [], from: Infinity, lead: 0, len: 0, far: new Set() } }));
    return x;
  }
  // A lane's loose items, in the order they start, with their starts and ends as floats, worked out
  // afresh from a time on (from) once an edit may have moved them; with the most any starts before
  // the item of the primary storyline it hangs on (lead) and the longest (len), so an edit there
  // puts out of date only those after it, and a search by time looks only near it. One that hangs
  // on an item outside the primary storyline is far, and looked at each time.
  looseAdd(x, id) {
    x.loose.add(id);
    const h = this.items.get(this.items.get(id).parent);
    if (h.line !== PRIMARY) { x.lz.far.add(id); return; }
    this.looseFresh(x);
    const z = x.lz; const [s, e] = this.roughSpan(id);
    z.lead = Math.max(z.lead, this.baseN + this.roughOffset(PRIMARY, this.place(PRIMARY, h.id)) - s);
    z.len = Math.max(z.len, e - s);
    const j = after(z.s, s);
    z.ids.splice(j, 0, id); z.s.splice(j, 0, s); z.e.splice(j, 0, e);
    this.spend(1);
  }
  looseDrop(x, id) {
    if (!x.loose.delete(id)) return false;
    const z = x.lz;
    if (!z.far.delete(id)) { const j = z.ids.indexOf(id); z.ids.splice(j, 1); z.s.splice(j, 1); z.e.splice(j, 1); }
    if (!z.ids.length) { z.lead = 0; z.len = 0; z.from = Infinity; }
    return true;
  }
  looseFresh(x) {
    const z = x.lz;
    if (z.from === Infinity) return;
    const j = after(z.s, z.from - FLOAT);
    const tail = z.ids.slice(j).map((id) => [id, ...this.roughSpan(id)]).sort((p, q) => p[1] - q[1]);
    this.spend(tail.length);
    z.from = Infinity;
    if (!tail.length) return;
    // what moved earlier than the rest is put in order with it
    if (j && tail[0][1] < z.s[j - 1]) {
      const all = z.ids.slice(0, j).map((id, i) => [id, z.s[i], z.e[i]]).concat(tail).sort((p, q) => p[1] - q[1]);
      this.spend(all.length);
      z.ids = all.map((p) => p[0]); z.s = all.map((p) => p[1]); z.e = all.map((p) => p[2]);
      return;
    }
    z.ids.length = j; z.s.length = j; z.e.length = j;
    for (const [id, s, e] of tail) { z.ids.push(id); z.s.push(s); z.e.push(e); }
  }
  within(id) {
    const x = this.items.get(id); const h = this.items.get(x.parent);
    if (!h || h.line !== PRIMARY) return false;
    const off = x.anchor.sub(h.own0);
    return off.n >= 0n && off.cmp(this.duration(h.id)) <= 0;
  }
  // where a connected item starts and ends, as floats
  roughSpan(id) {
    const it = this.items.get(id); const s = this.roughStart(id);
    return [s, s + (it.kind === 'storyline' ? this.roughOffset(id, this.line(id).length) : this.float(it.dur))];
  }
  ahead(x) {
    const [s, e] = this.roughSpan(x.ids[x.ok]);
    x.s[x.ok] = s;
    x.e[x.ok] = e;
    x.ok++;
    this.spend(1);
  }
  // The latest ends, and each run's latest end and longest free stretch (from where all before one
  // of its items end to that item's start), of the first upto items (worked out by ahead), from the start of the
  // run where they are out of date (dk). Each is a step on floats, so a run of BLOCK of them counts
  // as one item looked at.
  derive(x, upto) {
    if (x.dk >= upto) return;
    const from = x.dk - (x.dk % BLOCK);
    this.spend(Math.ceil((upto - from) / BLOCK));
    for (let k = from; k < upto; k++) {
      const e = x.e[k];
      x.m[k] = k ? Math.max(x.m[k - 1], e) : e;
      x.mi[k] = k && x.m[k - 1] >= e ? x.mi[k - 1] : k; // the item that ends latest so far
      const kb = Math.floor(k / BLOCK);
      x.b[kb] = k % BLOCK ? Math.max(x.b[kb], e) : e;
      // the longest stretch before an item of the run, from where all before it end
      if (k % BLOCK === 0) x.g[kb] = -Infinity;
      if (k) x.g[kb] = Math.max(x.g[kb], x.s[k] - x.m[k - 1]);
    }
    x.dk = upto;
  }
  // the first place in a lane whose item starts later than u (a float)
  seek(x, u) {
    while (x.ok < x.ids.length && (x.ok === 0 || x.s[x.ok - 1] <= u)) this.ahead(x);
    let lo = 0; let hi = x.ok;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (x.s[mid] > u) hi = mid; else lo = mid + 1; }
    return lo;
  }
  // The connected items of a lane that may be over a stretch (floats), each with its start and
  // end as floats: those that start by its end and end after its start, in the order they start,
  // then the loose ones.
  span(n, a, b) {
    const x = this.lane(n);
    const top = this.seek(x, b) - 1;
    this.derive(x, top + 1);
    const hit = [];
    let i = top; let looked = 0;
    for (; i >= 0 && x.m[i] > a; looked++) {
      if (i % BLOCK === BLOCK - 1 && x.b[(i - BLOCK + 1) / BLOCK] <= a) { i -= BLOCK; continue; }
      if (x.e[i] > a) hit.push(i);
      i--;
    }
    const out = [];
    for (let j = hit.length - 1; j >= 0; j--) out.push([x.ids[hit[j]], x.s[hit[j]], x.e[hit[j]]]);
    if (x.loose.size) {
      if (x.lz.from !== Infinity) this.looseFresh(this.lane(n));
      const z = x.lz;
      for (let j = after(z.s, b) - 1; j >= 0 && z.s[j] > a - z.len; j--, looked++) if (z.e[j] > a) out.push([z.ids[j], z.s[j], z.e[j]]);
      for (const id of z.far) { const [s, e] = this.roughSpan(id); looked++; if (s <= b && e > a) out.push([id, s, e]); }
    }
    this.spend(looked);
    return out;
  }
  index(id) {
    const n = this.items.get(id).lane; const x = this.lane(n);
    this.at.set(id, n);
    this.log?.push(id);
    if (!this.within(id)) { this.looseAdd(x, id); return; }
    // the others keep their starts and ends; what is worked out from them is out of date from it
    const j = this.seek(x, this.roughStart(id));
    x.ids.splice(j, 0, id);
    if (j < x.ok) { const [s, e] = this.roughSpan(id); x.s.splice(j, 0, s); x.e.splice(j, 0, e); x.ok++; }
    x.dk = Math.min(x.dk, j);
  }
  unindex(id) {
    const n = this.at.get(id);
    if (n === undefined) return;
    this.at.delete(id);
    this.log?.push(id);
    const x = this.lane(n);
    if (this.looseDrop(x, id)) return;
    const j = x.ids.indexOf(id);
    x.ids.splice(j, 1);
    if (j < x.ok) { x.s.splice(j, 1); x.e.splice(j, 1); x.ok--; }
    x.dk = Math.min(x.dk, j);
  }
  reindex(id) { this.unindex(id); this.index(id); }
  // Items that move together (the connected items of a clip that moves) to their new places in
  // their lanes: all out first, so none is put back by one still at its old place.
  rehome(ids) { for (const k of ids) this.unindex(k); for (const k of ids) this.index(k); }
  join(id) { this.conn.add(id); this.index(id); }
  // a connected item's length changes: the latest ends from it on are out of date
  stale(id) {
    const n = this.at.get(id);
    this.log?.push(id);
    if (peek(this.lanes, n).loose.has(id)) {
      const z = peek(this.lanes, n).lz; const j = z.ids.indexOf(id);
      if (j >= 0 && z.s[j] < z.from) this.lane(n).lz.from = z.s[j];
      return;
    }
    const j = peek(this.lanes, n).ids.indexOf(id);
    if (j < peek(this.lanes, n).ok) { const x = this.lane(n); x.ok = j; x.dk = Math.min(x.dk, j); }
  }
  // an edit at place i of the primary storyline: what is connected from there on may move
  staleFrom(i) {
    this.log?.push(PRIMARY);
    let u = null;
    for (const n of [...this.lanes.keys()]) {
      const y = peek(this.lanes, n);
      const z = y.lz;
      if (z.ids.length) {
        u ??= this.baseN + this.roughOffset(PRIMARY, i) - SLACK;
        const v = u - z.lead;
        if (z.s.at(-1) >= v && v < z.from) this.lane(n).lz.from = v;
      }
      if (!y.ok) continue;
      u ??= this.baseN + this.roughOffset(PRIMARY, i) - SLACK;
      if (y.s[y.ok - 1] < u) continue;
      const x = this.lane(n);
      let lo = 0; let hi = x.ok;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (x.s[mid] < u) lo = mid + 1; else hi = mid; }
      x.ok = lo; x.dk = Math.min(x.dk, lo);
    }
  }
  // The start nearest t of a stretch of a lane w long, between from and to (exact), where none of the
  // items in order is (test(u) says whether one at u is free, loose items and all), or null. The
  // stretches are between the items in order: from where all before an item end to where it
  // starts. They are looked at outward from t, each way, passing over runs with none as long.
  freeNear(lane, t, w, from, to, test) {
    const x = this.lane(lane); const n = x.ids.length;
    const T = Q.of(t); const tn = T.toNumber(); const wn = Q.of(w).toNumber() - FLOAT;
    const fill = (j) => { while (x.ok <= j && x.ok < n) this.ahead(x); this.derive(x, Math.min(j + 1, x.ok)); };
    // stretch j: after item j (-1: before the first) up to item j + 1 (n: the end)
    const left = (j) => (j < 0 ? from : this.end(x.ids[x.mi[j]]));
    const right = (j) => (j + 1 < n ? this.start(x.ids[j + 1]) : to);
    const size = (j) => (j + 1 < n ? x.s[j + 1] : Infinity) - (j < 0 ? -Infinity : x.m[j]);
    const j0 = this.seek(x, tn) - 1;
    let up = null;
    for (let j = j0; j < n; j++) {
      fill(j + 1);
      this.spend(1);
      // a run of items none of which has a stretch as long before it
      if ((j + 1) % BLOCK === 0 && j + BLOCK < n) { fill(j + BLOCK); if (x.g[(j + 1) / BLOCK] < wn) { j += BLOCK - 1; continue; } }
      if (size(j) < wn) continue;
      const a = left(j); const u = a.cmp(T) > 0 ? a : T;
      if (u.add(w).cmp(right(j)) <= 0 && test(u)) { up = u; break; }
    }
    let down = null;
    for (let j = Math.min(j0, n - 1); j >= -1; j--) {
      this.spend(1);
      if (j >= BLOCK - 2 && (j + 2) % BLOCK === 0 && x.g[(j + 2) / BLOCK - 1] < wn) { j -= BLOCK - 1; continue; }
      if (size(j) < wn) continue;
      const b = right(j).sub(w); const u = b.cmp(T) < 0 ? b : T;
      if (u.cmp(left(j)) >= 0 && test(u)) { down = u; break; }
    }
    if (!up || !down) return up ?? down;
    return T.sub(down).cmp(up.sub(T)) <= 0 ? down : up;
  }
  // where the last of a lane's items ends (null: none)
  lastEnd(lane) {
    const x = this.lane(lane); const n = x.ids.length;
    while (x.ok < n) this.ahead(x);
    this.derive(x, n);
    const ends = [...(n ? [this.end(x.ids[x.mi[n - 1]])] : []), ...[...x.loose].map((id) => this.end(id))];
    return ends.length ? ends.reduce((p, q) => (q.cmp(p) > 0 ? q : p)) : null;
  }
  // the connected items of a lane, in the order they start, then the loose ones
  inLane(n) { const x = peek(this.lanes, n); return x ? [...x.ids, ...x.loose] : []; }
  // The connected items in a lane over a stretch of time (to null: to the end), other than those
  // named, in the order they start: a connected storyline holds its lane over all its clips. One
  // that shares less than a frame with the stretch only touches it.
  holding(lane, from, to, except = []) {
    const a = Q.of(from); const b = to === null ? null : Q.of(to); const an = a.toNumber(); const bn = b === null ? Infinity : b.toNumber();
    const out = [];
    for (const [id, s, e] of this.span(lane, an - SLACK, bn + SLACK)) {
      if (except.includes(id)) continue;
      const d = Math.min(e, bn) - Math.max(s, an);
      if (Math.abs(d - this.frameN) > FLOAT) { if (d > this.frameN) out.push(id); continue; }
      const t = this.start(id); const f = t.add(this.duration(id));
      const lo = t.cmp(a) > 0 ? t : a; const hi = b === null || f.cmp(b) < 0 ? f : b;
      if (hi.sub(lo).cmp(this.frame) >= 0) out.push(id);
    }
    return out;
  }
  // Whether two connected items are over each other: in one lane, sharing a frame or more (by
  // floats, unless it is near a frame).
  over(p, q) {
    if (!this.at.has(p) || !this.at.has(q) || this.at.get(p) !== this.at.get(q)) return false;
    const [a, b] = this.roughSpan(p); const [c, d] = this.roughSpan(q);
    const n = Math.min(b, d) - Math.max(a, c);
    if (Math.abs(n - this.frameN) > FLOAT) return n > this.frameN;
    const sp = this.start(p); const sq = this.start(q); const ep = sp.add(this.duration(p)); const eq = sq.add(this.duration(q));
    return (ep.cmp(eq) < 0 ? ep : eq).sub(sp.cmp(sq) > 0 ? sp : sq).cmp(this.frame) >= 0;
  }
  // The pairs of connected items over each other in one lane, each pair in the order they start,
  // with the lane.
  overlaps() {
    const pos = this.layout();
    const lanes = new Map();
    for (const id of this.conn) {
      const lane = this.items.get(id).lane; const t = pos.get(id);
      if (!lanes.has(lane)) lanes.set(lane, []);
      lanes.get(lane).push({ id, t, e: t.add(this.duration(id)) });
    }
    const out = [];
    for (const [lane, L] of lanes) {
      L.sort((a, b) => a.t.cmp(b.t));
      let open = [];
      for (const x of L) {
        open = open.filter((o) => o.e.sub(x.t).cmp(this.frame) >= 0);
        for (const o of open) if (x.e.sub(x.t).cmp(this.frame) >= 0) out.push([o.id, x.id, lane]);
        open.push(x);
      }
    }
    return out;
  }
  // Pairs that may be over each other, as they are in a version (overlaps()): an edit that puts
  // one over the other is noted, not a clash.
  allow(pairs) { for (const [p, q, lane] of pairs) { const k = pairKey(p, q); if (!this.shares.has(k)) this.shares.set(k, new Set()); this.shares.get(k).add(lane); } }
  // whether two items may be over each other in a lane
  shared(p, q, lane) { return p !== null && q !== null && !!this.shares.get(pairKey(p, q))?.has(lane); }
  // A copy to try an edit on before it is made, costing about what the edit changes: it reads
  // through to this timeline and copies what the edit touches. It holds no transitions or
  // markers, which move nothing.
  trial() {
    this.spend(1);
    return Object.assign(Object.create(Timeline.prototype), {
      work: this.work, base: this.base, baseN: this.baseN, floats: this.floats, frame: this.frame, frameN: this.frameN, shares: this.shares,
      trans: new Map(), marks: new Map(), marked: new Map(), edits: new Map(), noted: [], parent: this,
      items: new Over(this.items, (x) => ({ ...x, kids: [...x.kids] })),
      lines: new Over(this.lines, (L) => [...L]),
      conn: new Over(this.conn),
      offs: new Over(this.offs, (o) => ({ ...o, at: o.at.slice(0, o.ok), num: o.num.slice(0, o.nok), where: new Over(o.where) })),
      rough: new Over(this.rough),
      lanes: new Over(this.lanes, (x) => ({ ids: [...x.ids], s: x.s.slice(0, x.ok), e: x.e.slice(0, x.ok), m: x.m.slice(0, x.dk), mi: x.mi.slice(0, x.dk), b: x.b.slice(0, Math.floor(x.dk / BLOCK)), g: x.g.slice(0, Math.floor(x.dk / BLOCK)), ok: x.ok, dk: x.dk, loose: new Set(x.loose), lz: { ...x.lz, ids: [...x.lz.ids], s: [...x.lz.s], e: [...x.lz.e], far: new Set(x.lz.far) } })),
      at: new Over(this.at),
    });
  }
  // After an edit made on a trial: two connected items it puts over each other in one lane that
  // were not before and may not be (shared), the one that starts first first, or null. Those it
  // puts over each other that may be are noted. What comes after the places an edit changes in the
  // primary storyline moves all alike, by as much as the storyline's length changes, so only these
  // can be: an item connected to a place it changes, against any other; a connected storyline
  // whose length it changes; a loose item; and an item after those places that, moved earlier,
  // comes to share time with one before them that reaches past them.
  clash() {
    const was = this.parent;
    const seen = new Set();
    const judge = (p, q) => {
      const k = pairKey(p, q);
      if (seen.has(k)) return null;
      seen.add(k);
      this.spend(1);
      if (!this.over(p, q) || (was.has(p) && was.has(q) && was.over(p, q))) return null;
      if (this.shared(p, q, this.at.get(p))) { this.noted.push([p, q, true]); return null; }
      return this.start(p).cmp(this.start(q)) <= 0 ? [p, q] : [q, p];
    };
    const held = (id) => {
      const [s, e] = this.roughSpan(id);
      for (const [h] of this.span(this.at.get(id), s, e)) { const p = h !== id && judge(id, h); if (p) return p; }
      return null;
    };
    let shift = null; // the places of the primary storyline the edit changed, and how far what is after them moved
    for (const [key, [lo, hi]] of this.edits) {
      if (key !== PRIMARY) { const p = this.at.has(key) && held(key); if (p) return p; continue; }
      shift = [lo, hi, 0, Infinity];
      const L = this.line(PRIMARY);
      for (let i = lo; i <= Math.min(hi, L.length - 1); i++) for (const k of this.items.get(L[i]).kids) if (this.at.has(k)) { const p = held(k); if (p) return p; }
      if (hi + 1 >= L.length) continue;
      // how far what comes after the places changed moved: as far as the first item after them
      // that was in the storyline before (not a piece the edit cut)
      const B = this.baseN + this.roughOffset(PRIMARY, hi + 1); const F = this.frameN;
      let d = -Infinity;
      for (let j = hi + 1; j < L.length && j <= hi + 3; j++) {
        if (was.get(L[j])?.line !== PRIMARY) continue;
        d = this.roughOffset(PRIMARY, j) - was.roughOffset(PRIMARY, was.place(PRIMARY, L[j]));
        break;
      }
      shift[2] = d; shift[3] = B;
      if (d > FLOAT) continue;
      // moved d earlier, X comes to share a frame with S, which starts before it and reaches past
      // the places changed, when X now starts no later than a frame before S ends and did not before
      for (const n of [...this.lanes.keys()]) {
        const x = this.lane(n);
        for (const [id, , e] of this.span(n, B + F - FLOAT, B)) {
          const to = this.seek(x, e - F + FLOAT);
          for (let j = this.seek(x, e - F + d - FLOAT); j < to; j++) { const p = judge(id, x.ids[j]); if (p) return p; }
        }
      }
    }
    // A loose item is looked at when it moved against the others: what it hangs on is in a
    // connected storyline the edit changes, or after the places changed, which moved (one on a
    // place changed was looked at above); or when what moved comes into its reach: moved earlier,
    // past where it now starts, a frame on; moved later, past where it started.
    const earlier = shift && shift[2] < -FLOAT;
    const later = shift && shift[2] > FLOAT;
    const reach = earlier ? shift[3] + this.frameN - FLOAT : later ? shift[3] - shift[2] - FLOAT : Infinity;
    const moved = (id) => {
      const x = this.items.get(id);
      if (x.line === PRIMARY) return (earlier || later) && this.place(PRIMARY, id) > shift[1];
      return x.line === null ? moved(x.parent) : this.edits.has(x.line) || moved(x.line);
    };
    for (const n of [...this.lanes.keys()]) {
      const y = peek(this.lanes, n);
      if (!y.loose.size) continue;
      for (const id of [...y.lz.far]) { this.spend(1); if (moved(id)) { const p = held(id); if (p) return p; } }
      if (!earlier && !later) continue;
      // those after the places changed start no earlier than lead before them; those that reach
      // past them start no earlier than len before that
      const x = this.lane(n); this.looseFresh(x);
      const z = x.lz;
      for (let j = after(z.s, Math.min(shift[3] - z.lead, reach - z.len) - SLACK); j < z.ids.length; j++) {
        const id = z.ids[j];
        this.spend(1);
        if (z.e[j] > reach || moved(id)) { const p = held(id); if (p) return p; }
      }
    }
    return null;
  }
  // Final Cut Pro moves a connected item that lands over another in its lane to another lane, and
  // its guide does not say which; and a library may hold two that share time in a lane, which it
  // shows as it lays them out. Each pair an edit leaves an item over is noted, so the step that
  // makes it can say to look where Final Cut Pro puts it.
  // was: where the item was before the edit (spanOf), so a pair it was over then, and still is, is
  // noted as one the edit works on rather than makes.
  guard(id, was = null) {
    const x = this.items.get(id);
    if (x.line !== null || !x.parent) return;
    const t = this.start(id);
    for (const k of this.holding(x.lane, t, t.add(this.duration(id)), [id])) {
      const made = !was || was.lane !== x.lane || common(was.s, was.e, this.start(k), this.end(k)).cmp(this.frame) < 0;
      this.noted.push([id, k, made]);
    }
  }
  // A connected item's lane, start and end, for guard; null for any other.
  spanOf(id) {
    const x = this.items.get(id);
    return x.line === null && x.parent ? { lane: x.lane, s: this.start(id), e: this.end(id) } : null;
  }
  before(id) { const w = this.where(id); return w.line !== undefined && w.index > 0 ? this.line(w.line)[w.index - 1] : null; }
  after(id) { const w = this.where(id); return w.line !== undefined ? this.line(w.line)[w.index + 1] ?? null : null; }
  ownAt(id, t) { return this.items.get(id).own0.add(Q.of(t).sub(this.start(id))); }
  markAt(id) { const m = this.marks.get(id); return this.start(m.on).add(m.at.sub(this.items.get(m.on).own0)); }
  transitionAt(line, l, r) { for (const t of this.trans.values()) if (t.line === line && t.l === l && t.r === r) return t; return null; }
  // where a transition is: the edit point it is on
  pointOf(id) {
    const t = this.trans.get(id);
    if (t.r) return this.start(t.r);
    return t.l ? this.end(t.l) : this.base;
  }

  // ---- edits, each as Final Cut Pro does it; each returns the ids of what went with it ----
  // An item changes length or own time: in a storyline, where what comes after it starts is out of
  // date; a connected one takes its new place in its lane; one connected to it that starts
  // outside it after the change, or within it again, is loose or in order again.
  resized(id) {
    const x = this.items.get(id);
    if (x.line !== null) this.touch(x.line, this.place(x.line, id), false);
    else if (this.at.has(id)) this.reindex(id);
    for (const k of x.kids) if (this.at.has(k) && this.within(k) === peek(this.lanes, this.at.get(k)).loose.has(k)) this.reindex(k);
  }
  // items that go: no longer connected, and the storylines among them no longer kept
  forget(ids) { for (const k of ids) { this.unindex(k); this.conn.delete(k); this.offs.delete(k); this.rough.delete(k); } }
  // Transitions on edit points that are no longer there go: the edit point a transition is on is
  // the two items it joins being next to each other (or an item opening or closing the storyline).
  tidy(line) {
    const L = this.line(line);
    const gone = [];
    for (const t of [...this.trans.values()]) {
      if (t.line !== line) continue;
      const i = t.l === null ? -1 : L.indexOf(t.l);
      const j = t.r === null ? L.length : L.indexOf(t.r);
      if ((t.l !== null && i < 0) || (t.r !== null && j < 0) || j !== i + 1) { this.trans.delete(t.id); gone.push(t.id); }
    }
    return gone;
  }
  // Delete: an item of a storyline ripples what comes after it, and its connected items, markers
  // and transitions go with it. A connected item goes alone.
  delete(id) {
    const x = this.items.get(id);
    const inner = [...this.kidsDeep(id), ...(x.kind === 'storyline' ? this.line(id) : [])];
    const gone = [...inner];
    for (const k of [id, ...inner]) gone.push(...this.marksOn(k));
    for (const k of gone) { this.items.delete(k); this.dropMark(k); this.lines.delete(k); }
    if (x.line !== null) {
      const L = this.line(x.line);
      const i = L.indexOf(id);
      L.splice(i, 1);
      this.touch(x.line, i);
      gone.push(...this.tidy(x.line));
    } else {
      const host = this.items.get(x.parent);
      host.kids.splice(host.kids.indexOf(id), 1);
    }
    this.items.delete(id);
    this.lines.delete(id);
    this.forget([id, ...gone]);
    return gone;
  }
  kidsDeep(id) { return (this.items.get(id)?.kids ?? []).flatMap((k) => [k, ...this.line(k)]); }
  marksOn(id) { return [...(this.marked.get(id) ?? [])]; }
  putMark(m) { this.marks.set(m.id, m); if (!this.marked.has(m.on)) this.marked.set(m.on, new Set()); this.marked.get(m.on).add(m.id); }
  dropMark(id) { const m = this.marks.get(id); if (!m) return; this.marks.delete(id); this.marked.get(m.on).delete(id); }
  markOn(m, on) { this.marked.get(m.on).delete(m.id); m.on = on; if (!this.marked.has(on)) this.marked.set(on, new Set()); this.marked.get(on).add(m.id); }
  // Replace with Gap: a gap as long as the item takes its place, and the connected items and the
  // transitions it had are the gap's.
  replaceWithGap(id, gapId, item = null) {
    const x = this.items.get(id);
    const gap = { id: gapId, kind: 'gap', assets: null, src: null, own0: ZERO, dur: x.dur, lane: 0, item, kids: x.kids, parent: null, anchor: null, line: x.line };
    for (const k of x.kids) { const c = this.items.get(k); c.anchor = c.anchor.sub(x.own0); c.parent = gapId; }
    const gone = this.marksOn(id);
    for (const m of gone) this.dropMark(m);
    const L = this.line(x.line);
    const i = L.indexOf(id);
    L[i] = gapId;
    this.touch(x.line, i);
    for (const t of this.trans.values()) { if (t.l === id) t.l = gapId; if (t.r === id) t.r = gapId; }
    this.items.delete(id);
    this.items.set(gapId, gap);
    return gone;
  }
  // Lift from Storyline: the clip leaves a gap of its length and is connected above it, in lane 1.
  lift(id, gapId, item = null) {
    const x = this.items.get(id);
    const marks = this.marksOn(id).map((k) => this.marks.get(k));
    for (const m of marks) this.dropMark(m.id);
    this.replaceWithGap(id, gapId, item);
    Object.assign(x, { line: null, parent: gapId, anchor: ZERO, lane: 1, kids: [] });
    this.items.get(gapId).kids.push(id);
    this.items.set(id, x);
    this.join(id);
    for (const m of marks) this.putMark(m);
    this.guard(id);
    return [];
  }
  // Blade at k into the item: two pieces, the first `first` and the second `second` (one of them
  // the item's own id). Connected items and markers go to the piece their anchor is in; a
  // transition at the start stays with the first piece, one at the end goes with the second.
  blade(id, k, first, second) {
    const x = this.items.get(id);
    const own = x.own0.add(k);
    const a = { ...x, id: first, dur: Q.of(k), kids: [] };
    const b = { ...x, id: second, dur: x.dur.sub(k), src: x.src === null ? null : x.src.add(k), own0: own, kids: [], map: x.map && { ...x.map, start: x.map.start.add(k) } };
    a.src = sourceIn(a); b.src = sourceIn(b);
    for (const c of x.kids) { const n = this.items.get(c); (n.anchor.cmp(own) >= 0 ? b : a).kids.push(c); }
    this.items.delete(id);
    this.items.set(first, a);
    this.items.set(second, b);
    for (const c of b.kids) this.items.get(c).parent = second;
    for (const c of a.kids) this.items.get(c).parent = first;
    for (const k of this.marksOn(id)) { const m = this.marks.get(k); this.markOn(m, m.at.cmp(own) >= 0 ? second : first); }
    for (const t of this.trans.values()) { if (t.r === id) t.r = first; if (t.l === id) t.l = second; }
    const L = this.line(x.line);
    const i = L.indexOf(id);
    L.splice(i, 1, first, second);
    this.touch(x.line, i);
    return [];
  }
  // Trim the start k later in the item's own time (earlier when k is negative). In a storyline the
  // start stays put and what comes after ripples; a connected item's start moves. by: how much the
  // trim takes off the timeline, when that is not k: whole frames of the project, from a source at
  // another rate. The item then opens by later in its content, and what is connected to it moves
  // as much, while its source in-point is k later.
  trimStart(id, k, by = k) {
    const x = this.items.get(id); const was = this.spanOf(id);
    if (x.src !== null) x.src = x.src.add(k);
    if (x.map) x.map = { ...x.map, start: x.map.start.add(k) };
    x.own0 = x.own0.add(by);
    resize(x, x.dur.sub(by));
    if (x.line === null) x.anchor = x.anchor.add(by);
    this.resized(id);
    this.guard(id, was);
    return [];
  }
  // Trim the end, or Change Duration: the item becomes d long; in a storyline what comes after ripples.
  setDuration(id, d) { const was = this.spanOf(id); resize(this.items.get(id), d); this.resized(id); this.guard(id, was); return []; }
  // A speed change: the clip becomes d long and plays its source through the map (none: at 100%).
  retime(id, d, map) { const x = this.items.get(id); const was = this.spanOf(id); x.map = map; resize(x, d); this.resized(id); this.guard(id, was); return []; }
  setTransition(id, d) { this.trans.get(id).dur = Q.of(d); return []; }
  // Roll the edit point after an item d later: it is longer and the next item as much shorter,
  // starting d later in its source.
  roll(id, d) {
    const a = this.items.get(id); const b = this.items.get(this.after(id));
    resize(a, a.dur.add(d));
    this.resized(id);
    this.trimStart(b.id, d);
    return [];
  }
  // Slide an item d later: the item before it is as much longer and the one after as much shorter.
  slide(id, d) {
    const a = this.items.get(this.before(id));
    resize(a, a.dur.add(d));
    this.resized(a.id);
    this.trimStart(this.after(id), d);
    return [];
  }
  // Slip: the item shows its source from src on (a retimed one through map, the time map it is
  // given); connected items stay where they are in the timeline.
  slip(id, src, map = null) {
    const x = this.items.get(id);
    const d = x.map && map ? map.start.sub(x.map.start) : Q.of(src).sub(x.src);
    for (const k of x.kids) { const c = this.items.get(k); c.anchor = c.anchor.add(d); }
    x.src = Q.of(src); x.own0 = x.own0.add(d); x.map = map;
    return [];
  }
  // Replace: other media in the item's place, as long as the range marked; connected items keep
  // their place in it, as far from its start as they were, and its markers go.
  replace(id, { assets, src, dur, item, sourceRate = null, sourceDrop = null, map = null }) {
    const x = this.items.get(id); const was = this.spanOf(id);
    const own = src ?? ZERO;
    for (const k of x.kids) { const c = this.items.get(k); c.anchor = own.add(c.anchor.sub(x.own0)); }
    const gone = this.marksOn(id);
    for (const m of gone) this.dropMark(m);
    Object.assign(x, { assets, src, own0: own, dur: Q.of(dur), item, sourceRate, sourceDrop, map });
    this.resized(id);
    this.guard(id, was);
    return gone;
  }
  // Insert into a storyline at a place: the transition on that edit point goes.
  insert(line, index, node) {
    const L = this.line(line);
    const t = this.transitionAt(line, L[index - 1] ?? null, L[index] ?? null);
    if (t) this.trans.delete(t.id);
    L.splice(index, 0, node.id);
    this.touch(line, index);
    this.items.set(node.id, { kids: [], parent: null, anchor: null, lane: 0, map: null, ...node, own0: node.own0 ?? node.src ?? ZERO, line });
    if (node.kind === 'storyline') { this.lines.set(node.id, []); this.offs.delete(node.id); }
    return t ? [t.id] : [];
  }
  // Connect at a time: to the item of the primary storyline under it (the later one at an edit
  // point), at the matching point of its own time, in a lane. was: where it was before, when moved.
  connect(node, t, lane, was = null) {
    const host = this.under(t);
    const n = { kids: [], map: null, ...node, own0: node.own0 ?? node.src ?? ZERO, line: null, parent: host, lane, anchor: this.ownAt(host, t) };
    this.items.set(n.id, n);
    this.items.get(host).kids.push(n.id);
    if (n.kind === 'storyline' && !this.lines.has(n.id)) this.lines.set(n.id, []);
    this.join(n.id);
    this.guard(n.id, was);
    return [];
  }
  // Move a connected item so it starts at t in a lane: it connects to what is under its first frame.
  move(id, t, lane) {
    const x = this.items.get(id); const was = this.spanOf(id);
    const host = this.items.get(x.parent);
    host.kids.splice(host.kids.indexOf(id), 1);
    this.unindex(id);
    const kids = x.kids;
    this.connect({ ...x, kids }, t, lane, was);
    return [];
  }
  // A connected item, or a clip of a connected storyline, dragged to an edit point of a storyline:
  // in effect an insert there, and the transition on that edit point goes; the storyline it leaves
  // closes up, and the transitions on its edges go.
  moveIn(id, line, index) {
    const x = this.items.get(id);
    const gone = [];
    if (x.line !== null) gone.push(...this.takeOut(id).gone);
    else {
      const host = this.items.get(x.parent);
      host.kids.splice(host.kids.indexOf(id), 1);
      this.items.delete(id);
      this.forget([id]);
    }
    gone.push(...this.insert(line, index, { ...x, parent: null, anchor: null, lane: 0 }));
    this.rehome(x.kids);
    return gone;
  }
  // Break Apart Clip Items on a connected storyline: its clips are connected items where they play,
  // in its lane, each on the item of the primary storyline under its first frame; the transitions
  // in it go.
  breakApart(id) {
    const x = this.items.get(id);
    const at = this.line(id).map((k) => [this.items.get(k), this.start(k)]);
    const gone = [...this.trans.values()].filter((t) => t.line === id).map((t) => t.id);
    for (const t of gone) this.trans.delete(t);
    const host = this.items.get(x.parent);
    host.kids.splice(host.kids.indexOf(id), 1);
    this.items.delete(id);
    this.lines.delete(id);
    this.forget([id]);
    for (const [n, t] of at) { this.items.delete(n.id); this.connect({ ...n, kids: [] }, t, x.lane); }
    return gone;
  }
  // Take an item out of its storyline (a drag out, or one to another place): what comes after it
  // closes up, and the transitions on its edges go.
  takeOut(id) {
    const x = this.items.get(id);
    const L = this.line(x.line);
    const i = L.indexOf(id);
    L.splice(i, 1);
    this.touch(x.line, i);
    const gone = this.tidy(x.line);
    this.items.delete(id);
    return { node: x, gone };
  }
  // A drag to just after another item of a storyline (or to its start): the transitions on the
  // item's edges, and on the edit point it lands on, go.
  moveAfter(id, pred, line) {
    const { node, gone } = this.takeOut(id);
    const L = this.line(line);
    const at = pred === null ? 0 : L.indexOf(pred) + 1;
    gone.push(...this.insert(line, at, { ...node, kids: node.kids }));
    for (const k of node.kids) this.items.get(k).parent = id;
    this.rehome(node.kids);
    return gone;
  }
  // The same item under the id the other version gives it.
  rename(id, to) {
    const x = this.items.get(id);
    this.items.delete(id);
    this.items.set(to, { ...x, id: to });
    // a storyline's items, and the transitions in it, are in it under its new id
    if (this.lines.has(id)) {
      const L = this.lines.get(id);
      this.lines.delete(id); this.lines.set(to, L);
      if (this.offs.has(id)) { this.offs.set(to, this.offs.get(id)); this.offs.delete(id); }
      for (const k of L) this.items.get(k).line = to;
      for (const t of this.trans.values()) if (t.line === id) t.line = to;
    }
    if (x.line !== null) { const L = this.line(x.line); const i = L.indexOf(id); L[i] = to; this.touch(x.line, i); } else {
      const h = this.items.get(x.parent); h.kids[h.kids.indexOf(id)] = to;
      this.conn.delete(id); this.conn.add(to);
      const n = this.at.get(id); const y = this.lane(n);
      this.at.delete(id); this.at.set(to, n);
      if (y.loose.delete(id)) {
        y.loose.add(to);
        if (y.lz.far.delete(id)) y.lz.far.add(to); else y.lz.ids[y.lz.ids.indexOf(id)] = to;
      } else y.ids[y.ids.indexOf(id)] = to;
    }
    for (const k of x.kids) this.items.get(k).parent = to;
    for (const k of this.marksOn(id)) this.markOn(this.marks.get(k), to);
    for (const t of this.trans.values()) { if (t.l === id) t.l = to; if (t.r === id) t.r = to; }
    return [];
  }
  addTransition(t) { this.trans.set(t.id, { ...t }); return []; }
  deleteTransition(id) { this.trans.delete(id); return []; }
  addMark(id, on, at, item = null) { this.putMark({ id, on, at: this.ownAt(on, at), item }); return []; }
  deleteMark(id) { this.dropMark(id); return []; }
  moveMark(id, on, at) { const m = this.marks.get(id); m.at = this.ownAt(on, at); this.markOn(m, on); return []; }

  // ---- how far the steps got: what differs from a version, by id ----
  differences(placements, marks = [], near) {
    const out = [];
    const want = new Timeline(placements, marks);
    const at = this.layout(); const there = want.layout();
    const same = (a, b) => (a === null || a === undefined ? b === null || b === undefined : b !== null && b !== undefined && near(a, b));
    for (const [key, ids] of want.lines) {
      const got = this.lines.get(key);
      if (!got || got.join() !== ids.join()) out.push({ id: key || null, what: 'order', want: ids, got: got ?? [] });
    }
    for (const [id, w] of want.items) {
      const g = this.items.get(id);
      if (!g) { out.push({ id, what: 'missing' }); continue; }
      if (g.kind !== w.kind || (g.assets?.[0] ?? null) !== (w.assets?.[0] ?? null)) out.push({ id, what: 'media' });
      if (!same(g.src, w.src)) out.push({ id, what: 'source' });
      if (!near(this.duration(id), want.duration(id))) out.push({ id, what: 'length' });
      if (!near(at.get(id), there.get(id))) out.push({ id, what: 'start' });
      if (w.line === null && (g.parent !== w.parent || g.lane !== w.lane)) out.push({ id, what: 'connection' });
    }
    for (const id of this.items.keys()) if (!want.items.has(id)) out.push({ id, what: 'extra' });
    for (const [id, w] of want.trans) {
      const g = this.trans.get(id) ?? this.transitionAt(w.line, w.l, w.r);
      if (!g || g.line !== w.line || g.l !== w.l || g.r !== w.r || !near(g.dur, w.dur)) out.push({ id, what: 'transition' });
    }
    for (const g of this.trans.values()) if (!want.trans.has(g.id) && !want.transitionAt(g.line, g.l, g.r)) out.push({ id: g.id, what: 'extra transition' });
    for (const [id, w] of want.marks) {
      const g = this.marks.get(id);
      if (!g || g.on !== w.on || !near(this.markAt(id), want.markAt(id))) out.push({ id, what: 'marker' });
    }
    for (const id of this.marks.keys()) if (!want.marks.has(id)) out.push({ id, what: 'extra marker' });
    return out;
  }
}
