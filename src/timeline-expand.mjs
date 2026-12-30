// Shared timeline expansion, hold-alias context, loudness/beat helpers, and ref resolution
// (branch b<n>, export x<n>, scene sc<n>/film, sequence a<hex>) over cut0's rational timebase.
// Used by compare.mjs, continuity.mjs, moments.mjs, resolve.mjs, reference-metrics.mjs, and faces.mjs.
import { Refusal, isStr } from './refusal.mjs';
import { PRIVATE } from './graph.mjs';
import { ASSET_ID, mergeHolds } from './records.mjs';
import { fileLinks, forgettable } from './newest.mjs';
import { standsIn } from './copies.mjs';
import { rangeOf, lengthOf } from './preview-plan.mjs';
import { overlaps, underHold, mutedBy } from './holds.mjs';
import { FILM, SCENE_ID } from './scenes.mjs';
import { ZERO, filmOf, frameRate, segsOf, standingOf } from './scene-tree.mjs';
import { scenesOfWork } from './scene-work.mjs';
import { Q, seconds, readTv } from './time.mjs';
import { versionShotsOf } from './version-shots.mjs';
import { timelineOfCut, versionNamed } from './version-named.mjs';
const BRANCH_REF = /^b\d{1,15}$/;
const EXPORT_REF = /^x\d{1,15}$/;
const PLACEMENT_RANGE = /^cut0:\/\/range\/(a[0-9a-f]{16})\/(-?\d+(?:[./]\d+)?)s?-(-?\d+(?:[./]\d+)?)s?$/;
const PLACEMENT_ASSET = /^cut0:\/\/asset\/(a[0-9a-f]{16})$/;
// What is no such id is read as a name (version-named.mjs).
const ID = new RegExp(`${BRANCH_REF.source}|${EXPORT_REF.source}|${SCENE_ID.source}|${ASSET_ID.source}`);
const ANY_ASSET_ID = /a[0-9a-f]{16}/g;
const MAX_REF_DEPTH = 8;
const MAX_EXPANDED_ITEMS = 50000;
const EDGE_WINDOW_S = 1.0;
const LOUDNESS_WINDOW_S = 0.4;
export const BEAT_TOL_FRAMES = 2n;
const FALLBACK_RATE = new Q(30n);

function parsePlacementNum(s) {
  const i = s.indexOf('/');
  if (i < 0) return Number(s);
  const den = Number(s.slice(i + 1));
  return den ? Number(s.slice(0, i)) / den : NaN;
}

export const qmin = (a, b) => (a.cmp(b) <= 0 ? a : b);
export const qmax = (a, b) => (a.cmp(b) >= 0 ? a : b);
export const round2 = (x) => Math.round(x * 100) / 100;

const once = (fn) => {
  const m = new Map();
  return (k) => {
    if (!m.has(k)) m.set(k, fn(k));
    return m.get(k);
  };
};

// ---------- Shared project data caches & hold checking ----------

// whole: a clip that is out of the film with a folder is itself, and not the copy that stands in for it.
export function createProjectContext(store, project, reader, { whole = false } = {}) {
  const assetOf = once((id) => store.getAsset(id));
  const readStore = Object.assign(Object.create(store), { getAsset: assetOf });
  const muted = mutedBy(store);

  // Every fcp.file mapping (library media asset id <-> ingested file content asset id).
  const { fileOf: fcpFileMap, links: aliasAdj } = fileLinks(store, project);

  // All bidirectional fcp.file aliases of an asset (including itself).
  const aliasesOf = once((assetId) => {
    if (!assetId) return [];
    if (!aliasAdj.has(assetId)) return [assetId];
    const seen = new Set([assetId]);
    const queue = [assetId];
    for (let i = 0; i < queue.length; i++) {
      for (const nb of aliasAdj.get(queue[i]) ?? []) {
        if (!seen.has(nb)) { seen.add(nb); queue.push(nb); }
      }
    }
    return [...seen];
  });

  const hasAnyHold = !!store.db.prepare('SELECT 1 FROM holds LIMIT 1').get();

  // Merged hold across an asset and all its bidirectional fcp.file aliases.
  const mergedHoldOf = once((assetId) => {
    if (!hasAnyHold || !assetId) return null;
    let h = null;
    for (const id of aliasesOf(assetId)) {
      const cur = store.heldOf(id);
      if (!cur) continue;
      h = mergeHolds(h, cur, { cap: false });
      if (h === true) return true;
    }
    return h;
  });

  // Latest loudness.momentary per asset, loaded lazily per requested asset.
  const loudnessMap = new Map();
  const loudnessStmt = store.db.prepare(
    "SELECT run, value FROM observations WHERE project = ? AND asset = ? AND name = 'loudness.momentary' ORDER BY CAST(substr(run, 2) AS INTEGER) DESC, event DESC LIMIT 1",
  );
  function getLoudness(assetId) {
    if (!assetId) return null;
    for (const id of aliasesOf(assetId)) {
      if (!loudnessMap.has(id)) {
        const r = loudnessStmt.get(project, id);
        if (!r) {
          loudnessMap.set(id, null);
        } else {
          try {
            const obs = { name: 'loudness.momentary', run: r.run, about: { asset: id, in_s: null, out_s: null }, value: JSON.parse(r.value) };
            const safe = reader.owner ? obs : underHold(obs, mergedHoldOf(id), muted);
            loudnessMap.set(id, safe?.value ?? null);
          } catch {
            loudnessMap.set(id, null);
          }
        }
      }
      const s = loudnessMap.get(id);
      if (s) return s;
    }
    return null;
  }

  // Latest music.beats per asset in one query.
  let beatsMap = null;
  function getAllBeats() {
    if (!beatsMap) {
      beatsMap = new Map();
      const rows = store.db.prepare(
        "SELECT asset, run, value FROM observations WHERE project = ? AND name = 'music.beats' ORDER BY CAST(substr(run, 2) AS INTEGER) DESC, event DESC",
      ).all(project);
      for (const r of rows) {
        if (!r.asset || beatsMap.has(r.asset)) continue;
        try {
          const obs = { name: 'music.beats', run: r.run, about: { asset: r.asset, in_s: null, out_s: null }, value: JSON.parse(r.value) };
          const safe = reader.owner ? obs : underHold(obs, mergedHoldOf(r.asset), muted);
          const v = safe?.value ?? null;
          if (v && ((Array.isArray(v.beats) && v.beats.length) || (Array.isArray(v.downbeats) && v.downbeats.length))) {
            beatsMap.set(r.asset, v);
          } else {
            beatsMap.set(r.asset, null);
          }
        } catch {
          beatsMap.set(r.asset, null);
        }
      }
    }
    return beatsMap;
  }

  const getBeats = (assetId) => {
    if (!assetId) return null;
    const all = getAllBeats();
    for (const id of aliasesOf(assetId)) {
      const s = all.get(id);
      if (s) return s;
    }
    return null;
  };
  // Whether the project has any music.beats observation on assetId or any alias (even if held),
  // so held or retimed songs never silently fall back to an unrelated song on the project.
  const hasAnyBeatsFor = (assetId) => {
    if (!assetId) return false;
    const all = getAllBeats();
    return aliasesOf(assetId).some((id) => all.has(id));
  };

  // Whether an asset (or any bidirectional fcp.file alias) has a hold covering [inQ, outQ].
  function isAssetRangeHeld(assetId, inQ, outQ) {
    if (!hasAnyHold || !assetId) return false;
    const h = mergedHoldOf(assetId);
    if (!h) return false;
    if (h === true) return true;
    if (inQ === null || outQ === null) return true;
    const a = inQ.toNumber();
    const b = outQ.toNumber();
    return !Number.isFinite(a) || !Number.isFinite(b) || !(b > a) || overlaps(a, b, h);
  }

  function isUriHeld(uri) {
    if (!hasAnyHold || typeof uri !== 'string') return false;
    let m = PLACEMENT_RANGE.exec(uri);
    if (m) {
      const h = mergedHoldOf(m[1]);
      if (!h) return false;
      if (h === true) return true;
      const a = parsePlacementNum(m[2]);
      const b = parsePlacementNum(m[3]);
      return !Number.isFinite(a) || !Number.isFinite(b) || !(b > a) || overlaps(a, b, h);
    }
    m = PLACEMENT_ASSET.exec(uri);
    if (m) return mergedHoldOf(m[1]) !== null;
    for (const hit of uri.matchAll(ANY_ASSET_ID)) {
      if (mergedHoldOf(hit[0]) !== null) return true;
    }
    return false;
  }

  // When a clip was taken, in seconds, as its newest record or its file says it; null where neither does.
  const takenAt = store.db.prepare("SELECT value FROM observations WHERE project = ? AND asset = ? AND name = 'meta.taken' ORDER BY event DESC LIMIT 1");
  const takenOf = once((assetId) => {
    let t = null;
    try { t = JSON.parse(takenAt.get(project, assetId)?.value ?? 'null')?.time ?? null; } catch { /* one that cannot be read says nothing */ }
    const ms = Date.parse(t ?? assetOf(assetId)?.taken ?? '');
    return Number.isFinite(ms) ? ms / 1000 : null;
  });

  const standIn = whole ? (id) => id : standsIn(store, project);
  const canonicalAsset = (assetId) => (assetId ? standIn(fcpFileMap.get(assetId) ?? assetId) : null);

  // Sequence names (fcp.name, Class P), loaded lazily per requested sequence.
  const seqNames = new Map();
  const seqNameStmt = store.db.prepare(
    "SELECT value FROM observations WHERE project = ? AND asset = ? AND name = 'fcp.name' ORDER BY CAST(substr(run, 2) AS INTEGER) DESC, event DESC",
  );
  function sequenceName(seqId) {
    if (!seqId) return null;
    if (!seqNames.has(seqId)) {
      let found = null;
      for (const r of seqNameStmt.all(project, seqId)) {
        try {
          const v = JSON.parse(r.value);
          if (v?.of === 'project' && typeof v.name === 'string') { found = v.name; break; }
        } catch { /* ignore */ }
      }
      seqNames.set(seqId, found);
    }
    return seqNames.get(seqId);
  }

  return { store, readStore, project, reader, assetOf, fcpFileMap, aliasesOf, mergedHoldOf, canonicalAsset, isAssetRangeHeld, isUriHeld, takenOf, getLoudness, getBeats, getAllBeats, hasAnyBeatsFor, sequenceName };
}

