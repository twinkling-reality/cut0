// Shared constants, span utilities, reader gates, and run metadata indexing for footage analysis.
import { round6 } from '../records.mjs';
import { kept } from '../newest.mjs';
import { rowsByRun } from '../clips-out.mjs';
import { LABEL_WORDS, plainLabel, spaced } from '../board/label-words.js';

export const OWNER_READER = Object.freeze({ owner: true, seen: () => true, speechSeen: () => true, shown: () => true });
export const DERIVED_ANALYZER_VERSION = '1.0.0';

export const VISION_LABEL_FLOOR = 0.3;
export const SOUND_EVENT_FLOOR = 0.35;
export const SOUND_MERGE_GAP_S = 0.6;
export const SHOT_CHANGE_THRESHOLD = 0.72;
export const SPEECH_GATE = 0.5;
export const MIN_SILENCE_S = 1.0;
export const DEFAULT_LIMIT = 50;
export const MAX_LIMIT = 500;
export const MAX_CACHE = 32;

export const PLACE_VISION_LABELS = new Set([
  'airport', 'alley', 'auditorium', 'backyard', 'balcony', 'bar', 'barn', 'bathroom', 'bay',
  'beach', 'bedroom', 'bridge', 'building', 'cafe', 'camp', 'campsite', 'canal', 'canyon',
  'castle', 'cave', 'church', 'city', 'cityscape', 'classroom', 'cliff', 'coast', 'coastline',
  'corridor', 'courtyard', 'creek', 'desert', 'dining_room', 'dock', 'downtown', 'driveway',
  'farm', 'field', 'fjord', 'forest', 'garden', 'glacier', 'gym', 'hallway', 'harbor', 'harbour',
  'highway', 'hill', 'home', 'hospital', 'hotel', 'house', 'indoor', 'interior', 'island',
  'jungle', 'kitchen', 'lagoon', 'lake', 'landscape', 'lawn', 'library', 'living_room', 'lobby',
  'market', 'meadow', 'mountain', 'museum', 'nature', 'ocean', 'office', 'outdoor', 'park',
  'parking_lot', 'path', 'patio', 'pier', 'plaza', 'pond', 'pool', 'port', 'porch', 'prairie',
  'restaurant', 'ridge', 'river', 'road', 'roof', 'rooftop', 'room', 'ruins', 'school', 'sea',
  'seashore', 'shore', 'shoreline', 'sidewalk', 'sky', 'skyline', 'slope', 'snow', 'square',
  'stadium', 'stage', 'stairs', 'station', 'store', 'stream', 'street', 'studio', 'summit',
  'temple', 'terrace', 'theater', 'town', 'trail', 'train_station', 'tunnel', 'valley',
  'village', 'volcano', 'waterfall', 'waterfront', 'woods', 'yard',
]);
export const ENV_LABELS = new Set(['outdoor', 'indoor', 'interior', 'sky', 'blue_sky', 'cloudy', 'night', 'sunset', 'sunrise', 'daylight', 'nature', 'landscape', 'scenery']);
export const SUBJECT_LABELS = new Set(['people', 'person', 'adult', 'child', 'crowd', 'teenager', 'baby', 'portrait', 'selfie']);
export const OPENING_ENV_LABELS = new Set(['outdoor', 'landscape', 'mountain', 'hill', 'water', 'lake', 'ocean', 'sea', 'coast', 'beach', 'city', 'cityscape', 'skyline', 'street', 'valley', 'fjord', 'forest', 'river', 'waterfall', 'glacier', 'bay', 'harbor', 'harbour', 'building', 'bridge', 'sky', 'blue_sky', 'town', 'village', 'road', 'trail']);
export const NAT_SOUND_LABELS = new Set(['water', 'ocean', 'ocean_waves', 'waves_surf', 'river', 'stream', 'waterfall', 'wind', 'bird', 'bird_vocalization', 'chirp_tweet', 'rain', 'thunder', 'insect', 'crickets', 'animal', 'dog', 'cat', 'rustling_leaves', 'fire']);

