// A checker for the Final Cut Pro steps, written apart from src/fcp/timeline.mjs so a mistake in
// one cannot hide one in the other: a small model of a timeline, the edits Final Cut makes on it,
// an FCPXML writer for it, and perform(), which does a guide's steps by their actions on a model
// of the old version. Timeline times are whole frames of the project's rate; source times are
// exact seconds; a clip's volume, when it has one set, is vol in dB. Where Apple's guide does not
// say what an edit does, the model follows ASSUME.

import { Q, onGrid, tv, conformName, timecodeSeconds, timecodeOf, nearestFrame } from '../src/time.mjs';
import { el } from './fcpxml-fixtures.mjs';

export const ASSUME = Object.freeze({
  conn_follow_content: 'a connected clip is anchored to its parent\'s content: a ripple start trim of the parent moves it with the content',
  blade_conn: 'blading a clip gives each connected clip and marker to the piece under its anchor',
  delete_transitions: 'deleting a clip deletes the transitions on its edges',
  drag_transitions: 'dragging a clip to another place drops the transitions on its edges',
  insert_transition: 'inserting or dragging a clip to an edit point with a transition drops that transition',
  connect_lane: 'Connect (Q) connects the clip to the primary clip under the playhead (at an edit point, the later clip)',
  reattach: 'a connected clip moved by drag or by typing a duration connects to the primary clip under its first frame',
  told: 'two connected clips of one medium that start on one frame of one lane, alike in length and source, are told apart by what the owner sees: disabled or not, audio or video only, a standard role',
  range_len: 'a marked source range at another rate becomes the nearest whole number of project frames',
  source_frame: 'a step names a clip whose first frame starts between two frames of its source by the nearer one, and only by that one, as where it opens',
  marker_owner: 'Add Marker with nothing selected puts the marker on the primary clip under the playhead; with a clip selected, on that clip',
  selection: 'a step that names a clip leaves it selected, a new clip comes in selected, and a delete leaves nothing selected; choosing a range in the browser keeps the timeline\'s selection',
  replace_conn: 'Replace keeps the clips connected to the replaced clip, as far from its start as they were, and drops its markers',
  lift_lane: 'Lift from Storyline puts the clip in lane 1 above a gap of its length',
  slip_marks: 'a slip moves the clip\'s markers with its content; the clips connected to it stay where they are in the timeline',
  default_length: 'a gap, title or transition comes in at some length that Change Duration then makes exact; the guide gives none for a title, so the checker gives a new one a length longer than any timeline the tests make, and a step that counts on a shorter one puts it over another clip',
  lanes: 'a connected clip that comes to share time with another in its lane keeps the lane the step names: Apple\'s guide shows such clips stacked (Edit > Move > Move Up and Move Down swap them) without saying which lane Final Cut keeps for each, so an edit (a subgoal) that leaves two sharing time that did not before it is a problem unless a check of the edit names both ("X and Y share time in lane N"); so is a pair one step of the edit makes and a later one parts, as a gap that comes in at its default length could, since Final Cut moves the item at that step',
  drag_lane: 'a connected clip dragged to a time in a lane where nothing is stays there, connected to the primary clip under it',
  break_apart: 'Break Apart Clip Items leaves each clip of a connected storyline connected where it plays, in the storyline\'s lane, to the primary clip under its first frame',
  drag_in: 'a connected clip, or a clip of a connected storyline, dragged to an edit point of the primary storyline is inserted there, and the storyline it leaves closes up',
});

let next = 1;
export const uid = () => `u${next++}`;
export const resetUid = () => { next = 1; };

export function clone(x) {
  if (x instanceof Q) return x; // a Q never changes
  if (Array.isArray(x)) return x.map(clone);
  if (x && typeof x === 'object') return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, clone(v)]));
  return x;
}

// Every node with where it starts and ends, what holds it, and its place there.
export function layout(s) {
  const out = [];
  let t = 0;
  s.primary.forEach((it, i) => {
    out.push({ node: it, rel: 'primary', container: s.primary, index: i, abs: t, end: t + it.dur, parent: null });
    for (const c of it.conn) {
      const a = t + c.off;
      out.push({ node: c, rel: 'conn', container: it.conn, index: it.conn.indexOf(c), abs: a, end: a + connDur(c), parent: it });
      if (c.kind === 'story') {
        let u = a;
        c.items.forEach((x, j) => { out.push({ node: x, rel: 'story', container: c.items, index: j, abs: u, end: u + x.dur, parent: c }); u += x.dur; });
      }
    }
    t += it.dur;
  });
  return out;
}
export const connDur = (c) => (c.kind === 'story' ? c.items.reduce((m, x) => m + x.dur, 0) : c.dur);
export const totalDur = (s) => s.primary.reduce((m, x) => m + x.dur, 0);
const startOfPrimary = (s, i) => s.primary.slice(0, i).reduce((m, x) => m + x.dur, 0);
// the primary item under a frame: start <= f < end; at the very end, the last
export function primaryUnder(s, f) {
  let t = 0;
  for (let i = 0; i < s.primary.length; i++) { const it = s.primary[i]; if (f >= t && f < t + it.dur) return { it, i, abs: t }; t += it.dur; }
  const i = s.primary.length - 1;
  return i >= 0 ? { it: s.primary[i], i, abs: t - s.primary[i].dur } : null;
}
const fr = (s, k) => new Q(BigInt(k)).div(s.R);

