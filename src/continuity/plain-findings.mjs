// Continuity orchestrator, canonical whole-film pinning, plain-English findings, and board summary/routes.
import { Refusal, checkProjectId } from '../refusal.mjs';
import { PRIVATE } from '../graph.mjs';
import { round6 } from '../records.mjs';
import { forgettable, newestRuns } from '../newest.mjs';
import { rowsByRun } from '../clips-out.mjs';
import { overlaps } from '../holds.mjs';
import { FILM, SCENE_ID } from '../scenes.mjs';
import { ZERO, finalCut } from '../scene-tree.mjs';
import { scopeOf } from '../scene-work.mjs';
import { copyIndexOf } from '../copies.mjs';
import { seconds } from '../time.mjs';
import { createProjectContext, filmNow, filmParts, partsBeside, resolveRef, seenIn } from '../compare.mjs';
import { activeGuidanceFactsByAsset } from '../range-facts-store.mjs';
import { peopleOf } from '../people.mjs';
import {
  DEFAULT_LOUDNESS_LU, OWNER_READER, speechAllowed, checkLoudnessThreshold,
  createCheckHelpers, helpersOf, continuityFullCache, contShownKey, rangeEntry,
} from './context.mjs';
import { timesSaid, askSameWords, checkDuplicateFootage, checkAdjacentSameMoment, checkPlaceholderDone } from './duplicates.mjs';
import { leaveFine } from './fine.mjs';
import { checkFlashFramesAndGaps, checkCameraClash, checkMidWordCut, checkClippedBeforePayoff, checkOutsideGroupFace } from './transitions.mjs';
import { checkShotEnds } from './shot-ends.mjs';
import { checkLaughsCut } from './laughs-cut.mjs';
import { checkLinesCut } from './lines-cut.mjs';
import { putOnItsClips } from './put-on.mjs';
import { askedOutUses } from '../asks-out.mjs';
import { keptOutUses } from '../keep-out.mjs';
import { endWords } from '../clip-cuts.mjs';
import { checkLoudnessJumps, checkUnduckedMusic, checkJoinLevelJump } from './loudness.mjs';
import { checkBeatSync, checkWeakDropPick, checkSongFadeCut, checkSongMidPhraseCut, buildSongJoins } from './beat-sync.mjs';
import { evaluateMeasurements } from './rules.mjs';
import { heardKey } from '../own-film.mjs';

