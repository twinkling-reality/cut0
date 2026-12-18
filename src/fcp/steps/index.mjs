// "Show me how" orchestrator: timeline context setup, pre-classification, pass coordination,
// FCPXML guide entry point (finalCutHow), and library-read entry point (finalCutStepsOfRead).

import { Q, seconds, timecodeOf, nearestFrame, frameAtOrBefore, onGrid, ratSeconds, rateOf } from '../../time.mjs';
import { diffFcpxml, rematchFcpxml, settingsOf } from '../diff.mjs';
import { Timeline, PRIMARY, Spent } from '../timeline.mjs';
import {
  GUIDE_PAGES, SKIMMING, KIND_NAMES, MEDIA, ROLE_NAMES, MOST_PAIRS, MOST_LOOKS, ROWS,
  NEAR, LIMITS, REORDERED, MOST_ITEMS, MOST_LEFT, ownOf, plural, tooMany, MOST_WORK, tooMuch,
  LANES, READ_NOTES, placementsOf, marksOf,
} from './meta.mjs';
import { createStorylinePass } from './storyline.mjs';
import { createConnectedPass } from './connected.mjs';
import { createSettingsPass } from './settings.mjs';

// library: the changes come from two library reads, whose effect keyframes are in project time
// and whose volume keyframes are in the clip's own time (FCPXML gives both from the item's start).
// work: the most work the steps may take (MOST_WORK); past it, there are none.
export function finalCutSteps({ work = MOST_WORK, ...o }) {
  try { return stepsOf({ ...o, work: { left: work } }); } catch (e) { if (e instanceof Spent) return tooMuch; throw e; }
}

