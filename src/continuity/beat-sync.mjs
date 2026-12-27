// Beat alignment summary, weak drop picks, quick song fade cuts, mid-phrase song cuts, and song_joins report.
import { round6 } from '../records.mjs';
import { ZERO } from '../scene-tree.mjs';
import { seconds } from '../time.mjs';
import { clipLoudness, collectTimelineBeats, nearestTime, beatTolerance, round2 } from '../compare.mjs';
import { SPLIT_BRIDGE_MIN_S, rangeEntry } from './context.mjs';

export function checkBeatSync({ ctx, allAudio, allSongs, rangeStart, rangeEnd, activeItems, isOwner, timelineRate, sceneNameOf }) {
  const trackBeats = collectTimelineBeats(ctx, allAudio, allSongs, rangeStart, rangeEnd);
  let beat_sync;
  if (!trackBeats.available) {
    beat_sync = {
      available: false,
      aligned: 0,
      downbeat_aligned: 0,
      off_beat: 0,
      total: 0,
      share: null,
      tolerance_frames: 2,
      aligned_cuts: [],
      off_beat_cuts: [],
    };
  } else {
    const cuts = [];
    const seenCut = new Set();
    for (let i = 0; i + 1 < activeItems.length; i++) {
      const prev = activeItems[i];
      const next = activeItems[i + 1];
      if (!prev.end.eq(next.at)) continue;
      if (!isOwner && (prev.held || next.held)) continue;
      const edge = next.at;
      if (edge.cmp(rangeStart) <= 0 || edge.cmp(rangeEnd) >= 0) continue;
      const k = edge.toString();
      if (seenCut.has(k)) continue;
      seenCut.add(k);
      cuts.push({
        edge,
        scene: next.scene,
        rate: next.rate ?? prev.rate ?? timelineRate,
        from_asset: prev.asset ?? prev.libAsset ?? null,
        to_asset: next.asset ?? next.libAsset ?? null,
        to_source_in_s: next.sourceIn !== null && next.sourceIn !== undefined ? round6(next.sourceIn.toNumber()) : null,
      });
    }
    let aligned = 0;
    let downbeatAligned = 0;
    const aligned_cuts = [];
    const off_beat_cuts = [];
    for (const c of cuts) {
      const t = c.edge.toNumber();
      const tol = beatTolerance(c.rate).toNumber() + 1e-6;
      const nb = nearestTime(trackBeats.beats, t);
      const offsetS = nb !== null ? round6(t - nb) : null;
      const offsetFrames = nb !== null && c.rate ? round2((t - nb) * c.rate.toNumber()) : null;
      if (nb !== null && Math.abs(t - nb) <= tol) {
        aligned++;
        const nd = nearestTime(trackBeats.downbeats, t);
        const isDownbeat = nd !== null && Math.abs(t - nd) <= tol;
        if (isDownbeat) downbeatAligned++;
        aligned_cuts.push({
          scene: c.scene,
          scene_name: sceneNameOf(c.scene),
          film_at: c.edge.toString(),
          film_at_s: round6(t),
          nearest_beat_s: round6(nb),
          offset_s: offsetS,
          offset_frames: offsetFrames,
          is_downbeat: isDownbeat,
          ...(c.from_asset ? { from_asset: c.from_asset } : {}),
          ...(c.to_asset ? { to_asset: c.to_asset } : {}),
          ...(c.to_source_in_s !== null ? { to_source_in_s: c.to_source_in_s } : {}),
        });
      } else {
        off_beat_cuts.push({
          scene: c.scene,
          scene_name: sceneNameOf(c.scene),
          film_at: c.edge.toString(),
          film_at_s: round6(t),
          nearest_beat_s: nb !== null ? round6(nb) : null,
          offset_s: offsetS,
          offset_frames: offsetFrames,
          ...(c.from_asset ? { from_asset: c.from_asset } : {}),
          ...(c.to_asset ? { to_asset: c.to_asset } : {}),
          ...(c.to_source_in_s !== null ? { to_source_in_s: c.to_source_in_s } : {}),
        });
      }
    }
    const total = cuts.length;
    beat_sync = {
      available: true,
      aligned,
      downbeat_aligned: downbeatAligned,
      off_beat: off_beat_cuts.length,
      total,
      share: total > 0 ? round6(aligned / total) : null,
      tolerance_frames: 2,
      aligned_cuts,
      off_beat_cuts,
    };
  }
  return beat_sync;
}

