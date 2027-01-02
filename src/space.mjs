// The room cut0 takes on this Mac, and what gives it back.
//
// Of all that is in the data folder one kind is large and can be made again at any time: the playback copies, small
// films of the clips a browser cannot play as they are. One that was not played for 30 days is put away, and is made
// again, by itself, the moment its clip is wanted (here). In Settings, This Mac, the owner can put away at once all
// those not played today. A copy is put away only while the clip's own file is on this Mac, and never that of a clip
// with something held back: there the copy is what keeps it from being seen.
//
// When a copy was last wanted is the time its file was last opened, set by here() and not left to the disk. The time
// it was made stays as it is, since a browser goes by it (media.mjs, serveFile). Nothing of this is in the log.
//
// The other large kind, the backups, is kept small where they are made (backup.mjs, tidyBackups).
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { makeProxy, makesAgain, relocateDataPath, soundInfoOf, withHold, withQos } from './media.mjs';
import { Refusal, requestMeta, unknownFields } from './refusal.mjs';

const DAY_MS = 24 * 3600 * 1000;
export const AWAY_MS = 30 * DAY_MS;
export const SOURCE = 'space';
const AT_ONCE = 3;
// A copy is named by the clip, which is named by what is in its file.
const NAMED = /^(a[0-9a-f]{16})\.mp4$/;

export function createPlayCopies({ store, dataDir, dir, log = () => {}, make = makeProxy, now = () => Date.now() }) {
  const going = new Map();
  const waiting = [];
  let busy = 0;
  const there = (p) => { try { return fs.statSync(p); } catch { return null; } };
  const turn = () => new Promise((r) => { if (busy < AT_ONCE) { busy++; r(); } else waiting.push(r); });
  const next = () => { const r = waiting.shift(); if (r) r(); else busy--; };

  // The copy cut0 made of a clip: { asset, file, source }, or null when it plays from its own file, when something in
  // it is held back, or when its own file is not here to make it from.
  function copyOf(id) {
    const asset = store.getAsset(id);
    const m = asset?.media;
    if (asset?.type !== 'video' || m?.status !== 'ready' || !m.proxy || m.remux || typeof m.serve !== 'string') return null;
    const file = path.dirname(m.serve) === dir ? m.serve : relocateDataPath(m.serve, dataDir, 'proxies') ?? path.join(dir, path.basename(m.serve));
    if (file !== path.join(dir, `${asset.id}.mp4`)) return null;
    const paths = store.assetPaths(id).map((p) => p.path);
    if (paths.some((p) => store.holdOf(id, p))) return null;
    const source = paths.find((p) => path.isAbsolute(p) && there(p)?.isFile());
    return source ? { asset, file, source } : null;
  }

  // The copy of a clip is wanted now: it is made again when it was put away, and counts as played today. Resolves
  // once it is there, and rejects when it could not be made. brief: a step of the analysis wants it, so it goes again
  // after a week.
  async function here(id, { brief = false } = {}) {
    const c = copyOf(id);
    if (!c) return;
    const st = there(c.file);
    if (!st) {
      if (!going.has(id)) {
        going.set(id, (async () => {
          await turn();
          try {
            const { asset } = c;
            let m = withHold({ ...asset, path: c.source, hash: asset.id, hold: undefined, reasons: asset.media.reasons ?? asset.reasons ?? [], proxy: true, plan: asset.plan });
            const sound = await soundInfoOf(m);
            m = sound.undecodable ? { ...m, soundStream: null, sound_status: 'no decoder' } : m.soundStream === undefined ? { ...m, soundStream: sound.index } : m;
            await withQos('utility', () => make(m, { proxyDir: dir, log }));
          } finally { next(); going.delete(id); }
        })());
      }
      await going.get(id);
    }
    const made = there(c.file);
    const at = now() - (brief ? AWAY_MS - 7 * DAY_MS : 0);
    if (made && (!st || (!brief && at - made.atimeMs > DAY_MS))) try { fs.utimesSync(c.file, at / 1000, made.mtimeMs / 1000); } catch { /* it only goes sooner */ }
  }

  const fileBytes = (st) => (st.blocks ? st.blocks * 512 : st.size);

  // The copies not wanted for olderMs, as [{ file, bytes }].
  function old(olderMs = AWAY_MS) {
    const out = [];
    let names = [];
    try { names = fs.readdirSync(dir); } catch { /* none was made yet */ }
    for (const f of names) {
      const id = NAMED.exec(f)?.[1];
      const st = id && !going.has(id) ? there(path.join(dir, f)) : null;
      if (st && now() - st.atimeMs >= olderMs && copyOf(id)) out.push({ file: path.join(dir, f), bytes: fileBytes(st) });
    }
    return out;
  }

  // Evict stale playback copies (older than olderMs) and, when maxBytes is set, oldest-accessed
  // evictable copies in strict LRU order until total proxy disk usage is at or below maxBytes.
  // Never evicts held clips, currently generating proxies, or copies whose source file is offline.
  function putAway({ olderMs = AWAY_MS, maxBytes = null } = {}) {
    const hasCap = typeof maxBytes === 'number' && Number.isFinite(maxBytes) && maxBytes >= 0;
    const hasAge = olderMs !== null && olderMs !== undefined && Number.isFinite(olderMs);
    if (!hasCap) {
      let bytes = 0;
      const gone = hasAge ? old(olderMs) : [];
      for (const x of gone) { fs.rmSync(x.file, { force: true }); bytes += x.bytes; }
      return { copies: gone.length, bytes };
    }
    let names = [];
    try { names = fs.readdirSync(dir); } catch { /* none was made yet */ }
    const entries = [];
    let totalBytes = 0;
    const ts = now();
    for (const f of names) {
      const id = NAMED.exec(f)?.[1];
      if (!id) continue;
      const file = path.join(dir, f);
      const st = there(file);
      if (!st || !st.isFile()) continue;
      const bytes = fileBytes(st);
      totalBytes += bytes;
      entries.push({ id, file, bytes, atimeMs: st.atimeMs });
    }
    let copies = 0;
    let bytes = 0;
    const remaining = [];
    for (const e of entries) {
      if (hasAge && !going.has(e.id) && ts - e.atimeMs >= olderMs && copyOf(e.id)) {
        fs.rmSync(e.file, { force: true });
        copies++;
        bytes += e.bytes;
        totalBytes -= e.bytes;
      } else {
        remaining.push(e);
      }
    }
    if (totalBytes > maxBytes) {
      remaining.sort((a, b) => (a.atimeMs - b.atimeMs) || a.id.localeCompare(b.id));
      for (const e of remaining) {
        if (totalBytes <= maxBytes) break;
        if (going.has(e.id) || !copyOf(e.id)) continue;
        fs.rmSync(e.file, { force: true });
        copies++;
        bytes += e.bytes;
        totalBytes -= e.bytes;
      }
    }
    return { copies, bytes, remaining_bytes: totalBytes, cap_reached: totalBytes <= maxBytes };
  }
  // Whoever opens a copy to read it (media.mjs) has it made again first.
  const stop = makesAgain(dir, (file) => { const id = NAMED.exec(path.basename(file))?.[1]; return id ? here(id) : undefined; });
  return { here, old, putAway, stop, away: (id) => { const c = copyOf(id); return !!c && !there(c.file); }, fileOf: (id) => copyOf(id)?.file ?? null };
}

