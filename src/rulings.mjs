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
//     export breaks the no when it plays what that version played when he said it (samePlay).
// A no in words alone, a kind of item in words, or an option's media alone names nothing an export
// can be tested against: it stays with the agent as text (brief, the plan prompt).
//
// Only the owner goes against a no, with the owner action "allow": for one run (an allow event that
// names the run), or for good (kept as a reversal of the no). Agreeing to a plan never does.
import { readTime, gridOf, snap } from './records.mjs';
import { layout, mediaGrid } from './fcpxml.mjs';
import { Q, readTv, isOnGrid, seconds, frameAtOrBefore, onGrid, rangeUrisIn } from './time.mjs';
import { ruledWhen, versionShotsOf } from './version-shots.mjs';

const RULING_ID = /\bt[1-9]\d{0,11}\b/g;
const ASSET_IN_TEXT = /\ba[0-9a-f]{16}\b/g;
const secs = (t) => (t === null || t === undefined ? null : typeof t === 'number' && Number.isFinite(t) ? t : readTime(t)?.toNumber() ?? null);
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

// The assets a version's ranges will actually play under the current holds: ranges on wholly held
// media or wholly inside a held stretch become gaps and drop out of the run; ranges that partially
// overlap a hold may still drop if rounding to whole sequence frames consumes the unheld edge.
function effectiveRun(ranges, heldOf) {
  const assets = [];
  let mayDrop = false;
  for (const r of ranges) {
    const h = heldOf(r.asset);
    if (h === true) continue;
    if (Array.isArray(h)) {
      if (r.in_s !== null && r.out_s !== null) {
        if (h.some(([a, b]) => a <= r.in_s && b >= r.out_s)) continue;
        if (h.some(([a, b]) => r.in_s < b && r.out_s > a)) mayDrop = true;
      } else {
        mayDrop = true;
      }
    }
    assets.push(r.asset);
  }
  return { run: runOf(assets), mayDrop };
}

