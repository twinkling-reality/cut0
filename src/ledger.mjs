// Used-moments ledger across every version of every part, plus cross-part moment claims.
// Answers in one fast read (door + board):
//   1. unused_moments: unused moments scored 4 or 5 (respecting linked copies & claims)
//   2. duplicate_uses: source ranges used more than once across parts (including via linked copies)
//   3. version_uses: everything one version uses (and per-part/version breakdown)
//   4. claims & claim_conflicts: cross-part reservations (e.g. the closing part claiming the moments it ends on)
//
//   GET /api/board/ledger?project=<id>[&view=all|unused|duplicates|version|claims&version=&part=&min_score=4&limit=100]
//   read("cut0://ledger/<project>[?...]")
import { Refusal, checkProjectId } from './refusal.mjs';
import { round6 } from './records.mjs';
import { overlaps } from './holds.mjs';
import { scopeOf } from './scene-work.mjs';
import { createProjectContext, filmForReader, expandSegments, resolveRef } from './compare.mjs';
import { ZERO } from './scene-tree.mjs';
import { copyIndexOf } from './copies.mjs';
import { rankMoments } from './moments.mjs';
import { forgettable } from './newest.mjs';

const OWNER_READER = Object.freeze({ owner: true, seen: () => true, shown: () => true });
const VIEWS = new Set(['all', 'unused', 'duplicates', 'version', 'claims']);
const ledgerCache = forgettable();

export function parseLedgerQuery(q) {
  const allowed = new Set(['project', 'view', 'version', 'part', 'min_score', 'limit', 'include_claimed']);
  for (const k of q.keys()) {
    if (!allowed.has(k)) throw new Refusal({ field: k, fix: `unknown query parameter ${JSON.stringify(k)} on ledger.` });
  }
  const view = (q.get('view') || 'all').trim();
  if (!VIEWS.has(view)) throw new Refusal({ field: 'view', fix: `view must be one of ${[...VIEWS].join(', ')}.` });
  const version = q.get('version') ? String(q.get('version')).trim() : null;
  const part = q.get('part') ? String(q.get('part')).trim() : null;
  let minScore = 4;
  const rawMin = q.get('min_score');
  if (rawMin !== null && rawMin !== '') {
    const n = Number(rawMin);
    if (!Number.isFinite(n) || n < 1 || n > 100) throw new Refusal({ field: 'min_score', fix: 'min_score is 1 to 5 (editorial band) or up to 100.' });
    minScore = n;
  }
  let limit = 100;
  const rawLim = q.get('limit');
  if (rawLim !== null && rawLim !== '') {
    if (!/^\d{1,4}$/.test(rawLim) || Number(rawLim) < 1) throw new Refusal({ field: 'limit', fix: 'limit is 1 to 500.' });
    limit = Math.min(500, Number(rawLim));
  }
  const includeClaimed = q.get('include_claimed') === 'true' || q.get('include_claimed') === '1';
  return { view, version, part, minScore, limit, includeClaimed };
}

function playableLeaves(top) {
  const out = [];
  const walk = (n) => {
    if (n.plays === 'pick') { out.push(n); return; }
    if (n.children.length) { for (const c of n.children) walk(c); return; }
    if (n.segs.length) out.push(n);
  };
  walk(top);
  return out;
}

