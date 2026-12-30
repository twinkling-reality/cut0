// Duplicate footage reuse, adjacent same-moment clips, and placeholders left in done/exported parts.
// The rule for "the same moment" is here alone: the ledger (../ledger.mjs) and the checks of an edit
// table (../edit-table.mjs) ask it too, so no two reads of one film differ in what comes back.
import { PRIVATE } from '../graph.mjs';
import { round6 } from '../records.mjs';
import { ZERO } from '../scene-tree.mjs';
import { seconds } from '../time.mjs';
import { MAX_DUPLICATE_PAIRS, PLACEHOLDER_RE, rangeEntry } from './context.mjs';

// How much two shots of one clip share before the moment is seen twice: 4 frames at 24 a second, what the
// flash check calls too short to read as a shot. Less is two shots that meet, each rounded to its frames,
// unless all of a shot that short lies in the other one.
export const SAME_MOMENT_S = 4 / 24;
// What two ranges of one clip share, [from, to] in seconds, or null when that is no moment seen twice.
export function sharedMoment(a, b) {
  const from = Math.max(a.from, b.from);
  const to = Math.min(a.to, b.to);
  const least = Math.min(SAME_MOMENT_S, a.to - a.from, b.to - b.from);
  return to > from && to - from >= least - 1e-6 ? [from, to] : null;
}
// Each clip that comes back, once, with every use that shows some of it again: [{ uses, from, to }]. Used four
// times it is one thing to look at, not the pairs of it: uses belong together that share a moment, or each share
// one with a third. from and to: from the first to the last of what any two of them share. A use is
// { clip, from, to } and whatever the caller keeps on it. clip is the same for a clip and each copy of it (copies.mjs). Uses are pictures: a
// sound that comes back under another picture is none, and the caller leaves it out. asked: only of two uses
// it is true of.
export function sameMoments(uses, asked = () => true) {
  const byClip = new Map();
  for (const u of uses) {
    if (!u.clip || !(u.to > u.from)) continue;
    const list = byClip.get(u.clip);
    if (list) list.push(u); else byClip.set(u.clip, [u]);
  }
  const of = new Map(); // use: the one it is in
  const out = new Set();
  let pairs = 0;
  const all = () => [...out].map((m) => ({ ...m, uses: [...m.uses] }));
  for (const list of byClip.values()) {
    list.sort((a, b) => a.from - b.from || a.to - b.to);
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length && list[j].from < list[i].to; j++) {
        const both = asked(list[i], list[j]) ? sharedMoment(list[i], list[j]) : null;
        if (!both) continue;
        const [a, b] = [of.get(list[i]), of.get(list[j])];
        const one = a ?? b ?? { uses: new Set(), from: both[0], to: both[1] };
        out.add(one);
        for (const u of a && b && a !== b ? b.uses : []) { one.uses.add(u); of.set(u, one); }
        if (a && b && a !== b) { one.from = Math.min(one.from, b.from); one.to = Math.max(one.to, b.to); out.delete(b); }
        one.from = Math.min(one.from, both[0]);
        one.to = Math.max(one.to, both[1]);
        for (const u of [list[i], list[j]]) { one.uses.add(u); of.set(u, one); }
        if (++pairs >= MAX_DUPLICATE_PAIRS) return all();
      }
    }
  }
  return all();
}

// How often, in words.
export const timesSaid = (n) => (n === 2 ? 'twice' : `${n} times`);

// The uses that show a picture a reader may know of, as sameMoments takes them: [{ clip, from, to, it, target, n }].
export function picturesOf(all, { isOwner, ctx, clipOf }) {
  const uses = [];
  for (const { it, target } of all) {
    if (it.kind === 'gap' || it.kind === 'transition' || it.enabled === false) continue;
    const type = it.asset ? ctx.assetOf(it.asset)?.type : null;
    // A still has no range: what comes back of it is the picture, for as long as both show it.
    const still = type === 'image' && it.sourceIn === null;
    if (!it.asset || type === 'audio' || (!still && (it.sourceIn === null || it.sourceOut === null))) continue;
    if (!isOwner && it.held) continue;
    const [tin, tout] = still ? [ZERO, it.duration] : [it.sourceIn, it.sourceOut];
    uses.push({ clip: clipOf(it.asset), from: tin.toNumber(), to: tout.toNumber(), tin, tout, it, target, n: uses.length });
  }
  return uses;
}