export const round2 = (x) => Math.round(x * 100) / 100;
export const n = (x, one, many = `${one}s`) => `${x} ${x === 1 ? one : many}`;
export const round3 = (x) => Math.round(x * 1000) / 1000;
export { plainLabel as cleanLabel, plainLabels, labelKey } from '../board/label-words.js';
// A measured fact by every word it can be asked for: what cut0 says, and macOS's own name, or names where
// two have the same word, with spaces and as it is stored.
const ownNames = (f) => (['vision_label', 'sound_event'].includes(f.kind) && f.raw?.key ? f.raw.keys ?? [f.raw.key] : []);
export const labelWays = (f) => [f.label, ...ownNames(f).flatMap((k) => [spaced(k), k])].map((x) => String(x ?? '').toLowerCase());
export const hasLabel = (f, w) => labelWays(f).some((x) => x.includes(w));
// A word without its ending, so that wave finds waves and walk finds walking.
export function stem(w) {
  let x = w;
  if (x.length > 4 && x.endsWith('ies')) x = `${x.slice(0, -3)}y`;
  else if (x.length > 5 && x.endsWith('ing')) x = x.slice(0, -3);
  else if (x.length > 4 && x.endsWith('ed')) x = x.slice(0, -2);
  else if (x.length > 4 && /(?:ss|sh|ch|x|z)es$/.test(x)) x = x.slice(0, -2);
  else if (x.length > 3 && x.endsWith('s') && !x.endsWith('ss')) x = x.slice(0, -1);
  // Running is run and travelling is travel; hills are no hil, and rolling is roll.
  if (x.length > 3 && /(?:ing|ed)$/.test(w) && (/([bdfgkmnprt])\1$/.test(x) || /[aeiouy][^aeiouy]+[aeiouy]ll$/.test(x)) && x !== w) x = x.slice(0, -1);
  return x.length > 3 && x.endsWith('e') ? x.slice(0, -1) : x;
}
export const wordsIn = (text) => String(text ?? '').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
// The stored names whose word in cut0 has the word asked for and that do not have it themselves, with
// spaces, as an index of them holds them. begins: the word may be only the beginning of one.
const asks = (w, begins) => (x) => stem(x) === stem(w) || (begins && x.startsWith(w));
export function namesSaid(word, begins = false) {
  const is = asks(String(word).toLowerCase(), begins);
  return [...LABEL_WORDS].filter(([name, said]) => wordsIn(said).some(is) && !wordsIn(spaced(name)).some(is)).map(([name]) => spaced(name));
}
export const dayOf = (t) => (typeof t === 'string' && /^\d{4}-\d{2}-\d{2}/.test(t) ? t.slice(0, 10) : null);
// The day a clip was taken: as it says itself (meta.taken), else as its file does.
export const dayOfClip = (taken, asset) => taken?.day ?? dayOf(taken?.time) ?? dayOf(asset?.taken) ?? dayOf(asset?.created);
export const cellOf = (p) => (p && Number.isFinite(p.lat) && Number.isFinite(p.lon) ? `${p.lat.toFixed(1)},${p.lon.toFixed(1)}` : null);

export function canSeeSpeech(reader, project, cls = 'P') {
  if (reader.owner) return true;
  if (cls === 'N') return false;
  if (typeof reader.speechSeen === 'function') return reader.speechSeen(project, cls);
  return !!reader.seen?.(project, cls);
}

export function canSeeClass(reader, project, cls, isSpeech = false) {
  if (reader.owner) return true;
  if (cls === 'N') return false;
  if (cls === 'D') return reader.seen?.(project, 'D') !== false;
  return isSpeech ? canSeeSpeech(reader, project, 'P') : !!reader.seen?.(project, 'P');
}

export function mergeSpans(raw, maxGap = 1e-6) {
  const valid = [];
  for (const [a, b] of raw ?? []) {
    if (Number.isFinite(a) && Number.isFinite(b) && b > a) valid.push([a, b]);
  }
  if (!valid.length) return [];
  valid.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  const out = [[round6(valid[0][0]), round6(valid[0][1])]];
  for (let i = 1; i < valid.length; i++) {
    const prev = out[out.length - 1];
    const [a, b] = valid[i];
    if (a <= prev[1] + maxGap) prev[1] = round6(Math.max(prev[1], b));
    else out.push([round6(a), round6(b)]);
  }
  return out;
}

export function intersectSpanLists(a, b) {
  if (!a.length || !b.length) return [];
  const out = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    const lo = Math.max(a[i][0], b[j][0]);
    const hi = Math.min(a[i][1], b[j][1]);
    if (hi > lo + 1e-6) out.push([round6(lo), round6(hi)]);
    if (a[i][1] < b[j][1]) i++;
    else j++;
  }
  return out;
}

