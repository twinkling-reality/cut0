// Linked duplicate & lower-resolution copy detection across project assets.
// Links exact byte-hash duplicates and transcoded/re-encoded copies (e.g. 1080p .mov vs 720p .mp4
// from iCloud vs Google Photos). A new clip is looked at beside the ones of its length as it is taken in
// (ingest/handlers/copy.mjs), and what that look says of two clips, yes or no, stands. Clips taken in
// before that was done are told by what is kept of them: loudness contours, motion contours, and SigLIP 2
// visual embeddings (zero media decoding). A clip taken for another is worse than a copy not found: sound
// alone never makes two clips one, their pictures have to move alike. Prefers the highest-resolution /
// bitrate copy as `canonical`, and exposes a fast bidirectional map so a use of any copy counts as a use
// of every linked copy across moments, ledger, presence, media, and continuity reads.
//
// The files that are out of the film with a folder (clips-out.mjs) are looked at with the others, so that two
// files stay one clip when the one both were told by is out. No answer has them, but for canonicalOf and
// siblingsOf, which give for such a file the ones that stand in for it.
//
//   GET /api/board/copies?project=<id>[&asset=<aid>]   owner board read
//   read("cut0://copies/<project>[?asset=<aid>]")      agent door read
import { Refusal, checkProjectId } from './refusal.mjs';
import { onlyTakes } from './addresses.mjs';
import { scopeOf } from './scene-work.mjs';
import { forgettable, kept } from './newest.mjs';
import { clipsOut } from './clips-out.mjs';

const OWNER_READER = Object.freeze({ owner: true, seen: () => true, shown: () => true });

// Made again after each event that says something about a file, its loudness or its movement, which is what
// copies are told by, and when pictures were made ready for the search. Anything else leaves it as it is.
const buildCopyIndex = kept(
  'which clips are copies',
  readCopyIndex,
  (store, project, was, since) => (toldAnew(store, project, since) ? null : was),
  { also: prints },
);
const toldAnew = (store, project, since) => !!store.db.prepare(`SELECT 1 FROM events WHERE id > ? AND (kind IN ('asset', 'asset-path', 'asset-media', 'asset-hash')
  OR (kind = 'observation' AND project = ? AND json_extract(payload, '$.name') IN ('loudness.momentary', 'motion.ydif', 'copy.of'))) LIMIT 1`).get(since, project);

// How many pictures were made ready, and the newest of them: those made again take the place of the old.
function prints(store, project) {
  try {
    const { n, last } = store.db.prepare('SELECT COUNT(*) AS n, MAX(rowid) AS last FROM main.visual_embeddings WHERE project = ?').get(project);
    return `${n} ${last} ${begunOf(store.db, project).size}`;
  } catch { return ''; }
}

// The clips of which only some pictures were looked at yet: two clips are not told apart by those, as they are not of
// the same moments in both.
const begunOf = (db, project) => new Set(db.prepare("SELECT ref FROM main.jobs WHERE kind = 'visual-embed' AND project = ? AND status IN ('queued', 'running') AND json_extract(data, '$.begun')").all(project).map((r) => r.ref));

function f16ToF32(u16) {
  const sign = (u16 & 0x8000) ? -1 : 1;
  const exp = (u16 >>> 10) & 0x1f;
  const frac = u16 & 0x03ff;
  if (exp === 0) return sign * Math.pow(2, -14) * (frac / 1024);
  if (exp === 31) return frac ? NaN : sign * Infinity;
  return sign * Math.pow(2, exp - 15) * (1 + frac / 1024);
}

const F16 = Float32Array.from({ length: 65536 }, (_, i) => f16ToF32(i));

function decodeF16Unit(buf, dim = null) {
  if (!buf || buf.byteLength < 2) return null;
  if (dim && buf.byteLength === dim + 4) {
    const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    const scale = view.getFloat32(0, true);
    const out = new Float32Array(dim);
    let sumSq = 0;
    for (let i = 0; i < dim; i++) {
      const v = view.getInt8(4 + i) * scale;
      out[i] = v;
      sumSq += v * v;
    }
    if (sumSq <= 1e-12) return null;
    const inv = 1 / Math.sqrt(sumSq);
    for (let i = 0; i < dim; i++) out[i] *= inv;
    return out;
  }
  const n = buf.byteLength >> 1;
  const out = new Float32Array(n);
  let sumSq = 0;
  for (let i = 0; i < n; i++) {
    const v = F16[buf[i * 2] | (buf[i * 2 + 1] << 8)];
    out[i] = v;
    sumSq += v * v;
  }
  const norm = Math.sqrt(sumSq);
  if (!(norm > 1e-8)) return null;
  for (let i = 0; i < n; i++) out[i] /= norm;
  return out;
}

function dot(a, b) {
  const n = Math.min(a.length, b.length);
  let s = 0;
  for (let i = 0; i < n; i++) s += a[i] * b[i];
  return s;
}

function pearson(a, b) {
  const n = Math.min(a.length, b.length);
  if (n < 10) return null;
  let ma = 0; let mb = 0;
  for (let i = 0; i < n; i++) { ma += a[i]; mb += b[i]; }
  ma /= n; mb /= n;
  let num = 0; let da = 0; let db = 0;
  for (let i = 0; i < n; i++) {
    const xa = a[i] - ma;
    const xb = b[i] - mb;
    num += xa * xb;
    da += xa * xa;
    db += xb * xb;
  }
  const denom = Math.sqrt(da * db);
  if (!(denom > 1e-6)) return null;
  return num / denom;
}

