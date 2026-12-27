// Resolve a timecode on a Final Cut sequence, branch, export, scene or the whole film to the
// exact clip playing there, its source range, its project row, its scene and its version.
// Also registers the owner op `note` ({ project, sequence, t, text, class? }), storing a note
// precedent carrying the exact resolution and returning that resolution on finish.
//
//   GET /api/board/resolve?project=&sequence=&t=           owner board read
//   read("cut0://resolve/<project>/<sequence>?t=<t>")      agent door read
//   { op: "note", project, sequence, t, text, class? }     owner op via /api/owner/begin + /finish
import { Refusal, checkProjectId, unknownFields, requestMeta } from './refusal.mjs';
import { asTyped } from './own-film.mjs';
import { ASSET_ID, round6 } from './records.mjs';
import { FILM } from './scenes.mjs';
import { ZERO } from './scene-tree.mjs';
import { scopeOf } from './scene-work.mjs';
import { Q, seconds } from './time.mjs';
import { createProjectContext, filmForReader, resolveRef, expandSegments } from './compare.mjs';
import { MAX_RANGE_S } from './preview-plan.mjs';
import { projectFrameRate } from './frame-rate.mjs';
import { forgettable } from './newest.mjs';
import { readSentFilmTimeline } from './sent-films.mjs';

const OWNER = Object.freeze({ actor: 'owner', type: 'owner' });
const OWNER_READER = Object.freeze({ owner: true, seen: () => true, shown: () => true });
const resolveTimelineCache = forgettable();

// Parse t as seconds: number, decimal/integer string, exact rational ("25/2"), MM:SS(.fff),
// HH:MM:SS(.fff), or HH:MM:SS:FF / HH:MM:SS;FF (frames converted at `rate`: the version's, else
// the project's; with no rate a timecode in frames is refused, never read at an assumed rate).
export function parseTimecode(raw, { rate = null, field = 't' } = {}) {
  const fix = `${field} is a non-negative time in seconds (e.g. 12.5, "25/2") or timecode (e.g. "01:12.5", "00:01:12:15").`;
  if (raw === null || raw === undefined || raw === '') throw new Refusal({ field, fix });
  if (typeof raw === 'boolean') throw new Refusal({ field, fix });
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw < 0) throw new Refusal({ field, fix });
    const q = seconds(raw);
    return { q, s: round6(q.toNumber()) };
  }
  const s = String(raw).trim();
  if (!s) throw new Refusal({ field, fix });
  // Rational or decimal seconds
  if (/^\d+(?:\.\d+)?$/.test(s) || /^\d+\/\d+$/.test(s)) {
    try {
      const q = seconds(s);
      if (q.cmp(ZERO) < 0) throw new Refusal({ field, fix });
      return { q, s: round6(q.toNumber()) };
    } catch {
      throw new Refusal({ field, fix });
    }
  }
  // HH:MM:SS:FF or HH:MM:SS;FF
  let m = /^(\d{1,3}):([0-5]\d):([0-5]\d)[:;](\d{1,3})$/.exec(s);
  if (m) {
    if (!rate) throw new Refusal({ field, fix: `${field} ${JSON.stringify(s)} counts frames, and neither the version nor the project has a frame rate: give the time in seconds or as HH:MM:SS.fff.` });
    const baseSec = Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
    const frames = Number(m[4]);
    const q = seconds(baseSec).add(new Q(BigInt(frames)).div(rate));
    return { q, s: round6(q.toNumber()) };
  }
  // HH:MM:SS(.fff)
  m = /^(\d{1,3}):([0-5]\d):([0-5]\d(?:\.\d+)?)$/.exec(s);
  if (m) {
    const val = Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
    const q = seconds(val);
    return { q, s: round6(q.toNumber()) };
  }
  // MM:SS(.fff)
  m = /^(\d{1,4}):([0-5]\d(?:\.\d+)?)$/.exec(s);
  if (m) {
    const val = Number(m[1]) * 60 + Number(m[2]);
    const q = seconds(val);
    return { q, s: round6(q.toNumber()) };
  }
  throw new Refusal({ field, fix });
}

