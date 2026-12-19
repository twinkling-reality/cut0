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
import { ruledWhen, sinceSaid, versionShotsOf } from './version-shots.mjs';

export const ZERO = seconds(0);
const num = (id) => Number(String(id).replace(/^[a-z]+/, '').split('-')[0]);
const qmin = (a, b) => (a.cmp(b) <= 0 ? a : b);
const numId = (id) => Number(String(id).replace(/^[a-z]+/, ''));
// The frame rate of a video or a project (a Q), else null: sound and stills have no frames.
export const frameRate = (asset) => ((asset?.type === 'video' || asset?.type === 'sequence') && asset.rate ? seconds(asset.rate) : null);
export const sumOf = (segs) => segs.reduce((t, s) => t.add(s.out.sub(s.in)), ZERO);

// Where an item starts in its first media, from its placement's sources, or null.
function sourceIn(v) {
  const m = /^cut0:\/\/range\/[^/]+\/([^-]+)-/.exec(v?.sources?.[0] ?? '');
  try { return m ? seconds(m[1]) : null; } catch { return null; }
}

// The primary storylines of a project's Final Cut projects, as reads of the library place them.
export function finalCut(store, project) {
  const cache = new Map();
  // The newest run that placed a sequence's items, looked up once (a search for the newest run per
  // row would grow with the square of the items).
  const newestRun = store.db.prepare("SELECT run FROM observations WHERE project = ? AND asset = ? AND name = 'fcp.placement' ORDER BY CAST(substr(run, 2) AS INTEGER) DESC LIMIT 1");
  // The newest read of a sequence, or one read of it: { run, spine: [{ item, kind, tc, in, out }],
  // length, placements (every item, each lane, as observed) }.
  function read(sequence, run = null) {
    const k = `${sequence}/${run ?? ''}`;
    if (!cache.has(k)) {
      const at = run ?? newestRun.get(project, sequence)?.run ?? null;
      const list = at ? store.listObservations({ project, asset: sequence, name: 'fcp.placement', run: at, latest: false, full: true, limit: 200000 }) : [];
      // Each placement with its times read once (tin, tout).
      const placed = list.filter((o) => o.about?.in !== null && o.about?.out !== null && o.value).map((o) => ({ ...o, tin: seconds(o.about.in), tout: seconds(o.about.out) }));
      const spine = placed.filter((o) => o.value.connected_to === null && o.value.kind !== 'transition')
        .map((o) => ({ item: o.value.item, kind: o.value.kind, tc: o.value.tc ?? null, in: o.tin, out: o.tout, src: sourceIn(o.value) }))
        .sort((a, b) => a.in.cmp(b.in) || a.out.cmp(b.out));
      const length = spine.reduce((m, x) => (x.out.cmp(m) > 0 ? x.out : m), ZERO);
      cache.set(k, list.length ? { run: list[0].run, spine, byItem: new Map(spine.map((x) => [x.item, x])), length, placements: placed } : null);
    }
    return cache.get(k);
  }
  // A sequence's own metadata (origin, ref_kind, angles) from one read.
  function sequenceInfo(sequence, run = null) {
    const k = `info/${sequence}/${run ?? ''}`;
    if (!cache.has(k)) {
      const at = run ?? newestRun.get(project, sequence)?.run ?? null;
      const obs = at ? store.listObservations({ project, asset: sequence, name: 'fcp.sequence', run: at, latest: false, full: true, limit: 1 })[0] : null;
      cache.set(k, obs?.value ?? null);
    }
    return cache.get(k);
  }
  // What the newest read of a sequence marks: { edits (times between spine items), gaps,
  // transitions, markers: [{ t, kind }] }, from the same read as its placements.
  function marks(sequence) {
    const k = `marks/${sequence}`;
    if (!cache.has(k)) {
      const r = read(sequence);
      const edits = new Map();
      for (const x of r?.spine ?? []) for (const t of [x.in, x.out]) edits.set(t.toString(), t);
      const span = (o) => ({ in: o.tin, out: o.tout });
      cache.set(k, !r ? null : {
        edits: [...edits.values()].sort((a, b) => a.cmp(b)),
        gaps: r.spine.filter((x) => x.kind === 'gap'),
        transitions: r.placements.filter((o) => o.value.kind === 'transition' && o.value.connected_to === null).map(span),
        markers: store.listObservations({ project, asset: sequence, name: 'fcp.marker', run: r.run, latest: false, full: true, limit: 100000 })
          .filter((o) => o.about?.in !== null).map((o) => ({ t: seconds(o.about.in), kind: o.value?.kind ?? 'marker' })),
      });
    }
    return cache.get(k);
  }
  // The projects of the newest read of each library that read projects: [{ sequence, run, fcp
  // (Final Cut's id), length, rate, saved, name, event }], in the order the reads give them (never
  // by folder name); a name and event only when the read kept names (class P).
  function projects() {
    if (cache.has('projects')) return cache.get('projects');
    const newest = new Map();
    for (const r of store.db.prepare(`SELECT DISTINCT o.run AS run, r.event AS event, r.params AS params FROM observations o JOIN runs r ON r.id = o.run
      WHERE o.project = ? AND o.name = 'fcp.sequence'`).all(project)) {
      const lib = JSON.parse(r.params).library ?? '';
      if (!newest.has(lib) || newest.get(lib).event < r.event) newest.set(lib, r);
    }
    const out = [];
    for (const r of [...newest.values()].sort((a, b) => a.event - b.event)) {
      const names = new Map(store.listObservations({ project, name: 'fcp.name', run: r.run, latest: false, full: true, limit: 100000 })
        .filter((o) => o.value?.of === 'project').map((o) => [o.about.asset, o.value]));
      // As the read wrote them: the order of the library's projects.
      for (const o of store.listObservations({ project, name: 'fcp.sequence', run: r.run, latest: false, full: true, limit: 100000 }).sort((x, y) => numId(x.id) - numId(y.id))) {
        if (o.value?.is_reference) continue;
        const id = o.about.asset;
        const n = names.get(id);
        out.push({
          sequence: id, run: r.run, fcp: o.value.project, length: read(id)?.length ?? ZERO, rate: o.value.frame_duration ? seconds(1).div(seconds(o.value.frame_duration)).toString() : null,
          saved: o.value.saved ?? null, name: n?.name ?? null, event: n?.event ?? null,
        });
      }
    }
    cache.set('projects', out);
    return out;
  }
  // The anchor of a time on the newest read.
  function anchorAt(sequence, t) {
    const r = read(sequence);
    if (!r || t.cmp(ZERO) <= 0) return 'start';
    if (t.cmp(r.length) >= 0) return 'end';
    const it = r.spine.find((x) => x.in.cmp(t) <= 0 && x.out.cmp(t) > 0) ?? r.spine.find((x) => x.in.cmp(t) > 0);
    return { item: it.item, offset: t.sub(qmin(it.in, t)).toString(), run: r.run };
  }
  // The time an anchor gives on the newest read, with a line when its clip was cut out. An anchor
  // keeps its frame of the material: when the clip starts later or earlier in its media (a head
  // trim), the offset moves by as much, and stays inside the clip.
  function timeOf(sequence, a) {
    const r = read(sequence);
    if (a === 'start' || !r) return { t: ZERO };
    if (a === 'end') return { t: r.length };
    const hit = r.byItem.get(a.item);
    const old = a.run === r.run ? r : read(sequence, a.run);
    if (hit) {
      const was = old?.byItem.get(a.item);
      const shift = was?.src && hit.src ? was.src.sub(hit.src) : ZERO;
      const off = seconds(a.offset).add(shift);
      const len = hit.out.sub(hit.in);
      if (off.cmp(ZERO) < 0 || off.cmp(len) > 0) {
        return { t: off.cmp(ZERO) < 0 ? hit.in : hit.out, moved: `the frame a boundary was on${hit.tc ? ` in the clip at ${hit.tc}` : ''} was trimmed away in Final Cut: the boundary moved to the clip's ${off.cmp(ZERO) < 0 ? 'start' : 'end'}` };
      }
      return { t: hit.in.add(off) };
    }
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
  // A project's frame rate, looked up once.
  function rateOf(sequence) {
    const k = `rate/${sequence}`;
    if (!cache.has(k)) cache.set(k, frameRate(store.getAsset(sequence)));
    return cache.get(k);
  }
  return { read, sequenceInfo, marks, projects, anchorAt, timeOf, piece, rateOf };
}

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

// The film now: { root, nodes (live scenes by id), ended (rows), fc }. Each node: { id, row,
// parent, children, depth, pick, plays, covered_by, segs (what it plays when not covered),
export function filmOf(store, project, { decisions = store.listDecisions({ project }), branches = store.listBranches({ project }), precedents = null } = {}) {
  const fc = finalCut(store, project);
  const rows = store.sceneRows(project);
  const nodes = new Map(rows.filter((r) => r.status === 'live').map((r) => [r.id, { id: r.id, row: r, children: [] }]));
  if (!nodes.has(FILM)) {
    nodes.set(FILM, { id: FILM, row: { project, id: FILM, event: 0, parent: null, position: 0, planned_after: null, name: '', key: FILM, class: 'D', status: 'live', cut: null, made: 'film', carried: [], from: [], role: null, role_class: null, role_by: null, role_time: null, role_event: null, line: null, line_class: null, line_by: null, line_time: null, line_event: null }, children: [] });
  }
  const root = nodes.get(FILM);
  for (const n of nodes.values()) if (n !== root) (nodes.get(n.row.parent) ?? root).children.push(n);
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
  const order = (a, b) => {
    const [pa, pb] = [a.row.position, b.row.position];
    if (pa !== null || pb !== null) return (pa === null) - (pb === null) || (pa ?? 0) - (pb ?? 0) || num(a.id) - num(b.id);
    const [ta, tb] = [placeOf(a.id), placeOf(b.id)];
    return (ta === null) - (tb === null) || (ta ?? 0) - (tb ?? 0) || num(a.id) - num(b.id) || a.id.localeCompare(b.id);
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
  return { root, nodes, ended: endedRows, fc };
}
