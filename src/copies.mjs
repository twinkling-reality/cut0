// Linked duplicate & lower-resolution copy detection across project assets.
// Links exact byte-hash duplicates and transcoded/re-encoded copies (e.g. 1080p .mov vs 720p .mp4
//
//   GET /api/board/copies?project=<id>[&asset=<aid>]   owner board read
//   read("cut0://copies/<project>[?asset=<aid>]")      agent door read
import { Refusal, checkProjectId } from './refusal.mjs';
import { onlyTakes } from './addresses.mjs';
import { scopeOf } from './scene-work.mjs';
import { kept } from './newest.mjs';

const OWNER_READER = Object.freeze({ owner: true, seen: () => true, shown: () => true });

// Made again after each event that says something about a file, its loudness or its movement, which is what
// copies are told by, and when pictures were made ready for the search. Anything else leaves it as it is.
const buildCopyIndex = kept(
  'which clips are copies',
  readCopyIndex,
  (store, project, was, since) => (store.db.prepare(`SELECT 1 FROM events WHERE id > ? AND (kind IN ('asset', 'asset-path', 'asset-media', 'asset-hash')
    OR (kind = 'observation' AND project = ? AND json_extract(payload, '$.name') IN ('loudness.momentary', 'motion.ydif'))) LIMIT 1`).get(since, project) ? null : was),
  { also: prints },
);

function prints(store, project) {
  let ve = 0;
  try {
    ve = store.db.prepare('SELECT COUNT(*) AS c FROM visual_embeddings WHERE project = ?').get(project)?.c ?? 0;
  } catch { /* optional */ }
  return ve;
}

function f16ToF32(u16) {
  const sign = (u16 & 0x8000) ? -1 : 1;
  const exp = (u16 >>> 10) & 0x1f;
  const frac = u16 & 0x03ff;
  if (exp === 0) return sign * Math.pow(2, -14) * (frac / 1024);
  if (exp === 31) return frac ? NaN : sign * Infinity;
  return sign * Math.pow(2, exp - 15) * (1 + frac / 1024);
}