function displayDims(a) {
  let w = Number(a.width) || 0;
  let h = Number(a.height) || 0;
  const rot = Math.abs(Math.round(Number(a.rotation) || 0)) % 180;
  if (rot === 90) [w, h] = [h, w];
  return { w, h, pixels: w * h };
}

function qualityScore(a) {
  const { pixels } = displayDims(a);
  const bytes = Number(a.bytes) || 0;
  const dur = Math.max(0.1, Number(a.duration) || 1);
  const bitrate = bytes / dur;
  // Prefer higher pixel count overwhelmingly, then higher bitrate, then larger bytes.
  return pixels * 1e6 + bitrate + bytes * 0.001;
}

// What is kept of so many clips is read in one go, between two steps.
const CLIPS_A_STEP = 20;
function* fewOf(ids) { for (let i = 0; i < ids.length; i += CLIPS_A_STEP) yield ids.slice(i, i + CLIPS_A_STEP); }

function* loadSampledEmbeddings(db, project, candidateIds) {
  const map = new Map();
  const begun = begunOf(db, project);
  for (const ids of fewOf([...candidateIds].filter((id) => !begun.has(id)))) {
    try { sampled(map, db.prepare(`SELECT asset, t, dim, vec FROM main.visual_embeddings WHERE project = ? AND asset IN (${ids.map(() => '?').join(',')}) ORDER BY asset, t`).all(project, ...ids)); } catch { return map; }
    yield;
  }
  return map;
}

function sampled(map, rows) {
  const byAsset = new Map();
  for (const r of rows) {
    let arr = byAsset.get(r.asset);
    if (!arr) { arr = []; byAsset.set(r.asset, arr); }
    arr.push(r);
  }
  for (const [aid, bufs] of byAsset) {
    const n = bufs.length;
    const want = Math.min(5, n);
    const picked = [];
    for (let k = 0; k < want; k++) {
      const idx = want === 1 ? 0 : Math.round((k * (n - 1)) / (want - 1));
      const v = decodeF16Unit(bufs[idx].vec, bufs[idx].dim);
      if (v) picked.push(v);
    }
    if (picked.length) map.set(aid, picked);
  }
}

function spread(list) {
  const s = [...list].sort((x, y) => x - y);
  return s[Math.floor(s.length * 0.9)] - s[Math.floor(s.length * 0.1)];
}

// How much the pictures change in each SLOT of a clip, read shift seconds later. The first has none before it.
const SLOT = 0.2; // seconds
export function slots(value, duration, shift = 0) {
  const n = Math.max(1, Math.round(duration / SLOT));
  const sum = new Float64Array(n);
  const count = new Uint32Array(n);
  for (let i = 1; i < value.values.length; i++) {
    const t = Number(value.times?.[i]) + shift;
    const k = Math.min(n - 1, Math.floor(t / SLOT));
    const x = Number(value.values[i]);
    if (k >= 0 && Number.isFinite(x)) { sum[k] += x; count[k]++; }
  }
  return Array.from(sum, (x, k) => (count[k] ? x / count[k] : null));
}

// How alike the pictures of two clips move from end to end, 0 when that does not make them one recording. It
// is the one thing kept of a clip that two recordings do not share, not even two takes of one scene, when
// there is enough of it: a camera on a stand changes by its grain alone, and one that is shaken as it
// starts and then held moves like the next one that is. Nor may a stretch of a second part ways: it may
// come from another take.
const MOVES = 0.95;
const MOVES_ENOUGH = 0.5; // levels of 256 between the still and the moved parts
const MOVES_OFTEN = 4; // times it goes from more than usual to less, or back
const PARTS = 0.5; // how far such a stretch may be off, in shares of how much the whole clip varies
// A file written at another picture rate shows the same a picture or two later: where the two nearly fit, the
// second is moved by as much, and has to fit the better for it, or a clip that runs a little slower would.
const MOVED = [-0.08, -0.06, -0.04, -0.02, 0.02, 0.04, 0.06, 0.08]; // seconds
const NEARLY = 0.7;
const MOVES_MOVED = 0.97;
const PARTS_MOVED = 0.4;
function movesAlike(a, b) {
  if (!a || !b) return 0;
  const fits = (m, alike, apart) => (m && m.alike >= alike && m.apart <= apart && m.least >= MOVES_ENOUGH && m.turns >= MOVES_OFTEN ? m.alike : 0);
  const still = movement(a(0), b(0), NEARLY);
  if (!still) return 0;
  return fits(still, MOVES, PARTS) || Math.max(...MOVED.map((by) => fits(movement(a(0), b(by)), MOVES_MOVED, PARTS_MOVED)));
}
// How alike they are over what both have, as pearson() below says it of two lists without gaps; -1 where they are no pair for it.
function alikeInAll(a, b) {
  const most = Math.min(a.length, b.length);
  let n = 0; let sa = 0; let sb = 0;
  for (let k = 0; k < most; k++) if (a[k] !== null && b[k] !== null) { n++; sa += a[k]; sb += b[k]; }
  const [ma, mb] = [sa / n, sb / n];
  let num = 0; let da = 0; let db = 0;
  for (let k = 0; k < most; k++) if (a[k] !== null && b[k] !== null) { const x = a[k] - ma; const y = b[k] - mb; num += x * y; da += x * x; db += y * y; }
  const of = num / Math.sqrt(da * db);
  return Number.isFinite(of) ? of : -1;
}
// Two clips' movement held against each other: how alike it is, how much the one that moves least and the
// one that moves most vary, how often both go up and down, and how far their worst second is apart. null when
// they have too little in common to say it of, or are less alike than least.
export function movement(a, b, least = -1) {
  // Most pairs end here, and a film can have very many: so it is said with no list made of either.
  if (least > -1 && !(alikeInAll(a, b) >= least - 1e-6)) return null;
  const both = a.map((v, k) => [v, b[k] ?? null]).filter(([x, y]) => x !== null && y !== null);
  const [x, y] = [both.map((p) => p[0]), both.map((p) => p[1])];
  const alike = pearson(x, y);
  if (alike === null || alike < least) return null;
  const varies = [spread(x), spread(y)];
  const [p, q] = [level(x), level(y)];
  const off = p.map((v, k) => Math.abs(v - q[k]));
  const long = Math.round(1 / SLOT);
  let apart = 0;
  for (let k = 0; k + long <= off.length; k++) apart = Math.max(apart, off.slice(k, k + long).reduce((sum, v) => sum + v, 0) / long);
  return { alike, least: Math.min(...varies), most: Math.max(...varies), turns: Math.min(turns(p), turns(q)), apart };
}
// A list about its mean, in shares of how much it varies.
function level(list) {
  const mean = list.reduce((sum, v) => sum + v, 0) / list.length;
  const dev = Math.sqrt(list.reduce((sum, v) => sum + (v - mean) ** 2, 0) / list.length);
  return list.map((v) => (v - mean) / dev);
}
function turns(list) {
  const sides = list.filter((v) => Math.abs(v) > 0.25).map(Math.sign);
  return sides.filter((s, k) => k && s !== sides[k - 1]).length;
}

