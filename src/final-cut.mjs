// What the reads of a library say of its Final Cut projects: their primary storylines, marks and
// names, and where an anchor (scene-tree.mjs) is on the newest read. Both the film as it plays
// (scene-tree.mjs) and what a version plays (version-shots.mjs) are worked out from it.
import { seconds } from './time.mjs';

export const ZERO = seconds(0);
const qmin = (a, b) => (a.cmp(b) <= 0 ? a : b);
const numId = (id) => Number(String(id).replace(/^[a-z]+/, ''));
// The frame rate of a video or a project (a Q), else null: sound and stills have no frames.
export const frameRate = (asset) => ((asset?.type === 'video' || asset?.type === 'sequence') && asset.rate ? seconds(asset.rate) : null);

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