export function continuityOf(store, project, { scene = null, version = null, loudnessLu = DEFAULT_LOUDNESS_LU, reader, allowedScenes = null, preloaded = null, asks = false } = {}) {
  if (!reader) throw new Error('continuityOf needs a reader');
  checkProjectId(project, 'project');
  const threshold = checkLoudnessThreshold(loudnessLu, 'loudness_lu');
  const isOwner = !!reader.owner;

  const scope = preloaded ? preloaded.scope : (!isOwner && typeof reader.lane === 'string' ? scopeOf(store, reader.lane) : null);
  if (scope && scope.project !== project) {
    throw new Refusal({ field: 'project', fix: `your work is in project ${scope.project}: read continuity inside that project.` }, 403);
  }
  if (!preloaded) store.needProject(project);

  const head = !preloaded ? (store.head?.()?.hash ?? null) : null;
  let fullCacheSlot = null;
  let fullCacheKey = null;
  if (head) {
    fullCacheSlot = continuityFullCache.get(store);
    if (!fullCacheSlot || fullCacheSlot.head !== head) {
      fullCacheSlot = { head, entries: new Map() };
      continuityFullCache.set(store, fullCacheSlot);
    }
    const scopeKey = scope ? `${scope.project}|${scope.scene ?? ''}|${scope.thread ?? ''}` : '';
    const visKey = isOwner ? 'O' : `${reader.seen?.(project, 'D') ? 1 : 0}${reader.seen?.(project, 'P') ? 1 : 0}${speechAllowed(reader, project, 'P') ? 1 : 0}|${contShownKey(reader.shown)}|${heardKey()}`;
    const allowKey = allowedScenes ? [...allowedScenes].sort().join(',') : '*';
    fullCacheKey = `${project}\n${scene ?? ''}\n${version ?? ''}\n${threshold}\n${visKey}\n${scopeKey}\n${allowKey}${asks ? '\nasks' : ''}`;
    const hit = fullCacheSlot.entries.get(fullCacheKey);
    if (hit) return hit;
  }

  const at = preloaded ?? filmNow(store, project, reader);
  const { ctx, film } = at;
  const helpers = at.helpers ?? helpersOf(ctx);

  let targetSceneId = null;
  let targetVersion = null;
  let versionBranch = null;
  let versionIsExport = false;
  let top = film.root;
  let sceneFilter = allowedScenes;

  if (scene !== null && scene !== undefined && scene !== '') {
    const trimmed = typeof scene === 'string' ? scene.trim() : '';
    if (scope && SCENE_ID.test(trimmed) && trimmed !== FILM) {
      const row = store.sceneRow(project, trimmed);
      if (row && !scope.scenes.has(row.id)) {
        throw new Refusal({ field: 'scene', fix: `${row.id} is outside your scene scope.` }, 403);
      }
    }
    const s = store.sceneFor(project, scene, 'scene');
    if (!s?.id) throw new Refusal({ field: 'scene', fix: `no scene ${JSON.stringify(scene)} in project ${project}: read cut0://story/${project} for its scenes.` }, 404);
    if (scope && !scope.scenes.has(s.id)) {
      throw new Refusal({ field: 'scene', fix: `${s.id} is outside your scene scope.` }, 403);
    }
    top = film.nodes.get(s.id);
    if (!top) throw new Refusal({ field: 'scene', fix: `no scene ${JSON.stringify(scene)} in project ${project}: read cut0://story/${project} for its scenes.` }, 404);
    targetSceneId = s.id === FILM ? null : s.id;
  } else if (scope && !allowedScenes && !version) {
    if (scope.scene) {
      throw new Refusal({ field: 'scene', fix: `your work is on scene ${scope.scene}: read cut0://continuity/${project}/${scope.scene} instead.` }, 403);
    }
    sceneFilter = scope.scenes;
  }

  const sceneNameOf = (sid) => {
    if (!sid || sid === FILM) return '';
    const node = film.nodes.get(sid);
    if (!node) return null;
    return isOwner || reader.seen(project, node.row.class) ? node.row.name : PRIVATE;
  };

  const allItems = [];
  // Every use of a clip: { it, target }, target for those of what is checked, not of the rest of the film.
  const uses = [];
  let notKnown = 0;
  const beside = { laid: [], made: [] }; // what is heard with no picture of it, and the made pieces
  const allAudio = [];
  const allSongs = [];
  const exportTransitionAts = [];
  const checkedVersions = []; // [{ scene, version, branch, isExport, sequences: Set<{seq, run, offsetQ}> }]
  let timelineRate = null;
  let rangeStart = null;
  let rangeEnd = ZERO;

  if (version !== null && version !== undefined && String(version).trim() !== '') {
    const vRef = String(version).trim();
    const resolved = resolveRef(ctx, film, vRef, 'version', { scope });
    targetVersion = resolved.ref;
    let vScene = targetSceneId;
    if (resolved.kind === 'branch') {
      versionBranch = store.getBranch(resolved.ref);
      vScene = versionBranch?.scene ?? vScene;
    } else if (resolved.kind === 'export') {
      versionIsExport = true;
      const ex = store.getExport(resolved.ref);
      vScene = ex?.scene ?? vScene;
      if (ex?.branch) versionBranch = store.getBranch(ex.branch);
    } else if (resolved.kind === 'sequence') {
      const b = store.listBranches({ project }).find((x) => x.sequence === resolved.ref && (isOwner || reader.seen(project, x.class)));
      if (b) { versionBranch = b; vScene = b.scene ?? vScene; }
    }
    if (scope && vScene && !scope.scenes.has(vScene)) {
      throw new Refusal({ field: 'version', fix: `${vRef} belongs to ${vScene}, outside your scene scope.` }, 403);
    }
    targetSceneId = vScene;
    timelineRate = resolved.rate;
    const seen = seenIn(ctx, resolved.kind === 'branch' ? versionBranch : null, resolved);
    rangeStart = ZERO;
    rangeEnd = seen.items.reduce((end, it) => (it.end.cmp(end) > 0 ? it.end : end), resolved.duration);
    const seqSet = new Map();
    for (const it of seen.items) {
      const tagged = { ...it, scene: it.scene ?? vScene };
      allItems.push(tagged);
      if (tagged.sequence && tagged.run && !seqSet.has(`${tagged.sequence}\0${tagged.run}`)) {
        seqSet.set(`${tagged.sequence}\0${tagged.run}`, { sequence: tagged.sequence, run: tagged.run, shiftQ: ZERO });
      }
    }
    for (const it of seen.uses) uses.push({ it: { ...it, scene: it.scene ?? vScene, part_at: it.at, version: versionBranch?.id ?? null }, target: true });
    notKnown = seen.not_known; beside.laid.push(...seen.heard); beside.made.push(...seen.made);
    for (const tr of seen.audioTracks) allAudio.push(tr);
    if (resolved.kind === 'export') {
      for (const sg of resolved.songs ?? []) allSongs.push(sg);
      for (const t of resolved.transition_ats ?? []) if (typeof t === 'number' && Number.isFinite(t)) exportTransitionAts.push(t);
    }
    if (versionBranch?.song && (isOwner || reader.seen(project, versionBranch.class))) {
      allSongs.push({
        asset: versionBranch.song.asset,
        songIn: seconds(versionBranch.song.song_in ?? 0),
        filmIn: seconds(versionBranch.song.film_in ?? 0),
        filmOut: rangeEnd,
      });
    }
    checkedVersions.push({
      scene: vScene,
      version: targetVersion,
      branch: versionBranch,
      isExport: versionIsExport || (versionBranch ? helpers.exportedBranches.has(versionBranch.id) : false) || (vScene ? helpers.exportedScenes.has(vScene) : false),
      seqs: [...seqSet.values()],
    });

    // Also collect clips from the REST of the film (outside vScene) so duplicate_footage checks
    // "a source range used twice anywhere in the film" even when inspecting a single version.
    // A part that holds its part, or lies in it, shows the same stretch of the film another way.
    const own = vScene ? film.nodes.get(vScene) ?? null : null;
    const within = (n, top) => { for (let x = n; x; x = x.parent) if (x === top) return true; return false; };
    // The film it is held against is its own: the whole film it stands in, else the film as it was then.
    for (const p of partsBeside(ctx, film, versionBranch, { scenes: scope ? scope.scenes : null, parts: preloaded?.parts ?? null })) {
      // An export of no scene is held only against what the film plays.
      if (own ? !within(p.node, own) && !within(own, p.node) : vScene ? p.node.id !== vScene : p.plays) for (const it of vScene ? p.uses : p.played) uses.push({ it, target: false });
    }
  } else {
    const currentByScene = new Map();
    for (const b of film.branchesById?.values() ?? []) {
      if (b.current && b.scene && !currentByScene.has(b.scene) && (isOwner || reader.seen(project, b.class))) {
        currentByScene.set(b.scene, b);
      }
    }
    for (const { node: n, startAt, plays: expanded, uses: shown, played, not_known, heard = [], made_pieces = [] } of filmParts(ctx, film, { top, scenes: sceneFilter })) {
      for (const it of shown) uses.push({ it, target: true });
      notKnown += not_known; beside.laid.push(...heard); beside.made.push(...made_pieces);
      if (!expanded) continue;
      if (rangeStart === null || startAt.cmp(rangeStart) < 0) rangeStart = startAt;
      if (!timelineRate && expanded.rate) timelineRate = expanded.rate;
      const seqSet = new Map();
      // Where its file has the sound of a shot apart from its picture, in the film too.
      const apart = new Map(played.filter((x) => !x.inside && (x.splitLeadS || x.splitTrailS)).map((x) => [x.at.toString(), x]));
      for (const laid of expanded.items) {
        const said = laid.sequence ? null : apart.get(laid.at.toString());
        const it = said && said.asset === laid.asset ? { ...laid, splitLeadS: said.splitLeadS, splitTrailS: said.splitTrailS } : laid;
        allItems.push(it);
        if (it.sequence && it.run && !seqSet.has(`${it.sequence}\0${it.run}`)) {
          seqSet.set(`${it.sequence}\0${it.run}`, { sequence: it.sequence, run: it.run, shiftQ: startAt });
        }
      }
      for (const tr of expanded.audioTracks) allAudio.push(tr);
      const pb = n.pick?.version?.branch
        ? (film.branchesById?.get(n.pick.version.branch) ?? store.getBranch(n.pick.version.branch))
        : (currentByScene.get(n.id) ?? null);
      if (pb && (isOwner || reader.seen(project, pb.class)) && pb.song) {
        allSongs.push({
          asset: pb.song.asset,
          songIn: seconds(pb.song.song_in ?? 0),
          filmIn: startAt.add(seconds(pb.song.film_in ?? 0)),
          filmOut: startAt.add(expanded.duration),
        });
      }
      checkedVersions.push({
        scene: n.id,
        version: pb?.id ?? null,
        branch: pb && (isOwner || reader.seen(project, pb.class)) ? pb : null,
        isExport: (pb ? helpers.exportedBranches.has(pb.id) : false) || helpers.exportedScenes.has(n.id),
        seqs: [...seqSet.values()],
      });
      const endAt = startAt.add(expanded.duration);
      if (endAt.cmp(rangeEnd) > 0) rangeEnd = endAt;
    }
  }
  if (rangeStart === null) rangeStart = ZERO;

  allItems.sort((a, b) => a.at.cmp(b.at) || a.end.cmp(b.end));
  const rawFindings = [];
  const findings = rawFindings;
  const activeItems = allItems.filter((it) => it.enabled !== false);
  const mediaActive = activeItems.filter((it) => it.kind !== 'gap' && it.kind !== 'transition' && it.kind !== 'title' && it.kind !== 'generator');
  const canSeeSpeech = speechAllowed(reader, project, 'P');

  // A clip and its copies are one clip.
  const copies = preloaded?.copies ?? copyIndexOf(store, project).canonicalOf;
  const clipOf = (a) => copies.get(a) ?? a;
  const duplicate_footage = checkDuplicateFootage({ uses, isOwner, helpers, ctx, clipOf, sceneNameOf, targetSceneId, targetVersion, findings });
  const { flash_frames, gaps } = checkFlashFramesAndGaps({ allItems, isOwner, timelineRate, ctx, sceneNameOf });
  const { shot_ends, shots_unread } = checkShotEnds({ uses, isOwner, helpers, ctx, sceneNameOf, timelineRate, store, project });
  const loudness_jumps = checkLoudnessJumps({ activeItems, isOwner, ctx, threshold, sceneNameOf });
  const beat_sync = checkBeatSync({ ctx, allAudio, allSongs, rangeStart, rangeEnd, activeItems, isOwner, timelineRate, sceneNameOf });
  const adjacent_same_moment = checkAdjacentSameMoment({ mediaActive, isOwner, reader, project, helpers, ctx, clipOf, sceneNameOf, targetVersion, findings });
  const { weak_drop_pick, songMarkTimes } = checkWeakDropPick({ allAudio, allSongs, activeItems, isOwner, helpers, ctx, sceneNameOf, targetVersion, findings });
  const { song_fade_cut, musicTracks } = checkSongFadeCut({ allAudio, activeItems, isOwner, helpers, targetSceneId, sceneNameOf, targetVersion, findings });
  const camera_clash = checkCameraClash({ activeItems, allAudio, isOwner, helpers, exportTransitionAts, songMarkTimes, sceneNameOf, targetVersion, findings });
  const placeholder_done = checkPlaceholderDone({ checkedVersions, version, allItems, isOwner, reader, project, helpers, sceneNameOf, rangeStart, rangeEnd, findings });
  const soundUnsaid = [];
  const mid_word_cut = checkMidWordCut({ mediaActive, isOwner, canSeeSpeech, helpers, ctx, sceneNameOf, targetVersion, findings, unsaid: soundUnsaid });
  const unducked_music = checkUnduckedMusic({ canSeeSpeech, musicTracks, allAudio, mediaActive, activeItems, isOwner, helpers, ctx, targetSceneId, sceneNameOf, targetVersion, findings });

  // Whole-film offset when evaluating a single scene's version (resolved items start at 0 local time).
  const sceneFilmOffsetS = version && targetSceneId && targetSceneId !== FILM
    ? round6(film.nodes.get(targetSceneId)?.film_in?.toNumber() ?? 0)
    : 0;

  // Build unified chronological music segments (preferring musicTracks, adding non-overlapping allSongs).
  const musicSegments = [];
  for (const tr of musicTracks) {
    const asset = tr.asset ?? tr.libAsset;
    if (!asset) continue;
    const filmInS = round6(tr.at.toNumber());
    const filmOutS = round6(tr.end.toNumber());
    const songInS = tr.sourceIn !== null && tr.sourceIn !== undefined ? round6(tr.sourceIn.toNumber()) : 0;
    const songOutS = tr.sourceOut !== null && tr.sourceOut !== undefined ? round6(tr.sourceOut.toNumber()) : round6(songInS + Math.max(0, filmOutS - filmInS));
    musicSegments.push({ asset, filmInS, filmOutS, songInS, songOutS, track: tr });
  }
  for (const sg of allSongs) {
    if (!sg.asset) continue;
    const filmInS = round6(sg.filmIn.toNumber());
    const filmOutS = round6(sg.filmOut.toNumber());
    const songInS = round6((sg.songIn ?? ZERO).toNumber());
    const songOutS = round6(songInS + Math.max(0, filmOutS - filmInS));
    if (!isOwner && ctx.isAssetRangeHeld(sg.asset, seconds(songInS), seconds(songOutS))) continue;
    const dupSeg = musicSegments.some((m) => m.asset === sg.asset && Math.abs(m.filmInS - filmInS) < 0.25 && Math.abs(m.filmOutS - filmOutS) < 0.25);
    if (!dupSeg) musicSegments.push({ asset: sg.asset, filmInS, filmOutS, songInS, songOutS, track: null });
  }
  musicSegments.sort((a, b) => a.filmInS - b.filmInS || a.filmOutS - b.filmOutS);

  // Build dialogue spans on timeline for bridge classification in song_joins[].
  const joinDialogueSpans = [];
  if (canSeeSpeech) {
    const rawD = [];
    const addDlg = (assetId, sInQ, sOutQ, tlAtQ) => {
      if (!assetId || sInQ === null || sOutQ === null) return;
      const { spans } = helpers.speechInfoOf(assetId);
      const sIn = sInQ.toNumber();
      const sOut = sOutQ.toNumber();
      const tlAt = tlAtQ.toNumber();
      for (const [da, db] of spans) {
        const ca = Math.max(da, sIn);
        const cb = Math.min(db, sOut);
        if (cb > ca + 1e-4) rawD.push([tlAt + (ca - sIn), tlAt + (cb - sIn)]);
      }
    };
    const nonMusicA = allAudio.filter((tr) => !helpers.isMusicTrack(tr) && (isOwner || !tr.held));
    if (nonMusicA.length) {
      for (const tr of nonMusicA) addDlg(tr.asset ?? tr.libAsset, tr.sourceIn, tr.sourceOut, tr.at);
    } else {
      for (const it of mediaActive) {
        if (!isOwner && it.held) continue;
        addDlg(it.audioAsset ?? it.asset, it.audioIn ?? it.sourceIn, it.audioOut ?? it.sourceOut, it.audioAt ?? it.at);
      }
    }
    rawD.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    for (const [a, b] of rawD) {
      const prev = joinDialogueSpans[joinDialogueSpans.length - 1];
      if (prev && a <= prev[1] + 0.4) prev[1] = Math.max(prev[1], b);
      else joinDialogueSpans.push([a, b]);
    }
  }

  // Canonical whole-film coordinate pin builder (strictly hold-filtered for non-owners).
  const pinAt = ({ localS = 0, sceneId = null, clip = null, sourceS = null, song = null } = {}) => {
    const tLoc = Number.isFinite(localS) ? localS : 0;
    const filmS = round6(tLoc + sceneFilmOffsetS);
    const rawClip = clip
      ?? activeItems.find((it) => (isOwner || !it.held) && it.kind !== 'transition' && it.at.toNumber() <= tLoc + 0.02 && it.end.toNumber() > tLoc - 0.02)
      ?? activeItems.find((it) => (isOwner || !it.held) && it.kind !== 'transition' && Math.abs(it.end.toNumber() - tLoc) <= 0.05)
      ?? null;
    const clipObj = rawClip && (isOwner || !rawClip.held) ? rawClip : null;
    const effScene = sceneId ?? clipObj?.scene ?? targetSceneId ?? null;
    const part = effScene && effScene !== FILM ? { id: effScene, name: sceneNameOf(effScene) ?? null } : null;
    let clipPin = null;
    let effSourceS = sourceS !== null && sourceS !== undefined && Number.isFinite(sourceS) ? round6(sourceS) : null;
    if (clipObj) {
      const cAsset = clipObj.asset ?? clipObj.libAsset ?? null;
      const cIn = clipObj.sourceIn !== null && clipObj.sourceIn !== undefined ? round6(clipObj.sourceIn.toNumber()) : null;
      const cOut = clipObj.sourceOut !== null && clipObj.sourceOut !== undefined ? round6(clipObj.sourceOut.toNumber()) : null;
      clipPin = {
        asset: cAsset,
        item: clipObj.item ?? null,
        in_s: cIn,
        out_s: cOut,
      };
      if (effSourceS === null && cIn !== null) {
        const raw = cIn + (tLoc - clipObj.at.toNumber());
        effSourceS = round6(Math.max(cIn, cOut !== null ? Math.min(cOut, raw) : raw));
      }
    }
    let songPin = song ?? null;
    if (songPin && !isOwner && songPin.asset && ctx.mergedHoldOf(songPin.asset) === true) songPin = null;
    if (!songPin && musicSegments.length) {
      const seg = musicSegments.find((ms) => ms.filmInS <= tLoc + 0.05 && ms.filmOutS >= tLoc - 0.05);
      if (seg && (isOwner || (!seg.track?.held && ctx.mergedHoldOf(seg.asset) !== true))) {
        songPin = {
          asset: seg.asset,
          song_s: round6(seg.songInS + Math.max(0, Math.min(seg.filmOutS - seg.filmInS, tLoc - seg.filmInS))),
        };
      }
    }
    return { film_s: filmS, part, clip: clipPin, source_s: effSourceS, song: songPin };
  };

  const { song_mid_phrase_cut, segLoudness, PHRASE_TOL_S } = checkSongMidPhraseCut({ musicSegments, helpers, ctx, pinAt, sceneNameOf, targetVersion, findings });
  const { join_level_jump } = checkJoinLevelJump({ loudness_jumps, musicSegments, segLoudness, threshold, pinAt, targetVersion, findings });
  const clipped_before_payoff = checkClippedBeforePayoff({ store, project, preloaded, mediaActive, isOwner, reader, ctx, pinAt, sceneNameOf, targetVersion, findings });
  const outside_group_face = checkOutsideGroupFace({ store, project, reader, preloaded, mediaActive, isOwner, ctx, pinAt, sceneNameOf, targetVersion, findings });
  const song_joins = buildSongJoins({ musicSegments, helpers, joinDialogueSpans, activeItems, allAudio, isOwner, pinAt, segLoudness, PHRASE_TOL_S });

  // A shot of a part the film does not play yet has no film time: it is pinned to its part and its clip.
  const offFilm = (x, sourceS) => ({ film_s: null, part: { id: x.scene, name: sceneNameOf(x.scene) ?? null, at_s: x.part_in_s }, clip: { asset: x.asset, item: null, in_s: x.source_in_s, out_s: x.source_out_s }, source_s: sourceS, song: null });

  // Ensure EVERY finding in findings[] and top-level check arrays carries a canonical whole-film pin.
  for (const f of findings) {
    if (f.pin) continue;
    const firstRange = Array.isArray(f.ranges) && f.ranges.length ? f.ranges[0] : null;
    if (firstRange?.film_in_s === null) { f.pin = offFilm(firstRange, f.detail.overlap.in_s); continue; }
    const localS = typeof f.at_s === 'number' ? f.at_s
      : (typeof f.detail?.film_at_s === 'number' ? f.detail.film_at_s
        : (typeof firstRange?.film_in_s === 'number' ? firstRange.film_in_s : 0));
    const sourceS = typeof f.detail?.source_at_s === 'number' ? f.detail.source_at_s
      : (typeof firstRange?.source_in_s === 'number' ? firstRange.source_in_s : null);
    const clipObj = firstRange?.asset
      ? activeItems.find((it) => (it.asset === firstRange.asset || it.libAsset === firstRange.asset) && Math.abs(it.at.toNumber() - (firstRange.film_in_s ?? -999)) <= 0.05) ?? null
      : null;
    f.pin = pinAt({ localS, sceneId: f.scene ?? firstRange?.scene ?? null, clip: clipObj, sourceS });
  }
  for (const d of duplicate_footage) {
    if (d.occurrences[0].film_in_s === null) d.pin = offFilm(d.occurrences[0], d.overlap.in_s);
    if (!d.pin) d.pin = pinAt({ localS: d.occurrences?.[0]?.film_in_s ?? 0, sceneId: d.occurrences?.[0]?.scene ?? null, sourceS: d.overlap?.in_s ?? null });
  }
  for (const ff of flash_frames) {
    if (!ff.pin) ff.pin = pinAt({ localS: ff.film_in_s, sceneId: ff.scene });
  }
  for (const g of gaps) {
    if (!g.pin) g.pin = pinAt({ localS: g.film_in_s, sceneId: g.scene });
  }
  for (const lj of loudness_jumps) {
    if (!lj.pin) lj.pin = pinAt({ localS: lj.film_at_s, sceneId: lj.to_scene ?? lj.scene });
  }
  for (const adj of adjacent_same_moment) {
    if (!adj.pin) adj.pin = pinAt({ localS: adj.film_at_s, sceneId: adj.scene });
  }
  for (const wd of weak_drop_pick) {
    if (!wd.pin) wd.pin = pinAt({ localS: wd.film_at_s, sceneId: wd.scene, song: { asset: wd.song, song_s: wd.song_at_s } });
  }
  for (const sf of song_fade_cut) {
    if (!sf.pin) sf.pin = pinAt({ localS: sf.film_at_s, sceneId: sf.scene });
  }
  for (const cc of camera_clash) {
    if (!cc.pin) cc.pin = pinAt({ localS: cc.film_at_s, sceneId: cc.scene });
  }
  for (const pd of placeholder_done) {
    if (!pd.pin) pd.pin = pinAt({ localS: pd.range?.film_in_s ?? 0, sceneId: pd.scene });
  }
  for (const mw of mid_word_cut) {
    if (!mw.pin) mw.pin = pinAt({ localS: mw.film_at_s, sceneId: mw.scene, sourceS: mw.source_at_s });
  }
  for (const um of unducked_music) {
    if (!um.pin) um.pin = pinAt({ localS: um.film_in_s, sceneId: um.scene });
  }
  for (const e of shot_ends) e.pin ??= e.film_in_s === null ? offFilm(e, e.detail.ends[0].at_s) : pinAt({ localS: e.film_at_s, sceneId: e.scene ?? null, sourceS: e.detail.ends[0].at_s, clip: activeItems.find((it) => it.asset === e.asset && Math.abs(it.at.toNumber() - e.film_in_s) < 0.001) ?? null });
  for (const ob of beat_sync.off_beat_cuts ?? []) {
    if (!ob.pin) ob.pin = pinAt({ localS: ob.film_at_s, sceneId: ob.scene, sourceS: ob.to_source_in_s ?? null });
  }

  // What the owner said is fine as it is leaves every list here until it changes.
  const { left, fine, marked } = leaveFine({
    lists: {
      duplicate_footage, flash_frames, shot_ends, gaps, join_level_jump, adjacent_same_moment, weak_drop_pick, song_fade_cut, song_mid_phrase_cut,
      clipped_before_payoff, outside_group_face, camera_clash, placeholder_done, mid_word_cut, unducked_music, off_beat_cuts: beat_sync.off_beat_cuts ?? [],
    },
    findings, said: helpers.fineOf(), marks: isOwner && !version,
  });
  if (left.join_level_jump) loudness_jumps.splice(0, loudness_jumps.length, ...loudness_jumps.filter((x) => join_level_jump.some((j) => j.join_kind !== 'song' && j.film_at_s === x.film_at_s)));
  const nFine = Object.values(left).reduce((n, x) => n + x, 0);

  const fmtClock = (sec) => {
    const s = Math.max(0, Math.round(Number(sec) || 0));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  };
  const plainRaw = [];
  const twice = duplicate_footage.filter((d) => !d.meant);
  for (const d of twice) {
    // By its time in its part, where the film does not play that part yet, or only one version was asked about.
    const at = d.occurrences.slice(0, 4).map((o) => (o.film_in_s === null || (version && o.scene !== targetSceneId) ? `${fmtClock(o.part_in_s)} of ${o.scene_name || 'another part'}` : fmtClock(o.film_in_s)));
    plainRaw.push({ kind: 'duplicate_footage', at_s: d.occurrences[0].film_in_s, time: at[0], sentence: `The same shot appears ${timesSaid(d.times)}, at ${at.slice(0, -1).join(', ')} and ${at.at(-1)}${d.times > at.length ? `, and ${d.times - at.length} more` : ''}.`, pin: d.pin });
  }
  for (const ff of flash_frames) {
    const t = fmtClock(ff.film_in_s);
    plainRaw.push({ kind: 'flash_frame', at_s: ff.film_in_s, time: t, sentence: `At ${t}, a shot flashes by for less than half a second.`, pin: ff.pin });
  }
  for (const e of shot_ends) plainRaw.push({ kind: 'shot_ends', at_s: e.film_at_s, time: fmtClock(e.film_at_s ?? e.part_at_s), sentence: `At ${fmtClock(e.film_at_s ?? e.part_at_s)}, a shot ${endWords(e.detail)}.`, pin: e.pin });
  for (const g of gaps) {
    const t = fmtClock(g.film_in_s);
    plainRaw.push({ kind: 'gap', at_s: g.film_in_s, time: t, sentence: `At ${t}, there is an empty black gap in the timeline.`, pin: g.pin });
  }
  for (const lj of loudness_jumps) {
    const t = fmtClock(lj.film_at_s);
    const db = Math.round(Math.abs(Number(lj.delta_lu ?? 0)));
    plainRaw.push({ kind: 'loudness_jump', at_s: lj.film_at_s, time: t, sentence: `At ${t}, the sound level jumps noticeably across the cut (${db} dB).`, pin: lj.pin });
  }
  for (const adj of adjacent_same_moment) {
    const t = fmtClock(adj.film_at_s);
    plainRaw.push({ kind: 'adjacent_same_moment', at_s: adj.film_at_s, time: t, sentence: adj.between ? `At ${t}, ${adj.reason}.` : `At ${t}, two back-to-back shots show the same moment.`, pin: adj.pin });
  }
  for (const wd of weak_drop_pick) {
    const t = fmtClock(wd.film_at_s);
    plainRaw.push({ kind: 'weak_drop_pick', at_s: wd.film_at_s, time: t, sentence: `At ${t}, a low-energy shot lands right on a big musical hit.`, pin: wd.pin });
  }
  for (const sf of song_fade_cut) {
    const t = fmtClock(sf.film_at_s);
    plainRaw.push({ kind: 'song_fade_cut', at_s: sf.film_at_s, time: t, sentence: `At ${t}, the song cuts or fades abruptly instead of landing cleanly.`, pin: sf.pin });
  }
  for (const sm of song_mid_phrase_cut) {
    const t = fmtClock(sm.film_at_s ?? sm.at_s ?? 0);
    plainRaw.push({ kind: 'song_mid_phrase_cut', at_s: sm.film_at_s ?? sm.at_s ?? 0, time: t, sentence: `At ${t}, the song is cut mid-phrase.`, pin: sm.pin ?? null });
  }
  for (const cp of clipped_before_payoff) {
    const t = fmtClock(cp.film_at_s ?? cp.at_s ?? 0);
    plainRaw.push({ kind: 'clipped_before_payoff', at_s: cp.film_at_s ?? cp.at_s ?? 0, time: t, sentence: `At ${t}, a shot cuts off just before its payoff.`, pin: cp.pin ?? null });
  }
  for (const mw of mid_word_cut) {
    const t = fmtClock(mw.film_at_s);
    plainRaw.push({ kind: 'mid_word_cut', at_s: mw.film_at_s, time: t, sentence: `At ${t}, a cut lands in the middle of a spoken line.`, pin: mw.pin });
  }
  for (const um of unducked_music) {
    const t = fmtClock(um.film_in_s);
    plainRaw.push({ kind: 'unducked_music', at_s: um.film_in_s, time: t, sentence: `At ${t}, the music stays loud over spoken dialogue.`, pin: um.pin });
  }
  for (const cc of camera_clash) {
    const t = fmtClock(cc.film_at_s);
    plainRaw.push({ kind: 'camera_clash', at_s: cc.film_at_s, time: t, sentence: `At ${t}, the picture jumps between very different camera looks.`, pin: cc.pin });
  }
  for (const pd of placeholder_done) {
    const t = fmtClock(pd.range?.film_in_s ?? 0);
    plainRaw.push({ kind: 'placeholder_done', at_s: pd.range?.film_in_s ?? 0, time: t, sentence: `At ${t}, a placeholder clip is still in the cut.`, pin: pd.pin });
  }
  plainRaw.sort((a, b) => (a.at_s ?? 0) - (b.at_s ?? 0) || a.kind.localeCompare(b.kind));
  const plainMeasurements = [];
  const lastAtByKind = new Map();
  for (const pf of plainRaw) {
    if (pf.at_s !== null) {
      const prev = lastAtByKind.get(pf.kind);
      if (prev !== undefined && pf.at_s - prev <= 1.0) continue;
      lastAtByKind.set(pf.kind, pf.at_s);
    }
    plainMeasurements.push(pf);
  }

  // Separate neutral measurements, rule-gated findings (broken standing owner rules), and quiet
  // suggestions (unruled measurements offered with "Make this a rule for this film?").
  const measuredByKind = {
    duplicate_footage: twice,
    flash_frames,
    shot_ends,
    gaps,
    join_level_jump,
    adjacent_same_moment,
    weak_drop_pick,
    song_fade_cut,
    song_mid_phrase_cut,
    clipped_before_payoff,
    outside_group_face,
    camera_clash,
    placeholder_done,
    mid_word_cut,
    unducked_music,
    off_beat_cuts: beat_sync.off_beat_cuts ?? [],
  };
  const evalRes = evaluateMeasurements({
    store,
    project,
    reader,
    rawFindings,
    measuredByKind,
    sceneNameOf,
    clipOf,
    totalDurationS: rangeEnd.sub(rangeStart).toNumber(),
  });
  const ruleFindings = evalRes.findings;
  const ruleKinds = new Set(ruleFindings.map((f) => f.check ?? f.kind));
  const plain_findings = plainMeasurements.filter((pf) => ruleKinds.has(pf.kind) || (pf.kind === 'loudness_jump' && ruleKinds.has('join_level_jump')) || (pf.kind === 'flash_frame' && ruleKinds.has('flash_frames')) || (pf.kind === 'gap' && ruleKinds.has('gaps')));

  const measuredTotal = twice.length + flash_frames.length + shot_ends.length + gaps.length + loudness_jumps.length
    + join_level_jump.filter((x) => x.join_kind === 'song').length + adjacent_same_moment.length + weak_drop_pick.length + song_fade_cut.length
    + camera_clash.length + placeholder_done.length + mid_word_cut.length + unducked_music.length
    + song_mid_phrase_cut.length + clipped_before_payoff.length + outside_group_face.length;
  const totalIssues = ruleFindings.length;
  const counts = {
    duplicate_footage: twice.length,
    clip_used_twice: twice.length,
    flash_frames: flash_frames.length,
    shot_ends: shot_ends.length,
    gaps: gaps.length,
    loudness_jumps: loudness_jumps.length,
    join_level_jump: join_level_jump.length,
    adjacent_same_moment: adjacent_same_moment.length,
    weak_drop_pick: weak_drop_pick.length,
    song_fade_cut: song_fade_cut.length,
    song_mid_phrase_cut: song_mid_phrase_cut.length,
    clipped_before_payoff: clipped_before_payoff.length,
    outside_group_face: outside_group_face.length,
    camera_clash: camera_clash.length,
    placeholder_done: placeholder_done.length,
    mid_word_cut: mid_word_cut.length,
    unducked_music: unducked_music.length,
    song_joins: song_joins.length,
    findings: ruleFindings.length,
    fails: ruleFindings.length,
    plain_findings: plain_findings.length,
    measured_notes: measuredTotal,
    measured_total: evalRes.measurements.length,
    suggestions: evalRes.suggestions.length,
    off_beat_cuts: beat_sync.available ? beat_sync.off_beat - (left.off_beat_cuts ?? 0) : 0,
    total_issues: totalIssues,
    ...(twice.length < duplicate_footage.length ? { meant_twice: duplicate_footage.length - twice.length } : {}),
    ...(nFine ? { fine: nFine } : {}),
    ...(notKnown ? { pieces_not_known: notKnown } : {}),
  };

  const beatText = beat_sync.available
    ? `; beat sync ${beat_sync.aligned}/${beat_sync.total} cuts aligned`
    : '';
  // What is never to be used in this film, or only once the person was asked (keep-out.mjs).
  const kept_out = keptOutUses({ uses, project, store, reader, placeOf: (it) => rangeEntry(it, sceneNameOf) });
  const result = {
    project,
    scene: targetSceneId,
    ...(targetVersion ? { version: targetVersion } : {}),
    threshold_lu: threshold,
    counts,
    findings: ruleFindings,
    measurements: evalRes.measurements,
    measured_counts: evalRes.measured_counts,
    suggestions: evalRes.suggestions,
    ...(evalRes.exempted.length ? { exempted: evalRes.exempted } : {}),
    standing_rules: evalRes.standing_rules,
    plain_findings,
    plain_measurements: plainMeasurements,
    duplicate_footage,
    clip_used_twice: duplicate_footage,
    flash_frames,
    shot_ends,
    ...(shots_unread.waiting || shots_unread.not_read ? { shots_unread } : {}),
    gaps,
    loudness_jumps,
    join_level_jump,
    adjacent_same_moment,
    ...(asks || kept_out.length ? { kept_out } : {}),
    ...(asks ? { lines_cut: checkLinesCut({ mediaActive, isOwner, canSeeSpeech, helpers, sceneNameOf }), laughs_cut: checkLaughsCut({ mediaActive, allAudio, ...beside, isOwner, canSeeSpeech, helpers, ctx, sceneNameOf }), asked_out: askedOutUses({ uses, project, store, reader, placeOf: (it) => rangeEntry(it, sceneNameOf) }), put_on: putOnItsClips({ uses, isOwner, helpers, ctx, sceneNameOf }), same_words: askSameWords({ uses, near: adjacent_same_moment, isOwner, helpers, ctx, clipOf, sceneNameOf }) } : {}),
    weak_drop_pick,
    song_fade_cut,
    song_mid_phrase_cut,
    clipped_before_payoff,
    outside_group_face,
    camera_clash,
    placeholder_done,
    mid_word_cut,
    unducked_music,
    song_joins,
    beat_sync,
    ...(fine.length ? { fine } : {}),
    version_pin: pinAt({ localS: 0, sceneId: targetSceneId }),
    line: ruleFindings.length
      ? `${ruleFindings.length} owner-rule finding${ruleFindings.length === 1 ? '' : 's'} (${measuredTotal} measured note${measuredTotal === 1 ? '' : 's'})${beatText}.`
      : `0 owner-rule findings (${measuredTotal} measured note${measuredTotal === 1 ? '' : 's'}; no standing rules broken)${beatText}.`,
  };
  // Every finding by its mark, for what he says of one: no part of what is read.
  Object.defineProperty(result, 'marked', { value: marked, enumerable: false });
  // The shots with words of which nothing says where their sound is cut, for the rule about it (word-cuts.mjs).
  Object.defineProperty(result, 'sound_unsaid', { value: soundUnsaid, enumerable: false });
  if (fullCacheSlot && fullCacheKey) {
    if (fullCacheSlot.entries.size >= 200) fullCacheSlot.entries.clear();
    fullCacheSlot.entries.set(fullCacheKey, result);
  }
  return result;
}