export function checkWeakDropPick({ allAudio, allSongs, activeItems, isOwner, helpers, ctx, sceneNameOf, targetVersion, findings }) {
  const weak_drop_pick = [];
  const songMarkTimes = [];
  const checkSongTrackMarks = (songAsset, filmInQ, filmOutQ, srcInQ, srcOutQ, heldTrack) => {
    if (!songAsset || (!isOwner && heldTrack)) return;
    const marks = helpers.songMarksOf(songAsset);
    const sIn = srcInQ.toNumber();
    const sOut = srcOutQ.toNumber();
    for (const mk of marks) {
      if (mk.t < sIn - 1e-6 || mk.t > sOut + 1e-6) continue;
      const filmT = round6(filmInQ.toNumber() + (mk.t - sIn));
      if (filmT < filmInQ.toNumber() - 1e-6 || filmT > filmOutQ.toNumber() + 1e-6) continue;
      songMarkTimes.push(filmT);
      // Find primary shot playing at filmT (or starting right at filmT within 0.25 s).
      const shot = activeItems.find((it) => it.at.toNumber() <= filmT + 0.05 && it.end.toNumber() > filmT)
        ?? activeItems.find((it) => Math.abs(it.at.toNumber() - filmT) <= 0.25);
      if (!shot) continue;
      if (!isOwner && shot.held) continue;
      const energy = helpers.shotEnergy(shot);
      if (energy.low) {
        const entry = {
          scene: shot.scene,
          scene_name: sceneNameOf(shot.scene),
          song: songAsset,
          mark_kind: mk.kind,
          film_at_s: filmT,
          song_at_s: round6(mk.t),
          motion: energy.motion,
          loudness: energy.loudness,
          reason: energy.reason,
          shot: rangeEntry(shot, sceneNameOf),
        };
        weak_drop_pick.push(entry);
        findings.push({
          check: 'weak_drop_pick',
          severity: 'warning',
          message: `Song ${mk.kind} at ${filmT} s lands on a low-energy shot (${energy.reason}).`,
          scene: shot.scene,
          version: targetVersion,
          ranges: [entry.shot],
          detail: { song: songAsset, mark_kind: mk.kind, film_at_s: filmT, motion: energy.motion, loudness: energy.loudness },
        });
      }
    }
  };
  for (const tr of allAudio) {
    if (!helpers.isMusicTrack(tr)) continue;
    const sIn = tr.sourceIn ?? ZERO;
    const sOut = tr.sourceOut ?? sIn.add(tr.end.sub(tr.at));
    checkSongTrackMarks(tr.asset ?? tr.libAsset, tr.at, tr.end, sIn, sOut, tr.held);
  }
  for (const sg of allSongs) {
    const sIn = sg.songIn ?? ZERO;
    const sOut = sIn.add(sg.filmOut.sub(sg.filmIn));
    checkSongTrackMarks(sg.asset, sg.filmIn, sg.filmOut, sIn, sOut, ctx.isAssetRangeHeld(sg.asset, sIn, sOut));
  }
  return { weak_drop_pick, songMarkTimes };
}

