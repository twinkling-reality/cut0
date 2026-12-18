// The first cut from Final Cut, from a library read already in the store (the connector is
// unchanged):
//
//   the projects    each project of the newest read of each library, with its length, rate and
//                   saved time (its name and event folder only for a reader that may see class P),
//                   and which are likely the film's sections, in order, with the owner op film
//                   that would choose them. Nothing is chosen until the owner sends it.
//   a scene laid    one scene's cut as ranges: each item its Final Cut pieces place (every lane,
//   out             connected clips, storylines and expanded compound, multicam and synchronized
//                   clips), with its time in the scene and the film, its range on the project,
//                   its ranges on the media and on the files (the library's start timecode taken
//                   off), its lane and what it is connected to. An unexpanded compound or
//                   reference clip is one range of its length.
//   suggested       boundaries cut0 suggests inside a scene cut from a project: at gaps, chapter
//                   markers, transitions, and song sections and stops (observations music.section
//                   and music.mark on the media the scene plays), each moved to the nearest edit
//                   within half a second, with what it rests on and the scene op that accepts it.
//                   An ordinary marker suggests nothing by itself (an editor leaves hundreds); one
//                   where something else suggests a boundary is listed in its basis. None is
//                   applied by itself.
//
//   GET /api/board/film?project=<id>                  read("cut0://film/<project>")
//   GET /api/board/scene?project=<id>&scene=<id>      read("cut0://scene/<project>/<scene>")
import { Refusal, checkProjectId } from './refusal.mjs';
import { HELD, PRIVATE } from './graph.mjs';
import { underHold, mutedBy } from './holds.mjs';
import { round6, rangeUri } from './records.mjs';
import { rangeOf, MAX_RANGE_S, MAX_EXPANDED_ITEMS } from './preview-plan.mjs';
import { seconds, onGrid, frameAtOrBefore, nearestFrame } from './time.mjs';
import { FILM } from './scenes.mjs';
import { ZERO, filmOf, segsOf, splitAt, sumOf } from './scene-tree.mjs';

export { MAX_EXPANDED_ITEMS };

const secs = (q) => (q === null || q === undefined ? null : round6(q.toNumber()));
const numRun = (r) => Number(String(r).slice(1));
const NEAR = seconds('1/2');
const MAX_REF_DEPTH = 8;
const qmax = (a, b) => (a.cmp(b) >= 0 ? a : b);
const qmin = (a, b) => (a.cmp(b) <= 0 ? a : b);
const dist = (a, b) => (a.cmp(b) >= 0 ? a.sub(b) : b.sub(a));
// What a boundary may rest on, in the order a suggestion lists them.
const BASES = ['gap', 'chapter', 'marker', 'transition', 'song section', 'song stop', 'edit'];

