// Used-moments ledger across every version of every part, plus cross-part moment claims.
// Answers in one fast read (door + board):
//   1. unused_moments: unused moments scored 4 or 5 (respecting linked copies & claims)
//   2. duplicate_uses: source ranges used more than once across parts (including via linked copies)
//   3. version_uses: everything one version uses (and per-part/version breakdown)
//   4. claims & claim_conflicts: cross-part reservations (e.g. the closing part claiming the moments it ends on)
//   5. around (only as its own view): of each clip in the film, the seconds around its shots that it does not play
//
//   GET /api/board/ledger?project=<id>[&view=all|unused|around|duplicates|version|claims&version=&part=&min_score=4&limit=100]
//   read("cut0://ledger/<project>[?...]")
import { Refusal, checkProjectId } from './refusal.mjs';
import { onlyTakes } from './addresses.mjs';
import { round6 } from './records.mjs';
import { overlaps } from './holds.mjs';
import { scopeOf } from './scene-work.mjs';
import { createProjectContext, filmForReader, filmParts, resolveRef, seenIn } from './compare.mjs';
import { copyIndexOf } from './copies.mjs';
import { sameMoments } from './continuity/duplicates.mjs';
import { rankMoments } from './moments.mjs';
import { mergeSpans, subtractSpanList } from './footage/common.mjs';
import { momentsTurnedDown } from './kept-in-film.mjs';
import { forgettable } from './newest.mjs';

const OWNER_READER = Object.freeze({ owner: true, seen: () => true, shown: () => true });
const VIEWS = new Set(['all', 'unused', 'around', 'duplicates', 'version', 'claims']);
const WORTH_S = 1; // what is left of a clip in a shorter piece than this is not told
const ledgerCache = forgettable();

