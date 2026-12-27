// Shared constants, observation helpers, and range formatting for continuity checks.
import { Refusal } from '../refusal.mjs';
import { round6 } from '../records.mjs';
import { underHold, overlaps, heardRange, heardHeld, mutedBy } from '../holds.mjs';
import { Q } from '../time.mjs';
import { round2 } from '../timeline-expand.mjs';
import { forgettable } from '../newest.mjs';
import { fineIn } from '../finding-fine.mjs';
import { wordsByLoudness } from '../word-times.mjs';

export const DEFAULT_LOUDNESS_LU = 8;
export const FLASH_FRAME_LIMIT = new Q(4n);
export const FALLBACK_VIDEO_RATE = new Q(30n);
export const MAX_DUPLICATE_PAIRS = 5000;
export const OWNER_READER = Object.freeze({ owner: true, seen: () => true, shown: () => true });
export const PLACEHOLDER_RE = /\b(placeholder|todo|tbd|temp|stand[- ]?in|missing|replace|fixme|insert|wip)\b/i;
export const DROP_MARK_KINDS = new Set(['drop', 'lift', 'accent']);
export const WORD_CUT_MARGIN_S = 0.04;
// A cut goes through a word where it is more than this far inside it: the times of a recognised word are rough.
export const WORD_INSIDE_S = 0.1;
// The same of a word whose times are taken from the sound (word-times.mjs).
export const HEARD_INSIDE_S = 0.06;
// A fade this long or longer is no hard cut of a sound.
export const SOUND_FADE_S = 0.1;
export const DUCK_OVERLAP_MIN_S = 0.5;
export const DUCK_DB_THRESHOLD = -4;
export const SPLIT_BRIDGE_MIN_S = 0.25;
export const speechAllowed = (reader, project, cls = 'P') => !!reader?.owner
  || (typeof reader?.speechSeen === 'function' ? reader.speechSeen(project, cls) : !!reader?.seen?.(project, cls));

// Validate loudness_lu parameter: must be a finite positive number (accepts numeric strings from query params).
export function checkLoudnessThreshold(value, field = 'loudness_lu') {
  const fix = `${field} must be a finite positive number of LU (e.g. 8).`;
  if (value === undefined) return DEFAULT_LOUDNESS_LU;
  if (typeof value === 'boolean' || value === null) throw new Refusal({ field, fix });
  let n;
  if (typeof value === 'number') {
    n = value;
  } else if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) throw new Refusal({ field, fix });
    n = Number(trimmed);
  } else {
    throw new Refusal({ field, fix });
  }
  if (!Number.isFinite(n) || n <= 0) throw new Refusal({ field, fix });
  return n;
}

export function framesCount(durQ, rate) {
  if (!rate) return null;
  const f = durQ.mul(rate);
  return f.isInteger() ? Number(f.n) : round6(f.toNumber());
}

