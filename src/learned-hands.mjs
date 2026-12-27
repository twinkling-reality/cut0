// What the person changed with their own hands in Final Cut Pro, of a cut that was made for them: which of its shots they made
// longer or shorter, took out, or put back. learned-seen.mjs puts it beside what they said.
//
// cut0 reads a library again after each change (fcp/connector.mjs) and keeps every reading. Nothing says which cut a timeline came from,
// so it is taken for one only where the first reading of it is that cut, or a part of it, shot for shot. What is another in the
// newest reading is then theirs. Somebody who puts a film together by hand makes nearly every clip shorter as they go: that is the
// work and no wish, and it is not read here, as such a timeline was never a cut, or was there before the cut that was made of it. Nor is one that became another film since, one that
// is nearer to a later cut by now, or one while an agent worked in Final Cut: nobody can tell whose hand it was.
import { rowsByRun } from './clips-out.mjs';
import { forgettable } from './newest.mjs';
import { seconds } from './time.mjs';
import { listKey } from './work-folders/version-file.mjs';
import { matchShots } from './work-folders/changes.mjs';

// How near two ends have to be to be the same, how much of the first reading has to be the cut and of the newest still be, and of how many shots.
const NEAR_S = 0.1;
const IS_IT = 0.9;
const STILL_IT = 0.5;
const FEWEST_SHOTS = 5;
const parse = (s) => { try { return JSON.parse(s); } catch { return null; } };
const num = (t) => { try { return seconds(t).toNumber(); } catch { return null; } };

// A clip that was cut in two and left in its place is one shot still.
function joined(list) {
  const out = [];
  for (const s of list) {
    const l = out.at(-1);
    if (l && l.asset === s.asset && Number.isFinite(l.out) && Number.isFinite(s.in) && Math.abs(l.out - s.in) <= NEAR_S / 2) out[out.length - 1] = { ...l, out: s.out, long: l.long + s.long };
    else out.push({ ...s });
  }
  return out;
}
// What share of two lists is the same shots at the same length.
function sameShare(a, b) {
  if (Math.min(a.length, b.length) < IS_IT * Math.max(a.length, b.length)) return 0;
  const left = new Map();
  for (const s of b) { if (!left.has(s.asset)) left.set(s.asset, []); left.get(s.asset).push(s); }
  let n = 0;
  for (const s of a) {
    const l = left.get(s.asset) ?? [];
    const i = l.findIndex((o) => Math.abs((o.in ?? s.in ?? 0) - (s.in ?? o.in ?? 0)) <= NEAR_S && Math.abs(o.long - s.long) <= NEAR_S);
    if (i >= 0) { l.splice(i, 1); n++; }
  }
  return n / Math.max(a.length, b.length);
}

// By how much a shot has to be longer to have been made longer: more than a trim of the edge (undone.mjs says the same). 1, -1, or 0 for as long as it was.
const LONGER_S = 0.4;
const LONGER_SHARE = 0.12;
export const longerBy = (was, now) => (Math.abs(now - was) >= Math.max(LONGER_S, LONGER_SHARE * was) ? Math.sign(now - was) : 0);

// Every timeline whose clips are others than when it was first read, as its readings are kept: [{ asset, class, reads: [{ time, kept, event }], shots(i), first(i) }], the
// oldest reading first. shots(i): the clips in one of them; first(i): which shot of the first reading each of those is, or null.
const memo = forgettable();
function timelines(store, project) {
  const { db } = store;
  const mark = Object.values(db.prepare("SELECT max(event) AS newest, count(*) AS n FROM observations WHERE project = ? AND name = 'fcp.sequence'").get(project)).join(' ');
  if (!memo.has(db)) memo.set(db, new Map());
  const held = memo.get(db);
  if (held.get(project)?.mark === mark) return held.get(project).out;
  const by = new Map();
  for (const r of db.prepare("SELECT asset, run, event, time, class, json_extract(value, '$.saved') AS saved, json_extract(value, '$.is_reference') AS inside FROM observations WHERE project = ? AND name = 'fcp.sequence' ORDER BY event").all(project)) {
    if (!by.has(r.asset)) by.set(r.asset, []);
    by.get(r.asset).push(r);
  }
  const { from: table, stays } = rowsByRun(db);
  const placed = db.prepare(`SELECT t_in, t_out, value, class FROM ${table} WHERE ${stays} AND run = ? AND asset = ? AND project = ? AND name = 'fcp.placement'`);
  const out = [];
  for (const l of by.values()) {
    if (l.length < 2 || l.at(-1).inside) continue;
    const once = (f) => { const had = new Map(); return (i) => { if (!had.has(i)) had.set(i, f(i)); return had.get(i); }; };
    const rows = (i) => placed.all(l[i].run, l[i].asset, project);
    // Read and as it was, which most of a library is: none of its clips is looked at.
    const [a, b] = [rows(0), rows(l.length - 1)];
    if (a.length === b.length && a.every((o, i) => o.t_in === b[i].t_in && o.t_out === b[i].t_out && o.value === b[i].value)) continue;
    // The clips of its main storyline, in their order.
    const read = once((i) => {
      let cls = l[i].class; const list = [];
      for (const o of i === 0 ? a : i === l.length - 1 ? b : rows(i)) {
        if (o.class !== 'D') cls = o.class;
        const v = parse(o.value); const [from, to] = [num(o.t_in), num(o.t_out)];
        if (v?.kind !== 'clip' || v.connected_to !== null || from === null || to === null) continue;
        const m = /^cut0:\/\/(?:range\/([^/]+)\/([^-]+)-(.+)|asset\/(.+))$/.exec(v.files?.[0] ?? v.sources?.[0] ?? '');
        if (m) list.push({ asset: m[1] ?? m[4], in: m[2] ? num(m[2]) : null, out: m[3] ? num(m[3]) : null, long: to - from, at: from });
      }
      return { cls, list: joined(list.sort((x, y) => x.at - y.at)).map((s, n) => ({ ...s, index: n + 1 })) };
    });
    const shots = (i) => read(i).list;
    if (shots(0).length < FEWEST_SHOTS) continue;
    const first = once((i) => matchShots(shots(i), shots(0))); const n = l.length - 1;
    if (shots(n).length === shots(0).length && first(n).every((j, i) => j !== null && !longerBy(shots(0)[j].long, shots(n)[i].long))) continue;
    out.push({
      asset: l[0].asset, shots, first, class: [read(0).cls, read(l.length - 1).cls].find((c) => c !== 'D') ?? 'D',
      reads: l.map((r) => { const saved = Date.parse(r.saved ?? ''); return { time: Number.isFinite(saved) ? new Date(saved).toISOString() : r.time, kept: r.time, event: r.event }; }),
    });
  }
  held.set(project, { mark, out });
  return out;
}