function extractUsesFromExpanded(expanded, { sceneId, sceneName, versionId, versionLabel, isCurrent, ctx, copyIdx, isOwner }) {
  const uses = [];
  const seen = new Set();
  const push = (assetRaw, libAsset, inS, outS, atS, durS, kind) => {
    const aliases = new Set();
    for (const t of [assetRaw, libAsset].filter(Boolean)) {
      for (const a of ctx.aliasesOf(t)) aliases.add(a);
    }
    if (!aliases.size && assetRaw) aliases.add(assetRaw);
    // Prefer non-fcp footage asset id, then canonical copy
    let asset = [...aliases][0] ?? assetRaw;
    for (const a of aliases) {
      if (copyIdx.canonicalOf.has(a)) { asset = a; break; }
    }
    const canonical = copyIdx.canonicalOf.get(asset) ?? asset;
    const copyGroup = copyIdx.groupOf.get(asset) ?? null;
    const key = `${canonical}\0${round6(inS)}\0${round6(outS)}\0${round6(atS)}`;
    if (seen.has(key)) return;
    seen.add(key);
    uses.push({
      scene: sceneId,
      scene_name: sceneName,
      version: versionId,
      version_label: versionLabel,
      is_current: isCurrent,
      asset,
      canonical_asset: canonical,
      ...(copyGroup ? { copy_group: copyGroup } : {}),
      in_s: round6(inS),
      out_s: round6(outS),
      duration_s: round6(Math.max(0, outS - inS)),
      film_in_s: round6(atS),
      film_out_s: round6(atS + Math.max(0, durS)),
      kind,
    });
  };

  for (const it of expanded.items ?? []) {
    if (it.enabled === false || it.kind === 'gap' || it.kind === 'transition') continue;
    if (!isOwner && it.held) continue;
    const inS = it.sourceIn !== null ? it.sourceIn.toNumber() : 0;
    const outS = it.sourceOut !== null ? it.sourceOut.toNumber() : it.duration.toNumber();
    const atS = it.at.toNumber();
    const durS = it.duration.toNumber();
    push(it.asset, it.libAsset, inS, outS, atS, durS, it.kind || 'video');
  }
  for (const tr of expanded.audioTracks ?? []) {
    if (!isOwner && tr.held) continue;
    const inS = tr.sourceIn !== null ? tr.sourceIn.toNumber() : 0;
    const outS = tr.sourceOut !== null ? tr.sourceOut.toNumber() : tr.end.sub(tr.at).toNumber();
    const atS = tr.at.toNumber();
    const durS = tr.end.sub(tr.at).toNumber();
    push(tr.asset, tr.libAsset, inS, outS, atS, durS, tr.role || 'audio');
  }
  uses.sort((a, b) => a.film_in_s - b.film_in_s || a.in_s - b.in_s);
  return uses;
}

