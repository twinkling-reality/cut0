// Looks inside the made pieces of the film by itself (made-pieces.mjs says what they are): each rendered picture or sound a
// version that stands in the film plays, and that no hand-written INSIDE.tsv explains, is held against the footage on this Mac
// (inside-sound.mjs, inside-picture.mjs). Quiet work behind the gate for heavy work, one piece at a time, once for each state
// of its file; one that stays unexplained is looked at again when more clips have come.
//
// Why each piece and not the finished movie: in a piece a voice lies alone or under little, in the movie under the song
// (docs/reference/testing.md has both measured), a list says to the frame where a piece plays, and a new cut asks for nothing
// to be listened to again.
//
// Held clips are never opened, printed or named here, and of a clip held in part those seconds are never decoded.
import fs from 'node:fs';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { parseEditTableTsv } from './edit-table-parse.mjs';
import { extractorActor } from './refusal.mjs';
import { openGate } from './heavy/gate.mjs';
import { partDone } from './heavy/job.mjs';
import { printInput, printsFile } from './frame-lookup.mjs';
import { PRINT_EVERY_S, thinOf } from './inside-picture.mjs';
import { RATE, waveOf } from './inside-sound.mjs';
import { parsePiecesTsv } from './kit/render-part.mjs';
import { INSIDE, LAID, baseOfPiece, nobodyIn, parseInsideTsv, saidOfPiece } from './made-pieces.mjs';
import { inputOf, inside, jobSignalNow, run, withJobSignal, withQos } from './media.mjs';
import { filmVersions } from './moments.mjs';
import { copyIndexOf } from './copies.mjs';
import { displaySizeOf } from './preview-plan.mjs';
import { versionShotsOf } from './version-shots.mjs';

const ACTOR = extractorActor('made-pieces', 'cut0-made-pieces', '1');
export const FINDER = 2; // moves when the matching does, so that every piece is looked at again
const PRINT = 1; // and this one when the print of a clip does, so that each is made again
const EVERY_MS = 10 * 60000; const AGAIN_MS = 3600000; const SETTLED_MS = 5000;
const MOST_S = 180; // a longer made piece is half a film: it is not looked into
const MOST_FILES = 20000; const LARGE = 1920 * 1088 * 1.2; const HEAP_MB = 1024;
const SKIPS = new Set(['node_modules', 'sent', 'frames']);

const markOf = (file) => { try { const st = fs.lstatSync(file); return st.isFile() ? { bytes: st.size, time: Math.round(st.mtimeMs) } : null; } catch { return null; } };
const sameFile = (a, b) => !!a && !!b && a.bytes === b.bytes && a.time === b.time;
const readText = (file) => { try { return fs.readFileSync(file, 'utf8'); } catch { return null; } };
const holdsOf = (h) => (Array.isArray(h) ? h.map(([a, b]) => [Number(a), Number(b)]) : []);
// The stretches of [from, to] that no hold covers.
export const freeOf = (from, to, hold) => { let out = [[from, to]]; for (const [a, b] of hold) out = out.flatMap(([x, y]) => (b <= x || a >= y ? [[x, y]] : [[x, a], [b, y]].filter(([p, q]) => q - p > 0.02))); return out; };

async function headOf(file) {
  const { stdout } = await run('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,width,height:stream_side_data=rotation:format=duration', '-of', 'json', ...inputOf(file)], { timeoutMs: 30000 }); const p = JSON.parse(stdout); const v = p.streams?.find((s) => s.codec_type === 'video');
  return { duration: p.format?.duration, width: v?.width, height: v?.height, rotation: v?.side_data_list?.find((x) => x.rotation !== undefined)?.rotation ?? 0 };
}