// Build film tree respecting reader's Class P visibility so hidden branches/picks are never expanded.
export function filmForReader(ctx) {
  const { store, readStore, project, reader } = ctx;
  const allBranches = store.listBranches({ project });
  const visible = (r) => reader.owner || reader.seen(project, r.class);
  const branches = reader.owner ? allBranches : allBranches.filter(visible);
  const film = reader.owner
    ? filmOf(readStore, project, { branches })
    : filmOf(readStore, project, {
      decisions: store.listDecisions({ project }).filter(visible),
      branches,
      precedents: store.listPrecedents({ project, status: 'standing', kind: 'pick' }).filter(visible),
    });
  film.branchesById = new Map(branches.map((b) => [b.id, b]));
  return film;
}

// The project and its film as they are now, for whoever only reads them: read once and shared, until the next event
// or until a followed file is saved, which moves what was made last. Only for the owner, whose view of it all is one.
const OWNER_READER = Object.freeze({ owner: true, seen: () => true, speechSeen: () => true, shown: () => true });
const filmsNow = forgettable();
export function filmNow(store, project, reader) {
  const read = (as) => { const ctx = createProjectContext(store, project, as); return { ctx, film: filmForReader(ctx) }; };
  const head = reader.owner === true ? store.head?.()?.hash : null;
  if (!head) return read(reader);
  let now = filmsNow.get(store);
  if (now?.head !== head) filmsNow.set(store, (now = { head, of: new Map() }));
  // Another one after each save of a file too.
  const made = versionShotsOf(store).filmsOf(project);
  if (now.of.get(project)?.made !== made) now.of.set(project, { made, ...read(OWNER_READER) });
  return now.of.get(project);
}

// ---------- Exact timeline expansion (shared with continuity.mjs) ----------

function partOfUri(uri, o, from, to, retimed) {
  if (retimed || (from.eq(o.tin) && to.eq(o.tout))) return uri;
  const r = rangeOf(uri);
  if (!r?.in || !r.out || r.out.cmp(r.in) <= 0) return uri;
  const a = r.in.add(from.sub(o.tin));
  return `cut0://range/${r.asset}/${a}-${a.add(to.sub(from))}`;
}

function parseClipUri(uri) {
  const r = rangeOf(uri);
  if (r?.asset) return r;
  if (typeof uri !== 'string') return null;
  const m = PLACEMENT_RANGE.exec(uri);
  if (m) {
    try {
      const a = seconds(m[2]);
      const b = seconds(m[3]);
      if (b.cmp(a) > 0) return { asset: m[1], in: a, out: b };
    } catch { /* fall through */ }
    return { asset: m[1], in: null, out: null };
  }
  const am = PLACEMENT_ASSET.exec(uri);
  if (am) return { asset: am[1], in: null, out: null };
  return null;
}

function resolveMulticamAngles(v, refInfo, refRead) {
  const isMulticam = refInfo?.ref_kind === 'multicam' || refRead.placements.some((p) => p.value?.angle_id);
  if (!isMulticam) return { isMulticam: false, activeVideo: null, activeAudio: null };
  const knownAngles = new Set([
    ...(refInfo?.angles ?? []).map((a) => a.id),
    ...refRead.placements.map((p) => p.value?.angle_id).filter(Boolean),
  ]);
  const activeVideo = v.video_angle && knownAngles.has(v.video_angle)
    ? v.video_angle
    : (refInfo?.angles?.find((a) => a.enabled !== false)?.id ?? refInfo?.angles?.[0]?.id ?? refRead.placements.find((p) => p.value?.angle_id)?.value.angle_id ?? null);
  const givenAudio = Array.isArray(v.audio_angles) ? v.audio_angles.filter((a) => knownAngles.has(a)) : [];
  const activeAudio = new Set(givenAudio.length ? givenAudio : (activeVideo ? [activeVideo] : []));
  return { isMulticam: true, activeVideo, activeAudio };
}