function buildLedgerSnapshot(store, project, reader) {
  const isOwner = !!reader.owner;
  const head = store.head?.()?.hash ?? null;
  const visKey = `${project}\0${isOwner ? 'owner' : `agent:${reader?.seen?.(project, 'P') ? '1' : '0'}`}`;
  if (head) {
    let entry = ledgerCache.get(store);
    if (!entry || entry.head !== head) {
      entry = { head, byKey: new Map() };
      ledgerCache.set(store, entry);
    }
    const hit = entry.byKey.get(visKey);
    if (hit) return hit;
  }

  const ctx = createProjectContext(store, project, reader);
  const film = filmForReader(ctx);
  const copyIdx = copyIndexOf(store, project);
  const leaves = playableLeaves(film.root);
  const currentVersionByScene = new Map();
  const sceneNameById = new Map();
  const currentUses = [];
  const opsCounter = { count: 0 };
  let cursor = ZERO;

  for (const n of leaves) {
    const startAt = n.film_in ?? cursor;
    const expanded = expandSegments(ctx, film, n.segs, { startAt, scene: n.id, opsCounter });
    const verId = n.pick?.version?.branch ?? null;
    if (verId) currentVersionByScene.set(n.id, verId);
    const sName = n.name ?? n.key ?? n.id;
    sceneNameById.set(n.id, sName);
    const uses = extractUsesFromExpanded(expanded, {
      sceneId: n.id,
      sceneName: sName,
      versionId: verId,
      versionLabel: n.pick?.version?.label ?? null,
      isCurrent: true,
      ctx,
      copyIdx,
      isOwner,
    });
    currentUses.push(...uses);
    cursor = startAt.add(expanded.duration);
  }

  // 2. Index every version (branch) of every live part (scene) in the project.
  const scenes = store.db.prepare("SELECT id, key, name, class, status, cut, parent, position FROM scenes WHERE project = ? AND status != 'ended' ORDER BY COALESCE(position, 9999) ASC, event ASC").all(project)
    .filter((s) => isOwner || s.class !== 'P' || reader.seen?.(project, 'P'));
  for (const s of scenes) {
    if (!sceneNameById.has(s.id)) sceneNameById.set(s.id, s.name ?? s.key ?? s.id);
  }
  const branches = store.listBranches({ project }).filter((b) => isOwner || b.class !== 'P' || reader.seen?.(project, 'P'));
  const branchesByScene = new Map();
  for (const b of branches) {
    let arr = branchesByScene.get(b.scene);
    if (!arr) { arr = []; branchesByScene.set(b.scene, arr); }
    arr.push(b);
  }

  const versionUsesMap = new Map(); // branchId -> uses[]
  const parts = [];
  for (const s of scenes) {
    const sBranches = branchesByScene.get(s.id) ?? [];
    let cutSeq = null;
    try { cutSeq = JSON.parse(s.cut || 'null')?.pieces?.[0]?.sequence ?? null; } catch { cutSeq = null; }
    if (!sBranches.length && !currentVersionByScene.has(s.id) && !cutSeq) continue;
    let curVer = currentVersionByScene.get(s.id) ?? null;
    if (!curVer && cutSeq) {
      const matchB = sBranches.find((b) => b.src === cutSeq || b.sequence === cutSeq || (b.state !== 'superseded' && !b.state));
      curVer = matchB?.id ?? cutSeq;
    }
    if (!curVer && sBranches.length) {
      curVer = (sBranches.find((b) => b.state !== 'superseded') ?? sBranches[sBranches.length - 1]).id;
    }
    const versions = [];
    for (const b of sBranches) {
      const isCur = b.id === curVer;
      let uses = [];
      try {
        const res = resolveRef(ctx, film, b.id, 'version');
        uses = extractUsesFromExpanded(res, {
          sceneId: s.id,
          sceneName: s.name ?? s.key ?? s.id,
          versionId: b.id,
          versionLabel: b.label ?? b.id,
          isCurrent: isCur,
          ctx,
          copyIdx,
          isOwner,
        });
      } catch { /* branch without expandable ranges */ }
      versionUsesMap.set(b.id, uses);
      versions.push({
        version: b.id,
        label: b.label ?? b.id,
        is_current: isCur,
        state: b.state ?? (isCur ? 'current' : 'draft'),
        use_count: uses.length,
        duration_s: round6(uses.reduce((acc, u) => acc + u.duration_s, 0)),
      });
    }
    parts.push({
      scene: s.id,
      key: s.key ?? s.id,
      name: s.name ?? s.key ?? s.id,
      current_version: curVer,
      version_count: versions.length,
      versions,
    });
  }

  // 3. Load active cross-part moment claims from range_facts (kind = 'moment_claim').
  const claimRows = store.db.prepare(`
    SELECT id, time, author, actor_type, asset, from_s, to_s, label, value, checked, note, class
    FROM range_facts
    WHERE project = ? AND kind = 'moment_claim' AND superseded_by IS NULL AND checked != 'rejected'
    ORDER BY event ASC
  `).all(project);

  const claims = [];
  for (const r of claimRows) {
    if (!isOwner && r.class === 'P' && !reader.seen?.(project, 'P')) continue;
    const hold = ctx.mergedHoldOf(r.asset);
    if (!isOwner && (hold === true || (Array.isArray(hold) && overlaps(r.from_s, r.to_s, hold)))) continue;
    let val = null;
    try { val = r.value ? JSON.parse(r.value) : null; } catch { val = null; }
    if (val?.action === 'release') continue;
    const canonical = copyIdx.canonicalOf.get(r.asset) ?? r.asset;
    const sceneId = val?.scene ?? r.label ?? null;
    claims.push({
      id: r.id,
      scene: sceneId,
      scene_name: (sceneId && sceneNameById.get(sceneId)) || val?.part || r.label || sceneId,
      asset: r.asset,
      canonical_asset: canonical,
      in_s: round6(r.from_s),
      out_s: round6(r.to_s),
      note: r.note ?? val?.reason ?? null,
      author: r.author,
      time: r.time,
    });
  }

  const byCanonical = new Map();
  for (const u of currentUses) {
    if (u.kind === 'audio' || u.kind === 'music' || u.kind === 'effects') continue;
    let arr = byCanonical.get(u.canonical_asset);
    if (!arr) { arr = []; byCanonical.set(u.canonical_asset, arr); }
    arr.push(u);
  }
  const duplicateUses = [];
  for (const [canonical, list] of byCanonical) {
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i];
        const b = list[j];
        const ovIn = Math.max(a.in_s, b.in_s);
        const ovOut = Math.min(a.out_s, b.out_s);
        if (ovOut - ovIn <= 0.05) continue;
        duplicateUses.push({
          canonical_asset: canonical,
          overlap_in_s: round6(ovIn),
          overlap_out_s: round6(ovOut),
          overlap_s: round6(ovOut - ovIn),
          cross_part: a.scene !== b.scene,
          via_linked_copy: a.asset !== b.asset,
          occurrences: [
            { scene: a.scene, scene_name: a.scene_name, version: a.version, asset: a.asset, in_s: a.in_s, out_s: a.out_s, film_in_s: a.film_in_s },
            { scene: b.scene, scene_name: b.scene_name, version: b.version, asset: b.asset, in_s: b.in_s, out_s: b.out_s, film_in_s: b.film_in_s },
          ],
        });
      }
    }
  }
  duplicateUses.sort((x, y) => Number(y.cross_part) - Number(x.cross_part) || y.overlap_s - x.overlap_s);

  // 5. Detect claim conflicts (another part using a source range claimed by a different scene).
  const claimConflicts = [];
  for (const cl of claims) {
    const uses = byCanonical.get(cl.canonical_asset) ?? [];
    for (const u of uses) {
      if (cl.scene && (u.scene === cl.scene || u.scene_name === cl.scene_name)) continue;
      const ovIn = Math.max(cl.in_s, u.in_s);
      const ovOut = Math.min(cl.out_s, u.out_s);
      if (ovOut - ovIn <= 0.05) continue;
      claimConflicts.push({
        claim_id: cl.id,
        claimed_by_scene: cl.scene,
        claimed_by_name: cl.scene_name,
        used_by_scene: u.scene,
        used_by_name: u.scene_name,
        version: u.version,
        canonical_asset: cl.canonical_asset,
        overlap_in_s: round6(ovIn),
        overlap_out_s: round6(ovOut),
        overlap_s: round6(ovOut - ovIn),
      });
    }
  }

  const snap = { parts, currentUses, versionUsesMap, claims, claimConflicts, duplicateUses, copyIdx };
  if (head) ledgerCache.get(store)?.byKey.set(visKey, snap);
  return snap;
}