// Per-project observation helpers (bulk-queried once per run so 60-scene checks stay < 10 ms).
export function createCheckHelpers(store, project, ctx, reader) {
  const db = store.db;
  const isOwner = !!reader.owner;
  const muted = mutedBy(store);
  const obsCache = new Map();
  const seqObsCache = new Map();

  // Single bulk query for meta.camera across the whole project.
  const cameraObsByAsset = new Map();
  for (const r of db.prepare("SELECT asset, value FROM observations WHERE project = ? AND name = 'meta.camera' AND asset IS NOT NULL ORDER BY event DESC").all(project)) {
    if (!cameraObsByAsset.has(r.asset)) {
      try { cameraObsByAsset.set(r.asset, JSON.parse(r.value)); } catch { cameraObsByAsset.set(r.asset, null); }
    }
  }

  // Single bulk query for assets that have music.beats or music.tempo. Not DISTINCT: for that SQLite goes
  // through every record of the project in the order of the clips.
  const musicAssetSet = new Set(
    db.prepare("SELECT asset FROM observations WHERE project = ? AND name IN ('music.beats', 'music.tempo') AND asset IS NOT NULL")
      .all(project).map((r) => r.asset),
  );

  // Single bulk query for latest music.mark observations across the project.
  const marksByAsset = new Map();
  const topMarkRun = new Map();
  for (const r of db.prepare("SELECT id, asset, run, name, class, in_s, out_s, value FROM observations WHERE project = ? AND name = 'music.mark' AND asset IS NOT NULL ORDER BY event DESC").all(project)) {
    const rn = Number(String(r.run).slice(1));
    const cur = topMarkRun.get(r.asset);
    if (cur === undefined) topMarkRun.set(r.asset, rn);
    else if (rn !== cur) continue;
    let arr = marksByAsset.get(r.asset);
    if (!arr) { arr = []; marksByAsset.set(r.asset, arr); }
    try {
      arr.push({ id: r.id, asset: r.asset, run: r.run, name: r.name, class: r.class, about: { asset: r.asset, in_s: r.in_s, out_s: r.out_s }, value: JSON.parse(r.value) });
    } catch { /* ignore */ }
  }

  const latestAssetObs = (assetId, name) => {
    if (!assetId) return [];
    const k = `${assetId}\u0000${name}`;
    if (!obsCache.has(k)) {
      const canonical = ctx.canonicalAsset(assetId);
      const ids = [...new Set([assetId, canonical, ...ctx.aliasesOf(assetId)])];
      let found = [];
      for (const id of ids) {
        const rows = store.listObservations({ project, asset: id, name, full: true, limit: 2000 });
        if (rows.length) { found = rows; break; }
      }
      obsCache.set(k, found);
    }
    return obsCache.get(k);
  };

  const seqObs = (seqId, run, name) => {
    if (!seqId || !run) return [];
    const k = `${seqId}\u0000${run}\u0000${name}`;
    if (!seqObsCache.has(k)) {
      seqObsCache.set(k, store.listObservations({ project, asset: seqId, name, run, latest: false, full: true, limit: 20000 }));
    }
    return seqObsCache.get(k);
  };

  // Camera signature for an asset (make + model, else distinct interlaced/SD vs progressive class).
  const camCache = new Map();
  const cameraOf = (assetId) => {
    if (!assetId) return null;
    const can = ctx.canonicalAsset(assetId);
    if (camCache.has(can)) return camCache.get(can);
    let meta = cameraObsByAsset.get(can) ?? null;
    if (!meta) {
      for (const id of ctx.aliasesOf(can)) {
        if (cameraObsByAsset.has(id)) { meta = cameraObsByAsset.get(id); break; }
      }
    }
    let cam = null;
    if (meta && (meta.make || meta.model)) {
      cam = [meta.make, meta.model].filter(Boolean).join(' ').trim();
    } else {
      const a = ctx.assetOf(can);
      if (a && a.type === 'video') {
        const interlaced = !!(a.plan?.interlaced || (a.field_order && !['progressive', 'unknown'].includes(a.field_order)));
        if (interlaced) cam = 'interlaced-camcorder';
        else if ((a.width ?? 0) >= 1280 && a.codec && ['h264', 'hevc'].includes(a.codec)) cam = 'progressive-hd';
      }
    }
    camCache.set(can, cam);
    return cam;
  };

  // Mean motion (motion.ydif or segment.moment) and mean loudness (loudness.momentary or segment)
  // over [srcIn, srcOut] of an asset.
  function shotEnergy(it) {
    if (!it || it.kind === 'gap' || it.kind === 'title' || it.kind === 'generator') {
      return { motion: 0, loudness: -90, low: true, reason: it?.kind === 'gap' ? 'gap' : (it?.kind ?? 'empty') };
    }
    const id = it.asset ?? it.libAsset;
    if (!id) return { motion: null, loudness: null, low: false, reason: null };
    const a = ctx.assetOf(id);
    const hold = ctx.mergedHoldOf(id);
    if (!isOwner && hold === true) return { motion: null, loudness: null, low: false, reason: null };
    const sIn = it.sourceIn !== null ? it.sourceIn.toNumber() : 0;
    const sOut = it.sourceOut !== null ? it.sourceOut.toNumber() : (sIn + it.duration.toNumber());

    let motion = null;
    const mObs = latestAssetObs(id, 'motion.ydif')[0];
    if (mObs) {
      const mv = isOwner ? mObs.value : underHold(mObs, hold)?.value;
      const times = mv?.times ?? [];
      const vals = mv?.values ?? [];
      let sum = 0; let n = 0;
      for (let i = 0; i < vals.length; i++) {
        const t = times[i] ?? 0;
        if (t >= sIn && t <= sOut && Number.isFinite(vals[i])) { sum += vals[i]; n++; }
      }
      if (n > 0) motion = round2(sum / n);
    }

    let loudness = null;
    const lObs = latestAssetObs(id, 'loudness.momentary')[0];
    if (lObs) {
      const lv = isOwner ? lObs.value : underHold(lObs, hold)?.value;
      const t0 = lv?.t0 ?? 0;
      const step = lv?.step ?? 0.05;
      const vals = lv?.values ?? [];
      const i0 = Math.max(0, Math.floor((sIn - t0) / step));
      const i1 = Math.min(vals.length - 1, Math.ceil((sOut - t0) / step));
      let sum = 0; let n = 0;
      for (let i = i0; i <= i1; i++) {
        if (Number.isFinite(vals[i]) && vals[i] > -120) { sum += vals[i]; n++; }
      }
      if (n > 0) loudness = round2(sum / n);
    }

    if (motion === null || loudness === null) {
      const segs = latestAssetObs(id, 'segment.moment');
      const hitSegs = segs.filter((o) => o.about?.in_s !== null && o.about?.out_s !== null && o.about.in_s < sOut && o.about.out_s > sIn);
      if (motion === null) {
        const ms = hitSegs.map((o) => o.value?.motion).filter((x) => typeof x === 'number');
        if (ms.length) motion = round2(ms.reduce((acc, v) => acc + v, 0) / ms.length);
      }
      if (loudness === null) {
        const ls = hitSegs.map((o) => o.value?.loudness).filter((x) => typeof x === 'number');
        if (ls.length) loudness = round2(ls.reduce((acc, v) => acc + v, 0) / ls.length);
      }
    }

    if (a?.type === 'image' && motion === null) motion = 0;
    const low = (motion !== null && motion < 0.8 && (loudness === null || loudness < -24))
      || (motion === null && loudness !== null && loudness < -28);
    const reason = low
      ? (motion !== null && motion < 0.8 ? `low motion (${motion})${loudness !== null ? `, quiet (${loudness} LUFS)` : ''}` : `quiet audio (${loudness} LUFS)`)
      : null;
    return { motion, loudness, low, reason };
  }

  // Music marks (drop, lift, accent) for a song asset, respecting holds and muted runs.
  function songMarksOf(assetId) {
    if (!assetId || !marksByAsset.size) return [];
    const hold = ctx.mergedHoldOf(assetId);
    if (!isOwner && hold === true) return [];
    let marks = marksByAsset.get(assetId);
    if (!marks) {
      for (const id of ctx.aliasesOf(assetId)) {
        if (marksByAsset.has(id)) { marks = marksByAsset.get(id); break; }
      }
    }
    if (!marks?.length) return [];
    const out = [];
    for (const o of marks) {
      const kind = String(o.value?.kind ?? '').toLowerCase();
      if (!DROP_MARK_KINDS.has(kind)) continue;
      if (o.about?.in_s === null || o.about?.in_s === undefined) continue;
      if (!isOwner) {
        if (!reader.seen(project, o.class)) continue;
        if (heardHeld(hold, muted(o.run))) continue;
        if (Array.isArray(hold) && overlaps(...heardRange('music.mark', o.about.in_s, o.about.out_s ?? o.about.in_s), hold)) continue;
      }
      out.push({ kind, t: o.about.in_s, t_end: o.about.out_s ?? o.about.in_s });
    }
    return out;
  }

  // Whether an audio track is music (type audio, has music.beats/music.tempo, or role contains music).
  function isMusicTrack(tr) {
    const id = tr.asset ?? tr.libAsset;
    if (!id) return false;
    if (typeof tr.role === 'string' && /music/i.test(tr.role)) return true;
    if (Array.isArray(tr.roles) && tr.roles.some((r) => /music/i.test(String(r)))) return true;
    const a = ctx.assetOf(id);
    if (a?.type === 'audio') return true;
    if (musicAssetSet.has(id)) return true;
    return ctx.aliasesOf(id).some((x) => musicAssetSet.has(x));
  }

  // Whether a moment that is shown twice is meant to be: { by: 'version' } when all of them but one lie in a
  // stretch their version lists as meant; { by: 'owner' } when the owner kept each of them as a shot of its
  // part, or gave each version they are in the verdict "keep" and it plays the same still; else null.
  let keptShots = null;
  function meantTwice(uses, clipOf) {
    if (uses.filter((u) => !u.it.meant).length < 2) return { by: 'version' };
    keptShots ??= db.prepare("SELECT id, data FROM checks WHERE project = ? AND status = 'standing' AND measure = 'shot.kept'").all(project).map((r) => {
      const c = JSON.parse(r.data);
      return { id: r.id, clip: c.asset, from: c.condition?.in_s, to: c.condition?.out_s, scene: c.condition?.scene ?? (c.from?.version ? store.getBranch(c.from.version)?.scene : null) ?? null };
    });
    const keeps = (u) => keptShots.filter((k) => k.scene === u.it.scene && clipOf(k.clip) === u.clip && k.from < u.to && k.to > u.from).map((k) => k.id);
    const kept = uses.map(keeps);
    if (kept.every((k) => k.length) && new Set(kept.flat()).size >= uses.length) return { by: 'owner' };
    const good = (u) => { const v = u.it.version ? store.getBranch(u.it.version)?.verdict : null; return v?.status === 'keep' && v.by === 'owner' && !v.changed_since; };
    return uses.every(good) ? { by: 'owner' } : null;
  }

  // What he said is fine as it is, by check (finding-fine.mjs).
  let fine = null;
  const fineOf = () => (fine ??= fineIn(db, project));

  // Spoken words ([in_s, out_s, word, the line it is of, whether the sound gives its times]), dialogue spans and voice, the
  // stretches in which somebody is heard, their words understood or not (null where that was never told; untold: those that
  // run into a held range), on an asset, strictly gated on share.speech (Class P) and holds.
  const speechCache = new Map();
  function speechInfoOf(assetId) {
    if (!assetId) return { words: [], spans: [], voice: null };
    if (!speechAllowed(reader, project, 'P')) return { words: [], spans: [], voice: null };
    const can = ctx.canonicalAsset(assetId);
    if (speechCache.has(can)) return speechCache.get(can);
    const hold = ctx.mergedHoldOf(can);
    if (!isOwner && hold === true) {
      const empty = { words: [], spans: [], voice: null };
      speechCache.set(can, empty);
      return empty;
    }
    const obs = latestAssetObs(can, 'speech.text');
    const words = [];
    const rough = []; // written down before cut0 took the times of the words from the sound
    const rawSpans = [];
    for (const [n, o] of obs.entries()) {
      if (!isOwner) {
        if (!speechAllowed(reader, project, o.class)) continue;
        if (Array.isArray(hold) && heardHeld(hold, muted(o.run))) continue;
      }
      const list = Array.isArray(o.value?.words) ? o.value.words : null;
      let addedWord = false;
      if (list && list.length) {
        for (const [k, w] of list.entries()) {
          if (!Array.isArray(w) || w.length < 2) continue;
          const w0 = Number(w[0]);
          const w1 = Number(w[1]);
          if (!Number.isFinite(w0) || !Number.isFinite(w1) || w0 < 0 || !(w1 > w0)) continue;
          if (!isOwner && Array.isArray(hold) && overlaps(w0, w1, hold)) continue;
          const said = [w0, w1, typeof w[2] === 'string' ? w[2] : '', n];
          if (o.value.times === 'sound') words.push([...said, !o.value.rough?.includes?.(k)]); else rough.push(said);
          addedWord = true;
        }
      }
      if (!addedWord && o.about?.in_s !== null && o.about?.out_s !== null && o.about.out_s > o.about.in_s) {
        const s0 = o.about.in_s;
        const s1 = o.about.out_s;
        if (isOwner || !Array.isArray(hold) || !overlaps(s0, s1, hold)) rawSpans.push([s0, s1]);
      }
    }
    rough.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    words.push(...wordsByLoudness(rough.filter((w, i) => !i || w[0] !== rough[i - 1][0] || w[1] !== rough[i - 1][1]), ctx.getLoudness?.(can), { sure: true }));
    for (const w of words) rawSpans.push([w[0], w[1]]);
    words.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const dedupWords = [];
    for (const w of words) {
      const prev = dedupWords[dedupWords.length - 1];
      if (prev && Math.abs(prev[0] - w[0]) < 1e-4 && Math.abs(prev[1] - w[1]) < 1e-4) continue;
      dedupWords.push(w);
    }
    rawSpans.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const spans = [];
    for (const [a, b] of rawSpans) {
      const prev = spans[spans.length - 1];
      if (prev && a <= prev[1] + 0.6) {
        if (b > prev[1]) prev[1] = b;
      } else {
        spans.push([a, b]);
      }
    }
    // Of the time it was heard last, as the words are. What runs into a held range is not told, only that it is not still there.
    const [v] = latestAssetObs(can, 'speech.voice'); const list = (!obs.length || obs[0].run === v?.run) && Array.isArray(v?.value?.stretches) ? v.value.stretches.filter(([x, y]) => y > x) : null;
    const seen = list && (isOwner || (speechAllowed(reader, project, v.class) && !(Array.isArray(hold) && heardHeld(hold, muted(v.run)))));
    const open = ([x, y]) => isOwner || !Array.isArray(hold) || !overlaps(x, y, hold);
    const info = { words: dedupWords, spans, voice: seen ? list.filter(open) : null, untold: seen ? list.filter((x) => !open(x)) : [] };
    speechCache.set(can, info);
    return info;
  }

  // Evaluate piecewise-linear keyframe volume curve (dB) over [relStart, relEnd] relative to clip start.
  function evalKeyframesDb(keys, relStart, relEnd) {
    if (!keys.length) return 0;
    const at = (t) => {
      if (t <= keys[0].at_s) return keys[0].db;
      const last = keys[keys.length - 1];
      if (t >= last.at_s) return last.db;
      for (let i = 0; i + 1 < keys.length; i++) {
        const a = keys[i];
        const b = keys[i + 1];
        if (t >= a.at_s && t <= b.at_s) {
          const span = b.at_s - a.at_s;
          if (span <= 1e-9) return b.db;
          return a.db + ((t - a.at_s) / span) * (b.db - a.db);
        }
      }
      return last.db;
    };
    const span = Math.max(0, relEnd - relStart);
    const pad = Math.min(0.15, span * 0.25);
    const a = relStart + pad;
    const b = Math.max(a, relEnd - pad);
    const samples = [];
    const step = 0.2;
    const count = Math.max(2, Math.ceil((b - a) / step));
    for (let i = 0; i <= count; i++) {
      samples.push(at(a + ((b - a) * i) / count));
    }
    samples.sort((x, y) => x - y);
    return samples[Math.min(samples.length - 1, Math.floor(samples.length * 0.75))];
  }

  function trackVolumeDb(tr, relStart, relEnd) {
    if (Array.isArray(tr.volume_keyframes) && tr.volume_keyframes.length) {
      const keys = tr.volume_keyframes
        .filter((k) => typeof k?.at_s === 'number' && Number.isFinite(k.at_s) && typeof k?.db === 'number' && Number.isFinite(k.db))
        .sort((a, b) => a.at_s - b.at_s);
      if (keys.length) return evalKeyframesDb(keys, relStart, relEnd);
    }
    if (typeof tr.volume_db === 'number' && Number.isFinite(tr.volume_db)) return tr.volume_db;
    if (tr.sequence && tr.run && tr.item) {
      const obs = seqObs(tr.sequence, tr.run, 'fcp.volume');
      const baseItem = String(tr.item).split('/').at(-1);
      const hit = obs.find((o) => o.value?.item === tr.item || o.value?.item === baseItem)?.value ?? null;
      if (hit) {
        if (Array.isArray(hit.times) && Array.isArray(hit.values) && hit.times.length) {
          const keys = [];
          for (let i = 0; i < Math.min(hit.times.length, hit.values.length); i++) {
            const t = Number(hit.times[i]);
            const db = hit.values[i] === '-inf' ? -96 : Number(hit.values[i]);
            if (Number.isFinite(t) && Number.isFinite(db)) keys.push({ at_s: t, db });
          }
          keys.sort((a, b) => a.at_s - b.at_s);
          if (keys.length) return evalKeyframesDb(keys, relStart, relEnd);
        }
        if (typeof hit.db === 'number' && Number.isFinite(hit.db)) return hit.db;
        if (hit.db === '-inf') return -96;
      }
    }
    return 0;
  }

  // Music structure (phrases, endings, entries, sections, beats/downbeats) for a song asset, strictly hold-filtered.
  const songStructCache = new Map();
  function songStructureOf(assetId) {
    if (!assetId) return { phrases: [], endings: [], entries: [], sections: [], beats: [], downbeats: [] };
    const can = ctx.canonicalAsset(assetId);
    if (songStructCache.has(can)) return songStructCache.get(can);
    const hold = ctx.mergedHoldOf(can);
    if (!isOwner && hold === true) {
      const empty = { phrases: [], endings: [], entries: [], sections: [], beats: [], downbeats: [] };
      songStructCache.set(can, empty);
      return empty;
    }
    const readSpans = (name) => {
      const out = [];
      for (const o of latestAssetObs(can, name)) {
        if (o.about?.in_s === null || o.about?.in_s === undefined) continue;
        const a = round6(o.about.in_s);
        const b = o.about.out_s !== null && o.about.out_s !== undefined ? round6(o.about.out_s) : a;
        if (!isOwner) {
          if (!reader.seen(project, o.class)) continue;
          if (heardHeld(hold, muted(o.run))) continue;
          if (Array.isArray(hold) && overlaps(...heardRange(name, a, b), hold)) continue;
        }
        out.push({ in_s: a, out_s: b, ...(o.value ?? {}) });
      }
      out.sort((x, y) => x.in_s - y.in_s || x.out_s - y.out_s);
      return out;
    };
    let beats = [];
    let downbeats = [];
    const bObs = latestAssetObs(can, 'music.beats')[0];
    if (bObs) {
      const safe = isOwner ? bObs : underHold(bObs, hold, muted);
      if (safe?.value) {
        beats = (Array.isArray(safe.value.beats) ? safe.value.beats : []).filter((t) => Number.isFinite(t)).sort((a, b) => a - b);
        downbeats = (Array.isArray(safe.value.downbeats) ? safe.value.downbeats : []).filter((t) => Number.isFinite(t)).sort((a, b) => a - b);
      }
    }
    const struct = {
      phrases: readSpans('music.phrase'),
      endings: readSpans('music.ending'),
      entries: readSpans('music.entry'),
      sections: readSpans('music.section'),
      beats,
      downbeats,
    };
    songStructCache.set(can, struct);
    return struct;
  }

  // Exported branches / scenes lookup in project.
  const exportedBranches = new Set();
  const exportedScenes = new Set();
  for (const row of db.prepare('SELECT data FROM exports WHERE project = ?').all(project)) {
    try {
      const d = JSON.parse(row.data);
      if (typeof d.branch === 'string') exportedBranches.add(d.branch);
      if (typeof d.scene === 'string') exportedScenes.add(d.scene);
    } catch { /* ignore */ }
  }

  return { latestAssetObs, seqObs, cameraOf, shotEnergy, songMarksOf, songStructureOf, isMusicTrack, speechInfoOf, meantTwice, fineOf, trackVolumeDb, exportedBranches, exportedScenes };
}

