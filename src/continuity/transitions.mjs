// Flash frames, primary-storyline gaps, camera clashes, mid-word cuts, clipped-before-payoff, and outside-group face checks.
import { round6 } from '../records.mjs';
import { overlaps } from '../holds.mjs';
import { seconds } from '../time.mjs';
import { isNear } from '../word-times.mjs';
import { activeGuidanceFactsByAsset } from '../range-facts-store.mjs';
import { peopleOf } from '../people.mjs';
import {
  FLASH_FRAME_LIMIT, FALLBACK_VIDEO_RATE, WORD_CUT_MARGIN_S, WORD_INSIDE_S, HEARD_INSIDE_S, SOUND_FADE_S, SPLIT_BRIDGE_MIN_S,
  framesCount, rangeEntry,
} from './context.mjs';

export function checkFlashFramesAndGaps({ allItems, isOwner, timelineRate, ctx, sceneNameOf }) {
  const flash_frames = [];
  const gaps = [];

  const shotBy = (from, step) => { for (let i = from + step; allItems[i]; i += step) if (allItems[i].asset && allItems[i].enabled !== false && (isOwner || !allItems[i].held)) return allItems[i].asset; return null; };
  for (const [i, it] of allItems.entries()) {
    if (it.enabled === false) continue;
    if (!isOwner && it.held) continue;
    const itemRate = it.rate ?? timelineRate;
    if (it.kind === 'gap') {
      gaps.push({
        scene: it.scene,
        scene_name: sceneNameOf(it.scene),
        kind: 'gap',
        ...(it.item ? { item: it.item } : {}),
        // The shots it lies between.
        from_asset: shotBy(i, -1),
        to_asset: shotBy(i, 1),
        film_in: it.at.toString(),
        film_out: it.end.toString(),
        film_in_s: round6(it.at.toNumber()),
        film_out_s: round6(it.end.toNumber()),
        duration: it.duration.toString(),
        duration_s: round6(it.duration.toNumber()),
        frames: framesCount(it.duration, itemRate),
      });
      continue;
    }
    if (it.kind === 'transition') continue;
    const assetType = it.asset ? ctx.assetOf(it.asset)?.type : null;
    const flashRate = itemRate ?? (assetType !== 'audio' ? FALLBACK_VIDEO_RATE : null);
    if (!flashRate) continue;
    const fQ = it.duration.mul(flashRate);
    if (fQ.cmp(FLASH_FRAME_LIMIT) < 0) {
      flash_frames.push({
        scene: it.scene,
        scene_name: sceneNameOf(it.scene),
        asset: it.asset,
        kind: it.kind,
        ...(it.item ? { item: it.item } : {}),
        film_in: it.at.toString(),
        film_out: it.end.toString(),
        film_in_s: round6(it.at.toNumber()),
        film_out_s: round6(it.end.toNumber()),
        duration: it.duration.toString(),
        duration_s: round6(it.duration.toNumber()),
        frames: fQ.isInteger() ? Number(fQ.n) : round6(fQ.toNumber()),
      });
    }
  }
  return { flash_frames, gaps };
}

