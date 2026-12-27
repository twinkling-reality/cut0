// The part of fits-eval.mjs that reads the film. It runs as a process of its own whose words go nowhere: what it has to
// say it sends as numbers, with names that stand in the code, and the one who started it prints nothing else.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { asideOf, clipsIn, guessOf, ranksOf, sameSeconds, scenesOf, valuesOf } from './count.mjs';
import { isMine } from './parts.mjs';
import { signRanks } from './signs.mjs';
import { cloneData, onlyMeasured, pointTo, putHoles, readCut, withoutHolds, writeCut } from './hide.mjs';
import { FIT_SECONDS, SECONDS, WAYS, askFits, askHidden, askSeconds } from './ways.mjs';

const o = JSON.parse(process.env.CUT0_FITS_EVAL);
const OWNER = Object.freeze({ owner: true, seen: () => true, shown: () => true });
const MOMENT_S = 60;
// Whoever started this is gone, killed perhaps: then nobody else clears the film's copy away.
// The last of the parts takes the folder they share, too, where the process that made it was killed.
process.on('exit', () => { fs.rmSync(o.work, { recursive: true, force: true }); try { fs.rmdirSync(path.dirname(o.work)); } catch { /* another part is still in it */ } }); process.on('disconnect', () => process.exit(1));
const say = (m) => new Promise((ok) => { process.send(m, () => ok()); });
// That its starter is gone is only heard where the event loop turns, and neither a question nor what is said to the starter turns it.
const listen = () => new Promise((ok) => { setImmediate(ok); });
let stage = 'start';
const enter = async (name) => { stage = name; await say({ stage: name }); };
// Where in the code something went wrong: file and line of cut0's own files, never the words of the error.
const whereOf = (e) => [...String(e?.stack ?? '').split('\n').slice(1).join('\n').matchAll(/\/((?:src|scripts)\/[\w./-]+\.mjs):(\d+)/g)].slice(0, 4).map((m) => [m[1], Number(m[2])]);
// cut0 says itself that it cannot be asked this, as of a song with no beats known.
const isNo = (e) => e?.name === 'Refusal' || Array.isArray(e?.problems);
class Stop extends Error { constructor(code) { super(code); this.code = code; } }

async function codeOf(root) {
  const from = async (file, ...names) => { const m = await import(pathToFileURL(path.join(root, 'src', file)).href); return Object.fromEntries(names.map((n) => [n, m[n]])); };
  const code = {
    ...await from('store.mjs', 'openStore'), ...await from('sent-films.mjs', 'readSentFilmTimeline', 'clipOfRow', 'inferProjectRoot'), ...await from('film-cut.mjs', 'createFilmCut'),
    ...await from('footage/profile-cache.mjs', 'projectClipProfiles'), ...await from('copies.mjs', 'copyIndexOf'), ...await from('visual-search.mjs', 'picturesByClip'),
    ...await from('footage-analysis.mjs', 'queryFootage', 'parseFootageQuery'), ...await from('footage/together.mjs', 'retakesView', 'detectTakeGroups'),
    ...await from('assemble.mjs', 'assembleBeatFit', 'parseAssembleQuery'), ...await from('where-else.mjs', 'whereElse'), ...await from('newest.mjs', 'fileLinks'), ...await from('next-use.mjs', 'nextUseOf'), ...await from('moments.mjs', 'rankMoments'),
  };
  if (fs.existsSync(path.join(root, 'src/clip-seconds.mjs'))) Object.assign(code, await from('clip-seconds.mjs', 'candidates', 'readClip', 'signsOf', 'worthOf'));
  if (fs.existsSync(path.join(root, 'src/clip-learnt.mjs'))) Object.assign(code, await from('clip-learnt.mjs', 'lessonOf', 'learnFrom'));
  if (fs.existsSync(path.join(root, 'src/fits.mjs'))) Object.assign(code, await from('fits.mjs', 'createFits', 'KINDS', 'INSIDE')); code.insideFits = !!code.INSIDE;
  return code;
}

