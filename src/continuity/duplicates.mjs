// Duplicate footage reuse, adjacent same-moment clips, and placeholders left in done/exported parts.
import { PRIVATE } from '../graph.mjs';
import { round6 } from '../records.mjs';
import { seconds } from '../time.mjs';
import { qmin, qmax } from '../compare.mjs';
import { MAX_DUPLICATE_PAIRS, PLACEHOLDER_RE, rangeEntry } from './context.mjs';

export function checkDuplicateFootage({ allItems, otherFilmItems, isOwner, ctx, sceneNameOf, targetSceneId, targetVersion, findings }) {
  const byAsset = new Map();
  const addDupCandidate = (it, inTarget) => {
    if (it.kind === 'gap' || it.kind === 'transition' || it.enabled === false) return;
    if (!it.asset || it.sourceIn === null || it.sourceOut === null) return;
    if (it.sourceOut.cmp(it.sourceIn) <= 0) return;
    if (!isOwner && it.held) return;
    let arr = byAsset.get(it.asset);
    if (!arr) { arr = []; byAsset.set(it.asset, arr); }
    arr.push({ ...it, _inTarget: inTarget });
  };
  for (const it of allItems) addDupCandidate(it, true);
  for (const it of otherFilmItems) addDupCandidate(it, false);

  const duplicate_footage = [];
  for (const [asset, list] of byAsset) {
    if (list.length < 2) continue;
    list.sort((a, b) => a.sourceIn.cmp(b.sourceIn) || a.at.cmp(b.at));
    for (let i = 0; i < list.length && duplicate_footage.length < MAX_DUPLICATE_PAIRS; i++) {
      const a = list[i];
      for (let j = i + 1; j < list.length && duplicate_footage.length < MAX_DUPLICATE_PAIRS; j++) {
        const b = list[j];
        if (b.sourceIn.cmp(a.sourceOut) >= 0) break;
        if (!a._inTarget && !b._inTarget) continue;
        const ovIn = qmax(a.sourceIn, b.sourceIn);
        const ovOut = qmin(a.sourceOut, b.sourceOut);
        if (ovOut.cmp(ovIn) <= 0) continue;
        if (!isOwner && (a.held || b.held || ctx.isAssetRangeHeld(asset, ovIn, ovOut))) continue;
        const [first, second] = a.at.cmp(b.at) <= 0 ? [a, b] : [b, a];
        const ovDur = ovOut.sub(ovIn);
        const dup = {
          asset,
          overlap: {
            in: ovIn.toString(),
            out: ovOut.toString(),
            in_s: round6(ovIn.toNumber()),
            out_s: round6(ovOut.toNumber()),
            duration: ovDur.toString(),
            duration_s: round6(ovDur.toNumber()),
          },
          same_scene: first.scene === second.scene,
          scenes: [first.scene, second.scene],
          occurrences: [first, second].map((c) => ({
            scene: c.scene,
            scene_name: sceneNameOf(c.scene),
            film_in: c.at.toString(),
            film_out: c.end.toString(),
            film_in_s: round6(c.at.toNumber()),
            film_out_s: round6(c.end.toNumber()),
            source_in: c.sourceIn.toString(),
            source_out: c.sourceOut.toString(),
            source_in_s: round6(c.sourceIn.toNumber()),
            source_out_s: round6(c.sourceOut.toNumber()),
            ...(c.item ? { item: c.item } : {}),
          })),
        };
        duplicate_footage.push(dup);
        findings.push({
          check: 'duplicate_footage',
          alias: 'clip_used_twice',
          severity: 'error',
          message: `Source range ${dup.overlap.in_s}-${dup.overlap.out_s} s of ${asset} is used twice${dup.same_scene ? ' in the same scene' : ' across scenes'}.`,
          scene: targetSceneId ?? first.scene,
          version: targetVersion,
          at_s: round6(first.at.toNumber()),
          ranges: [rangeEntry(first, sceneNameOf), rangeEntry(second, sceneNameOf)],
          detail: { asset, overlap: dup.overlap, same_scene: dup.same_scene, alias: 'clip_used_twice' },
        });
      }
    }
  }
  duplicate_footage.sort((a, b) => a.occurrences[0].film_in_s - b.occurrences[0].film_in_s || a.occurrences[1].film_in_s - b.occurrences[1].film_in_s);
  return duplicate_footage;
}