// Whether two clips sound alike: null when one has no sound, or both sound the same all along (a hum, a
// room), which every such clip does.
const LOUD_ENOUGH = 3; // LUFS between the quiet and the loud parts
function soundsAlike(a, b) {
  if (!a || !b || (spread(a) < LOUD_ENOUGH && spread(b) < LOUD_ENOUGH)) return null;
  return pearson(a, b) ?? 0;
}

function* loadContours(db, project, obsName, candidateIds, durations) {
  const map = new Map();
  for (const ids of fewOf([...candidateIds])) {
    contours(map, obsName, durations, db.prepare(`
    SELECT asset, value FROM main.observations
    WHERE project = ? AND name = ? AND asset IN (${ids.map(() => '?').join(',')})
    ORDER BY event DESC
  `).all(project, obsName, ...ids));
    yield;
  }
  return map;
}

function contours(map, obsName, durations, rows) {
  for (const r of rows) {
    if (map.has(r.asset)) continue;
    try {
      const v = JSON.parse(r.value);
      const raw = Array.isArray(v?.values) ? v.values : null;
      if (!raw || raw.length < 10) continue;
      if (obsName === 'motion.ydif') {
        const at = new Map();
        map.set(r.asset, (by) => { if (!at.has(by)) at.set(by, slots(v, durations.get(r.asset), by)); return at.get(by); });
        continue;
      }
      const arr = new Float32Array(raw.length);
      for (let i = 0; i < raw.length; i++) {
        const x = Number(raw[i]);
        arr[i] = Number.isFinite(x) && x > -120 ? x : -70;
      }
      map.set(r.asset, arr);
    } catch { /* ignore */ }
  }
}

// The newest look at each clip of a film (copy.of), or at one of these.
export function looksOf(db, project, ids = null) {
  const seen = new Set();
  const out = [];
  for (const r of db.prepare(`SELECT asset, value FROM main.observations WHERE project = ? AND name = 'copy.of'
    ${ids ? `AND asset IN (${ids.map(() => '?').join(',')})` : ''} ORDER BY event DESC`).all(project, ...ids ?? [])) {
    if (seen.has(r.asset)) continue;
    seen.add(r.asset);
    try { out.push({ asset: r.asset, value: JSON.parse(r.value) }); } catch { /* ignore */ }
  }
  return out;
}

// The videos of a film that are files of their own. out: with those of a folder taken out of it
// (clips-out.mjs). among: only these of them.
function videosOf(store, project, { out = false, among = null } = {}) {
  const firstPath = new Map();
  const places = `SELECT asset, path FROM ${out ? 'main.' : ''}asset_paths WHERE project = ? ${among ? `AND asset IN (${among.map(() => '?').join(',')})` : ''} ORDER BY event`;
  for (const r of store.db.prepare(places).all(project, ...among ?? [])) if (!firstPath.has(r.asset)) firstPath.set(r.asset, r.path);
  return [...firstPath.keys()].map((id) => store.getAsset(id)).filter((a) => {
    if (!a) return false;
    if (a.type !== 'video') return false;
    if (a.source === 'board' || a.source === 'fcp-library') return false;
    const fp = firstPath.get(a.id) ?? '';
    return !fp.startsWith('fcp://');
  }).map((a) => {
    const dims = displayDims(a);
    return {
      id: a.id,
      duration: Number(a.duration) || 0,
      w: dims.w,
      h: dims.h,
      pixels: dims.pixels,
      bytes: Number(a.bytes) || 0,
      full_hash: a.full_hash || null,
      codec: a.codec || null,
      quality: qualityScore(a),
    };
  });
}