function stepsOf({ work, changes: found, before, after, marks = { before: [], after: [] }, frameDuration, drop = false, tcStart = '0s', frameHeight = null, concepts = new Set(), evidence = [], library = false }) {
  const R = new Q(1n).div(ratSeconds(frameDuration));
  const T0 = ratSeconds(tcStart);
  const onFrame = (t, rate) => onGrid(nearestFrame(t, rate), rate);
  const tc = (t) => timecodeOf(onFrame(T0.add(t), R), R, { drop });
  const srcTc = (t, p) => {
    const own = p?.sourceRate ?? null;
    // a medium at the project's rate whose timecode format the version does not give has the project's
    return own ? timecodeOf(onFrame(t, own), own, { drop: p.sourceDrop ?? (own.eq(R) && drop) }) : timecodeOf(onFrame(t, R), R, { drop });
  };
  // Where a clip that starts at t of its source starts, as a check says it: at another rate than
  // the project's, the frame of its source it starts in, which a start between two frames does not
  // round up from.
  const startsWith = (t, p) => {
    const own = p?.sourceRate ?? null;
    return own && !own.eq(R) ? `in frame ${timecodeOf(onGrid(frameAtOrBefore(t, own), own), own, { drop: p.sourceDrop ?? false })}` : `with ${srcTc(t, p)}`;
  };
  const nFrames = (d) => Number(nearestFrame(d, R));
  const fr = (d) => plural(nFrames(d), 'frame');
  const lengthTc = (d) => timecodeOf(onFrame(d, R), R, { drop }); // a length as a timecode from zero
  const len = (d) => `${lengthTc(d)} (${fr(d)})`;
  const typed = (d) => timecodeOf(onFrame(d, R), R, { drop }).replace(/[:;]/g, '').replace(/^0+(?=\d)/, '');
  let playhead = false; // whether a step works where the playhead is
  const playheadTo = (t) => { playhead = true; return `move the playhead to ${tc(t)} (press Control-P, type ${tc(t).replace(/[:;]/g, '')}, press Return)`; };
  const goto = (t) => `M${playheadTo(t).slice(1)}`;
  const technique = (id) => (id && concepts.has(id) ? id : undefined);
  const near = (a, b) => a !== null && b !== null && a !== undefined && b !== undefined && Math.abs(Q.of(a).sub(Q.of(b)).toNumber()) < NEAR;
  const named = (p) => { const a = p?.assets?.[0]; return a && /^a[0-9a-f]{16}$/.test(a) ? `the clip of ${a}` : `the ${KIND_NAMES[p?.kind] ?? 'clip'}`; };
  // The name of an effect or template as the steps may show it: never one of the owner's own.
  const ownEffect = (p, name) => (p?.item?.effects ?? []).some((e) => (e.name ?? e.id) === name && e._own);
  const shown = (p, name, what = 'effect') => (ownEffect(p, name) || (p?.item?.template === name && p.item._ownTemplate) ? `the ${what} of your own (cut0 does not show its name)` : `"${name}"`);
  const plain = (p, name, what = 'effect') => (shown(p, name, what).startsWith('"') ? name : `your ${what}`);
  // A clip whose source cut0 cannot follow frame by frame: its frames are scaled to the project's rate.
  const scaled = (p) => (p?.item?.rateConform ?? []).includes('scaled');

  const src = (p) => ({ in: p.sourceIn, out: p.sourceOut });
  const mine = (c, verb, kinds = MEDIA) => kinds.has(c.kind) && c.step === `${c.kind}.${verb}`;
  const has = (x) => x !== null && x !== undefined;

  // The working copy: every step reads its times and targets from it and is done on it as it is made.
  const F = ratSeconds(frameDuration);
  const W = new Timeline(before, marks.before, work, F);
  const want = new Timeline(after, marks.after, work, F);
  W.log = [];
  // Two connected items a version holds over each other in one lane (a library may, below the
  // primary storyline) are taken as they are: the steps may leave them, or put them, over each
  // other in that lane, and say so where a step does (sharing).
  W.allow([...W.overlaps(), ...want.overlaps()]);
  const markAfter = new Map(marks.after.map((m) => [m.id, m]));
  const placeOf = (id) => { const x = W.get(id); return x.line === PRIMARY ? 'primary' : x.line !== null ? 'storyline' : 'connected'; };
  const laneOf = (id) => { const x = W.get(id); return x.line === null ? x.lane : x.line === PRIMARY ? 0 : W.get(x.line).lane; };
  // Where a clip opens in its source as the owner has it: a start trim from a medium at another rate
  // moves its start by whole frames of the project (the working copy's length and start follow
  // them), which may land it less than half a frame of its source from the in-point the working
  // copy has, until its source changes again.
  const landedAt = new Map();
  const landing = (id) => { const x = W.get(id); const l = landedAt.get(id); return l && has(x.src) && l.src.eq(x.src) ? l : null; };
  const opensAt = (id) => landing(id)?.from ?? W.get(id).src;
  // An item of the working copy as an action points at it: what the owner sees of it in the timeline.
  const target = (id) => {
    const x = W.get(id);
    const told = twins(id).some((k) => laneOf(k) === laneOf(id) && !near(W.duration(k), W.duration(id)));
    const by = tellOf(id);
    return { kind: x.kind, asset: x.assets?.[0] ?? null, at: tc(W.start(id)), place: placeOf(id), lane: laneOf(id), source: has(x.src) ? srcTc(opensAt(id), x) : null, ...(told ? { length: lengthTc(W.duration(id)) } : {}),
      ...(by?.shown ? { shown: by.shown } : by?.alike ? { alike: by.alike } : {}) };
  };
  // The other items of the same kind and media that start with an item.
  const twins = (id) => {
    const x = W.get(id); const t = W.start(id); const u = t.toNumber();
    const alike = (y) => y.kind === x.kind && (y.assets?.[0] ?? null) === (x.assets?.[0] ?? null);
    // connected items far from it are ruled out by where they start as a float
    return W.nearby(t, near, (y, k) => alike(y) && Math.abs(W.roughStart(k) - u) < 2 * NEAR).filter((k) => k !== id && alike(W.get(k)) && near(W.start(k), t));
  };
  // What the owner sees of an item besides its media and times, as the working copy has it.
  const looks = new Map();
  const lookOf = (id) => {
    if (looks.has(id)) return looks.get(id);
    const o = before.get(id)?.item ?? cameFrom.get(id);
    if (o) return { off: o.enabled === false, only: o._look?.only ?? null, roles: o.roles ?? [], name: o._look?.name ?? null, own: ownOf(o) };
    const r = before.get(replaced.get(id))?.item;
    if (r) return { off: r.enabled === false, only: r._look?.only ?? null, roles: r.roles ?? [], name: r._look?.name ?? null, own: id };
    const n = after.get(id)?.item;
    return { off: false, only: null, roles: (n?.roles ?? []).filter((x) => (n.kind === 'title' ? x === 'titles' : x === 'video' || x === 'dialogue')), name: n?._look?.name ?? null, own: ownOf({}) };
  };
  const relook = (id, change) => looks.set(id, { ...lookOf(id), ...change });
  const standard = (id) => lookOf(id).roles.map((r) => r.split('.')[0]).filter((r) => ROLE_NAMES[r]);
  // Two items alike in all the owner sees.
  const alikeAll = (a, b) => {
    const x = W.get(a); const y = W.get(b); const la = lookOf(a); const lb = lookOf(b);
    return near(W.duration(a), W.duration(b)) && (has(x.src) ? has(y.src) && near(x.src, y.src) : !has(y.src))
      && la.off === lb.off && la.only === lb.only && la.roles.join() === lb.roles.join() && la.name === lb.name && la.own === lb.own;
  };
  const tellOf = (id) => {
    const by = twins(id).filter((k) => laneOf(k) === laneOf(id));
    if (!by.length || by.every((k) => alikeAll(k, id))) return null;
    const x = W.get(id); const d = W.duration(id); const src = has(x.src) ? srcTc(opensAt(id), x) : null;
    const L = lookOf(id); const mine = standard(id);
    const theirs = [...new Set(by.flatMap(standard))].filter((r) => !mine.includes(r));
    const ways = [
      { is: (k) => near(W.duration(k), d), words: `the one ${len(d)} long` },
      ...(src ? [{ is: (k) => { const y = W.get(k); return has(y.src) && srcTc(opensAt(k), y) === src; }, words: `the one that opens on ${src} of its source` }] : []),
      { is: (k) => lookOf(k).off === L.off, words: L.off ? 'the disabled one' : 'the enabled one', shown: L.off ? 'disabled' : 'enabled' },
      { is: (k) => lookOf(k).only === L.only, words: L.only ? `the ${L.only} only one` : 'the one with both video and audio', shown: L.only ? `${L.only} only` : 'video and audio' },
      ...mine.map((r) => ({ is: (k) => standard(k).includes(r), words: `the one with the ${ROLE_NAMES[r][0]} role`, shown: `role ${r}` })),
      ...theirs.map((r) => ({ is: (k) => !standard(k).includes(r), words: `the one without the ${ROLE_NAMES[r][0]} role`, shown: `not role ${r}` })),
    ];
    const way = ways.find((w) => by.every((k) => !w.is(k))) ?? ways.find((w) => by.some((k) => !w.is(k)) && by.filter(w.is).every((k) => alikeAll(k, id)));
    return way ?? { alike: by.length + 1 };
  };
  const toldAlike = new Set();
  const here = (id, { lane = false } = {}) => {
    const x = W.get(id); const t = W.start(id);
    const others = twins(id);
    const at = `${named(x)} at ${tc(t)}${!lane && !others.length ? '' : placeOf(id) === 'primary' ? ' in the primary storyline' : ` in lane ${laneOf(id)}`}`;
    const by = tellOf(id);
    if (!by) return at;
    if (by.words) return `${at} (${by.words})`;
    const key = `${tc(t)}|${laneOf(id)}|${x.assets?.[0]}`;
    if (!toldAlike.has(key)) {
      toldAlike.add(key);
      unsupported.push({ step: 'clip.alike', at: tc(t), text: `${named(x)} at ${tc(t)} in lane ${laneOf(id)} is one of ${by.alike} there alike in all cut0 shows: only a name, a role or sub-role of your own, or a setting such as its volume, an effect or a transform, tells them apart. Where a step names one of them, pick it by those in the inspector, as the new version has the clip the step is for.` });
    }
    return `${at} (one of ${by.alike} alike here: see the pitfalls)`;
  };
  const connectedName = (x) => named(x).replace(/^the /, 'the connected ');
  const connectedHere = (id, opts) => here(id, opts).replace(/^the /, 'the connected ');
  // The items under the playhead at a time, other than storylines themselves.
  const covering = (t) => W.nearby(t, near).filter((k) => W.get(k).kind !== 'storyline' && W.start(k).cmp(t) < 0 && W.end(k).cmp(t) > 0);
  // An item of the new version where it is in the working copy.
  const now = (id) => { const p = after.get(id); return p && W.has(id) ? { ...p, start: W.start(id), end: W.end(id) } : p; };
  // Where the new version has an item, to check by: its start, length, source and what holds it.
  const asNew = (id) => {
    const n = after.get(id); const p = n.parent ? after.get(n.parent) : null;
    const held = n.rel === 'connected' ? `connected to ${named(p)} at ${tc(p.start)} in lane ${n.lane}` : p ? `in the storyline at ${tc(p.start)}` : 'in the primary storyline';
    return `it starts at ${tc(n.start)}, is ${len(n.kind === 'storyline' ? want.duration(id) : n.duration)} long${n.sourceIn !== null ? `, opens on ${srcTc(n.sourceIn, n)} of its source` : ''}, and is ${held}`;
  };

  // Blades, and a section taken out of a clip (the jump cut): a clip trimmed where a new piece of
  // the same medium goes on from it. Found first, since a piece cut from a clip starts with the
  // clip's settings.
  const pieces = new Map(); // new pieces of media, by storyline and medium
  for (const a of found) {
    const p = mine(a, 'added') && after.get(a.id);
    if (!p || p.sourceIn === null) continue;
    const k = `${p.parent}|${p.assets?.[0]}`;
    if (!pieces.has(k)) pieces.set(k, []);
    pieces.get(k).push({ a, p });
  }
  const cuts = [];
  const taken = new Set();
  for (const t of found) {
    const o = mine(t, 'trimmed') && before.get(t.id); const n = after.get(t.id);
    if (!o || !n || o.sourceIn === null || scaled(n) || o.rel !== 'contained' || n.rel !== 'contained') continue;
    const so = src(o); const sn = src(n);
    const pool = (pieces.get(`${n.parent}|${n.assets?.[0]}`) ?? []).filter((x) => !taken.has(x.a));
    const later = near(sn.in, so.in);
    if (!later && !near(sn.out, so.out)) continue;
    const chain = [];
    let edge = later ? n.end : n.start; let at = later ? sn.out : sn.in;
    const onward = (x) => (later ? near(x.p.start, edge) && (near(x.p.sourceIn, at) || Q.of(x.p.sourceIn).cmp(at) > 0) && (near(src(x.p).out, so.out) || src(x.p).out.cmp(so.out) < 0)
      : near(x.p.end, edge) && (near(src(x.p).out, at) || src(x.p).out.cmp(at) < 0) && (near(x.p.sourceIn, so.in) || Q.of(x.p.sourceIn).cmp(so.in) > 0));
    while (!near(at, later ? so.out : so.in)) {
      const x = pool.find((y) => !chain.includes(y) && onward(y));
      if (!x) break;
      chain.push(x);
      edge = later ? x.p.end : x.p.start; at = later ? src(x.p).out : x.p.sourceIn;
    }
    if (!chain.length || !near(at, later ? so.out : so.in)) continue;
    for (const x of chain) taken.add(x.a);
    const parts = later ? [{ id: t.id, p: n }, ...chain.map((x) => ({ id: x.a.id, p: x.p }))] : [...chain.reverse().map((x) => ({ id: x.a.id, p: x.p })), { id: t.id, p: n }];
    cuts.push({ t, chain, n, parts, later });
  }
  const cameFrom = new Map(cuts.flatMap(({ t, chain }) => chain.map((x) => [x.a.id, before.get(t.id).item])));
  const changes = found.flatMap((c) => (c.step === `${c.kind}.added` && c.kind !== 'transition' && after.get(c.id)?.item ? [c, ...settingsOf(after.get(c.id).item, { frameHeight, from: cameFrom.get(c.id) })] : [c]));
  const used = new Set();
  const replaced = new Map(changes.filter((c) => c.replaces && c.replaces !== c.id).map((c) => [c.id, c.replaces]));
  const edits = [];
  const unsupported = [];
  const cannotIds = new Set();
  const byId = new Map();
  for (const c of changes) { if (!byId.has(c.id)) byId.set(c.id, []); byId.get(c.id).push(c); }
  const others = (c) => (byId.get(c.id) ?? []).filter((x) => x !== c && !used.has(x));
  const step = (o) => {
    const s = { do: o.do, why: o.why, check: o.check, panel: o.panel, control: o.control, ...(o.value !== undefined ? { value: String(o.value) } : {}), at: tc(o.at), who: 'owner' };
    for (const [k, max] of Object.entries(LIMITS)) if (typeof s[k] === 'string') s[k] = s[k].slice(0, max);
    const t = technique(o.technique);
    if (t) s.technique = t;
    if (evidence.length) s.evidence = evidence;
    s.action = o.action;
    return s;
  };
  const back = [];
  const said = new Set();
  const pairKey = (p, q) => [p, q].sort().join('\n');
  function sharing() {
    const pairs = []; const now = new Set();
    for (const [p, q, made] of W.noted.splice(0)) {
      const key = pairKey(p, q);
      if (now.has(key) || (!made && said.has(key)) || !W.has(p) || !W.has(q) || !W.over(p, q)) continue;
      now.add(key);
      pairs.push(W.start(p).cmp(W.start(q)) <= 0 ? [p, q] : [q, p]);
    }
    const count = new Map();
    for (const pq of pairs) for (const k of pq) count.set(k, (count.get(k) ?? 0) + 1);
    const out = []; const done = new Set();
    const least = (xs) => xs.reduce((a, b) => (b.cmp(a) < 0 ? b : a)); const most = (xs) => xs.reduce((a, b) => (b.cmp(a) > 0 ? b : a));
    for (const [p] of [...count].filter(([, n]) => n >= MOST_PAIRS).sort((x, y) => y[1] - x[1] || W.start(x[0]).cmp(W.start(y[0])))) {
      if (pairs.filter((pq) => pq.includes(p) && !done.has(pairKey(...pq))).length < MOST_PAIRS) continue;
      const lane = W.get(p).lane;
      const with_ = W.holding(lane, W.start(p), W.end(p), [p]).filter((k) => W.over(p, k));
      const from = least(with_.map((k) => most([W.start(p), W.start(k)]))); const to = most(with_.map((k) => least([W.end(p), W.end(k)])));
      for (const k of with_) { done.add(pairKey(p, k)); said.add(pairKey(p, k)); }
      out.push({ text: `${here(p)} shares time with ${with_.length} connected items in lane ${lane} from ${tc(from)} to ${tc(to)}: ${ROWS}`, lane, from, to, pairs: with_.length });
    }
    for (const [a, b] of pairs) {
      const key = pairKey(a, b);
      if (done.has(key)) continue;
      said.add(key);
      const lane = W.get(a).lane;
      out.push({ text: `${here(a)} and ${here(b)} share time in lane ${lane}: ${ROWS}`, lane, from: W.start(b), to: least([W.end(a), W.end(b)]), pairs: 1 });
    }
    return out;
  }
  const edit = (label, pages, list, ...consumed) => {
    for (const c of consumed) used.add(c);
    const on = consumed.find((c) => W.has(c.id))?.id;
    for (const s of list) s.action ??= { op: 'set', target: on ? target(on) : null };
    const shared = sharing();
    if (shared.length && list.length) {
      const last = list.at(-1); const more = [];
      for (const x of shared) { if (more.length || `${last.check}; ${x.text}`.length > LIMITS.check) more.push(x); else last.check = `${last.check}; ${x.text}`; }
      const look = (check) => list.push({ do: 'Look in the timeline at the connected clips this check names.', why: 'the step before puts more connected clips over others than one check holds', check, panel: 'timeline', control: 'Timeline', at: last.at, action: { op: 'look' } });
      const joined = (xs) => xs.map((x) => x.text).join('; ');
      const looks = [];
      let i = 0;
      while (looks.length < MOST_LOOKS && i < more.length) {
        const one = [more[i++]];
        while (i < more.length && `${joined(one)}; ${more[i].text}`.length <= LIMITS.check) one.push(more[i++]);
        looks.push(one);
      }
      const rest = more.slice(i);
      const counted = () => {
        const lanes = [...new Set(rest.map((x) => x.lane))].sort((a, b) => a - b);
        const from = rest.map((x) => x.from).reduce((a, b) => (b.cmp(a) < 0 ? b : a)); const to = rest.map((x) => x.to).reduce((a, b) => (b.cmp(a) > 0 ? b : a));
        return { text: `${plural(rest.reduce((n, x) => n + x.pairs, 0), 'more pair')} of connected items share time in lane${lanes.length > 1 ? 's' : ''} ${lanes.join(', ')} between ${tc(from)} and ${tc(to)}: ${ROWS}` };
      };
      if (rest.length) {
        const end = looks.at(-1);
        while (end.length && `${joined(end)}; ${counted().text}`.length > LIMITS.check) rest.unshift(end.pop());
        end.push(counted());
      }
      for (const one of looks) look(joined(one));
    }
    edits.push({ label: label.slice(0, 300), why_source: [...new Set(pages.map((k) => GUIDE_PAGES[k]))], steps: list.map(step) });
    for (const k of back.splice(0)) if (W.has(k)) { const r = S.settle(k); if (r !== true) { if (S.ended) S.blocked(k, r); else S.late.set(k, r); } }
  };
  let pending = null;
  const staged = (give, run) => { const was = pending; pending = give; const out = run(); pending = was; return out; };
  const flush = () => { const give = pending; pending = null; give?.(); };
  const cannot = (c, what) => { used.add(c); cannotIds.add(c.id); unsupported.push({ step: c.step, ...(c.tc ? { at: c.tc } : {}), text: `cut0 cannot turn this change into Final Cut steps: ${what}` }); };
  const of = (name, kinds = null) => changes.filter((c) => !used.has(c) && (typeof name === 'string' ? c.step === name : name.test(c.step)) && (!kinds || kinds.has(c.kind)));
  const takes = (gone) => { for (const k of gone) for (const y of byId.get(k) ?? []) if (y.step === `${y.kind}.removed`) used.add(y); };
  const keyAt = (n, t) => (library ? seconds(t) : n.start.add(seconds(t)));
  const volumeAt = (n, t) => n.start.add(seconds(t)).sub(library ? n.sourceIn : 0);
  const partial = (c, n, k, what) => {
    const kept = k.times?.length ?? 0;
    if (Number.isInteger(k.keyframes) && k.keyframes > kept) unsupported.push({ step: c.step, at: tc(n.start), text: `cut0 reads the first ${kept} of the ${k.keyframes} keyframes of ${what} on ${named(n)} at ${tc(n.start)}: set the other ${k.keyframes - kept} as the new version has them.` });
  };

  // ---- what each change is, found before any step is made ----
  const linesOf = (pl) => {
    const m = new Map();
    for (const p of pl.values()) if (p.rel === 'contained' && p.kind !== 'transition') { const k = p.parent ?? PRIMARY; if (!m.has(k)) m.set(k, []); m.get(k).push(p.id); }
    return m;
  };
  const oldLines = linesOf(before); const newLines = linesOf(after);
  const both = (id) => before.has(id) && after.has(id);
  const slot = (id, pl, lines) => {
    const k = pl.get(id).parent ?? PRIMARY; const L = lines.get(k) ?? []; const i = L.indexOf(id);
    return `${k}|${L.slice(0, i).reverse().find(both) ?? ''}|${L.slice(i + 1).find(both) ?? ''}`;
  };
  const newGaps = of('gap.added').filter((g) => after.get(g.id)?.rel === 'contained');
  const paired = new Set();
  const gapFor = new Map();
  for (const r of of(/\.removed$/, MEDIA).filter((c) => mine(c, 'removed') && before.get(c.id)?.rel === 'contained')) {
    const k = slot(r.id, before, oldLines); const o = before.get(r.id);
    const g = newGaps.find((x) => { const p = after.get(x.id); return !paired.has(x) && near(p.duration, o.duration) && (slot(x.id, after, newLines) === k || (p.parent === o.parent && near(p.start, o.start))); });
    if (g) { paired.add(g); gapFor.set(g.id, r); }
  }
  const liftFor = new Map();
  for (const m of of('item.moved')) {
    const o = before.get(m.id); const n = after.get(m.id);
    if (!o || !n || o.rel !== 'contained' || n.rel !== 'connected' || n.lane !== 1 || W.get(m.id)?.kids.length) continue;
    const g = newGaps.find((x) => x.id === n.parent && !paired.has(x));
    if (!g || slot(m.id, before, oldLines) !== slot(g.id, after, newLines) || !near(after.get(g.id).duration, o.duration) || !near(after.get(g.id).start, n.start)) continue;
    paired.add(g); liftFor.set(g.id, m);
  }
  const sameGap = new Map();
  for (const r of of('gap.removed').filter((c) => before.get(c.id)?.rel === 'contained')) {
    const k = slot(r.id, before, oldLines);
    const g = newGaps.find((x) => !paired.has(x) && slot(x.id, after, newLines) === k);
    if (g) { paired.add(g); sameGap.set(g.id, r); }
  }
  const rolls = new Map(); const slides = new Map();
  {
    const trims = of(/\.trimmed$/, MEDIA).map((c) => ({ c, o: before.get(c.id), n: after.get(c.id) })).filter((x) => x.o && x.n && x.o.sourceIn !== null && x.n.rel === 'contained' && x.o.rel === 'contained' && !cuts.some((y) => y.t === x.c));
    const frameKey = (p, t) => `${p}|${nearestFrame(t, R)}`;
    const trimAt = new Map(trims.map((y) => [frameKey(y.n.parent, y.n.start), y]));
    const itemAt = new Map([...after.values()].filter((z) => z.rel === 'contained' && z.kind !== 'transition').map((z) => [frameKey(z.parent, z.start), z]));
    const done = new Set();
    for (const x of trims) {
      if (done.has(x) || !near(x.o.sourceIn, x.n.sourceIn)) continue;
      const d = x.n.duration.sub(x.o.duration);
      const fits = (y) => y && !done.has(y) && y !== x && y.n.parent === x.n.parent && near(src(y.o).out, src(y.n).out) && near(y.n.sourceIn.sub(y.o.sourceIn), d);
      const y = trimAt.get(frameKey(x.n.parent, x.n.end));
      if (fits(y)) { done.add(x); done.add(y); rolls.set(x.c.id, { x, y, d }); continue; }
      const mid = itemAt.get(frameKey(x.n.parent, x.n.end));
      const z = mid && before.has(mid.id) && trimAt.get(frameKey(x.n.parent, mid.end));
      if (fits(z) && near(z.n.start, mid.end) && near(mid.start.sub(before.get(mid.id).start), d)) { done.add(x); done.add(z); slides.set(x.c.id, { x, mid, z, d }); }
    }
  }
  const reorders = new Map();
  for (const m of of('item.moved')) {
    const o = before.get(m.id);
    if (m.why !== REORDERED || o?.rel !== 'contained' || o.kind === 'transition') continue;
    const k = o.parent ?? PRIMARY;
    if (!reorders.has(k)) reorders.set(k, new Map());
    reorders.get(k).set(m.id, m);
  }
  const lifted = new Set(liftFor.values());
  const outOf = new Map(of('item.moved').filter((m) => !lifted.has(m) && before.get(m.id)?.rel === 'contained' && after.get(m.id)?.rel === 'connected').map((m) => [m.id, m]));
  const keptOld = new Set([...gapFor.values(), ...sameGap.values()].map((r) => r.id));
  const cutOf = new Map(cuts.flatMap((x) => [[x.t.id, x], ...x.chain.map((y) => [y.a.id, x])]));

  // Shared context object passed to storyline, connected, and settings pass factories.
  const S = {
    R, T0, onFrame, tc, srcTc, startsWith, nFrames, fr, len, typed, playheadTo, goto, near, named,
    ownEffect, shown, plain, scaled, src, has,
    W, want, before, after, markAfter, frameHeight, library,
    opensAt, landedAt, target, relook, here, connectedName, connectedHere, covering, now, asNew,
    changes, used, unsupported, byId, others, edit, back, staged, flush, cannot, takes, keyAt, volumeAt, partial,
    newLines, gapFor, liftFor, sameGap, rolls, slides, reorders, outOf, cutOf,
    late: new Map(),
    ended: false,
  };
  Object.assign(S, createStorylinePass(S), createConnectedPass(S), createSettingsPass(S));

  // ---- the steps, in the order they are made ----
  // an item the new version puts in another's place is that item, under the new version's id
  for (const c of changes) {
    if (!c.replaces || c.replaces === c.id) continue;
    if (W.has(c.replaces) && !W.has(c.id)) W.rename(c.replaces, c.id);
    else if (W.trans.has(c.replaces) && !W.trans.has(c.id)) { const t = W.trans.get(c.replaces); W.trans.delete(t.id); t.id = c.id; W.trans.set(c.id, t); }
  }
  // a storyline in another's place is that storyline: what changes in it makes the steps
  for (const c of of('storyline.replaced')) if (W.has(c.id)) used.add(c);
  if (!W.line(PRIMARY).length && want.line(PRIMARY).length && before.size) cannot({ step: 'timeline', id: null }, 'the old version has no primary storyline to make the new one in');
  for (const c of of('transition.removed')) {
    const g = W.trans.get(c.id);
    if (!g) { used.add(c); continue; }
    // one on the edge of an item that is deleted goes with it; one on an item cut in two or
    // replaced with a gap stays on the same edit point
    if ([g.l, g.r].some((x) => x !== null && (!after.has(x) || cutOf.has(x) || keptOld.has(x)))) continue;
    S.removeTransition(c);
  }
  S.connectedDeletes();
  S.reorderPass();
  S.storylinePass();
  S.connectedPass();
  S.deletePass();
  for (const [id, held] of S.place([...S.late.keys()])) S.blocked(id, held);
  S.ended = true;
  S.transitionPass();
  S.markerPass();
  for (const c of changes) if (!used.has(c)) S.setting(c);

  // With skimming on, an edit made by its keyboard shortcut happens at the skimmer, not at the
  // playhead the steps move: it is turned off first.
  if (playhead) {
    edits.unshift({ label: SKIMMING, why_source: [GUIDE_PAGES.skimming, GUIDE_PAGES.insert], steps: [step({
      do: 'If the Skimming button is highlighted, click it to turn skimming off (or choose View > Skimming, or press S).', why: 'with skimming on, an edit made with its keyboard shortcut happens at the skimmer, not at the playhead these steps move',
      check: 'the Skimming button is not highlighted', panel: 'timeline', control: 'View > Skimming', at: W.base, action: { op: 'skimming', on: false },
    })] });
  }
  // What the steps leave unlike the new version is named, never left for the owner to find.
  const allLeft = W.differences(after, marks.after, near);
  const left = allLeft.filter((d) => !cannotIds.has(d.id));
  const shownLeft = left.some((d) => d.what !== 'start') ? left.filter((d) => d.what !== 'start') : left;
  for (const d of shownLeft.slice(0, MOST_LEFT)) unsupported.push({ step: 'timeline', text: S.leftText(d) });
  if (shownLeft.length > MOST_LEFT) unsupported.push({ step: 'timeline', text: `${shownLeft.length - MOST_LEFT} more places where these steps leave the timeline unlike the new version: compare it with the new version.` });
  const lanes = [...edits.flatMap((e) => e.steps.map((st) => `${st.do} ${st.check}`)), ...unsupported.map((u) => u.text)].some((t) => /\blanes? -?\d/.test(t));
  return Object.defineProperty(
    { subgoals: edits.map(({ label, why_source, steps }) => ({ label, why_source, steps })), unsupported, notes: lanes ? [LANES] : [] },
    '_left', { value: allLeft.length, enumerable: false },
  );
}

