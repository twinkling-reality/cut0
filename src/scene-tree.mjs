// The film as it plays, worked out on each read from the scene views (scenes.mjs), the owner's
// standing picks and the newest read of each Final Cut project a cut is made from.
//
// At each scene, in order: a standing pick of one of its versions plays that version, and covers
// the scenes inside it; else the scenes inside it play, in order; else its cut; else nothing. A
// scene's film time is where it starts as the film plays now; a scene a pick covers has none.
//
// A cut is a list of pieces: a span of a Final Cut project's timeline between two anchors, or a
// fixed list of ranges. An anchor is the clip on the project's primary storyline a boundary falls
// in and how far into the clip ("start" and "end" for the ends of the project), so a trim or a
// move in Final Cut moves the boundary with its clip. A boundary whose clip was cut out moves to
// the start of the next clip of the read it was set on that is still there, else to the end, and
// says so. Times are exact seconds on the material's own grid.
import { seconds } from './time.mjs';
import { gridOf, snap, rangeUri } from './records.mjs';
import { rangeOf, lengthOf } from './preview-plan.mjs';
import { FILM } from './scenes.mjs';

export const ZERO = seconds(0);
const num = (id) => Number(String(id).replace(/^[a-z]+/, '').split('-')[0]);
const qmin = (a, b) => (a.cmp(b) <= 0 ? a : b);
export const sumOf = (segs) => segs.reduce((t, s) => t.add(s.out.sub(s.in)), ZERO);

// The primary storylines of a project's Final Cut projects, as reads of the library place them.
export function finalCut(store, project) {
  const cache = new Map();
  function read(sequence, run = null) {
    const k = `${sequence}/${run ?? ''}`;
    if (!cache.has(k)) {
      const list = store.listObservations({ project, asset: sequence, name: 'fcp.placement', ...(run ? { run, latest: false } : {}), full: true, limit: 200000 });
      const spine = list.filter((o) => o.value?.connected_to === null && o.value.kind !== 'transition' && o.about?.in !== null && o.about?.out !== null)
        .map((o) => ({ item: o.value.item, kind: o.value.kind, tc: o.value.tc ?? null, in: seconds(o.about.in), out: seconds(o.about.out) }))
        .sort((a, b) => a.in.cmp(b.in) || a.out.cmp(b.out));
      const length = spine.reduce((m, x) => (x.out.cmp(m) > 0 ? x.out : m), ZERO);
      cache.set(k, list.length ? { run: list[0].run, spine, length } : null);
    }
    return cache.get(k);
  }
  // The anchor of a time on the newest read.
  function anchorAt(sequence, t) {
    const r = read(sequence);
    if (!r || t.cmp(ZERO) <= 0) return 'start';
    if (t.cmp(r.length) >= 0) return 'end';
    const it = r.spine.find((x) => x.in.cmp(t) <= 0 && x.out.cmp(t) > 0) ?? r.spine.find((x) => x.in.cmp(t) > 0);
    return { item: it.item, offset: t.sub(qmin(it.in, t)).toString(), run: r.run };
  }
  function timeOf(sequence, a) {
    const r = read(sequence);
    if (a === 'start' || !r) return { t: ZERO };
    if (a === 'end') return { t: r.length };
    const hit = r.spine.find((x) => x.item === a.item);
    if (hit) return { t: hit.in.add(qmin(seconds(a.offset), hit.out.sub(hit.in))) };
    const old = read(sequence, a.run);
    const i = old ? old.spine.findIndex((x) => x.item === a.item) : -1;
    const now = new Map(r.spine.map((x) => [x.item, x]));
    const next = i >= 0 ? old.spine.slice(i + 1).map((x) => now.get(x.item)).find(Boolean) : null;
    const was = i >= 0 && old.spine[i].tc ? ` at ${old.spine[i].tc}` : '';
    return {
      t: next ? next.in : r.length,
      moved: `the clip${was} a boundary was on was cut out in Final Cut: the boundary moved to ${next ? `the start of the next clip still there${next.tc ? `, at ${next.tc}` : ''}` : 'the end of the project'}`,
    };
  }
  // A piece of a cut on the newest read: { sequence, run, in, out, moved }.
  function piece(p) {
    const a = timeOf(p.sequence, p.in);
    const b = timeOf(p.sequence, p.out);
    const moved = [a.moved, b.moved].filter(Boolean);
    const r = read(p.sequence);
    if (!r) moved.push('no read of a Final Cut library has this project: it plays nothing until one does');
    if (b.t.cmp(a.t) < 0) moved.push('its boundaries are out of order in Final Cut: it plays nothing until a boundary moves');
    return { sequence: p.sequence, run: r?.run ?? null, in: a.t, out: b.t.cmp(a.t) < 0 ? a.t : b.t, moved };
  }
  return { read, anchorAt, timeOf, piece };
}

