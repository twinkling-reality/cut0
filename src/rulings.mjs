// The owner's standing noes, held by cut0 at the moment a version is made. A no is a precedent of
// kind "rejection" that still stands, in its own project: it does not follow a clip into another
// work. cut0 holds it itself, from its own records, whatever the agent read or the model, when those
// records name something an export can be tested against:
//   - a check made from the no (its precedent), standing and reaching the work: the export breaks
//     the no when that check fails on the timeline as written (a check may name one asset, to hold
//     a no about one clip). A check made from a no that was reversed or replaced holds again for a
//     standing no the owner gives again on the same subject (subjectOf);
//   - a version the no turned down: versions of a scene compared (branches), or an option of a
//     decision that is a version (the option's branch, or a branch that answers the option). The
// A no in words alone, a kind of item in words, or an option's media alone names nothing an export
// can be tested against: it stays with the agent as text (brief, the plan prompt).
//
// Only the owner goes against a no, with the owner action "allow": for one run (an allow event that
// names the run), or for good (kept as a reversal of the no). Agreeing to a plan never does.
import { readTime, gridOf, snap } from './records.mjs';
import { layout, mediaGrid } from './fcpxml.mjs';
import { Q, readTv, isOnGrid, seconds, frameAtOrBefore, onGrid } from './time.mjs';

const RULING_ID = /\bt[1-9]\d{0,11}\b/g;
const ASSET_IN_TEXT = /\ba[0-9a-f]{16}\b/g;
const RANGE_IN_TEXT = /cut0:\/\/range\/(a[0-9a-f]{16})\/(\d+(?:\/\d+)?)s?-(\d+(?:\/\d+)?)s?/g;
const secs = (t) => (t === null || t === undefined ? null : readTime(t)?.toNumber() ?? null);
// The most noes a plan lists; the rest are counted.
export const PLAN_RULINGS_MAX = 20;
// After this many exports of a run refused for the owner's standing noes, dry runs included, the run
// ends and asks the owner.
export const ASK_AFTER = 3;

// What an export plays, from its clips as laid down ({ rate, frames or duration, clips: [{ asset,
// in, offset, frames }] }, as layout and buildFcpxml give them), frame by frame of the sequence: { rate, frames,
// run, pieces }, a piece a clip or a gap (what the owner holds of a range, black and silent, as the
// export writes it), assetOf(id) giving the asset. Picture is the media frame shown at each frame of the
// sequence, floor((in + k / rate) * its rate). Sound is laid on the sequence frame, as picture is:
// what is heard from a frame on is the sound from in + k / rate, and sound that starts less than a
// sequence frame apart is heard as the same.
export function playOf(laid, assetOf) {
  const seq = Q.of(laid.rate);
  const pieces = [];
  const gap = (k0, end) => { if (end > k0) pieces.push({ asset: null, gap: true, k0, end }); };
  let at = 0n;
  for (const c of laid.clips ?? []) {
    const a = assetOf(c.asset);
    const g = mediaGrid(a);
    const t = Q.of(c.in);
    const k0 = c.offset ? readTv(c.offset).mul(seq).floor() : at;
    gap(at, k0);
    // The time heard or shown at sequence frame k is o + k / rate, o = in - k0 / rate. A picture's
    // frame there is (A + k * B) / D, floored, in whole numbers.
    const o = t.sub(new Q(k0).div(seq));
    pieces.push({ asset: c.asset, sound: a.type !== 'video', k0, end: k0 + BigInt(c.frames), o, A: o.n * seq.n * g.n, B: seq.d * o.d * g.n, D: o.d * seq.n * g.d });
    at = k0 + BigInt(c.frames);
  }
  const frames = Number.isInteger(laid.frames) ? BigInt(laid.frames) : laid.duration ? readTv(laid.duration).mul(seq).floor() : at;
  gap(at, frames);
  return { rate: seq, frames, run: runOf(pieces.filter((x) => !x.gap).map((x) => x.asset)), pieces };
}
// Whether two exports, laid at the same sequence rate, play the same thing: at every frame of the
// sequence the same asset, the same picture frame, and sound less than one sequence frame apart.
// Whatever their names, their address forms or where they were cut in two; one real frame of picture
// on one edge, or sound a whole sequence frame apart, is another version.
export function samePlay(x, y) {
  if (!x || !y || x.frames !== y.frames || x.run !== y.run || !x.rate.eq(y.rate)) return false;
  const frame = new Q(1n).div(x.rate);
  const unit = (p, k) => (p.A + k * p.B) / p.D;
  let i = 0;
  let j = 0;
  let k = 0n;
  while (i < x.pieces.length && j < y.pieces.length) {
    const p = x.pieces[i];
    const q = y.pieces[j];
    const end = p.end < q.end ? p.end : q.end;
    if (p.asset !== q.asset || p.sound !== q.sound || !!p.gap !== !!q.gap) return false;
    // Two gaps are both black and silent: nothing more to compare.
    if (!p.gap && p.sound) {
      const d = p.o.sub(q.o);
      if ((d.n < 0n ? new Q(-d.n, d.d) : d).cmp(frame) >= 0) return false;
    } else if (!p.gap && !p.o.eq(q.o)) {
      for (let f = k; f < end; f++) if (unit(p, f) !== unit(q, f)) return false;
    }
    k = end;
    if (p.end === end) i += 1;
    if (q.end === end) j += 1;
  }
  return true;
}
// The clips as written, in seconds, for checks: { asset, in_s, out_s, ref }.
export function writtenOf(laid) {
  const seq = Q.of(laid.rate);
  return (laid.clips ?? []).map((c, i) => {
    const tIn = Q.of(c.in);
    return { asset: c.asset, in_s: tIn.toNumber(), out_s: tIn.add(new Q(BigInt(c.frames)).div(seq)).toNumber(), ref: `ranges[${i}]` };
  });
}
// The assets a list of clips plays, in order, those that follow one another once.
const runOf = (assets) => assets.filter((a, i) => a !== assets[i - 1]).join(' ');