// ---- edits on a storyline (the primary one, or a connected storyline's items) ----
export function dropTransitions(s, id) { s.trans = s.trans.filter((x) => x.l !== id && x.r !== id); }
export function rippleDelete(s, container, i, { keepConn = false } = {}) {
  const it = container[i];
  const pAbs = container === s.primary ? startOfPrimary(s, i) : 0;
  const kept = keepConn ? it.conn.map((c) => ({ c, abs: pAbs + c.off })) : [];
  dropTransitions(s, it.uid);
  container.splice(i, 1);
  for (const { c, abs } of kept) reattach(s, c, abs);
}
export function reattach(s, c, abs) {
  for (const p of s.primary) { const k = p.conn.indexOf(c); if (k >= 0) p.conn.splice(k, 1); }
  const u = primaryUnder(s, abs);
  if (!u) return false;
  c.off = abs - u.abs;
  u.it.conn.push(c);
  return true;
}
export function insertAt(s, container, i, item) {
  const l = container[i - 1]?.uid ?? null; const r = container[i]?.uid ?? null;
  if (container === s.primary) s.trans = s.trans.filter((x) => !(x.l === l && x.r === r));
  container.splice(i, 0, item);
}
// split the item at local frame f; the second piece gets what is anchored at or after f
export function blade(s, container, i, f) {
  const it = container[i];
  if (f <= 0 || f >= it.dur) throw new Error(`blade outside the clip: ${f} of ${it.dur}`);
  const b = { kind: it.kind, m: it.m ?? null, src: it.src ? it.src.add(fr(s, f)) : null, uid: uid(), dur: it.dur - f, conn: [], marks: [], ...looks(it) };
  b.conn = it.conn.filter((c) => c.off >= f).map((c) => Object.assign(c, { off: c.off - f }));
  it.conn = it.conn.filter((c) => !b.conn.includes(c));
  b.marks = it.marks.filter((m) => m >= f).map((m) => m - f);
  it.marks = it.marks.filter((m) => m < f);
  it.dur = f;
  for (const x of s.trans) if (x.l === it.uid) x.l = b.uid;
  container.splice(i + 1, 0, b);
  return b;
}
// a ripple trim of the start: k > 0 later in the source (shorter), k < 0 earlier (longer)
export function trimStart(s, container, i, k) {
  const it = container[i];
  it.src = it.src.add(fr(s, k));
  it.dur -= k;
  for (const c of it.conn) c.off -= k;
  it.marks = it.marks.map((m) => m - k);
}
export function moveWithin(s, from, i, to, j) {
  const [it] = from.splice(i, 1);
  dropTransitions(s, it.uid);
  to.splice(j, 0, it);
  return it;
}
export function roll(s, container, i, d) { // the edit point between i and i + 1 moves d frames
  const a = container[i]; const b = container[i + 1];
  a.dur += d; b.dur -= d; b.src = b.src.add(fr(s, d));
  for (const c of b.conn) c.off -= d;
  b.marks = b.marks.map((m) => m - d);
}
export function slide(s, container, i, d) {
  const a = container[i - 1]; const b = container[i + 1];
  a.dur += d; b.dur -= d; b.src = b.src.add(fr(s, d));
  for (const c of b.conn) c.off -= d;
  b.marks = b.marks.map((m) => m - d);
}

