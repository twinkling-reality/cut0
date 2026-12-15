// Random old timelines of the checker's model (fcp-sim.mjs), and random edits on them as Final
// Cut makes them (fcp-sim.mjs ASSUME): the new versions a guide's steps must reach.
import {
  clone, layout, totalDur, uid, resetUid, rippleDelete, reattach, insertAt, blade, trimStart, moveWithin, roll, slide,
} from './fcp-sim.mjs';
import { Q, RATES, onGrid } from '../src/time.mjs';

export function rng(seed) {
  let a = seed >>> 0;
  const r = () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  r.int = (lo, hi) => lo + Math.floor(r() * (hi - lo + 1));
  r.pick = (xs) => xs[Math.floor(r() * xs.length)];
  return r;
}

const PROJECTS = [
  { rate: '25', drop: false, tc0: 0 }, { rate: '25', drop: false, tc0: 90000 }, { rate: '23.976', drop: false, tc0: 0 }, { rate: '23.976', drop: false, tc0: 86400 },
  { rate: '29.97', drop: true, tc0: 107892 }, { rate: '29.97', drop: false, tc0: 0 }, { rate: '24', drop: false, tc0: 0 },
];
const MEDIA_RATES = ['25', '23.976', '29.97', '24', '50', '30'];

// features: noConn, noStory, noTrans, noMarks leave those out; many gives clips several connected
// clips each; share keeps connected clips below the primary storyline that share time, as a library
// read may hold them, with long ones in lane -1 under many others; twins (with share) gives some
// of those a clip alike in medium, place and length, which the owner may tell from it by what
// they see (disabled, audio or video only, a standard role) or only by a name or role of their own.
const LOOKS = [{}, { dis: true }, { only: 'audio' }, { only: 'video' }, { role: 'music' }, { role: 'effects' }, { name: 'take 2' }, { role: 'own' }, { vol: -6 }, { role: 'dialogue.boom' }];
export function makeOld(r, { mixed = true, features = {} } = {}) {
  resetUid();
  const p = r.pick(PROJECTS);
  const R = RATES[p.rate];
  const s = { R, drop: p.drop, tc0: p.tc0, media: {}, primary: [], trans: [], ...(features.share ? { share: true } : {}) };
  for (let m = 1; m <= 6; m++) {
    const name = mixed && r() < 0.35 ? r.pick(MEDIA_RATES) : p.rate;
    const rate = RATES[name];
    const start = r() < 0.5 ? onGrid(Math.round(rate.toNumber()) * 3600, rate) : new Q(0n);
    s.media[m] = { rate, start, drop: name === '29.97' && r() < 0.5 };
  }
  const n = r.int(3, 7);
  for (let i = 0; i < n; i++) s.primary.push(r() < 0.1 && i > 0 ? gap(r) : clip(s, r));
  const conns = features.noConn ? 0 : features.many ? r.int(2, 3 * n) : r.int(0, 3);
  for (let i = 0; i < conns; i++) addConn(s, r);
  if (features.twins) for (const host of s.primary) for (const c of [...host.conn]) if (c.lane < 0 && r() < 0.5) host.conn.push({ ...c, uid: uid(), conn: [], marks: [], ...r.pick(LOOKS) });
  if (!features.noStory && r() < 0.2) {
    const host = r.pick(s.primary);
    host.conn.push({ kind: 'story', uid: uid(), lane: r.pick([1, 2]), off: r.int(0, host.dur - 1), items: Array.from({ length: r.int(2, 3) }, () => clip(s, r, { story: true })), conn: [], marks: [] });
  }
  if (!features.noTrans) {
    for (let i = 1; i < s.primary.length; i++) if (r() < 0.15 && s.primary[i - 1].kind === 'clip' && s.primary[i].kind === 'clip') s.trans.push({ l: s.primary[i - 1].uid, r: s.primary[i].uid, dur: r.pick([4, 6, 8, 10]) });
    if (r() < 0.08) s.trans.push({ l: null, r: s.primary[0].uid, dur: 10 });
    if (r() < 0.08) s.trans.push({ l: s.primary.at(-1).uid, r: null, dur: 10 });
  }
  if (!features.noMarks) for (const it of s.primary) if (it.kind === 'clip' && r() < 0.2) it.marks.push(r.int(0, it.dur - 1));
  separate(s);
  return s;
}
// Final Cut moves a connected item dropped over another in one lane to the next lane out from the
// primary storyline that is free over it (ASSUME.lanes); one below the primary storyline that a
// model which shares time keeps stays where it is.
export function separate(s) {
  const done = [];
  for (const x of layout(s).filter((y) => y.rel === 'conn').sort((a, b) => a.abs - b.abs)) {
    if (s.share && x.node.lane < 0) continue;
    while (done.some((y) => y.node.lane === x.node.lane && y.abs < x.end && x.abs < y.end)) x.node.lane += x.node.lane > 0 ? 1 : -1;
    done.push(x);
  }
}
const gap = (r) => ({ kind: 'gap', m: null, src: null, dur: r.int(10, 60), uid: uid(), conn: [], marks: [] });
export function clip(s, r, { story = false, minDur = 12 } = {}) {
  const m = r.int(1, 6);
  const own = s.media[m].rate;
  return { kind: 'clip', m, src: s.media[m].start.add(onGrid(r.int(0, 3000), own)), dur: r.int(minDur, story ? 50 : 120), uid: uid(), conn: [], marks: [] };
}
function addConn(s, r) {
  const host = r.pick(s.primary);
  const c = { ...clip(s, r, { minDur: 5 }), lane: r.pick(s.share ? [1, 1, 2, -1, -1, -2] : [1, 1, 1, 2, -1]), off: r.int(0, host.dur - 1) };
  c.dur = s.share && c.lane === -1 && r() < 0.3 ? r.int(60, 240) : Math.min(c.dur, 60);
  host.conn.push(c);
  return c;
}