// Find the scene and branch version associated with a Final Cut sequence id in a project.
function sceneAndVersionForSequence(store, project, film, seqId, reader) {
  const isOwner = !!reader.owner;
  const branches = store.listBranches({ project }).filter((b) => isOwner || reader.seen(project, b.class));
  const matchingBranches = branches.filter((b) => b.sequence === seqId || (Array.isArray(b.ranges) && b.ranges.some((r) => typeof r === 'string' && r.includes(seqId))));
  // Prefer a current branch or one currently picked on its scene.
  let chosenBranch = matchingBranches.find((b) => b.current) ?? matchingBranches[0] ?? null;
  let chosenScene = chosenBranch?.scene ?? null;
  for (const node of film.nodes.values()) {
    if (node.id === FILM) continue;
    const playsSeq = node.segs.some((s) => s.asset === seqId);
    if (playsSeq) {
      chosenScene = chosenScene ?? node.id;
      if (node.pick?.version?.branch) {
        const pb = matchingBranches.find((b) => b.id === node.pick.version.branch);
        if (pb) { chosenBranch = pb; chosenScene = node.id; break; }
      }
    }
  }
  return { scene: chosenScene, version: chosenBranch?.id ?? null, branch: chosenBranch };
}

function previewRequestFor(project, sequence, tS, totalS) {
  if (!Number.isFinite(totalS) || totalS <= 0) return null;
  const start = Math.max(0, Math.min(round6(tS), Math.max(0, round6(totalS - 0.1))));
  const end = round6(Math.min(totalS, start + Math.min(MAX_RANGE_S, 30)));
  if (end <= start) return null;
  if (ASSET_ID.test(sequence)) return { project, recipe: 'range', of: { asset: sequence, in: start, out: end } };
  if (/^b\d+$/.test(sequence)) return { project, recipe: 'range', of: { branch: sequence, in: start, out: end } };
  if (/^x\d+$/.test(sequence)) return { project, recipe: 'range', of: { export: sequence, in: start, out: end } };
  return null;
}

function resolvePartOrSeq(store, project, raw) {
  const s = typeof raw === 'string' ? raw.trim() : '';
  if (!s) return FILM;
  if (s === FILM || /^sc\d+(?:-\d+)?$/.test(s) || /^b\d+$/.test(s) || /^x\d+$/.test(s) || /^a[0-9a-f]{16}$/.test(s)) return s;
  const rows = store.db.prepare("SELECT id, key, name, status FROM scenes WHERE project = ? ORDER BY CASE WHEN status = 'live' THEN 0 ELSE 1 END, event DESC").all(project);
  const low = asTyped(s).toLowerCase();
  const hit = rows.find((r) => (r.key && r.key.toLowerCase() === low) || (r.name && r.name.toLowerCase() === low));
  return hit ? hit.id : s;
}