// The projects of the newest reads, and the likely sections: one project for each event folder
// when names are kept (the newest saved in each, the folders in the order the read gives them,
// never sorted by name), else the longest project as the whole film. The owner sets the order in
// choosing the film.
export function filmChoices(store, project, reader) {
  checkProjectId(project, 'project');
  store.needProject(project);
  const film = filmOf(store, project);
  const all = film.fc.projects();
  const names = reader.seen(project, 'P');
  const projects = all.map((x) => ({
    sequence: x.sequence, duration_s: secs(x.length), rate: x.rate, saved: x.saved, ...(names ? { name: x.name, event: x.event } : {}),
  }));
  const usedKeys = new Set();
  const safePartName = (raw) => {
    const clean = String(raw ?? '').trim().replace(/\s+/g, ' ');
    if (!clean) return null;
    const keyOf = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    const base = keyOf(clean);
    if (!base || base === FILM || base === 'whole-film' || /^s\d+$/.test(base)) return null;
    if (!usedKeys.has(base)) { usedKeys.add(base); return clean; }
    for (let i = 2; i < 1000; i++) {
      const cand = `${clean} ${i}`;
      const k = keyOf(cand);
      if (!usedKeys.has(k)) { usedKeys.add(k); return cand; }
    }
    return null;
  };
  let likely = [];
  let suggestedParts = [];
  if (all.some((x) => x.event)) {
    const byEvent = new Map();
    const groups = new Map();
    for (const x of all) {
      if (!x.event) continue;
      if (!byEvent.has(x.event) || String(x.saved ?? '') > String(byEvent.get(x.event).saved ?? '')) byEvent.set(x.event, x);
      const arr = groups.get(x.event) ?? [];
      arr.push(x);
      groups.set(x.event, arr);
    }
    likely = [...byEvent.values()];
    for (const [evName, arr] of groups) {
      const sorted = [...arr].sort((a, b) => String(b.saved ?? '').localeCompare(String(a.saved ?? '')));
      const cur = sorted[0];
      const partName = names ? safePartName(evName) : null;
      suggestedParts.push({
        ...(partName ? { name: partName, class: 'P' } : { class: 'D' }),
        current: cur.sequence,
        versions: sorted.map((v) => ({
          sequence: v.sequence,
          ...(names && v.name ? { label: v.name, class: 'P' } : {}),
          state: v.sequence === cur.sequence ? 'done' : 'superseded',
          ...(v.length ? { duration_s: secs(v.length) } : {}),
        })),
      });
    }
  } else if (all.length) {
    const longest = all.reduce((m, x) => (x.length.cmp(m.length) > 0 ? x : m));
    likely = [longest];
    const partName = names ? safePartName(longest.name) : null;
    suggestedParts = [{
      ...(partName ? { name: partName, class: 'P' } : { class: 'D' }),
      current: longest.sequence,
      versions: all.map((v) => ({
        sequence: v.sequence,
        ...(names && v.name ? { label: v.name, class: 'P' } : {}),
        state: v.sequence === longest.sequence ? 'done' : 'superseded',
        ...(v.length ? { duration_s: secs(v.length) } : {}),
      })),
    }];
  }
  const chosen = [...film.nodes.values()].filter((n) => n.row.cut?.pieces?.some((p) => p.kind === 'final-cut')).map((n) => n.id);
  return {
    project, projects, chosen,
    library_parts: suggestedParts,
    suggested: chosen.length || !likely.length ? null : {
      sequences: likely.map((x) => x.sequence),
      op: { op: 'film', project, sequences: likely.map((x) => x.sequence) },
      parts: suggestedParts,
      parts_op: { op: 'film', project, parts: suggestedParts, imported: true },
    },
    line: `${projects.length} Final Cut project${projects.length === 1 ? '' : 's'} in the newest read${chosen.length ? `; the film is chosen (${chosen.length} section${chosen.length === 1 ? '' : 's'})`
      : likely.length ? `; ${likely.length} likely section${likely.length === 1 ? '' : 's'}, chosen with the film op` : ''}.`,
  };
}

// A range of an item's media for a part of its time on the project: the same part of it, or all
// of it for a retimed item (whose speed the read does not give).
function partOf(uri, o, from, to, retimed) {
  const r = rangeOf(uri);
  if (!r?.in || !r.out || retimed) return uri;
  const a = r.in.add(from.sub(o.tin));
  return rangeUri(r.asset, a, a.add(to.sub(from)));
}