// How much a file or folder takes on the disk. What goes while it is read is not counted.
async function sizeOf(p) {
  let st;
  try { st = await fsp.lstat(p); } catch { return 0; }
  if (!st.isDirectory()) return st.blocks * 512;
  let names = [];
  try { names = await fsp.readdir(p); } catch { /* not open to cut0 */ }
  let n = 0;
  for (let i = 0; i < names.length; i += 64) for (const b of await Promise.all(names.slice(i, i + 64).map((f) => sizeOf(path.join(p, f))))) n += b;
  return n;
}

// What takes the room, in the order Settings shows it.
const KIND = (name) => (['proxies', 'small'].includes(name) ? 'copies' : name === 'models' ? 'models' : /^cut0\.db(-wal|-shm)?$/.test(name) ? 'record' : /\.db(-wal|-shm)?$|^cut0\.db\./.test(name) ? 'old_records' : 'rest');

// Settings, This Mac: what cut0 takes, by kind, and what the owner can free now. Read again after a minute at the most.
export function createSpace({ store, dataDir, backupDir, copies, room = null, now = () => Date.now(), onChange = () => {} }) {
  let kept = null;
  async function read() {
    const bytes = { copies: 0, backups: 0, record: 0, models: 0, old_records: 0, rest: 0 };
    const [inside, st] = [path.relative(dataDir, backupDir), await fsp.statfs(dataDir)];
    for (const name of await fsp.readdir(dataDir)) bytes[name === inside ? 'backups' : KIND(name)] += await sizeOf(path.join(dataDir, name));
    // Backups kept on another disk take none of the room here.
    return { bytes, total: Object.values(bytes).reduce((a, b) => a + b, 0), free: st.bavail * st.bsize };
  }
  const view = async () => {
    if (!kept || now() - kept.at > 60000) kept = { at: now(), said: read().catch((e) => { kept = null; throw e; }) };
    const old = copies.old(DAY_MS);
    return { ...await kept.said, ...(room ? { room: await room.view() } : {}), can_free: { copies: old.length, bytes: old.reduce((n, x) => n + x.bytes, 0) } };
  };
  store.ownerOp('free_space', (input, request) => {
    const extra = unknownFields(input ?? {}, ['op'], { what: 'freeing space' });
    if (extra.length) throw new Refusal(extra);
    const gone = copies.putAway({ olderMs: DAY_MS });
    kept = null;
    onChange();
    return { kind: 'connector', project: null, ref: null, about: null, class: 'N', payload: { source: SOURCE, ...gone, request: requestMeta(request) } };
  });
  return { view, route: (p) => (p === '/api/board/space' ? view() : undefined) };
}