export function checkSongFadeCut({ allAudio, activeItems, isOwner, helpers, targetSceneId, sceneNameOf, targetVersion, findings }) {
  const song_fade_cut = [];
  const musicTracks = allAudio
    .filter((tr) => helpers.isMusicTrack(tr) && (isOwner || !tr.held))
    .sort((a, b) => a.at.cmp(b.at) || a.end.cmp(b.end));
  const fadesForTrack = (tr) => {
    if (!tr.sequence || !tr.run || !tr.item) return null;
    const obs = helpers.seqObs(tr.sequence, tr.run, 'fcp.audio_fades');
    const baseItem = String(tr.item).split('/').at(-1);
    return obs.find((o) => o.value?.item === tr.item || o.value?.item === baseItem)?.value ?? null;
  };
  for (let i = 0; i + 1 < musicTracks.length; i++) {
    const a = musicTracks[i];
    const b = musicTracks[i + 1];
    const assetA = a.asset ?? a.libAsset;
    const assetB = b.asset ?? b.libAsset;
    if (!assetA || !assetB || assetA === assetB) continue;
    const gapS = round6(b.at.sub(a.end).toNumber());
    if (gapS < -0.5 || gapS > 3.0) continue;
    const fa = fadesForTrack(a);
    const fb = fadesForTrack(b);
    const fadeOut = typeof fa?.fadeOutOffset === 'number' ? fa.fadeOutOffset : 0;
    const fadeIn = typeof fb?.fadeInOffset === 'number' ? fb.fadeInOffset : 0;
    if (fadeOut > 0 && fadeOut <= 3.5 && fadeIn > 0 && fadeIn <= 3.5) {
      const entry = {
        scene: targetSceneId ?? activeItems.find((it) => it.at.cmp(a.end) <= 0 && it.end.cmp(a.end) >= 0)?.scene ?? null,
        film_at_s: round6(a.end.toNumber()),
        from_song: assetA,
        to_song: assetB,
        fade_out_s: round6(fadeOut),
        fade_in_s: round6(fadeIn),
        gap_s: gapS,
        tracks: [rangeEntry(a, sceneNameOf), rangeEntry(b, sceneNameOf)],
      };
      song_fade_cut.push(entry);
      findings.push({
        check: 'song_fade_cut',
        severity: 'warning',
        message: `Song change at ${entry.film_at_s} s uses a quick fade-out (${entry.fade_out_s} s) then fade-in (${entry.fade_in_s} s).`,
        scene: entry.scene,
        version: targetVersion,
        ranges: entry.tracks,
        detail: { from_song: assetA, to_song: assetB, fade_out_s: entry.fade_out_s, fade_in_s: entry.fade_in_s, gap_s: gapS },
      });
    }
  }
  return { song_fade_cut, musicTracks };
}

// Whether a song goes on at the same place of its bar where it is joined to itself, as `cut0 kit song` joins it: then no phrase is broken off there.
function barGoesOn(a, b, downbeats) {
  if (!a || !b || a.asset !== b.asset || Math.abs(b.filmInS - a.filmOutS) > 0.25 || downbeats.length < 2) return false;
  const inBar = (t) => { const k = Math.min(downbeats.length - 2, Math.max(0, downbeats.findLastIndex((d) => d <= t))); return (t - downbeats[k]) / (downbeats[k + 1] - downbeats[k]); };
  const bar = downbeats[1] - downbeats[0]; const off = inBar(a.songOutS) - inBar(b.songInS + a.filmOutS - b.filmInS); return Math.abs(off - Math.round(off)) * bar <= 0.08;
}

