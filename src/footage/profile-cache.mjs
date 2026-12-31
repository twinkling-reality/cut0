// Incremental per-asset footage profile cache with fine-grained SQLite event watermarks.
import { cameraInName } from '../camera-name.mjs';
import { zonesOf } from './zones.mjs';
import { round6, rangeUri } from '../records.mjs';
import { laughWindows } from './laughs.mjs';
import { facesSeen } from './retakes.mjs';
import { underHold, overlaps, heardRange, heardHeld, mutedBy } from '../holds.mjs';
import { facesOfProject } from '../faces.mjs';
import { facesAnd, facesUpTo } from '../faces-read.mjs';
import { FACE_CLUSTERING_VERSION } from '../face-groups.mjs';
import { filmUsesByAsset } from '../moments.mjs';
import { forgettable, found, keptTurn } from '../newest.mjs';
import {
  OWNER_READER, MAX_CACHE,
  round2, round3, dayOf, cellOf,
  canSeeSpeech, canSeeClass, safeJson, loadRunsIndex, analyzerMetaOfRun,
} from './common.mjs';
import { countedAgain, countedPeople, countedPlain } from './described.mjs';
import {
  deriveVisionLabelFacts, deriveCameraMotionFacts, deriveVisualQualityFacts,
  deriveShotChangeFacts, deriveShotFramingFacts, deriveVlmShotFacts, summarizeVlmFacts,
} from './derived-vision.mjs';
import {
  deriveMotionFacts, deriveLoudnessFacts, deriveSpeechSilenceFacts, deriveSoundEventFacts,
  buildAudioEnvelope,
} from './derived-audio.mjs';
import { heardKey } from '../own-film.mjs';

// Per-store, per-(project, visKey) incremental per-asset profile cache.
// Invalidates individual assets ONLY when their observations, holds, or project person/place names
// change, never on unrelated story, branch, checkpoint, post, or ask writes.
const profileCache = forgettable();

const WANT_OBS_BASE = [
  'vision.frames', 'vision.labels', 'vision.people', 'vision.faces', 'vision.faces_reid',
  'vlm.shot',
  'motion.ydif', 'motion.held', 'motion.summary',
  'loudness.momentary', 'loudness.summary',
  'sound.windows', 'sound.speech',
  'speech.text', 'speech.turn',
  'segment.moment',
  'meta.camera', 'meta.taken', 'meta.file',
  'music.beats', 'music.tempo', 'music.section', 'music.mark', 'music.phrase', 'music.entry', 'music.ending',
];

const profileWmStmts = new WeakMap();
function profileWmStmt(db) {
  const turn = keptTurn();
  const cached = profileWmStmts.get(db);
  if (cached && cached.turn === turn) return cached;
  const base = db.prepare(`SELECT
    (SELECT COALESCE(MAX(event), 0) || ':' || COUNT(*) FROM runs WHERE project = ?) AS runs,
    (SELECT COALESCE(MAX(event), 0) || ':' || COUNT(*) FROM holds) AS holds,
    (SELECT COALESCE(MAX(event), 0) || ':' || COUNT(*) FROM asset_paths WHERE project = ?) AS asset_paths,
    (SELECT COALESCE(MAX(event), 0) || ':' || COUNT(*) FROM assets) AS assets,
    (SELECT COALESCE(MAX(event), 0) || ':' || COUNT(*) FROM person_names WHERE project = ?) AS person_names,
    (SELECT COALESCE(MAX(event), 0) || ':' || COUNT(*) FROM person_links WHERE project = ?) AS person_links,
    (SELECT COALESCE(MAX(event), 0) || ':' || COUNT(*) FROM place_names WHERE project = ?) AS place_names,
    (SELECT COALESCE(MAX(event), 0) || ':' || COUNT(*) FROM scenes WHERE project = ?) AS scenes,
    (SELECT COALESCE(MAX(event), 0) || ':' || COUNT(*) FROM scene_changes WHERE project = ?) AS scene_changes,
    (SELECT COALESCE(MAX(event), 0) || ':' || COUNT(*) FROM branches WHERE project = ?) AS branches,
    (SELECT COALESCE(MAX(event), 0) || ':' || COUNT(*) FROM precedents WHERE project = ? AND kind = 'pick') AS picks`);
  const faceObs = db.prepare(facesAnd(['fcp.file']));
  const entry = { turn, base, faceObs };
  profileWmStmts.set(db, entry);
  return entry;
}

function readProfileWatermarks(store, project, facesEnabled) {
  const db = store.db;
  const { last, count } = found(store, project);
  const obs = { m: last, c: count };
  const obsKey = `${last}:${count}`;
  const st = profileWmStmt(db);
  const r = st.base.get(project, project, project, project, project, project, project, project, project);
  const faceKey = facesEnabled ? Object.values(st.faceObs.get(project, facesUpTo(store, project))).join(':') : '0:0';
  return {
    obs,
    obsKey,
    runsKey: r.runs,
    holdKey: r.holds,
    assetKey: `${r.asset_paths}|${r.assets}`,
    facesKey: `${facesEnabled ? 1 : 0}|${faceKey}|${r.holds}|${r.person_names}|${r.person_links}|${r.assets}`,
    placeNamesKey: r.place_names,
    filmUsesKey: `${r.scenes}|${r.scene_changes}|${r.branches}|${r.picks}|${obsKey}|${r.holds}`,
  };
}

// Whose profiles they are: the person's, or those of whoever may have the same classes of the film and hears of the same films.
export const profileKind = (reader, project) => (reader.owner ? 'O'
  : `${reader.seen?.(project, 'D') !== false ? 1 : 0}${reader.seen?.(project, 'P') ? 1 : 0}${canSeeSpeech(reader, project, 'P') ? 1 : 0}${heardKey()}`);

// What is kept of them over a stop (kept-over.mjs): the marks they were true at with who is in them, and an entry for each clip.
const MARKS = ['obsMaxEv', 'obsCount', 'obsKey', 'runsKey', 'facesKey', 'placeNamesKey', 'filmUsesKey', 'faceOut', 'peopleIndex', 'peopleByAsset', 'placeNameMap', 'filmUses'];
export function profilesMade(store, project, kind) {
  const pc = profileCache.get(store)?.get(`${project}\0${kind}`);
  return pc?.result ? { marks: Object.fromEntries(MARKS.map((k) => [k, pc[k]])), entries: pc.perAsset } : null;
}
// One entry in plain fields, and back.
export const entryPlain = ({ facts, ...e }) => ({ ...e, counted: countedPlain(e.counted) });
export const entryAgain = (e) => ({ ...e, counted: countedAgain(e.counted), facts: e.clip.facts });
export const profilesThere = (store, project, kind) => !!profileCache.get(store)?.get(`${project}\0${kind}`)?.result;
// Put back as if they had been worked out when the log ended with that event. What is held back and which clips the film has is looked at
// anew for every clip at the next read, and an entry whose clip is held otherwise, or is gone, falls away there.
export function putProfiles(store, project, kind, { marks, entries }) {
  let of = profileCache.get(store);
  if (!of) profileCache.set(store, (of = new Map()));
  const key = `${project}\0${kind}`;
  if (of.get(key)?.result) return;
  const pc = { ...emptyProfiles(), ...marks, perAsset: entries, result: {} };
  of.set(key, pc);
}
// What makes the faces grouped anew, or the clips looked through: as it is now.
export const profileMarks = (store, project) => { const { facesKey, assetKey, holdKey } = readProfileWatermarks(store, project, store.settingOf(project, 'vision.faces') === true); return { facesKey, assetKey, holdKey }; };