// Compact issue counts for agent brief (structured + markdown.brief), strictly filtered for holds and Class P.
// Memoized per log head hash and effective reader visibility/scope (same invalidation model as reasons.mjs).
const summaryCache = forgettable();
const SUMMARY_CACHE_MAX = 500;
export function continuitySummary(store, project, { scene = null, reader, allowedScenes = null } = {}) {
  if (!reader) throw new Error('continuityOf needs a reader');
  const head = store.head().hash;
  let m = summaryCache.get(store);
  if (!m || m.head !== head) summaryCache.set(store, (m = { head, entries: new Map() }));
  const isOwner = !!reader.owner;
  const scope = !isOwner && typeof reader.lane === 'string' ? scopeOf(store, reader.lane) : null;
  const scopeKey = scope ? `${scope.project}|${scope.scene ?? ''}|${scope.thread ?? ''}` : '';
  const visKey = isOwner ? 'O' : `${reader.seen?.(project, 'D') ? 1 : 0}${reader.seen?.(project, 'P') ? 1 : 0}${speechAllowed(reader, project, 'P') ? 1 : 0}|${heardKey()}`;
  const allowKey = allowedScenes ? [...allowedScenes].sort().join(',') : '*';
  const key = `${project}\n${scene ?? ''}\n${visKey}\n${scopeKey}\n${allowKey}`;
  const hit = m.entries.get(key);
  if (hit) return { ...hit, beat_sync: { ...hit.beat_sync } };
  const full = continuityOf(store, project, { scene, reader, allowedScenes });
  const out = {
    duplicate_footage: full.counts.duplicate_footage,
    flash_frames: full.counts.flash_frames,
    shot_ends: full.counts.shot_ends,
    gaps: full.counts.gaps,
    loudness_jumps: full.counts.loudness_jumps,
    adjacent_same_moment: full.counts.adjacent_same_moment,
    weak_drop_pick: full.counts.weak_drop_pick,
    song_fade_cut: full.counts.song_fade_cut,
    camera_clash: full.counts.camera_clash,
    placeholder_done: full.counts.placeholder_done,
    mid_word_cut: full.counts.mid_word_cut,
    unducked_music: full.counts.unducked_music,
    findings: full.counts.findings,
    beat_sync: {
      available: full.beat_sync.available,
      aligned: full.beat_sync.aligned,
      off_beat: full.beat_sync.off_beat,
      total: full.beat_sync.total,
      share: full.beat_sync.share,
    },
    total_issues: full.counts.total_issues,
    uri: `cut0://continuity/${project}${full.scene ? `/${full.scene}` : ''}`,
  };
  if (m.entries.size >= SUMMARY_CACHE_MAX) m.entries.clear();
  m.entries.set(key, out);
  return { ...out, beat_sync: { ...out.beat_sync } };
}