// What two clips are told apart by is a lot to read, and most pairs were held against each other before. So what
// came of it is kept, for each film { marks, links }: by clip a mark of all that was known of it then, and by
// pair the link, where there was one. A pair whose marks are both as they were is as it was.
const compared = forgettable();
function marksOf(db, project, videos) {
  const said = new Map(videos.map((v) => [v.id, [v.duration, v.w, v.h, v.full_hash]]));
  for (const r of db.prepare(`SELECT asset, name, count(*) AS n, max(event) AS last FROM main.observations
    WHERE project = ? AND name IN ('loudness.momentary', 'motion.ydif', 'copy.of') GROUP BY name, asset`).all(project)) said.get(r.asset)?.push(r.name, r.n, r.last);
  for (const r of db.prepare('SELECT asset, model, count(*) AS n, max(rowid) AS last FROM main.visual_embeddings WHERE project = ? GROUP BY model, asset').all(project)) said.get(r.asset)?.push(r.model, r.n, r.last);
  for (const id of begunOf(db, project)) said.get(id)?.push('begun');
  return new Map([...said].map(([id, all]) => [id, all.join(' ')]));
}

// Something about two clips, whichever is named first.
function pairs() {
  const of = new Map();
  return {
    get: (x, y) => of.get(x < y ? x : y)?.get(x < y ? y : x),
    set(x, y, v) { const [k, l] = x < y ? [x, y] : [y, x]; if (!of.has(k)) of.set(k, new Map()); of.get(k).set(l, v); },
  };
}

// Which of these videos are copies of one another, pair by pair: [{ a, b, similarity, method }]. only: the
// pairs of this one. What is kept of them is read from the tables themselves, so of those that are out too.
// before: what is known of the pairs, brought up to date here.
function linksAmong(...given) { const steps = linkSteps(...given); let x; do x = steps.next(); while (!x.done); return x.value; }
// Of the pairs held against each other in one go, between two steps: a few hundredths of a second.
const PAIRS_A_STEP = 50;
function* linkSteps(store, project, videos, only = null, before = null) {
  const db = store.db;
  const marks = before && marksOf(db, project, videos);
  yield;
  const same = new Set(before ? videos.filter((v) => before.marks.get(v.id) === marks.get(v.id)).map((v) => v.id) : []);
  const about = (x, y) => !only || x === only || y === only;
  // Step 1: fast candidate pair filter by exact hash OR duration+aspect proximity.
  const pairCandidates = [];
  const needFeatureIds = new Set();

  // Exact hash groups
  const byHash = new Map();
  for (const v of videos) {
    if (!v.full_hash) continue;
    let g = byHash.get(v.full_hash);
    if (!g) { g = []; byHash.set(v.full_hash, g); }
    g.push(v);
  }
  const confirmedEdges = []; // { a, b, similarity, method }
  const seenPair = pairs();

  // What the look at two clips said, when the newer came in: a yes links them, a no is not asked again. Where
  // it could say neither (nothing moved at the places it looked at), what is kept of both clips is asked.
  const known = new Map(videos.map((v) => [v.id, v]));
  for (const { asset, value } of looksOf(db, project, only ? videos.map((v) => v.id) : null)) {
    if (!known.has(asset)) continue;
    for (const x of value.looked ?? []) {
      if (!known.has(x.asset)) continue;
      const open = ['nothing', 'unsure'].includes(x.pictures) && x.sound !== 'other';
      if (!open) seenPair.set(asset, x.asset, true);
      if (value.of === x.asset && about(asset, x.asset)) confirmedEdges.push({ a: value.of, b: asset, similarity: value.numbers?.looks ?? 1, method: (value.by ?? ['pictures']).join('+') });
    }
  }
  for (const g of byHash.values()) {
    for (let i = 0; i < g.length; i++) {
      for (let j = i + 1; j < g.length; j++) {
        if (!about(g[i].id, g[j].id)) continue;
        seenPair.set(g[i].id, g[j].id, true);
        confirmedEdges.push({ a: g[i].id, b: g[j].id, similarity: 1, method: 'sha256' });
      }
    }
  }

  // Duration + display aspect ratio pre-filter (tight <= 0.15s or 0.5% duration diff).
  const byDur = videos.filter((v) => v.duration > 0.25).sort((x, y) => x.duration - y.duration);
  for (let i = 0; i < byDur.length; i++) {
    if (i % 200 === 199) yield;
    const a = byDur[i];
    for (let j = i + 1; j < byDur.length; j++) {
      const b = byDur[j];
      const tol = Math.min(0.25, Math.max(0.10, 0.005 * a.duration));
      if (b.duration - a.duration > tol) break;
      if (!about(a.id, b.id)) continue;
      if (a.w > 0 && a.h > 0 && b.w > 0 && b.h > 0) {
        const ra = a.w / a.h;
        const rb = b.w / b.h;
        if (Math.abs(ra - rb) / Math.max(ra, rb) > 0.12) continue;
      }
      if (seenPair.get(a.id, b.id)) continue;
      if (same.has(a.id) && same.has(b.id)) {
        const link = before.links.get(a.id, b.id);
        if (link) pairCandidates.push([a, b, link]);
        continue;
      }
      pairCandidates.push([a, b]);
      needFeatureIds.add(a.id);
      needFeatureIds.add(b.id);
    }
  }

  // Step 2: load loudness, motion, and visual embeddings ONLY for duration-matched candidates!
  const links = pairs();
  if (pairCandidates.length) {
    const loudMap = yield* loadContours(db, project, 'loudness.momentary', needFeatureIds);
    const motionMap = yield* loadContours(db, project, 'motion.ydif', needFeatureIds, new Map(videos.map((v) => [v.id, v.duration])));
    const embMap = yield* loadSampledEmbeddings(db, project, needFeatureIds);

    let n = 0;
    for (const [a, b, link] of pairCandidates) {
      if (++n % PAIRS_A_STEP === 0) yield;
      if (link) {
        confirmedEdges.push(link);
        links.set(a.id, b.id, link);
        continue;
      }
      const moves = movesAlike(motionMap.get(a.id), motionMap.get(b.id));
      if (!moves) continue;
      const sounds = soundsAlike(loudMap.get(a.id), loudMap.get(b.id));
      if (sounds !== null && sounds < 0.90) continue;

      const va = embMap.get(a.id);
      const vb = embMap.get(b.id);
      let vCos = null;
      if (va && vb) {
        if (va.length === vb.length) {
          let sum = 0;
          for (let k = 0; k < va.length; k++) sum += dot(va[k], vb[k]);
          vCos = sum / va.length;
        } else {
          vCos = dot(va[va.length >> 1], vb[vb.length >> 1]);
        }
      }

      if (vCos !== null && vCos < 0.85) continue;

      const by = [sounds, vCos, moves].filter((v) => v !== null);
      const found = {
        a: a.id, b: b.id, similarity: Math.round((by.reduce((x, v) => x + v, 0) / by.length) * 10000) / 10000,
        method: [sounds !== null && 'audio', vCos !== null && 'visual', 'motion'].filter(Boolean).join('+'),
      };
      confirmedEdges.push(found);
      links.set(a.id, b.id, found);
    }
  }
  if (before) Object.assign(before, { marks, links });

  return confirmedEdges;
}

