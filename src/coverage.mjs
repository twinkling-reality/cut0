// Per-layer footage coverage audit for a project: verifies every footage video across every
// analysis layer (meta, vision, faces, faces-reid, speech, sound, motion, loudness, prints,
// segment, vlm cloud/local, visual-embed), broken down by source: what each file says about
// itself (the camera make and model in its metadata, its video codec, its container from the file
// name's extension, interlaced or not). Nothing about one camera or one naming scheme is assumed.
//
//   GET /api/board/coverage?project=<id>[&prefix=<file name start>&source=<key>&missing_only=true]   owner board read
//   read("cut0://coverage/<project>[?prefix=&source=&missing_only=true]")                            agent door read
import path from 'node:path';
import { Refusal, checkProjectId } from './refusal.mjs';
import { onlyTakes } from './addresses.mjs';
import { scopeOf } from './scene-work.mjs';
import { forgettable, found, keptEvents } from './newest.mjs';

const OWNER_READER = Object.freeze({ owner: true, seen: () => true, shown: () => true });

export const COVERAGE_LAYERS = Object.freeze([
  'meta', 'vision', 'faces', 'faces_reid', 'speech', 'sound',
  'motion', 'loudness', 'prints', 'segment', 'vlm', 'vlm_cloud', 'vlm_local', 'visual_embed', 'moments',
]);

// Core labelling layers required for a video to count as "fully labelled".
const CORE_LABEL_LAYERS = ['vision', 'faces', 'sound', 'motion', 'segment', 'vlm'];

const OBS_TO_LAYER = Object.freeze({
  'meta.camera': 'meta',
  'meta.taken': 'meta',
  'vision.frames': 'vision',
  'vision.labels': 'vision',
  'vision.faces': 'faces',
  'vision.faces_reid': 'faces_reid',
  'speech.text': 'speech',
  'speech.turn': 'speech',
  'speech.voice': 'speech',
  'speech.also': 'speech',
  'sound.windows': 'sound',
  'sound.labels': 'sound',
  'motion.ydif': 'motion',
  'loudness.momentary': 'loudness',
  'loudness.summary': 'loudness',
  'frame.prints': 'prints',
  'segment.moment': 'segment',
  'vlm.shot': 'vlm',
  'clip.motion': 'moments',
});

// What is read by hearing: of a clip with no sound there is nothing to wait for.
const HEARD_LAYERS = ['sound', 'speech', 'loudness'];

const coverageCache = forgettable();

function watermarkOf(store, project) {
  const head = store.head?.()?.hash ?? '0';
  let ve = 0;
  try {
    ve = store.db.prepare('SELECT COUNT(*) AS c FROM visual_embeddings WHERE project = ?').get(project)?.c ?? 0;
  } catch { /* older schema without visual_embeddings */ }
  return `${head}:${ve}`;
}

export function parseCoverageQuery(q) {
  onlyTakes(q, 'coverage');
  const prefix = q.get('prefix') ? String(q.get('prefix')).trim() : null;
  const source = q.get('source') ? String(q.get('source')).trim() : null;
  const layer = q.get('layer') ? String(q.get('layer')).trim() : null;
  if (layer && !COVERAGE_LAYERS.includes(layer)) {
    throw new Refusal({ field: 'layer', fix: `layer must be one of ${COVERAGE_LAYERS.join(', ')}.` });
  }
  const rawMiss = q.get('missing_only');
  const missingOnly = rawMiss === 'true' || rawMiss === '1';
  return { prefix, source, layer, missingOnly };
}