export function checkAdjacentSameMoment({ mediaActive, isOwner, reader, project, helpers, ctx, sceneNameOf, targetVersion, findings }) {
  const adjacent_same_moment = [];
  for (let i = 0; i + 1 < mediaActive.length; i++) {
    const prev = mediaActive[i];
    const next = mediaActive[i + 1];
    if (!isOwner && (prev.held || next.held)) continue;
    const gapBetween = next.at.sub(prev.end).toNumber();
    if (gapBetween > 1.0) continue;
    if (!prev.asset || !next.asset) continue;

    let why = null;
    if (prev.asset === next.asset && prev.sourceIn !== null && prev.sourceOut !== null && next.sourceIn !== null && next.sourceOut !== null) {
      const a0 = prev.sourceIn.toNumber();
      const a1 = prev.sourceOut.toNumber();
      const b0 = next.sourceIn.toNumber();
      const b1 = next.sourceOut.toNumber();
      const overlapsSrc = a0 < b1 - 1e-6 && b0 < a1 - 1e-6;
      const contiguous = Math.abs(b0 - a1) <= 0.05;
      if (overlapsSrc) {
        why = 'overlapping source range shown back to back';
      } else if (!contiguous) {
        const segs = helpers.latestAssetObs(prev.asset, 'segment.moment');
        const sharedSeg = segs.find((o) => {
          const s0 = o.about?.in_s;
          const s1 = o.about?.out_s;
          return s0 !== null && s1 !== null && a0 < s1 && a1 > s0 && b0 < s1 && b1 > s0;
        });
        if (sharedSeg) why = 'both clips come from the same detected moment';
        else if (b0 < a1 && a0 - b1 <= 2.0) why = 'repeated take from within 2 s of the same clip';
      }
    } else if (prev.asset !== next.asset) {
      const t1 = helpers.latestAssetObs(prev.asset, 'meta.taken')[0]?.value?.time ?? ctx.assetOf(prev.asset)?.taken ?? null;
      const t2 = helpers.latestAssetObs(next.asset, 'meta.taken')[0]?.value?.time ?? ctx.assetOf(next.asset)?.taken ?? null;
      const ms1 = t1 ? Date.parse(t1) : NaN;
      const ms2 = t2 ? Date.parse(t2) : NaN;
      if (Number.isFinite(ms1) && Number.isFinite(ms2) && Math.abs(ms1 - ms2) <= 3000) {
        if (isOwner || reader.seen(project, 'P')) {
          const wordsOf = (it) => {
            const sIn = it.sourceIn?.toNumber() ?? 0;
            const sOut = it.sourceOut?.toNumber() ?? it.duration.toNumber();
            const lines = helpers.latestAssetObs(it.asset, 'speech.text')
              .filter((o) => o.about?.in_s !== null && o.about.in_s < sOut && (o.about.out_s ?? o.about.in_s) > sIn)
              .map((o) => String(o.text ?? o.value?.text ?? '').toLowerCase());
            return new Set(lines.join(' ').split(/[^a-z0-9]+/).filter((w) => w.length >= 4));
          };
          const w1 = wordsOf(prev);
          const w2 = wordsOf(next);
          let shared = 0;
          for (const w of w1) if (w2.has(w)) shared++;
          if (shared >= 2) why = 'adjacent clips from the same moment (matching speech within 3 s)';
        }
      }
    }

    if (why) {
      const entry = {
        scene: next.scene,
        scene_name: sceneNameOf(next.scene),
        film_at_s: round6(next.at.toNumber()),
        reason: why,
        clips: [rangeEntry(prev, sceneNameOf), rangeEntry(next, sceneNameOf)],
      };
      adjacent_same_moment.push(entry);
      findings.push({
        check: 'adjacent_same_moment',
        severity: 'warning',
        message: `Adjacent clips at ${entry.film_at_s} s repeat the same moment (${why}).`,
        scene: next.scene,
        version: targetVersion,
        ranges: entry.clips,
        detail: { reason: why },
      });
    }
  }
  return adjacent_same_moment;
}