// The other files that are linked to this one itself, each with how much later it shows the same: the least
// and the most it may be, since its pictures and its sound can be a frame or two apart. Those that are out of
// the film are with them. among: only these.
export function linkedTo(store, project, asset, among = null) {
  const videos = videosOf(store, project, { out: true, among: among && [...new Set([asset, ...among])] });
  if (videos.length < 2 || !videos.some((v) => v.id === asset)) return [];
  const look = (id) => looksOf(store.db, project, [id])[0]?.value;
  return linksAmong(store, project, videos, asset).map(({ a, b }) => {
    const other = a === asset ? b : a;
    const [mine, its] = [look(asset), look(other)];
    const [on, way] = its?.of === asset ? [its, 1] : mine?.of === other ? [mine, -1] : [{}, 1];
    const by = [on.offset_s ?? 0, on.sound_offset_s ?? on.offset_s ?? 0].map((x) => x * way);
    return { asset: other, later: [Math.min(...by), Math.max(...by)] };
  });
}

// Every pair of linked files of a film, those that are out of it with them: [[one, other]].
export const pairsOf = (store, project) => linksAmong(store, project, videosOf(store, project, { out: true })).map(({ a, b }) => [a, b]);

// anew: all of them are held against each other, also those that were before.
function readCopyIndex(store, project, anew = false) {
  const gone = clipsOut(store.db, project);
  const videos = videosOf(store, project, { out: gone.size > 0 });
  const films = compared.get(store.db) ?? new Map();
  compared.set(store.db, films);
  const before = (!anew && films.get(project)) || { marks: new Map(), links: pairs() };
  const confirmedEdges = linksAmong(store, project, videos, null, before);
  if (!anew) films.set(project, before);

  // Step 3: union-find into connected copy groups; pick best copy as canonical.
  const parent = new Map();
  const find = (x) => {
    let r = x;
    while (parent.get(r) && parent.get(r) !== r) r = parent.get(r);
    let c = x;
    while (parent.get(c) && parent.get(c) !== r) { const n = parent.get(c); parent.set(c, r); c = n; }
    return r;
  };
  const union = (x, y) => {
    const rx = find(x); const ry = find(y);
    if (rx !== ry) parent.set(ry, rx);
  };
  const edgeMeta = new Map();
  for (const e of confirmedEdges) {
    if (!parent.has(e.a)) parent.set(e.a, e.a);
    if (!parent.has(e.b)) parent.set(e.b, e.b);
    union(e.a, e.b);
    const prevA = edgeMeta.get(e.a);
    if (!prevA || e.similarity > prevA.similarity) edgeMeta.set(e.a, e);
    const prevB = edgeMeta.get(e.b);
    if (!prevB || e.similarity > prevB.similarity) edgeMeta.set(e.b, e);
  }

  const byId = new Map(videos.map((v) => [v.id, v]));
  const clusters = new Map();
  for (const id of parent.keys()) {
    const r = find(id);
    let arr = clusters.get(r);
    if (!arr) { arr = []; clusters.set(r, arr); }
    arr.push(id);
  }

  const groups = [];
  const canonicalOf = new Map();
  const siblingsOf = new Map();
  const groupOf = new Map();

  let gid = 1;
  const sortedClusters = [...clusters.values()].filter((c) => c.length >= 2)
    .map((ids) => ids.map((id) => byId.get(id)).filter(Boolean).sort((x, y) => y.quality - x.quality || x.id.localeCompare(y.id)))
    .sort((a, b) => a[0].id.localeCompare(b[0].id));

  for (const files of sortedClusters) {
    const members = files.filter((m) => !gone.has(m.id));
    const canonical = members[0];
    if (!canonical) continue;
    for (const m of files) if (gone.has(m.id)) { canonicalOf.set(m.id, canonical.id); siblingsOf.set(m.id, members.map((x) => x.id)); }
    if (members.length < 2) continue;
    const groupId = `copy-${gid++}`;
    const memberIds = members.map((m) => m.id);
    const copies = members.map((m) => {
      const em = edgeMeta.get(m.id);
      return {
        asset: m.id,
        width: m.w,
        height: m.h,
        duration_s: Math.round(m.duration * 1000) / 1000,
        bytes: m.bytes,
        codec: m.codec,
        is_canonical: m.id === canonical.id,
        similarity: m.id === canonical.id ? 1 : (em?.similarity ?? 1),
        method: m.id === canonical.id ? 'preferred' : (em?.method ?? 'linked'),
      };
    });
    const grp = {
      id: groupId,
      canonical: canonical.id,
      preferred: { asset: canonical.id, width: canonical.w, height: canonical.h, duration_s: Math.round(canonical.duration * 1000) / 1000, bytes: canonical.bytes },
      count: copies.length,
      copies,
    };
    groups.push(grp);
    for (const m of members) {
      canonicalOf.set(m.id, canonical.id);
      siblingsOf.set(m.id, memberIds);
      groupOf.set(m.id, groupId);
    }
  }

  // Still-photo near-copy grouping (exact hash + visual_embeddings cosine similarity + meta.taken burst proximity).
  // Kept in `photoGroups` / `photoGroupOf` (and merged into `groups` for display/dedupe_near), WITHOUT merging
  // distinct burst photos into `canonicalOf` so each photo keeps its own face detections and metadata.
  const photoGroups = buildPhotoNearCopyGroups(store, project, gone);
  const photoGroupOf = new Map();
  for (const pg of photoGroups) {
    groups.push(pg);
    const memberIds = pg.copies.map((c) => c.asset);
    for (const c of pg.copies) {
      photoGroupOf.set(c.asset, pg.id);
      groupOf.set(c.asset, pg.id);
      if (c.method === 'sha256') {
        canonicalOf.set(c.asset, pg.canonical);
        siblingsOf.set(c.asset, memberIds);
      }
    }
  }

  return {
    groups,
    photoGroups,
    canonicalOf,
    siblingsOf,
    groupOf,
    photoGroupOf,
    group_count: groups.length,
    linked_asset_count: groupOf.size,
  };
}

