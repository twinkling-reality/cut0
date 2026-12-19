// Audio loudness jumps, unducked music over spoken dialogue, and audio/song join level jumps.
import { round6 } from '../records.mjs';
import { seconds } from '../time.mjs';
import { clipLoudness, round2 } from '../compare.mjs';
import { DUCK_OVERLAP_MIN_S, DUCK_DB_THRESHOLD, SPLIT_BRIDGE_MIN_S, rangeEntry } from './context.mjs';

export function checkLoudnessJumps({ activeItems, isOwner, ctx, threshold, sceneNameOf }) {
  const loudness_jumps = [];
  for (let i = 0; i + 1 < activeItems.length; i++) {
    const prev = activeItems[i];
    const next = activeItems[i + 1];
    if (prev.kind === 'gap' || next.kind === 'gap') continue;
    // Over a dissolve the sound goes from one to the other.
    if (!prev.end.eq(next.at) || prev.eased) continue;
    // A sound that comes in before its picture, or goes on after it, does not change at the cut.
    if ((next.splitLeadS ?? 0) >= SPLIT_BRIDGE_MIN_S || (prev.splitTrailS ?? 0) >= SPLIT_BRIDGE_MIN_S) continue;
    if (!isOwner && (prev.held || next.held)) continue;
    const lv = clipLoudness(ctx, prev, 'out');
    const rv = clipLoudness(ctx, next, 'in');
    if (lv === null || rv === null) continue;
    const delta = round2(rv - lv);
    const absDelta = round2(Math.abs(delta));
    if (absDelta > threshold) {
      loudness_jumps.push({
        boundary: prev.scene === next.scene ? 'cut' : 'scene',
        scene: next.scene,
        scene_name: sceneNameOf(next.scene),
        from_scene: prev.scene,
        from_scene_name: sceneNameOf(prev.scene),
        to_scene: next.scene,
        to_scene_name: sceneNameOf(next.scene),
        film_at: next.at.toString(),
        film_at_s: round6(next.at.toNumber()),
        ...(next.shot ? { shot: next.shot } : {}),
        from_asset: prev.audioAsset ?? prev.asset,
        to_asset: next.audioAsset ?? next.asset,
        from_lufs: round2(lv),
        to_lufs: round2(rv),
        delta_lu: delta,
        abs_delta_lu: absDelta,
      });
    }
  }
  return loudness_jumps;
}

export function checkUnduckedMusic({ canSeeSpeech, musicTracks, allAudio, mediaActive, activeItems, isOwner, helpers, ctx, targetSceneId, sceneNameOf, targetVersion, findings }) {
  const unducked_music = [];
  if (canSeeSpeech && musicTracks.length) {
    const rawDialogue = [];
    const collectDialogueFrom = (assetId, sInQ, sOutQ, tlAtQ) => {
      if (!assetId || sInQ === null || sOutQ === null) return;
      const { spans } = helpers.speechInfoOf(assetId);
      if (!spans.length) return;
      const sIn = sInQ.toNumber();
      const sOut = sOutQ.toNumber();
      const tlAt = tlAtQ.toNumber();
      for (const [da, db] of spans) {
        const ca = Math.max(da, sIn);
        const cb = Math.min(db, sOut);
        if (cb > ca + 1e-4) rawDialogue.push([tlAt + (ca - sIn), tlAt + (cb - sIn)]);
      }
    };
    const nonMusicAudio = allAudio.filter((tr) => !helpers.isMusicTrack(tr) && (isOwner || !tr.held));
    if (nonMusicAudio.length) {
      for (const tr of nonMusicAudio) {
        collectDialogueFrom(tr.asset ?? tr.libAsset, tr.sourceIn, tr.sourceOut, tr.at);
      }
    } else {
      for (const it of mediaActive) {
        if (!isOwner && it.held) continue;
        collectDialogueFrom(it.audioAsset ?? it.asset, it.audioIn ?? it.sourceIn, it.audioOut ?? it.sourceOut, it.audioAt ?? it.at);
      }
    }
    rawDialogue.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const dialogueSpans = [];
    for (const [a, b] of rawDialogue) {
      const prev = dialogueSpans[dialogueSpans.length - 1];
      if (prev && a <= prev[1] + 0.4) {
        if (b > prev[1]) prev[1] = b;
      } else {
        dialogueSpans.push([a, b]);
      }
    }
    for (const tr of musicTracks) {
      const trAt = tr.at.toNumber();
      const trEnd = tr.end.toNumber();
      const songAsset = tr.asset ?? tr.libAsset;
      for (const [da, db] of dialogueSpans) {
        const oa = Math.max(da, trAt);
        const ob = Math.min(db, trEnd);
        if (ob - oa < DUCK_OVERLAP_MIN_S - 1e-6) continue;
        const gainDb = helpers.trackVolumeDb(tr, oa - trAt, ob - trAt);
        if (gainDb <= DUCK_DB_THRESHOLD) continue;
        // Skip music already measured very quiet (< -28 LUFS after gain).
        const sIn = tr.sourceIn !== null && tr.sourceIn !== undefined ? tr.sourceIn.toNumber() + (oa - trAt) : null;
        const sOut = sIn !== null ? sIn + (ob - oa) : null;
        if (sIn !== null && sOut !== null) {
          const meas = clipLoudness(ctx, { asset: songAsset, libAsset: tr.libAsset, sourceIn: seconds(sIn), sourceOut: seconds(sOut), held: tr.held, retimed: tr.retimed }, 'mean');
          if (meas !== null && meas + gainDb <= -28) continue;
        }
        const sc = targetSceneId ?? activeItems.find((it) => it.at.toNumber() <= oa + 0.05 && it.end.toNumber() > oa)?.scene ?? null;
        const entry = {
          scene: sc,
          scene_name: sceneNameOf(sc),
          song: songAsset,
          film_in_s: round6(oa),
          film_out_s: round6(ob),
          overlap_s: round6(ob - oa),
          music_db: round2(gainDb),
          track: rangeEntry(tr, sceneNameOf),
        };
        unducked_music.push(entry);
        findings.push({
          check: 'unducked_music',
          severity: 'warning',
          message: `Music ${songAsset} plays at ${entry.music_db} dB over ${entry.overlap_s} s of dialogue (${entry.film_in_s}-${entry.film_out_s} s) without ducking.`,
          scene: sc,
          version: targetVersion,
          at_s: entry.film_in_s,
          ranges: [entry.track],
          detail: { song: songAsset, film_in_s: entry.film_in_s, film_out_s: entry.film_out_s, overlap_s: entry.overlap_s, music_db: entry.music_db },
        });
      }
    }
  }
  return unducked_music;
}