// ---- the model as FCPXML, in the fixtures' document shape ----
export function toFcpxml(s) {
  const R = s.R;
  const f = (k) => tv(onGrid(k, R));
  const formats = [];
  const assets = {};
  for (const [m, md] of Object.entries(s.media)) {
    let fmt = 'f1';
    if (!md.rate.eq(R)) { fmt = `fr${m}`; formats.push([fmt, tv(new Q(1n).div(md.rate))]); }
    assets[`m${m}`] = { start: tv(md.start), duration: '7200s', format: fmt };
  }
  const conform = (m) => (s.media[m].rate.eq(R) ? [] : [el('conform-rate', { scaleEnabled: '0', srcFrameRate: conformName(s.media[m].rate) })]);
  const tcf = (m) => (s.media[m].drop ? 'DF' : 'NDF');
  const marks = (it, local0) => it.marks.map((k) => el('marker', { start: tv(local0.add(fr(s, k))), duration: f(1), value: 'mark' }));
  const leaf = (it, offset, lane, local0Of) => {
    if (it.kind === 'gap') return el('gap', { offset: tv(offset), start: '0s', duration: f(it.dur), lane }, ...(local0Of ? local0Of(it) : []));
    if (it.kind === 'title') return el('title', { ref: 'e1', lane, offset: tv(offset), start: '0s', duration: f(it.dur) }, el('text', {}, `t${it.uid}`), ...marks(it, new Q(0n)), ...(local0Of ? local0Of(it) : []));
    const vol = it.vol === undefined ? [] : [el('adjust-volume', { amount: `${it.vol}dB` })];
    // what the owner sees of it besides its media and times: disabled, audio or video only, a role
    const shown = { ...(it.dis ? { enabled: '0' } : {}), ...(it.only ? { srcEnable: it.only } : {}), ...(it.role ? { audioRole: it.role } : {}), ...(it.name ? { name: it.name } : {}) };
    return el('asset-clip', { ref: `m${it.m}`, lane, offset: tv(offset), start: tv(it.src), duration: f(it.dur), tcFormat: tcf(it.m), ...shown }, ...conform(it.m), ...vol, ...marks(it, it.src), ...(local0Of ? local0Of(it) : []));
  };
  const children = (it) => {
    const local0 = it.kind === 'clip' ? it.src : new Q(0n);
    return it.conn.map((c) => {
      const off = local0.add(fr(s, c.off));
      if (c.kind === 'story') {
        let u = 0;
        return el('spine', { lane: c.lane, offset: tv(off) }, ...c.items.map((x) => { const e = leaf(x, fr(s, u), undefined); u += x.dur; return e; }));
      }
      return leaf(c, off, c.lane);
    });
  };
  const spine = [];
  let t = 0;
  const trAt = (l, r) => s.trans.find((x) => x.l === l && x.r === r);
  const tr = (x, at) => el('transition', { offset: tv(onGrid(Math.max(0, s.tc0 + at - x.dur / 2), R)), duration: f(x.dur) }, el('filter-video', { ref: 'e2', name: 'Cross Dissolve' }));
  s.primary.forEach((it, i) => {
    const x = trAt(s.primary[i - 1]?.uid ?? null, it.uid);
    if (x) spine.push(tr(x, t));
    spine.push(leaf(it, onGrid(s.tc0 + t, R), undefined, children));
    t += it.dur;
  });
  const endT = trAt(s.primary.at(-1)?.uid ?? null, null);
  if (endT) spine.push(tr(endT, t));
  const res = [
    el('format', { id: 'f1', frameDuration: tv(onGrid(1, R)), width: 1920, height: 1080 }),
    ...formats.map(([id, frameDuration]) => el('format', { id, frameDuration, width: 1920, height: 1080 })),
    ...Object.entries(assets).map(([id, a]) => el('asset', { id, name: `shot ${id}`, start: a.start, duration: a.duration, hasVideo: '1', hasAudio: '1', format: a.format }, el('media-rep', { kind: 'original-media', src: `file:///Volumes/Footage/shot-${id.slice(1)}.mov` }))),
    el('effect', { id: 'e1', name: 'Basic Title', uid: '.../Titles.localized/Bumper:Opener.localized/Basic Title.localized/Basic Title.moti' }),
    el('effect', { id: 'e2', name: 'Cross Dissolve', uid: 'FxPlug:4731E73A-8DAC-4113-9A30-AE85B1761265' }),
  ];
  return [
    '<?xml version="1.0" encoding="UTF-8"?>', '<!DOCTYPE fcpxml>',
    el('fcpxml', { version: '1.14' }, el('resources', {}, ...res), el('library', {}, el('event', { name: 'Edit' }, el('project', { name: 'p' },
      el('sequence', { format: 'f1', tcStart: tv(onGrid(s.tc0, R)), tcFormat: s.drop ? 'DF' : 'NDF', audioLayout: 'stereo', audioRate: '48k' }, el('spine', {}, ...spine)))))),
  ].join('\n');
}
// the cut0 asset id of a medium of the model
export const label = (src) => { const m = /shot-(\d+)\.mov/.exec(src); return m ? `a${m[1].padStart(16, '0')}` : null; };