// Expand a list of segments [{ asset, in: Q, out: Q, rate }] starting at `startAt` on the timeline clock.
// Produces { items (primary storyline clips + gaps), audioTracks, overlays (what is connected over the
// primary storyline and seen, titles among them), transitions, duration, rate }.
export function expandSegments(ctx, film, segs, { startAt = ZERO, scene = null, opsCounter = null } = {}) {
  const items = [];
  const audioTracks = [];
  const overlays = [];
  const transitions = [];
  let cursor = startAt;
  let rate = null;
  const counter = opsCounter ?? { count: 0 };
  const bumpExpanded = () => {
    if (++counter.count > MAX_EXPANDED_ITEMS) {
      throw new Refusal({ field: 'timeline', fix: `timeline expands past ${MAX_EXPANDED_ITEMS} items: compare a narrower scene or ref.` }, 413);
    }
  };

  const refSequenceRangeHeld = (v, o, from, to, run, effRetimed) => {
    if (typeof v.ref_sequence !== 'string') return false;
    const h = ctx.mergedHoldOf(v.ref_sequence);
    if (!h) return false;
    if (h === true || effRetimed) return true;
    try {
      const refInfo = film.fc.sequenceInfo(v.ref_sequence, run);
      const origins = [refInfo?.origin !== undefined && refInfo?.origin !== null ? seconds(refInfo.origin) : ZERO];
      for (const a of refInfo?.angles ?? []) {
        if (a.origin !== undefined && a.origin !== null) origins.push(seconds(a.origin));
      }
      for (const origin of origins) {
        const outerSrcStart = v.source_start !== undefined && v.source_start !== null ? seconds(v.source_start) : origin;
        const srcStartAtOTin = outerSrcStart.sub(origin);
        const innerFrom = srcStartAtOTin.add(from.sub(o.tin));
        const innerTo = srcStartAtOTin.add(to.sub(o.tin));
        if (ctx.isAssetRangeHeld(v.ref_sequence, innerFrom, innerTo)) return true;
      }
      return false;
    } catch {
      return true;
    }
  };

  const collectHeldAudioSpans = (o, from, to, pctx, depth, seen, outSpans) => {
    bumpExpanded();
    const v = o.value;
    const effRetimed = pctx.retimed || !!v.retimed;
    const effEnabled = pctx.enabled && (v.enabled !== false);
    const projA = pctx.toProject(from);
    const projB = pctx.toProject(to);
    if (projB.cmp(projA) <= 0) return;
    if (pctx.held) {
      outSpans.push([projA, projB]);
      return;
    }
    if (typeof v.ref_sequence === 'string' && depth < MAX_REF_DEPTH && !seen.has(v.ref_sequence)) {
      const refRead = film.fc.read(v.ref_sequence, pctx.run);
      if (refRead && refRead.placements.length) {
        const refInfo = film.fc.sequenceInfo(v.ref_sequence, pctx.run);
        const { isMulticam, activeAudio } = resolveMulticamAngles(v, refInfo, refRead);
        const baseOrigin = refInfo?.origin !== undefined && refInfo?.origin !== null ? seconds(refInfo.origin) : ZERO;
        const angleOrigins = new Map();
        for (const a of refInfo?.angles ?? []) {
          if (a.origin !== undefined && a.origin !== null) angleOrigins.set(a.id, seconds(a.origin));
        }
        const nextSeen = new Set(seen);
        nextSeen.add(v.ref_sequence);
        for (const inner of refRead.placements) {
          const aid = inner.value?.angle_id ?? null;
          if (isMulticam && aid && !activeAudio.has(aid)) continue;
          const innerOrigin = (aid && angleOrigins.get(aid)) ?? baseOrigin;
          const outerSrcStart = v.source_start !== undefined && v.source_start !== null ? seconds(v.source_start) : innerOrigin;
          const srcStartAtOTin = outerSrcStart.sub(innerOrigin);
          const innerFrom = srcStartAtOTin.add(from.sub(o.tin));
          const innerTo = srcStartAtOTin.add(to.sub(o.tin));
          if (inner.tin.cmp(innerTo) >= 0 || inner.tout.cmp(innerFrom) <= 0) continue;
          const ia = qmax(inner.tin, innerFrom);
          const ib = qmin(inner.tout, innerTo);
          const outerShift = o.tin.sub(srcStartAtOTin);
          const refRangeHeld = effRetimed
            ? ctx.isAssetRangeHeld(v.ref_sequence, null, null)
            : ctx.isAssetRangeHeld(v.ref_sequence, ia, ib);
          collectHeldAudioSpans(inner, ia, ib, {
            run: pctx.run,
            toProject: (t) => pctx.toProject(t.add(outerShift)),
            retimed: effRetimed,
            enabled: effEnabled,
            held: refRangeHeld,
          }, depth + 1, nextSeen, outSpans);
        }
        return;
      }
    }
    const uris = [
      ...(v.sources ?? []).map((u) => partOfUri(u, o, from, to, effRetimed)),
      ...(v.files ?? []).map((u) => partOfUri(u, o, from, to, effRetimed)),
      ...(Array.isArray(v.audio?.sources) ? v.audio.sources : []),
      ...(Array.isArray(v.audio?.files) ? v.audio.files : []),
    ];
    if (refSequenceRangeHeld(v, o, from, to, pctx.run, effRetimed) || uris.some((u) => ctx.isUriHeld(u))) {
      outSpans.push([projA, projB]);
      if (v.audio && typeof v.audio.in === 'string' && typeof v.audio.out === 'string') {
        try {
          const aA = pctx.toProject(seconds(v.audio.in));
          const aB = pctx.toProject(seconds(v.audio.out));
          if (aB.cmp(aA) > 0) outSpans.push([aA, aB]);
        } catch { /* ignore */ }
      }
    }
  };

  for (const seg of segs) {
    const segLen = seg.out.sub(seg.in);
    if (segLen.cmp(ZERO) <= 0) continue;
    const segAsset = ctx.assetOf(seg.asset);
    const segRate = seg.rate ?? frameRate(segAsset);
    if (!rate && segRate) rate = segRate;

    const seqRead = segAsset?.type === 'sequence' ? film.fc.read(seg.asset) : null;
    if (seqRead) {
      const segItems = [];
      const heldProjSpans = [];
      const segStartTl = cursor;
      const segEndTl = cursor.add(segLen);
      const toTl = (projT) => segStartTl.add(projT.sub(seg.in));

      const emitPlacement = (o, from, to, pctx, depth, seen) => {
        bumpExpanded();
        const v = o.value;
        const effLane = pctx.lane !== 0 ? pctx.lane : (v.lane ?? 0);
        const effRetimed = pctx.retimed || !!v.retimed;
        const effEnabled = pctx.enabled && (v.enabled !== false);
        const effItem = pctx.prefix ? `${pctx.prefix}${v.item}` : (v.item ?? null);
        const effConnected = v.connected_to ? (pctx.prefix ? `${pctx.prefix}${v.connected_to}` : v.connected_to) : pctx.connectedTo;

        if (typeof v.ref_sequence === 'string' && depth < MAX_REF_DEPTH && !seen.has(v.ref_sequence)) {
          const refRead = film.fc.read(v.ref_sequence, pctx.run);
          if (refRead && refRead.placements.length) {
            const refInfo = film.fc.sequenceInfo(v.ref_sequence, pctx.run);
            const { isMulticam, activeVideo, activeAudio } = resolveMulticamAngles(v, refInfo, refRead);
            const baseOrigin = refInfo?.origin !== undefined && refInfo?.origin !== null ? seconds(refInfo.origin) : ZERO;
            const angleOrigins = new Map();
            for (const a of refInfo?.angles ?? []) {
              if (a.origin !== undefined && a.origin !== null) angleOrigins.set(a.id, seconds(a.origin));
            }
            const nextSeen = new Set(seen);
            nextSeen.add(v.ref_sequence);

            // Record any held spans on v.ref_sequence in project time so implicit gaps inside it stay held too.
            const refOwnHold = ctx.mergedHoldOf(v.ref_sequence);
            if (refOwnHold === true || (refOwnHold && effRetimed) || pctx.held) {
              heldProjSpans.push([pctx.toProject(from), pctx.toProject(to)]);
            } else if (Array.isArray(refOwnHold)) {
              const outerSrcBase = v.source_start !== undefined && v.source_start !== null ? seconds(v.source_start) : baseOrigin;
              const shiftBase = o.tin.sub(outerSrcBase.sub(baseOrigin));
              const innerBaseFrom = outerSrcBase.sub(baseOrigin).add(from.sub(o.tin));
              const innerBaseTo = outerSrcBase.sub(baseOrigin).add(to.sub(o.tin));
              for (const [hs, he] of refOwnHold) {
                const ha = qmax(seconds(hs), innerBaseFrom);
                const hb = qmin(seconds(he), innerBaseTo);
                if (hb.cmp(ha) > 0) heldProjSpans.push([pctx.toProject(ha.add(shiftBase)), pctx.toProject(hb.add(shiftBase))]);
              }
            }

            // Check if any audio-only active angle (including nested ref_sequences) overlaps a held range
            // so primary video clips overlapping it are marked held too.
            const heldAudioSpans = [];
            const mapped = [];
            for (const inner of refRead.placements) {
              const aid = inner.value?.angle_id ?? null;
              let isVideoAngle = pctx.isVideoAngle;
              let isAudioAngle = pctx.isAudioAngle;
              if (isMulticam && aid) {
                const keepV = aid === activeVideo;
                const keepA = activeAudio.has(aid);
                if (!keepV && !keepA) continue;
                isVideoAngle = pctx.isVideoAngle && keepV;
                isAudioAngle = pctx.isAudioAngle && keepA;
              }
              const innerOrigin = (aid && angleOrigins.get(aid)) ?? baseOrigin;
              const outerSrcStart = v.source_start !== undefined && v.source_start !== null ? seconds(v.source_start) : innerOrigin;
              const srcStartAtOTin = outerSrcStart.sub(innerOrigin);
              const innerFrom = srcStartAtOTin.add(from.sub(o.tin));
              const innerTo = srcStartAtOTin.add(to.sub(o.tin));
              if (inner.tin.cmp(innerTo) >= 0 || inner.tout.cmp(innerFrom) <= 0) continue;
              const ia = qmax(inner.tin, innerFrom);
              const ib = qmin(inner.tout, innerTo);
              const outerShift = o.tin.sub(srcStartAtOTin);
              const projA = pctx.toProject(ia.add(outerShift));
              const projB = pctx.toProject(ib.add(outerShift));
              const refRangeHeld = effRetimed
                ? ctx.isAssetRangeHeld(v.ref_sequence, null, null)
                : ctx.isAssetRangeHeld(v.ref_sequence, ia, ib);
              if (!isVideoAngle && isAudioAngle) {
                collectHeldAudioSpans(inner, ia, ib, {
                  run: pctx.run,
                  toProject: (t) => pctx.toProject(t.add(outerShift)),
                  retimed: effRetimed,
                  enabled: effEnabled,
                  held: pctx.held || refRangeHeld,
                }, depth + 1, nextSeen, heldAudioSpans);
              }
              mapped.push({ inner, ia, ib, outerShift, projAt: projA, projEnd: projB, lane: inner.value.lane ?? 0, isVideoAngle, isAudioAngle, refRangeHeld });
            }
            mapped.sort((a, b) => a.projAt.cmp(b.projAt) || a.lane - b.lane);
            for (const sp of heldAudioSpans) heldProjSpans.push(sp);
            for (const m of mapped) {
              const audioOverlapsHeld = heldAudioSpans.some(([ha, hb]) => m.projAt.cmp(hb) < 0 && m.projEnd.cmp(ha) > 0);
              emitPlacement(m.inner, m.ia, m.ib, {
                run: pctx.run,
                toProject: (t) => pctx.toProject(t.add(m.outerShift)),
                lane: effLane,
                connectedTo: effConnected,
                prefix: `${effItem ?? 'ref'}/`,
                retimed: effRetimed,
                enabled: effEnabled,
                held: pctx.held || m.refRangeHeld || audioOverlapsHeld,
                isVideoAngle: m.isVideoAngle,
                isAudioAngle: m.isAudioAngle,
              }, depth + 1, nextSeen);
            }
            return;
          }
        }

        const projFrom = pctx.toProject(from);
        const projTo = pctx.toProject(to);
        if (projTo.cmp(projFrom) <= 0) return;
        const tlFrom = toTl(projFrom);
        const tlTo = toTl(projTo);
        const dur = tlTo.sub(tlFrom);

        const sources = (v.sources ?? []).map((u) => partOfUri(u, o, from, to, effRetimed));
        const files = (v.files ?? []).map((u) => partOfUri(u, o, from, to, effRetimed));
        const audioSources = Array.isArray(v.audio?.sources) ? v.audio.sources : [];
        const audioFiles = Array.isArray(v.audio?.files) ? v.audio.files : [];
        const allUris = [...sources, ...files, ...audioSources, ...audioFiles];
        const held = pctx.held
          || ctx.isAssetRangeHeld(seg.asset, projFrom, projTo)
          || refSequenceRangeHeld(v, o, from, to, pctx.run, effRetimed)
          || allUris.some((u) => ctx.isUriHeld(u));

        const fileR = files.map(parseClipUri).find(Boolean) ?? null;
        const srcR = sources.map(parseClipUri).find(Boolean) ?? null;
        const libAsset = srcR?.asset ?? null;
        const asset = fileR?.asset ?? (libAsset ? ctx.canonicalAsset(libAsset) : null);
        const sourceIn = fileR?.in ?? srcR?.in ?? null;
        const sourceOut = fileR?.out ?? srcR?.out ?? null;

        // Split audio metadata if present.
        const aFileR = audioFiles.map(parseClipUri).find(Boolean) ?? null;
        const aSrcR = audioSources.map(parseClipUri).find(Boolean) ?? null;
        const audioLibAsset = aSrcR?.asset ?? libAsset;
        const audioAsset = aFileR?.asset ?? (audioLibAsset ? ctx.canonicalAsset(audioLibAsset) : null) ?? asset;
        const audioIn = aFileR?.in ?? aSrcR?.in ?? sourceIn;
        const audioOut = aFileR?.out ?? aSrcR?.out ?? sourceOut;

        const hasSplitAudio = !!(v.audio && typeof v.audio.in === 'string' && typeof v.audio.out === 'string' && audioAsset && audioIn !== null && audioOut !== null);
        let splitAudioAt = tlFrom;
        let splitAudioEnd = tlTo;
        let splitLeadS = 0;
        let splitTrailS = 0;
        if (hasSplitAudio) {
          const aProjIn = pctx.toProject(seconds(v.audio.in));
          const aProjOut = pctx.toProject(seconds(v.audio.out));
          const ca = qmax(aProjIn, seg.in);
          const cb = qmin(aProjOut, seg.out);
          if (cb.cmp(ca) > 0) {
            splitAudioAt = toTl(ca);
            splitAudioEnd = toTl(cb);
            splitLeadS = Math.max(0, tlFrom.sub(splitAudioAt).toNumber());
            splitTrailS = Math.max(0, splitAudioEnd.sub(tlTo).toNumber());
          }
        }

        const isPrimary = effLane === 0 && v.kind !== 'transition' && effConnected === null && pctx.isVideoAngle;
        if (isPrimary) {
          segItems.push({
            item: effItem,
            kind: String(v.kind ?? 'clip'),
            at: tlFrom,
            end: tlTo,
            duration: dur,
            asset,
            libAsset,
            sourceIn,
            sourceOut,
            audioAsset,
            audioLibAsset,
            audioIn,
            audioOut,
            audioAt: splitAudioAt,
            audioEnd: splitAudioEnd,
            splitLeadS,
            splitTrailS,
            held,
            retimed: effRetimed,
            enabled: effEnabled,
            rate: segRate ?? frameRate(ctx.assetOf(asset)),
            scene,
            sequence: seg.asset,
            run: pctx.run,
            projFrom,
            projTo,
            lane: effLane,
            roles: Array.isArray(v.roles) ? v.roles : [],
            splitAudio: hasSplitAudio,
          });
        } else if (v.kind === 'transition') {
          transitions.push({ at: tlFrom, end: tlTo, lane: effLane, item: effItem, sequence: seg.asset, run: pctx.run, held });
        } else if (effEnabled && effLane > 0 && pctx.isVideoAngle && v.kind !== 'gap') {
          overlays.push({
            at: tlFrom, end: tlTo, kind: String(v.kind ?? 'clip'), lane: effLane, asset, libAsset, sourceIn, sourceOut,
            held, retimed: effRetimed, item: effItem, sequence: seg.asset, run: pctx.run,
          });
        }

        // Track audio spans (both primary and connected clips) for beat sync and loudness.
        if (effEnabled && pctx.isAudioAngle && !['gap', 'transition', 'title', 'generator'].includes(v.kind)) {
          if (v.audio && typeof v.audio.in === 'string' && typeof v.audio.out === 'string' && audioAsset && audioIn !== null && audioOut !== null) {
            const aProjIn = pctx.toProject(seconds(v.audio.in));
            const aProjOut = pctx.toProject(seconds(v.audio.out));
            const ca = qmax(aProjIn, seg.in);
            const cb = qmin(aProjOut, seg.out);
            if (cb.cmp(ca) > 0) {
              const sShift = ca.sub(aProjIn);
              audioTracks.push({
                at: toTl(ca),
                end: toTl(cb),
                asset: audioAsset,
                libAsset: audioLibAsset,
                sourceIn: audioIn.add(sShift),
                sourceOut: audioIn.add(sShift).add(cb.sub(ca)),
                held,
                retimed: effRetimed,
                item: effItem,
                lane: effLane,
                roles: Array.isArray(v.roles) ? v.roles : [],
                sequence: seg.asset,
                run: pctx.run,
                projFrom: ca,
                projTo: cb,
              });
            }
          } else if (asset || libAsset) {
            audioTracks.push({
              at: tlFrom,
              end: tlTo,
              asset,
              libAsset,
              sourceIn,
              sourceOut,
              held,
              retimed: effRetimed,
              item: effItem,
              lane: effLane,
              roles: Array.isArray(v.roles) ? v.roles : [],
              sequence: seg.asset,
              run: pctx.run,
              projFrom,
              projTo,
            });
          }
        }
      };

      const overlapping = seqRead.placements
        .filter((o) => o.tin.cmp(seg.out) < 0 && o.tout.cmp(seg.in) > 0)
        .sort((a, b) => a.tin.cmp(b.tin) || (a.value.lane ?? 0) - (b.value.lane ?? 0));
      const rootSeen = new Set([seg.asset]);
      const rootCtx = { run: seqRead.run, toProject: (t) => t, lane: 0, connectedTo: null, prefix: '', retimed: false, enabled: true, held: false, isVideoAngle: true, isAudioAngle: true };
      for (const o of overlapping) emitPlacement(o, qmax(o.tin, seg.in), qmin(o.tout, seg.out), rootCtx, 0, rootSeen);

      segItems.sort((a, b) => a.at.cmp(b.at) || a.end.cmp(b.end));
      const isProjGapHeld = (gProjFrom, gProjTo) => ctx.isAssetRangeHeld(seg.asset, gProjFrom, gProjTo)
        || heldProjSpans.some(([ha, hb]) => gProjFrom.cmp(hb) < 0 && gProjTo.cmp(ha) > 0);
      // Insert implicit gaps if primary storyline has uncovered holes inside [segStartTl, segEndTl).
      let pos = segStartTl;
      for (const it of segItems) {
        if (it.at.cmp(pos) > 0) {
          const gapDur = it.at.sub(pos);
          items.push({
            item: null, kind: 'gap', at: pos, end: it.at, duration: gapDur,
            asset: null, libAsset: null, sourceIn: null, sourceOut: null,
            audioAsset: null, audioLibAsset: null, audioIn: null, audioOut: null,
            held: isProjGapHeld(seg.in.add(pos.sub(segStartTl)), seg.in.add(it.at.sub(segStartTl))),
            retimed: false, enabled: true, rate: segRate, scene,
          });
        }
        items.push(it);
        if (it.end.cmp(pos) > 0) pos = it.end;
      }
      if (segItems.length > 0 && pos.cmp(segEndTl) < 0) {
        items.push({
          item: null, kind: 'gap', at: pos, end: segEndTl, duration: segEndTl.sub(pos),
          asset: null, libAsset: null, sourceIn: null, sourceOut: null,
          audioAsset: null, audioLibAsset: null, audioIn: null, audioOut: null,
          held: isProjGapHeld(seg.in.add(pos.sub(segStartTl)), seg.out),
          retimed: false, enabled: true, rate: segRate, scene,
        });
      }
      cursor = segEndTl;
    } else {
      bumpExpanded();
      // Plain media asset range (video, audio, still, or unexpanded sequence with no read).
      const asset = ctx.canonicalAsset(seg.asset);
      const libAsset = seg.asset;
      const held = ctx.isAssetRangeHeld(seg.asset, seg.in, seg.out);
      const tlFrom = cursor;
      const tlTo = cursor.add(segLen);
      const isStill = segAsset?.type === 'image';
      const item = {
        item: null,
        kind: segAsset?.type === 'sequence' ? 'sequence' : 'clip',
        at: tlFrom,
        end: tlTo,
        duration: segLen,
        asset,
        libAsset,
        sourceIn: isStill ? null : seg.in,
        sourceOut: isStill ? null : seg.out,
        audioAsset: isStill ? null : asset,
        audioLibAsset: isStill ? null : libAsset,
        audioIn: isStill ? null : seg.in,
        audioOut: isStill ? null : seg.out,
        held,
        retimed: false,
        enabled: true,
        rate: segRate,
        scene,
      };
      items.push(item);
      if (!isStill && segAsset?.type !== 'sequence') {
        audioTracks.push({
          at: tlFrom,
          end: tlTo,
          asset,
          libAsset,
          sourceIn: seg.in,
          sourceOut: seg.out,
          held,
          retimed: false,
        });
      }
      cursor = tlTo;
    }
  }

  return { items, audioTracks, overlays, transitions, duration: cursor.sub(startAt), rate };
}