export function checkJoinLevelJump({ loudness_jumps, musicSegments, segLoudness, threshold, pinAt, targetVersion, findings }) {
  const join_level_jump = [];
  let songJoinLevelJumps = 0;
  for (const lj of loudness_jumps) {
    const pin = pinAt({ localS: lj.film_at_s, sceneId: lj.to_scene ?? lj.scene });
    const entry = { ...lj, join_kind: lj.boundary === 'scene' ? 'scene' : 'audio', pin };
    join_level_jump.push(entry);
    findings.push({
      check: 'join_level_jump',
      severity: 'warning',
      message: `Loudness jump of ${lj.delta_lu > 0 ? '+' : ''}${lj.delta_lu} LU at ${lj.boundary} join (${lj.film_at_s} s: ${lj.from_lufs} to ${lj.to_lufs} LUFS).`,
      scene: lj.to_scene ?? lj.scene,
      version: targetVersion,
      at_s: lj.film_at_s,
      pin,
      detail: { join_kind: entry.join_kind, from_asset: lj.from_asset, to_asset: lj.to_asset, from_lufs: lj.from_lufs, to_lufs: lj.to_lufs, delta_lu: lj.delta_lu, abs_delta_lu: lj.abs_delta_lu },
    });
  }
  for (let i = 0; i + 1 < musicSegments.length; i++) {
    const a = musicSegments[i];
    const b = musicSegments[i + 1];
    const gap = round6(b.filmInS - a.filmOutS);
    if (gap > 1.5 || gap < -2.0) continue;
    const lv = segLoudness(a, 'out');
    const rv = segLoudness(b, 'in');
    if (lv === null || rv === null) continue;
    const delta = round2(rv - lv);
    const absDelta = round2(Math.abs(delta));
    if (absDelta > threshold) {
      songJoinLevelJumps++;
      const atS = round6(b.filmInS);
      const pin = pinAt({ localS: atS, song: { asset: b.asset, song_s: b.songInS } });
      const entry = {
        join_kind: 'song',
        boundary: 'song',
        scene: pin.part?.id ?? null,
        scene_name: pin.part?.name ?? null,
        film_at_s: atS,
        from_asset: a.asset,
        to_asset: b.asset,
        from_lufs: lv,
        to_lufs: rv,
        delta_lu: delta,
        abs_delta_lu: absDelta,
        pin,
      };
      join_level_jump.push(entry);
      findings.push({
        check: 'join_level_jump',
        severity: 'warning',
        message: `Song join at ${atS} s jumps ${delta > 0 ? '+' : ''}${delta} LU (${lv} to ${rv} LUFS).`,
        scene: pin.part?.id ?? null,
        version: targetVersion,
        at_s: atS,
        pin,
        detail: { join_kind: 'song', from_asset: a.asset, to_asset: b.asset, from_lufs: lv, to_lufs: rv, delta_lu: delta, abs_delta_lu: absDelta },
      });
    }
  }
  return { join_level_jump, songJoinLevelJumps };
}