function decodeEmbeddingBlob(buf, dim) {
  if (!buf || !(buf instanceof Uint8Array || Buffer.isBuffer(buf))) return null;
  if (dim && (buf.byteLength === dim + 4 || buf.byteLength === dim * 2)) return decodeF16Unit(buf, dim);
  const n = dim || Math.floor(buf.byteLength / 4);
  if (n < 4 || buf.byteLength < n * 4) return null;
  const arr = new Float32Array(n);
  const view = new DataView(buf.buffer, buf.byteOffset, n * 4);
  let normSq = 0;
  for (let i = 0; i < n; i++) {
    const v = view.getFloat32(i * 4, true);
    arr[i] = v;
    normSq += v * v;
  }
  if (normSq < 1e-9) return null;
  const inv = 1 / Math.sqrt(normSq);
  for (let i = 0; i < n; i++) arr[i] *= inv;
  return arr;
}

function cosineUnit(a, b) {
  const n = Math.min(a.length, b.length);
  let s = 0;
  for (let i = 0; i < n; i++) s += a[i] * b[i];
  return s;
}

// Group exact-duplicate and near-duplicate still photos (same-moment burst shots) using visual_embeddings + meta.taken.
export function buildPhotoNearCopyGroups(store, project, gone = new Set(), {
  minCosine = 0.90,
  burstCosine = 0.86,
  maxTimeDeltaS = 180,
} = {}) {
  const db = store.db;
  const firstPath = new Map();
  for (const r of db.prepare('SELECT asset, path FROM asset_paths WHERE project = ? ORDER BY event').all(project)) {
    if (!firstPath.has(r.asset)) firstPath.set(r.asset, r.path);
  }
  const photos = [...firstPath.keys()]
    .filter((id) => !gone.has(id))
    .map((id) => store.getAsset(id))
    .filter((a) => a && a.type === 'image' && a.source !== 'board' && a.source !== 'fcp-library' && !(firstPath.get(a.id) ?? '').startsWith('fcp://'))
    .map((a) => {
      const dims = displayDims(a);
      return {
        id: a.id,
        w: dims.w,
        h: dims.h,
        pixels: dims.pixels,
        bytes: Number(a.bytes) || 0,
        full_hash: a.full_hash || null,
        quality: dims.pixels + (Number(a.bytes) || 0) / 1000,
      };
    });
  if (photos.length < 2) return [];

  const byId = new Map(photos.map((p) => [p.id, p]));
  const ids = photos.map((p) => p.id);
  const ph = ids.map(() => '?').join(',');

  // Load visual_embeddings per photo (latest model row per asset).
  const embById = new Map();
  try {
    for (const r of db.prepare(`SELECT asset, dim, vec FROM visual_embeddings WHERE project = ? AND asset IN (${ph}) ORDER BY created DESC`).all(project, ...ids)) {
      if (embById.has(r.asset)) continue;
      const v = decodeEmbeddingBlob(r.vec, r.dim);
      if (v) embById.set(r.asset, v);
    }
  } catch { /* visual_embeddings may not exist or be empty */ }

  // Load capture timestamps from meta.taken observations when present.
  const takenById = new Map();
  try {
    for (const r of db.prepare(`SELECT asset, value FROM observations WHERE project = ? AND name = 'meta.taken' AND asset IN (${ph}) ORDER BY event DESC`).all(project, ...ids)) {
      if (takenById.has(r.asset)) continue;
      try {
        const v = JSON.parse(r.value);
        const ms = Date.parse(v?.time ?? v?.iso ?? '');
        if (Number.isFinite(ms)) takenById.set(r.asset, ms / 1000);
      } catch { /* ignore */ }
    }
  } catch { /* ignore */ }

  const edges = [];
  const seenPair = new Set();
  const pairOf = (a, b) => (a < b ? `${a}\0${b}` : `${b}\0${a}`);

  // 1. Exact SHA-256 duplicates.
  const byHash = new Map();
  for (const p of photos) {
    if (!p.full_hash) continue;
    let g = byHash.get(p.full_hash);
    if (!g) { g = []; byHash.set(p.full_hash, g); }
    g.push(p);
  }
  for (const g of byHash.values()) {
    for (let i = 0; i < g.length; i++) {
      for (let j = i + 1; j < g.length; j++) {
        seenPair.add(pairOf(g[i].id, g[j].id));
        edges.push({ a: g[i].id, b: g[j].id, similarity: 1, method: 'sha256' });
      }
    }
  }

  // 2. Embedding cosine similarity + capture-time burst proximity.
  const withEmb = photos.filter((p) => embById.has(p.id));
  for (let i = 0; i < withEmb.length; i++) {
    const a = withEmb[i];
    const va = embById.get(a.id);
    const ta = takenById.get(a.id);
    for (let j = i + 1; j < withEmb.length; j++) {
      const b = withEmb[j];
      if (seenPair.has(pairOf(a.id, b.id))) continue;
      const vb = embById.get(b.id);
      if (va.length !== vb.length) continue;
      const cos = cosineUnit(va, vb);
      const tb = takenById.get(b.id);
      const dt = (ta !== undefined && tb !== undefined) ? Math.abs(ta - tb) : null;
      const inBurst = dt !== null && dt <= maxTimeDeltaS;
      const thresh = inBurst ? burstCosine : minCosine;
      if (cos >= thresh) {
        seenPair.add(pairOf(a.id, b.id));
        edges.push({
          a: a.id,
          b: b.id,
          similarity: Math.round(cos * 1000) / 1000,
          method: inBurst ? 'photo_burst_embedding' : 'photo_embedding',
        });
      }
    }
  }

  if (!edges.length) return [];

  const parent = new Map();
  const find = (x) => {
    let r = x;
    while (parent.get(r) !== r) r = parent.get(r);
    let cur = x;
    while (parent.get(cur) !== r) { const nx = parent.get(cur); parent.set(cur, r); cur = nx; }
    return r;
  };
  const union = (x, y) => {
    if (!parent.has(x)) parent.set(x, x);
    if (!parent.has(y)) parent.set(y, y);
    const rx = find(x);
    const ry = find(y);
    if (rx !== ry) parent.set(ry, rx);
  };
  const edgeMeta = new Map();
  for (const e of edges) {
    union(e.a, e.b);
    const prevA = edgeMeta.get(e.a);
    if (!prevA || e.similarity > prevA.similarity) edgeMeta.set(e.a, e);
    const prevB = edgeMeta.get(e.b);
    if (!prevB || e.similarity > prevB.similarity) edgeMeta.set(e.b, e);
  }

  const clusters = new Map();
  for (const id of parent.keys()) {
    const r = find(id);
    let arr = clusters.get(r);
    if (!arr) { arr = []; clusters.set(r, arr); }
    arr.push(id);
  }

  const groups = [];
  let pgid = 1;
  const sorted = [...clusters.values()]
    .filter((c) => c.length >= 2)
    .map((c) => c.map((id) => byId.get(id)).filter(Boolean).sort((x, y) => y.quality - x.quality || x.id.localeCompare(y.id)))
    .sort((a, b) => a[0].id.localeCompare(b[0].id));

  for (const members of sorted) {
    const canonical = members[0];
    const groupId = `photo-copy-${pgid++}`;
    const copies = members.map((m) => {
      const em = edgeMeta.get(m.id);
      return {
        asset: m.id,
        width: m.w,
        height: m.h,
        duration_s: 0,
        bytes: m.bytes,
        codec: null,
        is_canonical: m.id === canonical.id,
        similarity: m.id === canonical.id ? 1 : (em?.similarity ?? 1),
        method: m.id === canonical.id ? 'preferred' : (em?.method ?? 'photo_embedding'),
      };
    });
    groups.push({
      id: groupId,
      kind: 'photo',
      canonical: canonical.id,
      preferred: { asset: canonical.id, width: canonical.w, height: canonical.h, duration_s: 0, bytes: canonical.bytes },
      count: copies.length,
      copies,
    });
  }
  return groups;
}