export function segsOf(store, fc, list) {
  const out = [];
  for (const x of list ?? []) {
    const r = rangeOf(x);
    const asset = r?.asset ? store.getAsset(r.asset) : null;
    if (!asset) continue;
    const from = r.in ?? ZERO;
    const to = r.out ?? (asset.type === 'sequence' ? fc.read(asset.id)?.length : lengthOf(asset)) ?? ZERO;
    if (to.cmp(from) > 0) out.push({ asset: asset.id, in: from, out: to });
  }
  return out;
}
// What a cut plays, and its pieces as read now: each piece of a Final Cut project with its run,
export function cutOf(store, fc, cut) {
  const segs = [];
  const pieces = [];
  for (const p of cut?.pieces ?? []) {
    if (p.kind === 'final-cut') {
      const r = fc.piece(p);
      pieces.push({ ...p, run: r.run, in_t: r.in, out_t: r.out, moved: r.moved });
      if (r.out.cmp(r.in) > 0) segs.push({ asset: p.sequence, in: r.in, out: r.out, fc: { in: p.in, out: p.out } });
    } else {
      pieces.push(p);
      segs.push(...segsOf(store, fc, p.ranges));
    }
  }
  return { segs, pieces };
}

// A time into segments, moved to the nearest frame (or sample) of the material it falls in.
export function snapInto(store, segs, t) {
  let acc = ZERO;
  for (const s of segs) {
    const end = acc.add(s.out.sub(s.in));
    if (t.cmp(end) < 0) {
      const at = snap(s.in.add(t.sub(acc)), gridOf(store.getAsset(s.asset)));
      return acc.add(at.sub(s.in));
    }
    acc = end;
  }
  return t;
}
// Segments cut in two at a time into them; a cut in a piece of a Final Cut project is anchored to
// the clip it falls in.
export function splitAt(fc, segs, t) {
  const left = [];
  const right = [];
  let acc = ZERO;
  for (const s of segs) {
    const end = acc.add(s.out.sub(s.in));
    if (end.cmp(t) <= 0) left.push(s);
    else if (acc.cmp(t) >= 0) right.push(s);
    else {
      const at = s.in.add(t.sub(acc));
      const a = s.fc ? fc.anchorAt(s.asset, at) : null;
      left.push({ ...s, out: at, ...(a ? { fc: { ...s.fc, out: a } } : {}) });
      right.push({ ...s, in: at, ...(a ? { fc: { ...s.fc, in: a } } : {}) });
    }
    acc = end;
  }
  return [left, right];
}
// Segments as a cut's pieces, joined where they meet.
export function piecesOf(segs) {
  const out = [];
  let last = null;
  for (const s of segs) {
    const p = out.at(-1);
    if (s.fc && p?.kind === 'final-cut' && p.sequence === s.asset && last.out.eq(s.in)) p.out = s.fc.out;
    else if (s.fc) out.push({ kind: 'final-cut', sequence: s.asset, in: s.fc.in, out: s.fc.out });
    else if (p?.kind === 'ranges' && !last.fc && last.asset === s.asset && last.out.eq(s.in)) p.ranges[p.ranges.length - 1] = rangeUri(s.asset, rangeOf(p.ranges.at(-1)).in, s.out);
    else if (p?.kind === 'ranges') p.ranges.push(rangeUri(s.asset, s.in, s.out));
    else out.push({ kind: 'ranges', ranges: [rangeUri(s.asset, s.in, s.out)] });
    last = s;
  }
  return out;
}

// Where a scene no owner has placed sits among others like it: the earliest film time of a board
// post its records link to (its newest version), or of a range of the film (the sequence most of
// the records' ranges are on). Null when there is none.
function namedPlaces(store, decisions, branches) {
  const lists = [...branches.map((b) => b.ranges), ...decisions.flatMap((x) => x.options.map((o) => o.media ?? []))];
  const uses = new Map();
  let film = null;
  for (const r of lists.flat().map(rangeOf)) if (r && store.getAsset(r.asset)?.type === 'sequence') uses.set(r.asset, (uses.get(r.asset) ?? 0) + 1);
  for (const [asset, n] of uses) if (film === null || n > uses.get(film)) film = asset;
  const newest = (id) => {
    let p = id ? store.getPost(id) : null;
    while (p?.superseded_by) p = store.getPost(p.superseded_by);
    return p;
  };
  const at = new Map();
  const place = (scene, list, post) => {
    if (!scene) return;
    const times = [newest(post)?.where?.film_t ?? null, ...list.map(rangeOf).filter((r) => r && r.asset === film).map((r) => r.in?.toNumber() ?? 0)];
    for (const t of times) if (Number.isFinite(t) && (!at.has(scene) || t < at.get(scene))) at.set(scene, t);
  };
  for (const b of branches) place(b.scene, b.ranges, b.post);
  for (const x of decisions) place(x.scene, x.options.flatMap((o) => o.media ?? []), x.post);
  return at;
}

