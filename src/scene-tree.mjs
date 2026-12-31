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
import { gridOf, snap, rangeUri } from './records.mjs';
import { rangeOf, lengthOf } from './preview-plan.mjs';
import { FILM, allForFiles, sceneKey } from './scenes.mjs';
import { plannedOrder } from './story-plan-store.mjs';
import { ZERO, finalCut, frameRate } from './final-cut.mjs';
import { ruledWhen, sinceSaid, versionShotsOf } from './version-shots.mjs';

export { ZERO, finalCut, frameRate };
const num = (id) => Number(String(id).replace(/^[a-z]+/, '').split('-')[0]);
export const sumOf = (segs) => segs.reduce((t, s) => t.add(s.out.sub(s.in)), ZERO);

// What a list of ranges plays, as segments { asset, in, out, rate } (whole files and projects from
// start to end; rate: the frame rate of a video or a project, else null); a piece of a Final Cut
// project's timeline also carries its anchors (fc).
export function segsOf(store, fc, list) {
  const out = [];
  for (const x of list ?? []) {
    const r = rangeOf(x);
    const asset = r?.asset ? store.getAsset(r.asset) : null;
    if (!asset) continue;
    const from = r.in ?? ZERO;
    const to = r.out ?? (asset.type === 'sequence' ? fc.read(asset.id)?.length : lengthOf(asset)) ?? ZERO;
    if (to.cmp(from) > 0) out.push({ asset: asset.id, in: from, out: to, rate: frameRate(asset) });
  }
  return out;
}
// What a cut plays, and its pieces as read now: each piece of a Final Cut project with its run,
// its times (in_t, out_t) and lines on boundaries that moved, beside its anchors. taken: for each
// sequence, the times earlier scenes of the film play of it; a piece plays only what they do not,
// so a clip moved in Final Cut past another never makes the film play a frame twice.
export function cutOf(store, fc, cut, taken = null) {
  const segs = [];
  const pieces = [];
  for (const p of cut?.pieces ?? []) {
    if (p.kind === 'final-cut') {
      const r = fc.piece(p);
      let parts = r.out.cmp(r.in) > 0 ? [{ in: r.in, out: r.out }] : [];
      if (taken) {
        const had = taken.get(p.sequence) ?? [];
        const left = parts.flatMap((x) => had.reduce((list, h) => list.flatMap((y) => (h.out.cmp(y.in) <= 0 || h.in.cmp(y.out) >= 0 ? [y]
          : [...(h.in.cmp(y.in) > 0 ? [{ in: y.in, out: h.in }] : []), ...(h.out.cmp(y.out) < 0 ? [{ in: h.out, out: y.out }] : [])])), [x]));
        if (sumOf(left).cmp(sumOf(parts)) !== 0) r.moved.push('a clip a boundary was on moved in Final Cut: this scene plays only what no scene before it plays, in timeline order');
        parts = left;
        taken.set(p.sequence, [...had, ...parts]);
      }
      const [a, b] = parts.length ? [parts[0].in, parts.at(-1).out] : [r.in, r.in];
      pieces.push({ ...p, run: r.run, in_t: a, out_t: b, moved: r.moved });
      const rate = fc.rateOf(p.sequence);
      for (const x of parts) segs.push({ asset: p.sequence, in: x.in, out: x.out, rate, fc: { in: p.in, out: p.out } });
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

// The film as it stands, part by part in its order: the version the owner picked; else what was made last of
// it in a folder cut0 follows (filmOf: made), though the film plays an older cut there; else what plays; else
// the newest version. Each is { node, plays, branch, pinned, made, under }: plays when something plays there,
// branch the version or null, pinned the state of its file the owner picked when it changed since, made when
// the version is not what plays, under when something plays there and a version of the part it lies in stands
// for it. newestOf: a scene's id to its newest version's id. scenes: only these, when given. A part beside the
// film (filmOf) is of it only when it is asked for.
export function standingOf(top, newestOf, scenes = null) {
  const of = (n) => {
    const open = !scenes || n.id === FILM || scenes.has(n.id);
    const it = (plays, branch, pinned) => [{ node: n, plays, branch: branch ?? null, pinned: pinned ?? null }];
    const below = () => n.children.flatMap(of);
    if (open && n.chosen) return it(false, n.chosen.branch, n.chosen.pinned);
    if (open && n.plays === 'pick') return it(true, n.pick.version.branch, n.pick.pinned);
    if (open && n.made && !(n.beside && !scenes)) return [{ ...it(n.plays === 'cut', n.made.branch)[0], made: true }, ...below().filter((x) => x.plays || x.node.later).map((x) => (x.node.later ? x : { ...x, under: n.id }))];
    const kids = below();
    if (kids.length || !open) return kids;
    if (!n.children.length && n.segs.length) return it(true);
    const own = n.beside && !scenes ? null : newestOf(n.id);
    return own ? it(false, own) : [];
  };
  return of(top);
}

// The versions the film is made of now, from filmOf: for a scene the owner picked one for, that one; else
// what was made last of it (filmOf: made); else what its own scenes have; else its newest (`newestOf`: a
// scene's id to its newest version's id),
// but for a part beside the film (filmOf).
// Each is { scene, branch, ref }. `ref` is what its shots are read by (shots.mjs shotsOfVersion): the
// version, or the scene itself where the film does not play what the version plays now: a pick that is
// no version cut0 keeps (`branch` null), or one whose file changed since, which then has `pinned` (the
// state he picked) and `since`.
export function madeOf(film, newestOf) {
  const later = (n) => n.children.flatMap((c) => (c.later ? [c] : later(c)));
  const of = (n) => {
    if (n.pick) {
      const branch = n.pick.version.branch ?? null;
      const { pinned, changed_since: since } = n.pick;
      return [pinned ? { scene: n.id, branch, ref: n.id, pinned, since } : { scene: n.id, branch, ref: branch ?? n.id }];
    }
    if (n.chosen) return [{ scene: n.id, branch: n.chosen.branch, ref: n.chosen.branch, ...(n.chosen.pinned ? { pinned: n.chosen.pinned } : {}) }];
    if (n.made && !n.beside) return [{ scene: n.id, branch: n.made.branch, ref: n.made.branch }, ...later(n).flatMap(of)];
    const kids = n.children.flatMap(of);
    const own = kids.length || n.beside ? null : newestOf(n.id);
    return own ? [{ scene: n.id, branch: own, ref: own }] : kids;
  };
  return of(film.root);
}

// The film now: { root, nodes (live scenes by id), ended (rows), fc }. Each node: { id, row,
// parent, children, depth, pick, plays, covered_by, segs (what it plays when not covered),
// pieces and cutLength (its cut as read now), length, film_in, chosen (the version the owner picked when cut0
// cannot play it: { branch, pinned }), beside (a part made for version files that name none of the film's,
// where it has parts of its own: what is in it is there to be looked at, and of the film once the owner
// picks from it or gives it its place), last (what was made last of it in the folders cut0 follows, by what
// was saved last: { branch, film, at }, film the whole film it stands in or null), made (the same where that is
// what the film has now though the film plays something else: nobody picked, and no cut of Final Cut is
// later), under (the scene it lies in whose made stands for it too), ruled (when the owner picked, in ms) }.
export function filmOf(store, project, { decisions = store.listDecisions({ project }), branches = store.listBranches({ project }), precedents = null } = {}) {
  const fc = finalCut(store, project);
  const rows = store.sceneRows(project);
  const nodes = new Map(rows.filter((r) => r.status === 'live').map((r) => [r.id, { id: r.id, row: r, children: [] }]));
  if (!nodes.has(FILM)) {
    nodes.set(FILM, { id: FILM, row: { project, id: FILM, event: 0, parent: null, position: 0, planned_after: null, name: '', key: FILM, class: 'D', status: 'live', cut: null, made: 'film', carried: [], from: [], role: null, role_class: null, role_by: null, role_time: null, role_event: null, line: null, line_class: null, line_by: null, line_time: null, line_event: null }, children: [] });
  }
  const root = nodes.get(FILM);
  for (const n of nodes.values()) if (n !== root) (nodes.get(n.row.parent) ?? root).children.push(n);
  const forFiles = allForFiles(store.db, project);
  const beside = [...nodes.values()].filter((n) => n.row.position === null && forFiles.has(n.id));
  if (beside.length < nodes.size - 1) for (const n of beside) n.beside = true;
  const endedRows = rows.filter((r) => r.status !== 'live');
  const endedById = new Map(endedRows.map((r) => [r.id, r]));
  const liveTargets = (id, seen = new Set()) => {
    if (seen.has(id)) return [];
    seen.add(id);
    const r = endedById.get(id);
    return r ? (r.ended?.into ?? []).flatMap((x) => liveTargets(x, seen)) : nodes.has(id) ? [id] : [];
  };
  // Live scene.planned_after claims read in one constant query (owner verdicts outrank agent proposals).
  const plannedClaims = new Map();
  for (const c of store.db.prepare("SELECT subject, value, owner_value, status, event, verdict_event FROM claims WHERE project = ? AND predicate = 'scene.planned_after' AND superseded_by IS NULL AND status <> 'rejected' ORDER BY event").all(project)) {
    const m = /^cut0:\/\/scene\/[^/]+\/([^/]+)$/.exec(c.subject);
    if (!m) continue;
    const isOwner = ['accepted', 'edited', 'picked'].includes(c.status) && Number.isInteger(c.verdict_event);
    const raw = isOwner && c.owner_value !== null ? c.owner_value : c.value;
    let val = null;
    try { val = JSON.parse(raw); } catch { continue; }
    if (val !== null && typeof val !== 'string') continue;
    const rank = isOwner ? 2 : 1;
    const seq = isOwner ? c.verdict_event : c.event;
    const prev = plannedClaims.get(m[1]);
    if (!prev || rank > prev.rank || (rank === prev.rank && seq > prev.seq)) plannedClaims.set(m[1], { rank, seq, value: val });
  }
  const byKey = new Map();
  for (const n of nodes.values()) if (n !== root && n.row.key) byKey.set(n.row.key, n.id);
  const resolvePlanned = (n) => {
    if (n === root) return null;
    const claim = plannedClaims.get(n.id);
    const raw = (n.row.author === 'owner' && n.row.planned_after)
      ? n.row.planned_after
      : (claim && claim.rank === 2 ? claim.value : (n.row.planned_after ?? claim?.value ?? null));
    if (!raw) return null;
    if (raw === 'start') return 'start';
    let target = nodes.has(raw) ? raw : null;
    if (!target && endedById.has(raw)) target = liveTargets(raw).at(-1) ?? null;
    if (!target && byKey.has(raw)) target = byKey.get(raw);
    return target && target !== n.id ? target : null;
  };
  for (const n of nodes.values()) n.planned_after = resolvePlanned(n);

  let places = null;
  const placeOf = (id) => (places ??= namedPlaces(store, decisions, branches)).get(id) ?? null;
  // Where nobody gave a part its place: as the newest cut whose order is known plays them (films.mjs), one it lacks where the
  // plan of the story has it, then as they were made. A cut's lists are read by their names, so that says no order.
  let inCut = null;
  const cutPlace = (id) => {
    if (!inCut) {
      const said = [...(versionShotsOf(store).filmsOf(project).films.find((f) => f.in_order && !f.rejected)?.parts.keys() ?? [])];
      const named = new Map([...nodes.values()].filter((n) => n !== root).map((n) => [sceneKey(n.row.name), n.id]));
      const planned = plannedOrder(store.db, project).map((name) => named.get(sceneKey(name))).filter(Boolean);
      planned.forEach((x, i) => { if (!said.includes(x)) said.splice(said.indexOf(planned.slice(0, i).findLast((y) => said.includes(y))) + 1, 0, x); });
      inCut = new Map(said.map((x, i) => [x, i]));
    }
    return inCut.get(id) ?? inCut.size;
  };
  const order = (a, b) => {
    const [pa, pb] = [a.row.position, b.row.position];
    if (pa !== null || pb !== null) return (pa === null) - (pb === null) || (pa ?? 0) - (pb ?? 0) || num(a.id) - num(b.id);
    const [ta, tb] = [placeOf(a.id), placeOf(b.id)];
    return (ta === null) - (tb === null) || (ta ?? 0) - (tb ?? 0) || cutPlace(a.id) - cutPlace(b.id) || num(a.id) - num(b.id) || a.id.localeCompare(b.id);
  };
  for (const n of nodes.values()) {
    const hasFloating = n.children.some((c) => c.row.position === null && c.planned_after !== null);
    if (!hasFloating) {
      n.children.sort(order);
      continue;
    }
    const anchored = n.children.filter((c) => c.row.position !== null || c.planned_after === null).sort(order);
    const floating = n.children.filter((c) => c.row.position === null && c.planned_after !== null)
      .sort((a, b) => num(a.id) - num(b.id) || a.id.localeCompare(b.id));
    const result = [...anchored];
    const placed = new Set(result.map((c) => c.id));
    const startNodes = [];
    const rest = [];
    for (const f of floating) {
      if (f.planned_after === 'start') startNodes.push(f);
      else rest.push(f);
    }
    if (startNodes.length) {
      result.unshift(...startNodes);
      for (const f of startNodes) placed.add(f.id);
    }
    let pending = rest;
    for (let pass = 0; pass < floating.length && pending.length; pass++) {
      const next = [];
      let moved = false;
      for (const f of pending) {
        if (!placed.has(f.planned_after)) { next.push(f); continue; }
        let idx = result.findIndex((c) => c.id === f.planned_after) + 1;
        while (idx < result.length && result[idx].row.position === null && result[idx].planned_after === f.planned_after) idx++;
        result.splice(idx, 0, f);
        placed.add(f.id);
        moved = true;
      }
      pending = next;
      if (!moved) break;
    }
    if (pending.length) result.push(...pending.sort(order));
    n.children = result;
  }

  // The owner's standing picks that play: the newest on each scene of a version with something to show.
  const byId = new Map(branches.map((b) => [b.id, b]));
  const answering = new Map();
  for (const b of branches) if (b.option) answering.set(`${b.option.decision}/${b.option.option}`, b);
  const decisionsById = new Map(decisions.map((x) => [x.id, x]));
  const picks = new Map();
  const shots = versionShotsOf(store);
  for (const p of precedents ?? store.listPrecedents({ project, status: 'standing', kind: 'pick' })) {
    const n = p.kind === 'pick' && p.pick?.id ? nodes.get(p.scene) : null;
    if (!n || n.row.carried.includes(p.id)) continue;
    let version = null;
    let list = null;
    if (p.branches && byId.has(p.pick.id)) [version, list] = [{ branch: p.pick.id }, byId.get(p.pick.id).ranges];
    else if (p.decision) {
      const x = decisionsById.get(p.decision);
      const o = x?.options.find((y) => y.id === p.pick.id);
      let b = o && ((o.branch && byId.get(o.branch)) || answering.get(`${x.id}/${o.id}`));
      if (!b && o && !o.version && !o.media?.length) {
        if (/^b\d+$/.test(o.id) && byId.has(o.id)) b = byId.get(o.id);
        else if (x.scene && typeof o.label === 'string' && o.label.trim()) {
          const want = o.label.trim().toLowerCase();
          const hits = branches.filter((cand) => cand.scene === x.scene && cand.label.trim().toLowerCase() === want);
          if (hits.length === 1) b = hits[0];
        }
      }
      if (b) [version, list] = [{ branch: b.id }, b.ranges];
      else if (o?.version) {
        const ex = store.getExport(o.version);
        if (ex) [version, list] = [{ export: ex.id }, Array.isArray(ex.ranges) ? ex.ranges : (ex.clips ?? []).map((cl) => ({ asset: cl.asset, in: cl.in, out: cl.out }))];
      } else if (o?.media?.length) [version, list] = [{ decision: x.id, option: o.id }, o.media];
    }
    // A version whose file changed since the pick plays as it was picked, never shots nobody picked;
    // pinned is the state of the file the pick was on. One of a Final Cut project plays the project
    // as it is now. Both say that it changed.
    const since = version?.branch ? shots.changedSince(version.branch, ruledWhen(p)) : null;
    const then = since ? shots.played(version.branch, ruledWhen(p)) : null;
    if (then) list = then.ranges;
    const segs = version ? segsOf(store, fc, list) : [];
    if (version) n.ruled = Date.parse(p.said_at ?? p.time);
    n.chosen = version?.branch && !segs.length ? { branch: version.branch, pinned: then ? shots.pinOf(version.branch, ruledWhen(p)) : null } : null;
    if (segs.length) picks.set(n.id, { ruling: p.id, version, segs, ...(since ? { changed_since: { ...sinceSaid(since), plays: then ? 'as picked' : 'as it is now' } } : {}), ...(then ? { pinned: shots.pinOf(version.branch, ruledWhen(p)) } : {}) });
  }

  const taken = new Map();
  function settle(n, depth, covered) {
    n.depth = depth;
    n.pick = picks.get(n.id) ?? null;
    n.covered_by = covered;
    for (const c of n.children) {
      c.parent = n;
      settle(c, depth + 1, covered ?? (n.pick ? n.id : null));
    }
    // A scene that plays its cut plays only what no scene before it plays of the same project.
    const cut = n.row.cut ? cutOf(store, fc, n.row.cut, !covered && !n.pick && !n.children.length ? taken : null) : null;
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
  const last = shots.filmAt(project, { at: Infinity }).parts;
  if (last.size) {
    const ruled = (n) => !!(n.pick || n.chosen);
    // A version cut0 keeps of the Final Cut project a part plays, and when it came to play what it plays.
    const cutAt = (n) => { const b = branches.find((x) => x.scene === n.id && x.current === true && x.state !== 'superseded'); return b ? shots.movedAt(b.id, b.time) : -Infinity; };
    for (const n of nodes.values()) n.last = n === root && !last.get(FILM)?.whole ? null : last.get(n.id) ?? null;
    for (const n of nodes.values()) {
      if (n.last && byId.has(n.last.branch) && !byId.get(n.last.branch).held && !ruled(n) && !n.covered_by && !(cutAt(n) >= n.last.at)) n.made = n.last;
    }
    // Of a part and what lies in it, what was made later; what the owner picked inside it stands.
    const over = (n, at) => n.children.some((c) => ruled(c) || (c.made && c.made.at > at) || over(c, at));
    for (const n of nodes.values()) if (n !== root && n.made && over(n, n.made.at)) n.made = null;
    // A version of the whole film (one made outside cut0, of which only its pieces are known) stands for every part of it.
    // What was picked or made of a part since then stands beside it: what of the whole it takes the place of is not known.
    if (root.made) for (const n of nodes.values()) if (n !== root && (n.ruled > root.made.at || n.made?.at > root.made.at)) n.later = true;
    const inside = (n) => { for (const c of n.children) { c.under = c.later ? null : n.made ? n.id : n.under; inside(c); } };
    inside(root);
  }
  return { root, nodes, ended: endedRows, fc };
}