export function resolveTimecode(store, project, { sequence, part, version: versionArg, t, reader = OWNER_READER } = {}) {
  checkProjectId(project, 'project');
  const isOwner = !!reader.owner;
  const scope = !isOwner && typeof reader.lane === 'string' ? scopeOf(store, reader.lane) : null;
  if (scope && scope.project !== project) {
    throw new Refusal({ field: 'project', fix: `your work is in project ${scope.project}: resolve timecodes inside that project.` }, 403);
  }
  store.needProject(project);

  const rawRef = (typeof sequence === 'string' && sequence.trim())
    || (typeof versionArg === 'string' && versionArg.trim())
    || (typeof part === 'string' && part.trim())
    || (sequence === undefined && part === undefined && versionArg === undefined ? FILM : '');
  if (!rawRef) throw new Refusal({ field: 'sequence', fix: 'sequence (or part/version) is a Final Cut sequence id (a<hex>), branch id (b<n>), export id (x<n>), scene id/name (sc<n> or "Part Two"), sent film ("sent:<name>"), or "film".' });
  if (rawRef.startsWith('sent:')) {
    const sentName = rawRef.slice(5).trim();
    const parsed = parseTimecode(t, { rate: null });
    const tl = readSentFilmTimeline(store, project, { name: sentName, t: parsed.s });
    const hit = tl.at ?? null;
    return {
      project,
      sequence: rawRef,
      t: parsed.s,
      duration_s: tl.duration_s,
      fps: tl.fps,
      asset: hit?.asset ?? null,
      clip: hit?.asset ?? hit?.media ?? null,
      library_asset: null,
      source_in_s: hit?.src_in_s ?? null,
      source_out_s: hit?.src_out_s ?? null,
      source_at_s: hit?.source_at_s ?? null,
      clip_in_s: hit?.film_in_s ?? null,
      clip_out_s: hit?.film_out_s ?? null,
      row: hit?.row ?? null,
      row_index: hit?.index ?? null,
      item: hit?.row ?? null,
      kind: hit?.kind ?? null,
      branch_row: null,
      scene: hit?.part ?? null,
      version: sentName,
      shot: hit ? {
        index: hit.index,
        row: hit.row,
        part: hit.part,
        media: hit.media,
        clip: hit.asset ?? hit.media,
        source_in_s: hit.src_in_s,
        source_out_s: hit.src_out_s,
        source_at_s: hit.source_at_s,
        film_in_s: hit.film_in_s,
        film_out_s: hit.film_out_s,
        note: hit.note,
      } : null,
      connected: [],
      line: hit
        ? `At ${parsed.s} s on ${sentName}: ${hit.part} row ${hit.row} (${hit.media}).`
        : `At ${parsed.s} s on ${sentName}.`,
    };
  }
  const seqRef = resolvePartOrSeq(store, project, rawRef);
  const head = store.head?.()?.hash ?? null;
  const tlKey = `${project}\0${seqRef}\0${isOwner ? 'O' : `A:${reader?.seen?.(project, 'P') ? '1' : '0'}:${scope?.scene ?? ''}`}`;
  let tlSnap = null;
  if (head) {
    let entry = resolveTimelineCache.get(store);
    if (!entry || entry.head !== head) {
      entry = { head, byKey: new Map() };
      resolveTimelineCache.set(store, entry);
    }
    tlSnap = entry.byKey.get(tlKey) ?? null;
  }

  let items = tlSnap?.items ?? [];
  let audioTracks = tlSnap?.audioTracks ?? [];
  let rate = tlSnap?.rate ?? null;
  let totalDur = tlSnap?.totalDur ?? ZERO;
  let resolvedScene = tlSnap?.resolvedScene ?? null;
  let resolvedVersion = tlSnap?.resolvedVersion ?? null;
  let resolvedBranch = tlSnap?.resolvedBranch ?? null;
  let canonicalSeq = tlSnap?.canonicalSeq ?? seqRef;
  let film = tlSnap?.film ?? null;

  if (!tlSnap) {
    const ctx = createProjectContext(store, project, reader);
    film = filmForReader(ctx);
    const opsCounter = { count: 0 };

    if (seqRef === FILM || /^sc\d+(?:-\d+)?$/.test(seqRef)) {
      const s = store.sceneFor(project, seqRef, 'sequence');
      const top = s?.id ? film.nodes.get(s.id) : null;
      if (!top) throw new Refusal({ field: 'sequence', fix: `no scene ${JSON.stringify(seqRef)} in project ${project}.` }, 404);
      if (scope && top.id !== FILM && !scope.scenes.has(top.id)) {
        throw new Refusal({ field: 'sequence', fix: `${top.id} is outside your scene scope.` }, 403);
      }
      const leaves = [];
      const walk = (n) => {
        if (n.plays === 'pick') { leaves.push(n); return; }
        if (n.children.length) { for (const c of n.children) walk(c); return; }
        if (n.segs.length) leaves.push(n);
      };
      walk(top);
      let cursor = ZERO;
      for (const n of leaves) {
        const startAt = top.id === FILM ? (n.film_in ?? cursor) : cursor;
        const exp = expandSegments(ctx, film, n.segs, { startAt, scene: n.id, opsCounter });
        if (!rate && exp.rate) rate = exp.rate;
        for (const it of exp.items) items.push({ ...it, _version: n.pick?.version?.branch ?? null });
        for (const tr of exp.audioTracks) audioTracks.push({ ...tr, _version: n.pick?.version?.branch ?? null });
        cursor = startAt.add(exp.duration);
      }
      totalDur = cursor;
      resolvedScene = top.id === FILM ? null : top.id;
    } else {
      const resolved = resolveRef(ctx, film, seqRef, 'sequence', { scope });
      items = resolved.items;
      audioTracks = resolved.audioTracks;
      rate = resolved.rate;
      totalDur = resolved.duration;
      if (resolved.kind === 'branch') {
        const b = store.getBranch(resolved.ref);
        resolvedBranch = b;
        resolvedVersion = b?.id ?? resolved.ref;
        resolvedScene = b?.scene ?? null;
        if (b?.sequence) canonicalSeq = b.sequence;
      } else if (resolved.kind === 'sequence') {
        const found = sceneAndVersionForSequence(store, project, film, resolved.ref, reader);
        resolvedScene = found.scene;
        resolvedVersion = found.version;
        resolvedBranch = found.branch;
      } else if (resolved.kind === 'export') {
        const x = store.getExport(resolved.ref);
        resolvedScene = x?.scene ?? null;
        resolvedVersion = x?.branch ?? null;
        if (resolvedVersion) resolvedBranch = store.getBranch(resolvedVersion);
      }
      if (scope && resolvedScene && !scope.scenes.has(resolvedScene)) {
        throw new Refusal({ field: 'sequence', fix: `${seqRef} is outside your scene scope.` }, 403);
      }
    }
    if (head) {
      resolveTimelineCache.get(store)?.byKey.set(tlKey, { items, audioTracks, rate, totalDur, resolvedScene, resolvedVersion, resolvedBranch, canonicalSeq, film });
    }
  }

  // The version's rate, else the project's.
  if (!rate) rate = projectFrameRate(store, project)?.rate ?? null;
  const parsed = parseTimecode(t, { rate, field: 't' });
  const tQ = parsed.q;

  // Ordered playable primary-storyline clips (excluding transitions and disabled items).
  const active = items
    .filter((it) => it.enabled !== false && it.kind !== 'transition')
    .sort((a, b) => a.at.cmp(b.at) || a.end.cmp(b.end));

  let hitIdx = active.findIndex((it) => it.at.cmp(tQ) <= 0 && it.end.cmp(tQ) > 0);
  if (hitIdx < 0 && active.length && tQ.eq(active[active.length - 1].end)) {
    hitIdx = active.length - 1;
  }
  const hit = hitIdx >= 0 ? active[hitIdx] : null;
  const rowIndex = hitIdx >= 0 ? hitIdx + 1 : null;

  // Determine scene & version from the matched clip if resolving across the whole film.
  const scene = hit?.scene ?? resolvedScene ?? null;
  const version = hit?._version ?? resolvedVersion ?? (scene ? (film.nodes.get(scene)?.pick?.version?.branch ?? null) : null);
  const branch = resolvedBranch ?? (version ? store.getBranch(version) : null);
  const branchRow = branch && (isOwner || reader.seen(project, branch.class)) ? (branch.row ?? null) : null;

  if (scope && scene && !scope.scenes.has(scene)) {
    throw new Refusal({ field: 't', fix: `time ${parsed.s} s falls in ${scene}, outside your scene scope.` }, 403);
  }

  // Connected / audio items active at t.
  const activeAudio = audioTracks.filter((tr) => tr.at.cmp(tQ) <= 0 && tr.end.cmp(tQ) > 0);

  if (hit && !isOwner && hit.held) {
    return {
      project,
      sequence: seqRef,
      t: parsed.s,
      withheld: 'held',
      asset: null,
      source_in_s: null,
      source_out_s: null,
      source_at_s: null,
      row: null,
      row_index: null,
      scene,
      version,
      line: `Clip at ${parsed.s} s is held.`,
    };
  }

  let asset = null;
  let libraryAsset = null;
  let sourceInS = null;
  let sourceOutS = null;
  let sourceAtS = null;
  let row = null;
  let item = null;
  let kind = null;
  let clipInS = null;
  let clipOutS = null;

  if (hit) {
    asset = hit.asset ?? hit.libAsset ?? null;
    libraryAsset = hit.libAsset ?? null;
    kind = hit.kind ?? null;
    item = hit.item ?? null;
    row = hit.item ?? (rowIndex !== null ? String(rowIndex) : null);
    clipInS = round6(hit.at.toNumber());
    clipOutS = round6(hit.end.toNumber());
    if (hit.sourceIn !== null && hit.sourceOut !== null) {
      sourceInS = round6(hit.sourceIn.toNumber());
      sourceOutS = round6(hit.sourceOut.toNumber());
      const offset = tQ.sub(hit.at);
      const rawAt = hit.sourceIn.add(offset);
      const clampedAt = rawAt.cmp(hit.sourceOut) > 0 ? hit.sourceOut : (rawAt.cmp(hit.sourceIn) < 0 ? hit.sourceIn : rawAt);
      sourceAtS = round6(clampedAt.toNumber());
    }
  }

  const connected = activeAudio
    .filter((tr) => isOwner || !tr.held)
    .map((tr) => ({
      asset: tr.asset ?? tr.libAsset ?? null,
      source_in_s: tr.sourceIn !== null ? round6(tr.sourceIn.toNumber()) : null,
      source_out_s: tr.sourceOut !== null ? round6(tr.sourceOut.toNumber()) : null,
      clip_in_s: round6(tr.at.toNumber()),
      clip_out_s: round6(tr.end.toNumber()),
      lane: tr.lane ?? 0,
      ...(tr.item ? { item: tr.item } : {}),
    }));

  const totalS = round6(totalDur.toNumber());
  const exactRate = rate ? rate.toNumber() : null;
  const fps = exactRate ? Math.round(exactRate * 1000) / 1000 : null;
  const shotObj = hit ? {
    index: rowIndex,
    row,
    clip: asset,
    source_in_s: sourceInS,
    source_out_s: sourceOutS,
    source_at_s: sourceAtS,
    film_in_s: clipInS,
    film_out_s: clipOutS,
    film_in_frame: clipInS !== null && exactRate ? Math.round(clipInS * exactRate) : null,
    film_out_frame: clipOutS !== null && exactRate ? Math.round(clipOutS * exactRate) : null,
    fps,
    ...(asset && sourceAtS !== null ? {
      sample_still: { project, recipe: 'stills', of: { asset, in: sourceAtS, out: sourceAtS }, count: 1 },
    } : {}),
  } : null;
  const preview = previewRequestFor(project, ASSET_ID.test(canonicalSeq) ? canonicalSeq : seqRef, parsed.s, totalS);

  return {
    project,
    sequence: seqRef,
    t: parsed.s,
    duration_s: totalS,
    fps,
    asset,
    clip: asset,
    library_asset: libraryAsset,
    source_in_s: sourceInS,
    source_out_s: sourceOutS,
    source_at_s: sourceAtS,
    clip_in_s: clipInS,
    clip_out_s: clipOutS,
    row,
    row_index: rowIndex,
    item,
    kind,
    branch_row: branchRow,
    scene,
    version,
    shot: shotObj,
    connected,
    ...(preview ? { preview } : {}),
    line: hit
      ? `At ${parsed.s} s on ${seqRef}: ${asset ?? kind} (row ${row}${sourceInS !== null ? `, source ${sourceInS}-${sourceOutS} s` : ''}).`
      : `Nothing plays at ${parsed.s} s on ${seqRef} (length ${totalS} s).`,
  };
}