// The source of a video as its own file says: camera make and model (meta.camera), codec,
// container (the file name's extension) and whether it is interlaced. `key` is one readable line
// that groups files from the same kind of source; the parts are kept apart for an agent.
export function sourceOfVideo(asset, camera, container) {
  const cam = [camera?.make, camera?.model].map((x) => String(x ?? '').trim()).filter(Boolean).join(' ') || null;
  const codec = asset?.codec ? String(asset.codec) : null;
  const interlaced = !!(asset?.plan?.interlaced || (asset?.field_order && !['progressive', 'unknown'].includes(asset.field_order)));
  const cont = container ? String(container).toLowerCase() : null;
  const key = [cam ?? 'no camera named', codec ?? 'unknown codec', cont ? `.${cont}` : 'no extension', ...(interlaced ? ['interlaced'] : [])].join(', ');
  return { key, camera: cam, codec, container: cont, interlaced };
}

// Every path a file of the project was ever found at, in the order of the events.
const pathsEver = keptEvents('the paths of the files', "SELECT about_asset AS asset, json_extract(payload, '$.path') AS p FROM events WHERE id > ? AND project = ? AND kind = 'asset-path' AND about_asset IS NOT NULL ORDER BY id");

function buildCoverageSnapshot(store, project) {
  const db = store.db;
  const wm = watermarkOf(store, project);
  let byProj = coverageCache.get(store);
  if (!byProj) { byProj = new Map(); coverageCache.set(store, byProj); }
  const cached = byProj.get(project);
  if (cached && cached.wm === wm) return cached.data;

  const allAssets = store.listAssets(project);
  const firstPath = store.assetFirstPaths(project);

  // Collect all basenames per asset (for the general prefix filter and the container, never
  // leaking raw paths).
  const stemRows = pathsEver(store, project);
  const stemsByAsset = new Map();
  const extByAsset = new Map();
  for (const r of stemRows) {
    if (!r.p) continue;
    const base = path.basename(String(r.p));
    const parsed = path.parse(base);
    let s = stemsByAsset.get(r.asset);
    if (!s) { s = new Set(); stemsByAsset.set(r.asset, s); }
    if (parsed.name) s.add(parsed.name);
    if (parsed.ext && !extByAsset.has(r.asset)) extByAsset.set(r.asset, parsed.ext.slice(1));
  }
  const cameraByAsset = new Map();
  for (const r of db.prepare("SELECT asset, value FROM observations WHERE project = ? AND asset IS NOT NULL AND name = 'meta.camera' ORDER BY event DESC").all(project)) {
    if (cameraByAsset.has(r.asset)) continue;
    try { cameraByAsset.set(r.asset, JSON.parse(r.value)); } catch { /* ignore */ }
  }

  const videos = [];
  let fcpStubCount = 0;
  let boardVideoCount = 0;
  let photoCount = 0;
  let audioCount = 0;

  for (const a of allAssets) {
    if (a.type === 'image') { photoCount++; continue; }
    if (a.type === 'audio') { audioCount++; continue; }
    if (a.type !== 'video') continue;
    const fp = firstPath.get(a.id) ?? '';
    if (a.source === 'fcp-library' || fp.startsWith('fcp://')) { fcpStubCount++; continue; }
    if (a.source === 'board') { boardVideoCount++; continue; }
    const stems = [...(stemsByAsset.get(a.id) ?? [])];
    if (a.name) {
      const st = path.parse(path.basename(String(a.name))).name;
      if (st && !stems.includes(st)) stems.push(st);
    }
    const ext = extByAsset.get(a.id) ?? (a.name ? path.extname(String(a.name)).slice(1) : '') ?? '';
    const source = sourceOfVideo(a, cameraByAsset.get(a.id), ext || null);
    const hasMeta = Number.isFinite(Number(a.duration)) && Number(a.duration) > 0;
    videos.push({
      id: a.id,
      stems,
      source,
      duration_s: Number(a.duration) || 0,
      has_meta: hasMeta,
      has_audio: Boolean(a.audio || a.sound),
      layers: new Set(hasMeta ? ['meta'] : []),
      // The layers that were read of it and found nothing, or that it has nothing for.
      nothing: new Set(hasMeta && !a.audio && !a.sound ? HEARD_LAYERS : []),
    });
  }

  const byId = new Map(videos.map((v) => [v.id, v]));

  for (const [asset, names] of found(store, project).names) {
    const v = byId.get(asset);
    if (!v) continue;
    for (const name of names) if (OBS_TO_LAYER[name]) v.layers.add(OBS_TO_LAYER[name]);
  }

  // A clip was listened to for words where its sound has no speech in it, or where it was written down and no line came
  // of it. Nothing is stored of the words then, so it is told by the reading itself.
  const quiet = new Map(db.prepare("SELECT asset, json_array_length(value, '$.spans') AS n FROM observations WHERE project = ? AND asset IS NOT NULL AND name = 'sound.speech' ORDER BY event").all(project).map((r) => [r.asset, r.n === 0]));
  const written = db.prepare("SELECT DISTINCT asset FROM runs WHERE project = ? AND asset IS NOT NULL AND extractor = 'cut0.speech'").all(project).map((r) => r.asset);
  for (const id of [...[...quiet].filter(([, none]) => none).map(([id]) => id), ...written]) byId.get(id)?.nothing.add('speech');
  for (const v of videos) for (const l of v.nothing) if (v.layers.has(l)) v.nothing.delete(l); else v.layers.add(l);

  // Distinguish VLM cloud vs local via events actor_tool.
  const vlmRows = db.prepare(`
    SELECT DISTINCT o.asset, e.actor_tool
    FROM observations o JOIN events e ON e.id = o.event
    WHERE o.project = ? AND o.name = 'vlm.shot' AND o.asset IS NOT NULL
  `).all(project);
  for (const r of vlmRows) {
    const v = byId.get(r.asset);
    if (!v) continue;
    v.layers.add('vlm');
    const tool = String(r.actor_tool ?? '').toLowerCase();
    if (tool.includes('anthropic') || tool.includes('claude')) v.layers.add('vlm_cloud');
    else v.layers.add('vlm_local');
  }

  // Visual embeddings coverage.
  try {
    const veRows = db.prepare('SELECT DISTINCT asset FROM visual_embeddings WHERE project = ?').all(project);
    for (const r of veRows) {
      const v = byId.get(r.asset);
      if (v) v.layers.add('visual_embed');
    }
  } catch { /* table absent in legacy DB */ }

  const snapshot = {
    videos,
    counts: {
      total_videos: videos.length,
      sources: new Set(videos.map((v) => v.source.key)).size,
      fcp_stubs: fcpStubCount,
      board_videos: boardVideoCount,
      photos: photoCount,
      audio: audioCount,
    },
  };
  byProj.set(project, { wm, data: snapshot });
  return snapshot;
}

