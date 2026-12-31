// A small copy of every clip to look at: 640 dots on its longer side, no sound, a key frame every 15 pictures. Whoever wants
// stills of a clip (an agent, the pages of cut0 kit) takes them from it, which costs the processor a twentieth of what the
// clip itself does on the chip, and a two hundredth of what it does without. The playback copies are no good for that: they are
// nine times as large, and a clip that plays as it is has none.
//
// cut0 makes them by itself in the background, one at a time, through the gate for heavy work, on the chip (makeProxy). It is
// kept and put away as a playback copy is (space.mjs): one nobody looked at for 30 days goes, and an empty file, <clip>.away, says
// so. Whoever wants it again takes that file away and reads the clip itself this once, also where cut0 does not run.
//
// A clip with anything held back has none: the copy goes the moment something is held, and what is not held is read
// from the clip, with those seconds left out. Every picture in it is at the second it has in the clip, so one whose picture
// begins later than its sound has none either. Where the pictures of a clip are over before the clip is, as its sound goes on or its
// file was cut off, the copy is over there too: it has every picture there is. One that cannot be made is noted in <clip>.none
// (not-made.mjs) and is not tried again while the clip is the same file.
import fs from 'node:fs';
import path from 'node:path';
import { SMALL, makeProxy, run, inputOf, withHold, withJobSignal, withQos } from './media.mjs';
import { couldNot, notMade } from './not-made.mjs';
import { endsIt } from './on-chip.mjs';
import { AWAY_MS } from './space.mjs';
import { turn as letOthers } from './turns.mjs';

// A clip no longer than this on its longer side is read as fast as a copy of it would be.
const WORTH = 960;
const DAY_MS = 24 * 3600 * 1000;
const NAMED = /^(a[0-9a-f]{16})\.mp4$/;
const LATE_S = 0.005;

const statOf = (p) => { try { return fs.statSync(p); } catch { return null; } };
const folderOf = (store) => { const at = store.db.location?.(); return at ? path.join(path.dirname(at), 'small') : null; };

// Whether a clip has a picture more than a second after `s`. What its file says of its length is no answer: that of a file which was cut
// off is the length it had. So its last pictures are read, from the key frame before `s` on.
async function goesOn(file, stream, s) {
  const { stdout } = await run('ffprobe', ['-v', 'error', ...inputOf(file), '-select_streams', `v:${stream}`, '-read_intervals', `${s.toFixed(3)}%`, '-show_entries', 'format=start_time:packet=pts_time', '-print_format', 'json'], { timeoutMs: 60000 });
  const x = JSON.parse(stdout); const from = Number(x.format?.start_time) || 0;
  return (x.packets ?? []).some((p) => Number(p.pts_time) - from > s + 1);
}

// The small copy of a clip, or null where there is none to use: then the clip itself is read, and cut0 makes the copy again.
export function smallCopyOf(store, id, dir = folderOf(store)) {
  if (!dir || store.heldOf(id)) return null;
  const file = path.join(dir, `${id}.mp4`); const st = statOf(file);
  try {
    if (!st) { fs.rmSync(path.join(dir, `${id}.away`), { force: true }); return null; }
    if (Date.now() - st.atimeMs > DAY_MS) fs.utimesSync(file, new Date(), st.mtimeMs / 1000);
  } catch { /* a reader that may not write there reads all the same */ }
  return st ? file : null;
}

