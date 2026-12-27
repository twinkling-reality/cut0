// Storage compatibility and measured comparison on made-up data:
// - A pre-change DB (4 KB pages, float16 visual embeddings) opens cleanly with no loss,
//   keeps its 4 KB page size, passes chain and view verification, and accepts new int8 rows.
// - A new DB keeps 4 KB pages and stores int8 embeddings with near-identical search ranking
//   and cosine scores compared with float16 and exact Float32 ground truth.
// - copyIndexOf (including photo groups) matches between the float16 DB and the int8 DB.
// - 720p proxy size stays opt-in (default is 1080p) and cuts proxy size substantially.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openStore, DAEMON, extractorActor } from '../src/store.mjs';
import {
  SIGLIP2_DIM,
  SIGLIP2_MODEL,
  encodeFloat32ToFloat16Buf,
  encodeFloat32ToInt8Buf,
  decodeEmbeddingBufInto,
  upsertVisualEmbeddings,
  visualEmbeddingStats,
  searchVisualEmbeddings,
} from '../src/visual-search.mjs';
import { copyIndexOf } from '../src/copies.mjs';
import { inspect, makeProxy, proxyRate } from '../src/media.mjs';
import { validateSetting } from '../src/records.mjs';

const OWNER_READER = Object.freeze({ owner: true, seen: () => true, speechSeen: () => true, shown: () => true });

function makeRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

function normalize(v) {
  let sum2 = 0;
  for (let i = 0; i < v.length; i++) sum2 += v[i] * v[i];
  const inv = 1 / Math.sqrt(sum2);
  for (let i = 0; i < v.length; i++) v[i] *= inv;
  return v;
}

function randomUnit(rand, dim = SIGLIP2_DIM) {
  const v = new Float32Array(dim);
  for (let i = 0; i < dim; i++) v[i] = rand() * 2 - 1;
  return normalize(v);
}

function perturbUnit(base, rand, noise) {
  const v = new Float32Array(base.length);
  for (let i = 0; i < base.length; i++) v[i] = base[i] + (rand() * 2 - 1) * noise;
  return normalize(v);
}

function dot(a, b) {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}

function wave(n, seed, base, amp) {
  return Array.from({ length: n }, (_, i) => base + amp * (Math.sin(i * (0.19 + seed * 0.03) + seed) + Math.sin(i * (0.07 + seed * 0.011) + seed * 2)));
}

