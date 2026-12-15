// A working copy of a timeline, changed as Final Cut Pro changes it while the steps are made. The
// steps read every time, target and "the clip at" from it, and each step is done on it as it is
// written, so a step is right for the timeline as it stands when it runs, not as it was before the
// steps or will be after them.
//
// A storyline (the primary storyline, or a connected one) holds its items in order, each as long as
// it is; a transition sits on an edit point and takes no time, as in FCPXML. A connected item hangs
// on an item of the primary storyline at an anchor in that item's own time (its source time, for a
// clip), as FCPXML has it, so trimming the start of its parent keeps it on the same frame of the

import { Q } from '../time.mjs';

const ZERO = new Q(0n);
export const PRIMARY = '';

export class Timeline {
  // placements: steps.mjs placementsOf of a version, in storyline order. marks: the version's
  constructor(placements, marks = []) {
    this.items = new Map();
    this.lines = new Map([[PRIMARY, []]]);
    this.trans = new Map();
    this.marks = new Map();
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
      const node = { id: p.id, kind: p.kind, assets: p.assets, src: p.sourceIn, own0: p.sourceIn ?? ZERO, dur: p.duration, lane: p.lane, item: p.item, sourceRate: p.sourceRate, sourceDrop: p.sourceDrop, kids: [], parent: null, anchor: null, line };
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
        if (p.kind === 'storyline') this.lines.set(p.id, []);
      } else continue;
      this.items.set(p.id, node);
    }
    this.base ??= ZERO;
    for (const m of marks) if (this.items.has(m.on)) this.marks.set(m.id, { id: m.id, on: m.on, at: this.items.get(m.on).own0.add(Q.of(m.local)), item: m });
    this.pos = null;
  }

  // ---- reading ----
  has(id) { return this.items.has(id); }
  get(id) { return this.items.get(id); }
  line(key) { return this.lines.get(key) ?? []; }
  duration(id) {
    const x = this.items.get(id);
    return x.kind === 'storyline' ? this.line(id).reduce((t, k) => t.add(this.items.get(k).dur), ZERO) : x.dur;
  }
  layout() {
    if (this.pos) return this.pos;
    const pos = new Map();
    let t = this.base;
    for (const id of this.line(PRIMARY)) { pos.set(id, t); t = t.add(this.items.get(id).dur); }
    this.endAt = t;
    for (const id of this.line(PRIMARY)) {
      const host = this.items.get(id);
      for (const k of host.kids) {
        const c = this.items.get(k);
        const s = pos.get(id).add(c.anchor.sub(host.own0));
        pos.set(k, s);
        let u = s;
        for (const x of this.line(k)) { pos.set(x, u); u = u.add(this.items.get(x).dur); }
      }
    }
    this.pos = pos;
    return pos;
  }
  start(id) { return this.layout().get(id); }
  end(id) { return this.start(id).add(this.duration(id)); }
  get length() { this.layout(); return this.endAt.sub(this.base); }
  // the item of the primary storyline under a time: the later one at an edit point, the last at the end
  under(t) {
    const L = this.line(PRIMARY);
    for (const id of L) if (this.start(id).cmp(t) <= 0 && this.end(id).cmp(t) > 0) return id;
    return L.at(-1) ?? null;
  }
  // what holds an item: a storyline's key and its place in it, or the item it is connected to
  where(id) {
    const x = this.items.get(id);
    if (x.line !== null) return { line: x.line, index: this.line(x.line).indexOf(id) };
    return { parent: x.parent, lane: x.lane };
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
  changed() { this.pos = null; }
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
    for (const k of gone) { this.items.delete(k); this.marks.delete(k); this.lines.delete(k); }
    if (x.line !== null) {
      const L = this.line(x.line);
      L.splice(L.indexOf(id), 1);
      gone.push(...this.tidy(x.line));
    } else {
      const host = this.items.get(x.parent);
      host.kids.splice(host.kids.indexOf(id), 1);
    }
    this.items.delete(id);
    this.lines.delete(id);
    this.changed();
    return gone;
  }
  kidsDeep(id) { return (this.items.get(id)?.kids ?? []).flatMap((k) => [k, ...this.line(k)]); }
  marksOn(id) { return [...this.marks.values()].filter((m) => m.on === id).map((m) => m.id); }
  // Replace with Gap: a gap as long as the item takes its place, and the connected items and the
  // transitions it had are the gap's.
  replaceWithGap(id, gapId, item = null) {
    const x = this.items.get(id);
    const gap = { id: gapId, kind: 'gap', assets: null, src: null, own0: ZERO, dur: x.dur, lane: 0, item, kids: x.kids, parent: null, anchor: null, line: x.line };
    for (const k of x.kids) { const c = this.items.get(k); c.anchor = c.anchor.sub(x.own0); c.parent = gapId; }
    const gone = this.marksOn(id);
    for (const m of gone) this.marks.delete(m);
    const L = this.line(x.line);
    L[L.indexOf(id)] = gapId;
    for (const t of this.trans.values()) { if (t.l === id) t.l = gapId; if (t.r === id) t.r = gapId; }
    this.items.delete(id);
    this.items.set(gapId, gap);
    this.changed();
    return gone;
  }
  // Lift from Storyline: the clip leaves a gap of its length and is connected above it, in lane 1.
  lift(id, gapId, item = null) {
    const x = this.items.get(id);
    const marks = [...this.marks.values()].filter((m) => m.on === id);
    for (const m of marks) this.marks.delete(m.id);
    this.replaceWithGap(id, gapId, item);
    Object.assign(x, { line: null, parent: gapId, anchor: ZERO, lane: 1, kids: [] });
    this.items.get(gapId).kids.push(id);
    this.items.set(id, x);
    for (const m of marks) this.marks.set(m.id, m);
    this.changed();
    return [];
  }
  // Blade at k into the item: two pieces, the first `first` and the second `second` (one of them
  // the item's own id). Connected items and markers go to the piece their anchor is in; a
  // transition at the start stays with the first piece, one at the end goes with the second.
  blade(id, k, first, second) {
    const x = this.items.get(id);
    const own = x.own0.add(k);
    const a = { ...x, id: first, dur: Q.of(k), kids: [] };
    const b = { ...x, id: second, dur: x.dur.sub(k), src: x.src === null ? null : x.src.add(k), own0: own, kids: [] };
    for (const c of x.kids) { const n = this.items.get(c); (n.anchor.cmp(own) >= 0 ? b : a).kids.push(c); }
    this.items.delete(id);
    this.items.set(first, a);
    this.items.set(second, b);
    for (const c of b.kids) this.items.get(c).parent = second;
    for (const c of a.kids) this.items.get(c).parent = first;
    for (const m of this.marks.values()) if (m.on === id) m.on = m.at.cmp(own) >= 0 ? second : first;
    for (const t of this.trans.values()) { if (t.r === id) t.r = first; if (t.l === id) t.l = second; }
    const L = this.line(x.line);
    L.splice(L.indexOf(id), 1, first, second);
    this.changed();
    return [];
  }
  // Trim the start k later in the item's own time (earlier when k is negative). In a storyline the
  trimStart(id, k) {
    const x = this.items.get(id);
    if (x.src !== null) x.src = x.src.add(k);
    x.own0 = x.own0.add(k);
    x.dur = x.dur.sub(k);
    if (x.line === null) x.anchor = x.anchor.add(k);
    this.changed();
    return [];
  }
  // Trim the end, or Change Duration: the item becomes d long; in a storyline what comes after ripples.
  setDuration(id, d) { this.items.get(id).dur = Q.of(d); this.changed(); return []; }
  setTransition(id, d) { this.trans.get(id).dur = Q.of(d); return []; }
  // Roll the edit point after an item d later: it is longer and the next item as much shorter,
  // starting d later in its source.
  roll(id, d) {
    const a = this.items.get(id); const b = this.items.get(this.after(id));
    a.dur = a.dur.add(d);
    this.trimStart(b.id, d);
    return [];
  }
  // Slide an item d later: the item before it is as much longer and the one after as much shorter.
  slide(id, d) {
    this.items.get(this.before(id)).dur = this.items.get(this.before(id)).dur.add(d);
    this.trimStart(this.after(id), d);
    return [];
  }
  slip(id, src) {
    const x = this.items.get(id);
    const d = Q.of(src).sub(x.src);
    for (const k of x.kids) { const c = this.items.get(k); c.anchor = c.anchor.add(d); }
    x.src = Q.of(src); x.own0 = x.own0.add(d);
    this.changed();
    return [];
  }
  // Replace: other media in the item's place, as long as the range marked; connected items keep
  // their place in it, as far from its start as they were, and its markers go.
  replace(id, { assets, src, dur, item, sourceRate = null, sourceDrop = null }) {
    const x = this.items.get(id);
    const own = src ?? ZERO;
    for (const k of x.kids) { const c = this.items.get(k); c.anchor = own.add(c.anchor.sub(x.own0)); }
    const gone = this.marksOn(id);
    for (const m of gone) this.marks.delete(m);
    Object.assign(x, { assets, src, own0: own, dur: Q.of(dur), item, sourceRate, sourceDrop });
    this.changed();
    return gone;
  }
  // Insert into a storyline at a place: the transition on that edit point goes.
  insert(line, index, node) {
    const L = this.line(line);
    const t = this.transitionAt(line, L[index - 1] ?? null, L[index] ?? null);
    if (t) this.trans.delete(t.id);
    L.splice(index, 0, node.id);
    this.items.set(node.id, { kids: [], parent: null, anchor: null, lane: 0, ...node, own0: node.src ?? ZERO, line });
    if (node.kind === 'storyline') this.lines.set(node.id, []);
    this.changed();
    return t ? [t.id] : [];
  }
  // Connect at a time: to the item of the primary storyline under it (the later one at an edit
  connect(node, t, lane) {
    const host = this.under(t);
    const n = { kids: [], ...node, own0: node.src ?? ZERO, line: null, parent: host, lane, anchor: this.ownAt(host, t) };
    this.items.set(n.id, n);
    this.items.get(host).kids.push(n.id);
    if (n.kind === 'storyline' && !this.lines.has(n.id)) this.lines.set(n.id, []);
    this.changed();
    return [];
  }
  // Move a connected item so it starts at t in a lane: it connects to what is under its first frame.
  move(id, t, lane) {
    const x = this.items.get(id);
    const host = this.items.get(x.parent);
    host.kids.splice(host.kids.indexOf(id), 1);
    const kids = x.kids;
    this.changed();
    this.connect({ ...x, kids }, t, lane);
    return [];
  }
  // Take an item out of its storyline (a drag out, or one to another place): what comes after it
  // closes up, and the transitions on its edges go.
  takeOut(id) {
    const x = this.items.get(id);
    const L = this.line(x.line);
    L.splice(L.indexOf(id), 1);
    const gone = this.tidy(x.line);
    this.items.delete(id);
    this.changed();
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
    return gone;
  }
  // The same item under the id the other version gives it.
  rename(id, to) {
    const x = this.items.get(id);
    this.items.delete(id);
    this.items.set(to, { ...x, id: to });
    if (x.line !== null) { const L = this.line(x.line); L[L.indexOf(id)] = to; } else { const h = this.items.get(x.parent); h.kids[h.kids.indexOf(id)] = to; }
    for (const k of x.kids) this.items.get(k).parent = to;
    for (const m of this.marks.values()) if (m.on === id) m.on = to;
    for (const t of this.trans.values()) { if (t.l === id) t.l = to; if (t.r === id) t.r = to; }
    this.changed();
    return [];
  }
  addTransition(t) { this.trans.set(t.id, { ...t }); return []; }
  deleteTransition(id) { this.trans.delete(id); return []; }
  addMark(id, on, at, item = null) { this.marks.set(id, { id, on, at: this.ownAt(on, at), item }); return []; }
  deleteMark(id) { this.marks.delete(id); return []; }
  moveMark(id, on, at) { Object.assign(this.marks.get(id), { on, at: this.ownAt(on, at) }); return []; }

  // ---- how far the steps got: what differs from a version, by id ----
  differences(placements, marks = [], near) {
    const out = [];
    const want = new Timeline(placements, marks);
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
      if (!near(this.start(id), want.start(id))) out.push({ id, what: 'start' });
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