// Those of one context, made once for it: the owner's lasts until the next event (filmNow).
const helped = new WeakMap();
export function helpersOf(ctx) {
  if (!helped.has(ctx)) helped.set(ctx, createCheckHelpers(ctx.store, ctx.project, ctx, ctx.reader));
  return helped.get(ctx);
}

export function rangeEntry(it, sceneNameOf) {
  return {
    ...(it.asset ? { asset: it.asset } : {}),
    ...(it.sequence ? { sequence: it.sequence } : {}),
    ...(it.scene ? { scene: it.scene, scene_name: sceneNameOf(it.scene) } : {}),
    ...(it.item ? { item: it.item } : {}),
    ...(it.shot ? { shot: it.shot } : {}),
    ...(it.inside ? { inside_piece: true } : {}),
    film_in_s: it.off ? null : round6(it.at.toNumber()),
    film_out_s: it.off ? null : round6(it.end.toNumber()),
    ...(it.part_at ? { part_in_s: round6(it.part_at.toNumber()) } : {}),
    ...(it.sourceIn !== null && it.sourceIn !== undefined ? { source_in_s: round6(it.sourceIn.toNumber()) } : {}),
    ...(it.sourceOut !== null && it.sourceOut !== undefined ? { source_out_s: round6(it.sourceOut.toNumber()) } : {}),
  };
}

export const continuityFullCache = forgettable();
const contShownIds = new WeakMap();
let nextContShownId = 1;
export const contShownKey = (fn) => {
  if (typeof fn !== 'function') return 'none';
  let id = contShownIds.get(fn);
  if (!id) { id = nextContShownId++; contShownIds.set(fn, id); }
  return String(id);
};