export function subtractSpanList(base, sub) {
  if (!base.length) return [];
  if (!sub.length) return base;
  let cur = base;
  for (const [sa, sb] of sub) {
    const next = [];
    for (const [a, b] of cur) {
      if (sb <= a + 1e-6 || sa >= b - 1e-6) { next.push([a, b]); continue; }
      if (sa > a + 1e-6) next.push([a, round6(sa)]);
      if (sb < b - 1e-6) next.push([round6(sb), b]);
    }
    cur = next;
    if (!cur.length) break;
  }
  return cur;
}

export function safeJson(s) {
  if (typeof s !== 'string') return s ?? null;
  try { return JSON.parse(s); } catch { return null; }
}

// All runs of a project: Map<runId, runMeta> plus per-(asset, extractor) run history. The records of stills
// that left for a description (stills-sent.mjs) and the numbers of the people (people-numbers.mjs) are no
// analysis and are left out. One index for all who ask, kept up to date: it changes with the next run.
export const loadRunsIndex = kept('which run touched which clip', readRunsIndex, addToRunsIndex, {
  say: ({ byId, byExtractor, direct, batch }) => [[...byId.values()], ...[byExtractor, direct, batch].map((m) => [...m].map(([k, runs]) => [k, runs.map((r) => r.id)]))],
  disk: {
    parts: ({ byId, byExtractor, direct, batch }) => [
      ...inPieces([...byId.values()]).map((runs) => ({ runs })), ...[['byExtractor', byExtractor], ['direct', direct], ['batch', batch]].flatMap(([of, m]) => inPieces([...m].map(([k, runs]) => [k, runs.map((r) => r.id)])).map((lists) => ({ of, lists }))),
    ],
    add(was, { runs = [], of = null, lists = [] }) {
      const ix = was ?? indexOfRuns();
      for (const r of runs) ix.byId.set(r.id, r);
      for (const [k, ids] of lists) ix[of].set(k, ids.map((id) => ix.byId.get(id)));
      return ix;
    },
  },
});
const PIECE = 3000;
const inPieces = (list) => Array.from({ length: Math.ceil(list.length / PIECE) }, (_, i) => list.slice(i * PIECE, (i + 1) * PIECE));

const RUNS = "SELECT id, event, time, extractor, tool, version, params, asset FROM runs WHERE project = ? AND extractor NOT IN ('cut0.vlm-sent', 'cut0.people')";
const byEvent = (a, b) => a.event - b.event;

// The history of an (asset, extractor) is in `direct` where a run was started for that asset, in `batch`
// where only runs over many touched it. Lists made from all of them go through the first before the second.
function indexOfRuns() {
  const direct = new Map();
  const batch = new Map();
  return {
    byId: new Map(),
    byExtractor: new Map(),
    direct,
    batch,
    history: (asset, extractor) => direct.get(`${asset}\0${extractor}`) ?? batch.get(`${asset}\0${extractor}`),
    get byAssetExtractor() { return new Map([...direct, ...batch]); },
  };
}

// Puts runs into the index by their own rows; gives the ids of those that were started for no one asset.
function indexRuns({ byId, byExtractor, direct, batch }, rows) {
  const batchRunIds = [];
  for (const r of rows) {
    const rec = {
      id: r.id,
      event: r.event,
      time: r.time,
      extractor: r.extractor,
      tool: r.tool ?? null,
      version: r.version ?? null,
      params: safeJson(r.params) ?? {},
      asset: r.asset ?? null,
      assets: r.asset ? new Set([r.asset]) : new Set(),
    };
    byId.set(r.id, rec);
    if (r.asset) {
      const k = `${r.asset}\0${r.extractor}`;
      let arr = direct.get(k);
      if (!arr) {
        arr = batch.get(k) ?? [];
        batch.delete(k);
        direct.set(k, arr);
      }
      arr.push(rec);
    } else {
      batchRunIds.push(r.id);
    }
    let eArr = byExtractor.get(r.extractor);
    if (!eArr) { eArr = []; byExtractor.set(r.extractor, eArr); }
    eArr.push(rec);
  }
  return batchRunIds;
}