// Resolve the inner placements of a referenced compound, multicam or synchronized sequence,
// memoizing missing (null) sequences per read so repeated references never re-query SQLite.
function resolveRefChildren(film, refCache, o, from, to, ctx, { audioOnly = false } = {}) {
  const v = o.value;
  const key = `${v.ref_sequence}/${ctx.run ?? ''}`;
  let entry;
  if (refCache.has(key)) {
    entry = refCache.get(key);
  } else {
    const refRead = film.fc.read(v.ref_sequence, ctx.run);
    entry = refRead && refRead.placements.length
      ? { refRead, refInfo: film.fc.sequenceInfo(v.ref_sequence, ctx.run) }
      : null;
    refCache.set(key, entry);
  }
  if (!entry) return null;
  const { refRead, refInfo } = entry;
  const isMulticam = refInfo?.ref_kind === 'multicam' || refRead.placements.some((p) => p.value?.angle_id);
  let innerItems = refRead.placements;
  if (isMulticam) {
    const knownAngles = new Set([
      ...(refInfo?.angles ?? []).map((a) => a.id),
      ...refRead.placements.map((p) => p.value?.angle_id).filter(Boolean),
    ]);
    const activeVideo = v.video_angle && knownAngles.has(v.video_angle)
      ? v.video_angle
      : (refInfo?.angles?.find((a) => a.enabled !== false)?.id ?? refInfo?.angles?.[0]?.id ?? refRead.placements.find((p) => p.value?.angle_id)?.value.angle_id ?? null);
    const givenAudio = Array.isArray(v.audio_angles) ? v.audio_angles.filter((a) => knownAngles.has(a)) : [];
    const activeAudio = new Set(givenAudio.length ? givenAudio : (activeVideo ? [activeVideo] : []));
    innerItems = refRead.placements.filter((p) => {
      const aid = p.value?.angle_id;
      return !aid || activeAudio.has(aid) || (!audioOnly && aid === activeVideo);
    });
  }
  const baseOrigin = refInfo?.origin !== undefined && refInfo?.origin !== null ? seconds(refInfo.origin) : ZERO;
  const angleOrigins = new Map();
  for (const a of refInfo?.angles ?? []) {
    if (a.origin !== undefined && a.origin !== null) angleOrigins.set(a.id, seconds(a.origin));
  }
  const mapped = [];
  for (const inner of innerItems) {
    const innerOrigin = (inner.value.angle_id && angleOrigins.get(inner.value.angle_id)) ?? baseOrigin;
    const outerSrcStart = v.source_start !== undefined && v.source_start !== null ? seconds(v.source_start) : innerOrigin;
    const srcStartAtOTin = outerSrcStart.sub(innerOrigin);
    const innerFrom = srcStartAtOTin.add(from.sub(o.tin));
    const innerTo = srcStartAtOTin.add(to.sub(o.tin));
    if (inner.tin.cmp(innerTo) >= 0 || inner.tout.cmp(innerFrom) <= 0) continue;
    const ia = qmax(inner.tin, innerFrom);
    const ib = qmin(inner.tout, innerTo);
    const outerShift = o.tin.sub(srcStartAtOTin);
    mapped.push({ inner, ia, ib, outerShift, projAt: ctx.toProject(ia.add(outerShift)), lane: inner.value.lane ?? 0 });
  }
  mapped.sort((a, b) => a.projAt.cmp(b.projAt) || a.lane - b.lane);
  return mapped;
}