export function checkCameraClash({ activeItems, allAudio, isOwner, helpers, exportTransitionAts, songMarkTimes, sceneNameOf, targetVersion, findings }) {
  const camera_clash = [];
  const transitionRangesBySeq = new Map();
  const hasTransitionAt = (it, projEdgeQ) => {
    if (!it.sequence || !it.run || !projEdgeQ) return false;
    const k = `${it.sequence}\0${it.run}`;
    if (!transitionRangesBySeq.has(k)) {
      const list = helpers.seqObs(it.sequence, it.run, 'fcp.transition')
        .filter((o) => o.about?.in && o.about?.out)
        .map((o) => [seconds(o.about.in).toNumber(), seconds(o.about.out).toNumber()]);
      transitionRangesBySeq.set(k, list);
    }
    const t = projEdgeQ.toNumber();
    return transitionRangesBySeq.get(k).some(([a, b]) => t >= a - 0.1 && t <= b + 0.1);
  };
  // Where a sound that is not music runs: told once, for every cut that asks.
  let sounds = null;
  const hasAudioBridgeAt = (edgeQ, prev = null, next = null) => {
    const t = edgeQ.toNumber();
    sounds ??= allAudio.filter((tr) => !helpers.isMusicTrack(tr)).map((tr) => [tr.at.toNumber(), tr.end.toNumber()]);
    if (sounds.some(([from, to]) => from <= t - SPLIT_BRIDGE_MIN_S && to >= t + SPLIT_BRIDGE_MIN_S)) return true;
    if (prev && typeof prev.splitTrailS === 'number' && prev.splitTrailS >= SPLIT_BRIDGE_MIN_S) return true;
    if (next && typeof next.splitLeadS === 'number' && next.splitLeadS >= SPLIT_BRIDGE_MIN_S) return true;
    return false;
  };
  const hasMusicHandoverAt = (edgeQ) => {
    const t = edgeQ.toNumber();
    return songMarkTimes.some((mt) => Math.abs(mt - t) <= 0.5);
  };

  for (let i = 0; i + 1 < activeItems.length; i++) {
    const prev = activeItems[i];
    const next = activeItems[i + 1];
    if (prev.kind === 'gap' || next.kind === 'gap' || prev.kind === 'title' || next.kind === 'title' || prev.kind === 'generator' || next.kind === 'generator') continue;
    if (!prev.end.eq(next.at)) continue;
    if (!isOwner && (prev.held || next.held)) continue;
    const camA = helpers.cameraOf(prev.asset ?? prev.libAsset);
    const camB = helpers.cameraOf(next.asset ?? next.libAsset);
    if (!camA || !camB || camA.toLowerCase() === camB.toLowerCase()) continue;
    if (hasTransitionAt(prev, prev.projTo) || hasTransitionAt(next, next.projFrom)) continue;
    if (exportTransitionAts.some((at) => Math.abs(at - next.at.toNumber()) <= 0.15)) continue;
    if (hasAudioBridgeAt(next.at, prev, next) || hasMusicHandoverAt(next.at)) continue;
    const entry = {
      scene: next.scene,
      scene_name: sceneNameOf(next.scene),
      film_at_s: round6(next.at.toNumber()),
      from_camera: camA,
      to_camera: camB,
      clips: [rangeEntry(prev, sceneNameOf), rangeEntry(next, sceneNameOf)],
    };
    camera_clash.push(entry);
    findings.push({
      check: 'camera_clash',
      severity: 'warning',
      message: `Cut at ${entry.film_at_s} s jumps from ${camA} to ${camB} with no transition or sound bridge.`,
      scene: next.scene,
      version: targetVersion,
      ranges: entry.clips,
      detail: { from_camera: camA, to_camera: camB, film_at_s: entry.film_at_s },
    });
  }
  return camera_clash;
}

// Whether a clip goes on in the next shot where the one before left it.
const runsOn = (a, b) => (a.audioAsset ?? a.asset) === (b.audioAsset ?? b.asset) && a.sourceOut !== null && b.sourceIn !== null
  && Math.abs((b.audioIn ?? b.sourceIn).toNumber() - (a.audioOut ?? a.sourceOut).toNumber()) <= WORD_CUT_MARGIN_S;

// Where the own sound of a shot is cut at one of its edges, { source, film } in seconds, and whether that is
// hard. Null where what cut0 has of the version does not say: the file of a followed version tells where its
// picture is cut, and the sound may run on under that, unless it says where the sound is (sound_in, sound_out, or a list that gives the level of its pictures); of
// a Final Cut project, the clips whose sound the library gives a place of its own. A version made in cut0 is laid
// from its clips, the sound with the picture.
export function soundEdge(it, edge, { mediaActive, helpers }) {
  const start = edge === 'in';
  if (it.soundSaid) {
    const t = it.soundSaid[edge] ?? null;
    const own = start ? it.sourceIn : it.sourceOut;
    if (t === null || own === null) return null;
    const eased = start ? mediaActive.some((x) => x.eased && x.end.eq(it.at)) : !!it.eased;
    const soft = eased || (start ? it.soundSaid.fadeIn : it.soundSaid.fadeOut) >= SOUND_FADE_S;
    return { source: t, film: (start ? it.at : it.end).toNumber() + t - own.toNumber(), hard: !soft };
  }
  const q = start ? it.audioIn ?? it.sourceIn : it.audioOut ?? it.sourceOut;
  if (q === null || q === undefined) return null;
  const at = { source: q.toNumber(), film: (start ? it.audioAt ?? it.at : it.audioEnd ?? it.end).toNumber(), hard: true };
  if (!it.sequence) return at;
  if (!it.splitAudio || !it.run) return null;
  const base = String(it.item).split('/').at(-1);
  const fades = helpers.seqObs(it.sequence, it.run, 'fcp.audio_fades').find((o) => o.value?.item === it.item || o.value?.item === base)?.value;
  return { ...at, hard: !((start ? fades?.fadeInOffset : fades?.fadeOutOffset) >= SOUND_FADE_S) };
}