export function checkSongMidPhraseCut({ musicSegments, helpers, ctx, pinAt, sceneNameOf, targetVersion, findings }) {
  const song_mid_phrase_cut = [];
  const PHRASE_TOL_S = 0.35;
  const segLoudness = (seg, edge) => {
    const fakeClip = {
      asset: seg.asset,
      libAsset: seg.track?.libAsset ?? null,
      sourceIn: seconds(seg.songInS),
      sourceOut: seconds(seg.songOutS),
      held: seg.track?.held ?? false,
      retimed: seg.track?.retimed ?? false,
    };
    const raw = clipLoudness(ctx, fakeClip, edge);
    if (raw === null) return null;
    const dur = Math.max(0.1, seg.filmOutS - seg.filmInS);
    const relA = edge === 'in' ? 0 : Math.max(0, dur - 1);
    const relB = edge === 'in' ? Math.min(dur, 1) : dur;
    const gain = seg.track ? helpers.trackVolumeDb(seg.track, relA, relB) : 0;
    return round2(raw + gain);
  };

  for (let i = 0; i < musicSegments.length; i++) {
    const seg = musicSegments[i];
    const prevSeg = i > 0 ? musicSegments[i - 1] : null;
    const nextSeg = i + 1 < musicSegments.length ? musicSegments[i + 1] : null;
    const struct = helpers.songStructureOf(seg.asset);
    const marks = helpers.songMarksOf(seg.asset);
    const songDur = Number(ctx.assetOf(seg.asset)?.duration) || 0;
    const hasCrossfadeIn = !!(prevSeg && prevSeg.filmOutS > seg.filmInS + 0.25);
    const hasCrossfadeOut = !!(nextSeg && nextSeg.filmInS < seg.filmOutS - 0.25);

    if (struct.phrases.length) {
      // Entry mid-phrase check.
      const inPhrase = struct.phrases.find((p) => seg.songInS > p.in_s + PHRASE_TOL_S && seg.songInS < p.out_s - PHRASE_TOL_S);
      if (inPhrase && !hasCrossfadeIn && !barGoesOn(prevSeg, seg, struct.downbeats)) {
        const atEntry = struct.entries.some((e) => Math.abs(e.in_s - seg.songInS) <= PHRASE_TOL_S);
        const atDropOrLift = marks.some((m) => (m.kind === 'drop' || m.kind === 'lift') && Math.abs(m.t - seg.songInS) <= PHRASE_TOL_S);
        if (!atEntry && !atDropOrLift) {
          const pin = pinAt({ localS: seg.filmInS, song: { asset: seg.asset, song_s: seg.songInS } });
          const entry = {
            scene: pin.part?.id ?? null,
            scene_name: pin.part?.name ?? null,
            edge: 'entry',
            song: seg.asset,
            film_at_s: seg.filmInS,
            song_at_s: seg.songInS,
            phrase: { n: inPhrase.n ?? null, in_s: inPhrase.in_s, out_s: inPhrase.out_s, bars: inPhrase.bars ?? null },
            pin,
          };
          song_mid_phrase_cut.push(entry);
          findings.push({
            check: 'song_mid_phrase_cut',
            severity: 'warning',
            message: `Music ${seg.asset} enters mid-phrase at ${seg.songInS} s (inside phrase ${inPhrase.in_s}-${inPhrase.out_s} s).`,
            scene: pin.part?.id ?? null,
            version: targetVersion,
            at_s: seg.filmInS,
            pin,
            ...(seg.track ? { ranges: [rangeEntry(seg.track, sceneNameOf)] } : {}),
            detail: { edge: 'entry', song: seg.asset, song_at_s: seg.songInS, phrase: entry.phrase },
          });
        }
      }
      // Exit mid-phrase check.
      const outPhrase = struct.phrases.find((p) => seg.songOutS > p.in_s + PHRASE_TOL_S && seg.songOutS < p.out_s - PHRASE_TOL_S);
      if (outPhrase && !hasCrossfadeOut && !barGoesOn(seg, nextSeg, struct.downbeats)) {
        const atEnding = struct.endings.some((e) => seg.songOutS >= e.in_s - PHRASE_TOL_S && seg.songOutS <= e.out_s + PHRASE_TOL_S);
        const nearSongEnd = songDur > 0 && seg.songOutS >= songDur - 0.45;
        if (!atEnding && !nearSongEnd) {
          const pin = pinAt({ localS: seg.filmOutS, song: { asset: seg.asset, song_s: seg.songOutS } });
          const entry = {
            scene: pin.part?.id ?? null,
            scene_name: pin.part?.name ?? null,
            edge: 'exit',
            song: seg.asset,
            film_at_s: seg.filmOutS,
            song_at_s: seg.songOutS,
            phrase: { n: outPhrase.n ?? null, in_s: outPhrase.in_s, out_s: outPhrase.out_s, bars: outPhrase.bars ?? null },
            pin,
          };
          song_mid_phrase_cut.push(entry);
          findings.push({
            check: 'song_mid_phrase_cut',
            severity: 'warning',
            message: `Music ${seg.asset} cuts out mid-phrase at ${seg.songOutS} s (inside phrase ${outPhrase.in_s}-${outPhrase.out_s} s).`,
            scene: pin.part?.id ?? null,
            version: targetVersion,
            at_s: seg.filmOutS,
            pin,
            ...(seg.track ? { ranges: [rangeEntry(seg.track, sceneNameOf)] } : {}),
            detail: { edge: 'exit', song: seg.asset, song_at_s: seg.songOutS, phrase: entry.phrase },
          });
        }
      }
    }
  }
  return { song_mid_phrase_cut, segLoudness, PHRASE_TOL_S };
}