// Is the model one Final Cut could hold?
export function valid(s) {
  if (!s.primary.length) return false;
  const srcOk = (x) => x.kind !== 'clip' || x.src.cmp(s.media[x.m].start) >= 0;
  for (const it of s.primary) {
    if (it.dur < 2 || !srcOk(it)) return false;
    if (it.marks.some((k) => k < 0 || k >= it.dur)) return false;
    for (const c of it.conn) {
      if (c.off < 0 || c.off >= it.dur) return false;
      if (c.kind === 'story') { if (!c.items.length || c.items.some((x) => x.dur < 2 || !srcOk(x))) return false; } else if (c.dur < 2 || !srcOk(c) || c.marks.some((k) => k < 0 || k >= c.dur)) return false;
    }
  }
  const ids = s.primary.map((x) => x.uid);
  for (const t of s.trans) {
    if (t.l === null && t.r !== ids[0]) return false;
    if (t.r === null && t.l !== ids.at(-1)) return false;
    if (t.l && t.r && ids.indexOf(t.r) !== ids.indexOf(t.l) + 1) return false;
    if (t.l && ids.indexOf(t.l) < 0) return false;
    if (t.r && ids.indexOf(t.r) < 0) return false;
  }
  return true;
}

const clips = (s) => s.primary.map((x, i) => i).filter((i) => s.primary[i].kind === 'clip');
const connClips = (s) => layout(s).filter((x) => x.rel === 'conn' && x.node.kind === 'clip');
const stories = (s) => layout(s).filter((x) => x.rel === 'conn' && x.node.kind === 'story');