// What is said at a second of a clip, where a cut goes through it: a word, or where none was understood the voice itself
// (voice: true, for as long as it sounds and no known word begins; a laugh and a song are voices too, the murmur of a crowd is
// nobody's: isNear in word-times.mjs). Within JOIN_S of where a known word begins or ends the cut is between words that run into
// each other. Null where nobody speaks: where the voice alone is still for STILL_S on both sides, a word written there has a wrong time.
const STILL_S = 0.03; const JOIN_S = 0.1;
export function saidAt({ words, voice = null, untold = [] }, t) {
  if (voice && ![...voice, ...untold].some(([a, b]) => a - STILL_S < t && b + STILL_S > t)) return null;
  const word = words.find(([w0, w1, , , sure]) => { const inside = sure ? HEARD_INSIDE_S : WORD_INSIDE_S; return t - w0 > inside && w1 - t > inside; });
  if (word) return { in_s: word[0], out_s: word[1], ...(word[2] ? { word: word[2] } : {}) };
  if (words.some(([w0, w1, , , sure]) => sure && (Math.abs(w0 - t) <= JOIN_S || Math.abs(w1 - t) <= JOIN_S))) return null;
  const heard = voice?.find((v) => t - v[0] > HEARD_INSIDE_S && v[1] - t > HEARD_INSIDE_S && isNear(v));
  return heard ? { in_s: Math.max(heard[0], ...words.map((w) => w[1]).filter((x) => x <= t)), out_s: Math.min(heard[1], ...words.map((w) => w[0]).filter((x) => x >= t)), voice: true } : null;
}