export function parseLedgerQuery(q) {
  onlyTakes(q, 'ledger');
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

// expanded: { uses, audioTracks }, the uses of clips as the film's parts and its versions have them
// (timeline-expand.mjs seenIn), and its sound.
function extractUsesFromExpanded(expanded, { sceneId, sceneName, versionId, versionLabel, isCurrent, ctx, copyIdx, isOwner }) {
  const uses = [];
  const seen = new Set();
  const push = (assetRaw, libAsset, inS, outS, atS, durS, kind, { inside = false, off = false, part_at = null } = {}) => {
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
      // A part the film does not play yet has no time in it: then only the time in the part is given.
      film_in_s: off ? null : round6(atS),
      film_out_s: off ? null : round6(atS + Math.max(0, durS)),
      ...(part_at ? { part_in_s: round6(part_at.toNumber()) } : {}),
      kind,
      ...(inside ? { inside_piece: true } : {}),
    });
  };

  for (const it of expanded.uses ?? []) {
    if (it.enabled === false || it.kind === 'gap' || it.kind === 'transition') continue;
    if (!isOwner && it.held) continue;
    const inS = it.sourceIn !== null ? it.sourceIn.toNumber() : 0;
    const outS = it.sourceOut !== null ? it.sourceOut.toNumber() : it.duration.toNumber();
    const atS = it.at.toNumber();
    const durS = it.duration.toNumber();
    push(it.asset, it.libAsset, inS, outS, atS, durS, it.kind || 'video', it);
  }
  for (const tr of expanded.audioTracks ?? []) {
    if (!isOwner && tr.held) continue;
    const inS = tr.sourceIn !== null ? tr.sourceIn.toNumber() : 0;
    const outS = tr.sourceOut !== null ? tr.sourceOut.toNumber() : tr.end.sub(tr.at).toNumber();
    const atS = tr.at.toNumber();
    const durS = tr.end.sub(tr.at).toNumber();
    push(tr.asset, tr.libAsset, inS, outS, atS, durS, tr.role || 'audio');
  }
  uses.sort((a, b) => (a.film_in_s ?? a.part_in_s) - (b.film_in_s ?? b.part_in_s) || a.in_s - b.in_s);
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
  const currentVersionByScene = new Map();
  const sceneNameById = new Map();
  const currentUses = [];
  let notKnown = 0;

  // 1. The uses of the film as it stands, in film order: a part nothing plays in yet stands as its newest version.
  for (const { node: n, branch, sound_tracks, uses: shown, not_known, under } of filmParts(ctx, film)) {
    if (under) continue;
    notKnown += not_known;
    const verId = branch?.id ?? null;
    if (verId) currentVersionByScene.set(n.id, verId);
    const sName = isOwner || reader.seen(project, n.row.class) ? n.row.name || n.id : n.id;
    sceneNameById.set(n.id, sName);
    const uses = extractUsesFromExpanded({ uses: shown, audioTracks: sound_tracks }, {
      sceneId: n.id,
      sceneName: sName,
      versionId: verId,
      versionLabel: branch?.label ?? null,
      isCurrent: true,
      ctx,
      copyIdx,
      isOwner,
    });
    currentUses.push(...uses);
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
        uses = extractUsesFromExpanded(seenIn(ctx, b, res), {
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

  // 4. Detect duplicate source ranges used more than once across parts, by the one rule for it
  // (continuity/duplicates.mjs). A sound that comes back is no picture that does.
  const pictures = currentUses.filter((u) => !['audio', 'music', 'effects'].includes(u.kind) && ctx.assetOf(u.asset)?.type !== 'audio');
  const byCanonical = new Map();
  for (const u of pictures) {
    let arr = byCanonical.get(u.canonical_asset);
    if (!arr) { arr = []; byCanonical.set(u.canonical_asset, arr); }
    arr.push(u);
  }
  const duplicateUses = sameMoments(pictures.map((u, n) => ({ clip: u.canonical_asset, from: u.in_s, to: u.out_s, u, n }))).map((x) => {
    const of = x.uses.sort((p, q) => p.n - q.n).map((y) => y.u);
    const a = of[0];
    return {
      canonical_asset: a.canonical_asset,
      overlap_in_s: round6(x.from),
      overlap_out_s: round6(x.to),
      overlap_s: round6(x.to - x.from),
      times: of.length,
      cross_part: of.some((u) => u.scene !== a.scene),
      via_linked_copy: of.some((u) => u.asset !== a.asset),
      occurrences: of.map((u) => ({ scene: u.scene, scene_name: u.scene_name, version: u.version, asset: u.asset, in_s: u.in_s, out_s: u.out_s, film_in_s: u.film_in_s, part_in_s: u.part_in_s, ...(u.inside_piece ? { inside_piece: true } : {}) })),
    };
  });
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

  const snap = { parts, currentUses, versionUsesMap, claims, claimConflicts, duplicateUses, notKnown, copyIdx };
  if (head) ledgerCache.get(store)?.byKey.set(visKey, snap);
  return snap;
}

// What the film leaves of the clips it uses, in the order it plays them: { clips: how many it uses, around: [{ asset, plays, left:
// [{ in_s, out_s }], left_s }] }. What is only heard of a clip is played too. What they said no to is not left, nor what they hold
// back.
function leftAround(store, project, snap, reader) {
  const ctx = createProjectContext(store, project, reader);
  const clips = new Map();
  for (const u of snap.currentUses) if (ctx.assetOf(u.asset)?.type === 'video') clips.set(u.canonical_asset, [...(clips.get(u.canonical_asset) ?? []), u]);
  const canon = (id) => snap.copyIdx.canonicalOf.get(id) ?? id;
  const noes = momentsTurnedDown(store, project);
  const around = [...clips].flatMap(([asset, uses]) => {
    const plays = uses.sort((a, b) => a.in_s - b.in_s);
    const holds = [asset, ...new Set(plays.map((u) => u.asset))].map((id) => ctx.mergedHoldOf(id));
    if (holds.includes(true)) return [];
    const end = ctx.assetOf(asset)?.duration ?? Math.max(...plays.map((u) => u.out_s));
    const away = [...plays.map((u) => [u.in_s, u.out_s]), ...noes.filter((x) => canon(x.asset) === asset).flatMap((x) => x.left), ...holds.flatMap((h) => h ?? [])];
    const left = subtractSpanList([[0, end]], mergeSpans(away)).filter(([a, b]) => b - a >= WORTH_S - 1e-6);
    if (!left.length) return [];
    return [{
      asset, plays: plays.map(({ scene, scene_name, version, in_s, out_s, film_in_s, part_in_s, kind }) => ({ scene, scene_name, version, in_s, out_s, film_in_s, ...(part_in_s === undefined ? {} : { part_in_s }), kind })),
      left: left.map(([in_s, out_s]) => ({ in_s, out_s })), left_s: round6(left.reduce((n, [a, b]) => n + b - a, 0)),
    }];
  });
  return { clips: clips.size, around };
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
      versionUses = extractUsesFromExpanded(seenIn(ctx, res.kind === 'branch' ? store.getBranch(res.ref) : null, res), {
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
      // Used in a part that stands as a version the film does not play yet.
      if (snap.currentUses.some((u) => u.film_in_s === null && u.canonical_asset === canon && m.in_s < u.out_s - 0.05 && m.out_s > u.in_s + 0.05)) continue;
      filtered.push({
        ...m,
        canonical_asset: canon,
        ...(claimHit ? { claimed_by: { id: claimHit.id, scene: claimHit.scene, scene_name: claimHit.scene_name } } : {}),
      });
    }
    unusedTotal = filtered.length;
    unusedMoments = filtered.slice(0, limit);
  }

  if (view === 'around') {
    const { clips, around } = leftAround(store, project, snap, reader);
    const s = round6(around.reduce((n, x) => n + x.left_s, 0));
    return {
      project, view, summary: { clips_in_film: clips, clips_with_some_left: around.length, left_s: s, ...(snap.notKnown ? { pieces_not_known: snap.notKnown } : {}) }, around: around.slice(0, limit),
      line: `${around.length} of the ${clips} clips in the film have seconds it does not play, ${Math.round(s)} s in all. Each piece is ${WORTH_S} s or longer, and none is one they said no to.${snap.notKnown ? ` ${snap.notKnown} rendered ${snap.notKnown === 1 ? 'piece does' : 'pieces do'} not say what is inside, so it may play some of them there.` : ''}`,
    };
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
      ...(snap.notKnown ? { pieces_not_known: snap.notKnown } : {}),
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