const emptyProfiles = () => ({
  headHash: null, kept: -1, obsMaxEv: -1, obsCount: -1, obsKey: null, runsKey: null, holdKey: null, assetKey: null, facesKey: null, placeNamesKey: null, filmUsesKey: null,
  assets: [], assetById: new Map(), faceOut: { enabled: false, clusters: [] }, peopleIndex: [], peopleByAsset: new Map(), placeNameMap: new Map(), filmUses: new Map(),
  perAsset: new Map(), // assetId -> { assetSig, holdSig, peopleSig, placeSig, clip, facts }
  result: null, stats: { hits: 0, partial_rebuilds: 0, full_rebuilds: 0, assets_built: 0 },
});

export function profileCacheStats(store, project, reader = OWNER_READER) {
  const visKey = profileKind(reader, project);
  const slot = profileCache.get(store)?.get(`${project}\0${visKey}`);
  return slot ? { ...slot.stats, cached_assets: slot.perAsset.size } : null;
}

// When a clip was filmed: as its newest record says, else its file. written: the time its file was written, asked for only where nothing else is said.
function whenFilmed(a, taken, written) {
  const time = taken?.value?.time ?? taken?.value?.day ?? a.taken ?? a.created ?? null;
  return {
    taken_time: time,
    taken_source: taken?.value?.time ? 'meta.taken' : (a.taken ? 'asset.taken' : (a.created ? 'container.created' : null)),
    day: taken?.value?.day ?? dayOf(time),
    ...(taken?.value?.said && taken.value.rests ? { clock: { said: taken.value.said.time, source: taken.value.said.from, moved_s: taken.value.moved_s, rests: taken.value.rests } } : {}),
    ...(time ? {} : { file_written: written() }),
  };
}