// One scene's cut laid out as ranges, in scene order: each piece of a Final Cut project as the
// items its newest read places in it, a fixed range as itself. When `version` (a branch id) is
// given, lays out that version's ranges in the same shape so any version can be inspected.
export function sceneRanges(store, project, scene, reader, { maxExpandedItems = MAX_EXPANDED_ITEMS, version = null } = {}) {
  checkProjectId(project, 'project');
  store.needProject(project);
  const film = filmOf(store, project);
  const s = store.sceneFor(project, scene ?? FILM, 'scene');
  const n = s?.id ? film.nodes.get(s.id) : null;
  if (!n) throw new Refusal({ field: 'scene', fix: `no scene ${JSON.stringify(scene)} in project ${project}: read the story for its scenes.` }, 404);
  let segList = n.segs;
  let totalLen = n.length;
  let plays = n.plays;
  let versionId = null;
  if (version !== null && version !== undefined && version !== '') {
    if (typeof version !== 'string' || !/^b\d+$/.test(version)) {
      throw new Refusal({ field: 'version', fix: 'version is a branch id like "b12".' });
    }
    const br = store.getBranch(version);
    if (!br || br.project !== project || br.scene !== n.id || (!reader.owner && !reader.seen(project, br.class))) {
      throw new Refusal({ field: 'version', fix: `no version ${JSON.stringify(version)} in scene ${n.id}.` }, 404);
    }
    versionId = br.id;
    plays = 'version';
    if (br.ranges.length) segList = segsOf(store, film.fc, br.ranges);
    else if (br.sequence) segList = segsOf(store, film.fc, [{ asset: br.sequence }]);
    else segList = [];
    totalLen = segList.length ? sumOf(segList) : (typeof br.duration_s === 'number' && Number.isFinite(br.duration_s) ? seconds(br.duration_s) : ZERO);
  }
  const held = (uri) => {
    const r = rangeOf(uri);
    return r && !reader.shown({ asset: r.asset, in_s: r.in?.toNumber() ?? null, out_s: r.out?.toNumber() ?? null });
  };
  const ingestedFiles = new Set(
    store.db.prepare("SELECT DISTINCT p.asset FROM asset_paths p JOIN assets a ON a.id = p.asset WHERE p.project = ? AND a.type != 'sequence' AND p.path NOT LIKE 'fcp://%'")
      .all(project).map((r) => r.asset),
  );
  let projectLibToFile = null;
  const fallbackForRun = (run) => {
    if (!run) return null;
    if (!projectLibToFile) {
      projectLibToFile = new Map();
      const seen = new Set();
      for (const row of store.db.prepare("SELECT asset, value FROM observations WHERE project = ? AND name = 'fcp.file' ORDER BY event DESC").all(project)) {
        if (!row.asset || seen.has(row.asset)) continue;
        seen.add(row.asset);
        try {
          const target = JSON.parse(row.value)?.asset;
          if (typeof target === 'string') projectLibToFile.set(row.asset, target);
        } catch { /* ignore */ }
      }
    }
    return projectLibToFile;
  };
  const mapSourcesToFiles = (uris, fb) => {
    if (!fb || !fb.size) return [];
    const mapped = [];
    for (const u of uris) {
      const pr = rangeOf(u);
      const target = pr && fb.get(pr.asset);
      if (!target) continue;
      mapped.push(pr.in && pr.out ? rangeUri(target, pr.in, pr.out) : `cut0://asset/${target}`);
    }
    return mapped;
  };
  const ranges = [];
  const refCache = new Map();
  const budget = { count: 0, limit: maxExpandedItems, exceeded: false };
  let at = ZERO;
  for (const seg of segList) {
    const length = seg.out.sub(seg.in);
    const isSeq = seg.fc || store.getAsset(seg.asset)?.type === 'sequence';
    const r = isSeq ? film.fc.read(seg.asset) : null;
    const base = (from, to) => ({ scene_in_s: secs(at.add(from.sub(seg.in))), scene_out_s: secs(at.add(to.sub(seg.in))), film_in_s: n.film_in === null ? null : secs(n.film_in.add(at).add(from.sub(seg.in))) });
    if (!r) {
      const uri = rangeUri(seg.asset, seg.in, seg.out);
      const fixedFile = ingestedFiles.has(seg.asset) ? seg.asset : null;
      ranges.push({ ...base(seg.in, seg.out), ...(held(uri) ? HELD : { range: uri, file: fixedFile }) });
    } else {
      const emitPlacement = (o, from, to, ctx, depth, seen) => {
        const v = o.value;
        const effLane = ctx.lane !== 0 ? ctx.lane : (v.lane ?? 0);
        const effRetimed = ctx.retimed || !!v.retimed;
        const effItem = ctx.prefix ? `${ctx.prefix}${v.item}` : v.item;
        const effConnected = v.connected_to ? (ctx.prefix ? `${ctx.prefix}${v.connected_to}` : v.connected_to) : ctx.connectedTo;
        if (typeof v.ref_sequence === 'string' && depth < MAX_REF_DEPTH && !seen.has(v.ref_sequence) && !budget.exceeded) {
          const mapped = resolveRefChildren(film, refCache, o, from, to, ctx);
          if (mapped) {
            const cost = Math.max(1, mapped.length);
            if (budget.count + cost > budget.limit) {
              budget.exceeded = true;
            } else {
              budget.count += cost;
              const nextSeen = new Set(seen);
              nextSeen.add(v.ref_sequence);
              for (const m of mapped) {
                emitPlacement(m.inner, m.ia, m.ib, {
                  run: ctx.run, toProject: (t) => ctx.toProject(t.add(m.outerShift)),
                  lane: effLane, connectedTo: effConnected, prefix: `${effItem}/`, retimed: effRetimed,
                }, depth + 1, nextSeen);
              }
              return;
            }
          }
        }
        const projFrom = ctx.toProject(from);
        const projTo = ctx.toProject(to);
        const sources = (v.sources ?? []).map((u) => partOf(u, o, from, to, effRetimed));
        const fb = fallbackForRun(ctx.run);
        const rawFiles = (v.files ?? []).length ? v.files : mapSourcesToFiles(v.sources ?? [], fb);
        const files = rawFiles.map((u) => partOf(u, o, from, to, effRetimed));
        const audioFallback = (v.audio?.files ?? []).length ? v.audio.files : mapSourcesToFiles(v.audio?.sources ?? [], fb);
        const audioUris = [...(v.audio?.sources ?? []), ...audioFallback];
        const fileAsset = files.map(rangeOf).find((pr) => pr?.asset && ingestedFiles.has(pr.asset))?.asset ?? null;
        const out = {
          ...base(projFrom, projTo), kind: v.kind, item: effItem, lane: effLane, connected_to: effConnected,
          sequence: rangeUri(seg.asset, projFrom, projTo), sources, files, file: fileAsset, ...(v.ref ? { ref_kind: v.ref_kind ?? 'reference' } : {}), ...(effRetimed ? { retimed: true } : {}),
        };
        ranges.push([...sources, ...files, ...audioUris].some(held) ? { ...base(projFrom, projTo), kind: v.kind, lane: out.lane, ...HELD } : out);
      };
      const items = r.placements.filter((o) => o.tin.cmp(seg.out) < 0 && o.tout.cmp(seg.in) > 0)
        .sort((a, b) => a.tin.cmp(b.tin) || (a.value.lane ?? 0) - (b.value.lane ?? 0));
      const rootSeen = new Set([seg.asset]);
      const rootCtx = { run: r.run, toProject: (t) => t, lane: 0, connectedTo: null, prefix: '', retimed: false };
      for (const o of items) emitPlacement(o, qmax(o.tin, seg.in), qmin(o.tout, seg.out), rootCtx, 0, rootSeen);
    }
    at = at.add(length);
  }
  return {
    project, scene: n.id, ...(versionId ? { version: versionId } : {}), name: n.id === FILM || reader.seen(project, n.row.class) ? n.row.name : PRIVATE, plays,
    film_in_s: secs(n.film_in), duration_s: secs(totalLen), ranges,
    line: `${ranges.length} range${ranges.length === 1 ? '' : 's'} in ${versionId ? `${n.id} (${versionId})` : n.id}, ${secs(totalLen)} s.`,
  };
}