// The film's clips once each, with when each was filmed, in seconds, and the hour of the day its own time says. fileOf: of Final
// Cut's own entries those whose file is here: each is that clip and no second one, as cut0 counts them.
function clipsOf(code, store, project, fileOf) {
  const profiles = code.projectClipProfiles(store, project, OWNER); const { canonicalOf } = code.copyIndexOf(store, project);
  const same = (id) => { const file = fileOf.get(id) ?? id; return canonicalOf.get(file) ?? file; }; const clips = new Map();
  for (const [id, c] of profiles.clips) {
    if (!['video', 'image'].includes(c.asset.type) || same(id) !== id || store.heldOf(id) === true) continue;
    const time = /\dT\d/.test(c.taken_time ?? '') ? Date.parse(c.taken_time) / 1000 : NaN; const [, h, m] = /T(\d\d):(\d\d)/.exec(c.taken_time ?? '') ?? [];
    const still = c.asset.type === 'image'; const dur = still ? 0 : Number(c.duration_s) || 0;
    clips.set(id, { id, still, dur, from: Number.isFinite(time) ? time : NaN, to: Number.isFinite(time) ? time + dur : NaN, hour: h ? h * 3600 + m * 60 : NaN });
  }
  return { clips, same, profiles };
}
// The clips that show the same moment as some seconds of one: filmed within a minute of them, or by cut0 found to be the same
// thing filmed again, or running on another camera at the time.
function momentsOf(code, store, project, clips) {
  const beside = new Map(); const join = (ids) => { for (const a of ids) { if (!beside.has(a)) beside.set(a, new Set()); for (const b of ids) beside.get(a).add(b); } };
  for (const g of code.retakesView(store, project, { limit: Infinity }, OWNER).retakes) join(g.takes.map((t) => t.asset));
  for (const p of code.detectTakeGroups(store, project, { limit: 1e6 }, OWNER).pairs ?? []) if (p.overlap_s > 0) join(p.takes.map((t) => t.asset));
  return (t) => {
    const out = new Set([t.clip, ...(beside.get(t.clip) ?? [])]); const c = clips.get(t.clip);
    if (Number.isFinite(c?.from)) for (const d of clips.values()) if (d.from - (c.from + t.out) <= MOMENT_S && (c.from + t.in) - d.to <= MOMENT_S) out.add(d.id);
    return out;
  };
}

