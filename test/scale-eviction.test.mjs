// Bounded-cap LRU proxy eviction safety (held clips, partial holds, offline sources, strict LRU)
// and SQLite query-plan index coverage for 10k-clip scale paths. Synthetic fixtures only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { tmpDir } from './helpers.mjs';
import { openStore, DAEMON, extractorActor } from '../src/store.mjs';
import { createPlayCopies } from '../src/space.mjs';

const makeId = (n) => `a${crypto.createHash('sha256').update(`evict-${n}`).digest('hex').slice(0, 16)}`;

test('bounded-cap LRU proxy eviction enforces cap in strict atime order while preserving held and offline clips', () => {
  const dir = tmpDir('scale-eviction');
  const dataDir = path.join(dir, 'data');
  const proxyDir = path.join(dataDir, 'proxies');
  const srcDir = path.join(dir, 'sources');
  fs.mkdirSync(proxyDir, { recursive: true });
  fs.mkdirSync(srcDir, { recursive: true });

  const store = openStore(path.join(dataDir, 'cut0.db'));
  try {
    store.createProject(DAEMON, { id: 'p', title: 'Eviction Test' });
    const probeEnv = extractorActor('probe', 'ffprobe', '7.1');
    const mediaEnv = extractorActor('proxy', 'ffmpeg', '7.1');

    const ids = Array.from({ length: 20 }, (_, i) => makeId(i));
    const heldFull = new Set([ids[0], ids[1]]);
    const heldPartial = new Set([ids[2]]);
    const offline = new Set([ids[3], ids[4]]);
    const evictable = ids.filter((id) => !heldFull.has(id) && !heldPartial.has(id) && !offline.has(id));

    const proxySize = 16 * 1024;
    const baseSec = Math.floor(Date.now() / 1000) - 3600;
    const atimeById = new Map();
    let totalBytes = 0;
    let protectedBytes = 0;

    for (let i = 0; i < ids.length; i++) {
      const id = ids[i];
      const srcPath = path.join(srcDir, `clip_${i}.mov`);
      if (!offline.has(id)) fs.writeFileSync(srcPath, Buffer.alloc(1024, i + 1));
      const proxyPath = path.join(proxyDir, `${id}.mp4`);
      fs.writeFileSync(proxyPath, Buffer.alloc(proxySize, i + 11));
      const st = fs.statSync(proxyPath);
      const tSec = baseSec + i * 60;
      fs.utimesSync(proxyPath, tSec, st.mtimeMs / 1000);
      atimeById.set(id, tSec);
      const b = st.blocks ? st.blocks * 512 : st.size;
      totalBytes += b;
      if (!evictable.includes(id)) protectedBytes += b;

      store.recordAsset(probeEnv, 'p', {
        id, path: srcPath, type: 'video',
        probe: { type: 'video', bytes: 1024, width: 1920, height: 1080, duration: 5, rate: '30', fps: 30, codec: 'hevc', audio: 'aac' },
      });
      store.assetMedia(mediaEnv, id, { status: 'ready', proxy: true, serve: proxyPath, poster_status: 'ready' });
    }

    for (const id of heldFull) {
      const b = store.ownerBegin([{ op: 'hold', project: 'p', asset: id, hold: true }]);
      store.ownerFinish({ challenge: b.challenge, events: b.events });
    }
    for (const id of heldPartial) {
      const b = store.ownerBegin([{ op: 'hold', project: 'p', asset: id, hold: [[1, 2]] }]);
      store.ownerFinish({ challenge: b.challenge, events: b.events });
    }

    const copies = createPlayCopies({ store, dataDir, dir: proxyDir });
    try {
      // 1. Under cap -> zero evictions.
      const noop = copies.putAway({ olderMs: Infinity, maxBytes: totalBytes });
      assert.equal(noop.copies, 0);
      assert.equal(noop.cap_reached, true);
      assert.equal(noop.remaining_bytes, totalBytes);

      // 2. Cap to protectedBytes + 5 evictable copies -> evicts the 10 oldest evictable copies only.
      const unitBytes = totalBytes / ids.length;
      const cap = Math.round(protectedBytes + 5 * unitBytes);
      const res = copies.putAway({ olderMs: Infinity, maxBytes: cap });
      assert.equal(res.copies, 10);
      assert.equal(res.cap_reached, true);
      assert.ok(res.remaining_bytes <= cap);

      const exists = (id) => fs.existsSync(path.join(proxyDir, `${id}.mp4`));
      for (const id of [...heldFull, ...heldPartial, ...offline]) {
        assert.equal(exists(id), true, `protected proxy ${id} must never be evicted`);
      }
      const evictedList = evictable.filter((id) => !exists(id));
      const keptList = evictable.filter(exists);
      assert.equal(evictedList.length, 10);
      assert.equal(keptList.length, 5);
      const maxEvicted = Math.max(...evictedList.map((id) => atimeById.get(id)));
      const minKept = Math.min(...keptList.map((id) => atimeById.get(id)));
      assert.ok(maxEvicted < minKept, 'every evicted file must be strictly older than every surviving evictable file');

      // 3. Impossible cap (smaller than protected held+offline bytes) evicts remaining evictables,
      // never deletes held/offline clips, and reports cap_reached: false.
      const tight = copies.putAway({ olderMs: Infinity, maxBytes: Math.floor(protectedBytes / 2) });
      assert.equal(tight.copies, 5);
      assert.equal(tight.cap_reached, false);
      assert.equal(tight.remaining_bytes, protectedBytes);
      for (const id of [...heldFull, ...heldPartial, ...offline]) {
        assert.equal(exists(id), true, `protected proxy ${id} remains intact under impossible cap`);
      }
    } finally {
      copies.stop();
    }
  } finally {
    store.close();
  }
});

test('10k-clip hot SQLite queries use covering/targeted indexes with zero full table scans', () => {
  const dir = tmpDir('scale-plans');
  const store = openStore(path.join(dir, 'cut0.db'));
  try {
    store.createProject(DAEMON, { id: 'p', title: 'Plan Check' });
    const plans = [
      ['asset_first_paths', 'SELECT asset, path FROM asset_paths WHERE project = ? ORDER BY event', ['p']],
      ['runs_by_proj_extractor', "SELECT DISTINCT asset FROM runs WHERE project = ? AND asset IS NOT NULL AND extractor = 'cut0.speech'", ['p']],
      ['runs_max_event', 'SELECT MAX(event), COUNT(*) FROM runs WHERE project = ?', ['p']],
      ['holds_by_asset', 'SELECT * FROM holds WHERE asset = ?', ['a0000000000000000']],
      ['jobs_summary_single', 'SELECT kind, status, count(*) AS n FROM jobs WHERE project = ? GROUP BY kind, status', ['p']],
      ['jobs_failed_check', "SELECT 1 FROM jobs WHERE project = ? AND status = 'failed' AND kind <> 'scan' LIMIT 1", ['p']],
    ];
    for (const [name, sql, args] of plans) {
      const details = store.db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...args).map((r) => r.detail);
      const hasTableScan = details.some((d) => /^SCAN\s+(?:assets|asset_paths|observations|runs|events|holds|jobs)\b/i.test(d) && !/USING (?:COVERING )?INDEX/i.test(d));
      assert.equal(hasTableScan, false, `${name} had full table scan: ${JSON.stringify(details)}`);
    }
  } finally {
    store.close();
  }
});