export function createMadeWork({ store, extractor, dataDir, sourceOf, heavy = openGate, log = () => {}, everyMs = EVERY_MS, settledMs = SETTLED_MS }) {
  const dir = path.join(dataDir, 'soundprints'); const plays = versionShotsOf(store); let closed = false; let turn = null; let busy = null; let seen = null; const stop = new AbortController();

  // ---------- the clips ----------

  const holdNow = (id) => store.heldOf(id) ?? null;
  // The clips a piece may be made of, one file of each recording: those with a picture print, or with sound.
  function clipsOf(project, kind) {
    const index = copyIndexOf(store, project);
    return store.listAssets(project).filter((a) => (a.type === 'video' || (kind === 'sound' && a.type === 'audio')) && holdNow(a.id) !== true && (index.canonicalOf.get(a.id) ?? a.id) === a.id && (kind !== 'sound' || (a.sound && a.media?.sound_status !== 'no decoder')))
      .map((a) => ({ a, hold: holdsOf(holdNow(a.id)) }));
  }
  const heardFile = (project, a) => { const src = sourceOf(project, a.id); if (typeof src === 'string' && src.startsWith('/') && fs.existsSync(src)) return src; const s = a.media?.serve; return typeof s === 'string' && s.startsWith('/') && fs.existsSync(s) ? s : null; };
  // A stretch of a clip's sound with what is held back in it silent and never decoded.
  async function waveIn(file, a, hold, from, to) {
    const lasts = Number(a.duration) || 0; const [x, y] = [Math.max(0, from), Math.min(lasts || to, to)]; if (!(y > x)) return { from_s: x, wave: new Float32Array(0) };
    const wave = new Float32Array(Math.ceil((y - x) * RATE)); for (const [p, q] of freeOf(x, y, hold)) { const w = await waveOf(file, { stream: a.sound?.stream ?? 0, from: p, lasts: q - p }); wave.set(w.subarray(0, Math.max(0, wave.length - Math.round((p - x) * RATE))), Math.round((p - x) * RATE)); }
    return { from_s: x, wave };
  }
  // The print of each clip's sound, made once and kept beside the picture prints: some kilobytes a minute.
  async function soundPrints(project, clips, thread) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); const have = new Set(fs.readdirSync(dir)); const out = [];
    for (const { a, hold } of clips) {
      if (closed) break; const file = heardFile(project, a); const m = file && markOf(file); if (!m) continue;
      const name = `${a.id}-${PRINT}-${m.bytes}-${m.time}${hold.length ? `-${hold.flat().map((x) => Math.round(x * 100)).join('_')}` : ''}.sp`.slice(0, 200); const at = path.join(dir, name);
      if (!have.has(name)) {
        try {
          const print = await thread.do({ do: 'print', wave: (await waveIn(file, a, hold, 0, Number(a.duration) || 1e5)).wave });
          for (const f of have) if (f.startsWith(`${a.id}-`)) fs.rmSync(path.join(dir, f), { force: true });
          fs.writeFileSync(`${at}.part`, Buffer.from(print.buffer, print.byteOffset, print.byteLength), { mode: 0o600 }); fs.renameSync(`${at}.part`, at); partDone();
        } catch (e) { if (e?.name === 'AbortError') throw e; log(`the sound of ${a.id} could not be read for the made pieces: ${String(e?.message ?? e).split('\n')[0].slice(0, 160)}`); continue; }
      }
      out.push({ id: a.id, file: at, a, hold, from: file });
    }
    return out;
  }
  // Prints of a clip that is held since, or gone, do not stay.
  function tidy() { try { for (const f of fs.readdirSync(dir)) { const id = f.split('-')[0]; if (holdNow(id) === true || !store.getAsset(id)) fs.rmSync(path.join(dir, f), { force: true }); } } catch { /* none yet */ } }

  // ---------- the thread ----------

  function open() {
    const w = new Worker(new URL('./made-worker.mjs', import.meta.url), { resourceLimits: { maxOldGenerationSizeMb: HEAP_MB } }); w.unref(); let now = null; let give = null;
    const fail = (e) => { now?.reject(e); now = null; }; w.on('error', fail); w.on('exit', () => fail(new Error('the thread that looks inside made pieces ended')));
    w.on('message', async (m) => {
      if (!m.ask) { const n = now; now = null; if (m.error) n?.reject(new Error(m.error)); else n?.resolve(m.out); return; }
      try { w.postMessage({ answer: m.ask, out: await give(m) }); } catch (e) { w.postMessage({ answer: m.ask, error: String(e?.message ?? e) }); }
    });
    return { do: (m, asked = null) => new Promise((resolve, reject) => { now = { resolve, reject }; give = asked; w.postMessage(m); }), close: () => w.terminate() };
  }

  // ---------- one piece ----------

  const r3 = (x) => Math.round(x * 1000) / 1000;
  async function lookInside(project, file, kind) {
    const about = await headOf(file); const long_s = Number(about.duration) || 0; if (long_s > MOST_S) return { parts: [], clips: 0, long: true };
    const thread = open();
    const gone = () => { thread.close(); }; jobSignalNow()?.addEventListener('abort', gone, { once: true });
    try {
      const all = clipsOf(project, kind); let found = []; let clips = [];
      if (kind === 'sound') {
        clips = await soundPrints(project, all, thread); const by = new Map(clips.map((c) => [c.id, c])); const wave = await waveOf(file);
        found = clips.length ? await thread.do({ do: 'sound', wave, clips: clips.map(({ id, file: f }) => ({ id, file: f })) }, ({ wave: { id, from, to } }) => { const c = by.get(id); return waveIn(c.from, c.a, c.hold, from, to); }) : [];
      } else {
        clips = all.flatMap((c) => { const f = printsFile(dataDir, c.a.id); const from = printInput(project, c.a, sourceOf); return fs.existsSync(f) && from ? [{ id: c.a.id, file: f, from: from.file, ...c }] : []; }); const by = new Map(clips.map((c) => [c.id, c]));
        const own = path.join(dataDir, 'work', `made-${process.pid}.fp`); fs.mkdirSync(path.dirname(own), { recursive: true });
        try {
          if (clips.length) {
            await extractor.prints(file, { every: PRINT_EVERY_S, tolerance: 0.04, bands: true, out: own }); const shape = shapeOf(about); const made = await thinOf(file, { shape });
            found = await thread.do({ do: 'picture', made, file: own, clips: clips.map(({ id, file: f, hold }) => ({ id, file: f, hold })) }, ({ thin: { id, from, lasts, tall, rate } }) => {
              const c = by.get(id); if (c.hold.some(([a, b]) => a < from + lasts && b > from)) return null;
              return thinOf(c.from, { shape: shapeOf(c.a), from, lasts, tall, rate, large: (c.a.width ?? 0) * (c.a.height ?? 0) > LARGE }).catch((e) => { if (e?.name === 'AbortError') throw e; return null; });
            });
          }
        } finally { fs.rmSync(own, { force: true }); }
      }
      return { clips: clips.length, parts: found.map((f) => ({ asset: f.clip, in: r3(f.in_s), out: r3(f.out_s), from_s: r3(f.from_s), to_s: r3(f.to_s), speed: r3(f.speed), sure: f.sure, by: f.by })) };
    } finally { await thread.close(); }
  }
  const shapeOf = (a) => { const [w, h] = displaySizeOf(a) ?? [16, 9]; return w / h; };

  // ---------- which pieces, and what is known of them ----------

  // The files of a followed folder by name, gone through once a round and only when a list gives no more than a name.
  function named(root) {
    const by = new Map(); let n = 0; const walk = (d, deep) => { let list; try { list = fs.readdirSync(d, { withFileTypes: true }); } catch { return; } for (const e of list) { if (++n > MOST_FILES || e.name.startsWith('.')) continue; if (e.isDirectory()) { if (deep < 6 && !SKIPS.has(e.name)) walk(path.join(d, e.name), deep + 1); } else if (e.isFile()) { const k = e.name.normalize('NFC').toLowerCase(); by.set(k, [...(by.get(k) ?? []), path.join(d, e.name)]); } } }; walk(root, 0); return by;
  }
  // A piece is only read inside the folder that is followed, or where a clip may be read, and never through a link.
  function fileOf(folder, list, media, names) {
    const at = path.dirname(path.join(folder, list)); const up = []; for (let d = at; inside(d, [folder]); d = path.dirname(d)) { up.push(d); if (d === path.dirname(d)) break; }
    for (const f of path.isAbsolute(media) ? [media] : up.map((d) => path.resolve(d, media))) { if (!markOf(f)) continue; try { const real = fs.realpathSync(f); if (inside(real, [fs.realpathSync(folder)])) return real; } catch { /* gone */ } }
    const same = names().get(baseOfPiece(media).toLowerCase()) ?? []; return same.length === 1 ? same[0] : null;
  }
  const observe = (project, name, value) => { const run = store.startRun(ACTOR, project, { params: { finder: FINDER } }); store.observe(run, [{ name, value, class: 'N' }]); plays.sync(); };
  // The movies laid over the lists of a folder, as its PIECES.tsv says.
  function keepLaid(project, folder, list) {
    const at = path.dirname(list) === '.' ? '' : path.dirname(list); const text = readText(path.join(folder, at, 'PIECES.tsv')); const pieces = text ? parsePiecesTsv(text).map(({ table, file, from, to }) => ({ table, file, from, to })) : []; const was = plays.made.laidIn(project, folder, at)?.pieces ?? [];
    if (JSON.stringify(was) !== JSON.stringify(pieces)) observe(project, LAID, { folder, dir: at, pieces });
  }
  function insideSaid(folder, list, media) { for (let d = path.dirname(path.join(folder, list)); inside(d, [folder]); d = path.dirname(d)) { const said = saidOfPiece(parseInsideTsv(readText(path.join(d, 'INSIDE.tsv'))), media); if (said) return said; if (d === path.dirname(d)) break; } return null; }
  const rolesOf = (file) => { const out = new Map(); try { if (/\.tsv$/i.test(file)) for (const r of parseEditTableTsv(readText(file) ?? '', path.basename(file)).rows) if (r.kind === 'snd' && r.file) out.set(baseOfPiece(r.file), r.role); } catch { /* another kind of list */ } return out; };

  // What they say of the pieces of a film by hand, taken in at once, and the pieces nothing is said of: those are looked into (look),
  // after this was done for every film, as each look waits for a Mac that is not busy.
  function takeSaid(project) {
    const done = new Set(); const open = [];
    for (const branch of filmVersions(store, project)) {
      if (closed) return open; let of = plays.madeOf(branch); if (!of?.state.folder || !of.state.file) continue; const { folder, file: list } = of.state; if (!fs.existsSync(path.join(folder, list))) continue;
      keepLaid(project, folder, list); of = plays.madeOf(branch); const roles = rolesOf(path.join(folder, list)); const fps = of.state.fps ?? plays.rateFor(project, null, null)?.fps ?? null;
      for (const { media, kind } of of.pieces) {
        if (closed) return open; const key = `${folder}\0${media}`; if (done.has(key)) continue; done.add(key);
        const was = plays.made.of(project, folder, media); const told = fps ? insideSaid(folder, list, media) : null;
        if (told) {
          const parts = told.map((x) => ({ media: x.media, in: x.in, out: x.out, from_s: r3(x.from / fps), to_s: r3(x.to / fps), sure: true, by: 'hand' }));
          if (was?.by !== 'said' || JSON.stringify(was.parts) !== JSON.stringify(parts)) observe(project, INSIDE, { folder, media, kind, by: 'said', parts }); continue;
        }
        if (kind === 'sound' && nobodyIn(roles.get(baseOfPiece(media)), media)) { if (!was?.song) observe(project, INSIDE, { folder, media, kind, by: 'found', song: true, parts: [] }); continue; }
        open.push({ folder, list, media, kind, was });
      }
    }
    return open;
  }
  async function look(project, open) {
    let left = 0; const names = new Map();
    for (const { folder, list, media, kind, was } of open) {
      if (closed) return left; const file = fileOf(folder, list, media, () => { if (!names.has(folder)) names.set(folder, named(folder)); return names.get(folder); }); const mark = file && markOf(file); if (!mark) continue;
      if (Date.now() - mark.time < settledMs) { left++; continue; } // it is still being written
      const known = was?.by === 'found' && !was.song && was.finder === FINDER && sameFile(was.file, mark);
      if (known && (was.long || was.parts.some((p) => p.sure) || Date.now() - was.looked < AGAIN_MS || clipsOf(project, kind).length <= was.of)) continue;
      try {
        const of_ = clipsOf(project, kind).length; const got = await heavy.run({ kind: 'looking inside a made piece of the film', back: true, yields: true, film: project }, () => withJobSignal(AbortSignal.any([stop.signal, ...(jobSignalNow() ? [jobSignalNow()] : [])]), () => withQos('background', () => lookInside(project, file, kind))));
        if (closed) return left; if (!got.clips && !got.long) { left++; continue; } // nothing is printed yet
        const now = plays.made.of(project, folder, media); if (now?.by === 'said' && now !== was) continue;
        // A clip that was held meanwhile is not named.
        observe(project, INSIDE, { folder, media, kind, by: 'found', finder: FINDER, file: mark, looked: Date.now(), of: of_, clips: got.clips, ...(got.long ? { long: true } : {}), parts: got.parts.filter((p) => { const h = holdNow(p.asset); return h !== true && !holdsOf(h).some(([a, b]) => a < p.out && b > p.in); }) });
      } catch (e) { if (closed || e?.name === 'AbortError') return left; left++; log(`a made piece of ${project} could not be looked into: ${String(e?.message ?? e).split('\n')[0].slice(0, 200)}`); }
    }
    return left;
  }
  const notGone = (id, e) => log(`the made pieces of ${id} could not be gone through: ${String(e?.message ?? e).split('\n')[0].slice(0, 200)}`);
  // Said while a round still waits to look: it is taken in then too, and goes before what that round finds.
  function sayAll(missed) {
    const films = []; for (const { id } of closed ? [] : store.listProjects()) try { films.push([id, takeSaid(id)]); } catch (e) { missed(id, e); }
    return films;
  }
  async function round() {
    if (closed) return; const head = store.head().hash; if (seen === head) return; let left = 0; tidy();
    const missed = (id, e) => { left++; notGone(id, e); };
    for (const [id, open] of sayAll(missed)) try { left += await look(id, open); } catch (e) { missed(id, e); }
    seen = left ? null : store.head().hash;
  }
  const go = () => { if (busy) sayAll(notGone); return start(); };
  const start = () => (busy ??= round().finally(() => { busy = null; }));
  const every = setInterval(() => { go(); }, everyMs); every.unref?.();
  return {
    ahead(ms = 20000) { if (closed || turn) return; turn = setTimeout(() => { turn = null; seen = null; go().then(() => { if (!closed && seen === null) { turn = setTimeout(() => { turn = null; go(); }, Math.max(ms, settledMs)); turn.unref?.(); } }); }, ms); turn.unref?.(); },
    go,
    async close() { closed = true; stop.abort(); clearTimeout(turn); clearInterval(every); await busy?.catch(() => {}); },
  };
}