// The steps between two FCPXML files. oldText null: from an empty timeline. label(src): a cut0
// asset id for a media file (in-process only). concepts: the concept ids cut0 has.
export function finalCutHow(oldText, newText, { label, concepts, evidence = [], work } = {}) {
  const d = diffFcpxml(oldText, newText, { label, most: MOST_ITEMS });
  if (!d.diff) return { ...tooMany(d.items), counts: {}, duration: { from: d.old.durationTC ?? null, to: d.new.durationTC } };
  const howOf = (x) => {
    const [before, after] = [placementsOf(x.old), placementsOf(x.new)];
    return finalCutSteps({
      changes: x.diff.steps, before, after, marks: { before: marksOf(x.old, before), after: marksOf(x.new, after) }, frameDuration: x.new.frameDuration, drop: x.new.drop, tcStart: x.new.tcStart,
      frameHeight: x.new.frameSize?.[1] ?? null, concepts, evidence, work,
    });
  };
  const size = (h) => (h === tooMuch ? Infinity : h.subgoals.reduce((n, sg) => n + sg.steps.length, 0) + h.unsupported.length);
  const leftOf = (h) => (h === tooMuch ? Infinity : (h._left ?? 0));
  const betterGuide = (a, b) => leftOf(a) < leftOf(b) || (leftOf(a) === leftOf(b) && size(a) < size(b));
  let [x, how] = [d, howOf(d)];
  if (oldText != null && oldText !== newText && d._lookMatters && (leftOf(how) > 0 || size(how) > 0)) {
    const e = rematchFcpxml(d, { byLook: false });
    if (e) {
      const other = howOf(e);
      if (betterGuide(other, how)) [x, how] = [e, other];
    }
  }
  return { ...how, counts: x.diff.counts, duration: { from: d.old.durationTC ?? null, to: d.new.durationTC } };
}

// The steps of one project's changes between two library reads.
export function finalCutStepsOfRead(p, { concepts } = {}) {
  const fd = p.models.new.frameDuration;
  if (!/^[1-9]\d*(\/[1-9]\d*)?s$/.test(fd ?? '')) return null;
  const [before, after] = [placementsOf(p.models.old), placementsOf(p.models.new)];
  if (Math.max(before.size, after.size) > MOST_ITEMS) return { ...tooMany(Math.max(before.size, after.size)), notes: READ_NOTES };
  for (const x of [...before.values(), ...after.values()]) x.sourceRate ??= rateOf(p.models.media?.get(x.item.assetUIDs?.[0]) ?? null);
  const how = finalCutSteps({
    changes: p.steps, before, after, marks: { before: marksOf(p.models.old, before), after: marksOf(p.models.new, after) }, frameDuration: fd,
    frameHeight: p.models.new.frameSize?.[1] ?? null, concepts, library: true,
  });
  return { ...how, notes: [...READ_NOTES, ...(how.notes ?? [])] };
}