// Per-version findings lookup for story reads, sharing one project context and film across all
// versions in the project and memoized by log head hash + reader visibility.
const versionChecksCache = forgettable();
function dbReadStore(store) {
  return Object.assign(Object.create(store), {
    listObservations({ project, asset, name, run, latest = true, full = false, limit = 500 } = {}) {
      const where = ['project = ?'];
      const args = [project];
      if (asset !== undefined) { where.push('asset = ?'); args.push(asset); }
      if (name) { where.push('name = ?'); args.push(name); }
      if (run) { where.push('run = ?'); args.push(run); }
      const sql = latest && !run
        ? `SELECT o.* FROM observations o WHERE ${where.map((w) => `o.${w}`).join(' AND ')}
           AND CAST(substr(o.run, 2) AS INTEGER) = (SELECT max(CAST(substr(o2.run, 2) AS INTEGER)) FROM observations o2 WHERE o2.project = o.project AND o2.asset IS o.asset AND o2.name = o.name)
           ORDER BY o.event LIMIT ?`
        : `SELECT * FROM observations WHERE ${where.join(' AND ')} ORDER BY event LIMIT ?`;
      return store.db.prepare(sql).all(...args, limit).map((r) => ({
        id: r.id, time: r.time, project: r.project, run: r.run, extractor: r.extractor, name: r.name, class: r.class,
        about: r.asset ? { asset: r.asset, in: r.t_in, out: r.t_out, in_s: r.in_s, out_s: r.out_s } : null,
        derived_from: JSON.parse(r.derived_from),
        ...(full ? { value: JSON.parse(r.value) } : {}),
      }));
    },
  });
}
const BULK_CHECK_OBS = ['clip.shots', 'clip.marks', 'motion.ydif', 'loudness.momentary', 'segment.moment', 'meta.taken', 'speech.text', 'speech.voice', 'music.phrase', 'music.ending', 'music.entry', 'music.section', 'fcp.audio_fades', 'fcp.volume', 'fcp.marker', 'fcp.marker_text', 'fcp.placement', 'fcp.sequence'];
const storyChecksCache = forgettable();