// The boundaries cut0 suggests inside a scene that plays its cut from a Final Cut project:
// [{ at_s, film_s, at, film, basis, op, still }], in scene order.
export function suggestionsFor(store, project, film, n, reader = { owner: false, seen: () => false, shown: () => false }) {
  if (n.plays !== 'cut' || n.children.length || !n.segs.some((s) => s.fc)) return [];
  const found = new Map();
  let at = ZERO;
  const songs = songMarks(store, project, film, reader);
  for (const seg of n.segs) {
    const m = seg.fc ? film.fc.marks(seg.asset) : null;
    if (m) {
      // The nearest edit within NEAR: the edits are in order, so the two around t.
      const near = (t) => {
        let [lo, hi] = [0, m.edits.length];
        while (lo < hi) {
          const mid = (lo + hi) >> 1;
          if (m.edits[mid].cmp(t) < 0) lo = mid + 1;
          else hi = mid;
        }
        let best = null;
        for (const e of [m.edits[lo - 1], m.edits[lo]]) if (e && dist(e, t).cmp(NEAR) <= 0 && (!best || dist(e, t).cmp(dist(best, t)) < 0)) best = e;
        return best;
      };
      const add = (t, basis, checkHold = false) => {
        if (t.cmp(seg.in) <= 0 || t.cmp(seg.out) >= 0) return;
        const e = near(t);
        const x = e ?? t;
        if (x.cmp(seg.in) <= 0 || x.cmp(seg.out) >= 0) return;
        if (checkHold && !reader.owner && !reader.shown({ asset: seg.asset, in_s: x.toNumber(), out_s: x.toNumber() })) return;
        const k = at.add(x.sub(seg.in)).toString();
        const f = found.get(k) ?? { t: at.add(x.sub(seg.in)), basis: new Set() };
        f.basis.add(basis);
        if (e && !e.eq(t)) f.basis.add('edit');
        found.set(k, f);
      };
      for (const g of m.gaps) add(g.out, 'gap');
      for (const x of m.markers) if (x.kind === 'chapter' || x.kind === 'marker') add(x.t, x.kind);
      for (const x of m.transitions) add(x.in.add(x.out.sub(x.in).div(2)), 'transition');
      for (const x of songs(seg.asset)) add(x.t, x.basis, true);
    }
    at = at.add(seg.out.sub(seg.in));
  }
  const action = n.row.made === 'final-cut' ? 'divide' : 'split';
  // An ordinary marker only adds to a boundary something else suggests.
  const alone = (f) => [...f.basis].every((b) => b === 'marker' || b === 'edit');
  const list = [...found.values()].filter((f) => !alone(f)).sort((a, b) => a.t.cmp(b.t));
  // Ready stills/preview request for the part starting at one boundary, capped to MAX_RANGE_S on
  // the first video or project segment's frame grid. Null when empty or held for a non-owner reader.
  function stillForPart(part) {
    if (!part.length) return null;
    if (!reader.owner && part.some((s) => !reader.shown({ asset: s.asset, in_s: s.in.toNumber(), out_s: s.out.toNumber() }))) return null;
    const rate = part.find((x) => x.rate)?.rate ?? null;
    const limit = rate ? onGrid(frameAtOrBefore(seconds(MAX_RANGE_S), rate), rate) : seconds(MAX_RANGE_S);
    const [first] = splitAt(film.fc, part, limit);
    if (!first.length) return null;
    if (first.length === 1) {
      const s = first[0];
      if (s.rate && onGrid(nearestFrame(s.out, s.rate), s.rate).cmp(onGrid(nearestFrame(s.in, s.rate), s.rate)) <= 0) return null;
      return { project, recipe: 'range', of: { asset: s.asset, in: s.in.toString(), out: s.out.toString() } };
    }
    if (rate && onGrid(nearestFrame(sumOf(first), rate), rate).cmp(ZERO) <= 0) return null;
    return { project, recipe: 'range', of: { ranges: first.map((s) => rangeUri(s.asset, s.in, s.out)) } };
  }
  return list.map((f, i) => {
    const at_s = secs(f.t);
    const end = i + 1 < list.length ? list[i + 1].t : n.length;
    const [, afterStart] = splitAt(film.fc, n.segs, f.t);
    const [part] = splitAt(film.fc, afterStart, end.sub(f.t));
    return {
      at_s, film_s: n.film_in === null ? null : secs(n.film_in.add(f.t)),
      at: f.t.toString(), film: n.film_in === null ? null : n.film_in.add(f.t).toString(),
      basis: BASES.filter((b) => f.basis.has(b)),
      op: { op: 'scene', project, action, scene: n.id, at_s: action === 'divide' ? [at_s] : at_s },
      still: stillForPart(part),
    };
  });
}