export function projectLedger(store, project, opts = {}, reader = OWNER_READER) {
  checkProjectId(project, 'project');
  const isOwner = !!reader.owner;
  const scope = !isOwner && typeof reader.lane === 'string' ? scopeOf(store, reader.lane) : null;
  if (scope && scope.project !== project) {
    throw new Refusal({ field: 'project', fix: `your work is in project ${scope.project}: read ledger inside that project.` }, 403);
  }
  store.needProject(project);

  const { view = 'all', version = null, part = null, minScore = 4, limit = 100, includeClaimed = false } = opts;
  const snap = buildLedgerSnapshot(store, project, reader);

  // Resolve requested version uses if requested.
  let versionUses = null;
  if (version) {
    if (snap.versionUsesMap.has(version)) {
      versionUses = snap.versionUsesMap.get(version);
    } else {
      const ctx = createProjectContext(store, project, reader);
      const film = filmForReader(ctx);
      const res = resolveRef(ctx, film, version, 'version');
      versionUses = extractUsesFromExpanded(res, {
        sceneId: res.scene ?? null,
        sceneName: res.scene ?? version,
        versionId: version,
        versionLabel: res.label ?? version,
        isCurrent: false,
        ctx,
        copyIdx: snap.copyIdx,
        isOwner,
      });
    }
  } else if (part) {
    const matchedPart = snap.parts.find((p) => p.scene === part || p.key === part || p.name.toLowerCase() === part.toLowerCase());
    if (matchedPart?.current_version) {
      versionUses = snap.versionUsesMap.get(matchedPart.current_version) ?? [];
    } else {
      versionUses = snap.currentUses.filter((u) => u.scene === part || u.scene_name.toLowerCase() === part.toLowerCase());
    }
  }

  // Unused high-scoring moments (scored >= minScore, copy-aware, claim-aware).
  let unusedMoments = [];
  let unusedTotal = 0;
  if (view === 'all' || view === 'unused') {
    const ranked = rankMoments(store, project, { inFilm: false, minScore, sort: 'climax', limit: 2000 }, reader);
    const claimsByCanon = new Map();
    for (const cl of snap.claims) {
      let arr = claimsByCanon.get(cl.canonical_asset);
      if (!arr) { arr = []; claimsByCanon.set(cl.canonical_asset, arr); }
      arr.push(cl);
    }
    const seenCanonWindow = new Set();
    const filtered = [];
    for (const m of ranked.moments) {
      const canon = m.canonical_asset ?? snap.copyIdx.canonicalOf.get(m.asset) ?? m.asset;
      // Avoid listing both the 1080p and 720p copy of the same unused moment; prefer canonical!
      if (m.asset !== canon && ranked.moments.some((o) => o.asset === canon && Math.abs(o.peak_s - m.peak_s) <= 1.5)) continue;
      const winKey = `${canon}:${Math.round(m.peak_s)}`;
      if (seenCanonWindow.has(winKey)) continue;
      seenCanonWindow.add(winKey);
      const claimHit = (claimsByCanon.get(canon) ?? []).find((cl) => m.in_s < cl.out_s - 0.05 && m.out_s > cl.in_s + 0.05);
      if (claimHit && !includeClaimed) continue;
      filtered.push({
        ...m,
        canonical_asset: canon,
        ...(claimHit ? { claimed_by: { id: claimHit.id, scene: claimHit.scene, scene_name: claimHit.scene_name } } : {}),
      });
    }
    unusedTotal = filtered.length;
    unusedMoments = filtered.slice(0, limit);
  }

  const out = {
    project,
    view,
    min_score: minScore,
    summary: {
      parts: snap.parts.length,
      current_uses: snap.currentUses.length,
      duplicate_ranges: snap.duplicateUses.length,
      cross_part_duplicates: snap.duplicateUses.filter((d) => d.cross_part).length,
      active_claims: snap.claims.length,
      claim_conflicts: snap.claimConflicts.length,
      unused_high_score_total: unusedTotal,
    },
  };
  if (view === 'all' || view === 'unused') out.unused_moments = unusedMoments;
  if (view === 'all' || view === 'duplicates') out.duplicate_uses = snap.duplicateUses.slice(0, limit);
  if (view === 'all' || view === 'claims') {
    out.claims = snap.claims;
    out.claim_conflicts = snap.claimConflicts;
  }
  if (view === 'all' || view === 'version') {
    out.parts = snap.parts;
    if (versionUses !== null) {
      out.version = version ?? part;
      out.version_uses = versionUses;
    }
  }

  out.line = `Ledger for ${project}: ${snap.currentUses.length} current uses across ${snap.parts.length} parts, ${snap.duplicateUses.length} duplicate range${snap.duplicateUses.length === 1 ? '' : 's'} (${out.summary.cross_part_duplicates} cross-part), ${snap.claims.length} claim${snap.claims.length === 1 ? '' : 's'} (${snap.claimConflicts.length} conflict${snap.claimConflicts.length === 1 ? '' : 's'}), ${unusedTotal} unused moment${unusedTotal === 1 ? '' : 's'} scored >= ${minScore}.`;
  return out;
}