// What was measured last of each clip, for the checks, kept until the next event.
const checkRows = forgettable();
export function* checkRowsSteps(store, project) {
  const head = store.head().hash; const had = checkRows.get(store.db)?.get(project); if (had?.head === head) return had;
  const latestByKey = new Map();
  const topRunByKey = new Map();
  const byRunKey = new Map();
  const bulk = BULK_CHECK_OBS.filter((n) => !n.startsWith('fcp.')); let n = 0;
  const rows = store.db.prepare(
    `SELECT id, time, project, run, extractor, name, class, asset, t_in, t_out, in_s, out_s, derived_from, value
     FROM observations WHERE project = ? AND name IN (${bulk.map(() => '?').join(', ')}) AND asset IS NOT NULL ORDER BY event DESC`,
  ).all(project, ...bulk); yield;
  for (const r of rows) {
    if (++n % 1000 === 0) yield;
    const obj = checkRow(r);
    const rk = `${r.asset}\u0000${r.run}\u0000${r.name}`;
    let rArr = byRunKey.get(rk);
    if (!rArr) { rArr = []; byRunKey.set(rk, rArr); }
    rArr.push(obj);

    const lk = `${r.asset}\u0000${r.name}`;
    const rn = Number(String(r.run).slice(1));
    const cur = topRunByKey.get(lk);
    if (cur === undefined) topRunByKey.set(lk, rn);
    else if (rn !== cur) continue;
    let lArr = latestByKey.get(lk);
    if (!lArr) { lArr = []; latestByKey.set(lk, lArr); }
    lArr.push(obj);
  }
  for (const arr of latestByKey.values()) arr.reverse();
  for (const arr of byRunKey.values()) arr.reverse();
  const out = { head, latestByKey, byRunKey }; if (!checkRows.has(store.db)) checkRows.set(store.db, new Map()); checkRows.get(store.db).set(project, out); return out;
}
const checkRow = (r) => ({
  id: r.id, time: r.time, project: r.project, run: r.run, extractor: r.extractor, name: r.name, class: r.class,
  about: { asset: r.asset, in: r.t_in, out: r.t_out, in_s: r.in_s, out_s: r.out_s },
  derived_from: JSON.parse(r.derived_from),
  value: JSON.parse(r.value),
});