export function checkPlaceholderDone({ checkedVersions, version, allItems, isOwner, reader, project, helpers, sceneNameOf, rangeStart, rangeEnd, findings }) {
  const placeholder_done = [];
  for (const cv of checkedVersions) {
    const markedDone = cv.branch?.state === 'done';
    const doneOrExported = markedDone || cv.isExport;
    if (!doneOrExported) continue;
    const statusLabel = markedDone && cv.isExport ? 'done and exported' : markedDone ? 'marked done' : 'exported';
    const sceneItems = version ? allItems : allItems.filter((it) => it.scene === cv.scene);

    // (a) Primary-storyline gaps
    for (const it of sceneItems) {
      if (it.enabled === false || (!isOwner && it.held)) continue;
      if (it.kind === 'gap') {
        const entry = {
          scene: cv.scene,
          scene_name: sceneNameOf(cv.scene),
          version: cv.version,
          status: statusLabel,
          placeholder_kind: 'gap',
          reason: `gap of ${round6(it.duration.toNumber())} s in a cut ${statusLabel}`,
          range: rangeEntry(it, sceneNameOf),
        };
        placeholder_done.push(entry);
        findings.push({
          check: 'placeholder_done',
          severity: 'error',
          message: `Placeholder gap (${round6(it.duration.toNumber())} s) at ${entry.range.film_in_s} s in a part ${statusLabel}.`,
          scene: cv.scene,
          version: cv.version,
          ranges: [entry.range],
          detail: { placeholder_kind: 'gap', status: statusLabel },
        });
      } else if (it.kind === 'generator' || it.kind === 'title') {
        const entry = {
          scene: cv.scene,
          scene_name: sceneNameOf(cv.scene),
          version: cv.version,
          status: statusLabel,
          placeholder_kind: 'stand-in',
          reason: `${it.kind} stand-in on the primary storyline in a cut ${statusLabel}`,
          range: rangeEntry(it, sceneNameOf),
        };
        placeholder_done.push(entry);
        findings.push({
          check: 'placeholder_done',
          severity: 'error',
          message: `Stand-in ${it.kind} at ${entry.range.film_in_s} s in a part ${statusLabel}.`,
          scene: cv.scene,
          version: cv.version,
          ranges: [entry.range],
          detail: { placeholder_kind: 'stand-in', kind: it.kind, status: statusLabel },
        });
      }
    }

    // (b) Todo / placeholder markers on the sequence
    const seenMarkers = new Set();
    for (const sq of cv.seqs) {
      const markers = helpers.seqObs(sq.sequence, sq.run, 'fcp.marker');
      const markerTexts = (isOwner || reader.seen(project, 'P')) ? helpers.seqObs(sq.sequence, sq.run, 'fcp.marker_text') : [];
      const textByMarker = new Map();
      for (const mt of markerTexts) {
        if (mt.value?.marker) textByMarker.set(mt.value.marker, String(mt.value.text ?? mt.text ?? ''));
      }
      for (const mk of markers) {
        const mid = mk.value?.marker ?? mk.id;
        if (seenMarkers.has(`${sq.sequence}\0${mid}`)) continue;
        const text = mk.value?.marker ? (textByMarker.get(mk.value.marker) ?? '') : '';
        const isTodo = String(mk.value?.kind ?? '').toLowerCase() === 'todo';
        const isPlaceholderText = text && PLACEHOLDER_RE.test(text);
        if (!isTodo && !isPlaceholderText) continue;
        seenMarkers.add(`${sq.sequence}\0${mid}`);
        const inS = mk.about?.in ? round6(sq.shiftQ.add(seconds(mk.about.in)).toNumber()) : 0;
        const outS = mk.about?.out ? round6(sq.shiftQ.add(seconds(mk.about.out)).toNumber()) : inS;
        const range = { sequence: sq.sequence, scene: cv.scene, scene_name: sceneNameOf(cv.scene), film_in_s: inS, film_out_s: outS };
        const reason = isTodo ? 'incomplete todo marker' : 'placeholder marker';
        const entry = {
          scene: cv.scene,
          scene_name: sceneNameOf(cv.scene),
          version: cv.version,
          status: statusLabel,
          placeholder_kind: 'marker',
          reason,
          ...(isOwner || reader.seen(project, 'P') ? { text: text || null } : {}),
          range,
        };
        placeholder_done.push(entry);
        findings.push({
          check: 'placeholder_done',
          severity: 'error',
          message: `Placeholder marker at ${inS} s in a part ${statusLabel}.`,
          scene: cv.scene,
          version: cv.version,
          ranges: [range],
          detail: { placeholder_kind: 'marker', status: statusLabel, reason },
        });
      }
    }

    // (c) Unresolved branch.held note still present while marked done or exported
    if (cv.branch?.held) {
      const heldCls = cv.branch.held_class ?? 'P';
      const canSeeHeld = isOwner || reader.seen(project, heldCls);
      const entry = {
        scene: cv.scene,
        scene_name: sceneNameOf(cv.scene),
        version: cv.version,
        status: statusLabel,
        placeholder_kind: 'held-note',
        reason: canSeeHeld ? `held on: ${cv.branch.held}` : 'held on unresolved placeholder',
        range: { scene: cv.scene, scene_name: sceneNameOf(cv.scene), film_in_s: round6(rangeStart.toNumber()), film_out_s: round6(rangeEnd.toNumber()) },
      };
      placeholder_done.push(entry);
      findings.push({
        check: 'placeholder_done',
        severity: 'error',
        message: `Part ${statusLabel} still carries an open held note.`,
        scene: cv.scene,
        version: cv.version,
        ranges: [entry.range],
        detail: { placeholder_kind: 'held-note', status: statusLabel, held: canSeeHeld ? cv.branch.held : PRIVATE },
      });
    }
  }
  return placeholder_done;
}