// The part of it that takes long where a film has many new clips, in turns with whatever else is asked for: the clips
// held against each other. What came of it is kept (compared), so the index is made of it in one go after that.
const running = new WeakMap();
export function compareInTurns(store, project, mostMs = 40) {
  const now = running.get(store.db) ?? new Map(); running.set(store.db, now);
  if (!now.has(project)) now.set(project, inTurns(store, project, mostMs).finally(() => now.delete(project)));
  return now.get(project);
}
// The first look at the clips of a film since cut0 was started reads what is kept of all of them. Whoever asks for a film waits for
// that in turns, whatever it is they ask, and after it this costs nothing.
export async function lookedAtFirst(store, project) {
  if (typeof project === 'string' && compared.get(store.db)?.get(project)?.at === undefined && store.getProject(project)) await compareInTurns(store, project);
}
async function inTurns(store, project, mostMs) {
  const films = compared.get(store.db) ?? new Map();
  compared.set(store.db, films);
  const before = films.get(project) ?? { marks: new Map(), links: pairs() };
  const [at, also] = [store.head().id, prints(store, project)];
  if (before.at !== undefined && before.also === also && !toldAnew(store, project, before.at)) return;
  const steps = linkSteps(store, project, videosOf(store, project, { out: clipsOut(store.db, project).size > 0 }), null, before);
  let t = performance.now();
  while (!steps.next().done) if (performance.now() - t > mostMs) { await new Promise((go) => { setImmediate(go); }); t = performance.now(); }
  if (compared.get(store.db) === films) films.set(project, Object.assign(before, { at, also }));
}