export function recordMomentClaim(store, env, project, input) {
  checkProjectId(project, 'project');
  store.needProject(project);
  const action = input.action === 'release' ? 'release' : 'claim';
  if (action === 'release') {
    if (!input.claim_id || typeof input.claim_id !== 'string') {
      throw new Refusal({ field: 'claim_id', fix: 'claim_id (e.g. "rf12") is required to release a claim.' });
    }
    const existing = store.db.prepare('SELECT id, asset, from_s, to_s, label FROM range_facts WHERE id = ? AND project = ? AND kind = ?').get(input.claim_id, project, 'moment_claim');
    if (!existing) throw new Refusal({ field: 'claim_id', fix: `moment claim ${input.claim_id} not found in project ${project}.` }, 404);
    const rf = store.addRangeFact(env, project, {
      asset: existing.asset,
      from_s: existing.from_s,
      to_s: existing.to_s,
      kind: 'moment_claim',
      label: existing.label,
      value: { action: 'release', scene: existing.label },
      source: env.type === 'owner' ? 'owner' : 'agent',
      supersedes: existing.id,
      note: input.note ?? 'released',
    });
    return { action: 'release', released: existing.id, id: rf.id };
  }

  const assetId = input.asset;
  const inS = Number(input.in_s ?? input.in);
  const outS = Number(input.out_s ?? input.out);
  const scene = String(input.scene ?? input.part ?? '').trim();
  if (!assetId || !/^a[0-9a-f]{16}$/.test(assetId)) throw new Refusal({ field: 'asset', fix: 'asset is an asset id like a0123456789abcdef.' });
  if (!Number.isFinite(inS) || !Number.isFinite(outS) || outS <= inS || inS < 0) throw new Refusal({ field: 'in_s', fix: 'in_s and out_s must be valid seconds with out_s > in_s.' });
  if (!scene) throw new Refusal({ field: 'scene', fix: 'scene (part id or key) is required to claim a moment.' });

  const rf = store.addRangeFact(env, project, {
    asset: assetId,
    from_s: inS,
    to_s: outS,
    kind: 'moment_claim',
    label: scene,
    value: { action: 'claim', scene, part: input.part ?? scene, reason: input.note ?? null },
    source: env.type === 'owner' ? 'owner' : 'agent',
    note: input.note ?? null,
  });
  return { action: 'claim', id: rf.id, scene, asset: assetId, in_s: round6(inS), out_s: round6(outS) };
}

export function createLedgerViews({ store }) {
  return {
    route(p, q) {
      if (p !== '/api/board/ledger') return undefined;
      const project = q.get('project');
      checkProjectId(project, 'project');
      return projectLedger(store, project, parseLedgerQuery(q), OWNER_READER);
    },
  };
}