// The cuts that go through a spoken word, where the sound is known to be cut there and hard. `unsaid` gets the
// shots with words in them of which it is not known where their sound is cut.
export function checkMidWordCut({ mediaActive, isOwner, canSeeSpeech, helpers, ctx, sceneNameOf, targetVersion, findings, unsaid = [] }) {
  const mid_word_cut = [];
  if (canSeeSpeech) {
    const edges = new Map(mediaActive.map((it) => [it, ['in', 'out'].map((edge) => soundEdge(it, edge, { mediaActive, helpers }))]));
    // Whether the same sound plays on there in another shot, as under a cutaway over one take.
    const playsOn = (it, edge, srcT, filmT) => mediaActive.some((x) => {
      const [a, b] = edges.get(x);
      return x !== it && a && b && (x.audioAsset ?? x.asset) === (it.audioAsset ?? it.asset) && Math.abs((a.film - a.source) - (filmT - srcT)) <= WORD_CUT_MARGIN_S
        && (edge === 'in' ? a.source < srcT - WORD_CUT_MARGIN_S && b.source >= srcT - WORD_CUT_MARGIN_S : b.source > srcT + WORD_CUT_MARGIN_S && a.source <= srcT + WORD_CUT_MARGIN_S);
    });
    for (const it of mediaActive) {
      if (!isOwner && it.held) continue;
      if (it.soundSaid?.off) continue; // nobody hears it
      const aAsset = it.audioAsset ?? it.asset;
      const aInQ = it.audioIn ?? it.sourceIn;
      const aOutQ = it.audioOut ?? it.sourceOut;
      if (!aAsset || aInQ === null || aOutQ === null) continue;
      const said = helpers.speechInfoOf(aAsset); const { words } = said;
      if (!words.length && !said.voice?.length) continue;
      const [starts, ends] = edges.get(it);
      if ((!starts || !ends) && words.some(([w0, w1]) => w0 < aOutQ.toNumber() && w1 > aInQ.toNumber())) unsaid.push(rangeEntry(it, sceneNameOf));
      const assetDur = Number(ctx.assetOf(aAsset)?.duration) || 0;

      const checkEdge = (edge, srcT, filmT) => {
        if (edge === 'in' && srcT <= WORD_CUT_MARGIN_S) return;
        if (edge === 'out' && assetDur > 0 && srcT >= assetDur - WORD_CUT_MARGIN_S) return;
        // One shot in two parts that runs on is not cut there.
        if (mediaActive.some((x) => x !== it && (edge === 'in' ? x.end.eq(it.at) && runsOn(x, it) : x.at.eq(it.end) && runsOn(it, x)))) return;
        const hit = saidAt(said, srcT);
        if (!hit || playsOn(it, edge, srcT, filmT)) return;
        const entry = {
          scene: it.scene,
          scene_name: sceneNameOf(it.scene),
          asset: aAsset,
          edge,
          film_at_s: round6(filmT),
          source_at_s: round6(srcT),
          word_in_s: round6(hit.in_s),
          word_out_s: round6(hit.out_s),
          ...(hit.word ? { word: hit.word } : {}),
          ...(hit.voice ? { voice: true } : {}),
          clip: rangeEntry(it, sceneNameOf),
        };
        mid_word_cut.push(entry);
        findings.push({
          check: 'mid_word_cut',
          severity: 'warning',
          message: `Cut ${edge === 'in' ? 'starts' : 'ends'} ${hit.voice ? 'inside a voice' : 'mid-word'} at ${entry.film_at_s} s (source ${entry.source_at_s} s inside ${hit.voice ? 'the voice' : 'word'} ${entry.word_in_s}-${entry.word_out_s} s${hit.voice ? ', of which no word was understood' : ''}).`,
          scene: it.scene,
          version: targetVersion,
          at_s: entry.film_at_s,
          ranges: [entry.clip],
          detail: { asset: aAsset, edge, source_at_s: entry.source_at_s, word_in_s: entry.word_in_s, word_out_s: entry.word_out_s, ...(hit.voice ? { voice: true } : {}) },
        });
      };
      if (starts?.hard) checkEdge('in', starts.source, starts.film);
      if (ends?.hard) checkEdge('out', ends.source, ends.film);
    }
  }
  return mid_word_cut;
}

export function checkClippedBeforePayoff({ store, project, preloaded, mediaActive, isOwner, reader, ctx, pinAt, sceneNameOf, targetVersion, findings }) {
  const clipped_before_payoff = [];
  const guidanceByAsset = preloaded?.guidanceByAsset ?? activeGuidanceFactsByAsset(store.db, project, {
    canSee: (cls) => isOwner || (cls !== 'N' && (cls === 'D' ? reader.seen?.(project, 'D') !== false : !!reader.seen?.(project, 'P'))),
    isHeld: (assetId, fa, fb) => ctx.mergedHoldOf(assetId) === true || (!isOwner && Array.isArray(ctx.mergedHoldOf(assetId)) && overlaps(fa, fb, ctx.mergedHoldOf(assetId))),
    includeCrossProject: true,
  });
  for (const it of mediaActive) {
    if (!isOwner && it.held) continue;
    if (!it.asset || it.sourceIn === null || it.sourceOut === null) continue;
    const payoffs = guidanceByAsset.get(it.asset)?.payoffs ?? [];
    if (!payoffs.length) continue;
    const sIn = round6(it.sourceIn.toNumber());
    const sOut = round6(it.sourceOut.toNumber());
    for (const pf of payoffs) {
      if (pf.to_s <= sIn + 0.1) continue;
      if (pf.from_s <= sOut + 1.0 && pf.to_s > sOut + 0.08 && pf.to_s <= sOut + 4.0) {
        const atS = round6(it.end.toNumber());
        const pin = pinAt({ localS: atS, sceneId: it.scene, clip: it, sourceS: sOut });
        const entry = {
          scene: it.scene,
          scene_name: sceneNameOf(it.scene),
          asset: it.asset,
          fact_id: pf.id,
          kind: pf.kind,
          label: pf.label,
          source_out_s: sOut,
          payoff_in_s: pf.from_s,
          payoff_out_s: pf.to_s,
          clipped_by_s: round6(pf.to_s - sOut),
          film_at_s: atS,
          clip: rangeEntry(it, sceneNameOf),
          pin,
        };
        clipped_before_payoff.push(entry);
        findings.push({
          check: 'clipped_before_payoff',
          severity: 'warning',
          message: `Clip ${it.asset} cuts out at ${sOut} s, ${entry.clipped_by_s} s before recorded ${pf.kind}${pf.label ? ` (${pf.label})` : ''} finishes at ${pf.to_s} s.`,
          scene: it.scene,
          version: targetVersion,
          at_s: atS,
          pin,
          ranges: [entry.clip],
          detail: { asset: it.asset, fact_id: pf.id, kind: pf.kind, label: pf.label, source_out_s: sOut, payoff_in_s: pf.from_s, payoff_out_s: pf.to_s, clipped_by_s: entry.clipped_by_s },
        });
      }
    }
  }
  return clipped_before_payoff;
}