// ---------- What a version shows of cut0's clips ----------

// An item cut to a stretch of its timeline, its source range with it; null when none of it lies there.
function itemWithin(it, from, to) {
  const [at, end] = [qmax(it.at, from), qmin(it.end, to)];
  if (end.cmp(at) <= 0) return null;
  if (at.eq(it.at) && end.eq(it.end)) return it;
  const cut = { ...it, at, end, duration: end.sub(at) };
  if (it.sourceIn === null || it.sourceOut === null) return cut;
  const pace = it.sourceOut.sub(it.sourceIn).div(it.duration);
  return { ...cut, sourceIn: it.sourceIn.add(at.sub(it.at).mul(pace)), sourceOut: it.sourceOut.sub(it.end.sub(end).mul(pace)) };
}
// A shot as a version's file gives it (version-shots.mjs shownBy), as an item of the timeline, or null
// when the clip has nothing there.
export function itemOfShot(ctx, s, startAt, scene, more = {}) {
  const a = ctx.assetOf(s.asset);
  if (!a) return null;
  const still = a.type === 'image';
  const [at, end] = [startAt.add(seconds(s.at)), startAt.add(seconds(s.end))];
  const from = seconds(s.in);
  const to = still ? seconds(s.out) : qmin(seconds(s.out), lengthOf(a) ?? seconds(s.out));
  if (to.cmp(from) <= 0 || end.cmp(at) <= 0) return null;
  const [sourceIn, sourceOut] = still ? [null, null] : [from, to];
  const asset = ctx.canonicalAsset(s.asset);
  return {
    item: null, kind: 'clip', at, end, duration: end.sub(at), asset, libAsset: s.asset, sourceIn, sourceOut,
    audioAsset: still ? null : asset, audioLibAsset: still ? null : s.asset, audioIn: sourceIn, audioOut: sourceOut,
    held: ctx.isAssetRangeHeld(s.asset, from, to), retimed: false, enabled: true, rate: frameRate(a), scene, shot: s.shot, soundSaid: s.sound ?? {}, ...(s.eased ? { eased: true } : {}), ...(s.lead || s.trail ? { splitLeadS: s.lead ?? 0, splitTrailS: s.trail ?? 0 } : {}), ...more,
  };
}
// What a version shows. plays: what it plays, as expandSegments gives it, from startAt on. when: the
// moment it is asked for, with none given now. Gives
//   items, audioTracks  what a check of the cut goes through, shot by shot. A version followed from a
//                       folder has them by its own file, so also where cut0 lacks a clip of it; what lies
//                       under a rendered piece is not among them, since the piece is seen and heard there.
//   uses                each use of a clip (meant when its middle lies in a stretch the version lists as
//                       meant), read here once for every read that asks what is used: the same
//                       shots, and those inside its rendered pieces in the place of what lies under them.
//   not_known           how many of its rendered pieces do not say what is inside.
//   heard               what is heard of a clip where no picture of it plays: laid as sound alone, or inside a
//                       made sound (piece: its file)
//   made                its made pieces (version-shots.mjs madeIn), at and end in the film: { media, kind, at, end, known, maybe }
// By its own file it is laid out once from its start for a read, and what it gives is only read.
const laidOut = new WeakMap();
export function seenIn(ctx, branch, plays, { startAt = ZERO, scene = branch?.scene ?? null, when = null } = {}) {
  const file = branch?.id ? versionShotsOf(ctx.store).shownBy(branch.id, when) : null;
  if (!file) {
    // The shots of a version that is a list of ranges are known by their number.
    const list = branch?.ranges?.length && plays.items.every((it) => !it.sequence) ? plays.items.map((it, i) => ({ ...it, shot: i + 1 })) : plays.items;
    return { items: list, audioTracks: plays.audioTracks, uses: list, not_known: 0, heard: [], made: [] };
  }
  const kept = branch.sequence || startAt !== ZERO || scene !== (branch.scene ?? null) ? null : laidOut.get(ctx) ?? laidOut.set(ctx, new WeakMap()).get(ctx);
  if (kept?.has(file)) return kept.get(file);
  const shots = branch.sequence ? null : file.shots.map((s) => ({ sure: s.sure, it: itemOfShot(ctx, s, startAt, scene) })).filter((x) => x.it);
  const covers = file.pieces.map((p) => [startAt.add(seconds(p.at)), startAt.add(seconds(p.end))]);
  const items = shots ? shots.filter((x) => x.sure && !covers.some(([from, to]) => x.it.at.cmp(to) < 0 && x.it.end.cmp(from) > 0)).map((x) => x.it) : plays.items;
  const audioTracks = !shots ? plays.audioTracks : items.filter((it) => it.sourceIn !== null && ctx.assetOf(it.asset)?.type !== 'sequence')
    .map(({ at, end, asset, libAsset, sourceIn, sourceOut, held }) => ({ at, end, asset, libAsset, sourceIn, sourceOut, held, retimed: false }));
  let uses = shots ? shots.map((x) => x.it) : plays.items;
  for (const [i, p] of file.pieces.entries()) {
    if (!p.shots) continue;
    const [from, to] = covers[i];
    uses = uses.flatMap((it) => (it.end.cmp(from) <= 0 || it.at.cmp(to) >= 0 ? [it] : [itemWithin(it, it.at, from), itemWithin(it, to, it.end)].filter(Boolean)));
    uses.push(...p.shots.map((s) => itemOfShot(ctx, s, startAt, scene, { inside: true })).filter(Boolean).map((it) => itemWithin(it, from, to)).filter(Boolean));
  }
  // A made picture shows what is in it. Laid over the list, it takes the place of what is under it, as far as it is known.
  const there = (p, more) => (p.shots ?? []).map((s) => itemOfShot(ctx, s, startAt, scene, { piece: p.media, ...more })).filter(Boolean);
  const pieces = file.made ?? [];
  for (const p of pieces) {
    if (p.kind !== 'picture' || !p.shots) continue;
    const its = there(p, { inside: true });
    if (p.over) for (const { at: from, end: to } of its) uses = uses.flatMap((it) => (it.end.cmp(from) <= 0 || it.at.cmp(to) >= 0 ? [it] : [itemWithin(it, it.at, from), itemWithin(it, to, it.end)].filter(Boolean)));
    uses.push(...its);
  }
  // The sound of a clip under its own picture says nothing new.
  const own = (h) => uses.some((it) => it.asset === h.asset && it.sourceIn !== null && it.at.cmp(h.at) <= 0 && it.end.cmp(h.end) >= 0 && Math.abs(it.sourceIn.sub(it.at).sub(h.sourceIn).add(h.at).toNumber()) < 0.1);
  const heard = [...(file.heard ?? []).map((s) => itemOfShot(ctx, s, startAt, scene, { heard: true })).filter(Boolean), ...pieces.filter((p) => p.kind === 'sound').flatMap((p) => there(p, { heard: true }))].filter((h) => !own(h));
  const made = pieces.filter((p) => !p.song).map((p) => ({ media: p.media, kind: p.kind, at: startAt.add(seconds(p.at)), end: startAt.add(seconds(p.end)), known: !!p.shots, maybe: p.maybe }));
  // Its middle: a file rounds its stretches, and a shot beside one is not in it.
  const meant = (it) => { const t = it.at.sub(startAt).toNumber() + it.duration.toNumber() / 2; return file.meant.some((m) => t > m.at && t < m.end); };
  uses = uses.map((it) => (meant(it) ? { ...it, meant: true } : it));
  const out = { items, audioTracks, uses: uses.sort((a, b) => a.at.cmp(b.at)), not_known: file.pieces.filter((p) => !p.shots).length, heard, made };
  kept?.set(file, out);
  return out;
}