export function buildSongJoins({ musicSegments, helpers, joinDialogueSpans, activeItems, allAudio, isOwner, pinAt, segLoudness, PHRASE_TOL_S }) {
  const fadesForTrack = (tr) => {
    if (!tr.sequence || !tr.run || !tr.item) return null;
    const obs = helpers.seqObs(tr.sequence, tr.run, 'fcp.audio_fades');
    const baseItem = String(tr.item).split('/').at(-1);
    return obs.find((o) => o.value?.item === tr.item || o.value?.item === baseItem)?.value ?? null;
  };
  const song_joins = [];
  const describeOutgoing = (seg, nextSeg) => {
    const struct = helpers.songStructureOf(seg.asset);
    const sec = struct.sections.find((s) => seg.songOutS >= s.in_s - 0.05 && seg.songOutS <= s.out_s + 0.05) ?? null;
    const phr = struct.phrases.find((p) => seg.songOutS >= p.in_s - 0.05 && seg.songOutS <= p.out_s + 0.05) ?? null;
    let phrasePos = null;
    if (phr) {
      if (Math.abs(seg.songOutS - phr.out_s) <= PHRASE_TOL_S) phrasePos = 'end';
      else if (Math.abs(seg.songOutS - phr.in_s) <= PHRASE_TOL_S) phrasePos = 'start';
      else phrasePos = 'mid';
    }
    const ending = struct.endings.find((e) => seg.songOutS >= e.in_s - PHRASE_TOL_S && seg.songOutS <= e.out_s + PHRASE_TOL_S) ?? null;
    const fades = seg.track ? fadesForTrack(seg.track) : null;
    const fadeOutS = typeof fades?.fadeOutOffset === 'number' ? fades.fadeOutOffset : 0;
    const crossfade = !!(nextSeg && nextSeg.filmInS < seg.filmOutS - 0.15);
    const exitStyle = crossfade ? 'crossfade'
      : ending ? 'natural_ending'
        : phrasePos === 'end' ? 'phrase_end'
          : fadeOutS > 0 ? 'fade_out'
            : 'hard_cut';
    return {
      asset: seg.asset,
      song_s: seg.songOutS,
      section: sec ? { n: sec.n ?? null, in_s: sec.in_s, out_s: sec.out_s } : null,
      phrase: phr ? { n: phr.n ?? null, bars: phr.bars ?? null, in_s: phr.in_s, out_s: phr.out_s, position: phrasePos } : null,
      ending: ending ? { kind: ending.kind ?? 'ending', in_s: ending.in_s, out_s: ending.out_s } : null,
      exit_style: exitStyle,
      loudness_lufs: segLoudness(seg, 'out'),
    };
  };
  const describeIncoming = (seg) => {
    const struct = helpers.songStructureOf(seg.asset);
    const marks = helpers.songMarksOf(seg.asset);
    const sec = struct.sections.find((s) => seg.songInS >= s.in_s - 0.05 && seg.songInS <= s.out_s + 0.05) ?? null;
    const phr = struct.phrases.find((p) => seg.songInS >= p.in_s - 0.05 && seg.songInS <= p.out_s + 0.05) ?? null;
    let phrasePos = null;
    if (phr) {
      if (Math.abs(seg.songInS - phr.in_s) <= PHRASE_TOL_S) phrasePos = 'start';
      else if (Math.abs(seg.songInS - phr.out_s) <= PHRASE_TOL_S) phrasePos = 'end';
      else phrasePos = 'mid';
    }
    const entryHit = struct.entries.find((e) => Math.abs(e.in_s - seg.songInS) <= PHRASE_TOL_S) ?? null;
    const markHit = marks.find((m) => (m.kind === 'drop' || m.kind === 'lift') && Math.abs(m.t - seg.songInS) <= PHRASE_TOL_S) ?? null;
    const dbAligned = struct.downbeats.some((d) => Math.abs(d - seg.songInS) <= 0.15) || seg.songInS <= 0.15;
    const entryKind = entryHit?.kind
      ?? markHit?.kind
      ?? (seg.songInS <= 0.25 ? 'intro'
        : phrasePos === 'start' ? 'phrase_start'
          : dbAligned ? 'downbeat'
            : 'mid_phrase');
    return {
      asset: seg.asset,
      song_s: seg.songInS,
      section: sec ? { n: sec.n ?? null, in_s: sec.in_s, out_s: sec.out_s } : null,
      entry_kind: entryKind,
      phrase: phr ? { n: phr.n ?? null, bars: phr.bars ?? null, in_s: phr.in_s, out_s: phr.out_s, position: phrasePos } : null,
      downbeat_aligned: dbAligned,
      loudness_lufs: segLoudness(seg, 'in'),
    };
  };
  const describeBridge = (outSeg, inSeg) => {
    if (outSeg && inSeg && inSeg.filmInS < outSeg.filmOutS - 0.15) {
      return { kind: 'crossfade', duration_s: round6(outSeg.filmOutS - inSeg.filmInS), detail: 'overlapping music crossfade' };
    }
    const tCenter = outSeg && inSeg ? (outSeg.filmOutS + inSeg.filmInS) / 2 : (outSeg ? outSeg.filmOutS : inSeg.filmInS);
    const winA = outSeg && inSeg ? Math.min(outSeg.filmOutS, inSeg.filmInS) - 0.5 : tCenter - 0.5;
    const winB = outSeg && inSeg ? Math.max(outSeg.filmOutS, inSeg.filmInS) + 0.5 : tCenter + 0.5;
    const gapS = outSeg && inSeg ? round6(Math.max(0, inSeg.filmInS - outSeg.filmOutS)) : 0;
    const dlg = joinDialogueSpans.find(([da, db]) => da < winB && db > winA);
    if (dlg) {
      return { kind: 'dialogue', duration_s: round6(Math.min(dlg[1], winB) - Math.max(dlg[0], winA)), detail: 'spoken dialogue spans the music join' };
    }
    const splitClip = activeItems.find((it) => (Math.abs(it.at.toNumber() - tCenter) <= 0.5 && (it.splitLeadS ?? 0) >= SPLIT_BRIDGE_MIN_S)
      || (Math.abs(it.end.toNumber() - tCenter) <= 0.5 && (it.splitTrailS ?? 0) >= SPLIT_BRIDGE_MIN_S));
    if (splitClip) {
      return { kind: 'jl_cut', duration_s: round6(Math.max(splitClip.splitLeadS ?? 0, splitClip.splitTrailS ?? 0)), detail: 'J/L-cut split edit bridges the join' };
    }
    const amb = allAudio.find((tr) => !helpers.isMusicTrack(tr) && (isOwner || !tr.held) && tr.at.toNumber() <= tCenter - 0.2 && tr.end.toNumber() >= tCenter + 0.2);
    if (amb) {
      return { kind: 'ambient_sfx', duration_s: round6(Math.min(amb.end.toNumber(), winB) - Math.max(amb.at.toNumber(), winA)), detail: 'non-music ambient/SFX track spans the join' };
    }
    if (gapS > 0.15) {
      return { kind: 'silence_gap', duration_s: gapS, detail: `${gapS} s gap between songs` };
    }
    return { kind: 'none', duration_s: 0, detail: 'direct music join' };
  };

  if (musicSegments.length) {
    const first = musicSegments[0];
    song_joins.push({
      kind: 'entry',
      film_at_s: first.filmInS,
      pin: pinAt({ localS: first.filmInS, song: { asset: first.asset, song_s: first.songInS } }),
      outgoing: null,
      bridge: describeBridge(null, first),
      incoming: describeIncoming(first),
    });
    for (let i = 0; i + 1 < musicSegments.length; i++) {
      const a = musicSegments[i];
      const b = musicSegments[i + 1];
      const atS = round6(b.filmInS);
      song_joins.push({
        kind: 'change',
        film_at_s: atS,
        pin: pinAt({ localS: atS, song: { asset: b.asset, song_s: b.songInS } }),
        outgoing: describeOutgoing(a, b),
        bridge: describeBridge(a, b),
        incoming: describeIncoming(b),
      });
    }
    const last = musicSegments[musicSegments.length - 1];
    song_joins.push({
      kind: 'exit',
      film_at_s: last.filmOutS,
      pin: pinAt({ localS: last.filmOutS, song: { asset: last.asset, song_s: last.songOutS } }),
      outgoing: describeOutgoing(last, null),
      bridge: describeBridge(last, null),
      incoming: null,
    });
  }
  return song_joins;
}