// Build a shared, constant-query per-version checker for storyOf() so checking 60 versions runs
// the exact same number of SQL statements and asset lookups as checking 6 versions, and repeated
// story reads at the same log head reuse the cached checker with zero extra reads.
export function createStoryChecks(rawStore, readStore, project, { reader = OWNER_READER, film, branches = [] } = {}) {
  const isOwner = !!reader.owner;
  const head = rawStore.head().hash;
  const visKey = isOwner ? 'O' : `${reader.seen?.(project, 'D') ? 1 : 0}${reader.seen?.(project, 'P') ? 1 : 0}${speechAllowed(reader, project, 'P') ? 1 : 0}|${reader.lane ?? ''}|${heardKey()}`;
  const cacheKey = `${project}\n${visKey}`;
  let byHead = storyChecksCache.get(rawStore);
  if (!byHead || byHead.head !== head) storyChecksCache.set(rawStore, (byHead = { head, entries: new Map() }));
  if (byHead.entries.has(cacheKey)) return byHead.entries.get(cacheKey);

  const scope = !isOwner && typeof reader.lane === 'string' ? scopeOf(readStore, reader.lane) : null;
  const branchById = new Map(branches.map((b) => [b.id, b]));
  const exportsList = readStore.listExports(project);
  const exportsById = new Map(exportsList.map((e) => [e.id, e]));

  // One bulk query for all observation kinds consulted by per-version checks, except what reads of a Final
  // Cut library found: those repeat all of it, so one read of one timeline is looked up when it is asked for.
  const steps = checkRowsSteps(readStore, project); let step; do step = steps.next(); while (!step.done); const { latestByKey, byRunKey } = step.value;
  const { db } = readStore;
  const newestRun = newestRuns(db);
  const read = rowsByRun(db);
  const libraryRows = db.prepare(`SELECT * FROM ${read.from} WHERE ${read.stays} AND run = ? AND asset = ? AND project = ? ORDER BY event`);
  const libraryReads = new Map();
  const ofLibrary = (asset, name, run) => {
    const at = run ?? newestRun(project, asset, name);
    if (!at || !BULK_CHECK_OBS.includes(name)) return [];
    const k = `${asset}\u0000${at}`;
    if (!libraryReads.has(k)) {
      const found = new Map();
      for (const r of libraryRows.iterate(at, asset, project)) {
        if (!BULK_CHECK_OBS.includes(r.name)) continue;
        if (!found.has(r.name)) found.set(r.name, []);
        found.get(r.name).push(checkRow(r));
      }
      libraryReads.set(k, found);
    }
    return libraryReads.get(k).get(name) ?? [];
  };

  const bulkStore = Object.assign(Object.create(readStore), {
    needProject: () => {},
    getBranch: (id) => branchById.get(id) ?? null,
    listBranches: () => branches,
    getExport: (id) => exportsById.get(id) ?? null,
    listExports: () => exportsList,
    listObservations({ asset, name, run, latest = true } = {}) {
      if (!asset || !name) return [];
      if (name.startsWith('fcp.')) return ofLibrary(asset, name, run);
      if (run) return byRunKey.get(`${asset}\u0000${run}\u0000${name}`) ?? [];
      if (latest) return latestByKey.get(`${asset}\u0000${name}`) ?? [];
      return latestByKey.get(`${asset}\u0000${name}`) ?? [];
    },
  });

  const bulkFilm = { ...film, fc: finalCut(bulkStore, project) };
  const ctx = createProjectContext(bulkStore, project, reader);
  const helpers = createCheckHelpers(bulkStore, project, ctx, reader);
  const guidanceByAsset = activeGuidanceFactsByAsset(readStore.db, project, {
    canSee: (cls) => isOwner || (cls !== 'N' && (cls === 'D' ? reader.seen?.(project, 'D') !== false : !!reader.seen?.(project, 'P'))),
    isHeld: (assetId, fa, fb) => ctx.mergedHoldOf(assetId) === true || (!isOwner && Array.isArray(ctx.mergedHoldOf(assetId)) && overlaps(fa, fb, ctx.mergedHoldOf(assetId))),
    includeCrossProject: true,
  });
  const visionFacesEnabled = readStore.settingOf(project, 'vision.faces') === true;
  const faceClusters = peopleOf(rawStore, project).seenBy(reader);
  const parts = filmParts(ctx, bulkFilm, { scenes: scope ? scope.scenes : null });
  const copies = copyIndexOf(rawStore, project).canonicalOf;
  const preloaded = { ctx, film: bulkFilm, helpers, scope, parts, copies, guidanceByAsset, visionFacesEnabled, faceClusters };
  const memo = new Map();
  const checker = {
    forVersion(versionRef) {
      if (!versionRef) return null;
      if (memo.has(versionRef)) return memo.get(versionRef);
      let out;
      try {
        const res = continuityOf(bulkStore, project, { version: versionRef, reader, preloaded });
        out = {
          count: res.findings.length,
          fails: res.findings.length,
          findings: res.findings,
          measured_notes: {
            count: res.counts.measured_notes ?? 0,
            counts: res.measured_counts ?? {},
            suggestions: res.suggestions ?? [],
          },
        };
      } catch {
        out = { count: 0, fails: 0, findings: [], measured_notes: { count: 0, counts: {}, suggestions: [] } };
      }
      memo.set(versionRef, out);
      return out;
    },
  };
  if (byHead.entries.size >= SUMMARY_CACHE_MAX) byHead.entries.clear();
  byHead.entries.set(cacheKey, checker);
  return checker;
}