// The film as it stands (scene-tree.mjs standingOf), part by part: [{ node, branch, startAt, plays, uses,
// not_known, played, made, under }]. branch: the version that stands for it, or null (pinned the state of its
// file the owner picked, when it changed since); plays: what plays in the film there, as expandSegments gives
// it, or null when nothing does yet; startAt: where in the film, null with it; uses and not_known as seenIn
// gives them, of the version that stands for it, with its sound_tracks, heard and made_pieces (seenIn's made). Each use has part_at, its time in its
// part; off says that the film does not play it, so that its other times count from the start of its part too.
// made: the version that stands was made after what plays there; played are then the uses of what plays, and
// where nothing else was made the same as uses. under: a version of the part it lies in stands for it, so that
// it has no uses of its own.
export function filmParts(ctx, film, { top = film.root, scenes = null, opsCounter = { count: 0 } } = {}) {
  // A version held back, or replaced by another, stands for nothing.
  const newest = new Map([...(film.branchesById?.values() ?? [])].filter((b) => !b.held && b.state !== 'superseded').map((b) => [b.scene ?? FILM, b.id]));
  let cursor = ZERO;
  return standingOf(top, (id) => newest.get(id), scenes).map(({ node, plays: on, branch: id, pinned, made = false, under = null }) => {
    const startAt = on ? node.film_in ?? cursor : null;
    const from = startAt ?? ZERO;
    const branch = id ? film.branchesById?.get(id) ?? ctx.store.getBranch(id) : null;
    const plays = on ? expandSegments(ctx, film, node.segs, { startAt, scene: node.id, opsCounter }) : null;
    if (plays) cursor = startAt.add(plays.duration);
    const part = (it) => ({ ...it, part_at: it.at.sub(from), version: made || under ? null : branch?.id ?? null });
    if (made) return { node, branch, startAt, plays, ...versionUses(ctx, film, branch), played: (plays?.items ?? []).map(part), made };
    if (under) return { node, branch: null, startAt, plays, uses: [], not_known: 0, heard: [], made_pieces: [], sound_tracks: [], played: seenIn(ctx, branch, plays, { startAt: from, scene: node.id }).uses.map(part), under };
    const shown = plays ?? expandSegments(ctx, film, segsOf(ctx.readStore, film.fc, branch?.ranges), { scene: node.id, opsCounter });
    const { uses: seen, not_known, heard, made: made_pieces } = seenIn(ctx, branch, shown, { startAt: from, scene: node.id, when: pinned ? { event: pinned } : null });
    const uses = seen.map((it) => (on ? part(it) : { ...part(it), off: true }));
    return { node, branch, pinned, startAt, plays, uses, not_known, heard, made_pieces, sound_tracks: plays?.audioTracks ?? [], played: on ? uses : [] };
  });
}
// The uses of a version by itself, in no place of the film: { uses, not_known, sound_tracks }, read once for a
// film and shared by every version that is held against it.
const alone = new WeakMap();
function versionUses(ctx, film, branch) {
  if (!alone.has(film)) alone.set(film, new Map());
  const kept = alone.get(film);
  if (!kept.has(branch.id)) {
    // What its file says is all that is asked for; a Final Cut project's shots are in the project.
    const plays = branch.sequence || !versionShotsOf(ctx.store).shownBy(branch.id) ? expandSegments(ctx, film, segsOf(ctx.readStore, film.fc, branch.ranges), { scene: branch.scene ?? FILM }) : null;
    const { uses, not_known, heard, made } = seenIn(ctx, branch, plays);
    kept.set(branch.id, { uses: uses.map((it) => ({ ...it, part_at: it.at, version: branch.id, off: true })), not_known, heard, made_pieces: made, sound_tracks: [] });
  }
  return kept.get(branch.id);
}