export function createResolve({ store }) {
  // Owner op `note`: { op: "note", project, sequence?, part?, version?, t, text, class? }
  // Stores a verbatim timecode-pinned note precedent carrying the exact version/shot/clip resolution.
  store.ownerOp('note', (input, request) => {
    const a = input ?? {};
    const bad = unknownFields(a, ['project', 'sequence', 'part', 'version', 't', 'text', 'class'], { what: 'note' });
    if (bad.length) throw new Refusal(bad);
    const { project, sequence, part, version: versionArg, t, text, class: cls } = a;
    checkProjectId(project, 'project');
    store.needProject(project);
    if (typeof text !== 'string' || !text.trim() || text.trim().length > 2000) {
      throw new Refusal({ field: 'text', fix: 'text is a non-empty note up to 2000 characters.' });
    }
    const res = resolveTimecode(store, project, { sequence, part, version: versionArg, t, reader: OWNER_READER });
    const draft = store.precedentDraft(OWNER, project, {
      kind: 'note',
      text,
      verbatim: true,
      ...(res.scene ? { scene: res.scene } : {}),
      ...(cls !== undefined ? { class: cls } : {}),
    });
    const resolution = {
      asset: res.asset,
      clip: res.asset,
      source_in_s: res.source_in_s,
      source_out_s: res.source_out_s,
      source_at_s: res.source_at_s,
      row: res.row,
      row_index: res.row_index,
      shot: res.shot,
      scene: res.scene,
      version: res.version,
    };
    const about = res.asset && res.source_in_s !== null && res.source_out_s !== null
      ? { asset: res.asset, in: String(res.source_in_s), out: String(res.source_out_s) }
      : (ASSET_ID.test(res.sequence) ? { asset: res.sequence } : null);
    return {
      ...draft,
      about,
      payload: {
        ...draft.payload,
        verbatim: true,
        sequence: res.sequence,
        t: res.t,
        version: res.version,
        resolution,
        request: requestMeta(request),
      },
    };
  });

  const readEvent = store.db.prepare('SELECT kind, ref, payload FROM events WHERE id = ?');
  return {
    route(p, q) {
      if (p !== '/api/board/resolve') return undefined;
      const project = q.get('project');
      checkProjectId(project, 'project');
      const sequence = q.get('sequence') ?? undefined;
      const part = q.get('part') ?? undefined;
      const version = q.get('version') ?? undefined;
      const t = q.get('t');
      return resolveTimecode(store, project, { sequence, part, version, t, reader: OWNER_READER });
    },
    written(events) {
      const notes = [];
      for (const w of events || []) {
        const ev = readEvent.get(w.id);
        if (ev?.kind !== 'precedent') continue;
        let p;
        try { p = JSON.parse(ev.payload); } catch { continue; }
        if (!p?.resolution) continue;
        notes.push({
          id: ev.ref,
          sequence: p.sequence,
          t: p.t,
          text: p.text,
          resolution: p.resolution,
        });
      }
      if (!notes.length) return {};
      return {
        notes,
        ...(notes.length === 1 ? { resolution: notes[0].resolution } : {}),
      };
    },
  };
}