export const OPS = {
  del(s, r) { if (s.primary.length < 3) return false; rippleDelete(s, s.primary, r.int(0, s.primary.length - 1)); return 'delete'; },
  delKeep(s, r) { const c = s.primary.map((x, i) => i).filter((i) => s.primary[i].conn.length); if (!c.length || s.primary.length < 3) return false; rippleDelete(s, s.primary, r.pick(c), { keepConn: true }); return 'delete keeping connected'; },
  ins(s, r) { insertAt(s, s.primary, r.int(0, s.primary.length), clip(s, r)); return 'insert'; },
  app(s, r) { insertAt(s, s.primary, s.primary.length, clip(s, r)); return 'append'; },
  blade(s, r) { const c = clips(s).filter((i) => s.primary[i].dur >= 4); if (!c.length) return false; const i = r.pick(c); blade(s, s.primary, i, r.int(1, s.primary[i].dur - 1)); return 'blade'; },
  jump(s, r) {
    const c = clips(s).filter((i) => s.primary[i].dur >= 12); if (!c.length) return false; const i = r.pick(c);
    const f = r.int(2, s.primary[i].dur - 6); const g = r.int(1, s.primary[i].dur - f - 2);
    blade(s, s.primary, i, f); blade(s, s.primary, i + 1, g); rippleDelete(s, s.primary, i + 1); return 'jump cut';
  },
  trimS(s, r) { const c = clips(s); const i = r.pick(c); if (i === undefined) return false; const k = r.pick([-8, -5, -3, -1, 1, 2, 4, 7]); trimStart(s, s.primary, i, k); return `trim start ${k}`; },
  trimE(s, r) { const c = clips(s); const i = r.pick(c); if (i === undefined) return false; const k = r.pick([-8, -5, -2, 1, 3, 6]); s.primary[i].dur += k; return `trim end ${k}`; },
  reorder(s, r) { if (s.primary.length < 3) return false; const i = r.int(0, s.primary.length - 1); let j = r.int(0, s.primary.length - 2); if (j >= i) j++; moveWithin(s, s.primary, i, s.primary, j > i ? j - 1 : j); return 'reorder'; },
  reorder2(s, r) { if (s.primary.length < 4) return false; for (let k = 0; k < 2; k++) OPS.reorder(s, r); return 'reorder twice'; },
  replace(s, r) { const c = clips(s).filter((i) => !s.primary[i].conn.length && !s.primary[i].marks.length); if (!c.length) return false; const i = r.pick(c); const n = clip(s, r); Object.assign(s.primary[i], { m: n.m, src: n.src, dur: n.dur }); return 'replace'; },
  rgap(s, r) { const c = clips(s); if (!c.length) return false; const i = r.pick(c); const it = s.primary[i]; const g = { kind: 'gap', m: null, src: null, dur: it.dur, uid: uid(), conn: it.conn, marks: [] }; for (const t of s.trans) { if (t.l === it.uid) t.l = g.uid; if (t.r === it.uid) t.r = g.uid; } s.primary.splice(i, 1, g); return 'replace with gap'; },
  lift(s, r) { const c = clips(s).filter((i) => !s.primary[i].conn.length); if (!c.length) return false; const i = r.pick(c); const it = s.primary[i]; const g = { kind: 'gap', m: null, src: null, dur: it.dur, uid: uid(), conn: [], marks: [] }; for (const t of s.trans) { if (t.l === it.uid) t.l = g.uid; if (t.r === it.uid) t.r = g.uid; } s.primary.splice(i, 1, g); g.conn.push({ ...it, lane: 1, off: 0 }); return 'lift'; },
  trAdd(s, r) { const j = r.int(1, s.primary.length - 1); if (!s.primary[j]) return false; const l = s.primary[j - 1].uid; const rr = s.primary[j].uid; if (s.trans.some((t) => t.l === l && t.r === rr)) return false; s.trans.push({ l, r: rr, dur: r.pick([4, 6, 8, 12]) }); return 'add transition'; },
  trDel(s, r) { if (!s.trans.length) return false; s.trans.splice(r.int(0, s.trans.length - 1), 1); return 'remove transition'; },
  trDur(s, r) { if (!s.trans.length) return false; r.pick(s.trans).dur += 2; return 'transition longer'; },
  cAdd(s, r) { addConn(s, r); return 'add connected'; },
  cDel(s, r) { const c = connClips(s); if (!c.length) return false; const x = r.pick(c); x.container.splice(x.container.indexOf(x.node), 1); return 'delete connected'; },
  cNudge(s, r) { const c = connClips(s); if (!c.length) return false; const x = r.pick(c); const k = r.pick([-6, -3, 2, 5, 9]); if (x.abs + k < 0 || x.abs + k >= totalDur(s)) return false; reattach(s, x.node, x.abs + k); return `nudge connected ${k}`; },
  cMove(s, r) { const c = connClips(s); if (!c.length) return false; const x = r.pick(c); x.node.lane = r.pick([1, 1, 2, -1]); reattach(s, x.node, r.int(0, totalDur(s) - 1)); return 'move connected'; },
  cTrimS(s, r) { const c = connClips(s); if (!c.length) return false; const x = r.pick(c); const k = r.pick([-4, -2, 3, 5]); x.node.src = x.node.src.add(onGrid(k, s.R)); x.node.dur -= k; x.node.marks = x.node.marks.map((q) => q - k); if (x.abs + k < 0) return false; reattach(s, x.node, x.abs + k); return `trim connected start ${k}`; },
  cTrimE(s, r) { const c = connClips(s); if (!c.length) return false; r.pick(c).node.dur += r.pick([-4, -2, 3, 6]); return 'trim connected end'; },
  pToC(s, r) { const c = clips(s).filter((i) => !s.primary[i].conn.length); if (!c.length || s.primary.length < 3) return false; const i = r.pick(c); const [it] = s.primary.splice(i, 1); s.trans = s.trans.filter((t) => t.l !== it.uid && t.r !== it.uid); const cn = { ...it, lane: r.pick([1, 2]), off: 0 }; s.primary[0].conn.push(cn); reattach(s, cn, r.int(0, totalDur(s) - 1)); return 'primary clip to connected'; },
  mAdd(s, r) { const c = clips(s); if (!c.length) return false; const it = s.primary[r.pick(c)]; it.marks.push(r.int(0, it.dur - 1)); return 'add marker'; },
  mDel(s, r) { const c = s.primary.filter((x) => x.marks.length); if (!c.length) return false; r.pick(c).marks.pop(); return 'delete marker'; },
  mMove(s, r) { const c = s.primary.filter((x) => x.marks.length); if (!c.length) return false; const it = r.pick(c); it.marks[0] = Math.max(0, Math.min(it.dur - 1, it.marks[0] + r.pick([-5, 4, 9]))); return 'move marker'; },
  sReorder(s, r) { const c = stories(s).filter((x) => x.node.items.length >= 2); if (!c.length) return false; const items = r.pick(c).node.items; const i = r.int(0, items.length - 1); let j = r.int(0, items.length - 2); if (j >= i) j++; moveWithin(s, items, i, items, j > i ? j - 1 : j); return 'storyline reorder'; },
  sDel(s, r) { const c = stories(s).filter((x) => x.node.items.length >= 2); if (!c.length) return false; const items = r.pick(c).node.items; items.splice(r.int(0, items.length - 1), 1); return 'storyline delete'; },
  // every clip of a connected storyline another medium: the diff gives a storyline replaced,
  // and clips replaced in it, some with a volume set
  sReplace(s, r) {
    const c = stories(s); if (!c.length) return false;
    const items = r.pick(c).node.items;
    items.forEach((it, i) => {
      const n = clip(s, r, { story: true });
      if (n.m === it.m) n.m = (n.m % 6) + 1;
      n.src = s.media[n.m].start.add(onGrid(r.int(0, 3000), s.media[n.m].rate));
      Object.assign(items[i], { m: n.m, src: n.src, dur: r() < 0.5 ? it.dur : n.dur, marks: [] });
      if (r() < 0.6) items[i].vol = r.pick([-12, -6, -3, 3]);
    });
    return 'storyline clips replaced';
  },
  // a connected clip given other media where it is, some with a volume set
  cReplace(s, r) {
    const c = connClips(s); if (!c.length) return false;
    const x = r.pick(c).node;
    const n = clip(s, r, { minDur: 5 });
    if (n.m === x.m) n.m = (n.m % 6) + 1;
    Object.assign(x, { m: n.m, src: s.media[n.m].start.add(onGrid(r.int(0, 3000), s.media[n.m].rate)), dur: r() < 0.5 ? x.dur : Math.min(n.dur, 60), marks: [] });
    if (r() < 0.4) x.vol = r.pick([-12, -6, 3]);
    return 'replace connected';
  },
  // a connected clip deleted from one parent, and one of other media on another at the same
  // offset: on a clip already there or on one inserted with it
  cSwap(s, r) {
    const c = connClips(s); if (!c.length) return false;
    const x = r.pick(c);
    x.container.splice(x.index, 1);
    let host = r.pick(s.primary.filter((p) => p !== x.parent));
    if (!host || r() < 0.5) { host = clip(s, r); insertAt(s, s.primary, r.int(0, s.primary.length), host); }
    if (x.node.off >= host.dur) return false;
    const n = clip(s, r, { minDur: 5 });
    if (n.m === x.node.m) n.m = (n.m % 6) + 1;
    host.conn.push({ ...n, src: s.media[n.m].start.add(onGrid(r.int(0, 3000), s.media[n.m].rate)), dur: Math.min(n.dur, 60), lane: x.node.lane, off: x.node.off });
    return 'swap connected across parents';
  },
  sTrimE(s, r) { const c = stories(s); if (!c.length) return false; r.pick(r.pick(c).node.items).dur += r.pick([-3, 4]); return 'storyline trim end'; },
  roll(s, r) { const c = s.primary.map((x, i) => i).filter((i) => s.primary[i].kind === 'clip' && s.primary[i + 1]?.kind === 'clip'); if (!c.length) return false; roll(s, s.primary, r.pick(c), r.pick([-5, -2, 3, 6])); return 'roll'; },
  slide(s, r) { const c = s.primary.map((x, i) => i).filter((i) => i > 0 && s.primary[i - 1].kind === 'clip' && s.primary[i]?.kind === 'clip' && s.primary[i + 1]?.kind === 'clip'); if (!c.length) return false; slide(s, s.primary, r.pick(c), r.pick([-4, 3, 5])); return 'slide'; },
};

export function edit(old, r, n, names = Object.keys(OPS)) {
  let s = clone(old);
  const done = [];
  for (let k = 0, tries = 0; k < n && tries < 60; tries++) {
    const name = r.pick(names);
    const t = clone(s);
    let what;
    try { what = OPS[name](t, r); } catch { what = false; }
    if (what) separate(t);
    if (!what || !valid(t)) continue;
    s = t; done.push(what); k++;
  }
  return { s, done };
}