// What a version is held against: the parts of its own film, as filmParts gives them. Of a version the film has
// now, the film as it stands (parts). Of any other the film it was made for (version-shots.mjs filmAt): the
// newest whole film it stands in, else the film as it stood when it was saved, with what the owner had picked by
// then; of one that is a Final Cut project, as it stood when that was last changed. A part no folder has a
// version of is in each as it stands; one whose versions all came later had then what plays there, if anything
// does.
const beside = new WeakMap();
export function partsBeside(ctx, film, branch, { scenes = null, parts = null } = {}) {
  const now = parts ?? filmParts(ctx, film, { scenes });
  const node = branch ? film.nodes.get(branch.scene) : null;
  const its = now.find((p) => p.node === node);
  if (!node || its?.branch?.id === branch.id || (branch.current === true && its?.plays && !its.branch)) return now;
  const shots = versionShotsOf(ctx.store);
  const at = shots.filmAt(ctx.project, { branch: branch.id }) ?? shots.filmAt(ctx.project, { at: shots.movedAt(branch.id, branch.time) });
  if (!beside.has(film)) beside.set(film, new Map());
  const kept = beside.get(film);
  if (!kept.has(at)) {
    const standing = new Map(now.map((p) => [p.node.id, p]));
    const versionIn = (id) => (!id ? null : film.branchesById ? film.branchesById.get(id) : ctx.store.getBranch(id)) ?? null;
    const of = (n) => {
      if (n.beside && !scenes) return [];
      const is = standing.get(n.id);
      const open = !scenes || n.id === FILM || scenes.has(n.id);
      if (open && is && !at.whole && n.ruled <= at.at) return [is];
      const was = open ? versionIn(at.parts.get(n.id)?.branch) : null;
      if (was) return [{ node: n, branch: was, startAt: null, plays: null, ...versionUses(ctx, film, was), played: [] }];
      const kids = n.children.flatMap(of);
      if (kids.length || !is) return kids;
      if (!n.last) return [is];
      return at.whole || !is.played.length ? [] : [{ ...is, branch: null, uses: is.played, not_known: 0, heard: [], made_pieces: [] }];
    };
    kept.set(at, of(film.root));
  }
  return kept.get(at);
}

// ---------- Loudness & beat-alignment helpers (shared with continuity.mjs) ----------

// Power-averaged LUFS from loudness.momentary over source span [a, b] in O(span / step).
export function loudnessOnSpan(series, a, b) {
  if (!series || !Array.isArray(series.values) || !series.values.length || !(series.step > 0)) return null;
  const { t0, step, values } = series;
  const k0 = Math.max(0, Math.floor((a - t0) / step));
  const k1 = Math.min(values.length - 1, Math.ceil((b + LOUDNESS_WINDOW_S - t0) / step));
  let sumStrict = 0;
  let cntStrict = 0;
  let sumOv = 0;
  let cntOv = 0;
  for (let k = k0; k <= k1; k++) {
    const v = values[k];
    if (typeof v !== 'number' || !Number.isFinite(v) || v <= -70) continue;
    const end = t0 + k * step;
    const start = end - LOUDNESS_WINDOW_S;
    if (end <= a + 1e-6 || start >= b - 1e-6) continue;
    const p = 10 ** (v / 10);
    sumOv += p;
    cntOv++;
    if (start >= a - 1e-6 && end <= b + 1e-6) {
      sumStrict += p;
      cntStrict++;
    }
  }
  const sum = cntStrict > 0 ? sumStrict : sumOv;
  const cnt = cntStrict > 0 ? cntStrict : cntOv;
  return cnt > 0 ? 10 * Math.log10(sum / cnt) : null;
}

export function clipLoudness(ctx, clip, edge = 'whole') {
  if (!clip || clip.kind === 'gap' || clip.enabled === false) return null;
  if (!ctx.reader.owner && clip.held) return null;
  const sIn = clip.audioIn ?? clip.sourceIn;
  const sOut = clip.audioOut ?? clip.sourceOut;
  if (sIn === null || sOut === null) return null;
  const series = (clip.audioAsset && ctx.getLoudness(clip.audioAsset))
    || (clip.asset && ctx.getLoudness(clip.asset))
    || (clip.audioLibAsset && ctx.getLoudness(clip.audioLibAsset))
    || (clip.libAsset && ctx.getLoudness(clip.libAsset))
    || null;
  if (!series) return null;
  const a0 = sIn.toNumber();
  const b0 = sOut.toNumber();
  if (!(b0 > a0)) return null;
  if (edge === 'out') return loudnessOnSpan(series, Math.max(a0, b0 - EDGE_WINDOW_S), b0);
  if (edge === 'in') return loudnessOnSpan(series, a0, Math.min(b0, a0 + EDGE_WINDOW_S));
  return loudnessOnSpan(series, a0, b0);
}

// Collect sorted deduplicated beat and downbeat timestamps on the timeline clock within [tlStart, tlEnd].
export function collectTimelineBeats(ctx, audioTracks, songs, tlStart, tlEnd) {
  const beatsRaw = [];
  const downbeatsRaw = [];
  const t0 = tlStart.toNumber();
  const t1 = tlEnd.toNumber();
  let hasExplicitSong = songs.length > 0;

  const pushFromSeries = (series, sIn, sOut, atTl) => {
    if (!series) return;
    for (const t of series.beats ?? []) {
      if (t >= sIn - 1e-6 && t <= sOut + 1e-6) {
        const mapped = atTl + (t - sIn);
        if (mapped >= t0 - 1e-6 && mapped <= t1 + 1e-6) beatsRaw.push(mapped);
      }
    }
    for (const t of series.downbeats ?? []) {
      if (t >= sIn - 1e-6 && t <= sOut + 1e-6) {
        const mapped = atTl + (t - sIn);
        if (mapped >= t0 - 1e-6 && mapped <= t1 + 1e-6) downbeatsRaw.push(mapped);
      }
    }
  };

  for (const tr of audioTracks) {
    const rawKnown = ctx.hasAnyBeatsFor(tr.asset) || ctx.hasAnyBeatsFor(tr.libAsset);
    if (rawKnown) hasExplicitSong = true;
    if (tr.retimed || tr.sourceIn === null || tr.sourceOut === null) continue;
    if (!ctx.reader.owner && tr.held) continue;
    const series = ctx.getBeats(tr.asset) ?? ctx.getBeats(tr.libAsset);
    if (!series) continue;
    pushFromSeries(series, tr.sourceIn.toNumber(), tr.sourceOut.toNumber(), tr.at.toNumber());
  }

  for (const sg of songs) {
    const fOutQ = sg.filmOut ?? tlEnd;
    const spanQ = fOutQ.sub(sg.filmIn);
    if (spanQ.cmp(ZERO) <= 0) continue;
    const maxSQ = sg.songIn.add(spanQ);
    if (!ctx.reader.owner && ctx.isAssetRangeHeld(sg.asset, sg.songIn, maxSQ)) continue;
    const series = ctx.getBeats(sg.asset);
    if (!series) continue;
    pushFromSeries(series, sg.songIn.toNumber(), maxSQ.toNumber(), sg.filmIn.toNumber());
  }

  // Fallback: only when the timeline carries no explicit song track or branch.song, use the newest
  // unheld project-level song beats observation (never merging multiple unrelated songs).
  if (!hasExplicitSong) {
    for (const [, series] of ctx.getAllBeats()) {
      if (!series) continue;
      pushFromSeries(series, t0, t1, t0);
      break;
    }
  }

  const dedup = (arr) => {
    arr.sort((a, b) => a - b);
    const out = [];
    for (const x of arr) if (!out.length || x - out[out.length - 1] > 1e-6) out.push(x);
    return out;
  };
  const downbeats = dedup(downbeatsRaw);
  const beats = dedup([...beatsRaw, ...downbeats]);
  return { available: beats.length > 0, beats, downbeats };
}