// The film now: { root, nodes (live scenes by id), ended (rows), fc }. Each node: { id, row,
// parent, children, depth, pick, plays, covered_by, segs (what it plays when not covered),
export function filmOf(store, project, { decisions = store.listDecisions({ project }), branches = store.listBranches({ project }), precedents = null } = {}) {
  const fc = finalCut(store, project);
  const rows = store.sceneRows(project);
  const nodes = new Map(rows.filter((r) => r.status === 'live').map((r) => [r.id, { id: r.id, row: r, children: [] }]));
  if (!nodes.has(FILM)) {
    nodes.set(FILM, { id: FILM, row: { project, id: FILM, event: 0, parent: null, position: 0, name: '', key: FILM, class: 'D', status: 'live', cut: null, made: 'film', carried: [], from: [] }, children: [] });
  }
  const root = nodes.get(FILM);
  for (const n of nodes.values()) if (n !== root) (nodes.get(n.row.parent) ?? root).children.push(n);
  let places = null;
  const placeOf = (id) => (places ??= namedPlaces(store, decisions, branches)).get(id) ?? null;
  const order = (a, b) => {
    const [pa, pb] = [a.row.position, b.row.position];
    if (pa !== null || pb !== null) return (pa === null) - (pb === null) || (pa ?? 0) - (pb ?? 0) || num(a.id) - num(b.id);
    const [ta, tb] = [placeOf(a.id), placeOf(b.id)];
    return (ta === null) - (tb === null) || (ta ?? 0) - (tb ?? 0) || num(a.id) - num(b.id) || a.id.localeCompare(b.id);
  };
  for (const n of nodes.values()) n.children.sort(order);

  // The owner's standing picks that play: the newest on each scene of a version with something to show.
  const byId = new Map(branches.map((b) => [b.id, b]));
  const answering = new Map();
  for (const b of branches) if (b.option) answering.set(`${b.option.decision}/${b.option.option}`, b);
  const decisionsById = new Map(decisions.map((x) => [x.id, x]));
  const picks = new Map();
  for (const p of precedents ?? store.listPrecedents({ project, status: 'standing', kind: 'pick' })) {
    const n = p.kind === 'pick' && p.pick?.id ? nodes.get(p.scene) : null;
    if (!n || n.row.carried.includes(p.id)) continue;
    let version = null;
    let list = null;
    if (p.branches && byId.has(p.pick.id)) [version, list] = [{ branch: p.pick.id }, byId.get(p.pick.id).ranges];
    else if (p.decision) {
      const x = decisionsById.get(p.decision);
      const o = x?.options.find((y) => y.id === p.pick.id);
      const b = o && ((o.branch && byId.get(o.branch)) || answering.get(`${x.id}/${o.id}`));
      if (b) [version, list] = [{ branch: b.id }, b.ranges];
      else if (o?.media?.length) [version, list] = [{ decision: x.id, option: o.id }, o.media];
    }
    const segs = version ? segsOf(store, fc, list) : [];
    if (segs.length) picks.set(n.id, { ruling: p.id, version, segs });
  }

  function settle(n, depth, covered) {
    n.depth = depth;
    n.pick = picks.get(n.id) ?? null;
    n.covered_by = covered;
    for (const c of n.children) {
      c.parent = n;
      settle(c, depth + 1, covered ?? (n.pick ? n.id : null));
    }
    const cut = n.row.cut ? cutOf(store, fc, n.row.cut) : null;
    n.pieces = cut?.pieces ?? null;
    n.cutLength = cut ? sumOf(cut.segs) : null;
    if (n.pick) [n.plays, n.segs] = ['pick', n.pick.segs];
    else if (n.children.length) [n.plays, n.segs] = ['scenes', n.children.flatMap((c) => c.segs)];
    else if (cut?.segs.length) [n.plays, n.segs] = ['cut', cut.segs];
    else [n.plays, n.segs] = ['nothing', []];
    n.length = sumOf(n.segs);
  }
  root.parent = null;
  settle(root, 0, null);
  function place(n, at) {
    n.film_in = at;
    let t = at;
    for (const c of n.children) {
      place(c, n.pick || t === null ? null : t);
      if (t !== null) t = t.add(c.length);
    }
  }
  place(root, ZERO);
  return { root, nodes, ended: rows.filter((r) => r.status !== 'live'), fc };
}