async function measure() {
  await enter('code');
  const code = await codeOf(o.code);
  await enter('copy');
  const dir = o.work; const all = cloneData(path.join(o.data, 'cut0.db'), path.join(dir, 'all/cut0.db'));
  await enter('open');
  const whole = code.openStore(all);
  // Not named: the film with the most clips.
  o.project ??= whole.db.prepare('SELECT project FROM asset_paths GROUP BY project ORDER BY COUNT(*) DESC LIMIT 1').get()?.project ?? '';
  if (!whole.db.prepare('SELECT 1 FROM projects WHERE id = ?').get(o.project)) throw new Stop('NO_SUCH_FILM');
  await enter('cut');
  const cut = readCut(code, whole, o.project, { name: o.cut, root: o.root });
  if (!cut?.shots.length) throw new Stop('NO_CUT');
  // Most films do not say where their folder is: cut0 finds it.
  const rootOf = o.root ?? code.inferProjectRoot(whole, o.project);
  const files = new Map(); for (const r of whole.db.prepare("SELECT asset, path FROM asset_paths WHERE project = ? AND path LIKE '/%' ORDER BY event").all(o.project)) if (!files.has(r.asset)) files.set(r.asset, r.path);
  const clipOf = code.clipOfRow(whole, o.project, rootOf);
  const fileOf = new Map([...code.fileLinks(whole, o.project).newest].filter(([, file]) => file && whole.inProject(o.project, file)));
  whole.close();
  // Where the caller says that the lists are elsewhere, the whole copy is asked of those too, and not of the film's own folder.
  if (o.root) pointTo(all, o.project, o.root);

  await enter('strip');
  const base = cloneData(all, path.join(dir, 'base/cut0.db')); const { unknown } = onlyMeasured(base, o.project);
  const root = path.join(dir, 'film'); pointTo(base, o.project, root, cut.fps);

  await enter('footage');
  let store = code.openStore(base, { readOnly: true });
  const { clips, same, profiles } = clipsOf(code, store, o.project, fileOf);
  const momentOf = momentsOf(code, store, o.project, clips); const pictured = new Set(code.picturesByClip(store, o.project).of.keys());
  const pool = [...clips.values()];
  // Every picture of the cut, with its clip as the footage names it, and why one is not measured.
  const pics = cut.shots.filter((s) => s.kind === 'pic').sort((a, b) => a.film_in_s - b.film_in_s || a.index - b.index).map((s) => ({ index: s.index, part: s.part, row: s.row, clip: s.asset ? same(s.asset) : null, in: s.src_in_s, out: s.src_out_s, at: s.film_in_s, long: s.duration_s, rec: s.rec_in }));
  // Of pictures that lie over others the film's list of shots has none.
  const over = cut.parts.reduce((n, p) => n + (p.rows?.rows ?? []).filter((r) => r.kind?.toLowerCase() === 'pic' && Number(r.lane)).length, 0);
  const left = { no_clip: 0, held: 0, no_seconds: 0, over };
  const known = pics.filter((s) => { if (!s.clip || !clips.has(s.clip)) { left[s.clip && store.heldOf(s.clip) === true ? 'held' : 'no_clip']++; return false; } if (!clips.get(s.clip).still && !(s.out > s.in)) { left.no_seconds++; return false; } return true; });
  if (known.length < 2) throw new Stop('TOO_FEW_SHOTS');
  // The scenes are of all that was filmed, also of what is held back: who holds a clip back later moves no shot to the other side.
  let every = clips;
  if (store.db.prepare("SELECT 1 FROM events WHERE kind = 'hold' LIMIT 1").get()) { const st = code.openStore(withoutHolds(base, path.join(dir, 'every/cut0.db')), { readOnly: true }); every = clipsOf(code, st, o.project, fileOf).clips; st.close(); }
  const { scenes, gap_min } = scenesOf(known, every); const aside = asideOf(scenes);
  const uses = new Map(); for (const s of known) uses.set(s.clip, (uses.get(s.clip) ?? 0) + 1);
  const songs = new Map(cut.parts.map((p) => [p.name, (p.rows?.rows ?? []).filter((r) => r.kind?.toLowerCase() === 'snd' && (r.role === 'music' || /\/music\//.test(r.file ?? ''))).map((r) => ({ from: Number(r.rec_in), to: Number(r.rec_out), in: Number(r.src_in) || 0, clip: clipOf(r.file || '', r.media || '') })).filter((r) => r.clip && r.to > r.from)]));
  const shots = known.map((s, i) => {
    const c = clips.get(s.clip); const [prev, next] = [known[i - 1] ?? null, known[i + 1] ?? null];
    const song = songs.get(s.part)?.find((r) => r.from <= s.rec && r.to > s.rec) ?? null;
    return {
      ...s, i, scene: scenes[i], aside: aside[i], truth: { clip: s.clip, in: c.still ? 0 : s.in, out: c.still ? 0 : s.out, still: c.still, long: c.dur, moment: momentOf({ clip: s.clip, in: s.in ?? 0, out: s.out ?? 0 }) },
      place: { index: s.index, part: s.part, at_s: s.at, long: s.long, prev, next, song: song ? { clip: song.clip, at_s: song.in + (s.rec - song.from) / cut.fps } : null, hole: `b${900001 + i}` },
      stays: scenes[i] === scenes[i - 1] || scenes[i] === scenes[i + 1], again: uses.get(s.clip) > 1, joined: prev?.clip === s.clip || next?.clip === s.clip, edge: prev?.part !== s.part || next?.part !== s.part,
    };
  });
  // What was measured of the clips the cut plays and of those it does not: a kind of record only the first have tells of the cut by itself.
  const byFile = new Set(store.db.prepare("SELECT DISTINCT asset FROM asset_paths WHERE project = ? AND path NOT LIKE 'fcp://%'").all(o.project).map((r) => r.asset));
  const has = { file: (c) => byFile.has(c.asset.id), described: (c) => c.facts.some((f) => f.kind === 'vlm_shot'), pictures: (c) => pictured.has(c.asset.id), camera: (c) => c.facts.some((f) => f.kind === 'camera_motion'), faces: (c) => c.facts.some((f) => f.kind === 'face_appearance'), speech: (c) => c.facts.some((f) => f.kind === 'speech') };
  const share = (test, used) => { const l = pool.filter((c) => uses.has(c.id) === used); return l.length ? l.filter((c) => test(profiles.clips.get(c.id))).length / l.length : null; };
  const known_of = Object.fromEntries(Object.entries(has).map(([k, t]) => [k, { used: share(t, true), unused: share(t, false) }]));
  store.close();
  await say({ film: {
    clips: pool.length, videos: pool.filter((c) => !c.still).length, timed: pool.filter((c) => Number.isFinite(c.from)).length, pics: pics.length, shots: shots.length, left, scenes: new Set(scenes).size, gap_min, used: uses.size, unknown,
    aside: shots.filter((s) => s.aside).length, aside_scenes: new Set(shots.filter((s) => s.aside).map((s) => s.scene)).size, seams: shots.filter((s, i) => i && s.aside !== shots[i - 1].aside).length,
    stays: shots.filter((s) => s.stays).length, again: shots.filter((s) => s.again).length, joined: shots.filter((s) => s.joined).length, moment: shots.reduce((n, s) => n + s.truth.moment.size, 0) / shots.length, known_of,
  } });

  // ---------- the questions ----------

  const rows = new Map(); const row = (way) => { if (!rows.has(way)) rows.set(way, []); return rows.get(way); };
  const NONE = (s) => ({ clip: null, shown: null, moment: null, ...(s.truth.still ? {} : { seconds: null }) });
  async function ask(way, x, s, at, fn, group = way) {
    await listen(); let r = null; let how = 'answered'; let where = null;
    const t = process.cpuUsage();
    try { r = await fn(x, s.place); } catch (e) { how = isNo(e) ? 'not_asked' : 'failed'; where = whereOf(e); }
    const u = process.cpuUsage(t); const ms = (u.user + u.system) / 1000; const fresh = !x.met.has(group); x.met.add(group);
    const pieces = Array.isArray(r) ? r : r?.pieces ?? null;
    if (how === 'answered') how = pieces === null ? 'not_asked' : pieces.length ? how : 'nothing';
    const p = r?.place; const there = !p || (Math.abs(p.at_s - s.at) < 0.25 && Math.abs(p.long_s - s.long) < 0.1 && p.after === (s.place.prev?.index ?? null) && p.before === (s.place.next?.index ?? null));
    const list = pieces?.map((p) => ({ ...p, clip: same(p.clip), takes: (p.takes ?? []).map((k) => ({ clip: same(k.clip) })) })) ?? null;
    row(way).push({ at, ms, fresh, where, shot: s.index, scene: s.scene, aside: s.aside, stays: s.stays, again: s.again, edge: s.edge, how, there, well: r?.well ?? null, values: { ...valuesOf(list ? ranksOf(list, s.truth) : NONE(s)), ...(list ? { clips_5: clipsIn(list) } : {}) } });
  }
  const ready = (st, extra = {}) => {
    const x = { store: st, project: o.project, code, clips, pool, same, met: new Set(), ...extra };
    x.profiles = () => code.projectClipProfiles(st, o.project, OWNER); x.pictures = () => code.picturesByClip(st, o.project);
    if (code.createFits) x.fits = code.createFits({ store: st, filmCut: code.createFilmCut({ store: st, followed: null }) });
    return x;
  };

  await enter('holes');
  // cut0's own read of a hole is asked of versions, one for each shot: the shot before it, nothing, and the shot after it.
  const holesFile = cloneData(base, path.join(dir, 'holes/cut0.db'));
  const frames = (s) => Math.max(1, Math.round(s.long * cut.fps));
  const stand = (s, at) => ({ num: String(at), media: files.get(s.clip) ?? s.clip, asset: s.clip, in: clips.get(s.clip).still ? 0 : s.in, out: clips.get(s.clip).still ? s.long : s.out, rec: [at, at + frames(s)] });
  putHoles(holesFile, o.project, shots.filter((s) => s.place.prev && s.place.next).map((s) => { const a = stand(s.place.prev, 0); return { branch: s.place.hole, fps: cut.fps, shots: [a, stand(s.place.next, a.rec[1] + frames(s))] }; }));
  const holesStore = code.openStore(holesFile, { readOnly: true }); const nextUse = code.nextUseOf(holesStore, o.project, OWNER); const holes = (b) => nextUse.holes(b, null);

  await enter('ask');
  const first = o.part === 0; if (first) for (const s of shots) row('a guess').push({ at: s.i, shot: s.index, scene: s.scene, aside: s.aside, stays: s.stays, again: s.again, edge: s.edge, values: guessOf(pool.length, s.truth, s.long) });
  // What the shots that are left teach of the seconds this person takes, without any of the scene that is asked about: its shots go together.
  const lessons = new Map();
  const learntOf = (x, hidden, scene) => {
    if (!code.learnFrom) return null; const known_ = (x.learned ??= new Map()); if (known_.has(scene)) return known_.get(scene);
    const lesson = (y) => { if (!lessons.has(y.index)) { const read = (x.secondsRead ??= new Map()); if (!read.has(y.clip)) read.set(y.clip, code.readClip(x.store, x.project, y.clip)); const c = read.get(y.clip); lessons.set(y.index, c ? code.lessonOf(c, y.in, y.out) : null); } return lessons.get(y.index); };
    const out = code.learnFrom(shots.filter((y) => !y.truth.still && !hidden.has(y.index) && y.scene !== scene).map(lesson)); known_.set(scene, out); return out;
  };
  const seconds = new Map(); const secondsRow = (way) => { if (!seconds.has(way)) seconds.set(way, []); return seconds.get(way); };
  const worlds = Math.max(1, Math.min(o.worlds, shots.length)); let done = 0; let lost = 0; const signs = [];
  const second = code.createFits && !o.today && o.hidden; const mine = (s) => isMine(s.i % worlds, o); const of = shots.filter(mine).length + (second ? shots.filter((s) => isMine(s.i, o)).length : 0);
  const ways = Object.entries(WAYS).filter(([n]) => !o.only || o.only.includes(n));
  const fitWays = code.createFits && !o.today && !o.seconds ? [['fits', {}], ['fits, all kinds alike', { weights: 'even' }], ...(o.kinds ? (code.KINDS ?? []).map((k) => [`fits without ${typeof k === 'string' ? k : k.kind ?? k.name ?? k.id}`, { without: [typeof k === 'string' ? k : k.kind ?? k.name ?? k.id] }]) : [])] : [];
  const fitSeconds = code.createFits && !o.today ? Object.entries(FIT_SECONDS).filter(([n, { own, more, most }]) => (!o.only || (o.seconds ? o.only.includes(n) : !more && !most)) && (!own || code.insideFits)) : [];
  for (let w = 0; w < worlds; w++) {
    if (!isMine(w, o)) continue;
    const gone = shots.filter((s) => s.i % worlds === w); const hidden = new Set(gone.map((s) => s.index));
    writeCut(root, cut, hidden, { words: o.words, fileOf: (id) => files.get(id) ?? null, clipOf });
    store = code.openStore(base, { readOnly: true });
    // Read back as cut0 reads it: these shots are gone, or no number means anything; of the others it is told how many are not where they were.
    const back = code.readSentFilmTimeline(store, o.project, { name: null, lists: true }).shots.filter((s) => s.kind === 'pic' && s.asset); const at = (s) => `${s.asset} ${Math.round(s.film_in_s * 100)}`; const now = new Set(back.map(at));
    const was = cut.shots.filter((s) => s.kind === 'pic' && s.asset); if (was.some((s) => hidden.has(s.index) && now.has(at(s)))) throw new Stop('NOT_HIDDEN');
    lost = Math.max(lost, was.filter((s) => !hidden.has(s.index) && !now.has(at(s))).length);
    const times = new Map(); for (const s of shots) if (!hidden.has(s.index)) times.set(s.clip, (times.get(s.clip) ?? 0) + 1);
    const x = ready(store, { times, used: new Set(times.keys()), holes });
    try {
      for (const s of gone) {
        const at = w * shots.length + s.i;
        for (const [n, fn] of ways) await ask(n, x, s, at, fn);
        for (const [n, more] of fitWays) await ask(n, x, s, at, askFits(more), 'fits');
        if (!s.truth.still) {
          const c = clips.get(s.clip); const own = { learnt: learntOf(x, hidden, s.scene), used: shots.filter((y) => !hidden.has(y.index) && y.clip === s.clip).map((y) => [y.in, y.out]), place: s.place }; const sec = [...Object.entries(SECONDS).filter(([n]) => !o.only || o.only.includes(n)).map(([n, fn]) => [n, () => fn(x, c, s.long, own)]), ...(x.fits?.seconds ? fitSeconds.map(([n, how]) => [n, () => askSeconds(how)(x, c, s.place)]) : [])];
          for (const [n, fn] of sec) {
            const list = secondsRow(n); let p = null; let failed = null; try { p = await fn(); } catch (e) { failed = whereOf(e); }
            // Several pieces at once: the nearest of them counts, beside as many guesses that lie evenly over the clip.
            if (Array.isArray(p)) p = p.length ? p.reduce((a, b) => { const v = (q) => (sameSeconds(q.from_s, q.to_s, s.in, s.out) ? 0 : 1e6) + Math.abs(q.from_s - s.in); return v(b) < v(a) ? b : a; }) : null;
            const base_ = { at, shot: s.index, scene: s.scene, aside: s.aside, free: Math.max(0, c.dur - (s.out - s.in)), failed };
            list.push(p ? { ...base_, in_off: Math.abs(p.from_s - s.in), out_off: Math.abs(p.to_s - s.out), long_off: Math.abs((p.to_s - p.from_s) - (s.out - s.in)), same: sameSeconds(p.from_s, p.to_s, s.in, s.out) ? 1 : 0 } : { ...base_, in_off: null });
          }
        }
        // Of the seconds that were taken, how each single sign stands among all seconds of this clip: only of the shots that are not held aside.
        if (o.signs && code.signsOf && !s.truth.still && !s.aside && clips.get(s.clip).dur - (s.out - s.in) > 1) {
          const read = (x.signsRead ??= new Map()); if (!read.has(s.clip)) read.set(s.clip, code.readClip(store, o.project, s.clip));
          if (read.get(s.clip)) for (const r of signRanks(code, read.get(s.clip), s.in, s.out)) signs.push({ at: w * shots.length + s.i, scene: s.scene, ...r });
        }
        await say({ done: ++done, of });
      }
    } finally { store.close(); }
  }
  holesStore.close();
  // What a guess is off: the shot anywhere in its clip, all places alike, worked out.
  if (first) for (const s of shots.filter((y) => !y.truth.still)) {
    const c = clips.get(s.clip); const len = s.out - s.in; const room = Math.max(0, c.dur - len); let off = 0; let ok = 0; const N = 200;
    for (let i = 0; i < N; i++) { const a = room * ((i + 0.5) / N); off += Math.abs(a - s.in); if (sameSeconds(a, a + len, s.in, s.out)) ok++; }
    secondsRow('a guess').push({ at: s.i, shot: s.index, scene: s.scene, aside: s.aside, free: room, in_off: off / N, out_off: off / N, long_off: 0, same: ok / N });
  }

  // The same questions of the whole copy, where the shot is there and fits is told to look away: more right here than above is a leak.
  if (second) {
    await enter('hidden');
    const st = code.openStore(all, { readOnly: true }); const x = ready(st, { cut: o.cut });
    try { for (const s of shots.filter((y) => isMine(y.i, o))) { await ask('fits told to look away', x, s, s.i, askHidden()); await ask('fits told to look away, with the reason written for the shot', x, s, s.i, askHidden({ reason: true }), 'fits told to look away'); await say({ done: ++done, of }); } } finally { st.close(); }
  }
  await enter('count');
  await say({ lost, rows: [...rows], seconds: [...seconds], signs, kinds: (code.KINDS ?? []).length, has_fits: !!code.createFits });
}

try { await measure(); await say({ end: true }); process.exit(0); } catch (e) {
  const known = e instanceof Stop ? e.code : /SQLITE|database/i.test(e?.code ?? e?.message ?? '') ? 'DATABASE' : e?.code && /^E[A-Z]+$/.test(e.code) ? e.code : isNo(e) ? 'REFUSED' : 'FAULT';
  await say({ stopped: known, stage, where: whereOf(e) }); process.exit(1);
}