export function nearestTime(sorted, t) {
  if (!sorted.length) return null;
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid] < t) lo = mid + 1;
    else hi = mid;
  }
  let best = null;
  for (const idx of [lo - 1, lo]) {
    if (idx < 0 || idx >= sorted.length) continue;
    const v = sorted[idx];
    if (best === null || Math.abs(v - t) < Math.abs(best - t)) best = v;
  }
  return best;
}

export function beatTolerance(rate) {
  return new Q(BEAT_TOL_FRAMES).div(rate ?? FALLBACK_RATE);
}

// ---------- Ref resolution & scope checks ----------

function parseRefKind(ref, field) {
  if (!isStr(ref) || ref.length > 64) {
    throw new Refusal({ field, fix: `${field} is a branch (b<n>), export (x<n>), scene (sc<n> or "film"), or library sequence asset id (a<hex>).` });
  }
  if (BRANCH_REF.test(ref)) return 'branch';
  if (EXPORT_REF.test(ref)) return 'export';
  if (SCENE_ID.test(ref)) return 'scene';
  if (ASSET_ID.test(ref)) return 'sequence';
  throw new Refusal({ field, fix: `${JSON.stringify(ref)} is not a valid ref: give a branch (b<n>), export (x<n>), scene (sc<n> or "film"), or sequence asset id (a<hex>).` });
}

export function exportScopeAtWrite(store, exportId, author) {
  const row = store.db.prepare('SELECT event FROM exports WHERE id = ?').get(exportId);
  if (!row || typeof author !== 'string') return null;
  const w = store.db.prepare('SELECT project, scene, thread FROM scene_work WHERE lane = ? AND event <= ? ORDER BY event DESC LIMIT 1').get(author, row.event);
  if (!w || (!w.scene && !w.thread)) return null;
  return { project: w.project, scene: w.scene, thread: w.thread, scenes: scenesOfWork(store, w.project, w) };
}

function sequenceInScenes(ctx, film, seqId, allowedScenes) {
  const { store, project, reader } = ctx;
  const pieceUsesSeq = (p) => (p.kind === 'final-cut' && p.sequence === seqId)
    || (p.kind === 'ranges' && (p.ranges ?? []).some((r) => rangeOf(r)?.asset === seqId));

  // Refuse if any live scene outside allowedScenes uses this sequence in its cut, pick, or leaf segs.
  for (const [sid, n] of film.nodes) {
    if (allowedScenes.has(sid)) continue;
    if (n.row.cut?.pieces?.some(pieceUsesSeq)) return false;
    if (n.pick?.segs?.some((s) => s.asset === seqId)) return false;
    if (n.plays !== 'scenes' && n.segs.some((s) => s.asset === seqId)) return false;
  }

  const visibleBranches = store.listBranches({ project }).filter((b) => reader.owner || reader.seen(project, b.class));
  for (const b of visibleBranches) {
    if (allowedScenes.has(b.scene)) continue;
    if (b.sequence === seqId || b.ranges.some((r) => rangeOf(r)?.asset === seqId)) return false;
  }

  // Collect all spans of seqId covered by allowedScenes (cuts, segs, and visible branches).
  const seqLen = film.fc.read(seqId)?.length ?? ZERO;
  const covered = [];
  let referenced = false;
  for (const sid of allowedScenes) {
    const n = film.nodes.get(sid);
    if (!n) continue;
    for (const s of n.segs) {
      if (s.asset === seqId) {
        referenced = true;
        if (s.out.cmp(s.in) > 0) covered.push([s.in, s.out]);
      }
    }
    for (const p of n.pieces ?? []) {
      if (p.kind === 'final-cut' && p.sequence === seqId) {
        referenced = true;
        if (p.in_t && p.out_t && p.out_t.cmp(p.in_t) > 0) covered.push([p.in_t, p.out_t]);
      } else if (p.kind === 'ranges') {
        for (const x of p.ranges ?? []) {
          const r = rangeOf(x);
          if (r?.asset === seqId) {
            referenced = true;
            const a = r.in ?? ZERO;
            const b = r.out ?? seqLen;
            if (b.cmp(a) > 0) covered.push([a, b]);
          }
        }
      }
    }
  }
  for (const b of visibleBranches) {
    if (!allowedScenes.has(b.scene)) continue;
    if (b.sequence === seqId) {
      referenced = true;
      if (seqLen.cmp(ZERO) > 0) covered.push([ZERO, seqLen]);
    }
    for (const x of b.ranges) {
      const r = rangeOf(x);
      if (r?.asset === seqId) {
        referenced = true;
        const a = r.in ?? ZERO;
        const bEnd = r.out ?? seqLen;
        if (bEnd.cmp(a) > 0) covered.push([a, bEnd]);
      }
    }
  }
  if (!referenced) return false;
  if (seqLen.cmp(ZERO) <= 0) return true;

  // Verify allowedScenes covers the full [0, seqLen] of seqId (not a partial slice).
  covered.sort((x, y) => x[0].cmp(y[0]) || x[1].cmp(y[1]));
  let reach = ZERO;
  for (const [a, b] of covered) {
    if (a.cmp(reach) > 0) return false;
    if (b.cmp(reach) > 0) reach = b;
    if (reach.cmp(seqLen) >= 0) return true;
  }
  return reach.cmp(seqLen) >= 0;
}