// cuts: () => [{ time, shots: [{ asset, in, out, long, part, ... }], ... }], the oldest first; asked for only where a timeline changed. Gives
// [{ id, class, cut, was, now, of, since }], one for each timeline that was one of them or a part of one: was, its shots as they were read first,
// and now, as they were read last. of(shot): the shot of the cut that one of was is, or null. since(shot): when a shot of was or of now became as
// it is now, { time, kept, event }, kept: when cut0 read it. What was changed before a rule is not said after it because the library was read again.
export function byHand(store, project, cuts) {
  const read = timelines(store, project);
  if (!read.length) return [];
  const from = cuts().flatMap((cut) => {
    const parts = new Map();
    for (const s of cut.shots) { const k = listKey(s.part ?? ''); if (!parts.has(k)) parts.set(k, []); parts.get(k).push(s); }
    return [cut.shots, ...(parts.size > 1 ? parts.values() : [])].map((l) => ({ cut, shots: joined(l) })).filter((x) => x.shots.length >= FEWEST_SHOTS);
  });
  // What an agent did in Final Cut itself, as far as it was written down (graph/records.mjs).
  const agents = store.db.prepare('SELECT data FROM actions WHERE project = ? AND julianday(time) >= julianday(?) AND julianday(time) <= julianday(?)');
  const inFinalCut = (a) => /final ?cut|\bfcp\b/i.test(JSON.stringify([parse(a.data)?.app ?? '', parse(a.data)?.target ?? '']));
  const out = [];
  for (const t of read) {
    const n = t.reads.length - 1; const [was, now] = [t.shots(0), t.shots(n)];
    const near = (list) => from.map((x) => ({ ...x, share: sameShare(x.shots, list) }));
    // Sent before it was first read: else it is their own film, of which a cut was made.
    const best = near(was).reduce((a, x) => (x.share >= IS_IT && x.share >= (a?.share ?? 0) && Date.parse(x.cut.time) <= Date.parse(t.reads[0].kept) ? x : a), null);
    if (!best) continue;
    const mine = sameShare(best.shots, now);
    if (near(now).some((x) => x.share > mine && Date.parse(x.cut.time) <= Date.parse(t.reads[n].time))) continue;
    if (t.first(n).filter((j) => j !== null).length < STILL_IT * Math.max(was.length, now.length) || agents.all(project, t.reads[0].kept, t.reads[n].kept).some(inFinalCut)) continue;
    const to = matchShots(was, best.shots);
    // What became of a shot in a reading: gone, or how much longer than at first; and of one that came later, whether it is there.
    const became = (s, i) => {
      if (was[s.index - 1] !== s) return matchShots([s], t.shots(i))[0] !== null;
      const k = t.first(i).indexOf(s.index - 1);
      return k < 0 ? null : longerBy(s.long, t.shots(i)[k].long);
    };
    const since = (s) => {
      const is = became(s, n); let [no, yes] = [0, n];
      while (yes - no > 1) { const mid = (no + yes) >> 1; if (became(s, mid) === is) yes = mid; else no = mid; }
      return t.reads[yes];
    };
    out.push({ id: t.asset, class: t.class, cut: best.cut, was, now, since, of: (s) => (to[s.index - 1] === null ? null : best.shots[to[s.index - 1]]) });
  }
  return out;
}