export function copyIndexOf(store, project) {
  return buildCopyIndex(store, project);
}

// For a file that is out of the film with its folder, the file of the same clip that is left. Every other
// id as it is: so a version that names the one shows the other, at the same times, which are a picture or
// two apart at most.
export function standsIn(store, project) {
  const gone = clipsOut(store.db, project);
  if (!gone.size) return (id) => id;
  const { canonicalOf } = copyIndexOf(store, project);
  return (id) => (gone.has(id) ? canonicalOf.get(id) ?? id : id);
}

// What the read of one clip says of its being a copy: which clip it is another file of, and how much
// later it shows the same. null for a clip that is none, or when the other is held
// or out of the film.
export function copyOf(store, project, asset) {
  const link = store.listObservations({ project, asset, name: 'copy.of', full: true })[0]?.value;
  if (!link?.of || store.heldOf(link.of) === true || !store.inProject(project, link.of)) return null;
  const off = link.offset_s ?? 0;
  return {
    of: link.of, offset_s: off,
    line: `Another file of the recording in ${link.of}. What was found there stands here too, ${off ? `${Math.abs(off)} s ${off > 0 ? 'later' : 'earlier'}` : 'at the same times'}, and a use of one counts as a use of both.`,
  };
}

export function parseCopiesQuery(q) {
  onlyTakes(q, 'copies');
  const asset = q.get('asset') ? String(q.get('asset')).trim() : null;
  if (asset && !/^a[0-9a-f]{16}$/.test(asset)) throw new Refusal({ field: 'asset', fix: 'asset is an asset id like a0123456789abcdef.' });
  return { asset };
}

export function projectCopies(store, project, opts = {}, reader = OWNER_READER) {
  checkProjectId(project, 'project');
  const isOwner = !!reader.owner;
  const scope = !isOwner && typeof reader.lane === 'string' ? scopeOf(store, reader.lane) : null;
  if (scope && scope.project !== project) {
    throw new Refusal({ field: 'project', fix: `your work is in project ${scope.project}: read copies inside that project.` }, 403);
  }
  store.needProject(project);

  const idx = buildCopyIndex(store, project);
  let groups = idx.groups;
  if (!isOwner) {
    groups = groups.map((g) => {
      const visible = g.copies.filter((c) => store.heldOf(c.asset) !== true);
      if (visible.length < 2) return null;
      const pref = visible[0];
      return { ...g, canonical: pref.asset, preferred: { asset: pref.asset, width: pref.width, height: pref.height, duration_s: pref.duration_s, bytes: pref.bytes }, count: visible.length, copies: visible };
    }).filter(Boolean);
  }
  if (opts.asset) {
    groups = groups.filter((g) => g.copies.some((c) => c.asset === opts.asset));
  }

  return {
    project,
    group_count: groups.length,
    linked_asset_count: groups.reduce((s, g) => s + g.count, 0),
    groups,
    line: `${groups.length} linked copy group${groups.length === 1 ? '' : 's'} covering ${groups.reduce((s, g) => s + g.count, 0)} assets in ${project}.`,
  };
}

export function createCopiesViews({ store }) {
  return {
    route(p, q) {
      if (p !== '/api/board/copies') return undefined;
      const project = q.get('project');
      checkProjectId(project, 'project');
      return projectCopies(store, project, parseCopiesQuery(q), OWNER_READER);
    },
  };
}