export function versionChecksFor(store, project, versionRef, reader = OWNER_READER) {
  if (!versionRef) return null;
  const head = store.head().hash;
  let m = versionChecksCache.get(store);
  if (!m || m.head !== head) versionChecksCache.set(store, (m = { head, entries: new Map(), readStore: dbReadStore(store) }));
  const isOwner = !!reader.owner;
  const visKey = isOwner ? 'O' : `${reader.seen?.(project, 'D') ? 1 : 0}${reader.seen?.(project, 'P') ? 1 : 0}${speechAllowed(reader, project, 'P') ? 1 : 0}|${reader.lane ?? ''}|${heardKey()}`;
  const key = `${project}\n${versionRef}\n${visKey}`;
  if (m.entries.has(key)) return m.entries.get(key);
  let out = null;
  try {
    const res = continuityOf(m.readStore, project, { version: versionRef, reader });
    out = {
      count: res.findings.length,
      fails: res.findings.length,
      findings: res.findings,
      measured_notes: {
        count: res.counts.measured_notes ?? 0,
        counts: res.measured_counts ?? {},
        suggestions: res.suggestions ?? [],
      },
    };
  } catch {
    out = { count: 0, fails: 0, findings: [], measured_notes: { count: 0, counts: {}, suggestions: [] } };
  }
  if (m.entries.size >= SUMMARY_CACHE_MAX) m.entries.clear();
  m.entries.set(key, out);
  return out;
}

// Owner board route handler: GET /api/board/continuity?project=<id>[&scene=<id>][&version=<ref>][&loudness_lu=<n>]
export function createContinuity({ store }) {
  return {
    route(p, q) {
      if (p !== '/api/board/continuity') return undefined;
      const scene = q.get('scene');
      const version = q.get('version');
      const loudnessLu = q.has('loudness_lu') ? checkLoudnessThreshold(q.get('loudness_lu'), 'loudness_lu') : DEFAULT_LOUDNESS_LU;
      return continuityOf(store, q.get('project'), { scene, version, loudnessLu, reader: OWNER_READER });
    },
  };
}