// The subject of a no, to know a no given again: the same decision or versions turning down the same
// options, the same kind of item, or the same words on the same scene or thread.
const norm = (t) => String(t ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
export function subjectOf(d) {
  const rejected = (d.rejected ?? []).map((r) => r.option).sort().join(',');
  if (d.decision) return `d|${d.decision}|${rejected}`;
  if (Array.isArray(d.branches)) return `b|${[...d.branches].sort().join(',')}|${rejected}`;
  if (d.kind_of) return `k|${norm(d.kind_of)}`;
  if (d.text) return `w|${d.thread ?? d.scene ?? ''}|${norm(d.text)}`;
  return null;
}

export function createRulings({ store, checks }) {
  const db = store.db;
  const all = (sql, ...a) => db.prepare(sql).all(...a);
  const get = (sql, ...a) => db.prepare(sql).get(...a);
  const json = (s) => (s === null || s === undefined ? null : JSON.parse(s));
  const standingNo = (id) => {
    const r = typeof id === 'string' ? get('SELECT id, kind, status, project, class FROM precedents WHERE id = ?', id) : null;
    return r && r.kind === 'rejection' && r.status === 'standing' ? r : null;
  };

  function reader(project) {
    const memo = new Map();
    const once = (k, f) => { if (!memo.has(k)) memo.set(k, f()); return memo.get(k); };
    const assets = new Map();
    const asset = (id) => { if (!assets.has(id)) assets.set(id, store.getAsset(id)); return assets.get(id); };
    const noesOf = (p) => once(`noes|${p}`, () => all("SELECT id, class, author, scene, data FROM precedents WHERE project = ? AND kind = 'rejection' AND status = 'standing' ORDER BY event", p)
      .map((r) => ({ id: r.id, class: r.class, author: r.author, data: { ...json(r.data), scene: r.scene ?? undefined } })));
    const versions = () => once('versions', () => {
      const ranges = new Map();
      const answers = new Map();
      for (const b of all('SELECT id, data FROM branches WHERE project = ?', project)) {
        const d = json(b.data);
        ranges.set(b.id, d.ranges ?? []);
        if (d.option?.decision) {
          const k = `${d.option.decision}|${d.option.option}`;
          answers.set(k, [...(answers.get(k) ?? []), b.id]);
        }
      }
      return { ranges, answers };
    });
    const decisions = () => once('decisions', () => new Map(all('SELECT id, data FROM decisions WHERE project = ?', project).map((r) => [r.id, json(r.data)])));
    const held = (id) => (project ? store.holdOf(id, store.assetPaths(id, project)[0]?.path) : null);
    return { noesOf, versions, decisions, asset, held };
  }

  function turnedDown(p, rd) {
    const rejected = (p.rejected ?? []).map((r) => r.option);
    if (!rejected.length) return [];
    if (Array.isArray(p.branches)) return rejected.filter((id) => p.branches.includes(id));
    if (!p.decision) return [];
    const out = new Set();
    for (const o of rd.decisions().get(p.decision)?.options ?? []) if (rejected.includes(o.id) && o.branch) out.add(o.branch);
    for (const o of rejected) for (const id of rd.versions().answers.get(`${p.decision}|${o}`) ?? []) out.add(id);
    return [...out];
  }
  function versionOf(id, rd) {
    const ranges = [];
    for (const r of rd.versions().ranges.get(id) ?? []) {
      const out = r.out ?? rd.asset(r.asset)?.duration ?? null;
      if (out === null || out === undefined) return null;
      ranges.push({ asset: r.asset, in: String(r.in ?? 0), out: String(out), in_s: secs(r.in ?? 0), out_s: secs(String(out)) });
    }
    return ranges.length ? { id, ranges, run: runOf(ranges.map((r) => r.asset)) } : null;
  }

  // Every standing no of a work, with what cut0 can test it by: { id, class, checks, versions,
  // enforced }. Checks come from the work's standing checks (its own and those lifted to a level
  // that reaches it, less those an override here sets aside); versions are the work's own.
  function noes(project, rd = reader(project)) {
    const byId = new Map();
    const add = (n) => {
      if (!byId.has(n.id)) byId.set(n.id, { id: n.id, class: n.class, checks: [], versions: [] });
      return byId.get(n.id);
    };
    const own = rd.noesOf(project);
    for (const n of own) add(n).versions.push(...turnedDown(n.data, rd).map((id) => versionOf(id, rd)).filter(Boolean));
    const here = new Map(own.map((n) => [n.id, n]));
    for (const c of checks.standing(project)) {
      const n = here.get(c.precedent) ?? heirOf(c.precedent, rd);
      if (n) add(n).checks.push(c);
    }
    return [...byId.values()].map((n) => ({ ...n, enforced: n.checks.length > 0 || n.versions.length > 0 }));
  }
  function heirOf(id, rd) {
    const p = typeof id === 'string' ? get('SELECT id, kind, status, project, class, scene, data FROM precedents WHERE id = ?', id) : null;
    if (!p || p.kind !== 'rejection') return null;
    if (p.status === 'standing') return { id: p.id, class: p.class };
    if (!['reversed', 'superseded'].includes(p.status)) return null;
    const key = subjectOf({ ...json(p.data), scene: p.scene ?? undefined });
    if (!key) return null;
    return rd.noesOf(p.project).filter((n) => n.author === 'owner' && subjectOf(n.data) === key).at(-1) ?? null;
  }

  // Media-grid-canonicalized projection of an export as laid down, matching how graph.mjs stores
  // proposed branch ranges via toRange and layout. Computed only when at least one video clip starts
  // off its media's frame grid (as in a mixed-rate base clip starting on project frames).
  function canonPlay(laid, rd, rate = laid.rate) {
    const clips = laid.clips ?? [];
    if (!clips.length) return null;
    let offGrid = false;
    for (const c of clips) {
      const a = rd.asset(c.asset);
      if (!a) return null;
      if (a.type === 'video' && !isOnGrid(Q.of(c.in), mediaGrid(a))) { offGrid = true; break; }
    }
    if (!offGrid) return null;
    try {
      const seq = Q.of(laid.rate);
      const ranges = [];
      for (const c of clips) {
        const a = rd.asset(c.asset);
        const grid = gridOf(a);
        if (!grid) return null;
        const tIn = Q.of(c.in);
        const tOut = tIn.add(new Q(BigInt(c.frames)).div(seq));
        const rIn = snap(tIn, grid);
        let rOut = snap(tOut, grid);
        const dur = seconds(a.media?.duration_exact ?? a.duration_exact ?? a.duration ?? 0);
        const end = onGrid(frameAtOrBefore(dur, grid), grid);
        if (rOut.cmp(end) > 0) {
          if (rOut.sub(dur).toNumber() > 2 / grid.toNumber() + 0.001) return null;
          rOut = end;
        }
        if (rOut.cmp(rIn) <= 0) return null;
        ranges.push({ asset: a, in: rIn.toString(), out: rOut.toString(), held: rd.held(c.asset) });
      }
      return playOf(layout(ranges, rate), rd.asset);
    } catch { return null; }
  }

  // The standing noes an export by this lane breaks, less those the owner allowed for it: [{ ruling,
  // field }], field naming the range that breaks it (or all the ranges, for a version). laid is the
  // export as written ({ rate, clips }). over: for an export over the owner's timeline, what the checks
  // count besides its clips (checks.run's length, shots and unread).
  function broken(project, laid, lane = null, over = {}) {
    const rd = reader(project);
    const ok = new Set(allowedFor(lane));
    const held = noes(project, rd).filter((n) => n.enforced && !ok.has(n.id));
    if (!held.length) return [];
    const byCheck = new Map(held.flatMap((n) => n.checks.map((c) => [c.id, n.id])));
    const failed = new Map();
    if (byCheck.size) {
      const r = checks.run(project, writtenOf(laid), { ...over, whole: true, only: held.flatMap((n) => n.checks) });
      for (const f of r.failed) {
        const id = byCheck.get(f.check);
        if (id && !failed.has(id)) failed.set(id, f.range?.ref ?? 'ranges');
      }
    }
    const run = runOf(laid.clips.map((c) => c.asset));
    let play = null;
    let canon = undefined;
    const canonOf = () => (canon === undefined ? (canon = canonPlay(laid, rd)) : canon);
    const plays = new Map();
    const playsOf = (v) => {
      if (!plays.has(v.id)) {
        let x = null;
        try { x = playOf(layout(v.ranges.map((r) => ({ asset: rd.asset(r.asset), in: r.in, out: r.out, held: rd.held(r.asset) })), laid.rate), rd.asset); } catch { x = null; }
        plays.set(v.id, x);
      }
      return plays.get(v.id);
    };
    const out = [];
    for (const n of held) {
      let field = failed.get(n.id) ?? null;
      for (const v of field ? [] : n.versions) {
        if (v.run !== run || v.ranges.some((r) => !rd.asset(r.asset))) continue;
        play ??= playOf(laid, rd.asset);
        const vp = playsOf(v);
        if (samePlay(vp, play) || samePlay(vp, canonOf())) { field = 'ranges'; break; }
      }
      if (field) out.push({ ruling: n.id, field });
    }
    return out;
  }

  // The noes the owner allowed for this lane (a run), from the allow events alone (indexed).
  const allowedFor = (lane) => (lane ? all("SELECT DISTINCT json_extract(payload, '$.ruling') AS ruling FROM events WHERE kind = 'allow' AND actor_type = 'owner' AND json_extract(payload, '$.run') = ? ORDER BY id", lane).map((r) => r.ruling) : []);
  const allowed = (ruling, lane) => allowedFor(lane).includes(ruling);
  // A standing no that reaches a work: its own, or one lifted to a level that reaches it.
  const noesAbove = (project) => new Set(store.standingFor({ project, scene: null, topics: [] }).filter((p) => p.kind === 'rejection').map((p) => p.id));
  const reaching = (project, id) => {
    const r = standingNo(id);
    return r && (r.project === project || noesAbove(project).has(id)) ? r : null;
  };

  // The standing noes a plan goes against, worked out by cut0 from the plan's own words, never only
  // the agent's say: a no it names by id ("named"), a no whose subject a range it names overlaps (the
  // clip of a check made from it, or a range of a version it turned down: "range"), and a no whose
  // check is about a clip it names by asset id ("asset"). Enforcement stays in the export. At most
  // PLAN_RULINGS_MAX, those named first: { list: [{ ruling, how, enforced }], more }.
  function inPlan(project, text) {
    const t = String(text ?? '');
    const ids = new Set(t.match(RULING_ID) ?? []);
    const assets = new Set(t.match(ASSET_IN_TEXT) ?? []);
    const ranges = [...t.matchAll(RANGE_IN_TEXT)].map((m) => ({ asset: m[1], in_s: secs(m[2]), out_s: secs(m[3]) })).filter((r) => r.in_s !== null && r.out_s !== null);
    const over = (a, b) => a.asset === b.asset && a.in_s < b.out_s && b.in_s < a.out_s;
    const found = [];
    for (const n of noes(project)) {
      const range = ranges.some((r) => n.checks.some((c) => c.asset === r.asset) || n.versions.some((v) => v.ranges.some((x) => over(r, x))));
      const how = ids.has(n.id) ? 'named' : range ? 'range' : n.checks.some((c) => c.asset && assets.has(c.asset)) ? 'asset' : null;
      if (how) found.push({ ruling: n.id, how, enforced: n.enforced });
    }
    // A no named by id that is not this work's own, or that names nothing to test, is still listed.
    for (const id of ids) if (!found.some((x) => x.ruling === id) && reaching(project, id)) found.push({ ruling: id, how: 'named', enforced: false });
    const order = { named: 0, range: 1, asset: 2 };
    found.sort((a, b) => order[a.how] - order[b.how]);
    return { list: found.slice(0, PLAN_RULINGS_MAX), more: Math.max(0, found.length - PLAN_RULINGS_MAX) };
  }

  // Exports of a lane refused while the daemon runs (a run lives no longer than the daemon): for the
  // version count, and for standing noes, with the noes, dry runs included.
  const tallies = new Map();
  const tally = (lane) => tallies.get(lane) ?? { versions: 0, noes: 0, rulings: [] };
  function refused(lane, kind, rulings = []) {
    const t = { ...tally(lane) };
    t[kind] += 1;
    t.rulings = [...new Set([...t.rulings, ...rulings])];
    tallies.set(lane, t);
    return t;
  }

  // The exports a lane made, oldest first, each with its clips as laid down (indexed by author).
  const madeBy = (lane) => all('SELECT id, project, name, data FROM exports WHERE author = ? ORDER BY event', lane).map((r) => ({ id: r.id, project: r.project, name: r.name, info: json(r.data) }));

  // Whether two exports as laid down play the same (samePlay), the earlier laid again at the later
  // one's sequence rate first, as a turned-down version is laid at the export's rate: the same clips at
  // another rate are the same version. False for one that cannot be read so (recorded without its
  // clips as laid).
  function samePlayed(later, earlier) {
    try {
      const rd = reader(null);
      const at = Q.of(later.rate).eq(Q.of(earlier.rate)) ? earlier : layout(earlier.clips.map((c) => ({
        asset: rd.asset(c.asset), in: c.in, out: Q.of(c.in).add(new Q(BigInt(c.frames)).div(Q.of(earlier.rate))).toString(),
      })), later.rate);
      const pLater = playOf(later, rd.asset);
      const pEarlier = playOf(at, rd.asset);
      if (samePlay(pLater, pEarlier)) return true;
      if (pLater.pieces.some((p) => p.gap) || pEarlier.pieces.some((p) => p.gap)) return false;
      const cLater = canonPlay(later, rd, later.rate);
      const cEarlier = canonPlay(earlier, rd, later.rate);
      return (cLater || cEarlier) ? samePlay(cLater ?? pLater, cEarlier ?? pEarlier) : false;
    } catch { return false; }
  }

  return { noes, broken, allowed, allowedFor, reaching, inPlan, tally, refused, madeBy, samePlayed };
}