function topKKeys(scores, k) {
  return [...scores]
    .sort((a, b) => b.score - a.score || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
    .slice(0, k)
    .map((x) => x.key);
}

function recallAt(truth, got, k) {
  const tSet = new Set(truth.slice(0, k));
  let hit = 0;
  for (const x of got.slice(0, k)) if (tSet.has(x)) hit++;
  return hit / Math.min(k, truth.length);
}

function buildDataset() {
  const rand = makeRng(20261227);
  const clusters = Array.from({ length: 12 }, () => randomUnit(rand));
  const videos = [];
  const photos = [];
  const vectors = [];

  for (let i = 0; i < 80; i++) {
    const id = `a${(0x1000 + i).toString(16).padStart(16, '0')}`;
    // Video 79 mirrors video 0 (same wave + near-identical embeddings) to exercise video copy grouping.
    const dupOf = i === 79 ? 0 : i === 78 ? 1 : null;
    const baseSeed = dupOf ?? i;
    const duration = 8 + (baseSeed % 4) * 2;
    const width = dupOf !== null ? 1280 : 1920;
    const height = dupOf !== null ? 720 : 1080;
    const cluster = clusters[baseSeed % clusters.length];
    videos.push({ id, baseSeed, duration, width, height, dupOf, cluster });
    for (let f = 0; f < 5; f++) {
      const t = f * 1.5;
      const vec = dupOf !== null
        ? perturbUnit(vectors[dupOf * 5 + f].vec, rand, 0.008)
        : perturbUnit(cluster, rand, 0.18);
      vectors.push({ asset: id, t, vec, kind: 'video', key: `${id}@${t}` });
    }
  }

  for (let i = 0; i < 10; i++) {
    const id = `a${(0x2000 + i).toString(16).padStart(16, '0')}`;
    // Photo 9 is a burst near-duplicate of photo 0.
    const dupOf = i === 9 ? 0 : null;
    const cluster = clusters[(i === 9 ? 0 : i) % clusters.length];
    const taken = new Date(Date.UTC(2026, 5, 10, 12, 0, i === 9 ? 2 : i * 60)).toISOString();
    photos.push({ id, taken, dupOf });
    const vec = dupOf !== null
      ? perturbUnit(vectors[80 * 5 + dupOf].vec, rand, 0.01)
      : perturbUnit(cluster, rand, 0.15);
    vectors.push({ asset: id, t: 0, vec, kind: 'image', key: `${id}@0` });
  }

  const queries = [];
  for (let q = 0; q < 50; q++) {
    const target = vectors[Math.floor(rand() * vectors.length)];
    queries.push({ id: q, vec: perturbUnit(target.vec, rand, 0.06) });
  }

  const extraVideos = [];
  const extraVectors = [];
  for (let i = 0; i < 20; i++) {
    const id = `a${(0x3000 + i).toString(16).padStart(16, '0')}`;
    const cluster = randomUnit(rand);
    extraVideos.push({ id, duration: 10, width: 1920, height: 1080 });
    for (let f = 0; f < 5; f++) {
      const t = f * 1.5;
      extraVectors.push({ asset: id, t, vec: perturbUnit(cluster, rand, 0.05), key: `${id}@${t}` });
    }
  }

  return { videos, photos, vectors, queries, extraVideos, extraVectors };
}

function seedCommon(store, dir, ds) {
  const probe = extractorActor('probe', 'ffprobe', 'test');
  const motion = extractorActor('motion', 'ffmpeg signalstats', 'test');
  const loud = extractorActor('loudness', 'ffmpeg ebur128', 'test');
  const vision = extractorActor('vision', 'Vision', 'test');
  const agent = { actor: 'lead', type: 'agent' };

  store.createProject(DAEMON, { id: 'compat', title: 'Storage Compat' });
  for (const v of ds.videos) {
    store.recordAsset(probe, 'compat', {
      id: v.id, path: path.join(dir, `${v.id}.mp4`), type: 'video',
      probe: { duration: v.duration, width: v.width, height: v.height, rate: '30', bytes: v.width * 2000 },
    });
    const runM = store.startRun(motion, 'compat', { asset: v.id });
    const mLen = v.duration * 30;
    store.observe(runM, [{ name: 'motion.ydif', value: { times: Array.from({ length: mLen }, (_, i) => i / 30), values: wave(mLen, v.baseSeed, 6, 2) } }]);
    const runL = store.startRun(loud, 'compat', { asset: v.id });
    const lLen = v.duration * 20;
    store.observe(runL, [{ name: 'loudness.momentary', value: { t0: 0.4, step: 0.05, values: wave(lLen, v.baseSeed, -22, 5) } }]);
    const runV = store.startRun(vision, 'compat', { asset: v.id });
    store.observe(runV, [{ name: 'vision.frames', value: { frames: [{ t: 0.5, labels: [{ label: 'outdoor', score: 0.8 }] }] } }]);
  }
  for (const p of ds.photos) {
    store.recordAsset(probe, 'compat', {
      id: p.id, path: path.join(dir, `${p.id}.jpg`), type: 'image',
      probe: { width: 1920, height: 1080, taken: p.taken, bytes: 250000 },
    });
  }
  store.propose(agent, 'compat', [
    { subject: { asset: ds.videos[0].id, in: 0, out: 2 }, predicate: 'note.tag', value: 'opening', confidence: 0.9 },
    { subject: { asset: ds.videos[1].id, in: 1, out: 3 }, predicate: 'note.tag', value: 'middle', confidence: 0.8 },
  ]);
  const hb = store.ownerBegin([
    { op: 'words', project: 'compat', text: 'Keep the opening calm.' },
    { op: 'hold', asset: ds.videos[5].id, hold: [[0, 1.5]] },
  ]);
  store.ownerFinish(hb);
}

function rowCounts(store) {
  const count = (table) => Number(store.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n);
  return {
    events: count('events'),
    assets: count('assets'),
    observations: count('observations'),
    claims: count('claims'),
    visual_embeddings: count('visual_embeddings'),
  };
}

function allScoresFromStore(store, qVec) {
  const res = searchVisualEmbeddings(store, 'compat', qVec, { reader: OWNER_READER, limit: 1000 });
  return res.topFrames.map((f) => ({ key: `${f.asset}@${f.t}`, score: f.score }));
}

function compareRankings(ds, oldStore, newStore) {
  let r1OldVsF32 = 0; let r5OldVsF32 = 0; let r10OldVsF32 = 0;
  let r1NewVsF32 = 0; let r5NewVsF32 = 0; let r10NewVsF32 = 0;
  let r1NewVsOld = 0; let r5NewVsOld = 0; let r10NewVsOld = 0;
  let sumDiffF16 = 0; let maxDiffF16 = 0;
  let sumDiffF32 = 0; let maxDiffF32 = 0;
  let pairs = 0;

  for (const q of ds.queries) {
    const f32Scores = ds.vectors.map((row) => ({ key: row.key, score: dot(q.vec, row.vec) }));
    const oldScores = allScoresFromStore(oldStore, q.vec);
    const newScores = allScoresFromStore(newStore, q.vec);

    assert.equal(oldScores.length, ds.vectors.length);
    assert.equal(newScores.length, ds.vectors.length);

    const tF32 = topKKeys(f32Scores, 10);
    const tOld = topKKeys(oldScores, 10);
    const tNew = topKKeys(newScores, 10);

    r1OldVsF32 += recallAt(tF32, tOld, 1);
    r5OldVsF32 += recallAt(tF32, tOld, 5);
    r10OldVsF32 += recallAt(tF32, tOld, 10);

    r1NewVsF32 += recallAt(tF32, tNew, 1);
    r5NewVsF32 += recallAt(tF32, tNew, 5);
    r10NewVsF32 += recallAt(tF32, tNew, 10);

    r1NewVsOld += recallAt(tOld, tNew, 1);
    r5NewVsOld += recallAt(tOld, tNew, 5);
    r10NewVsOld += recallAt(tOld, tNew, 10);

    const f32Map = new Map(f32Scores.map((x) => [x.key, x.score]));
    const oldMap = new Map(oldScores.map((x) => [x.key, x.score]));
    for (const x of newScores) {
      const df16 = Math.abs(x.score - oldMap.get(x.key));
      const df32 = Math.abs(x.score - f32Map.get(x.key));
      sumDiffF16 += df16;
      sumDiffF32 += df32;
      if (df16 > maxDiffF16) maxDiffF16 = df16;
      if (df32 > maxDiffF32) maxDiffF32 = df32;
      pairs++;
    }
  }

  const n = ds.queries.length;
  return {
    pairs,
    oldVsF32: { r1: r1OldVsF32 / n, r5: r5OldVsF32 / n, r10: r10OldVsF32 / n },
    newVsF32: { r1: r1NewVsF32 / n, r5: r5NewVsF32 / n, r10: r10NewVsF32 / n },
    newVsOld: { r1: r1NewVsOld / n, r5: r5NewVsOld / n, r10: r10NewVsOld / n },
    diffF16: { mean: sumDiffF16 / pairs, max: maxDiffF16 },
    diffF32: { mean: sumDiffF32 / pairs, max: maxDiffF32 },
  };
}

test('pre-change 4 KB float16 DB opens cleanly, matches new 4 KB int8 DB search, and mixes rows safely', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cut0-storage-compat-'));
  try {
    const ds = buildDataset();
    const oldDbPath = path.join(dir, 'old-4k-f16.db');
    const newDbPath = path.join(dir, 'new-4k-i8.db');

    // Simulate pre-95bce8d DB: 4 KB pages + WAL initialized before openStore.
    const raw = new DatabaseSync(oldDbPath);
    raw.exec('PRAGMA page_size = 4096; PRAGMA journal_mode = WAL;');
    raw.close();

    const oldSeed = openStore(oldDbPath);
    seedCommon(oldSeed, dir, ds);
    const insertOld = oldSeed.db.prepare(
      'INSERT OR REPLACE INTO main.visual_embeddings (project, asset, t, model, dim, vec, created) VALUES (?, ?, ?, ?, ?, ?, ?)',
    );
    const now = new Date().toISOString();
    oldSeed.atomic(() => {
      for (const row of ds.vectors) {
        insertOld.run('compat', row.asset, row.t, SIGLIP2_MODEL, SIGLIP2_DIM, encodeFloat32ToFloat16Buf(row.vec), now);
      }
    });
    const oldCountsBefore = rowCounts(oldSeed);
    oldSeed.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    oldSeed.close();

    // Create brand-new DB with current openStore (4 KB pages, int8 vectors).
    const newSeed = openStore(newDbPath);
    seedCommon(newSeed, dir, ds);
    for (const v of ds.videos) {
      upsertVisualEmbeddings(newSeed, 'compat', v.id, ds.vectors.filter((r) => r.asset === v.id));
    }
    for (const p of ds.photos) {
      upsertVisualEmbeddings(newSeed, 'compat', p.id, ds.vectors.filter((r) => r.asset === p.id));
    }
    newSeed.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    newSeed.close();

    const oldDbBytes = fs.statSync(oldDbPath).size;
    const newDbBytes = fs.statSync(newDbPath).size;

    // Reopen both with current openStore.
    const oldStore = openStore(oldDbPath);
    const newStore = openStore(newDbPath);
    try {
      const oldPageSize = oldStore.db.prepare('PRAGMA page_size').get().page_size;
      const newPageSize = newStore.db.prepare('PRAGMA page_size').get().page_size;
      assert.equal(oldPageSize, 4096, 'existing DB keeps its 4 KB page size');
      assert.equal(newPageSize, 4096, 'new DB uses 4 KB page size');
      assert.ok(newDbBytes < oldDbBytes, `expected 4 KB int8 DB (${newDbBytes}) < 4 KB float16 DB (${oldDbBytes})`);

      assert.equal(oldStore.verifyChain().ok, true);
      assert.equal(newStore.verifyChain().ok, true);
      assert.deepEqual(oldStore.rebuildViews().changed, []);
      assert.deepEqual(newStore.rebuildViews().changed, []);

      const oldCountsAfter = rowCounts(oldStore);
      const newCounts = rowCounts(newStore);
      assert.deepEqual(oldCountsAfter, oldCountsBefore, 'no rows lost reopening pre-change DB');
      assert.deepEqual(newCounts, oldCountsBefore, 'same row counts in old and new DB');
      assert.equal(oldCountsAfter.visual_embeddings, 410);

      const oldStats = visualEmbeddingStats(oldStore, 'compat');
      const newStats = visualEmbeddingStats(newStore, 'compat');
      assert.equal(oldStats.bytes, 410 * SIGLIP2_DIM * 2);
      assert.equal(newStats.bytes, 410 * (SIGLIP2_DIM + 4));

      const cmp = compareRankings(ds, oldStore, newStore);
      assert.equal(cmp.newVsF32.r1, 1.0, `expected int8 Recall@1 vs f32 = 1.0, got ${cmp.newVsF32.r1}`);
      assert.ok(cmp.newVsF32.r5 >= 0.98, `expected int8 Recall@5 vs f32 >= 0.98, got ${cmp.newVsF32.r5}`);
      assert.ok(cmp.newVsF32.r10 >= 0.98, `expected int8 Recall@10 vs f32 >= 0.98, got ${cmp.newVsF32.r10}`);
      assert.equal(cmp.newVsOld.r1, 1.0, `expected int8 Recall@1 vs f16 = 1.0, got ${cmp.newVsOld.r1}`);
      assert.ok(cmp.newVsOld.r5 >= 0.98, `expected int8 Recall@5 vs f16 >= 0.98, got ${cmp.newVsOld.r5}`);
      assert.ok(cmp.newVsOld.r10 >= 0.98, `expected int8 Recall@10 vs f16 >= 0.98, got ${cmp.newVsOld.r10}`);
      assert.ok(cmp.diffF16.mean < 0.002, `expected mean |int8 - f16| < 0.002, got ${cmp.diffF16.mean}`);
      assert.ok(cmp.diffF16.max < 0.015, `expected max |int8 - f16| < 0.015, got ${cmp.diffF16.max}`);
      assert.ok(cmp.diffF32.mean < 0.002, `expected mean |int8 - f32| < 0.002, got ${cmp.diffF32.mean}`);
      assert.ok(cmp.diffF32.max < 0.015, `expected max |int8 - f32| < 0.015, got ${cmp.diffF32.max}`);

      // Verify duplicate copy & photo grouping match between float16 DB and int8 DB.
      const oldCopies = copyIndexOf(oldStore, 'compat', true);
      const newCopies = copyIndexOf(newStore, 'compat', true);
      const normGroups = (gs) => gs.map((g) => g.copies.map((c) => c.asset).sort()).sort((a, b) => a[0].localeCompare(b[0]));
      assert.ok(newCopies.groups.length >= 2, `expected video duplicate groups >= 2, got ${newCopies.groups.length}`);
      assert.ok(newCopies.photoGroups.length >= 1, `expected photo duplicate groups >= 1, got ${newCopies.photoGroups.length}`);
      assert.deepEqual(normGroups(newCopies.groups), normGroups(oldCopies.groups), 'video duplicate groups match');
      assert.deepEqual(normGroups(newCopies.photoGroups), normGroups(oldCopies.photoGroups), 'photo duplicate groups match');

      // Verify decodeEmbeddingBufInto handles int8, float16, and float32 cleanly (used by film-shape-read).
      const sample = ds.vectors[0].vec;
      const out = new Float32Array(SIGLIP2_DIM);
      assert.equal(decodeEmbeddingBufInto(encodeFloat32ToInt8Buf(sample), out, 0, SIGLIP2_DIM), true);
      assert.equal(decodeEmbeddingBufInto(encodeFloat32ToFloat16Buf(sample), out, 0, SIGLIP2_DIM), true);

      // Append 20 new clips with int8 embeddings into the reopened 4 KB float16 DB (mixed table).
      const probe = extractorActor('probe', 'ffprobe', 'test');
      for (const v of ds.extraVideos) {
        oldStore.recordAsset(probe, 'compat', {
          id: v.id, path: path.join(dir, `${v.id}.mp4`), type: 'video',
          probe: { duration: v.duration, width: v.width, height: v.height, rate: '30', bytes: v.width * 2000 },
        });
        upsertVisualEmbeddings(oldStore, 'compat', v.id, ds.extraVectors.filter((r) => r.asset === v.id));
      }
      const mixedStats = visualEmbeddingStats(oldStore, 'compat');
      assert.equal(mixedStats.frames, 510);
      assert.equal(mixedStats.bytes, 410 * SIGLIP2_DIM * 2 + 100 * (SIGLIP2_DIM + 4));
      const oldHit = searchVisualEmbeddings(oldStore, 'compat', ds.vectors[0].vec, { reader: OWNER_READER, limit: 1 }).topFrames[0];
      const newHit = searchVisualEmbeddings(oldStore, 'compat', ds.extraVectors[0].vec, { reader: OWNER_READER, limit: 1 }).topFrames[0];
      assert.equal(oldHit.asset, ds.vectors[0].asset, 'mixed DB ranks legacy float16 clip #1');
      assert.equal(newHit.asset, ds.extraVectors[0].asset, 'mixed DB ranks new int8 clip #1');

      const dbSavePct = ((1 - newDbBytes / oldDbBytes) * 100).toFixed(1);
      const vecSavePct = ((1 - newStats.bytes / oldStats.bytes) * 100).toFixed(1);
      console.log(`STORAGE_DB old_page=${oldPageSize} new_page=${newPageSize} old_db_bytes=${oldDbBytes} new_db_bytes=${newDbBytes} db_saved=${dbSavePct}%`);
      console.log(`STORAGE_VEC frames=410 dim=${SIGLIP2_DIM} old_vec_bytes=${oldStats.bytes} new_vec_bytes=${newStats.bytes} vec_saved=${vecSavePct}% mixed_frames=${mixedStats.frames} mixed_bytes=${mixedStats.bytes}`);
      console.log(`STORAGE_RECALL pairs=${cmp.pairs} old_vs_f32=(${cmp.oldVsF32.r1.toFixed(3)},${cmp.oldVsF32.r5.toFixed(3)},${cmp.oldVsF32.r10.toFixed(3)}) new_vs_f32=(${cmp.newVsF32.r1.toFixed(3)},${cmp.newVsF32.r5.toFixed(3)},${cmp.newVsF32.r10.toFixed(3)}) new_vs_old=(${cmp.newVsOld.r1.toFixed(3)},${cmp.newVsOld.r5.toFixed(3)},${cmp.newVsOld.r10.toFixed(3)})`);
      console.log(`STORAGE_DIFF mean_f16=${cmp.diffF16.mean.toFixed(6)} max_f16=${cmp.diffF16.max.toFixed(6)} mean_f32=${cmp.diffF32.mean.toFixed(6)} max_f32=${cmp.diffF32.max.toFixed(6)}`);
      console.log(`STORAGE_GROUPS video_groups=${newCopies.groups.length} photo_groups=${newCopies.photoGroups.length}`);
    } finally {
      oldStore.close();
      newStore.close();
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('720p proxy stays opt-in while default stays 1080p', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cut0-proxy-compat-'));
  const store = openStore(path.join(dir, 'cut0.db'));
  try {
    store.createProject(DAEMON, { id: 'proj-default', title: 'Default Proxy' });
    store.createProject(DAEMON, { id: 'proj-720', title: '720p Opt-in' });

    assert.equal(store.settingsOf('proj-default')['proxy.size'], undefined);
    assert.deepEqual(validateSetting({ name: 'proxy.size', value: '1080p' }), { name: 'proxy.size', value: '1080p' });
    assert.deepEqual(validateSetting({ name: 'proxy.size', value: '720p' }), { name: 'proxy.size', value: '720p' });
    assert.throws(() => validateSetting({ name: 'proxy.size', value: '480p' }), /proxy\.size is "1080p" or "720p"/);

    store.ownerSetting({ project: 'proj-720', name: 'proxy.size', value: '720p' });
    assert.equal(store.settingsOf('proj-720')['proxy.size'], '720p');
    assert.equal(store.settingsOf('proj-default')['proxy.size'], undefined);

    assert.equal(proxyRate({}, 1920, 1080, 30), 8e6);
    assert.equal(proxyRate({}, 1280, 720, 30, '720p'), 3e6);

    const src = path.join(dir, 'src.mp4');
    execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=1920x1080:rate=25:duration=10', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=10', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '23', '-c:a', 'aac', '-pix_fmt', 'yuv420p', src]);

    const base = { path: src, type: 'video', duration: 10, width: 1920, height: 1080, fps: 25, reasons: ['large'], codec: 'h264', audio: 'aac', pix_fmt: 'yuv420p' };
    const pDefault = await makeProxy({ ...base, hash: 'pdef' }, { proxyDir: path.join(dir, 'def') });
    const p720 = await makeProxy({ ...base, hash: 'p720' }, { proxyDir: path.join(dir, '720'), proxySize: '720p' });

    const infoDef = await inspect(pDefault.out);
    const info720 = await inspect(p720.out);
    const bDef = fs.statSync(pDefault.out).size;
    const b720 = fs.statSync(p720.out).size;
    const ratio = b720 / bDef;

    assert.equal(infoDef.width, 1920);
    assert.equal(infoDef.height, 1080);
    assert.equal(info720.width, 1280);
    assert.equal(info720.height, 720);
    assert.ok(ratio < 0.5, `expected 720p < 50% of 1080p, got ${b720} / ${bDef}`);

    console.log(`STORAGE_PROXY default=${infoDef.width}x${infoDef.height} default_bytes=${bDef} optin=${info720.width}x${info720.height} optin_bytes=${b720} proxy_saved=${((1 - ratio) * 100).toFixed(1)}%`);
  } finally {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