export function projectClipProfiles(store, project, reader = OWNER_READER) {
  const isOwner = !!reader.owner;
  const visKey = profileKind(reader, project);
  const key = `${project}\0${visKey}`;
  const headHash = store.head?.()?.hash ?? null;
  const turn = keptTurn();
  let storeMap = profileCache.get(store);
  if (!storeMap) {
    storeMap = new Map();
    profileCache.set(store, storeMap);
  }
  let pc = storeMap.get(key);
  if (pc?.result && headHash !== null && pc.headHash === headHash && pc.kept === turn) {
    pc.stats.hits += 1;
    return pc.result;
  }
  const facesEnabled = store.settingOf(project, 'vision.faces') === true;
  const wm = readProfileWatermarks(store, project, facesEnabled);
  if (!pc) {
    if (storeMap.size >= MAX_CACHE) storeMap.clear();
    pc = emptyProfiles();
    storeMap.set(key, pc);
  }

  // 1. Exact fast path: nothing relevant changed at all (checkpoints, posts, asks, rulings, etc.).
  if (
    pc.result
    && pc.obsKey === wm.obsKey
    && pc.runsKey === wm.runsKey
    && pc.holdKey === wm.holdKey
    && pc.assetKey === wm.assetKey
    && pc.facesKey === wm.facesKey
    && pc.placeNamesKey === wm.placeNamesKey
    && pc.filmUsesKey === wm.filmUsesKey
  ) {
    pc.headHash = headHash;
    pc.kept = turn;
    pc.stats.hits += 1;
    return pc.result;
  }

  const db = store.db;
  const heldOf = (id) => (typeof store.heldOf === 'function' ? store.heldOf(id) : null);
  const muted = mutedBy(store);

  const coreChanged = (
    !pc.result
    || pc.obsKey !== wm.obsKey
    || pc.runsKey !== wm.runsKey
    || pc.holdKey !== wm.holdKey
    || pc.assetKey !== wm.assetKey
    || pc.facesKey !== wm.facesKey
  );

  // 2. Story-only or place-name-only cheap overlay path (zero observation reads, zero fact derivations!).
  if (!coreChanged) {
    if (pc.placeNamesKey !== wm.placeNamesKey) {
      pc.placeNameMap = store.placeNameMap?.(project) ?? new Map();
      pc.placeNamesKey = wm.placeNamesKey;
      if (isOwner) {
        for (const entry of pc.perAsset.values()) {
          const cell = entry.clip.place_cell ?? null;
          entry.clip.place_name = cell ? (pc.placeNameMap.get(cell)?.name ?? null) : null;
        }
      }
    }
    if (pc.filmUsesKey !== wm.filmUsesKey) {
      pc.filmUses = filmUsesByAsset(store, project, reader);
      pc.filmUsesKey = wm.filmUsesKey;
      for (const [aid, entry] of pc.perAsset) {
        const fu = pc.filmUses.get(aid) ?? null;
        entry.clip.in_film = !!fu;
        entry.clip.film_seconds = fu ? round2(fu.s) : 0;
      }
    }
    pc.headHash = headHash;
    pc.kept = turn;
    pc.stats.hits += 1;
    return pc.result;
  }

  // 3. Incremental or cold rebuild of dirty assets only.
  const cold = !pc.result || wm.obs.c < pc.obsCount || pc.obsMaxEv < 0;
  if (cold) pc.stats.full_rebuilds += 1;
  else pc.stats.partial_rebuilds += 1;

  const runsIdx = loadRunsIndex(store, project);
  pc.runsKey = wm.runsKey;

  if (cold || pc.assetKey !== wm.assetKey) {
    pc.assets = store.listAssets(project).filter((a) => a.type !== 'sequence');
    pc.assetById = new Map(pc.assets.map((a) => [a.id, a]));
  }
  const assets = pc.assets;

  if (cold || pc.placeNamesKey !== wm.placeNamesKey) {
    pc.placeNameMap = store.placeNameMap?.(project) ?? new Map();
    pc.placeNamesKey = wm.placeNamesKey;
  }
  const placeNameMap = pc.placeNameMap;

  if (cold || pc.filmUsesKey !== wm.filmUsesKey) {
    pc.filmUses = filmUsesByAsset(store, project, reader);
    pc.filmUsesKey = wm.filmUsesKey;
  }
  const filmUses = pc.filmUses;

  if (cold || pc.facesKey !== wm.facesKey) {
    const faceOut = facesEnabled ? facesOfProject(store, project, { reader }) : { enabled: false, clusters: [] };
    const peopleByAsset = new Map();
    const peopleIndex = [];
    for (const cl of faceOut.clusters ?? []) {
      const visibleName = cl.name ?? null;
      const visibleLetter = cl.letter ?? null;
      const clipsList = (cl.clips ?? []).filter((c) => {
        const hold = heldOf(c.asset);
        return hold !== true;
      });
      peopleIndex.push({
        id: cl.id,
        name: visibleName,
        ...(visibleLetter ? { letter: visibleLetter } : {}),
        named: !!visibleName,
        recurring: !!cl.recurring,
        ...(cl.passing ? { passing: true } : {}),
        clip_count: clipsList.length,
        appearance_count: cl.appearance_count,
        total_seconds: cl.total_seconds ?? round2(clipsList.reduce((s, c) => s + c.seconds, 0)),
        mean_distance: cl.mean_distance ?? null,
        ...(cl.box_height_mean !== undefined ? { box_height_mean: cl.box_height_mean } : {}),
        ...(isOwner && cl.sample_still ? { sample_still: cl.sample_still } : {}),
        ...(isOwner && cl.sample_box ? { sample_box: cl.sample_box } : {}),
        clips: clipsList,
      });
      for (const c of clipsList) {
        let arr = peopleByAsset.get(c.asset);
        if (!arr) { arr = []; peopleByAsset.set(c.asset, arr); }
        arr.push({
          id: cl.id,
          name: visibleName,
          ...(visibleLetter ? { letter: visibleLetter } : {}),
          named: !!visibleName,
          recurring: !!cl.recurring,
          ...(cl.passing ? { passing: true } : {}),
          seconds: c.seconds,
          appearances: c.appearances,
          ranges: c.ranges,
          ...(c.likely ? { likely: true } : {}),
          ...(c.box_height_mean !== undefined ? { box_height_mean: c.box_height_mean } : {}),
        });
      }
    }
    pc.faceOut = faceOut;
    pc.peopleIndex = peopleIndex;
    pc.peopleByAsset = peopleByAsset;
    pc.facesKey = wm.facesKey;
  }
  const faceOut = pc.faceOut;
  const peopleIndex = pc.peopleIndex;
  const peopleByAsset = pc.peopleByAsset;

  // Determine exact set of dirty assets whose per-asset derived facts must be (re)computed.
  const dirtyAssets = new Set();
  // Clips whose clock was put right (clock-said.mjs) and of which nothing else is new: hundreds at once, and only when they were filmed is another.
  const retimed = new Set();
  const liveIds = new Set();
  if (cold) {
    pc.perAsset.clear();
    for (const a of assets) {
      liveIds.add(a.id);
      if (heldOf(a.id) !== true) dirtyAssets.add(a.id);
    }
  } else {
    // Assets with new observations since pc.obsMaxEv
    if (pc.obsKey !== wm.obsKey) {
      const changedObs = db.prepare(
        "SELECT about_asset AS asset, min(actor = 'cut0.clock') AS clock FROM events WHERE id > ? AND kind = 'observation' AND project = ? AND about_asset IS NOT NULL GROUP BY about_asset",
      ).all(pc.obsMaxEv, project);
      for (const r of changedObs) (r.clock ? retimed : dirtyAssets).add(r.asset);
    }
    for (const a of assets) {
      liveIds.add(a.id);
      const hold = heldOf(a.id);
      if (hold === true) {
        pc.perAsset.delete(a.id);
        continue;
      }
      const prev = pc.perAsset.get(a.id);
      if (!prev) {
        dirtyAssets.add(a.id);
        continue;
      }
      const aSig = `${a.type}|${a.duration ?? ''}|${a.taken ?? ''}|${a.created ?? ''}|${a.codec ?? ''}|${a.width ?? ''}x${a.height ?? ''}`;
      if (prev.assetSig !== aSig) { dirtyAssets.add(a.id); continue; }
      if (pc.holdKey !== wm.holdKey) {
        const hSig = JSON.stringify(hold ?? null);
        if (prev.holdSig !== hSig) { dirtyAssets.add(a.id); continue; }
      }
      const pSig = JSON.stringify(peopleByAsset.get(a.id) ?? []);
      if (prev.peopleSig !== pSig) { dirtyAssets.add(a.id); continue; }
      // Refresh cheap overlays on clean cached entries
      prev.clip.asset = a;
      const fu = filmUses.get(a.id) ?? null;
      prev.clip.in_film = !!fu;
      prev.clip.film_seconds = fu ? round2(fu.s) : 0;
      if (isOwner) {
        const cell = prev.clip.place_cell ?? null;
        prev.clip.place_name = cell ? (placeNameMap.get(cell)?.name ?? null) : null;
      }
    }
    for (const oldId of [...pc.perAsset.keys()]) {
      if (!liveIds.has(oldId)) pc.perAsset.delete(oldId);
    }
  }

  // Pull newest observations per (asset, name) ONLY for dirty assets!
  // Streams rows via .iterate() without a SQLite temp B-tree sort over full JSON value blobs,
  // tracking the newest numeric run (and highest event first for readOne) in memory.
  const WANT_OBS = isOwner ? [...WANT_OBS_BASE, 'meta.place'] : WANT_OBS_BASE;
  const obsByAsset = new Map();
  if (dirtyAssets.size > 0) {
    const dirtyList = [...dirtyAssets].filter((id) => pc.assetById.has(id));
    const fetchAll = cold || dirtyList.length >= Math.max(64, Math.floor(assets.length * 0.5));
    const byKey = new Map(); // composite key -> { asset, name, rn, rows }
    const ingestRows = (rows) => {
      for (const r of rows) {
        if (!fetchAll && !dirtyAssets.has(r.asset)) continue;
        let k = `${r.asset}\0${r.name}`;
        if (r.name === 'vlm.shot') {
          const rm = runsIdx.byId.get(r.run);
          const bk = rm?.params?.backend ?? '';
          const ps = rm?.params?.pass ?? 'clip';
          const mr = Array.isArray(rm?.params?.moment_range) ? rm.params.moment_range.map((x) => Math.round(Number(x) * 4) / 4).join('-') : '';
          k = `${r.asset}\0${r.name}\0${bk}\0${ps}\0${mr}`;
        }
        const rn = Number(String(r.run).slice(1));
        let slot = byKey.get(k);
        if (!slot) {
          byKey.set(k, { asset: r.asset, name: r.name, rn, rows: [r] });
          continue;
        }
        if (rn < slot.rn) continue;
        if (rn > slot.rn) {
          slot.rn = rn;
          slot.rows = [r];
          continue;
        }
        if (r.event > slot.rows[0].event) {
          slot.rows.push(slot.rows[0]);
          slot.rows[0] = r;
        } else {
          slot.rows.push(r);
        }
      }
    };
    const obsPlaceholders = WANT_OBS.map(() => '?').join(',');
    if (fetchAll) {
      const stmt = db.prepare(`
        SELECT id, event, time, run, extractor, asset, t_in, t_out, in_s, out_s, name, class, value
        FROM observations
        WHERE project = ? AND asset IS NOT NULL AND name IN (${obsPlaceholders})
      `);
      ingestRows(stmt.iterate(project, ...WANT_OBS));
    } else {
      for (let i = 0; i < dirtyList.length; i += 200) {
        const chunk = dirtyList.slice(i, i + 200);
        const stmt = db.prepare(`
          SELECT id, event, time, run, extractor, asset, t_in, t_out, in_s, out_s, name, class, value
          FROM observations
          WHERE project = ? AND asset IN (${chunk.map(() => '?').join(',')}) AND name IN (${obsPlaceholders})
        `);
        ingestRows(stmt.iterate(project, ...chunk, ...WANT_OBS));
      }
    }
    for (const slot of byKey.values()) {
      let am = obsByAsset.get(slot.asset);
      if (!am) { am = new Map(); obsByAsset.set(slot.asset, am); }
      let arr = am.get(slot.name);
      if (!arr) { arr = []; am.set(slot.name, arr); }
      for (const r of slot.rows) arr.push(r);
    }
  }

  const again = [...retimed].filter((id) => !dirtyAssets.has(id) && pc.perAsset.has(id));
  for (let i = 0; i < again.length; i += 500) {
    const chunk = again.slice(i, i + 500);
    for (const r of db.prepare(`SELECT id, event, time, run, extractor, asset, in_s, out_s, name, class, value FROM observations
      WHERE project = ? AND asset IN (${chunk.map(() => '?').join(',')}) AND name IN ('meta.taken', 'meta.file') ORDER BY CAST(substr(run, 2) AS INTEGER), event`).iterate(project, ...chunk)) {
      if (!obsByAsset.has(r.asset)) obsByAsset.set(r.asset, new Map());
      obsByAsset.get(r.asset).set(r.name, [r]);
    }
  }

  for (const aid of [...dirtyAssets, ...again]) {
    const a = pc.assetById.get(aid);
    if (!a) { pc.perAsset.delete(aid); continue; }
    const hold = heldOf(a.id);
    if (hold === true) { pc.perAsset.delete(aid); continue; }
    const dur = Number(a.duration) || 0;
    const am = obsByAsset.get(a.id) ?? new Map();

    const readOne = (name) => {
      const r = am.get(name)?.[0];
      if (!r) return null;
      if (!canSeeClass(reader, project, r.class, name.startsWith('speech.'))) return null;
      const val = safeJson(r.value);
      if (val === null) return null;
      const obj = { id: r.id, name: r.name, run: r.run, time: r.time, extractor: r.extractor, class: r.class, about: r.in_s !== null && r.out_s !== null ? { asset: a.id, in_s: r.in_s, out_s: r.out_s } : null, value: val };
      const safe = isOwner ? obj : underHold(obj, hold, muted);
      return safe ? { ...safe, runMeta: runsIdx.byId.get(r.run) ?? null } : null;
    };
    const written = () => readOne('meta.file')?.value?.written ?? null;
    if (!dirtyAssets.has(aid)) {
      const prev = pc.perAsset.get(aid);
      const { clock: _clock, file_written: _written, ...rest } = prev.clip;
      pc.perAsset.set(aid, { ...prev, clip: { ...rest, ...whenFilmed(a, readOne('meta.taken'), written) } });
      continue;
    }
    pc.stats.assets_built += 1;
    const readMany = (name) => {
      const list = am.get(name) ?? [];
      const out = [];
      for (const r of list) {
        if (!canSeeClass(reader, project, r.class, name.startsWith('speech.'))) continue;
        // Of a held part the owner is told all but the words said in it.
        if (Array.isArray(hold) && (!isOwner || name.startsWith('speech.')) && r.in_s !== null && r.out_s !== null) {
          if (!isOwner && (name.startsWith('music.') || name.startsWith('speech.')) && heardHeld(hold, muted(r.run))) continue;
          if (overlaps(...heardRange(name, r.in_s, r.out_s), hold)) continue;
        }
        const val = safeJson(r.value);
        if (val === null) continue;
        out.push({ id: r.id, name: r.name, run: r.run, time: r.time, extractor: r.extractor, class: r.class, t_in: r.t_in, t_out: r.t_out, in_s: r.in_s, out_s: r.out_s, value: val, runMeta: runsIdx.byId.get(r.run) ?? null });
      }
      out.sort((x, y) => (x.in_s ?? 0) - (y.in_s ?? 0));
      return out;
    };

    const vf = readOne('vision.frames');
    const vfaces = facesEnabled ? readOne('vision.faces') : null;
    const vfacesReid = facesEnabled ? readOne('vision.faces_reid') : null;
    const mydif = readOne('motion.ydif');
    const mheld = readOne('motion.held');
    const msum = readOne('motion.summary');
    const lmom = readOne('loudness.momentary');
    const lsum = readOne('loudness.summary');
    const swin = readOne('sound.windows');
    const sspeech = readOne('sound.speech');
    const camObs = readOne('meta.camera');
    const takenObs = readOne('meta.taken');
    const placeObs = isOwner ? readOne('meta.place') : null;
    const mBeats = readOne('music.beats');
    const mTempo = readOne('music.tempo');

    const speechRows = readMany('speech.text');
    const turnRows = readMany('speech.turn');
    const segRows = readMany('segment.moment');
    const vlmRows = readMany('vlm.shot');
    const musicSections = readMany('music.section');
    const musicMarks = readMany('music.mark');
    const musicPhrases = readMany('music.phrase');
    const musicEntries = readMany('music.entry');
    const musicEndings = readMany('music.ending');

    const assetFacts = [];

    // Vision derived facts
    const vLabelFacts = vf ? deriveVisionLabelFacts(vf.value.frames, a.id, dur, vf.runMeta, vf.id, vf.time) : [];
    const camMotFacts = vf ? deriveCameraMotionFacts(vf.value.frames, mydif?.value ?? null, a.id, dur, vf.runMeta, mydif?.runMeta ?? null, vf.id, vf.time) : [];
    const qualFacts = vf ? deriveVisualQualityFacts(vf.value.frames, a.id, dur, vf.runMeta, vf.id, vf.time) : [];
    const cutFacts = vf ? deriveShotChangeFacts(vf.value.frames, a.id, vf.runMeta, vf.id, vf.time) : [];
    const framingFacts = (vf || vfaces) ? deriveShotFramingFacts(vf?.value?.frames ?? [], vfaces?.value?.frames ?? [], a.id, dur, vf?.runMeta ?? null, vfaces?.runMeta ?? null, vf?.id ?? vfaces?.id, vf?.time ?? vfaces?.time) : [];

    // Motion & Loudness derived facts
    const motFacts = (mydif || mheld) ? deriveMotionFacts(mydif?.value ?? null, mheld?.value ?? null, a.id, dur, mydif?.runMeta ?? mheld?.runMeta ?? null, mydif?.id ?? mheld?.id, mheld?.id ?? mydif?.id, mydif?.time ?? mheld?.time) : [];
    const loudFacts = lmom ? deriveLoudnessFacts(lmom.value, lsum?.value ?? null, a.id, dur, lmom.runMeta, lmom.id, lmom.time) : [];

    // Sound & Speech-silence derived facts
    const soundFacts = swin ? deriveSoundEventFacts(swin.value.windows, a.id, swin.runMeta, swin.id, swin.time) : [];
    const speechRangesAll = speechRows.filter((s) => s.in_s !== null && s.out_s !== null).map((s) => [s.in_s, s.out_s]);
    const silenceFacts = swin ? deriveSpeechSilenceFacts(swin.value.windows, speechRangesAll, a.id, dur, swin.runMeta, swin.id, swin.time) : [];
    const vlmFacts = deriveVlmShotFacts(vlmRows, a.id, dur);

    assetFacts.push(...vLabelFacts, ...camMotFacts, ...qualFacts, ...cutFacts, ...framingFacts, ...motFacts, ...loudFacts, ...soundFacts, ...silenceFacts, ...vlmFacts);

    // Segment moments (with raw measurements & provenance)
    for (const seg of segRows) {
      if (seg.in_s === null || seg.out_s === null) continue;
      const an = analyzerMetaOfRun(seg.runMeta, seg.extractor);
      const whyList = Array.isArray(seg.value?.why) ? seg.value.why : [];
      const raw = {
        why: whyList,
        motion_ydif: typeof seg.value?.motion === 'number' ? seg.value.motion : null,
        loudness_lufs: typeof seg.value?.loudness === 'number' ? seg.value.loudness : null,
        speech_share: typeof seg.value?.speech === 'number' ? seg.value.speech : null,
        sound_top: seg.value?.sound ?? null,
      };
      assetFacts.push({
        id: seg.id,
        subject: rangeUri(a.id, seg.t_in ?? String(seg.in_s), seg.t_out ?? String(seg.out_s)),
        asset: a.id,
        from_s: round6(seg.in_s),
        to_s: round6(seg.out_s),
        kind: 'moment',
        label: whyList.length ? whyList.join(', ') : 'moment',
        value: seg.value,
        raw,
        confidence: null,
        source: 'measured',
        checked: 'measured',
        checked_by: null,
        by: { kind: 'extractor', name: an.name },
        analyzer: an,
        at: seg.time,
        note: null,
        class: seg.class,
        observation: seg.id,
      });
    }

    // Speech text & speaker turns (Class P gated)
    for (const sp of speechRows) {
      if (sp.in_s === null || sp.out_s === null) continue;
      const an = analyzerMetaOfRun(sp.runMeta, sp.extractor);
      const words = Array.isArray(sp.value?.words) ? sp.value.words : [];
      const durSp = Math.max(0.05, sp.out_s - sp.in_s);
      const raw = {
        word_count: words.length,
        words_per_s: round2(words.length / durSp),
        duration_s: round2(durSp),
        speaker: sp.value?.speaker ?? null,
        locale: sp.value?.locale ?? null,
      };
      assetFacts.push({
        id: sp.id,
        subject: rangeUri(a.id, sp.t_in ?? String(sp.in_s), sp.t_out ?? String(sp.out_s)),
        asset: a.id,
        from_s: round6(sp.in_s),
        to_s: round6(sp.out_s),
        kind: 'speech',
        label: sp.value?.speaker ?? 'speech',
        value: {
          text: sp.value?.text ?? '',
          ...(sp.value?.speaker ? { speaker: sp.value.speaker } : {}),
          words: words.length,
          locale: sp.value?.locale ?? null,
          // Whether the line is heard clearly is told from these two (doubt.mjs).
          ...Object.fromEntries(['alike', 'over_db'].filter((k) => Number.isFinite(sp.value?.clear?.[k])).map((k) => [k, sp.value.clear[k]])),
        },
        raw,
        confidence: null,
        source: 'measured',
        checked: 'measured',
        checked_by: null,
        by: { kind: 'extractor', name: an.name },
        analyzer: an,
        at: sp.time,
        note: null,
        class: 'P',
        observation: sp.id,
      });
    }
    for (const tr of turnRows) {
      if (tr.in_s === null || tr.out_s === null) continue;
      const an = analyzerMetaOfRun(tr.runMeta, tr.extractor);
      const raw = { speaker: tr.value?.speaker ?? null, words_count: tr.value?.words_count ?? 0, duration_s: round2(tr.out_s - tr.in_s) };
      assetFacts.push({
        id: tr.id,
        subject: rangeUri(a.id, tr.t_in ?? String(tr.in_s), tr.t_out ?? String(tr.out_s)),
        asset: a.id,
        from_s: round6(tr.in_s),
        to_s: round6(tr.out_s),
        kind: 'speaker_turn',
        label: tr.value?.speaker ?? 'speaker',
        value: tr.value,
        raw,
        confidence: null,
        source: 'measured',
        checked: 'measured',
        checked_by: null,
        by: { kind: 'extractor', name: an.name },
        analyzer: an,
        at: tr.time,
        note: null,
        class: 'P',
        observation: tr.id,
      });
    }

    // Music observations (section, mark, phrase, entry, ending) with BPM/beats raw enrichment
    const beatsArr = Array.isArray(mBeats?.value?.beats) ? mBeats.value.beats : [];
    const downbeatsArr = Array.isArray(mBeats?.value?.downbeats) ? mBeats.value.downbeats : [];
    const bpmVal = typeof mTempo?.value?.bpm === 'number' ? mTempo.value.bpm : null;
    const meterVal = mBeats?.value?.meter ?? mTempo?.value?.meter ?? null;

    for (const ms of musicSections) {
      if (ms.in_s === null || ms.out_s === null) continue;
      const an = analyzerMetaOfRun(ms.runMeta, ms.extractor);
      const secBeats = beatsArr.filter((t) => t >= ms.in_s && t < ms.out_s).length;
      const secDownbeats = downbeatsArr.filter((t) => t >= ms.in_s && t < ms.out_s).length;
      const raw = {
        section: ms.value?.n ?? null,
        level_db: ms.value?.level_db ?? null,
        confidence: ms.value?.confidence ?? null,
        beat_count: secBeats,
        downbeat_count: secDownbeats,
        ...(bpmVal !== null ? { bpm: bpmVal } : {}),
        ...(meterVal !== null ? { meter: meterVal } : {}),
      };
      assetFacts.push({
        id: ms.id,
        subject: rangeUri(a.id, ms.t_in ?? String(ms.in_s), ms.t_out ?? String(ms.out_s)),
        asset: a.id,
        from_s: round6(ms.in_s),
        to_s: round6(ms.out_s),
        kind: 'music_section',
        label: ms.value?.n ? `section ${ms.value.n}` : 'section',
        value: ms.value,
        raw,
        confidence: typeof ms.value?.confidence === 'number' ? ms.value.confidence : null,
        source: 'measured',
        checked: 'measured',
        checked_by: null,
        by: { kind: 'extractor', name: an.name },
        analyzer: an,
        at: ms.time,
        note: null,
        class: ms.class,
        observation: ms.id,
      });
    }
    for (const [kindName, list, labelFn] of [
      ['music_mark', musicMarks, (v) => v?.kind ?? 'mark'],
      ['music_phrase', musicPhrases, (v) => (v?.bars ? `${v.bars}-bar phrase` : 'phrase')],
      ['music_entry', musicEntries, (v) => v?.kind ?? 'entry'],
      ['music_ending', musicEndings, (v) => v?.kind ?? 'ending'],
    ]) {
      for (const mo of list) {
        if (mo.in_s === null || mo.out_s === null) continue;
        const an = analyzerMetaOfRun(mo.runMeta, mo.extractor);
        const raw = { ...mo.value, ...(bpmVal !== null ? { bpm: bpmVal } : {}), ...(meterVal !== null ? { meter: meterVal } : {}) };
        assetFacts.push({
          id: mo.id,
          subject: rangeUri(a.id, mo.t_in ?? String(mo.in_s), mo.t_out ?? String(mo.out_s)),
          asset: a.id,
          from_s: round6(mo.in_s),
          to_s: round6(mo.out_s),
          kind: kindName,
          label: labelFn(mo.value),
          value: mo.value,
          raw,
          confidence: typeof mo.value?.confidence === 'number' ? mo.value.confidence : null,
          source: 'measured',
          checked: 'measured',
          checked_by: null,
          by: { kind: 'extractor', name: an.name },
          analyzer: an,
          at: mo.time,
          note: null,
          class: mo.class,
          observation: mo.id,
        });
      }
    }

    // Face appearances for this asset (with improved clustering provenance & box ratios)
    const clipPeople = peopleByAsset.get(a.id) ?? [];
    if (facesEnabled && clipPeople.length) {
      const activeFaceObs = (faceOut.clustering?.embedding_source === 'cut0.faces-reid' && vfacesReid) ? vfacesReid : vfaces;
      const fRun = activeFaceObs?.runMeta ?? null;
      const fAlgo = faceOut.clustering?.algorithm ?? FACE_CLUSTERING_VERSION;
      const fExt = faceOut.clustering?.embedding_source ?? 'cut0.faces';
      const fAn = {
        ...analyzerMetaOfRun(fRun, fExt, fAlgo),
        clustering: fAlgo,
      };
      for (const cp of clipPeople) {
        cp.ranges.forEach(([fa, fb], idx) => {
          const raw = {
            person: cp.id,
            ...(cp.letter ? { letter: cp.letter } : {}),
            ...(cp.name ? { name: cp.name } : {}),
            recurring: cp.recurring,
            appearances: cp.appearances,
            ...(cp.likely ? { likely: true } : {}),
            ...(cp.box_height_mean !== undefined ? { box_height_mean: cp.box_height_mean } : {}),
          };
          assetFacts.push({
            id: `face:${cp.id}:${a.id}:${idx}`,
            subject: rangeUri(a.id, String(fa), String(fb)),
            asset: a.id,
            from_s: round6(fa),
            to_s: round6(fb),
            kind: 'face_appearance',
            label: cp.name ?? cp.letter ?? cp.id,
            value: { person: cp.id, ...(cp.letter ? { letter: cp.letter } : {}), ...(cp.name ? { name: cp.name } : {}), appearances: cp.appearances },
            raw,
            confidence: null,
            source: 'measured',
            checked: 'measured',
            checked_by: null,
            by: { kind: 'extractor', name: fExt },
            analyzer: fAn,
            at: activeFaceObs?.time ?? null,
            note: null,
            class: 'D',
          });
        });
      }
    }

    // Filter out any derived facts inside partial holds for non-owner readers.
    const safeAssetFacts = isOwner || !Array.isArray(hold)
      ? assetFacts
      : assetFacts.filter((f) => !overlaps(f.from_s, f.to_s, hold));

    // ---- Build compact clip-level & moment-level summary (for /api/board/media & queryFootage) ----
    // Seen summary (grouped by label, sorted by frames * mean_confidence)
    const seenByLbl = new Map();
    for (const f of vLabelFacts) {
      let e = seenByLbl.get(f.label);
      if (!e) { e = { label: f.label, key: f.raw.key, category: f.raw.category, sumScore: 0, maxScore: 0, frames: 0, ranges: [] }; seenByLbl.set(f.label, e); }
      e.sumScore += f.raw.mean_confidence * f.raw.frames;
      e.maxScore = Math.max(e.maxScore, f.raw.max_confidence);
      e.frames += f.raw.frames;
      e.ranges.push([round2(f.from_s), round2(f.to_s)]);
    }
    const seenSummary = [...seenByLbl.values()]
      .sort((x, y) => y.sumScore - x.sumScore || x.label.localeCompare(y.label))
      .slice(0, 12)
      .map((e) => ({
        label: e.label,
        category: e.category,
        score: round3(e.sumScore / Math.max(1, e.frames)),
        max_score: round3(e.maxScore),
        frames: e.frames,
        ranges: e.ranges,
      }));

    // Sound summary
    const soundByLbl = new Map();
    for (const f of soundFacts) {
      let e = soundByLbl.get(f.label);
      if (!e) { e = { label: f.label, sumConf: 0, maxConf: 0, windows: 0, ranges: [] }; soundByLbl.set(f.label, e); }
      e.sumConf += f.raw.mean_confidence * f.raw.windows;
      e.maxConf = Math.max(e.maxConf, f.raw.max_confidence);
      e.windows += f.raw.windows;
      e.ranges.push([round2(f.from_s), round2(f.to_s)]);
    }
    const soundTop = [...soundByLbl.values()]
      .sort((x, y) => y.sumConf - x.sumConf || x.label.localeCompare(y.label))
      .slice(0, 8)
      .map((e) => ({
        label: e.label,
        confidence: round3(e.sumConf / Math.max(1, e.windows)),
        max_confidence: round3(e.maxConf),
        windows: e.windows,
        ranges: e.ranges,
      }));
    const speechSeconds = typeof sspeech?.value?.seconds === 'number' ? round2(sspeech.value.seconds) : 0;
    const speechShare = dur > 0 ? round3(Math.min(1, speechSeconds / dur)) : 0;
    const hasLaughter = soundFacts.some((f) => /laugh|giggl|chuckl/i.test(f.label));

    // Motion & Camera Motion summary
    const camStateDur = new Map();
    let camSpeedSum = 0;
    let camGrowSum = 0;
    let camFrames = 0;
    for (const f of camMotFacts) {
      camStateDur.set(f.label, (camStateDur.get(f.label) ?? 0) + (f.to_s - f.from_s));
      camSpeedSum += (f.raw.speed_mean ?? 0) * (f.raw.frames ?? 1);
      camGrowSum += (f.raw.grow_mean ?? 0) * (f.raw.frames ?? 1);
      camFrames += (f.raw.frames ?? 1);
    }
    const camStates = [...camStateDur.entries()].sort((x, y) => y[1] - x[1]).map(([state, seconds]) => ({ state, seconds: round2(seconds) }));
    const ydifVals = Array.isArray(mydif?.value?.values) ? mydif.value.values.slice(1).filter(Number.isFinite) : [];
    const computedMedianYdif = ydifVals.length
      ? (() => { const s = [...ydifVals].sort((x, y) => x - y); return round2(s[Math.floor(s.length / 2)]); })()
      : null;
    const motionSummary = (msum || mheld || ydifVals.length || camStates.length)
      ? {
        median_ydif: typeof msum?.value?.median === 'number' ? round2(msum.value.median) : computedMedianYdif,
        max_ydif: ydifVals.length ? round2(Math.max(...ydifVals)) : null,
        held_frames: Number(mheld?.value?.count ?? 0),
        camera_dominant: camStates[0]?.state ?? null,
        camera_speed_mean: camFrames ? round3(camSpeedSum / camFrames) : null,
        camera_grow_mean: camFrames ? round3(camGrowSum / camFrames) : null,
        camera_states: camStates,
      }
      : null;

    // Loudness summary
    const momVals = Array.isArray(lmom?.value?.values) ? lmom.value.values.filter((x) => Number.isFinite(x) && x > -119) : [];
    const peakMom = momVals.length ? round2(Math.max(...momVals)) : null;
    const loudnessSummary = (lsum || peakMom !== null)
      ? {
        integrated_lufs: typeof lsum?.value?.integrated === 'number' ? lsum.value.integrated : null,
        lra_lu: typeof lsum?.value?.lra === 'number' ? lsum.value.lra : null,
        true_peak_dbfs: typeof lsum?.value?.true_peak === 'number' ? lsum.value.true_peak : null,
        peak_momentary_lufs: peakMom,
        clipping: typeof lsum?.value?.true_peak === 'number' ? lsum.value.true_peak >= -0.5 : (peakMom !== null && peakMom >= -3.0),
      }
      : null;

    // Quality & Framing summary
    const vfFrames = vf?.value?.frames ?? [];
    const aesAll = vfFrames.map((f) => f.aesthetics).filter((x) => typeof x === 'number' && Number.isFinite(x));
    const framingDur = new Map();
    for (const f of framingFacts) framingDur.set(f.label, (framingDur.get(f.label) ?? 0) + (f.to_s - f.from_s));
    const framingSorted = [...framingDur.entries()].sort((x, y) => y[1] - x[1]);
    const v6Qual = vfFrames.map((f) => f.quality).filter(Boolean);
    const qualitySummary = (aesAll.length || framingSorted.length || v6Qual.length)
      ? {
        aesthetics_mean: aesAll.length ? round3(aesAll.reduce((x, y) => x + y, 0) / aesAll.length) : null,
        aesthetics_max: aesAll.length ? round3(Math.max(...aesAll)) : null,
        aesthetics_min: aesAll.length ? round3(Math.min(...aesAll)) : null,
        utility_frames: vfFrames.filter((f) => f.utility === true).length,
        shot_changes: cutFacts.length,
        framing_dominant: framingSorted[0]?.[0] ?? null,
        ...(v6Qual.length ? {
          sharpness_mean: round2(v6Qual.reduce((s, q) => s + (q.sharpness ?? 0), 0) / v6Qual.length),
          luma_mean: round2(v6Qual.reduce((s, q) => s + (q.luma_mean ?? 0), 0) / v6Qual.length),
          warmth_mean: round3(v6Qual.reduce((s, q) => s + (q.warmth ?? 0), 0) / v6Qual.length),
        } : {}),
      }
      : null;

    // Per-moment rich breakdown (things seen, people, motion, loudness, sound, camera_motion, quality)
    const momentsRich = segRows
      .filter((s) => s.in_s !== null && s.out_s !== null && s.out_s > s.in_s)
      .map((s) => {
        const a0 = round6(s.in_s);
        const b0 = round6(s.out_s);
        const ov = (f) => f.from_s < b0 - 1e-6 && f.to_s > a0 + 1e-6;
        const mSeen = [...new Set(vLabelFacts.filter(ov).sort((x, y) => (y.confidence ?? 0) - (x.confidence ?? 0)).map((f) => f.label))].slice(0, 6);
        const mPeople = clipPeople
          .filter((p) => p.ranges.some(([pa, pb]) => pa < b0 && pb > a0))
          .map((p) => ({ id: p.id, ...(p.name ? { name: p.name } : {}) }));
        const mCam = camMotFacts.filter(ov);
        const mSound = [...new Set(soundFacts.filter(ov).map((f) => f.label))].slice(0, 5);
        const mQual = qualFacts.filter(ov);
        const mFrame = framingFacts.filter(ov);
        const aesList = mQual.map((q) => q.raw?.aesthetics_mean).filter((v) => typeof v === 'number');
        const mLoud = loudFacts.filter((f) => f.kind === 'loudness_level' && ov(f));
        const peakL = mLoud.length ? Math.max(...mLoud.map((l) => l.raw.peak_lufs ?? -120)) : null;
        const mVlm = vlmFacts
          .filter(ov)
          .sort((x, y) => ((y.raw?.pass === 'moment' ? 4 : 0) + (y.raw?.backend === 'cloud' ? 2 : 0)) - ((x.raw?.pass === 'moment' ? 4 : 0) + (x.raw?.backend === 'cloud' ? 2 : 0)))[0] ?? null;
        return {
          id: s.id,
          in_s: a0,
          out_s: b0,
          duration_s: round2(b0 - a0),
          why: Array.isArray(s.value?.why) ? s.value.why : [],
          seen: mSeen,
          people: mPeople,
          sound: mSound,
          speech_share: typeof s.value?.speech === 'number' ? s.value.speech : null,
          motion: {
            ydif_mean: typeof s.value?.motion === 'number' ? s.value.motion : null,
            camera: mCam[0]?.label ?? null,
            speed_mean: mCam[0]?.raw?.speed_mean ?? null,
          },
          loudness: {
            mean_lufs: typeof s.value?.loudness === 'number' ? s.value.loudness : null,
            ...(peakL !== null && peakL > -119 ? { peak_lufs: round2(peakL) } : {}),
          },
          framing: mFrame[0]?.label ?? mVlm?.raw?.framing ?? null,
          ...(aesList.length ? { aesthetics_mean: round3(aesList.reduce((x, y) => x + y, 0) / aesList.length) } : {}),
          ...(mVlm ? { vlm_description: mVlm.raw.shot_description, vlm_action: mVlm.raw.action, vlm_backend: mVlm.raw.backend } : {}),
        };
      });

    // Analyzers provenance summary for this clip (each layer's latest analyzer, version, run, and total run count)
    const analyzers = {};
    for (const [extName, layerKey] of [
      ['cut0.vision', 'vision'],
      ['cut0.faces', 'faces'],
      ['cut0.faces-reid', 'faces_reid'],
      ['cut0.vlm', 'vlm'],
      ['cut0.motion', 'motion'],
      ['cut0.loudness', 'loudness'],
      ['cut0.sound', 'sound'],
      ['cut0.speech', 'speech'],
      ['cut0.music', 'music'],
      ['cut0.segment', 'segment'],
      ['cut0.meta', 'meta'],
      ['cut0.prints', 'prints'],
    ]) {
      const history = runsIdx.history(a.id, extName);
      if (!history?.length) continue;
      const latest = history[history.length - 1];
      const entry = {
        extractor: latest.extractor,
        tool: latest.tool,
        version: latest.version,
        run: latest.id,
        runs: history.length,
        at: latest.time,
      };
      if (extName === 'cut0.vlm') {
        const byBackend = {};
        for (const h of history) {
          const bk = h.params?.backend ?? 'local';
          byBackend[bk] = {
            tool: h.tool,
            version: h.version,
            model: h.params?.model ?? null,
            run: h.id,
            runs: (byBackend[bk]?.runs ?? 0) + 1,
            at: h.time,
          };
        }
        entry.backends = byBackend;
      }
      analyzers[layerKey] = entry;
    }

    const camVal = camObs?.value ?? null;
    const device = [camVal?.make, camVal?.model].filter(Boolean).join(' ') || null;
    const named = device ?? cameraInName(device ? null : db.prepare("SELECT path FROM asset_paths WHERE project = ? AND asset = ? AND path LIKE '/%' ORDER BY event LIMIT 1").get(project, a.id)?.path.split('/').at(-1));
    const placeCell = isOwner ? cellOf(placeObs?.value) : null;
    const placeNamed = placeCell ? (placeNameMap.get(placeCell)?.name ?? null) : null;
    const filmUse = filmUses.get(a.id) ?? null;

    const clipObj = {
      asset: a,
      duration_s: round2(dur),
      device,
      named_device: named, // by the file, or by how that camera calls its files
      inferred_device: named ?? (a.codec && a.width && a.height ? `${a.codec} ${a.width}x${a.height}${a.plan?.interlaced ? ' interlaced' : ''}` : null),
      ...whenFilmed(a, takenObs, written),
      ...(isOwner ? { place_cell: placeCell, place_name: placeNamed } : {}),
      in_film: !!filmUse,
      film_seconds: filmUse ? round2(filmUse.s) : 0,
      seen: seenSummary,
      people: {
        max: Number(readOne('vision.people')?.value?.max ?? (clipPeople.length ? Math.max(...clipPeople.map(() => 1)) : 0)),
        frames_with_people: Number(readOne('vision.people')?.value?.frames_with_people ?? 0),
        clusters: clipPeople,
      },
      motion: motionSummary,
      loudness: loudnessSummary,
      sound: {
        top: soundTop,
        speech_s: speechSeconds,
        speech_share: speechShare,
        has_laughter: hasLaughter,
      },
      quality: qualitySummary,
      vlm: summarizeVlmFacts(vlmFacts),
      moments: momentsRich,
      analyzers,
      facts: safeAssetFacts,
    };

    pc.perAsset.set(a.id, {
      assetSig: `${a.type}|${a.duration ?? ''}|${a.taken ?? ''}|${a.created ?? ''}|${a.codec ?? ''}|${a.width ?? ''}x${a.height ?? ''}`,
      holdSig: JSON.stringify(hold ?? null),
      peopleSig: JSON.stringify(clipPeople),
      audioEnv: lmom && (isOwner || !Array.isArray(hold)) ? buildAudioEnvelope(lmom.value, lmom.runMeta) : null,
      laughs: laughWindows(swin?.value?.windows),
      faces: facesSeen(vf?.value?.frames),
      // How many people its pictures hold, stretch by stretch; a sound has none to look in.
      counted: a.type === 'audio' || a.type === 'sequence' ? null : countedPeople(vf?.value?.frames, vfaces?.value?.frames, dur),
      clip: clipObj,
      facts: safeAssetFacts,
    });
  }

  const clips = new Map();
  const audioEnvs = new Map();
  const counted = new Map();
  const laughs = new Map();
  const faces = new Map();
  const allMeasuredFacts = [];
  // A camera that writes its time in UTC is told in the zone of the clips around it (zones.mjs).
  const home = zonesOf(assets.map((a) => pc.perAsset.get(a.id)?.clip).filter((c) => c?.taken_source === 'meta.taken').map((c) => c.taken_time));
  for (const a of assets) {
    const entry = pc.perAsset.get(a.id);
    if (!entry) continue;
    const local = ['meta.taken', 'asset.taken'].includes(entry.clip.taken_source) ? home(entry.clip.taken_time) : null;
    clips.set(a.id, local ? { ...entry.clip, taken_time: local, day: dayOf(local), zone_from: 'clips near it' } : entry.clip);
    if (entry.audioEnv) audioEnvs.set(a.id, entry.audioEnv);
    if (entry.counted) counted.set(a.id, entry.counted);
    if (entry.laughs) laughs.set(a.id, entry.laughs);
    if (entry.faces) faces.set(a.id, entry.faces);
    for (const f of entry.facts) allMeasuredFacts.push(f);
  }

  pc.headHash = headHash;
  pc.kept = turn;
  pc.obsMaxEv = wm.obs.m;
  pc.obsCount = wm.obs.c;
  pc.obsKey = wm.obsKey;
  pc.holdKey = wm.holdKey;
  pc.assetKey = wm.assetKey;
  pc.result = {
    clips,
    audioEnvs,
    counted,
    laughs,
    faces,
    people: peopleIndex,
    measuredFacts: allMeasuredFacts,
    runsIdx,
    facesEnabled,
    faceClustering: faceOut.clustering ?? null,
  };
  return pc.result;
}
