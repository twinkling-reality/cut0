// Storyline edit passes: transition removal, clip reordering, cuts/blades, gaps, lifts,
// rolls, slides, insertions, replacements, trims, and slips.

import { Q, nearestFrame, onGrid } from '../../time.mjs';
import { settingsOf } from '../diff.mjs';
import { PRIMARY } from '../timeline.mjs';
import {
  MEDIA, REPLACES, ZERO, NEAR, MOST_DRAGS, SCALED, STRUCTURE,
} from './meta.mjs';

export function createStorylinePass(S) {
  const {
    R, T0, onFrame, tc, srcTc, startsWith, nFrames, fr, len, typed, goto, near, named, scaled, src, has,
    W, before, after, frameHeight, opensAt, landedAt, target, here, connectedHere, covering, now, asNew,
    used, unsupported, byId, others, edit, staged, cannot, takes,
    newLines, gapFor, liftFor, sameGap, rolls, slides, reorders, outOf, cutOf,
  } = S;

  // ---- 1. transitions the new version does without, where they are before anything moves ----
  function removeTransition(c) {
    const o = before.get(c.id);
    const w = W.pointOf(c.id);
    W.deleteTransition(c.id);
    edit(`Remove the transition at ${tc(w)}`, ['transitionDelete'], [{ do: `Select the transition at ${tc(w)} and press Delete.`, why: o?.edge ? `to ${o.edge === 'start' ? 'open' : 'close'} with no transition` : 'to cut straight from one shot to the next',
      check: o?.edge ? `no transition is at ${tc(w)}` : `the shots meet at ${tc(w)} with no transition`, panel: 'timeline', control: 'Delete', at: w, technique: o?.edge ? undefined : 'hard-cut', action: { op: 'deleteTransition', at: tc(w) } }], c);
  }

  // ---- 2. clips that change places in their storyline: one drag each, connected storylines first ----
  function reorderPass() {
    for (const k of [...reorders.keys()].sort((x, y) => (x === PRIMARY) - (y === PRIMARY))) {
      const moving = reorders.get(k);
      if (!W.lines.has(k)) { for (const m of moving.values()) cannot(m, `a clip that changes places in a storyline cut0 cannot follow, at ${m.tc}`); continue; }
      const there = new Set(W.line(k));
      const order = (newLines.get(k) ?? []).filter((id) => there.has(id));
      const where = k === PRIMARY ? 'primary storyline' : `storyline at ${tc(W.start(k))}`;
      const many = moving.size > MOST_DRAGS;
      if (many) unsupported.push({ step: 'item.moved', at: tc(W.start(W.line(k)[0])), text: `cut0 cannot turn this change into Final Cut steps: ${moving.size} clips change places in the ${where}, more than the ${MOST_DRAGS} drags cut0 gives. Before the other steps, put the clips of the ${where} in the new version's order.` });
      order.forEach((id, i) => {
        if (!moving.has(id)) return;
        const pred = i ? order[i - 1] : null;
        // past the drags cut0 gives, the working copy is put in order with no step
        if (many) { takes(W.moveAfter(id, pred, k)); used.add(moving.get(id)); return; }
        const o = W.get(id); const opens = has(o.src) ? srcTc(opensAt(id), o) : null;
        const from = W.start(id); const tg = target(id);
        const onto = pred ? `to just after ${here(pred)}` : `to the start of the ${where}`;
        const action = { op: 'moveAfter', target: tg, after: pred ? target(pred) : null, line: k === PRIMARY ? null : tc(W.start(k)) };
        takes(S.ripple((t) => t.moveAfter(id, pred, k), id));
        const at = W.start(id);
        edit(`Move ${named(o)} to ${tc(at)}`, ['arrange'], [{
          do: `Drag ${named(o)}${opens ? ` (the one that opens on ${opens} of its source)` : ''} at ${tc(from)} ${onto}, so it starts at ${tc(at)}.`,
          why: 'the new version plays it in another place in its storyline; clips that change places are moved first', check: `${named(o)} starts at ${tc(at)}`,
          panel: 'timeline', control: 'Drag in the timeline', at, action: { ...action, to: tc(at) },
        }], moving.get(id));
      });
    }
  }

  // ---- 3. each storyline, from its start to its end, in the new version's order ----
  function blade(at, on) {
    const which = covering(at).length > 1 ? `select ${here(on)}` : 'select the clip under it';
    return { do: `${goto(at)}, ${which}, and choose Trim > Blade (Command-B).`, why: `to cut ${named(W.get(on))} in two at ${tc(at)}`,
      check: `a new edit point shows at ${tc(at)}, with the same media on both sides`, panel: 'timeline', control: 'Trim > Blade', at, action: { op: 'blade', at: tc(at), target: target(on) } };
  }
  // A cut clip, from its first piece to its last: a blade at each edit point, and two blades and a
  // delete where a moment of the source between two pieces is taken out (a jump cut). The moment
  // taken out is as long in the timeline as in the clip's own time, which a time map turns into
  // more or less of the source.
  const ownIn = (p) => p.item?._retime?.start ?? p.sourceIn;
  const ownOut = (p) => (p.item?._retime ? p.item._retime.start.add(p.duration) : p.sourceOut);
  function doCut(cut) {
    const { t, chain, n, parts, later } = cut;
    cut.done = true;
    const id = t.id;
    if (!W.has(id)) { cannot(t, `a blade of a clip cut0 cannot follow, at ${t.tc}`); for (const x of chain) used.add(x.a); return; }
    if (W.get(id).item?.retimed && !W.get(id).map) { cannot(t, `a blade of the retimed clip at ${tc(W.start(id))}: cut0 does not read the speed of a clip from a library read`); for (const x of chain) used.add(x.a); return; }
    // Settings every piece has are made on the clip before the blades, so each piece has them.
    if (later && chain.every((x) => !settingsOf(x.p.item, { frameHeight, from: n.item }).length)) {
      for (const c of others(t)) if (!STRUCTURE.test(c.step)) S.setting(c);
      for (const x of chain) for (const c of others(x.a)) if (!STRUCTURE.test(c.step)) used.add(c);
    }
    let rest = id;
    parts.forEach((part, i) => {
      if (i === parts.length - 1) return;
      const next = parts[i + 1];
      const last = i === parts.length - 2;
      const restId = last ? next.id : `${id}#${i + 1}`;
      const k = part.p.duration;
      const gap = Q.of(ownIn(next.p)).sub(ownOut(part.p));
      const at = W.start(rest).add(k);
      const what = named(part.p);
      const one = blade(at, rest);
      const consumed = last ? [t, ...chain.map((x) => x.a)] : [];
      if (gap.toNumber() < NEAR) {
        W.blade(rest, k, part.id, restId);
        rest = restId;
        edit(`Cut ${what} in two at ${tc(at)}`, ['blade', 'timecode'], [one], ...consumed);
        return;
      }
      const mid = `${id}#${i + 1}r`; const out = `${id}#${i + 1}out`;
      W.blade(rest, k, part.id, mid);
      const two = blade(at.add(gap), mid);
      W.blade(mid, gap, out, restId);
      rest = restId;
      const del = { do: `Select the ${fr(gap)} piece between ${tc(at)} and ${tc(at.add(gap))} and choose Edit > Delete (Delete).`, why: `to take out the moment between ${srcTc(src(part.p).out, part.p)} and ${srcTc(next.p.sourceIn, next.p)} of its source, so two moments of the same shot meet`,
        check: `at ${tc(at)} the clip jumps from ${srcTc(src(part.p).out, part.p)} to ${srcTc(next.p.sourceIn, next.p)} of its source`, panel: 'timeline', control: 'Edit > Delete', at, technique: 'jump-cut', action: { op: 'delete', target: target(out) } };
      // Delete takes a clip's connected items with it (remove-clips-from-projects-verc5d34129): what
      // the new version keeps on the piece that goes is dragged to its place first, and a storyline
      // on it that the new version does without gives up the clips it keeps
      const keep = () => W.get(out).kids.filter((x) => after.has(x) && W.has(after.get(x).parent));
      const kept = (y) => W.line(y).filter((k) => outOf.has(k) && W.has(after.get(k).parent));
      const holds = W.get(out).kids.filter((y) => W.get(y).kind === 'storyline' && !after.has(y) && kept(y).length);
      if (keep().length || holds.length) {
        edit(`Cut ${what} at ${tc(at)} and ${tc(at.add(gap))}`, ['blade', 'timecode'], [one, two]);
        for (const y of holds) if (!S.breakOne(y)) for (const k of kept(y)) S.dragOut(outOf.get(k));
        for (const x of keep()) {
          const n = after.get(x); const T = S.connectAt(n); const end = T.add(W.duration(x));
          const moves = (byId.get(x) ?? []).filter((c) => !used.has(c) && c.step === 'item.moved');
          if (S.makeRoom(n.lane, T, end, x)) S.shift(x, T, n.lane, null, moves);
          else S.shift(x, T, S.freeLane(W.get(x).lane, T, end, x), 'to take it off the piece that goes while its place is held; it goes to its place next');
        }
        takes(S.ripple((t) => t.delete(out), out));
        edit(`Take ${len(gap)} out of ${what} at ${tc(at)}`, ['remove'], [del], ...consumed);
        return;
      }
      const blades = [one, two];
      takes(staged(() => edit(`Cut ${what} at ${tc(at)} and ${tc(at.add(gap))}`, ['blade', 'timecode'], blades.splice(0)), () => S.ripple((t) => t.delete(out), out)));
      edit(`Take ${len(gap)} out of ${what} at ${tc(at)}`, blades.length ? ['blade', 'timecode', 'remove'] : ['remove'], [...blades, del], ...consumed);
    });
  }
  const addedOf = (id) => (byId.get(id) ?? []).filter((x) => x.step === `${x.kind}.added`);
  function doGap(gid) {
    const r = gapFor.get(gid);
    if (!W.has(r.id)) { cannot(r, `a clip replaced with a gap that cut0 cannot follow, at ${r.tc}`); return; }
    const w = W.start(r.id); const what = here(r.id); const tg = target(r.id); const d = W.get(r.id).dur; const x = W.get(r.id);
    takes(W.replaceWithGap(r.id, gid, after.get(gid).item));
    edit(`Replace ${named(x)} at ${tc(w)} with a gap`, ['remove'], [{
      do: `Select ${what} and choose Edit > Replace with Gap (Shift-Delete).`, why: 'to take the clip out without moving what comes after it or the clips connected to it',
      check: `a ${len(d)} gap is at ${tc(w)} and the clips after it have not moved`, panel: 'timeline', control: 'Edit > Replace with Gap', at: w, action: { op: 'replaceWithGap', target: tg },
    }], r, ...addedOf(gid));
  }
  function doLift(gid) {
    const m = liftFor.get(gid);
    const x = W.get(m.id); const w = W.start(m.id); const what = here(m.id); const tg = target(m.id);
    // it goes to lane 1 over its place: what holds that moves first
    if (!S.makeRoom(1, w, w.add(x.dur), m.id)) { cannot(m, `${what} lifted out of the storyline into lane 1, where ${S.holders(1, w, w.add(x.dur)).map((k) => here(k)).join(' and ')} stays. Check: ${asNew(m.id)}.`); return; }
    W.lift(m.id, gid, after.get(gid).item);
    edit(`Lift ${named(x)} out of the storyline at ${tc(w)}`, ['arrange'], [{
      do: `Select ${what} and choose Edit > Lift from Storyline (Option-Command-Up Arrow).`, why: 'to keep the clip where it plays, connected above the storyline, with a gap in its place',
      check: `the clip is connected above a gap at ${tc(w)}`, panel: 'timeline', control: 'Edit > Lift from Storyline', at: w, action: { op: 'lift', target: tg },
    }], m, ...addedOf(gid));
  }
  function doSameGap(gid) {
    const r = sameGap.get(gid);
    W.rename(r.id, gid);
    for (const c of [r, ...addedOf(gid)]) used.add(c);
    if (!near(W.get(gid).dur, after.get(gid).duration)) changeDuration(gid, after.get(gid).duration, null);
  }
  function changeDuration(id, d, c) {
    S.keepMarks(id, ZERO, d);
    const what = here(id); const tg = target(id); const s0 = W.start(id); const x = W.get(id);
    S.along(id, (t) => t.setDuration(id, d));
    edit(`Make ${named(x)} at ${tc(s0)} ${len(d)} long`, [x.kind === 'transition' ? 'transitionTime' : 'trim'], [{
      do: `Select ${what}, choose Modify > Change Duration (Control-D), type ${typed(d)}, and press Return.`, why: 'to give it the new version\'s length',
      check: `${named(x)} is ${len(d)} long`, panel: 'timeline', control: 'Modify > Change Duration', value: len(d), at: s0, action: { op: 'changeDuration', target: tg, frames: nFrames(d) },
    }], ...(c ? [c] : []));
  }
  function doRoll({ x, y, d }) {
    // not side by side yet (a clip between them goes later): each is trimmed on its own
    if (W.after(x.c.id) !== y.c.id) return;
    S.keepMarks(x.c.id, ZERO, W.get(x.c.id).dur.add(d));
    S.keepMarks(y.c.id, d, W.get(y.c.id).dur);
    const from = W.end(x.c.id); const to = from.add(d);
    S.ripple((t) => t.roll(x.c.id, d), x.c.id, y.c.id);
    edit(`Roll the edit point at ${tc(from)} to ${tc(to)}`, ['roll', 'trim'], [{
      do: `Press T for the Trim tool, click the edit point at ${tc(from)} so both sides are selected, move the playhead to ${tc(to)}, and choose Trim > Extend Edit (Shift-X).`,
      why: `to move the cut ${fr(d)} ${d.n > 0n ? 'later' : 'earlier'} without changing the length of the timeline`,
      check: `the edit point is at ${tc(to)} and the timeline is as long as before`, panel: 'timeline', control: 'Trim > Extend Edit', at: to, action: { op: 'roll', at: tc(from), to: tc(to) },
    }], x.c, y.c);
  }
  function doSlide({ x, mid, z, d }) {
    if (W.before(mid.id) !== x.c.id || W.after(mid.id) !== z.c.id) return;
    S.keepMarks(x.c.id, ZERO, W.get(x.c.id).dur.add(d));
    S.keepMarks(z.c.id, d, W.get(z.c.id).dur);
    const from = W.start(mid.id); const what = here(mid.id); const tg = target(mid.id);
    S.ripple((t) => t.slide(mid.id, d), mid.id);
    const at = W.start(mid.id);
    edit(`Slide ${named(mid)} ${fr(d)} ${d.n > 0n ? 'later' : 'earlier'}`, ['slide'], [{
      do: `Press T for the Trim tool and Option-drag ${what} ${d.n > 0n ? 'right' : 'left'} until it starts at ${tc(at)}.`,
      why: 'to move the clip along the timeline while the clips on each side give or take the frames',
      check: `the clip starts at ${tc(at)}, keeps its frames, and the timeline is as long as before`, panel: 'timeline', control: 'Trim tool (Option-drag)', at, action: { op: 'slide', target: tg, frames: Number(nearestFrame(d, R)) },
    }], x.c, z.c);
  }
  // A kept item of a storyline: its replacement, speed, trims and slip, as the working copy has it.
  function structure(id) {
    if (rolls.has(id)) doRoll(rolls.get(id));
    if (slides.has(id)) doSlide(slides.get(id));
    if (W.get(id).kind === 'gap') {
      for (const c of (byId.get(id) ?? []).filter((y) => !used.has(y))) if (c.step.startsWith('gap.')) used.add(c);
      if (!near(W.get(id).dur, after.get(id).duration)) changeDuration(id, after.get(id).duration, null);
      return;
    }
    const list = () => (byId.get(id) ?? []).filter((c) => !used.has(c));
    for (const c of list()) if (!used.has(c) && REPLACES.has(c.step)) replacedStep(c, id);
    for (const c of list()) if (!used.has(c) && c.step === 'parameter.changed' && /retim/i.test(c.effect ?? '')) S.speedStep(c, id);
    for (const c of list()) if (!used.has(c) && /\.(trimmed|resized)$/.test(c.step)) lengthStep(c, id);
    for (const c of list()) if (!used.has(c) && c.step === 'clip.slipped') slipStep(c, id);
  }
  function storylinePass() {
    for (const [k, ids] of newLines) {
      if (!W.lines.has(k)) continue;
      for (const id of ids) {
        if (cutOf.has(id)) { if (!cutOf.get(id).done) doCut(cutOf.get(id)); continue; }
        if (gapFor.has(id)) { doGap(id); continue; }
        if (liftFor.has(id)) { doLift(id); continue; }
        if (sameGap.has(id)) { doSameGap(id); continue; }
        if (W.has(id)) { const x = W.get(id); if (x.line === k || ((x.line === null || (k === PRIMARY && x.line !== PRIMARY)) && dragIn(id, k))) structure(id); continue; }
        if (!before.has(id)) for (const c of addedOf(id)) if (!used.has(c)) addInto(c, id, k);
      }
    }
  }

  // A connected clip, or a clip of a connected storyline, the new version plays in the primary
  // storyline: dragged to the edit point just after the item before it there, which inserts it
  // (its trims follow, as a kept item's).
  function dragIn(id, k) {
    const moves = (byId.get(id) ?? []).filter((c) => !used.has(c) && c.step === 'item.moved');
    if (k !== PRIMARY) { for (const c of moves) cannot(c, `${named(W.get(id))} at ${tc(W.start(id))} goes from its connected place into a connected storyline`); return false; }
    const L = W.line(k);
    const order = newLines.get(k);
    let i = order.indexOf(id) - 1;
    while (i >= 0 && !L.includes(order[i])) i--;
    const pred = i < 0 ? null : order[i];
    const index = pred === null ? 0 : L.indexOf(pred) + 1;
    const t = pred === null ? W.base : W.end(pred);
    const x = W.get(id); const what = x.line === null ? connectedHere(id, { lane: true }) : here(id); const tg = target(id); const opens = has(x.src) ? srcTc(opensAt(id), x) : null;
    const onto = pred === null ? 'at the start of the primary storyline' : `just after ${here(pred)}`;
    takes(S.ripple((t) => t.moveIn(id, k, index), id, k));
    edit(`Move ${named(x)} into the primary storyline at ${tc(t)}`, ['arrange'], [{
      do: `Drag ${what}${opens ? ` (the one that opens on ${opens} of its source)` : ''} into the primary storyline, to the edit point at ${tc(t)} ${onto}.`,
      why: 'the new version plays it in the primary storyline; dragged to an edit point there, it is inserted', check: `${named(x)} starts at ${tc(t)} in the primary storyline, and what came after it there starts ${fr(x.dur)} later`,
      panel: 'timeline', control: 'Drag in the timeline', at: t, action: { op: 'dragIn', target: tg, at: tc(t) },
    }], ...moves);
    return true;
  }

  // The source range of a clip to add, by its first and last frame of the source: the guide does
  // not say whether the end O sets takes in the frame under the playhead, so the steps name the
  // last frame the range holds. Its length is the clip's in the timeline before any speed change;
  // from a medium at another rate, the range comes to the nearest whole frame of the project's
  // rate (length), which fit() then makes the clip's.
  function markStep(n, why) {
    const own = n.sourceRate ?? R;
    const span = n.sourceOut.sub(n.sourceIn);
    const want = nFrames(span);
    const inTimeline = (k) => Number(onGrid(k, own).mul(R).roundHalfUp());
    const near0 = nearestFrame(span, own);
    const frames = [near0, near0 - 1n, near0 + 1n].find((k) => k > 0n && inTimeline(k) === want) ?? (near0 > 1n ? near0 : 1n);
    const last = onGrid(nearestFrame(n.sourceIn, own) + frames - 1n, own);
    const length = onGrid(inTimeline(frames), R);
    const long = own.eq(R) ? `, ${len(span)} long` : `, which is ${len(length)} in the timeline`;
    return { length, do: `In the browser, select ${named(n)} and mark the range that starts on frame ${srcTc(n.sourceIn, n)} and ends with frame ${srcTc(last, n)} of its source${long}: press I on its first frame, then O to end the range with its last frame.`, why,
      check: `the range runs from ${srcTc(n.sourceIn, n)} through ${srcTc(last, n)}${long}`, panel: 'browser', control: 'Mark > Set Range Start, Mark > Set Range End', at: n.start,
      action: { op: 'mark', asset: n.assets?.[0] ?? null, first: srcTc(n.sourceIn, n), last: srcTc(last, n) } };
  }
  // A clip from a range whose length in the timeline is not the new version's: its end trimmed to it.
  function fit(id, span, at) {
    const d = span.sub(W.get(id).dur);
    if (near(d, 0)) return [];
    const by = d.n < 0n ? d.mul(-1) : d;
    const step = { do: `Trim the end of ${here(id)} until it is ${len(span)} long: click its end edge (at ${tc(W.end(id))}) so it highlights, type ${d.n < 0n ? '-' : '+'}${typed(by)} (${fr(by)}), and press Return.`, why: 'whole frames of its source do not come to the new version\'s length at the project\'s frame rate',
      check: `the clip is ${len(span)} long`, panel: 'timeline', control: 'Clip edge, then + or - and a duration', at, action: { op: 'trimEdge', target: target(id), edge: 'end', frames: (d.n < 0n ? -1 : 1) * nFrames(by) } };
    S.along(id, (t) => t.setDuration(id, span));
    return [step];
  }
  // A new item of a storyline, just after the item before it in the new version, which is there by now.
  function addInto(c, id, k) {
    const n = after.get(id);
    const L = W.line(k);
    const order = newLines.get(k);
    let i = order.indexOf(id) - 1;
    while (i >= 0 && !L.includes(order[i])) i--;
    const index = i < 0 ? 0 : L.indexOf(order[i]) + 1;
    const t = index === 0 ? (k === PRIMARY ? W.base : W.start(k)) : W.end(L[index - 1]);
    const story = k === PRIMARY ? '' : `, select the storyline at ${tc(W.start(k))}`;
    const storyline = k === PRIMARY ? null : tc(W.start(k));
    const node = { id, kind: n.kind, assets: n.assets, src: n.sourceIn, item: n.item, sourceRate: n.sourceRate, sourceDrop: n.sourceDrop };
    if (MEDIA.has(n.kind)) {
      if (n.sourceIn === null) { cannot(c, `a new ${n.kind} at ${tc(t)} whose source range is not known`); return; }
      if (scaled(n)) { cannot(c, `a new ${n.kind} at ${tc(t)}: ${SCALED}`); return; }
      const span = n.sourceOut.sub(n.sourceIn);
      const mark = markStep({ ...n, start: t }, 'to pick the part of the source the new version uses');
      const append = k === PRIMARY && index === L.length;
      const cmd = append
        ? { do: 'Choose Edit > Append to Storyline (E).', why: 'to add the clip at the end of the storyline', check: `the clip is at ${tc(t)}, ${len(mark.length)} long, at the end of the storyline`, control: 'Edit > Append to Storyline', action: { op: 'append' } }
        : { do: `${goto(t)}${story}, then choose Edit > Insert (W).`, why: 'to add the clip here and move what comes after it later', check: `the clip is at ${tc(t)}, ${len(mark.length)} long, and what was there now starts ${fr(mark.length)} later`, control: 'Edit > Insert', action: { op: 'insert', at: tc(t), storyline } };
      takes(S.ripple((t) => t.insert(k, index, { ...node, dur: mark.length }), k));
      const label = `Add ${named(n)} at ${tc(t)}`; const pages = append ? ['range', 'append'] : ['range', 'insert', 'timecode'];
      const made = [mark, { ...cmd, panel: 'timeline', at: t }];
      const trim = staged(() => edit(label, pages, made.splice(0), c), () => fit(id, span, t));
      edit(made.length ? label : `Trim ${named(n)} at ${tc(W.start(id))}`, made.length ? pages : ['trim'], [...made, ...trim], c);
      for (const s of others(c)) if (s.step === 'parameter.changed' && /retim/i.test(s.effect ?? '')) S.speedStep(s, id);
      return;
    }
    const d = n.duration;
    const length = { do: `Select it, choose Modify > Change Duration (Control-D), type ${typed(d)}, and press Return.`, why: 'to give it the new version\'s length', check: `it is ${len(d)} long`, panel: 'timeline', control: 'Modify > Change Duration', value: len(d), at: t, action: { op: 'changeDuration', target: null, frames: nFrames(d) } };
    if (n.kind === 'gap') {
      takes(S.ripple((t) => t.insert(k, index, { ...node, src: null, dur: d }), k));
      edit(`Add a gap at ${tc(t)}`, ['insert', 'trim', 'timecode'], [
        { do: `${goto(t)}${story}, then choose Edit > Insert Generator > Gap (Option-W).`, why: 'to leave room with nothing in it', check: `a gap starts at ${tc(t)}`, panel: 'timeline', control: 'Edit > Insert Generator > Gap', at: t, action: { op: 'insertGap', at: tc(t), storyline } },
        length,
      ], c);
      return;
    }
    if (n.kind === 'title' || n.kind === 'generator') {
      const tpl = n.item?.template ?? c.template ?? null;
      const what = n.kind === 'title' ? 'title template' : 'generator';
      const own = !tpl || n.item?._ownTemplate;
      takes(S.ripple((t) => t.insert(k, index, { ...node, src: null, dur: d }), k));
      edit(`Add ${n.kind === 'title' ? 'a title' : 'a generator'} at ${tc(t)}`, ['title', 'trim'], [
        { do: `Open the Titles and Generators sidebar (Option-Command-1), find ${own ? `the ${what} of your own the new version uses (cut0 does not show its name)` : `"${tpl}"`}, and drag it to the edit point at ${tc(t)}${story ? ` in the storyline at ${storyline}` : ''}${n.kind === 'title' ? '; then type the title\'s text (cut0 does not read title text)' : ''}.`,
          why: n.kind === 'title' ? 'to put words on screen here, in the storyline' : 'to add the generator here, in the storyline', check: `${own ? `the ${n.kind}` : `"${tpl}"`} is in the storyline at ${tc(t)}`,
          panel: 'Titles and Generators sidebar', control: 'Titles and Generators sidebar', value: own ? undefined : tpl, at: t, technique: n.kind === 'title' ? 'title-card' : undefined, action: { op: 'insertTitle', at: tc(t), storyline, kind: n.kind } },
        length,
      ], c);
      return;
    }
    cannot(c, `a new ${n.kind} at ${tc(t)}`);
  }
  function replacedStep(c, id) {
    const n = now(id);
    const extra = others(c);
    const slip = extra.find((x) => x.step === 'clip.slipped');
    if (c.step === 'clip.replaced' && slip && extra.length === 1) { slipStep(slip, id, c); return; }
    const w = W.start(id); const what = here(id); const tg = target(id);
    if (n.kind === 'title' || n.kind === 'generator') {
      const tpl = n.item?.template ?? null;
      const own = !tpl || n.item?._ownTemplate;
      const kind = n.kind === 'title' ? 'title template' : 'generator';
      S.along(id, (t) => t.replace(id, { assets: null, src: null, dur: n.duration, item: n.item }));
      edit(`Change the ${n.kind} at ${tc(w)} to ${own ? `a ${kind} of your own` : `"${tpl}"`}`, ['title', 'replace', 'trim'], [
        { do: `Open the Titles and Generators sidebar (Option-Command-1), find ${own ? `the ${kind} of your own the new version uses (cut0 does not show its name)` : `"${tpl}"`}, drag it onto ${what}, and choose Replace from Start${n.kind === 'title' ? '; then type the title\'s text (cut0 does not read title text)' : ''}.`, why: `to put the new template in its place at the length the ${n.kind} has, as the guide gives no length for a new one`,
          check: `${own ? `the ${n.kind}` : `"${tpl}"`} is at ${tc(w)}`, panel: 'Titles and Generators sidebar', control: 'Replace from Start', value: own ? undefined : tpl, at: w, technique: n.kind === 'title' ? 'title-card' : undefined, action: { op: 'replaceTitle', target: tg } },
        { do: `Select it, choose Modify > Change Duration (Control-D), type ${typed(n.duration)}, and press Return.`, why: 'to give it the new version\'s length', check: `it is ${len(n.duration)} long`, panel: 'timeline', control: 'Modify > Change Duration', value: len(n.duration), at: w, action: { op: 'changeDuration', target: null, frames: nFrames(n.duration) } },
      ], c, ...extra.filter((x) => ['template.changed', 'title.textChanged', 'title.resized'].includes(x.step)));
      return;
    }
    if (n.sourceIn === null) { cannot(c, `a replaced ${n.kind} at ${tc(w)} whose source range is not known`); return; }
    if (scaled(n)) { cannot(c, `a replaced ${n.kind} at ${tc(w)}: ${SCALED}`); return; }
    // Replace gives the clip the length of the range marked, so its trim and new source are made by it.
    const span = n.sourceOut.sub(n.sourceIn);
    const mark = markStep({ ...n, start: w }, 'to pick the part of the source that goes in its place');
    S.along(id, (t) => t.replace(id, { assets: n.assets, src: n.sourceIn, dur: mark.length, item: n.item, sourceRate: n.sourceRate, sourceDrop: n.sourceDrop }));
    const made = [mark,
      { do: `Drag it onto ${what} and choose Replace (or select that clip and press Shift-R).`, why: 'to swap the clip for the range marked, at the range\'s length', check: `${named(n)} is at ${tc(w)}, ${len(mark.length)} long`, panel: 'timeline', control: 'Replace', at: w, action: { op: 'replace', target: tg } }];
    const also = extra.filter((x) => ['clip.trimmed', 'clip.slipped', 'clip.sourceChanged'].includes(x.step));
    const trim = staged(() => edit(`Replace the clip at ${tc(w)}`, ['replace', 'range'], made.splice(0), c, ...also), () => fit(id, span, w));
    edit(made.length ? `Replace the clip at ${tc(w)}` : `Trim ${named(n)} at ${tc(W.start(id))}`, made.length ? ['replace', 'range'] : ['trim'], [...made, ...trim], c, ...also);
  }
  // A trim, from where the clip's edges are in the working copy. A clip in a storyline ripples: its
  // start stays put and what comes after it moves. A connected clip does not: trimming its start
  // moves its start.
  function lengthStep(c, id) {
    const n = after.get(id); const x = W.get(id);
    if (!MEDIA.has(n.kind) || !has(x.src) || n.sourceIn === null) { changeDuration(id, n.duration, c); return; }
    if (before.get(id)?.item.retimed || n.item.retimed) { cannot(c, `a trim of the retimed clip at ${tc(W.start(id))}, from ${JSON.stringify(c.from)} to ${JSON.stringify(c.to)} in seconds of its source: cut0 does not work out the timeline frames of a trim through a speed change`); return; }
    if (scaled(n)) { cannot(c, `a trim of the clip at ${tc(W.start(id))}: ${SCALED}`); return; }
    const list = [];
    const connected = x.line === null;
    const dIn = n.sourceIn.sub(x.src);
    // A trim moves an edge by whole frames of the project. From a medium at another rate, the
    // nearest whole number of them lands less than half a frame of the source away, or the trim is
    // named: at half a frame, which source frame it lands on is a tie.
    const off = dIn.sub(onGrid(nFrames(dIn), R));
    if ((off.n < 0n ? off.mul(-1) : off).cmp(new Q(1n).div(n.sourceRate ?? R).div(2n)) >= 0) {
      const s0 = W.start(id); const end = (connected ? s0.add(dIn) : s0).add(n.duration); const mark = markStep({ ...n, start: s0 }, '');
      cannot(c, `a trim of the start of the clip at ${tc(s0)} to ${srcTc(n.sourceIn, n)} of its source, ${Math.abs(dIn.mul(R).toNumber()).toFixed(2)} frames from where it starts: not a whole number of the project's frames, and the nearest whole number lands half a frame of its source or more away, so cut0 does not say which frame Final Cut Pro lands on. Check: it opens on ${srcTc(n.sourceIn, n)} of its source and ends at ${tc(end)}, ${len(n.duration)} long. Replace lands it there exactly: in the browser, select ${named(n)} and mark the range that starts on frame ${mark.action.first} and ends with frame ${mark.action.last} of its source, then select the clip in the timeline and press Shift-R${near(mark.length, n.duration) ? '' : `, and trim its end until it is ${len(n.duration)} long`}.`);
      return;
    }
    S.keepMarks(id, dIn, dIn.add(n.duration));
    const give = () => { if (list.length) edit(`Trim ${named(n)} at ${tc(W.start(id))}`, ['trim', 'timecode'], list.splice(0), c); };
    if (!near(dIn, 0)) {
      const s0 = W.start(id); const tg = target(id); const what = here(id);
      // the trim moves the start by the whole frames of the project the step names, which from a
      // medium at another rate may land it between two frames of its source, less than half a frame
      // from the new version's in-point: the clip opens where it lands (opensAt), and what rides on
      // it moves by those frames
      const whole = dIn.n > 0n ? onFrame(T0.add(s0).add(dIn), R).sub(onFrame(T0.add(s0), R)) : onFrame(dIn.mul(-1), R).mul(-1);
      const from = x.src.add(whole);
      const lands = startsWith(from, n);
      let one;
      if (dIn.n > 0n) {
        // what is connected to its content moves back with it: one the trim would take before the
        // timeline's start moves later first, so the trim leaves it where it is
        if (!connected) for (const k of [...W.get(id).kids]) if (W.start(k).sub(whole).cmp(W.base) < 0) S.nudgeConnected(k, whole, 'so the trim, which takes it back with the clip\'s content, leaves it where it is');
        const at = s0.add(whole);
        one = { do: `${goto(at)} (the frame that now opens the clip), select ${what}, and choose Trim > Trim Start (Option-[).`, why: `to start the clip ${fr(dIn)} later in its source, at ${srcTc(n.sourceIn, n)}`,
          check: `the clip ${connected ? `starts at ${tc(at)}` : `starts at ${tc(s0)}`} ${lands} of its source`, panel: 'timeline', control: 'Trim > Trim Start', at, action: { op: 'trimStart', target: tg, at: tc(at) } };
      } else {
        one = { do: `Click the start edge of ${what} so it highlights, type -${typed(dIn.mul(-1))} (${fr(dIn.mul(-1))}), and press Return.`, why: `to start the clip ${fr(dIn.mul(-1))} earlier in its source, at ${srcTc(n.sourceIn, n)}`,
          check: `the clip starts${connected ? ` at ${tc(s0.add(whole))}` : ''} ${lands} of its source`, panel: 'timeline', control: 'Clip edge, then + or - and a duration', at: s0, action: { op: 'trimEdge', target: tg, edge: 'start', frames: -nFrames(dIn.mul(-1)) } };
      }
      staged(give, () => { S.along(id, (t) => t.trimStart(id, dIn, whole)); if (!from.eq(W.get(id).src)) landedAt.set(id, { from, src: W.get(id).src }); });
      list.push(one);
    }
    const dOut = n.sourceIn.add(n.duration).sub(W.get(id).src.add(W.get(id).dur));
    if (!near(dOut, 0)) {
      const tg = target(id); const e = W.end(id); const what = here(id);
      // from the length the owner has, which a start trim between frames of the source leaves
      const at = W.start(id).add(n.duration); const more = n.duration.sub(W.duration(id));
      const two = more.n < 0n
        ? { do: `${goto(at)}, select ${what}, and choose Trim > Trim End (Option-]).`, why: `to end the clip ${fr(more.mul(-1))} sooner`, check: `the clip ends at ${tc(at)}, ${len(n.duration)} long`, panel: 'timeline', control: 'Trim > Trim End', at, action: { op: 'trimEnd', target: tg, at: tc(at) } }
        : { do: `Click the end edge of ${what} (at ${tc(e)}) so it highlights, type +${typed(more)} (${fr(more)}), and press Return.`, why: `to let the clip run ${fr(more)} longer`, check: `the clip ends at ${tc(at)}, ${len(n.duration)} long`, panel: 'timeline', control: 'Clip edge, then + or - and a duration', at: e, action: { op: 'trimEdge', target: tg, edge: 'end', frames: nFrames(more) } };
      staged(give, () => S.along(id, (t) => t.setDuration(id, n.duration)));
      if (nFrames(more) !== 0) list.push(two);
    }
    give();
    used.add(c);
  }
  function slipStep(c, id, ...also) {
    const n = after.get(id);
    if (!has(n.sourceIn)) { cannot(c, `a slip at ${tc(W.start(id))} whose source is not known`); return; }
    if (scaled(n)) { cannot(c, `a slip of the clip at ${tc(W.start(id))}: ${SCALED}`); return; }
    const w = W.start(id); const what = here(id); const tg = target(id);
    W.slip(id, n.sourceIn, n.item?._retime ?? null);
    edit(`Slip ${named(n)} at ${tc(w)}`, ['slip'], [{
      do: `Press T for the Trim tool and drag inside ${what} until the first frame is ${srcTc(n.sourceIn, n)} of its source (Comma and Period move it a frame at a time).`,
      why: 'to show another part of the source without moving or resizing the clip', check: `the clip still starts at ${tc(w)} and is ${len(W.get(id).dur)} long, opening on ${srcTc(n.sourceIn, n)} of its source`,
      panel: 'timeline', control: 'Trim tool', at: w, action: { op: 'slip', target: tg, source: srcTc(n.sourceIn, n) },
    }], c, ...also);
  }

  return {
    removeTransition,
    reorderPass,
    addedOf,
    storylinePass,
    markStep,
    fit,
    replacedStep,
    lengthStep,
    slipStep,
  };
}