// uses: every use of a clip, [{ it, target }]: an item, and whether it is of what is checked or of the rest
// of the film (then only told where it comes back in what is checked). One that is meant carries meant, and is
// no finding.
export function checkDuplicateFootage({ uses: all, isOwner, helpers, ctx, clipOf, sceneNameOf, targetSceneId, targetVersion, findings }) {
  const uses = picturesOf(all, { isOwner, ctx, clipOf });
  const duplicate_footage = [];
  const told = new Map();
  for (const { uses: of, from, to } of sameMoments(uses, (x, y) => x.target || y.target)) {
    // What is checked first, then in the order of the film.
    const shown = of.sort((x, y) => Number(y.target) - Number(x.target) || x.n - y.n);
    const first = shown[0].it;
    const { asset } = first;
    const ovIn = (shown.find((u) => u.from === from) ?? shown[0]).tin;
    const ovOut = (shown.find((u) => u.to === to) ?? shown[0]).tout;
    if (!isOwner && shown.some((u) => ctx.isAssetRangeHeld(u.it.asset, ovIn, ovOut))) continue;
    const copy = shown.find((u) => u.it.asset !== asset)?.it.asset;
    const scenes = shown.map((u) => u.it.scene);
    const ovDur = ovOut.sub(ovIn);
    const dup = {
      order: [shown[0].n, shown[1].n],
      asset,
      ...(copy ? { copy } : {}),
      overlap: {
        in: ovIn.toString(),
        out: ovOut.toString(),
        in_s: round6(from),
        out_s: round6(to),
        duration: ovDur.toString(),
        duration_s: round6(ovDur.toNumber()),
      },
      times: shown.length,
      same_scene: scenes.every((s) => s === scenes[0]),
      scenes,
      occurrences: shown.map(({ it: c, tin, tout }) => ({
        scene: c.scene,
        scene_name: sceneNameOf(c.scene),
        asset: c.asset,
        ...(c.shot ? { shot: c.shot } : {}),
        film_in: c.off ? null : c.at.toString(),
        film_out: c.off ? null : c.end.toString(),
        film_in_s: c.off ? null : round6(c.at.toNumber()),
        film_out_s: c.off ? null : round6(c.end.toNumber()),
        part_in_s: round6(c.part_at.toNumber()),
        source_in: tin.toString(),
        source_out: tout.toString(),
        source_in_s: round6(tin.toNumber()),
        source_out_s: round6(tout.toNumber()),
        ...(c.item ? { item: c.item } : {}),
        ...(c.inside ? { inside_piece: true } : {}),
      })),
    };
    const meant = helpers.meantTwice(shown, clipOf);
    if (meant) dup.meant = meant;
    duplicate_footage.push(dup);
    if (!meant) told.set(dup, {
      check: 'duplicate_footage',
      alias: 'clip_used_twice',
      severity: 'warning',
      message: `Source range ${dup.overlap.in_s}-${dup.overlap.out_s} s of ${asset} is shown ${timesSaid(dup.times)}${dup.same_scene ? ' in the same scene' : ' across scenes'}.`,
      scene: targetSceneId ?? first.scene,
      version: targetVersion,
      at_s: first.off ? null : round6(first.at.toNumber()),
      ranges: shown.map((u) => rangeEntry(u.it, sceneNameOf)),
      detail: { asset, overlap: dup.overlap, times: dup.times, same_scene: dup.same_scene, alias: 'clip_used_twice' },
    });
  }
  // In the order of the film.
  duplicate_footage.sort((a, b) => a.order[0] - b.order[0] || a.order[1] - b.order[1]);
  for (const dup of duplicate_footage) if (told.has(dup)) findings.push(told.get(dup));
  return duplicate_footage.map(({ order: _order, ...dup }) => dup);
}

// This many words in a row, said in two clips, may be one moment from two takes or two cameras. Measured on
// written English, for want of speech: 40 to 75 of 100 second takes are found, by how well the words were
// heard, and about 1 in 10 said is another moment, more where phrases are fixed. 4 words: 1 in 4 is wrong;
// 7 words: half as many are found. Too often wrong for a finding.
const SAME_WORDS = 5;