// Song sections and stops on the media a project plays, as times on the project: lazy lookup
// sequence -> [{ t, basis }]. Each observation is on a file or a media asset; an item that plays
// that part of it places it. Cached per (film, reader) so owner results are never shared with
// non-owner readers, holds + observation classes are enforced for non-owner readers, and unchosen
// projects are never read.
const songCache = new WeakMap();
const EMPTY_MARKS = Object.freeze([]);
function songMarks(store, project, film, reader = { owner: false, seen: () => false, shown: () => false }) {
  let byReader = songCache.get(film);
  if (!byReader) {
    byReader = new WeakMap();
    songCache.set(film, byReader);
  }
  if (reader && typeof reader === 'object' && byReader.has(reader)) return byReader.get(reader);
  const heldOf = typeof store.heldOf === 'function' ? (id) => store.heldOf(id) : () => null;
  const mutedOf = mutedBy(store);
  // The newest run's, for each asset, kept in one pass (not a search for the newest run per row).
  const newest = (name) => {
    const rows = store.listObservations({ project, name, latest: false, full: true, limit: 100000 });
    const top = new Map();
    for (const o of rows) if (!top.has(o.about?.asset) || numRun(o.run) > numRun(top.get(o.about?.asset))) top.set(o.about?.asset, o.run);
    return rows.filter((o) => o.run === top.get(o.about?.asset));
  };
  const list = [...newest('music.section').map((o) => ({ o, basis: 'song section' })), ...newest('music.mark').map((o) => ({ o, basis: 'song stop' }))]
    .filter(({ o }) => {
      if (!o.about?.asset || o.about.in === null) return false;
      if (reader.owner) return true;
      if (!reader.seen(project, o.class)) return false;
      if (underHold(o, heldOf(o.about.asset), mutedOf) === null) return false;
      const inS = o.about.in_s ?? seconds(o.about.in).toNumber();
      const outS = o.about.out_s ?? (o.about.out !== null && o.about.out !== undefined ? seconds(o.about.out).toNumber() : inS);
      return reader.shown({ asset: o.about.asset, in_s: inS, out_s: outS });
    });
  if (!list.length) {
    const empty = () => EMPTY_MARKS;
    if (reader && typeof reader === 'object') byReader.set(reader, empty);
    return empty;
  }
  // The marks of each asset, their times read once.
  const onAsset = new Map();
  for (const { o, basis } of list) {
    const t = seconds(o.about.in);
    const dur = o.about.out !== null && o.about.out !== undefined ? qmax(ZERO, seconds(o.about.out).sub(t)) : ZERO;
    let arr = onAsset.get(o.about.asset);
    if (!arr) { arr = []; onAsset.set(o.about.asset, arr); }
    arr.push({ t, dur, obs: o, basis });
  }
  const seqHeldAt = (asset, tNum) => {
    if (reader.owner) return false;
    const h = heldOf(asset);
    if (h === true) return true;
    if (Array.isArray(h) && h.some(([s, e]) => tNum >= s && tNum <= e)) return true;
    return !reader.shown({ asset, in_s: tNum, out_s: tNum });
  };
  const uriHeldAtMark = (uri, anchorTin, placeT, dur, obs) => {
    const r = rangeOf(uri);
    if (!r?.asset) return false;
    const h = heldOf(r.asset);
    if (h === true) return true;
    if (!r.in || !r.out) return !!h || !reader.shown({ asset: r.asset, in_s: null, out_s: null });
    const markIn = r.in.add(placeT.sub(anchorTin));
    const markOut = markIn.add(dur);
    const inS = markIn.toNumber();
    const outS = markOut.toNumber();
    if (!reader.shown({ asset: r.asset, in_s: inS, out_s: outS })) return true;
    if (h && underHold({ name: obs.name, run: obs.run, about: { in_s: inS, out_s: outS } }, h, mutedOf) === null) return true;
    return false;
  };
  const refCache = new Map();
  const bySeq = new Map();
  const lookup = (seq) => {
    if (bySeq.has(seq)) return bySeq.get(seq);
    if (!reader.owner && (heldOf(seq) === true || !reader.shown({ asset: seq, in_s: null, out_s: null }))) {
      bySeq.set(seq, EMPTY_MARKS);
      return EMPTY_MARKS;
    }
    const r = film.fc.read(seq);
    if (!r) {
      bySeq.set(seq, EMPTY_MARKS);
      return EMPTY_MARKS;
    }
    const budget = { count: 0, limit: MAX_EXPANDED_ITEMS, exceeded: false };
    const marks = [];
    const scanPlacement = (o, from, to, ctx, depth, seen) => {
      const v = o.value;
      if (v.enabled === false) return;
      const effRetimed = ctx.retimed || !!v.retimed;
      if (effRetimed) return;
      if (typeof v.ref_sequence === 'string' && depth < MAX_REF_DEPTH && !seen.has(v.ref_sequence) && !budget.exceeded) {
        if (!reader.owner && (heldOf(v.ref_sequence) === true || !reader.shown({ asset: v.ref_sequence, in_s: null, out_s: null }))) return;
        const mapped = resolveRefChildren(film, refCache, o, from, to, ctx, { audioOnly: true });
        if (mapped) {
          const cost = Math.max(1, mapped.length);
          if (budget.count + cost > budget.limit) {
            budget.exceeded = true;
            return;
          }
          budget.count += cost;
          const nextSeen = new Set(seen);
          nextSeen.add(v.ref_sequence);
          const refSeq = v.ref_sequence;
          for (const m of mapped) {
            scanPlacement(m.inner, m.ia, m.ib, {
              run: ctx.run,
              toProject: (t) => ctx.toProject(t.add(m.outerShift)),
              retimed: effRetimed,
              heldAt: (innerT) => seqHeldAt(refSeq, innerT.toNumber()) || ctx.heldAt(innerT.add(m.outerShift)),
            }, depth + 1, nextSeen);
          }
          return;
        }
      }
      const mainUris = [...(v.files ?? []), ...(v.sources ?? [])];
      const audioUris = [...(v.audio?.files ?? []), ...(v.audio?.sources ?? [])];
      const audioTin = v.audio?.in !== undefined && v.audio?.in !== null ? seconds(v.audio.in) : o.tin;
      for (const uri of mainUris) {
        const u = rangeOf(uri);
        if (!u?.in || !u.out) continue;
        const visIn = qmax(u.in, u.in.add(from.sub(o.tin)));
        const visOut = qmin(u.out, u.in.add(to.sub(o.tin)));
        if (visOut.cmp(visIn) <= 0) continue;
        for (const { t, dur, obs, basis } of onAsset.get(u.asset) ?? []) {
          if (t.cmp(visIn) < 0 || t.cmp(visOut) >= 0) continue;
          const placeT = o.tin.add(t.sub(u.in));
          if (!reader.owner) {
            if (ctx.heldAt(placeT)) continue;
            if (mainUris.some((ru) => uriHeldAtMark(ru, o.tin, placeT, dur, obs))) continue;
            if (audioUris.some((ru) => uriHeldAtMark(ru, audioTin, placeT, dur, obs))) continue;
          }
          marks.push({ t: ctx.toProject(placeT), basis });
        }
      }
    };
    const rootSeen = new Set([seq]);
    const rootCtx = {
      run: r.run,
      toProject: (t) => t,
      retimed: false,
      heldAt: (t) => seqHeldAt(seq, t.toNumber()),
    };
    for (const o of r.placements) scanPlacement(o, o.tin, o.tout, rootCtx, 0, rootSeen);
    const result = marks.length ? marks : EMPTY_MARKS;
    bySeq.set(seq, result);
    return result;
  };
  if (reader && typeof reader === 'object') byReader.set(reader, lookup);
  return lookup;
}

// The owner's board: the projects and one scene laid out.
export function createFirstCut({ store }) {
  const OWNER_READER = { owner: true, seen: () => true, shown: () => true };
  return {
    route(p, q) {
      if (p === '/api/board/film') return filmChoices(store, q.get('project'), OWNER_READER);
      if (p === '/api/board/scene') return sceneRanges(store, q.get('project'), q.get('scene'), OWNER_READER, { version: q.get('version') || null });
      return undefined;
    },
  };
}