export function checkOutsideGroupFace({ store, project, reader, preloaded, mediaActive, isOwner, ctx, pinAt, sceneNameOf, targetVersion, findings }) {
  const outside_group_face = [];
  const visionFacesOn = preloaded ? preloaded.visionFacesEnabled : (store.settingOf(project, 'vision.faces') === true);
  if (visionFacesOn) {
    const clusters = preloaded ? preloaded.faceClusters : peopleOf(store, project).seenBy(reader);
    if (clusters.length) {
      // Who is only seen in passing (people.mjs), or in a film of few clips, who is in one alone.
      const told = clusters.some((c) => c.passing);
      const recurring = clusters.filter((c) => (told ? !c.passing : c.asset_count >= 2));
      const outliers = clusters.filter((c) => (told ? c.passing : c.asset_count === 1));
      if (recurring.length >= 1 && outliers.length >= 1) {
        const seenOutlierOnClip = new Set();
        for (const it of mediaActive) {
          if (!isOwner && it.held) continue;
          const can = it.asset ? ctx.canonicalAsset(it.asset) : null;
          if (!can || it.sourceIn === null || it.sourceOut === null) continue;
          const sIn = it.sourceIn.toNumber();
          const sOut = it.sourceOut.toNumber();
          for (const ol of outliers) {
            const ap = ol.appearances.find((a) => a.asset === can && a.t >= sIn - 0.5 && a.t <= sOut + 0.5);
            if (!ap) continue;
            const k = `${ol.id}\0${can}\0${it.at.toString()}`;
            if (seenOutlierOnClip.has(k)) continue;
            seenOutlierOnClip.add(k);
            const relS = Math.max(0, Math.min(it.duration.toNumber(), ap.t - sIn));
            const atS = round6(it.at.toNumber() + relS);
            const pin = pinAt({ localS: atS, sceneId: it.scene, clip: it, sourceS: ap.t });
            const entry = {
              scene: it.scene,
              scene_name: sceneNameOf(it.scene),
              person: ol.id,
              asset: can,
              source_at_s: round6(ap.t),
              film_at_s: atS,
              recurring_group_size: recurring.length,
              clip: rangeEntry(it, sceneNameOf),
              pin,
            };
            outside_group_face.push(entry);
            findings.push({
              check: 'outside_group_face',
              severity: 'warning',
              message: `Unnamed face cluster ${ol.id} at ${atS} s is an outlier outside the project's ${recurring.length} recurring group cluster${recurring.length === 1 ? '' : 's'}.`,
              scene: it.scene,
              version: targetVersion,
              at_s: atS,
              pin,
              ranges: [entry.clip],
              detail: { person: ol.id, asset: can, source_at_s: entry.source_at_s, recurring_group_size: recurring.length },
            });
          }
        }
      }
    }
  }
  return outside_group_face;
}