export function resolveRef(ctx, film, ref, field, { revealed = { branch: () => false }, mine = () => false, scope = null } = {}) {
  const { store, project, reader } = ctx;
  if (isStr(ref) && ref.trim() && ref.length <= 200 && !ID.test(ref)) {
    const named = versionNamed(ctx, ref, field, scope, { exportScopeAtWrite });
    if (named.cut) return timelineOfCut(ctx, named.cut, field, { itemOfShot });
    ref = named.ref;
  }
  const kind = parseRefKind(ref, field);
  const notFound = () => new Refusal({ field, fix: `no ref ${ref} in project ${project}.` }, 404);
  const outOfScope = (what) => new Refusal({ field, fix: `${what} is outside your scene scope.` }, 403);

  if (kind === 'branch') {
    const b = store.getBranch(ref);
    if (!b || b.project !== project || (!reader.owner && !reader.seen(project, b.class))) throw notFound();
    if (scope && !scope.scenes.has(b.scene)) throw outOfScope(`${ref} (scene ${b.scene})`);
    const segs = [];
    if (b.ranges.length) {
      for (const x of b.ranges) {
        const r = rangeOf(x);
        const a = r?.asset ? ctx.assetOf(r.asset) : null;
        if (!a) continue;
        const from = r.in ?? ZERO;
        const to = r.out ?? (a.type === 'sequence' ? film.fc.read(a.id)?.length : lengthOf(a)) ?? ZERO;
        if (to.cmp(from) > 0) segs.push({ asset: a.id, in: from, out: to, rate: frameRate(a) });
      }
    } else if (b.sequence) {
      const len = film.fc.read(b.sequence)?.length ?? ZERO;
      if (len.cmp(ZERO) > 0) segs.push({ asset: b.sequence, in: ZERO, out: len, rate: film.fc.rateOf(b.sequence) });
    }
    const expanded = expandSegments(ctx, film, segs, { scene: b.scene });
    const duration = segs.length ? expanded.duration : (typeof b.duration_s === 'number' ? seconds(b.duration_s) : ZERO);
    const songs = b.song ? [{ asset: b.song.asset, songIn: seconds(b.song.song_in ?? 0), filmIn: seconds(b.song.film_in ?? 0), filmOut: null }] : [];
    const showWhy = revealed.branch(b.id) || mine(b.author);
    return {
      ref: b.id,
      kind: 'branch',
      label: b.label,
      direction: b.direction ?? null,
      why: showWhy ? (b.why ?? b.rationale ?? null) : null,
      scene: b.scene,
      rate: expanded.rate,
      duration,
      items: expanded.items,
      audioTracks: expanded.audioTracks,
      overlays: expanded.overlays,
      transitions: expanded.transitions,
      songs,
    };
  }

  if (kind === 'export') {
    const x = store.getExport(ref);
    if (!x || x.project !== project) throw notFound();
    if (scope) {
      const expScope = exportScopeAtWrite(store, x.id, x.author);
      const withinScope = expScope
        && expScope.project === project
        && expScope.scenes.size > 0
        && [...expScope.scenes].every((s) => scope.scenes.has(s));
      if (!withinScope) throw outOfScope(ref);
    }
    const rate = x.rate ? seconds(x.rate) : null;
    const rawClips = Array.isArray(x.clips) ? x.clips : [];
    const items = [];
    const audioTracks = [];
    let pos = ZERO;
    let totalDur = x.duration ? readTv(x.duration) : ZERO;
    for (const c of rawClips) {
      const at = readTv(c.offset);
      const dur = readTv(c.duration);
      const end = at.add(dur);
      if (end.cmp(totalDur) > 0) totalDur = end;
      if (at.cmp(pos) > 0) {
        items.push({
          item: null, kind: 'gap', at: pos, end: at, duration: at.sub(pos),
          asset: null, libAsset: null, sourceIn: null, sourceOut: null,
          audioAsset: null, audioLibAsset: null, audioIn: null, audioOut: null,
          held: false, retimed: false, enabled: true, rate, scene: null,
        });
      }
      const asset = ASSET_ID.test(String(c.asset)) ? ctx.canonicalAsset(c.asset) : null;
      const libAsset = ASSET_ID.test(String(c.asset)) ? c.asset : null;
      const sourceIn = seconds(c.in);
      const sourceOut = sourceIn.add(dur);
      const clipRate = rate ?? frameRate(ctx.assetOf(asset));
      let audioIn = sourceIn;
      let audioOut = sourceOut;
      let audioAt = at;
      let audioEnd = end;
      let splitLeadS = 0;
      let splitTrailS = 0;
      let held = asset ? ctx.isAssetRangeHeld(libAsset, sourceIn, sourceOut) : false;
      if (c.audio !== undefined && c.audio !== null) {
        const lead = c.audio?.lead;
        const aFrames = c.audio?.frames;
        if (clipRate && clipRate.cmp(ZERO) > 0 && Number.isSafeInteger(lead) && Number.isSafeInteger(aFrames) && aFrames > 0) {
          const fd = new Q(1n).div(clipRate);
          const leadDur = fd.mul(BigInt(lead));
          const audioDur = fd.mul(BigInt(aFrames));
          audioIn = sourceIn.sub(leadDur);
          audioOut = audioIn.add(audioDur);
          audioAt = at.sub(leadDur);
          audioEnd = audioAt.add(audioDur);
          splitLeadS = Math.max(0, leadDur.toNumber());
          splitTrailS = Math.max(0, audioEnd.sub(end).toNumber());
          if (asset && ctx.isAssetRangeHeld(libAsset, audioIn, audioOut)) held = true;
        } else {
          audioIn = null;
          audioOut = null;
          if (asset && ctx.isAssetRangeHeld(libAsset, null, null)) held = true;
        }
      }
      items.push({
        item: null, kind: 'clip', at, end, duration: dur,
        asset, libAsset, sourceIn, sourceOut,
        audioAsset: asset, audioLibAsset: libAsset, audioIn, audioOut, audioAt, audioEnd,
        splitLeadS, splitTrailS,
        held, retimed: false, enabled: true, rate: clipRate, scene: null,
      });
      if (asset && audioIn !== null && audioOut !== null) {
        audioTracks.push({
          at: audioAt, end: audioEnd, asset, libAsset, sourceIn: audioIn, sourceOut: audioOut, held, retimed: false,
          splitLeadS, splitTrailS,
          ...(typeof c.volume_db === 'number' ? { volume_db: c.volume_db } : {}),
          ...(Array.isArray(c.volume_keyframes) && c.volume_keyframes.length ? { volume_keyframes: c.volume_keyframes } : {}),
        });
      }
      if (end.cmp(pos) > 0) pos = end;
    }
    if (items.length > 0 && pos.cmp(totalDur) < 0) {
      items.push({
        item: null, kind: 'gap', at: pos, end: totalDur, duration: totalDur.sub(pos),
        asset: null, libAsset: null, sourceIn: null, sourceOut: null,
        audioAsset: null, audioLibAsset: null, audioIn: null, audioOut: null,
        held: false, retimed: false, enabled: true, rate, scene: null,
      });
    }
    const songs = [];
    const overlays = [];
    for (const c of Array.isArray(x.connected) ? x.connected : []) {
      const at = readTv(c.at);
      const dur = readTv(c.duration);
      const end = at.add(dur);
      const asset = ASSET_ID.test(String(c.asset)) ? ctx.canonicalAsset(c.asset) : null;
      const libAsset = ASSET_ID.test(String(c.asset)) ? c.asset : null;
      const sourceIn = seconds(c.in);
      const sourceOut = sourceIn.add(dur);
      const held = asset ? ctx.isAssetRangeHeld(libAsset, sourceIn, sourceOut) : false;
      const isAudio = c.lane < 0 || c.role === 'music' || ctx.assetOf(asset)?.type === 'audio';
      if (asset && isAudio) {
        audioTracks.push({
          at, end, asset, libAsset, sourceIn, sourceOut, held, retimed: false,
          ...(c.role ? { role: c.role } : {}),
          ...(typeof c.volume_db === 'number' ? { volume_db: c.volume_db } : {}),
          ...(Array.isArray(c.volume_keyframes) && c.volume_keyframes.length ? { volume_keyframes: c.volume_keyframes } : {}),
        });
        if (!held && (c.role === 'music' || ctx.assetOf(asset)?.type === 'audio')) {
          songs.push({ asset, songIn: sourceIn, filmIn: at, filmOut: end });
        }
      } else if (c.lane > 0) overlays.push({ at, end, kind: 'clip', lane: c.lane, asset, libAsset, sourceIn, sourceOut, held, retimed: false, item: null });
    }
    return {
      ref: x.id,
      kind: 'export',
      label: x.name,
      direction: null,
      why: null,
      scene: null,
      rate,
      duration: totalDur,
      items,
      audioTracks,
      overlays,
      transitions: [],
      songs,
      ...(Array.isArray(x.transition_ats) ? { transition_ats: x.transition_ats } : {}),
    };
  }

  if (kind === 'scene') {
    const row = ref === FILM ? film.root.row : store.sceneRow(project, ref);
    if (!row) throw notFound();
    if (scope && !scope.scenes.has(row.id)) throw outOfScope(ref);
    if (row.status !== 'live') {
      const into = row.ended?.into ?? [];
      throw new Refusal({ field, fix: `${ref} was ended by a ${row.ended?.action} change${into.length ? `; its material is in ${into.join(', ')}: name one of those.` : ': name a live scene.'}` }, 409);
    }
    const n = film.nodes.get(row.id);
    if (!n) throw notFound();
    const expanded = expandSegments(ctx, film, n.segs, { scene: n.id });
    const songs = [];
    if (n.pick?.version?.branch) {
      const pb = film.branchesById?.get(n.pick.version.branch) ?? store.getBranch(n.pick.version.branch);
      if (pb && (reader.owner || reader.seen(project, pb.class)) && pb.song) {
        songs.push({ asset: pb.song.asset, songIn: seconds(pb.song.song_in ?? 0), filmIn: seconds(pb.song.film_in ?? 0), filmOut: null });
      }
    }
    const label = n.id === FILM || reader.seen(project, row.class) ? row.name : PRIVATE;
    return {
      ref: n.id,
      kind: 'scene',
      label,
      direction: null,
      why: null,
      scene: n.id,
      rate: expanded.rate,
      duration: expanded.duration,
      items: expanded.items,
      audioTracks: expanded.audioTracks,
      overlays: expanded.overlays,
      transitions: expanded.transitions,
      songs,
    };
  }

  // Sequence asset id (a<hex>): check project membership BEFORE type so bound tokens get identical 404.
  if (!store.inProject(project, ref)) throw notFound();
  const asset = ctx.assetOf(ref);
  if (!asset) throw notFound();
  if (asset.type !== 'sequence') {
    throw new Refusal({ field, fix: `${ref} is a ${asset.type}, not a sequence: compare takes a branch (b<n>), export (x<n>), scene (sc<n> or "film"), or library sequence asset id (a<hex>).` });
  }
  if (scope && !sequenceInScenes(ctx, film, ref, scope.scenes)) throw outOfScope(ref);
  const seqRead = film.fc.read(ref);
  const seqLen = seqRead?.length ?? ZERO;
  const seqRate = film.fc.rateOf(ref);
  const segs = seqLen.cmp(ZERO) > 0 ? [{ asset: ref, in: ZERO, out: seqLen, rate: seqRate }] : [];
  const expanded = expandSegments(ctx, film, segs);
  const rawName = ctx.sequenceName(ref);
  const label = rawName === null ? null : (reader.seen(project, 'P') ? rawName : PRIVATE);
  return {
    ref,
    kind: 'sequence',
    label,
    direction: null,
    why: null,
    scene: null,
    rate: expanded.rate ?? seqRate,
    duration: expanded.duration,
    items: expanded.items,
    audioTracks: expanded.audioTracks,
    overlays: expanded.overlays,
    transitions: expanded.transitions,
    songs: [],
  };
}