export function createSmallCopies({ store, dataDir, heavy, log = () => {}, everyMs = 5000, make = makeProxy, now = () => Date.now() }) {
  const dir = path.join(dataDir, 'small');
  const failed = new Set(); // in this run: tried once is enough, and once more after the next start
  const noneOf = (id) => path.join(dir, `${id}.none`);
  const stopping = new AbortController();
  const videos = store.db.prepare("SELECT id FROM assets WHERE type = 'video' ORDER BY event DESC");
  const pathOf = (id) => path.join(dir, `${id}.mp4`);
  let timer = null; let going = null; let seen = null;

  // What a copy is made of, or null where there is to be none.
  function wants(id) {
    if (failed.has(id) || store.heldOf(id) || statOf(pathOf(id)) || statOf(path.join(dir, `${id}.away`))) return null;
    const asset = store.getAsset(id);
    if (!asset || Math.max(asset.width ?? 0, asset.height ?? 0) <= WORTH || !(asset.duration > 0)) return null;
    const source = store.assetPaths(id).map((p) => p.path).find((p) => path.isAbsolute(p) && statOf(p)?.isFile());
    return source && !notMade(noneOf(id), source)?.left ? { asset, source } : null;
  }
  function none(id, source, why, o) {
    failed.add(id); let x = null; try { x = couldNot(noneOf(id), source, why, o); } catch { /* the next start tries it again */ }
    log(`no small copy of ${id}: ${why}${x?.left ? ', and it is not tried again while the clip is the same file' : ''}`);
  }
  async function one({ asset, source }) {
    const m = { ...withHold({ ...asset, path: source, hash: asset.id, hold: undefined, reasons: [], proxy: true, plan: asset.plan }), soundStream: null };
    const { out } = await make(m, { proxyDir: dir, log, proxySize: 'small' });
    const { stdout } = await run('ffprobe', ['-v', 'error', ...inputOf(out), '-select_streams', 'v:0', '-show_entries', 'stream=start_time,duration,width,height', '-print_format', 'json'], { timeoutMs: 30000 });
    const v = JSON.parse(stdout).streams?.[0]; const upright = asset.height > asset.width;
    const wrong = !v || !(v.width > 0) || (v.height > v.width) !== upright || Math.max(v.width, v.height) !== SMALL ? 'it has not the size of the clip'
      : Number(v.start_time) > LATE_S ? 'its picture begins after its sound' : Number(v.duration) < asset.duration - 1 && Number(v.duration) < asset.duration * 0.98 && await goesOn(source, asset.plan?.video ?? 0, Number(v.duration)) ? 'it is over before the pictures of the clip are' : null;
    if (wrong || store.heldOf(asset.id)) fs.rmSync(out, { force: true });
    if (wrong) none(asset.id, source, wrong, { forGood: true }); else fs.rmSync(noneOf(asset.id), { force: true });
  }

  // Goes through the clips once. They are looked at again when something was recorded, when a copy went away or is wanted, and
  // every ten minutes, as a disk with clips may be connected.
  const markNow = () => `${store.head().id} ${statOf(dir)?.mtimeMs} ${Math.floor(now() / 600000)}`;
  async function round() {
    if (markNow() === seen) return;
    let n = 0;
    for (const { id } of videos.all()) {
      // Whoever asks is answered in between: a large film has thousands.
      if (++n % 50 === 0) await letOthers(true);
      if (stopping.signal.aborted) return;
      if (!wants(id)) continue;
      let turn;
      try { turn = await heavy.ask({ kind: 'small copies to look at', back: true, yields: true, signal: stopping.signal }); } catch (e) { if (e?.name === 'AbortError') return; throw e; }
      try {
        const c = wants(id); if (c) await withJobSignal(stopping.signal, () => withQos('background', () => turn.run(() => one(c))));
      } catch (e) {
        if (stopping.signal.aborted) return;
        // Stopped for the sake of the Mac, or for somebody who waits: its turn comes again.
        if (e?.over || e?.name === 'AbortError') return;
        const why = String(e.stderr || e.message).split('\n')[0]; const from = wants(id)?.source;
        // Without its program, or with the clip gone, nothing is said of the clip.
        if (endsIt(e) || !from) { failed.add(id); log(`no small copy of ${id}: ${why}`); } else none(id, from, why);
      } finally { turn.release(); }
    }
    seen = markNow();
  }
  function tick() {
    if (stopping.signal.aborted || going) return;
    going = round().catch((e) => log(`small copies: ${e?.message ?? e}`)).finally(() => { going = null; if (!stopping.signal.aborted) { timer = setTimeout(tick, everyMs); timer.unref?.(); } });
  }

  const files = () => { let names = []; try { names = fs.readdirSync(dir); } catch { /* none was made yet */ } return names; };
  // Those nobody looked at for so long, whose clip is here to make them of again.
  const old = (olderMs = AWAY_MS) => files().flatMap((f) => {
    const id = NAMED.exec(f)?.[1]; const st = id ? statOf(path.join(dir, f)) : null;
    if (!st || now() - st.atimeMs < olderMs || !store.assetPaths(id).some((p) => statOf(p.path)?.isFile())) return [];
    return [{ id, file: path.join(dir, f), bytes: st.blocks ? st.blocks * 512 : st.size }];
  });
  return {
    dir, old,
    start() {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      for (const f of files()) if (f.includes('.part-') || (NAMED.test(f) && store.heldOf(NAMED.exec(f)[1]))) fs.rmSync(path.join(dir, f), { force: true });
      timer = setTimeout(tick, everyMs); timer.unref?.();
    },
    // Something of it is held back now, or no longer is.
    changed(id) { if (store.heldOf(id)) fs.rmSync(pathOf(id), { force: true }); },
    putAway({ olderMs = AWAY_MS } = {}) {
      const gone = olderMs === null ? [] : old(olderMs);
      for (const x of gone) { fs.writeFileSync(path.join(dir, `${x.id}.away`), ''); fs.rmSync(x.file, { force: true }); }
      return { copies: gone.length, bytes: gone.reduce((n, x) => n + x.bytes, 0) };
    },
    // Resolves once every clip has the copy it is to have.
    async idle() { for (;;) { await going; if (!videos.all().some(({ id }) => wants(id))) return; clearTimeout(timer); tick(); await going; await new Promise((r) => { setTimeout(r, 50); }); } },
    async stop() { stopping.abort(); clearTimeout(timer); await going; },
  };
}