// The subject of a no, to know a no given again: the same decision or versions turning down the same
// options, the same kind of item, the same clip or moment of one, or the same words on the same scene or thread.
const norm = (t) => String(t ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
export function subjectOf(d) {
  const rejected = (d.rejected ?? []).map((r) => r.option).sort().join(',');
  if (d.decision) return `d|${d.decision}|${rejected}`;
  if (Array.isArray(d.branches)) return `b|${[...d.branches].sort().join(',')}|${rejected}`;
  if (d.kind_of) return `k|${norm(d.kind_of)}`;
  // A no to one clip or to a moment is most often that word alone, and says nothing of another.
  if (/^(?:keep|clip):/.test(d.origin ?? '')) return `o|${d.origin}`;
  if (d.text) return `w|${d.thread ?? d.scene ?? ''}|${norm(d.text)}`;
  return null;
}

const REBUILD_KINDS = new Set(['check', 'override', 'placement', 'hold', 'lift', 'asset', 'asset-path']);
const RULING_KINDS = new Set(['pick', 'rejection', 'delegation']);

export function createRulings({ store, checks }) {
  const db = store.db;
  const shots = versionShotsOf(store);
  const json = (s) => (s === null || s === undefined ? null : JSON.parse(s));
  const q = {
    eventHash: db.prepare('SELECT hash FROM events WHERE id = ?'),
    eventsAfter: db.prepare('SELECT id, kind, project, actor, ref, payload FROM events WHERE id > ? ORDER BY id'),
    standingNoes: db.prepare("SELECT id, class, author, scene, decision, data FROM precedents WHERE project = ? AND kind = 'rejection' AND status = 'standing' ORDER BY event"),
    precedentById: db.prepare('SELECT id, kind, status, project, class, author, scene, decision, data FROM precedents WHERE id = ?'),
    standingNo: db.prepare('SELECT id, kind, status, project, class FROM precedents WHERE id = ?'),
    branches: db.prepare('SELECT id, data FROM branches WHERE project = ?'),
    decisions: db.prepare('SELECT id, data FROM decisions WHERE project = ?'),
    allowFor: db.prepare("SELECT DISTINCT json_extract(payload, '$.ruling') AS ruling FROM events WHERE kind = 'allow' AND actor_type = 'owner' AND json_extract(payload, '$.run') = ? ORDER BY id"),
    madeBy: db.prepare('SELECT id, project, name, data FROM exports WHERE author = ? ORDER BY event'),
  };
  const standingNo = (id) => {
    const r = typeof id === 'string' ? q.standingNo.get(id) : null;
    return r && r.kind === 'rejection' && r.status === 'standing' ? r : null;
  };

  // Per-project cached index of standing noes, their checks, their turned-down versions (indexed by
  // effective play run under current holds) and their holding keys. Kept in sync with the event log
  // incrementally for common appends and rebuilt cleanly on rollback or structural changes.
  const projectCache = new Map();

  function detachHolding(S) {
    if (S.holdingShared) {
      S.holdingKeys = new Set(S.holdingKeys);
      S.holdingShared = false;
    }
  }

  // A version the owner turned down, as it played when he did: one whose file was saved again since is
  // no longer that cut, and neither is one whose Final Cut project was changed since, which is left out.
  function versionOfIn(id, S, n) {
    const when = ruledWhen({ id: n.id, voice: n.author, said_at: n.data?.said_at ?? null });
    const then = shots.played(id, when);
    const raw = then?.ranges ?? S.versions.ranges.get(id);
    if (!raw?.length) return null;
    if (raw.some((r) => S.asset(r.asset)?.type === 'sequence')) {
      S.library = true;
      if (shots.changedSince(id, when)) return null;
    }
    const ranges = [];
    for (const r of raw) {
      const out = r.out ?? S.asset(r.asset)?.duration ?? null;
      if (out === null || out === undefined) return null;
      ranges.push({ asset: r.asset, in: String(r.in ?? 0), out: String(out), in_s: secs(r.in ?? 0), out_s: secs(String(out)) });
    }
    if (!ranges.length) return null;
    const { run, mayDrop } = effectiveRun(ranges, S.held);
    return { id, ranges, said: then?.said ?? null, run, mayDrop };
  }

  function turnedDownIn(p, S) {
    const rejected = (p.rejected ?? []).map((r) => r.option);
    if (!rejected.length) return [];
    if (Array.isArray(p.branches)) return rejected.filter((id) => p.branches.includes(id));
    if (!p.decision) return [];
    const out = new Set();
    for (const o of S.decisions.get(p.decision)?.options ?? []) if (rejected.includes(o.id) && o.branch) out.add(o.branch);
    for (const o of rejected) for (const id of S.versions.answers.get(`${p.decision}|${o}`) ?? []) out.add(id);
    return [...out];
  }

  function attachVersion(S, n, v) {
    n.versions.push(v);
    let bucket = S.byRun.get(v.run);
    if (!bucket) { bucket = []; S.byRun.set(v.run, bucket); }
    bucket.push({ rulingId: n.id, version: v });
    if (v.mayDrop) S.partialHoldVersions.push({ rulingId: n.id, version: v });
    detachHolding(S);
    S.holdingKeys.add(`${n.id} (version ${v.id})`);
    S.noesList = null;
  }

  function attachCheck(S, n, c) {
    n.checks.push(c);
    if (c.asset) {
      let bucket = S.checksByAsset.get(c.asset);
      if (!bucket) { bucket = []; S.checksByAsset.set(c.asset, bucket); }
      bucket.push({ rulingId: n.id, check: c });
    } else {
      S.globalChecks.push({ rulingId: n.id, check: c });
    }
    detachHolding(S);
    S.holdingKeys.add(`${n.id} (check ${c.id})`);
    S.noesList = null;
  }

  function ensureNo(S, entry) {
    let n = S.noes.get(entry.id);
    if (!n) {
      n = { id: entry.id, class: entry.class, author: entry.author ?? null, scene: entry.scene ?? null, decision: entry.decision ?? null, data: entry.data ?? null, checks: [], versions: [] };
      S.noes.set(entry.id, n);
      S.order.set(entry.id, S.nextOrder++);
      S.noesList = null;
    }
    return n;
  }

  function addOwnNo(S, r) {
    const data = { ...json(r.data), scene: r.scene ?? undefined };
    const n = ensureNo(S, { id: r.id, class: r.class, author: r.author, scene: r.scene ?? null, decision: r.decision ?? null, data });
    if (r.decision) {
      let set = S.byDecision.get(r.decision);
      if (!set) { set = new Set(); S.byDecision.set(r.decision, set); }
      set.add(r.id);
    } else if (Array.isArray(data.branches)) {
      const sc = r.scene ?? '';
      let set = S.byBranchScene.get(sc);
      if (!set) { set = new Set(); S.byBranchScene.set(sc, set); }
      set.add(r.id);
    }
    for (const vid of turnedDownIn(data, S)) {
      const v = versionOfIn(vid, S, n);
      if (v) attachVersion(S, n, v);
    }
    return n;
  }

  function removeNo(S, n) {
    S.noes.delete(n.id);
    if (n.decision) S.byDecision.get(n.decision)?.delete(n.id);
    else if (Array.isArray(n.data?.branches)) S.byBranchScene.get(n.scene ?? '')?.delete(n.id);
    if (n.versions.length) {
      detachHolding(S);
      for (const v of n.versions) {
        S.holdingKeys.delete(`${n.id} (version ${v.id})`);
        const bucket = S.byRun.get(v.run);
        if (bucket) {
          const kept = bucket.filter((x) => x.rulingId !== n.id);
          if (kept.length) S.byRun.set(v.run, kept);
          else S.byRun.delete(v.run);
        }
        if (v.mayDrop) S.partialHoldVersions = S.partialHoldVersions.filter((x) => x.rulingId !== n.id);
      }
      S.removalEpoch++;
    }
    S.noesList = null;
  }

  function buildProject(project, head, removalEpoch) {
    const assets = new Map();
    const asset = (id) => { if (!assets.has(id)) assets.set(id, store.getAsset(id)); return assets.get(id); };
    const holds = new Map();
    const held = (id) => {
      if (!project) return null;
      if (!holds.has(id)) holds.set(id, store.heldOf(id));
      return holds.get(id);
    };
    const ranges = new Map();
    const answers = new Map();
    for (const b of q.branches.all(project)) {
      const d = json(b.data);
      ranges.set(b.id, d.ranges ?? []);
      if (d.option?.decision) {
        const k = `${d.option.decision}|${d.option.option}`;
        let list = answers.get(k);
        if (!list) { list = []; answers.set(k, list); }
        list.push(b.id);
      }
    }
    const decisions = new Map(q.decisions.all(project).map((r) => [r.id, json(r.data)]));
    const S = {
      project,
      headId: head.id,
      headHash: head.hash,
      removalEpoch,
      noes: new Map(),
      order: new Map(),
      nextOrder: 0,
      byDecision: new Map(),
      byBranchScene: new Map(),
      versions: { ranges, answers },
      // Whether a version he turned down plays a Final Cut project: a new read of the library then counts.
      library: false,
      decisions,
      asset,
      held,
      byRun: new Map(),
      partialHoldVersions: [],
      checksByAsset: new Map(),
      globalChecks: [],
      heirSubjects: new Set(),
      foreignProjects: new Set(),
      holdingKeys: new Set(),
      holdingShared: false,
      playsCache: new Map(),
      noesList: null,
    };
    const ownRows = q.standingNoes.all(project);
    const ownBySubject = new Map();
    for (const r of ownRows) {
      const n = addOwnNo(S, r);
      if (r.author === 'owner') {
        const subj = subjectOf(n.data);
        if (subj) ownBySubject.set(subj, { id: r.id, class: r.class });
      }
    }
    // Foreign project standing noes by subject (only queried if a check reaches from another project).
    const foreignBySubject = new Map();
    const foreignHeir = (proj, subj) => {
      if (!foreignBySubject.has(proj)) {
        const m = new Map();
        for (const r of q.standingNoes.all(proj)) {
          if (r.author !== 'owner') continue;
          const k = subjectOf({ ...json(r.data), scene: r.scene ?? undefined });
          if (k) m.set(k, { id: r.id, class: r.class });
        }
        foreignBySubject.set(proj, m);
      }
      return foreignBySubject.get(proj).get(subj) ?? null;
    };
    for (const c of checks.standing(project)) {
      S.holdingKeys.add(c.id);
      let ownerNo = S.noes.get(c.precedent) ?? null;
      if (!ownerNo) {
        const p = typeof c.precedent === 'string' ? q.precedentById.get(c.precedent) : null;
        if (p && p.project !== project) S.foreignProjects.add(p.project);
        if (p && p.kind === 'rejection') {
          if (p.status === 'standing') {
            ownerNo = ensureNo(S, { id: p.id, class: p.class });
          } else if (p.status === 'reversed' || p.status === 'superseded') {
            const key = subjectOf({ ...json(p.data), scene: p.scene ?? undefined });
            if (key) {
              if (p.project === project) S.heirSubjects.add(key);
              const heir = p.project === project ? ownBySubject.get(key) : foreignHeir(p.project, key);
              if (heir) ownerNo = ensureNo(S, heir);
            }
          }
        }
      }
      if (ownerNo) attachCheck(S, ownerNo, c);
    }
    return S;
  }

  function syncProject(project) {
    const head = store.head();
    let S = projectCache.get(project);
    if (S && S.headId === head.id && S.headHash === head.hash) return S;
    if (!S || head.id < S.headId || (S.headId > 0 && q.eventHash.get(S.headId)?.hash !== S.headHash)) {
      S = buildProject(project, head, S ? S.removalEpoch + 1 : 1);
      projectCache.set(project, S);
      return S;
    }
    const delta = q.eventsAfter.all(S.headId);
    let needRebuild = false;
    for (const ev of delta) {
      if (REBUILD_KINDS.has(ev.kind) || (S.library && ev.kind === 'observation' && ev.project === project && ev.payload.includes('"fcp.sequence"'))) { needRebuild = true; break; }
      if (ev.kind === 'branch' && ev.project === project) {
        const p = json(ev.payload);
        S.versions.ranges.set(ev.ref, p.ranges ?? []);
        if (p.option?.decision) {
          const k = `${p.option.decision}|${p.option.option}`;
          let list = S.versions.answers.get(k);
          if (!list) { list = []; S.versions.answers.set(k, list); }
          list.push(ev.ref);
          const affected = S.byDecision.get(p.option.decision);
          if (affected) {
            for (const nid of affected) {
              const n = S.noes.get(nid);
              if (n && (n.data.rejected ?? []).some((r) => r.option === p.option.option) && !n.versions.some((v) => v.id === ev.ref)) {
                const v = versionOfIn(ev.ref, S, n);
                if (v) attachVersion(S, n, v);
              }
            }
          }
        }
      } else if (ev.kind === 'decision' && ev.project === project) {
        S.decisions.set(ev.ref, json(ev.payload));
      } else if (ev.kind === 'precedent') {
        if (ev.project !== project) {
          if (S.foreignProjects.has(ev.project)) { needRebuild = true; break; }
          continue;
        }
        const p = json(ev.payload);
        if (p.gives_back) { needRebuild = true; break; }
        const mayAffect = new Set();
        for (const id of p.supersedes ?? []) if (S.noes.has(id)) mayAffect.add(id);
        if (p.decision && RULING_KINDS.has(p.kind)) {
          for (const id of S.byDecision.get(p.decision) ?? []) mayAffect.add(id);
        }
        let row = null;
        const rowOf = () => (row ??= q.precedentById.get(ev.ref));
        if (Array.isArray(p.branches) && RULING_KINDS.has(p.kind)) {
          const sc = rowOf()?.scene ?? '';
          for (const id of S.byBranchScene.get(sc) ?? []) mayAffect.add(id);
        }
        for (const id of mayAffect) {
          const cur = q.precedentById.get(id);
          if (!cur || cur.status !== 'standing') {
            const existing = S.noes.get(id);
            if (existing?.checks.length) { needRebuild = true; break; }
            if (existing) removeNo(S, existing);
          }
        }
        if (needRebuild) break;
        if (p.kind === 'rejection') {
          const r = rowOf();
          if (r && r.status === 'standing') {
            const subj = subjectOf({ ...json(r.data), scene: r.scene ?? undefined });
            if (r.author === 'owner' && subj && S.heirSubjects.has(subj)) { needRebuild = true; break; }
            addOwnNo(S, r);
          }
        }
      }
    }
    if (needRebuild) {
      S = buildProject(project, head, S.removalEpoch + 1);
      projectCache.set(project, S);
      return S;
    }
    S.headId = head.id;
    S.headHash = head.hash;
    return S;
  }

  // Every standing no of a work, with what cut0 can test it by: { id, class, checks, versions,
  // enforced }. Checks come from the work's standing checks (its own and those lifted to a level
  // that reaches it, less those an override here sets aside); versions are the work's own.
  function noes(project) {
    const S = syncProject(project);
    if (!S.noesList) {
      S.noesList = [...S.noes.values()].map((n) => ({
        id: n.id, class: n.class, checks: n.checks, versions: n.versions, enforced: n.checks.length > 0 || n.versions.length > 0,
      }));
    }
    return S.noesList;
  }

  // Snapshot of what currently holds in a work, and which keys were lost after a write (relays.mjs).
  function holdingSnapshot(project) {
    const S = syncProject(project);
    S.holdingShared = true;
    return { project, epoch: S.removalEpoch, keys: S.holdingKeys };
  }
  function holdingLost(snapshot) {
    const S = syncProject(snapshot.project);
    if (S.removalEpoch === snapshot.epoch) return [];
    const lost = [];
    for (const k of snapshot.keys) if (!S.holdingKeys.has(k)) lost.push(k);
    return lost;
  }

  // Media-grid-canonicalized projection of an export as laid down, matching how graph.mjs stores
  // proposed branch ranges via toRange and layout. Computed only when at least one video clip starts
  // off its media's frame grid (as in a mixed-rate base clip starting on project frames).
  function canonPlay(laid, assetOf, heldOf, rate = laid.rate) {
    const clips = laid.clips ?? [];
    if (!clips.length) return null;
    let offGrid = false;
    for (const c of clips) {
      const a = assetOf(c.asset);
      if (!a) return null;
      if (a.type === 'video' && !isOnGrid(Q.of(c.in), mediaGrid(a))) { offGrid = true; break; }
    }
    if (!offGrid) return null;
    try {
      const seq = Q.of(laid.rate);
      const ranges = [];
      for (const c of clips) {
        const a = assetOf(c.asset);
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
        ranges.push({ asset: a, in: rIn.toString(), out: rOut.toString(), held: heldOf(c.asset) });
      }
      return playOf(layout(ranges, rate), assetOf);
    } catch { return null; }
  }

  // What a version plays laid at a sequence rate, cached per project state: as its ranges have it and, for
  // one followed from a file, as its file says it (an export is written from either). None when it cannot be laid.
  function playsOf(S, v, rate) {
    const key = `${v.id}|${rate}`;
    if (!S.playsCache.has(key)) {
      const lay = (said) => {
        try { return playOf(layout(v.ranges.map((r, i) => ({ asset: S.asset(r.asset), in: r.in, out: r.out, ...(said?.[i] ? { said: said[i] } : {}), held: S.held(r.asset) })), rate), S.asset); } catch { return null; }
      };
      S.playsCache.set(key, [lay(null), ...(v.said ? [lay(v.said)] : [])]);
    }
    return S.playsCache.get(key);
  }

  // The standing noes an export by this lane breaks, less those the owner allowed for it: [{ ruling,
  // field }], field naming the range that breaks it (or all the ranges, for a version). laid is the
  // export as written ({ rate, clips }). over: for an export over the owner's timeline, what the checks
  // count besides its clips (checks.run's length, shots and unread).
  function broken(project, laid, lane = null, over = {}) {
    const S = syncProject(project);
    if (!S.noes.size) return [];
    const ok = lane ? new Set(allowedFor(lane)) : null;
    const clips = laid.clips ?? [];
    const clipAssets = new Set();
    for (const c of clips) clipAssets.add(c.asset);
    const byCheck = new Map();
    const only = [];
    for (const e of S.globalChecks) {
      if (ok && ok.has(e.rulingId)) continue;
      byCheck.set(e.check.id, e.rulingId);
      only.push(e.check);
    }
    for (const a of clipAssets) {
      for (const e of S.checksByAsset.get(a) ?? []) {
        if (ok && ok.has(e.rulingId)) continue;
        byCheck.set(e.check.id, e.rulingId);
        only.push(e.check);
      }
    }
    const failed = new Map();
    if (only.length) {
      const r = checks.run(project, writtenOf(laid), { ...over, whole: true, only });
      for (const f of r.failed) {
        const id = byCheck.get(f.check);
        if (id && !failed.has(id)) failed.set(id, f.range?.ref ?? 'ranges');
      }
    }
    const run = runOf(clips.map((c) => c.asset));
    const exactBucket = S.byRun.get(run) ?? [];
    const partialBucket = S.partialHoldVersions;
    if (exactBucket.length || partialBucket.length) {
      let play = null;
      let canon = undefined;
      const canonOf = () => (canon === undefined ? (canon = canonPlay(laid, S.asset, S.held)) : canon);
      const checkCandidates = (list) => {
        for (const { rulingId, version: v } of list) {
          if ((ok && ok.has(rulingId)) || failed.has(rulingId)) continue;
          if (v.ranges.some((r) => !S.asset(r.asset))) continue;
          play ??= playOf(laid, S.asset);
          const vp = playsOf(S, v, laid.rate);
          if (vp.some((x) => samePlay(x, play) || samePlay(x, canonOf()))) failed.set(rulingId, 'ranges');
        }
      };
      checkCandidates(exactBucket);
      if (partialBucket.length) checkCandidates(partialBucket);
    }
    if (!failed.size) return [];
    const out = [...failed.entries()].map(([ruling, field]) => ({ ruling, field }));
    if (out.length > 1) out.sort((a, b) => (S.order.get(a.ruling) ?? 0) - (S.order.get(b.ruling) ?? 0));
    return out;
  }

  // The noes the owner allowed for this lane (a run), from the allow events alone (indexed).
  const allowedFor = (lane) => (lane ? q.allowFor.all(lane).map((r) => r.ruling) : []);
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
    const ranges = rangeUrisIn(t).map((r) => ({ asset: r.asset, in_s: secs(r.in), out_s: secs(r.out) })).filter((r) => r.in_s !== null && r.out_s !== null);
    if (!ids.size && !assets.size && !ranges.length) return { list: [], more: 0 };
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
  const madeBy = (lane) => q.madeBy.all(lane).map((r) => ({ id: r.id, project: r.project, name: r.name, info: json(r.data) }));

  // Whether two exports as laid down play the same (samePlay), the earlier laid again at the later
  // one's sequence rate first, as a turned-down version is laid at the export's rate: the same clips at
  // another rate are the same version. False for one that cannot be read so (recorded without its
  // clips as laid).
  function samePlayed(later, earlier) {
    try {
      const assets = new Map();
      const assetOf = (id) => { if (!assets.has(id)) assets.set(id, store.getAsset(id)); return assets.get(id); };
      const heldOf = () => null;
      const at = Q.of(later.rate).eq(Q.of(earlier.rate)) ? earlier : layout(earlier.clips.map((c) => ({
        asset: assetOf(c.asset), in: c.in, out: Q.of(c.in).add(new Q(BigInt(c.frames)).div(Q.of(earlier.rate))).toString(),
      })), later.rate);
      const pLater = playOf(later, assetOf);
      const pEarlier = playOf(at, assetOf);
      if (samePlay(pLater, pEarlier)) return true;
      if (pLater.pieces.some((p) => p.gap) || pEarlier.pieces.some((p) => p.gap)) return false;
      const cLater = canonPlay(later, assetOf, heldOf, later.rate);
      const cEarlier = canonPlay(earlier, assetOf, heldOf, later.rate);
      return (cLater || cEarlier) ? samePlay(cLater ?? pLater, cEarlier ?? pEarlier) : false;
    } catch { return false; }
  }

  return { noes, broken, allowed, allowedFor, reaching, inPlan, tally, refused, madeBy, samePlayed, holdingSnapshot, holdingLost };
}