// Whether the words are all there, so that nobody waits for more of them.
function wordsLine({ covered, total, nothing_found: none = 0 }, project) {
  const has = `${covered - none} ${covered - none === 1 ? 'has' : 'have'} words${none ? ` and ${none} ${none === 1 ? 'has' : 'have'} none` : ''}`;
  return covered === total ? `Listened to every video for spoken words: ${has}.` : `Listened to ${covered} of ${total} videos for spoken words${covered ? `: ${has}` : ''}. Not to the rest yet, or it could not be read: the line of cut0://speech/${project} says how many of each, and why.`;
}

export function projectCoverage(store, project, opts = {}, reader = OWNER_READER) {
  checkProjectId(project, 'project');
  const isOwner = !!reader.owner;
  const scope = !isOwner && typeof reader.lane === 'string' ? scopeOf(store, reader.lane) : null;
  if (scope && scope.project !== project) {
    throw new Refusal({ field: 'project', fix: `your work is in project ${scope.project}: read coverage inside that project.` }, 403);
  }
  store.needProject(project);

  const snap = buildCoverageSnapshot(store, project);
  const { prefix = null, source = null, layer = null, missingOnly = false } = opts;
  const isUnfilteredOwner = isOwner && !prefix && !source && !layer && !missingOnly;
  if (isUnfilteredOwner && snap.ownerDefault) return snap.ownerDefault;

  let pool = snap.videos;
  if (!isOwner) {
    pool = pool.filter((v) => store.heldOf(v.id) !== true);
  }
  if (prefix) {
    const up = prefix.toUpperCase();
    pool = pool.filter((v) => v.stems.some((s) => s.toUpperCase().startsWith(up)));
  }
  if (source) pool = pool.filter((v) => v.source.key === source);

  // Single-pass aggregation across all 14 layers and sources (avoids 42 full-pool filter scans).
  const total = pool.length;
  const covCount = Object.fromEntries(COVERAGE_LAYERS.map((l) => [l, 0]));
  const nothingCount = Object.fromEntries(COVERAGE_LAYERS.map((l) => [l, 0]));
  const missingSample = Object.fromEntries(COVERAGE_LAYERS.map((l) => [l, []]));
  const groups = new Map();
  let fullyLabelled = 0;
  const assetsOut = missingOnly || layer ? [] : undefined;

  for (const v of pool) {
    const isFull = CORE_LABEL_LAYERS.every((l) => v.layers.has(l));
    if (isFull) fullyLabelled++;
    let g = groups.get(v.source.key);
    if (!g) {
      g = { ...v.source, videos: 0, fully_labelled: 0, layers: Object.fromEntries(COVERAGE_LAYERS.map((l) => [l, 0])) };
      groups.set(v.source.key, g);
    }
    g.videos++;
    if (isFull) g.fully_labelled++;
    for (const l of COVERAGE_LAYERS) {
      if (v.layers.has(l)) {
        covCount[l]++;
        g.layers[l]++;
      } else if ((!layer || layer === l) && missingSample[l].length < 100) {
        missingSample[l].push(v.id);
      }
      if (v.nothing.has(l)) nothingCount[l]++;
    }
    if (assetsOut && assetsOut.length < 200 && (layer ? !v.layers.has(layer) : !isFull)) {
      assetsOut.push({
        asset: v.id,
        source: v.source.key,
        duration_s: Math.round(v.duration_s * 100) / 100,
        missing: COVERAGE_LAYERS.filter((l) => !v.layers.has(l)),
      });
    }
  }

  const layers = {};
  const missingByLayer = {};
  for (const l of COVERAGE_LAYERS) {
    const cov = covCount[l];
    const nothing = nothingCount[l];
    layers[l] = {
      covered: cov,
      // Of those that are covered: read, and nothing was found.
      ...(nothing ? { nothing_found: nothing } : {}),
      total,
      missing: total - cov,
      pct: total ? Math.round((cov / total) * 1000) / 10 : 100,
    };
    if (!layer || layer === l) {
      missingByLayer[l] = missingSample[l];
    }
  }
  const bySource = [...groups.values()].sort((a, b) => b.videos - a.videos || a.key.localeCompare(b.key));

  const out = {
    project,
    ...snap.counts,
    filtered_videos: total,
    fully_labelled_videos: fullyLabelled,
    core_layers: CORE_LABEL_LAYERS,
    layers,
    by_source: bySource,
    missing_by_layer: missingByLayer,
    ...(assetsOut ? { missing_assets: assetsOut } : {}),
    line: `Coverage for ${project}: ${fullyLabelled}/${total} videos fully labelled (${bySource.length} ${bySource.length === 1 ? 'source' : 'sources'}, VLM ${layers.vlm.covered}/${total}, segment ${layers.segment.covered}/${total}, faces_reid ${layers.faces_reid.covered}/${total}).${total ? ` ${wordsLine(layers.speech, project)}` : ''}`,
  };
  if (isUnfilteredOwner) snap.ownerDefault = out;
  return out;
}

export function createCoverageViews({ store }) {
  return {
    route(p, q) {
      if (p !== '/api/board/coverage') return undefined;
      const project = q.get('project');
      checkProjectId(project, 'project');
      return projectCoverage(store, project, parseCoverageQuery(q), OWNER_READER);
    },
  };
}