// Shots of two clips in which the same words are said: [{ occurrences: [first, second] }], each as rangeEntry
// gives it. A question for who cuts, no finding: a saying, a song and a sentence somebody likes come back
// too. One that is meant (as in meantTwice) is not asked, nor what near says of two neighbours already.
export function askSameWords({ uses: all, near, isOwner, helpers, ctx, clipOf, sceneNameOf }) {
  const told = new Set(near.map((x) => x.clips.map((c) => `${c.asset} ${c.film_in_s}`).join(' ')));
  const place = (u) => { const r = rangeEntry(u.it, sceneNameOf); return `${r.asset} ${r.film_in_s}`; };
  const by = new Map(); // words in a row: the uses that say them
  const asked = new Map();
  for (const u of picturesOf(all, { isOwner, ctx, clipOf }).sort((a, b) => Number(b.target) - Number(a.target) || a.n - b.n)) {
    const said = helpers.speechInfoOf(u.it.asset).words.filter(([a, b]) => a >= u.from && b <= u.to).sort((a, b) => a[0] - b[0])
      .map((w) => w[2].toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')).filter(Boolean);
    for (let i = 0; i + SAME_WORDS <= said.length; i++) {
      const run = said.slice(i, i + SAME_WORDS);
      // One word over and over is a noise to who wrote it down.
      if (new Set(run).size < SAME_WORDS - 1) continue;
      const key = run.join(' ');
      const first = by.get(key);
      if (!first) { by.set(key, u); continue; }
      if (first.clip === u.clip || !first.target || asked.has(`${first.n} ${u.n}`)) continue;
      if (helpers.meantTwice([first, u], clipOf) || told.has(`${place(first)} ${place(u)}`)) continue;
      asked.set(`${first.n} ${u.n}`, { occurrences: [first, u].map((x) => rangeEntry(x.it, sceneNameOf)) });
    }
  }
  return [...asked.values()];
}

// One clip that comes back after no more than this many other shots is said. Measured on cuts of 60 shots in
// an order nobody chose: with one clip in four used twice, chance alone gives a return after 1 or 2 shots
// 0.8 times in a cut, after up to 3 more than once, and what every cut has by chance says nothing.
const FEW_SHOTS = 2;
// A clip a cut goes back to more often than this is what it is built on (a talk, a song played), and no
// return to it is said.
const MOST_RETURNS = 2;

// The shots of a cut that show a clip again a few shots later, another stretch of it: [{ prev, next, between }].
// Not one whose sound or action ran on under what lies between, as under a cutaway.
function comesBack(items, clipOf) {
  const at = (it, i) => it.shot ?? i;
  const uses = new Map();
  items.forEach((it, i) => {
    if (!it.asset || it.sourceIn === null || it.sourceOut === null) return;
    const k = clipOf(it.asset);
    if (!uses.has(k)) uses.set(k, []);
    uses.get(k).push({ it, n: at(it, i) });
  });
  return [...uses.values()].filter((list) => list.length <= MOST_RETURNS + 1).flatMap((list) => list.slice(1).map((next, i) => {
    const prev = list[i];
    const ran = next.it.sourceIn.sub(prev.it.sourceOut).toNumber() - next.it.at.sub(prev.it.end).toNumber();
    const twice = sharedMoment(...[prev, next].map(({ it }) => ({ from: it.sourceIn.toNumber(), to: it.sourceOut.toNumber() })));
    return { prev: prev.it, next: next.it, between: next.n - prev.n - 1, quiet: !!twice || Math.abs(ran) < SAME_MOMENT_S };
  })).filter((x) => !x.quiet && x.between >= 1 && x.between <= FEW_SHOTS);
}

export function checkAdjacentSameMoment({ mediaActive, isOwner, reader, project, helpers, ctx, clipOf, sceneNameOf, targetVersion, findings }) {
  const adjacent_same_moment = [];
  for (let i = 0; i + 1 < mediaActive.length; i++) {
    const prev = mediaActive[i];
    const next = mediaActive[i + 1];
    if (!isOwner && (prev.held || next.held)) continue;
    const gapBetween = next.at.sub(prev.end).toNumber();
    if (gapBetween > 1.0 || (prev.shot && next.shot && next.shot - prev.shot > 1)) continue;
    if (!prev.asset || !next.asset) continue;

    let why = null;
    const oneClip = clipOf(prev.asset) === clipOf(next.asset);
    if (oneClip && prev.sourceIn !== null && prev.sourceOut !== null && next.sourceIn !== null && next.sourceOut !== null) {
      const a0 = prev.sourceIn.toNumber();
      const a1 = prev.sourceOut.toNumber();
      const b0 = next.sourceIn.toNumber();
      const b1 = next.sourceOut.toNumber();
      // One shot cut in two that runs on, to within what the rule above lets two shots share, is none.
      const contiguous = Math.abs(b0 - a1) < SAME_MOMENT_S;
      if (sharedMoment({ from: a0, to: a1 }, { from: b0, to: b1 })) {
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
    } else if (!oneClip) {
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
  for (const { prev, next, between } of comesBack(mediaActive, clipOf)) {
    if (!isOwner && (prev.held || next.held)) continue;
    const entry = {
      scene: next.scene, scene_name: sceneNameOf(next.scene), film_at_s: round6(next.at.toNumber()),
      reason: `the same clip again after ${between} other shot${between === 1 ? '' : 's'}`, between,
      clips: [rangeEntry(prev, sceneNameOf), rangeEntry(next, sceneNameOf)],
    };
    adjacent_same_moment.push(entry);
    findings.push({
      check: 'adjacent_same_moment', severity: 'info', message: `At ${entry.film_at_s} s: ${entry.reason}.`,
      scene: next.scene, version: targetVersion, at_s: entry.film_at_s, ranges: entry.clips, detail: { reason: entry.reason, between },
    });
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