function decodeF16Unit(buf) {
  if (!buf || buf.byteLength < 2) return null;
  const n = buf.byteLength >> 1;
  const out = new Float32Array(n);
  let sumSq = 0;
  for (let i = 0; i < n; i++) {
    const v = f16ToF32(buf[i * 2] | (buf[i * 2 + 1] << 8));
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

function loadSampledEmbeddings(db, project, candidateIds) {
  const map = new Map();
  if (!candidateIds.size) return map;
  let rows = [];
  try {
    const ids = [...candidateIds];
    const placeholders = ids.map(() => '?').join(',');
    rows = db.prepare(`SELECT asset, t, vec FROM visual_embeddings WHERE project = ? AND asset IN (${placeholders}) ORDER BY asset, t`).all(project, ...ids);
  } catch {
    return map;
  }
  const byAsset = new Map();
  for (const r of rows) {
    let arr = byAsset.get(r.asset);
    if (!arr) { arr = []; byAsset.set(r.asset, arr); }
    arr.push(r.vec);
  }
  for (const [aid, bufs] of byAsset) {
    const n = bufs.length;
    const want = Math.min(5, n);
    const picked = [];
    for (let k = 0; k < want; k++) {
      const idx = want === 1 ? 0 : Math.round((k * (n - 1)) / (want - 1));
      const v = decodeF16Unit(bufs[idx]);
      if (v) picked.push(v);
    }
    if (picked.length) map.set(aid, picked);
  }
  return map;
}

function spread(list) {
  const s = [...list].sort((x, y) => x - y);
  return s[Math.floor(s.length * 0.9)] - s[Math.floor(s.length * 0.1)];
}

const SLOT = 0.2; // seconds
function slots(value, duration) {
  const n = Math.max(1, Math.round(duration / SLOT));
  const sum = new Float64Array(n);
  const count = new Uint32Array(n);
  for (let i = 1; i < value.values.length; i++) {
    const t = Number(value.times?.[i]);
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
function movesAlike(a = [], b = []) {
  const both = a.map((v, k) => [v, b[k] ?? null]).filter(([x, y]) => x !== null && y !== null);
  const [x, y] = [both.map((p) => p[0]), both.map((p) => p[1])];
  const alike = pearson(x, y);
  if (alike === null || alike < MOVES || spread(x) < MOVES_ENOUGH || spread(y) < MOVES_ENOUGH) return 0;
  const [p, q] = [level(x), level(y)];
  if (turns(p) < MOVES_OFTEN || turns(q) < MOVES_OFTEN) return 0;
  const off = p.map((v, k) => Math.abs(v - q[k]));
  const long = Math.round(1 / SLOT);
  for (let k = 0; k + long <= off.length; k++) if (off.slice(k, k + long).reduce((sum, v) => sum + v, 0) / long > PARTS) return 0;
  return alike;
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

function loadContours(db, project, obsName, candidateIds, durations) {
  const map = new Map();
  if (!candidateIds.size) return map;
  const ids = [...candidateIds];
  const placeholders = ids.map(() => '?').join(',');
  const rows = db.prepare(`
    SELECT asset, value FROM observations
    WHERE project = ? AND name = ? AND asset IN (${placeholders})
    ORDER BY event DESC
  `).all(project, obsName, ...ids);
  for (const r of rows) {
    if (map.has(r.asset)) continue;
    try {
      const v = JSON.parse(r.value);
      const raw = Array.isArray(v?.values) ? v.values : null;
      if (!raw || raw.length < 10) continue;
      if (obsName === 'motion.ydif') { map.set(r.asset, slots(v, durations.get(r.asset))); continue; }
      const arr = new Float32Array(raw.length);
      for (let i = 0; i < raw.length; i++) {
        const x = Number(raw[i]);
        arr[i] = Number.isFinite(x) && x > -120 ? x : -70;
      }
      map.set(r.asset, arr);
    } catch { /* ignore */ }
  }
  return map;
}

function readCopyIndex(store, project) {
  const db = store.db;
  const firstPath = store.assetFirstPaths(project);
  const videos = store.listAssets(project).filter((a) => {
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
  const seenPair = new Set();
  for (const g of byHash.values()) {
    for (let i = 0; i < g.length; i++) {
      for (let j = i + 1; j < g.length; j++) {
        const k = g[i].id < g[j].id ? `${g[i].id}\0${g[j].id}` : `${g[j].id}\0${g[i].id}`;
        seenPair.add(k);
        confirmedEdges.push({ a: g[i].id, b: g[j].id, similarity: 1, method: 'sha256' });
      }
    }
  }

  // Duration + display aspect ratio pre-filter (tight <= 0.15s or 0.5% duration diff).
  const byDur = videos.filter((v) => v.duration > 0.25).sort((x, y) => x.duration - y.duration);
  for (let i = 0; i < byDur.length; i++) {
    const a = byDur[i];
    for (let j = i + 1; j < byDur.length; j++) {
      const b = byDur[j];
      const tol = Math.min(0.25, Math.max(0.10, 0.005 * a.duration));
      if (b.duration - a.duration > tol) break;
      if (a.w > 0 && a.h > 0 && b.w > 0 && b.h > 0) {
        const ra = a.w / a.h;
        const rb = b.w / b.h;
        if (Math.abs(ra - rb) / Math.max(ra, rb) > 0.12) continue;
      }
      const k = a.id < b.id ? `${a.id}\0${b.id}` : `${b.id}\0${a.id}`;
      if (seenPair.has(k)) continue;
      pairCandidates.push([a, b]);
      needFeatureIds.add(a.id);
      needFeatureIds.add(b.id);
    }
  }

  // Step 2: load loudness, motion, and visual embeddings ONLY for duration-matched candidates!
  if (pairCandidates.length) {
    const loudMap = loadContours(db, project, 'loudness.momentary', needFeatureIds);
    const motionMap = loadContours(db, project, 'motion.ydif', needFeatureIds, new Map(videos.map((v) => [v.id, v.duration])));
    const embMap = loadSampledEmbeddings(db, project, needFeatureIds);

    for (const [a, b] of pairCandidates) {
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
      confirmedEdges.push({
        a: a.id, b: b.id, similarity: Math.round((by.reduce((x, v) => x + v, 0) / by.length) * 10000) / 10000,
        method: [sounds !== null && 'audio', vCos !== null && 'visual', 'motion'].filter(Boolean).join('+'),
      });
    }
  }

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

  for (const members of sortedClusters) {
    if (members.length < 2) continue;
    const canonical = members[0];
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

  return {
    groups,
    canonicalOf,
    siblingsOf,
    groupOf,
    group_count: groups.length,
    linked_asset_count: canonicalOf.size,
  };
}

export function copyIndexOf(store, project) {
  return buildCopyIndex(store, project);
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