// ---- two models compared: what one has that the other does not ----
// the roles a step may name, without a sub-role; any other is the owner's own
const STANDARD = new Set(['video', 'titles', 'dialogue', 'music', 'effects']);
const standardOf = (role) => (role && STANDARD.has(role.split('.')[0]) ? role.split('.')[0] : null);
// what a piece of a clip keeps of how the clip looks
const looks = (it) => ({ ...(it.dis ? { dis: true } : {}), ...(it.only ? { only: it.only } : {}), ...(it.role ? { role: it.role } : {}), ...(it.name ? { name: it.name } : {}) });
export const lookKey = (it) => `${it.dis ? 'disabled' : ''}|${it.only ?? ''}|${it.role ?? ''}|${it.name ?? ''}|${it.vol ?? 0}`;
export function canon(s) {
  const lay = layout(s);
  const pIdx = new Map(s.primary.map((x, i) => [x, i]));
  const prim = s.primary.map((x) => ({ k: x.kind, m: x.m ?? null, src: x.src ?? null, dur: x.dur, vol: x.vol ?? 0, marks: [...x.marks].sort((a, b) => a - b) }));
  const conns = lay.filter((x) => x.rel === 'conn').map((x) => ({ parent: pIdx.get(x.parent), lane: x.node.lane, abs: x.abs, k: x.node.kind, m: x.node.m ?? null, src: x.node.src ?? null, dur: connDur(x.node), vol: x.node.vol ?? 0, look: lookKey(x.node),
    items: x.node.kind === 'story' ? x.node.items.map((y) => ({ k: y.kind, m: y.m ?? null, src: y.src ?? null, dur: y.dur, vol: y.vol ?? 0 })) : null, marks: [...(x.node.marks ?? [])].sort((a, b) => a - b) }));
  conns.sort((a, b) => a.abs - b.abs || a.lane - b.lane || String(a.m).localeCompare(String(b.m)) || a.dur - b.dur);
  const starts = new Map(); let t = 0; for (const x of s.primary) { starts.set(x.uid, t); t += x.dur; }
  const trans = s.trans.map((x) => ({ at: x.r ? starts.get(x.r) : t, dur: x.dur, edge: !x.l ? 'start' : !x.r ? 'end' : null })).sort((a, b) => a.at - b.at);
  return { prim, conns, trans, total: t };
}
// a source time agrees to half a frame of its medium's rate
export function compare(a, b, s) {
  const out = [];
  const tol = (m) => (m && s.media[m] && !s.media[m].rate.eq(s.R) ? new Q(1n).div(s.media[m].rate).div(2n) : new Q(1n, 1000000n));
  const absQ = (q) => (q.n < 0n ? q.mul(-1) : q);
  const srcEq = (x, y, m) => (x === null || y === null ? x === y : absQ(x.sub(y)).cmp(tol(m)) <= 0);
  const item = (x, y) => x.k === y.k && x.m === y.m && x.dur === y.dur && x.vol === y.vol && (x.k !== 'clip' || srcEq(x.src, y.src, x.m));
  const show = (x) => (x.k === 'clip' ? `m${x.m}[${x.src.toNumber().toFixed(3)}s]x${x.dur}${x.vol ? `(${x.vol}dB)` : ''}` : `${x.k}x${x.dur}`);
  if (a.prim.length !== b.prim.length || a.prim.some((x, i) => !item(x, b.prim[i]))) out.push(`primary: got ${a.prim.map(show).join(' ')} | want ${b.prim.map(show).join(' ')}`);
  else a.prim.forEach((x, i) => { if (x.marks.join() !== b.prim[i].marks.join()) out.push(`markers on primary ${i}: got [${x.marks}] want [${b.prim[i].marks}]`); });
  const cshow = (c) => `${c.k === 'story' ? `story[${c.items.map(show).join(' ')}]` : show(c)}@${c.abs} lane ${c.lane} on #${c.parent}${c.marks.length ? ` marks[${c.marks}]` : ''}${c.look !== '|||' ? ` (${c.look})` : ''}`;
  const ceq = (x, y) => x.parent === y.parent && x.lane === y.lane && x.abs === y.abs && x.k === y.k && x.dur === y.dur && x.marks.join() === y.marks.join() && x.look === y.look
    && (x.k === 'story' ? x.items.length === y.items.length && x.items.every((z, i) => item(z, y.items[i])) : item(x, y));
  const left = [...b.conns];
  const extra = [];
  for (const c of a.conns) { const j = left.findIndex((y) => ceq(c, y)); if (j >= 0) left.splice(j, 1); else extra.push(c); }
  if (extra.length || left.length) out.push(`connected: got ${extra.map(cshow).join('; ') || '-'} | want ${left.map(cshow).join('; ') || '-'}`);
  const tshow = (x) => `${x.edge ?? 'edit'}@${x.at}x${x.dur}`;
  if (a.trans.map(tshow).join() !== b.trans.map(tshow).join()) out.push(`transitions: got ${a.trans.map(tshow).join(' ') || '-'} | want ${b.trans.map(tshow).join(' ') || '-'}`);
  return out;
}

