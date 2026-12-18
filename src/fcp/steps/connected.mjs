// Connected-item lane choreography, storyline deletes, and transition placement passes.

import { Q, onGrid } from '../../time.mjs';
import { PRIMARY } from '../timeline.mjs';
import {
  MEDIA, REPLACES, ZERO, NEW_LANE, SCALED, STRUCTURE, effectName,
} from './meta.mjs';

export function createConnectedPass(S) {
  const {
    R, onFrame, tc, srcTc, nFrames, fr, len, typed, goto, near, named, ownEffect, shown, plain, scaled, has,
    W, want, before, after, opensAt, target, here, connectedName, connectedHere, asNew,
    used, byId, others, edit, back, flush, cannot, takes,
    outOf, cutOf,
  } = S;

  // ---- 4. connected items: what goes, what comes, and what moves, now each storyline is in place ----
  // Final Cut Pro moves a connected item that lands over another in its lane to another lane, and
  // its guide does not say which. So a step puts a connected item only where its lane is free over
  // it: what holds that place moves first, and of two that take each other's place, one waits in a
  // lane neither version uses. Two that share time in that lane in either version may be over each
  // other; the step that puts them so says to look where Final Cut Pro puts them.
  const usedLanes = [...before.values(), ...after.values()].filter((p) => p.rel === 'connected').map((p) => p.lane);
  const TOP = Math.max(1, ...usedLanes); const BOTTOM = Math.min(-1, ...usedLanes);
  const placed = new Set(); // connected items done with, in the new version's place
  let listed = false; // whether the connected pass has listed the items it puts in their place
  // What holds a stretch of a lane against an item (the first of except): not one that shares
  // time with it in that lane in either version, which it may be over.
  const holders = (lane, from, to, ...except) => W.holding(lane, from, to, except).filter((k) => !W.shared(except[0] ?? null, k, lane));
  const later = (...xs) => xs.reduce((a, b) => (b.cmp(a) > 0 ? b : a));
  // a connected item still to be put in its place
  const toPlace = (k) => !placed.has(k) && after.get(k)?.rel === 'connected' && W.get(k).line === null && W.has(after.get(k).parent);
  // one the new version does without that can go now: not a storyline holding a clip it keeps
  const spare = (k) => !after.has(k) && !W.line(k).some((y) => after.has(y));
  // one that can move out of the way: still to be put in its place, or going later
  const movable = (k) => toPlace(k) || !after.has(k);
  // an item whose own time changes against its start in a step still to come (a start trim, a
  // speed, a cut): what is connected to it is not yet where it stays on it
  const shaping = (p) => (byId.get(p) ?? []).some((c) => !used.has(c) && (/\.trimmed$/.test(c.step) || (c.step === 'parameter.changed' && /retim/i.test(c.effect ?? '')))) || (cutOf.has(p) && !cutOf.get(p).done);
  // A lane neither version uses, out from the primary storyline on one side, free over a stretch;
  // and, with a timeline an edit is tried on (t), free there over where the edit takes the item.
  const freeLane = (side, from, to, id, t = null) => {
    const free = (lane) => !holders(lane, from, to, id).length && (!t || !t.holding(lane, t.start(id), t.end(id), [id]).length);
    let lane = side > 0 ? TOP + 1 : BOTTOM - 1;
    while (!free(lane)) lane += side > 0 ? 1 : -1;
    return lane;
  };
  const inside = (t, w) => t.cmp(W.base) >= 0 && t.add(w).cmp(W.base.add(W.length)) <= 0;
  // Frees a stretch of a lane: what the new version does without goes, what is still to be put in
  // its place goes there first if it can, or out of the way. False when what holds it stays there.
  function makeRoom(lane, from, to, id) {
    const held = holders(lane, from, to, id);
    if (!held.every(movable)) return false;
    for (const k of held) {
      if (spare(k)) deleteConnected(k);
      else if (!(toPlace(k) && !shaping(after.get(k).parent) && settle(k) === true)) aside(k);
    }
    return !holders(lane, from, to, id).length;
  }
  // A step that moves what comes after it in a storyline moves what is connected there too. It is
  // tried on a copy first: where it would put two connected items over each other in one lane that
  // share time in neither version, the one the new version does without goes, or one of them goes to its place first or out of the
  // way; never the storyline the step works in (on: the items it works on, or the storyline), as
  // the step names it where it is. make(t) makes the edit on a timeline t.
  function ripple(make, ...on) {
    if (!W.conn.size) return make(W);
    const keep = new Set(on.map((y) => (W.conn.has(y) ? y : W.get(y)?.line)));
    let noted = [];
    for (let n = 0; n <= W.conn.size; n++) {
      const t = W.trial();
      make(t);
      const pair = t.clash();
      noted = t.noted;
      if (!pair) break;
      flush();
      const free = pair.filter((y) => !keep.has(y));
      const k = free.find(spare) ?? free.find(toPlace) ?? free.find((y) => !after.has(y)) ?? free.at(-1);
      if (spare(k)) { deleteConnected(k); continue; }
      if (toPlace(k) && !shaping(after.get(k).parent) && settle(k) === true) continue;
      // one already in its place goes back to it once the step is given
      if (placed.delete(k) && listed) back.push(k);
      aside(k, t);
    }
    const out = make(W);
    W.noted.push(...noted);
    return out;
  }
  // an edit of an item: one of a storyline is tried first, as it moves what comes after it
  const along = (id, make) => (W.get(id).line === null ? make(W) : ripple(make, id));
  // A connected item out of the way of another: to a free lane, at the same time (and free where an
  // edit tried on trial takes it).
  function aside(k, trial = null) {
    const x = W.get(k); const t = W.start(k); const from = x.lane;
    const lane = freeLane(from, t, W.end(k), k, trial);
    const it = connectedHere(k, { lane: true }); const tg = target(k); const onto = here(W.under(t));
    W.move(k, t, lane);
    edit(`Move ${connectedName(x)} at ${tc(t)} to lane ${lane}`, ['arrange'], [{
      do: `Drag ${it} to ${tc(t)} in lane ${lane}, so it connects to ${onto}.`,
      why: `to free its place in lane ${from} first: a connected clip dropped over another in its lane goes to another lane, and Final Cut Pro's guide does not say which`,
      check: `${named(x)} starts at ${tc(t)} in lane ${lane}, connected to ${onto}`, panel: 'timeline', control: 'Drag in the timeline', at: t, action: { op: 'moveConnected', target: tg, at: tc(t), lane },
    }]);
  }
  // A connected item to a time and lane: a duration typed over the same clip in the same lane, a
  // drag otherwise. why: what the step is for, when it is not the item's place in the new version.
  function shift(id, T, lane, why = null, moves = []) {
    const x = W.get(id); const was = W.start(id); const host = W.under(T);
    for (const c of moves) used.add(c);
    // a storyline's clips are in its lane: its move to the new version's lane is theirs
    if (x.kind === 'storyline' && lane === after.get(id)?.lane) for (const k of W.line(id)) for (const c of byId.get(k) ?? []) if (c.step === 'item.moved' && c.why === NEW_LANE) used.add(c);
    if (x.parent === host && x.lane === lane && near(was, T)) return;
    const tg = target(id); const what = connectedName(x); const onto = here(host);
    const it = connectedHere(id, { lane: x.lane !== lane });
    if (x.parent === host && x.lane === lane) {
      const d = T.sub(was); const by = d.n < 0n ? d.mul(-1) : d;
      W.move(id, T, lane);
      edit(`Move ${what} at ${tc(was)} to ${tc(T)}`, ['arrange'], [{
        do: `Select ${it}, type ${d.n < 0n ? '-' : '+'}${typed(by)} (${fr(by)}), and press Return.`, why: why ?? 'to play it at another moment over the same clip', check: `it starts at ${tc(T)}`,
        panel: 'timeline', control: 'Plus or Minus and a duration', at: T, action: { op: 'nudge', target: tg, frames: (d.n < 0n ? -1 : 1) * nFrames(by) },
      }], ...moves);
      return;
    }
    W.move(id, T, lane);
    edit(`Move ${what} at ${tc(was)} to ${tc(T)}`, ['arrange'], [{
      do: `Drag ${it} to ${tc(T)} in lane ${lane}, so it connects to ${onto}.`, why: why ?? 'the new version plays it here', check: `${named(x)} starts at ${tc(T)} in lane ${lane}, connected to ${onto}`,
      panel: 'timeline', control: 'Drag in the timeline', at: T, action: { op: 'moveConnected', target: tg, at: tc(T), lane },
    }], ...moves);
  }
  function deleteConnected(id) {
    const x = W.get(id); const w = W.start(id); const tg = target(id); const what = here(id);
    const c = (byId.get(id) ?? []).find((y) => y.step === `${y.kind}.removed` && !used.has(y));
    takes(W.delete(id));
    const story = x.kind === 'storyline';
    edit(`Delete ${named(x)} at ${tc(w)}`, ['remove'], [{
      do: story ? `Select the storyline at ${tc(w)} by its gray border and press Delete.` : `Select ${what} and press Delete.`, why: 'the new version does without it',
      check: story ? `nothing is connected at ${tc(w)}` : `${named(x)} at ${tc(w)} is gone`, panel: 'timeline', control: 'Delete', at: w, action: { op: 'delete', target: tg },
    }], ...(c ? [c] : []));
  }
  // Where a connected item of the new version goes in the working copy: as far into the item it
  // is connected to as the new version has it.
  const connectAt = (n) => W.start(n.parent).add(n.start.sub(after.get(n.parent).start));
  // The stretch a connected item that is not there yet waits on, as its waits: what holds it.
  const waiting = (held) => held.filter((k) => !spare(k));
  // A new connected item. Connect puts it in lane 1, so it is connected where lane 1 is free, from
  // its time or the nearest stretch of lane 1 that is, then dragged to its place. It waits while
  // what holds its place, or lane 1 at its time, is still to move.
  function addConnected(c, id) {
    const n = after.get(id);
    const T = connectAt(n);
    const media = MEDIA.has(n.kind); const title = n.kind === 'title' || n.kind === 'generator';
    if (media && n.sourceIn === null) { cannot(c, `a new ${n.kind} at ${tc(T)} whose source range is not known`); return true; }
    if (media && scaled(n)) { cannot(c, `a new ${n.kind} at ${tc(T)}: ${SCALED}`); return true; }
    if (!media && !title) { cannot(c, `a new connected ${n.kind} at ${tc(T)}`); return true; }
    const held = holders(n.lane, T, T.add(n.duration), id);
    if (waiting(held).length) return waiting(held);
    const mark = media ? S.markStep({ ...n, start: T }, 'to pick the part of the source the new version uses') : null;
    const span = media ? n.sourceOut.sub(n.sourceIn) : n.duration;
    // The stretch of lane 1 it needs from where it comes in: a clip as long as it comes in, is
    // fitted and is at its speed. A title or generator comes in at a length the guide does not
    // give, so lane 1 must be empty from there to the end (null); Change Duration then gives its length.
    const w = media ? later(mark.length, span, n.duration) : null;
    const to = (u) => (media ? u.add(w) : null);
    const lane1 = holders(1, T, to(T), id);
    const wait = media ? lane1.filter((k) => !spare(k) && movable(k)) : [];
    if (wait.length) return wait;
    for (const k of new Set([...held, ...lane1])) if (spare(k)) deleteConnected(k);
    let t = T; let out = [];
    if (holders(1, T, to(T), id).length) {
      const end = W.base.add(W.length);
      const fits = (u) => (media ? inside(u, w) : u.cmp(W.base) >= 0 && u.cmp(end) < 0) && !holders(1, u, to(u), id).length;
      // the nearest time that fits: for a clip, a stretch of lane 1 as long as it; for a title or
      // generator, after all that is in lane 1 (or the timeline's start)
      const last = media ? null : W.lastEnd(1);
      t = (media ? W.freeNear(1, T, w, W.base, end, fits) : [W.base, ...(last ? [last] : [])].filter(fits).sort((a, b) => Math.abs(a.sub(T).toNumber()) - Math.abs(b.sub(T).toNumber()))[0]) ?? T;
      // no stretch of lane 1 is free: what holds it at the new item's time waits in a free lane
      if (t === T) { out = holders(1, T, to(T), id); for (const k of out) aside(k); }
    }
    const host = here(W.under(t));
    const node = { id, kind: n.kind, assets: n.assets, src: n.sourceIn, item: n.item, sourceRate: n.sourceRate, sourceDrop: n.sourceDrop };
    if (media) {
      W.connect({ ...node, dur: mark.length }, t, 1);
      edit(`Add ${named(n)} at ${tc(T)}`, ['range', 'connect', 'timecode'], [mark, {
        do: `${goto(t)}, then choose Edit > Connect to Primary Storyline (Q).`, why: t === T ? 'to place the clip over the storyline at this time' : 'to connect the clip where lane 1 is free; it is dragged to its place next',
        check: `the clip is connected to ${host} at ${tc(t)} in lane 1, ${len(mark.length)} long`, panel: 'timeline', control: 'Edit > Connect to Primary Storyline', at: t, action: { op: 'connect', at: tc(t), lane: 1 },
      }, ...S.fit(id, span, t)], c);
      for (const s of others(c)) if (s.step === 'parameter.changed' && /retim/i.test(s.effect ?? '')) S.speedStep(s, id);
    } else {
      const tpl = n.item?.template ?? c.template ?? null;
      const what = n.kind === 'title' ? 'title template' : 'generator';
      const own = !tpl || n.item?._ownTemplate;
      const basic = own ? null : { 'Basic Title': ['Edit > Connect Title > Basic Title', 'Control-T'], 'Basic Lower Third': ['Edit > Connect Title > Basic Lower Third', 'Control-Shift-T'] }[tpl];
      const add = n.kind === 'title' && basic
        ? { do: `${goto(t)}, then choose ${basic[0]} (${basic[1]}) and type the title's text (cut0 does not read title text).`, control: basic[0], panel: 'timeline' }
        : { do: `Open the Titles and Generators sidebar (Option-Command-1), find ${own ? `the ${what} of your own the new version uses (cut0 does not show its name)` : `"${tpl}"`}, and drag it above ${host} so it starts at ${tc(t)}${n.kind === 'title' ? '; then type the title\'s text (cut0 does not read title text)' : ''}.`,
          control: 'Titles and Generators sidebar', value: own ? undefined : tpl, panel: 'Titles and Generators sidebar' };
      W.connect({ ...node, src: null, dur: n.duration }, t, 1);
      edit(`Add ${n.kind === 'title' ? 'a title' : 'a generator'} at ${tc(T)}`, ['title', 'trim'], [
        { ...add, why: n.kind === 'title' ? 'to put words on screen here' : 'to add the generator here', check: `${own ? `the ${n.kind}` : `"${tpl}"`} is at ${tc(t)} in lane 1, connected to ${host}`, at: t, technique: n.kind === 'title' ? 'title-card' : undefined, action: { op: 'connectTitle', at: tc(t), lane: 1, kind: n.kind } },
        { do: `Select it, choose Modify > Change Duration (Control-D), type ${typed(n.duration)}, and press Return.`, why: 'to give it the new version\'s length', check: `it is ${len(n.duration)} long`, panel: 'timeline', control: 'Modify > Change Duration', value: len(n.duration), at: t, action: { op: 'changeDuration', target: null, frames: nFrames(n.duration) } },
      ], c);
    }
    placed.add(id); W.log.push(id);
    shift(id, T, n.lane, t === T ? `to put it in lane ${n.lane}: Connect puts a clip in lane 1` : null);
    for (const k of out) shift(k, W.start(k), 1, 'back to its place in lane 1, which the new item has left');
    return true;
  }
  // How far the changes still to make on a connected item take it, from its start before them:
  // the earliest its start goes, the latest its end goes, and where its start ends up. A start
  // trim moves a connected clip's start by whole project frames (as lengthStep does), so mixed-rate
  // clips are placed before their trim by those whole frames rather than the unrounded source delta.
  function reach(id) {
    const n = after.get(id); const x = W.get(id); const d0 = W.duration(id);
    const list = (byId.get(id) ?? []).filter((c) => !used.has(c));
    const media = MEDIA.has(n.kind) && n.sourceIn !== null;
    if (list.some((c) => REPLACES.has(c.step))) return { lo: ZERO, hi: later(d0, n.duration, media ? S.markStep(n, '').length : n.duration), at: ZERO };
    if (!list.some((c) => /\.(trimmed|resized)$/.test(c.step))) return { lo: ZERO, hi: d0, at: ZERO };
    const dIn = media && has(x.src) ? n.sourceIn.sub(x.src) : ZERO;
    const off = dIn.sub(onGrid(nFrames(dIn), R));
    const trimmable = !near(dIn, 0) && !(before.get(id)?.item.retimed || n.item.retimed) && !scaled(n)
      && (off.n < 0n ? off.mul(-1) : off).cmp(new Q(1n).div(n.sourceRate ?? R).div(2n)) < 0;
    const by = !trimmable ? ZERO : dIn.n > 0n ? onFrame(dIn, R) : onFrame(dIn.mul(-1), R).mul(-1);
    return { lo: by.n < 0n ? by : ZERO, hi: later(d0, by.add(n.duration)), at: by };
  }
  // A connected item moved later by a duration typed; where that is held, to a free lane at that time.
  function nudgeConnected(id, by, why) {
    const x = W.get(id); const T = W.start(id).add(by); const end = T.add(W.duration(id));
    shift(id, T, makeRoom(x.lane, T, end, id) ? x.lane : freeLane(x.lane, T, end, id), why);
  }
  // A connected item both versions have, to its place. Its changes are made where its lane is free
  // over all they take it through: where it is, where they leave it at its place, or a lane neither
  // version uses. It waits (what holds its place is returned) while what holds its place is still to move.
  function settle(id) {
    const n = after.get(id); const T = connectAt(n);
    const held = holders(n.lane, T, T.add(want.duration(id)), id);
    if (waiting(held).length) return waiting(held);
    for (const k of held) deleteConnected(k);
    const r = reach(id);
    const fits = (e, lane) => e.add(r.lo).cmp(W.base) >= 0 && e.cmp(W.base.add(W.length)) < 0 && !holders(lane, e.add(r.lo), e.add(r.hi), id).length;
    const s = W.start(id); const lane = W.get(id).lane;
    if (!fits(s, lane)) {
      const e = T.sub(r.at);
      if (fits(e, n.lane)) shift(id, e, n.lane, r.at.n < 0n ? `its start, trimmed ${fr(r.at.mul(-1))} earlier next, is then where the new version plays it` : 'to make its changes at its place, where its lane is free');
      else { const u = later(s, W.base.sub(r.lo)); shift(id, u, freeLane(lane, u.add(r.lo), u.add(r.hi), id), 'to make its changes in a lane no other clip is in; it goes to its place next'); }
    }
    return finish(id);
  }
  // A connected item's changes where it is: what replaces it, its trims and its slip; then its
  // place, or what holds it (it waits there).
  function finish(id) {
    const n = after.get(id);
    const list = () => (byId.get(id) ?? []).filter((y) => !used.has(y));
    const moves = list().filter((c) => c.step === 'item.moved');
    for (const c of list().filter((y) => REPLACES.has(y.step))) if (!used.has(c)) S.replacedStep(c, id);
    for (const c of list().filter((y) => /\.(trimmed|resized)$/.test(y.step))) S.lengthStep(c, id);
    for (const c of list().filter((y) => y.step === 'clip.slipped')) S.slipStep(c, id);
    const T = connectAt(n); const e = T.add(W.duration(id));
    if (!makeRoom(n.lane, T, e, id)) return holders(n.lane, T, e, id);
    placed.add(id); W.log.push(id);
    shift(id, T, n.lane, null, moves);
    return true;
  }
  // A connected item that cannot go to its place: what holds it there stays, so it is named.
  function blocked(id, held, c = null) {
    const n = after.get(id);
    cannot(c ?? (byId.get(id) ?? []).find((y) => !used.has(y)) ?? { id, step: 'item.moved', kind: n.kind }, `${named(n)} goes in lane ${n.lane} at ${tc(connectAt(n))}, where ${held.map((k) => here(k)).join(' and ')} stays. Check: ${asNew(id)}.`);
    for (const y of byId.get(id) ?? []) if (STRUCTURE.test(y.step) || y.step === `${y.kind}.added`) used.add(y);
  }
  // A clip of a storyline the new version connects: dragged out (the storyline closes up) and put
  // down where its changes leave it at its place, or, where that is held, in a free lane. It goes
  // once nothing is connected to it.
  function dragOut(m) {
    const id = m.id; const n = after.get(id);
    if (W.get(id).kids.length) { cannot(m, `${named(n)} at ${tc(W.start(id))} goes out of its storyline with clips still connected to it`); return true; }
    const w = W.start(id); const what = here(id); const tg = target(id); const x = W.get(id); const opens = has(x.src) ? srcTc(opensAt(id), x) : null;
    const r = reach(id);
    const { node, gone } = ripple((t) => t.takeOut(id), id);
    takes(gone);
    outOf.delete(id);
    const at = connectAt(n);
    const fits = (e, lane) => e.add(r.lo).cmp(W.base) >= 0 && e.cmp(W.base.add(W.length)) < 0 && !holders(lane, e.add(r.lo), e.add(r.hi), id).length;
    let e = [at.sub(r.at), at].find((u) => fits(u, n.lane)); let lane = n.lane;
    if (!e) { e = later(at, W.base.sub(r.lo)); lane = freeLane(n.lane, e.add(r.lo), e.add(r.hi)); }
    const host = here(W.under(e));
    W.connect({ ...node, kids: [] }, e, lane);
    const why = lane !== n.lane ? 'to make its changes in a lane no other clip is in; it goes to its place next' : near(e, at) ? 'the new version plays it here' : `its start, trimmed ${fr(r.at.n < 0n ? r.at.mul(-1) : r.at)} ${r.at.n < 0n ? 'earlier' : 'later'} next, is then where the new version plays it`;
    edit(`Move ${named(x)} out of the storyline to ${tc(e)}`, ['arrange'], [
      { do: `Drag ${what}${opens ? ` (the one that opens on ${opens} of its source)` : ''} ${lane > 0 ? 'up' : 'down'} out of its storyline, into lane ${lane}.`, why: 'the new version plays it over the storyline, not in it', check: `${named(x)} is out of its storyline, in lane ${lane}, and the clips that came after it in the storyline close up behind it`, panel: 'timeline', control: 'Drag in the timeline', at: w, action: { op: 'dragOut', target: tg, lane } },
      { do: `Drag it to ${tc(e)} in lane ${lane}, so it connects to ${host}.`, why, check: `${named(n)} starts at ${tc(e)} in lane ${lane}, connected to ${host}`, panel: 'timeline', control: 'Drag in the timeline', at: e, action: { op: 'dragTo', at: tc(e), lane } },
    ], m);
    return finish(id);
  }
  // Connected items the new version does without go first: they hold no place in a storyline, so
  // nothing moves, and no trim of their parent can take them before the timeline's start. One on
  // an item the new version does without goes in the connected pass, once a step has put it on one
  // the new version keeps (Replace with Gap leaves a clip's connected items on the gap); a
  // storyline goes once the clips it holds that the new version keeps are out of it.
  function connectedDeletes() {
    for (const id of [...W.items.keys()]) {
      const x = W.get(id);
      if (x && x.line === null && !after.has(id) && after.has(x.parent) && spare(id)) deleteConnected(id);
    }
  }
  // A connected storyline the new version does without, all of whose clips it keeps as connected
  // clips: broken apart, its clips are connected clips where they play (Add storylines). True when it is.
  function breakOne(id) {
    const x = W.get(id);
    if (!x || x.kind !== 'storyline' || after.has(id)) return false;
    const L = W.line(id);
    if (!L.length || !L.every((k) => after.get(k)?.rel === 'connected')) return false;
    const w = W.start(id); const tg = target(id);
    const c = (byId.get(id) ?? []).find((y) => y.step === `${y.kind}.removed` && !used.has(y));
    takes(W.breakApart(id));
    for (const k of L) outOf.delete(k);
    // the guide does not say where the clips go: the check says where each must now be
    const where = L.map((k) => `${named(W.get(k))} starts at ${tc(W.start(k))} in lane ${W.get(k).lane}, connected to ${here(W.get(k).parent)}`).join('; ');
    edit(`Break apart the storyline at ${tc(w)}`, ['storyline'], [{
      do: `Select the storyline at ${tc(w)} by its gray border and choose Clip > Break Apart Clip Items (Shift-Command-G).`, why: 'the new version keeps its clips as connected clips, not in a storyline',
      check: `no storyline is at ${tc(w)}, and its clips are connected clips where they played: ${where}`, panel: 'timeline', control: 'Clip > Break Apart Clip Items', at: w, action: { op: 'breakApart', target: tg },
    }], ...(c ? [c] : []));
    return true;
  }
  // One connected item to its place: true when done with, or what it waits on.
  function run(id) {
    if (placed.has(id)) return true;
    if (outOf.has(id)) return dragOut(outOf.get(id));
    if (W.has(id)) return settle(id);
    const c = S.addedOf(id).find((y) => !used.has(y));
    if (c) return addConnected(c, id);
    // one both versions have that is gone: a step deleted the item it was on while its place was held
    const n = after.get(id);
    cannot((byId.get(id) ?? []).find((y) => !used.has(y)) ?? { id, step: 'item.moved', kind: n.kind }, `${named(n)} goes in lane ${n.lane} at ${tc(connectAt(n))}, but the steps delete it with the item it was connected to before its place there is free. Check: ${asNew(id)}.`);
    return true;
  }
  // Connected items to their places, as many as can go: one whose place is held waits for what
  // holds it to move; where each waits on another, one that holds a place goes to a free lane
  // first. One that waits is tried again once what it waits on moves, changes or is put in its
  // place (W.log), as until then it waits on the same. What still waits is returned, with what it
  // waits on.
  function place(tasks) {
    const waits = new Map(); const on = new Map(); // what each waits on, and who waits on each
    // the tasks that wait, in their order
    const order = new Map(tasks.map((id, i) => [id, i]));
    const queue = [];
    const slot = (id) => { let lo = 0; let hi = queue.length; while (lo < hi) { const mid = (lo + hi) >> 1; if (order.get(queue[mid]) < order.get(id)) lo = mid + 1; else hi = mid; } return lo; };
    const wait = (id, r) => { waits.set(id, r); queue.splice(slot(id), 0, id); for (const k of r) { if (!on.has(k)) on.set(k, new Set()); on.get(k).add(id); } };
    const unwait = (id) => { if (!waits.has(id)) return; for (const k of waits.get(id)) on.get(k).delete(id); waits.delete(id); queue.splice(slot(id), 1); };
    const woken = () => {
      W.spend(W.log.length);
      const all = W.log.includes(PRIMARY); const w = new Set(W.log.flatMap((k) => [...(on.get(k) ?? [])]));
      W.log.length = 0;
      if (all) { W.spend(queue.length); return [...queue]; }
      W.spend(w.size);
      return [...w].sort((x, y) => order.get(x) - order.get(y));
    };
    W.log.length = 0;
    for (let wake = tasks; ;) {
      let done = false;
      for (const id of wake) {
        unwait(id);
        const r = run(id);
        if (r === true) done = true; else wait(id, r);
      }
      if (done) { wake = woken(); if (wake.length) continue; }
      // where each waits on another, one that holds a place goes to a free lane
      let k;
      for (const id of queue) { W.spend(1); k = waits.get(id).find((y) => W.has(y) && movable(y)); if (k !== undefined) break; }
      if (k === undefined) return new Map(queue.map((id) => [id, waits.get(id)]));
      aside(k);
      wake = woken();
    }
  }

  // Each connected item to its place, in the new version's order, then the clips dragged out of a
  // storyline. One whose place a storyline still holds may go once the items the new version does
  // without are deleted (late).
  function connectedPass() {
    for (const id of [...W.conn]) breakOne(id);
    connectedDeletes();
    const tasks = [];
    listed = true;
    for (const n of after.values()) {
      if (n.rel !== 'connected' || outOf.has(n.id)) continue;
      if (!W.has(n.parent)) { for (const c of (byId.get(n.id) ?? []).filter((y) => !used.has(y))) cannot(c, `${named(n)} at ${c.tc ?? tc(n.start)} is connected to an item the steps do not make`); continue; }
      if (!W.has(n.id) ? S.addedOf(n.id).some((c) => !used.has(c)) : W.get(n.id).line === null) tasks.push(n.id);
    }
    for (const n of after.values()) if (outOf.has(n.id) && W.has(n.parent) && W.has(n.id)) tasks.push(n.id);
    S.late = place(tasks);
    connectedDeletes();
  }

  // ---- 5. what the new version does without, from the start of each storyline ----
  // Each storyline's items to delete wait in its order; the one that starts first goes first (of
  // two at one time, the one the old version has first).
  function deletePass() {
    const order = new Map([...before.keys()].map((k, i) => [k, i]));
    const queues = [...W.lines].map(([key, L]) => ({ key, q: L.filter((k) => !after.has(k)), i: 0 })).filter((x) => x.q.length);
    for (;;) {
      let id = null; let at = null;
      for (const x of queues) {
        while (x.i < x.q.length && W.get(x.q[x.i])?.line !== x.key) x.i++;
        if (x.i === x.q.length) continue;
        const k = x.q[x.i]; const t = W.start(k); const c = at === null ? -1 : t.cmp(at);
        if (c < 0 || (c === 0 && order.get(k) < order.get(id))) { id = k; at = t; }
      }
      if (id === null) return;
      const x = W.get(id); const w = W.start(id); const what = here(id); const tg = target(id);
      const c = (byId.get(id) ?? []).find((y) => y.step === `${y.kind}.removed` && !used.has(y));
      const kids = x.kids.length;
      const primary = x.line === PRIMARY;
      takes(ripple((t) => t.delete(id), id));
      const check = `${primary ? `what came after it now starts at ${tc(w)}, ${fr(x.dur)} earlier` : `${named(x)} at ${tc(w)} is gone`}${kids ? ', and the clips connected to it are gone' : ''}`;
      edit(`Delete ${named(x)} at ${tc(w)}`, ['remove'], [primary
        ? { do: `Select ${what} and choose Edit > Delete (Delete).`, why: 'the new version does without it', check, panel: 'timeline', control: 'Edit > Delete', at: w, action: { op: 'delete', target: tg } }
        : { do: `Select ${what} and press Delete.`, why: 'the new version does without it', check, panel: 'timeline', control: 'Delete', at: w, action: { op: 'delete', target: tg } }], ...(c ? [c] : []));
    }
  }

  // ---- 6. transitions, on the edit points as they now are ----
  function transitionPass() {
    for (const [id, t] of want.trans) {
      let g = W.trans.get(id);
      if (g && (g.line !== t.line || g.l !== t.l || g.r !== t.r)) { S.removeTransition({ id, step: 'transition.removed', kind: 'transition' }); g = null; }
      // one on the same edit point, of the same transition, is that one
      const h = g ? null : W.transitionAt(t.line, t.l, t.r);
      if (h && !want.trans.has(h.id) && effectName(h.item) === effectName(t.item)) {
        for (const y of byId.get(h.id) ?? []) if (/\.removed$/.test(y.step)) used.add(y);
        for (const y of S.addedOf(id)) used.add(y);
        W.trans.delete(h.id); h.id = id; W.trans.set(id, h); g = h;
      } else if (h) S.removeTransition((byId.get(h.id) ?? []).find((y) => !used.has(y) && y.step === 'transition.removed') ?? { id: h.id, step: 'transition.removed', kind: 'transition' });
      if (g) {
        const at = W.pointOf(id);
        for (const c of (byId.get(id) ?? []).filter((y) => !used.has(y) && y.step === 'effect.added')) S.transitionChanged(c, at);
        for (const c of (byId.get(id) ?? []).filter((y) => !used.has(y) && y.step === 'transition.replaced')) used.add(c);
        const length = (byId.get(id) ?? []).filter((y) => !used.has(y) && y.step === 'transition.changed');
        if (near(g.dur, t.dur)) { for (const c of length) used.add(c); continue; }
        W.setTransition(id, t.dur);
        edit(`Make the transition at ${tc(at)} ${len(t.dur)} long`, ['transitionTime'], [{
          do: `Select the transition at ${tc(at)}, choose Modify > Change Duration (Control-D), type ${typed(t.dur)}, and press Return.`, why: 'to give it the new version\'s length',
          check: `the transition is ${len(t.dur)} long`, panel: 'timeline', control: 'Modify > Change Duration', value: len(t.dur), at, action: { op: 'transitionDuration', at: tc(at), frames: nFrames(t.dur) },
        }], ...length);
        continue;
      }
      const L = W.line(t.line);
      const i = t.l === null ? -1 : L.indexOf(t.l); const j = t.r === null ? L.length : L.indexOf(t.r);
      const c = S.addedOf(id)[0] ?? { id, step: 'transition.added', kind: 'transition' };
      if ((t.l !== null && i < 0) || (t.r !== null && j < 0) || j !== i + 1) { cannot(c, `a transition between items the steps do not put side by side, at ${tc(want.pointOf(id))}`); continue; }
      const at = t.r !== null ? W.start(t.r) : W.end(t.l);
      const n = { ...after.get(id), start: at };
      const name = n.item?.effects?.[0]?.name ?? c.effects?.[0] ?? null;
      const own = name && ownEffect(n, name);
      const add = /^cross dissolve$/i.test(name ?? '')
        ? { do: `Click the edit point at ${tc(at)}, then choose Edit > Add Cross Dissolve (Command-T).`, control: 'Edit > Add Cross Dissolve', panel: 'timeline' }
        : { do: `Open the Transitions browser (Control-Command-5), find ${name ? shown(n, name, 'transition') : 'the transition'}, and drag it to the edit point at ${tc(at)}.`, control: 'Transitions browser', value: name && !own ? name : undefined, panel: 'Transitions browser' };
      const settings = (n.item?.effects?.[0]?.params ?? []).filter((p) => 'value' in p).map((p) => ({
        do: `In the Transition inspector, set ${p.param} to ${p.value} (the value as cut0 read it; how Final Cut shows it is not documented).`, why: 'to match the new version\'s setting',
        check: `${p.param} reads ${p.value}`, panel: 'Transition inspector', control: `Transition inspector > ${plain(n, name, 'transition')} > ${p.param}`, value: p.value, at, action: { op: 'set', target: null },
      }));
      W.addTransition({ id, line: t.line, l: t.l, r: t.r, dur: t.dur, item: n.item });
      edit(`Add ${name ? `a ${plain(n, name, 'transition')}` : 'a transition'} at ${tc(at)}`, ['transition', 'transitionTime'], [
        { ...add, why: n.edge ? `to ${n.edge === 'start' ? 'open' : 'close'} the film with a transition` : 'to join the two shots gradually', check: `a transition covers the edit point at ${tc(at)}`, at, technique: S.transitionTechnique(name, n), action: { op: 'addTransition', at: tc(at), name } },
        { do: `Select the transition, choose Modify > Change Duration (Control-D), type ${typed(t.dur)}, and press Return.`, why: 'to give it the new version\'s length', check: `the transition is ${len(t.dur)} long`, panel: 'timeline', control: 'Modify > Change Duration', value: len(t.dur), at, action: { op: 'changeDuration', target: null, frames: nFrames(t.dur) } },
        ...settings,
      ], c, ...(byId.get(id) ?? []));
    }
    for (const g of [...W.trans.values()]) {
      if (want.trans.has(g.id)) continue;
      const c = (byId.get(g.id) ?? []).find((y) => y.step === 'transition.removed' && !used.has(y)) ?? { id: g.id, step: 'transition.removed', kind: 'transition' };
      S.removeTransition(c);
    }
  }

  return {
    holders,
    freeLane,
    makeRoom,
    ripple,
    along,
    shift,
    connectAt,
    nudgeConnected,
    settle,
    blocked,
    dragOut,
    connectedDeletes,
    breakOne,
    place,
    connectedPass,
    deletePass,
    transitionPass,
  };
}