// The index with the runs and records since: null where a run over many touched a clip in a way that may move
// its place in the lists, which only a full read tells: its extractor had not touched it before, or touched it
// in a later run already, or others over many touched it too (they stand by the names of what each found).
function addToRunsIndex(store, project, ix, since) {
  indexRuns(ix, store.db.prepare(`${RUNS} AND event > ? ORDER BY event ASC`).all(project, since));
  const links = store.db.prepare(`SELECT DISTINCT about_asset AS asset, run FROM events
    WHERE id > ? AND kind = 'observation' AND project = ? AND about_asset IS NOT NULL ORDER BY about_asset`).all(since, project);
  const grown = new Set();
  for (const { asset, run } of links) {
    const rec = ix.byId.get(run);
    if (!rec || rec.asset) continue;
    if ([...ix.byExtractor.keys()].filter((x) => ix.batch.has(`${asset}\0${x}`)).length > 1) return null;
    if (rec.assets.has(asset)) continue;
    const arr = ix.history(asset, rec.extractor);
    if (!arr || arr.at(-1).event > rec.event) return null;
    arr.push(rec);
    rec.assets.add(asset);
    grown.add(rec);
  }
  for (const rec of grown) rec.assets = new Set([...rec.assets].sort());
  return ix;
}

function readRunsIndex(store, project) {
  const ix = indexOfRuns();
  const { byId, direct, batch } = ix;
  const batchRunIds = indexRuns(ix, store.db.prepare(`${RUNS} ORDER BY event ASC`).all(project));
  if (batchRunIds.length) {
    const read = rowsByRun(store.db);
    let first = null;
    const firstIn = (run, asset) => (first ??= store.db.prepare(`SELECT name, event FROM ${read.from} WHERE ${read.stays} AND run = ? AND asset = ? AND project = ? ORDER BY name, event LIMIT 1`)).get(run, asset, project);
    for (let i = 0; i < batchRunIds.length; i += 500) {
      const chunk = batchRunIds.slice(i, i + 500);
      const links = store.db.prepare(
        `SELECT DISTINCT asset, run FROM ${read.from} WHERE ${read.stays} AND project = ? AND asset IS NOT NULL AND run IN (${chunk.map(() => '?').join(',')})`,
      ).all(project, ...chunk);
      const clips = new Map();
      for (const l of links) {
        const recs = clips.get(l.asset);
        if (recs) recs.push(byId.get(l.run));
        else clips.set(l.asset, [byId.get(l.run)]);
      }
      // Clip by clip, and what several extractors found in one clip by the name of what they found: lists
      // made from this keep that order whichever way the rows were read.
      for (const asset of [...clips.keys()].sort()) {
        const recs = clips.get(asset);
        if (recs.some((r) => r.extractor !== recs[0].extractor)) {
          const found = new Map(recs.map((r) => [r, firstIn(r.id, asset)]));
          recs.sort((a, b) => (found.get(a).name < found.get(b).name ? -1 : found.get(a).name > found.get(b).name ? 1 : found.get(a).event - found.get(b).event));
        }
        for (const rec of recs) {
          rec.assets.add(asset);
          let arr = ix.history(asset, rec.extractor);
          if (!arr) batch.set(`${asset}\0${rec.extractor}`, (arr = []));
          arr.push(rec);
        }
      }
    }
    for (const arr of [...direct.values(), ...batch.values()]) {
      if (arr.length > 1) arr.sort(byEvent);
    }
  }
  return ix;
}

export function analyzerMetaOfRun(run, fallbackName = null, derivedVersion = null) {
  if (!run) {
    return {
      name: fallbackName ?? 'unknown',
      tool: null,
      version: derivedVersion ?? null,
      run: null,
      params: null,
    };
  }
  return {
    name: run.extractor ?? fallbackName ?? 'unknown',
    tool: run.tool ?? null,
    version: run.version ?? null,
    run: run.id ?? null,
    params: run.params ?? {},
    ...(derivedVersion ? { derived_by: `${fallbackName ?? 'cut0.derived'}@${derivedVersion}` } : {}),
  };
}

// ---------- Per-layer time-ranged derivation engines (always keeping raw measurements) ----------

export function labelCategory(normKey) {
  if (SUBJECT_LABELS.has(normKey)) return 'subject';
  if (ENV_LABELS.has(normKey)) return 'environment';
  if (PLACE_VISION_LABELS.has(normKey)) return 'place';
  return 'object';
}