// ---- a guide's steps done on a model, by their actions ----
// Each action names what it works on as the owner sees it (kind, medium, start, storyline or
// lane, source timecode); a step whose target is not there, or is not one item, is a problem.
export function perform(old, how) {
  const s = clone(old);
  const R = s.R;
  const problems = [];
  let range = null; // the source range marked in the browser
  let selected = null; // what the steps so far leave selected in the timeline (ASSUME.selection)
  let hand = null; // a clip dragged out of its storyline
  let where = '';
  const bad = (what) => problems.push(`${where}: ${what}`);
  // a timecode as frames from zero, and as frames of the timeline
  const framesOf = (tc) => { const t = timecodeSeconds(tc, R); if (!t) throw new Error(`not a timecode: ${tc}`); return Number(t.mul(R).roundHalfUp()); };
  const frameOf = (tc) => framesOf(tc) - s.tc0;
  const mediumOf = (asset) => { const m = /^a0*(\d+)$/.exec(asset ?? ''); return m ? Number(m[1]) : null; };
  const KIND = { clip: 'clip', gap: 'gap', title: 'title', storyline: 'story' };
  // the item a step names, which it leaves selected
  const find = (t) => { const x = locate(t); selected = x.node; return x; };
  // the source timecode a step names a clip by, at its medium's rate (ASSUME.source_frame)
  const shownSrc = (n) => { const md = s.media[n.m]; return timecodeOf(onGrid(nearestFrame(n.src, md.rate), md.rate), md.rate, { drop: md.drop }); };
  // the words a step tells one of two alike clips by (ASSUME.told): what the owner sees of it
  const shows = (n, w) => ({ disabled: !!n.dis, enabled: !n.dis, 'audio only': n.only === 'audio', 'video only': n.only === 'video', 'video and audio': !n.only }[w]
    ?? (/^role (\w+)$/.test(w) ? standardOf(n.role) === w.slice(5) : /^not role (\w+)$/.test(w) ? standardOf(n.role) !== w.slice(9) : false));
  const seenAlike = (a, b) => !a.dis === !b.dis && (a.only ?? null) === (b.only ?? null) && standardOf(a.role) === standardOf(b.role);
  const locate = (t) => {
    const f = frameOf(t.at);
    const m = mediumOf(t.asset);
    const rel = { primary: 'primary', connected: 'conn', storyline: 'story' }[t.place];
    const all = layout(s).filter((x) => x.abs === f && x.rel === rel && x.node.kind === KIND[t.kind] && (x.node.m ?? null) === m
      && (rel === 'primary' || (rel === 'conn' ? x.node.lane : x.parent.lane) === t.lane));
    const fits = (t.source && m ? all.filter((x) => x.node.src && shownSrc(x.node) === t.source) : all).filter((x) => !t.length || x.end - x.abs === framesOf(t.length)).filter((x) => !t.shown || shows(x.node, t.shown));
    if (!fits.length) throw new Error(`no ${t.kind}${m ? ` of m${m}` : ''} at ${t.at} in the ${t.place}${t.lane ? ` lane ${t.lane}` : ''}`);
    const same = fits.every((x) => x.node.kind === fits[0].node.kind && x.node.m === fits[0].node.m && x.rel === fits[0].rel && x.end === fits[0].end);
    if (!same) throw new Error(`${fits.length} items fit ${t.kind} at ${t.at}`);
    // only a name or a role of the owner's own tells them apart, and the step says how many there are
    if (fits.some((x) => lookKey(x.node) !== lookKey(fits[0].node)) && !(t.alike === fits.length && fits.every((x) => seenAlike(x.node, fits[0].node)))) throw new Error(`${fits.length} items that look unlike fit ${t.kind} at ${t.at}`);
    return fits[0];
  };
  // the storyline an edit point or a new item is in: the primary, or the connected one starting at a timecode
  const lineAt = (tc) => {
    if (!tc) return s.primary;
    const f = frameOf(tc);
    const st = layout(s).filter((x) => x.rel === 'conn' && x.node.kind === 'story' && x.abs === f);
    if (st.length !== 1) throw new Error(`${st.length} storylines start at ${tc}`);
    return st[0].node.items;
  };
  const baseOf = (items) => (items === s.primary ? 0 : layout(s).find((x) => x.rel === 'conn' && x.node.items === items).abs);
  const indexAt = (items, f) => {
    let t = baseOf(items);
    for (let i = 0; i <= items.length; i++) { if (t === f) return i; if (i < items.length) t += items[i].dur; }
    throw new Error(`no edit point at frame ${f}`);
  };
  const fromRange = (kind = 'clip') => {
    if (!range) throw new Error('no source range is marked');
    return { kind, m: range.m, src: range.src, dur: range.dur, uid: uid(), conn: [], marks: [] };
  };
  const TITLE_SECONDS = 3600; // ASSUME.default_length
  const blank = (kind, seconds) => ({ kind, m: null, src: null, dur: Math.round(R.toNumber() * seconds), uid: uid(), conn: [], marks: [] });
  const transAt = (f) => {
    const L = layout(s).filter((x) => x.rel === 'primary');
    const l = L.find((x) => x.end === f)?.node.uid ?? null; const r = L.find((x) => x.abs === f)?.node.uid ?? null;
    return { l, r, t: s.trans.find((x) => x.l === l && x.r === r) ?? null };
  };
  const markAt = (f) => {
    for (const x of layout(s)) if (x.node.marks) { const k = x.node.marks.indexOf(f - x.abs); if (k >= 0) return { x, k }; }
    throw new Error(`no marker at frame ${f}`);
  };
  const ops = {
    // a look at the timeline changes nothing
    look() {},
    moveAfter(a) {
      const x = find(a.target);
      const p = a.after ? locate(a.after) : null;
      const items = p ? p.container : lineAt(a.line);
      const [it] = x.container.splice(x.index, 1);
      dropTransitions(s, it.uid);
      insertAt(s, items, p ? items.indexOf(p.node) + 1 : 0, it);
    },
    blade(a) { const x = find(a.target); blade(s, x.container, x.index, frameOf(a.at) - x.abs); },
    delete(a) {
      const x = find(a.target);
      if (x.rel === 'conn') x.container.splice(x.index, 1); else rippleDelete(s, x.container, x.index);
      selected = null;
    },
    replaceWithGap(a) {
      const x = find(a.target); const it = x.node;
      const g = { kind: 'gap', m: null, src: null, dur: it.dur, uid: uid(), conn: it.conn, marks: [] };
      for (const t of s.trans) { if (t.l === it.uid) t.l = g.uid; if (t.r === it.uid) t.r = g.uid; }
      x.container.splice(x.index, 1, g);
      selected = g;
    },
    lift(a) {
      const x = find(a.target); const it = x.node;
      if (it.conn.length) throw new Error('Lift from Storyline of a clip with clips connected to it');
      ops.replaceWithGap(a);
      x.container[x.index].conn.push(Object.assign(it, { lane: 1, off: 0 }));
      selected = it;
    },
    changeDuration(a) {
      if (a.target) { find(a.target).node.dur = a.frames; return; }
      if (!selected) throw new Error('nothing is selected');
      selected.dur = a.frames;
    },
    roll(a) {
      const f = frameOf(a.at);
      const i = s.primary.findIndex((x, j) => startOfPrimary(s, j) + x.dur === f && j + 1 < s.primary.length);
      if (i < 0) throw new Error(`no edit point at ${a.at}`);
      roll(s, s.primary, i, frameOf(a.to) - f);
      selected = null;
    },
    slide(a) { const x = find(a.target); slide(s, x.container, x.index, a.frames); },
    slip(a) {
      const x = find(a.target); const it = x.node;
      const src = timecodeSeconds(a.source, s.media[it.m].rate);
      const k = Number(src.sub(it.src).mul(R).roundHalfUp());
      it.src = src; it.marks = it.marks.map((m) => m - k);
    },
    mark(a) {
      const m = mediumOf(a.asset); const own = s.media[m].rate;
      const first = timecodeSeconds(a.first, own); const last = timecodeSeconds(a.last, own);
      range = { m, src: first, dur: Number(last.add(new Q(1n).div(own)).sub(first).mul(R).roundHalfUp()) };
    },
    replace(a) { const x = find(a.target); const n = fromRange(); Object.assign(x.node, { m: n.m, src: n.src, dur: n.dur, marks: [] }); selected = x.node; },
    insert(a) { const items = lineAt(a.storyline); const n = fromRange(); insertAt(s, items, indexAt(items, frameOf(a.at)), n); selected = n; },
    append() { const n = fromRange(); insertAt(s, s.primary, s.primary.length, n); selected = n; },
    insertGap(a) { const items = lineAt(a.storyline); const n = blank('gap', 3); insertAt(s, items, indexAt(items, frameOf(a.at)), n); selected = n; },
    insertTitle(a) { const items = lineAt(a.storyline); const n = blank('title', TITLE_SECONDS); insertAt(s, items, indexAt(items, frameOf(a.at)), n); selected = n; },
    connect(a) { const n = Object.assign(fromRange(), { lane: a.lane }); const f = frameOf(a.at); reattach(s, n, f); selected = n; },
    connectTitle(a) { const n = Object.assign(blank('title', TITLE_SECONDS), { lane: a.lane }); reattach(s, n, frameOf(a.at)); selected = n; },
    // ASSUME.drag_lane
    moveConnected(a) { const x = find(a.target); x.node.lane = a.lane; reattach(s, x.node, frameOf(a.at)); },
    nudge(a) { const x = find(a.target); reattach(s, x.node, x.abs + a.frames); },
    dragOut(a) {
      const x = find(a.target);
      if (x.node.conn?.length) throw new Error('a clip dragged out of its storyline with clips connected to it');
      const [it] = x.container.splice(x.index, 1);
      dropTransitions(s, it.uid);
      hand = Object.assign(it, { lane: a.lane, off: 0 });
      selected = null;
    },
    dragTo(a) { if (!hand) throw new Error('nothing is dragged out'); hand.lane = a.lane; reattach(s, hand, frameOf(a.at)); selected = hand; hand = null; },
    // a connected clip dragged to an edit point of the primary storyline is inserted there (Apple's guide; ASSUME.drag_in)
    dragIn(a) {
      const x = find(a.target);
      if (x.rel === 'primary' || x.node.kind === 'story') throw new Error('a drag into the primary storyline of what is not a connected clip or a clip of a connected storyline');
      x.container.splice(x.index, 1);
      const { lane, off, ...it } = x.node;
      insertAt(s, s.primary, indexAt(s.primary, frameOf(a.at)), it);
      selected = it;
    },
    // ASSUME.break_apart
    breakApart(a) {
      const x = find(a.target);
      if (x.rel !== 'conn' || x.node.kind !== 'story') throw new Error('Break Apart Clip Items on what is not a connected storyline');
      x.container.splice(x.index, 1);
      let u = x.abs;
      for (const it of x.node.items) { const at = u; u += it.dur; reattach(s, Object.assign(it, { lane: x.node.lane, off: 0 }), at); }
      selected = null;
    },
    trimStart(a) { trimStartBy(find(a.target), frameOf(a.at) - find(a.target).abs); },
    trimEnd(a) { const x = find(a.target); x.node.dur = frameOf(a.at) - x.abs; },
    trimEdge(a) { const x = find(a.target); if (a.edge === 'start') trimStartBy(x, a.frames); else x.node.dur += a.frames; },
    speed(a) { find(a.target).node.dur = a.frames; },
    deleteTransition(a) { const { t } = transAt(frameOf(a.at)); if (!t) throw new Error(`no transition at ${a.at}`); s.trans.splice(s.trans.indexOf(t), 1); selected = null; },
    addTransition(a) {
      const { l, r, t } = transAt(frameOf(a.at));
      if (t) throw new Error(`a transition is already at ${a.at}`);
      if (l === null && r === null) throw new Error(`no edit point at ${a.at}`);
      const n = { l, r, dur: Math.round(R.toNumber()) };
      s.trans.push(n); selected = n;
    },
    transitionDuration(a) { const { t } = transAt(frameOf(a.at)); if (!t) throw new Error(`no transition at ${a.at}`); t.dur = a.frames; selected = t; },
    addMarker(a) {
      const f = frameOf(a.at);
      if (a.on) { const x = find(a.on); x.node.marks.push(f - x.abs); return; }
      // ASSUME.marker_owner: on the clip left selected, if one is
      const x = selected && layout(s).find((y) => y.node === selected && y.node.marks);
      if (x) {
        if (f < x.abs || f >= x.end) throw new Error(`Add Marker at ${a.at} with a clip selected that is not under the playhead`);
        x.node.marks.push(f - x.abs);
        return;
      }
      const u = primaryUnder(s, f); u.it.marks.push(f - u.abs);
    },
    deleteMarker(a) { const { x, k } = markAt(frameOf(a.at)); x.node.marks.splice(k, 1); },
    moveMarker(a) { const { x, k } = markAt(frameOf(a.at)); x.node.marks[k] = frameOf(a.to) - x.abs; },
    set(a) {
      if (!a.target) return;
      const x = find(a.target);
      if (a.volume !== undefined) x.node.vol = a.volume;
      if (a.enabled !== undefined) x.node.dis = !a.enabled;
      // a role of the owner's own, which a step does not name, as the one the new version gives
      if (a.role !== undefined && a.role !== 'video' && a.role !== 'titles') x.node.role = a.role ?? 'own';
    },
    // skimming is not modelled: every edit here is at the playhead, as with skimming off
    skimming(a) { if (a.on !== false) throw new Error('skimming is turned on'); },
  };
  // a start trimmed k frames later in the source: in a storyline it ripples; a connected clip's start moves
  function trimStartBy(x, k) {
    if (x.rel !== 'conn') { trimStart(s, x.container, x.index, k); return; }
    const it = x.node;
    it.src = it.src.add(fr(s, k)); it.dur -= k; it.marks = it.marks.map((m) => m - k);
    reattach(s, it, x.abs + k);
  }
  // the pairs of connected items over each other in one lane (ASSUME.lanes), with the lane
  const overlaps = () => {
    const L = layout(s).filter((x) => x.rel === 'conn').sort((a, b) => a.node.lane - b.node.lane || a.abs - b.abs);
    const out = new Map();
    L.forEach((a, i) => {
      for (let j = i + 1; j < L.length && L[j].node.lane === a.node.lane && L[j].abs < a.end; j++) {
        const [p, q] = [a.node.uid, L[j].node.uid].sort();
        if (a.abs < L[j].end) out.set(`${p} and ${q} in lane ${a.node.lane}`, a.node.lane);
      }
    });
    return out;
  };
  // The pairs a subgoal's checks name: "X and Y share time in lane L:", each item by what the
  // owner sees of it (its medium or kind, start, and the length or source in-point that tells it
  // from another like it), found in the state the subgoal leaves; "X shares time with N connected
  // items in lane L from T1 to T2:", every item X is over, as many as it says, over that time; and
  // "N more pairs of connected items share time in lanes L, M between T1 and T2:", pairs in those
  // lanes over each other only in that time, at least as many as it says.
  const SHARE = /^(the .+?) and (the .+?) share time in lane (-?\d+):/;
  const GROUP = /^(the .+?) shares time with (\d+) connected items in lane (-?\d+) from (\S+) to (\S+):/;
  const REST = /^(\d+) more pairs? of connected items share time in lanes? ([-\d, ]+) between (\S+) and (\S+):/;
  const ITEM = /^the (?:connected )?(?:clip of (a\d+)|(\w+)) at (\S+)(?: in lane -?\d+| in the primary storyline)?(?: \(the one (?:(\S+) \(\d+ frames?\) long|that opens on (\S+) of its source)\)| \((the [a-z ]+? one|the one with[A-Za-z ]+)\)| \(one of (\d+) alike here: see the pitfalls\))?$/;
  // the words of a clip told by what the owner sees, as a target gives them
  const TOLD = { 'the disabled one': 'disabled', 'the enabled one': 'enabled', 'the audio only one': 'audio only', 'the video only one': 'video only', 'the one with both video and audio': 'video and audio' };
  const toldOf = (w) => TOLD[w] ?? (/^the one with the (\w+) role$/.exec(w) ? `role ${w.split(' ')[4].toLowerCase()}` : /^the one without the (\w+) role$/.exec(w) ? `not role ${w.split(' ')[4].toLowerCase()}` : null);
  const namedIn = (text) => {
    const L = layout(s).filter((x) => x.rel === 'conn');
    const one = (d, lane) => {
      const m = ITEM.exec(d);
      if (!m) return null;
      const f = frameOf(m[3]); const md = mediumOf(m[1]);
      const fits = L.filter((x) => x.node.lane === lane && x.abs === f && (md ? x.node.m === md : x.node.kind === KIND[m[2]])
        && (!m[4] || x.end - x.abs === framesOf(m[4])) && (!m[5] || shownSrc(x.node) === m[5]) && (!m[6] || shows(x.node, toldOf(m[6]))));
      // items alike in length, source and how they look are alike in all the owner sees: it names each
      // (or, where the step says how many are alike but for a name or role of the owner's own, in all cut0 shows)
      const alike = fits.every((x) => x.end === fits[0].end && String(x.node.src) === String(fits[0].node.src)
        && (m[7] ? Number(m[7]) === fits.length && seenAlike(x.node, fits[0].node) : lookKey(x.node) === lookKey(fits[0].node)));
      return alike ? fits.map((x) => x.node.uid) : [];
    };
    const out = new Set();
    const pair = (p, q, l) => out.add(`${[p, q].sort().join(' and ')} in lane ${l}`);
    const lines = text.split('; ');
    for (const [, d1, d2, l] of lines.map((x) => SHARE.exec(x)).filter(Boolean)) {
      for (const p of one(d1, Number(l))) for (const q of one(d2, Number(l))) pair(p, q, l);
    }
    for (const [, d, n, l, t1, t2] of lines.map((x) => GROUP.exec(x)).filter(Boolean)) {
      for (const p of one(d, Number(l))) {
        const x = L.find((y) => y.node.uid === p);
        const over = L.filter((y) => y !== x && y.node.lane === x.node.lane && y.abs < x.end && x.abs < y.end);
        const from = Math.min(...over.map((y) => Math.max(x.abs, y.abs))); const to = Math.max(...over.map((y) => Math.min(x.end, y.end)));
        if (over.length === Number(n) && from === frameOf(t1) && to === frameOf(t2)) for (const y of over) pair(p, y.node.uid, l);
      }
    }
    for (const [, n, ls, t1, t2] of lines.map((x) => REST.exec(x)).filter(Boolean)) {
      const lanes = ls.split(', ').map(Number); const lo = frameOf(t1); const hi = frameOf(t2);
      const found = [...overlaps()].filter(([, l]) => lanes.includes(l)).map(([k]) => k).filter((k) => {
        const [p, q] = k.split(' in lane ')[0].split(' and ').map((u) => L.find((y) => y.node.uid === u));
        return Math.max(p.abs, q.abs) >= lo && Math.min(p.end, q.end) <= hi;
      });
      if (found.length >= Number(n)) for (const k of found) out.add(k);
    }
    return out;
  };
  // A subgoal is one edit: a pair it leaves sharing time that did not before it must be named in
  // one of its checks, both items; a pair that shares time before and after it need not be.
  // So is a pair a step makes and a later step of the same edit parts (ASSUME.lanes): Final Cut Pro
  // moves the item at that step.
  for (const sg of how.subgoals) {
    const before = overlaps();
    const made = new Set();
    for (const st of sg.steps) {
      where = `${sg.label} / ${st.do.slice(0, 60)}`;
      if (!st.action) { bad('the step has no action'); continue; }
      if (!ops[st.action.op]) { bad(`no such action ${st.action.op}`); continue; }
      const was = overlaps();
      try { ops[st.action.op](st.action); } catch (e) { bad(e.message); }
      for (const k of overlaps().keys()) if (!was.has(k) && !before.has(k)) made.add(k);
    }
    where = sg.label;
    const named = namedIn(sg.steps.map((st) => st.check ?? '').join('; '));
    for (const k of made) if (!named.has(k)) bad(`two connected items over each other: ${k}`);
  }
  return { state: s, problems };
}
