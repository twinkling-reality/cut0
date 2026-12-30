// A clip taken in that may be another file of a recording cut0 already holds: an edit's own copy, a proxy,
// the same clip from a second place.
//
//   twin     looks at both before any analysis but the words (copy-look.mjs) and keeps what it found on the new clip, as
//            copy.of: which clip it is a copy of, how much later it shows the same, and by what.
//   carried  wraps each dear step: on a copy it writes what that step found in the first clip, at the same
//            moments of this one, instead of measuring it again. The run names the clip and the run it
//            came from (carried_from), and each record names the one it was read off (derived).
//
// The very same file in another film of this Mac is no copy: what was heard in it there is written here (readBefore).
//
// The link is looked at once more over the whole clip before anything is carried, when both are measured
// from end to end. When that says no, the link is undone and every step does its own work.
//
// What a cloud model said of the very same file for another film of this Mac is written here too (saidBefore): it was
// paid for, and its stills went once.
//
// A held clip is looked at too, since its other files are held with it, and so is one that cannot be told from
// it (held-copies.mjs). A new file is looked at beside every held clip it may be a file of before it is written
// down at all (takeIn).
import fs from 'node:fs';
import { alikeAtAll, glance, later, lookAt, mayBe } from '../../copy-look.mjs';
import { partDone } from '../../heavy/job.mjs';
import { heldSince, holdsNow, leftOpen } from '../../held-copies.mjs';
import { seconds } from '../../time.mjs';
import { extractorActor, VERSION } from '../../store.mjs';
import { gridOf, round6, snap, toRange } from '../../records.mjs';
import { cloudModelOf, sameQuestion } from '../../stills-sent.mjs';
import { vlmSearchText } from '../../vlm.mjs';

const TOOL = 'cut0 copy look';
// The steps whose work is carried over. Each is one run of the extractor cut0.<step>.
const CARRIED = ['sound', 'speech', 'vision', 'faces', 'faces-reid', 'music', 'segment', 'vlm', 'visual-embed', 'follow'];
// Steps that look at the picture: what was seen in a small file is not taken for what a bigger one shows.
const PICTURES = new Set(['vision', 'faces', 'faces-reid', 'vlm', 'visual-embed', 'follow']);
// Which program hears what is said in a clip: the same file in a second film is not listened to again (readBefore).
const HEARD_BY = { sound: 'SoundAnalysis', speech: 'SpeechTranscriber' };
const SEEN_AT = 768; // pixels of the long side the sharpest of them looks at
const SOUNDS = new Set(['sound', 'speech', 'music']); // steps that hear only: their times go by the sound
// For one new clip: the clips of its length and shape whose small picture is held against its own, the nearest
// in length first, and how many of those that are alike at all are looked at from place to place.
const MOST_GLANCES = 60;
const MOST_LOOKS = 12;
const NEAR = 0.05; // seconds: within it the newer clip goes first
const GLANCES = 5000; // clips whose one small picture (5 KB) is kept in memory: a start looks at all of a film once

const long = (a) => Math.max(a?.width ?? 0, a?.height ?? 0);
const exactly = (a) => { try { return seconds(a.duration_exact ?? a.duration).toNumber(); } catch { return Number(a.duration) || 0; } };
const soundOf = (a) => (a.sound && a.sound_status !== 'no decoder' && a.media?.sound_status !== 'no decoder' ? a.sound.stream ?? 0 : null);

export function createCopyHandlers(ctx, { sideBySide = lookAt } = {}) {
  const { store, sourceFile, localFile, ownFile, log } = ctx;
  ctx.takeIn = takeIn;
  ctx.candidates = candidates;
  ctx.waitForSource = waitForSource;
  ctx.carry = carry;
  ctx.sourceFor = sourceFor;
  ctx.saidBefore = saidBefore;
  const glances = new Map();
  const actor = (tool = TOOL) => extractorActor('copy', tool, VERSION);

  const linkOf = (project, id) => store.listObservations({ project, asset: id, name: 'copy.of', full: true })[0]?.value ?? null;
  // The clip a copy is linked to, when the link stands and neither is held, whole or in part: what is held
  // is never read off another clip.
  function sourceFor(project, id) {
    const link = linkOf(project, id);
    if (!link?.of || !store.inProject(project, link.of) || store.heldOf(id) || store.heldOf(link.of)) return null;
    return { link, source: store.getAsset(link.of) };
  }

  // Where a clip can be read. One that he holds back also while its folder is out of the film: a file of it that
  // comes in is held with it.
  const fileOfClip = (project, id) => localFile(project, id)
    ?? (store.heldOf(id) ? store.assetPaths(id, null, { ever: true }).map((p) => p.path).find((f) => f.startsWith('/') && ownFile(f) && fs.existsSync(f)) : null) ?? null;
  const clipOf = (asset) => ({ duration: exactly(asset), rate: asset.rate, width: asset.width, height: asset.height });
  // Clips of the film taken in before this one that have its length and shape: every held one, and those
  // of the others that are no copies themselves. None for a file that is held with the clip it is linked to.
  function candidates(project, asset, held = false) {
    if (asset?.type !== 'video' || (store.heldOf(asset.id) && linkOf(project, asset.id)?.of)) return [];
    const mine = clipOf(asset);
    if (!(mine.duration > 0)) return [];
    const at = store.db.prepare('SELECT min(event) AS e FROM asset_paths WHERE project = ? AND asset = ?');
    const born = at.get(project, asset.id)?.e ?? Infinity;
    const all = (held ? store.filesHeld().filter((id) => store.assetPaths(id, null, { ever: true }).some((p) => p.project === project)).map((id) => store.getAsset(id)).filter((a) => a?.type === 'video') : store.listAssets(project, { type: 'video' }))
      .filter((a) => a.id !== asset.id && mayBe(mine, clipOf(a)))
      .map((a) => ({ asset: a, off: Math.round(Math.abs(exactly(a) - mine.duration) / NEAR), born: at.get(project, a.id)?.e ?? 0 }))
      .filter((c) => c.born < born)
      .map((c) => ({ ...c, held: !!store.heldOf(c.asset.id) }))
      .sort((x, y) => y.held - x.held || x.off - y.off || y.born - x.born);
    // Whether it is a copy itself and where its file is, which are looked up clip by clip, only as far down the list as it is read.
    const out = [];
    for (const c of all) {
      if (!c.held && out.length >= MOST_GLANCES) break;
      if ((c.held || !linkOf(project, c.asset.id)?.of) && fileOfClip(project, c.asset.id)) out.push(c.asset);
    }
    return out;
  }

  const input = (project, asset, file = null) => ({ ...clipOf(asset), file: file ?? fileOfClip(project, asset.id) ?? sourceFile(project, asset.id), stream: asset.plan?.video ?? 0, sound: soundOf(asset) });
  async function glanceOf(project, asset) {
    const key = asset.id;
    if (!glances.has(key)) {
      const picture = await glance(input(project, asset));
      if (glances.size >= GLANCES) glances.delete(glances.keys().next().value);
      glances.set(key, picture);
    }
    return glances.get(key);
  }

  async function twin(job) {
    try { return await look(job); } catch (e) {
      if (e?.name === 'AbortError' || e?.missing || e?.broken) throw e;
      // What keeps the file from being read is said by the steps that follow.
      log(`${job.ref} could not be looked at for being a copy: ${String(e?.message ?? e).split('\n')[0]}`);
      return { status: 'skipped', note: 'it could not be looked at for being a copy: it is analysed on its own' };
    }
  }
  // Looks at a file beside each of these clips, until one is the same recording: { found, looked }.
  async function beside(project, asset, others, file = null) {
    const looked = [];
    let looks = 0;
    const mine = file ? await glance(input(project, asset, file)) : await glanceOf(project, asset);
    for (const other of others) {
      if (!alikeAtAll(mine, await glanceOf(project, other).catch(() => null))) { looked.push({ asset: other.id, same: false }); continue; }
      if (looks >= MOST_LOOKS && !store.heldOf(other.id)) continue;
      looks += 1;
      const seen = await sideBySide(input(project, other), input(project, asset, file));
      partDone();
      looked.push({ asset: other.id, same: seen.same, pictures: seen.pictures, sound: seen.sound });
      if (seen.same) return { found: { other, seen }, looked };
    }
    return { found: null, looked };
  }
  const keep = (project, asset, { found, looked }) => store.observe(store.startRun(actor(), project, { asset: asset.id, params: { clips: looked.length } }), [{
    name: 'copy.of',
    value: found ? { of: found.other.id, offset_s: found.seen.offset_s, sound_offset_s: found.seen.sound_offset_s, by: byOf(found.seen), numbers: found.seen.numbers, looked } : { of: null, looked },
  }]);

  // Writes a file down. What the look found beside the held clips goes in with it, so that another file of one,
  // and one that may be, is held in the write that says it is there: no read comes between.
  async function takeIn(env, project, file) {
    let said = null;
    const asset = { ...file.probe, id: file.id, type: file.type };
    const held = store.hasHolds() && store.heldOf(file.id) !== true ? candidates(project, asset, true) : [];
    if (held.length) {
      try { said = await beside(project, asset, held, file.path); } catch (e) { log(`a new file could not be looked at beside what is held: ${String(e?.message ?? e).split('\n')[0]}`); }
    }
    return store.atomic(() => {
      const written = store.recordAsset(env, project, file);
      if (said?.found || said?.looked.some((x) => leftOpen(store, file.id, x.asset, x))) keep(project, asset, said);
      if (file.type === 'video') saidBefore(project, file.id);
      return written;
    });
  }

  async function look(job) {
    const asset = store.getAsset(job.ref);
    const others = candidates(job.project, asset);
    if (!others.length) return { status: 'skipped', note: 'no clip of its length and shape is here' };
    const held = holdsNow(store);
    const { found, looked } = await beside(job.project, asset, others);
    keep(job.project, asset, { found, looked });
    for (const id of heldSince(store, held)) ctx.holdChanged(id);
    if (found && store.heldOf(asset.id)) return { note: 'another file of a clip that is held back: held with it' };
    // Where both are measured from end to end already, the later look is now, not when something is carried.
    const link = found && sourceFor(job.project, asset.id);
    if (link && [found.other, asset].every((a) => contours(job.project, a.id).motion) && !stands(job.project, asset, link)) return { note: `looked like ${found.other.id}, and parts ways with it further on: not a copy` };
    if (!found) return { note: `looked at ${looked.length} ${looked.length === 1 ? 'clip' : 'clips'} of its length: not a copy` };
    store.atomic(() => { for (const kind of CARRIED) waitForSource(job.project, asset.id, kind); });
    return { note: `the same recording as ${found.other.id}: what was found there is carried over` };
  }

  // A queued step of a copy waits for what the later look needs, and for the same step of the first clip.
  function waitForSource(project, id, kind, job = store.jobFor(kind, id, project)) {
    if (job?.status !== 'queued') return;
    const from = sourceFor(project, id);
    if (!from) return;
    const waits = [[id, 'loudness'], [id, 'motion'], [from.source.id, 'loudness'], [from.source.id, 'motion'], [from.source.id, kind]];
    for (const [ref, k] of waits) { const dep = store.jobFor(k, ref, project); if (dep && dep.id !== job.id) store.waitOn(job.id, dep.id); }
  }

  const contours = (project, id) => {
    const get = (name) => store.listObservations({ project, asset: id, name, full: true })[0] ?? null;
    return { loud: get('loudness.momentary'), motion: get('motion.ydif') };
  };
  // The later look: once, when both clips are measured from end to end. True when the link stands.
  function stands(project, asset, { link, source }) {
    if (link.whole) return true;
    const [a, b] = [contours(project, source.id), contours(project, asset.id)];
    const of = (c) => ({ loud: c.loud?.value ?? null, motion: c.motion?.value ?? null });
    const said = later(of(a), of(b), { duration: Math.min(exactly(source), exactly(asset)), offset_s: link.offset_s, sound_offset_s: link.sound_offset_s });
    const run = store.startRun(actor(), project, { asset: asset.id, params: { whole: true } });
    const derived = [a.loud, a.motion, b.loud, b.motion].filter(Boolean).map((o) => o.id);
    store.observe(run, [{
      name: 'copy.of', derived,
      value: said.same ? { ...link, whole: said.numbers }
        : { of: null, undone: { of: link.of, why: said.why, numbers: said.numbers }, looked: link.looked.map((x) => (x.asset === link.of ? { ...x, same: false } : x)) },
    }]);
    if (!said.same) log(`${asset.id} is no copy of ${link.of} after all: their ${said.why === 'sound' ? 'sound' : 'pictures'} part ways. It is analysed on its own.`);
    return said.same;
  }

  // The runs of a step on the first clip that may be read for this one: the newest, made from the whole
  // clip with nothing silenced. A description is one for each way it was asked for, and for each cloud model,
  // but where only clips that none has described are asked about (only_new).
  function runsOf(project, source, kind, data) {
    const rows = store.db.prepare('SELECT id, params, tool, version FROM runs WHERE project = ? AND asset = ? AND extractor = ? ORDER BY event DESC').all(project, source.id, `cut0.${kind}`)
      .map((r) => ({ ...r, params: JSON.parse(r.params || '{}') }));
    const cloud = data.backend === 'cloud';
    const asked = kind === 'vlm' ? { pass: data.pass === 'moment' ? 'moment' : 'clip', model: cloud && !data.only_new ? cloudModelOf(store, project) : null } : null;
    const fits = (r) => !asked || ((r.params.backend ?? 'local') === (cloud ? 'cloud' : 'local') && !r.params.moment_range && sameQuestion(r.params, asked));
    const newest = rows.find(fits);
    return newest && !newest.params.held?.length && !newest.params.muted?.length ? newest : null;
  }

  function carry(kind, project, id, data = {}) {
    if (data.force === true || Array.isArray(data.moment_range)) return null;
    const asset = store.getAsset(id);
    const from = sourceFor(project, id);
    if (!from) return null;
    const { link, source } = from;
    // A reference is measured in a way of its own with its moments.
    if (kind === 'segment' && store.assetPaths(id, project).some((p) => p.reference)) return null;
    if (PICTURES.has(kind) && long(source) < Math.min(SEEN_AT, long(asset))) return null;
    if (!stands(project, asset, from)) return null;
    const offset = SOUNDS.has(kind) ? link.sound_offset_s ?? link.offset_s : link.offset_s;
    const shift = timesOf(asset, offset);
    const note = `carried over from ${source.id}, the same recording`;
    if (kind === 'visual-embed') return carryEmbeddings(project, source, asset, shift, note);
    const run = runsOf(project, source, kind, data);
    if (!run) return null;
    // Asked a second time for what was already carried: this clip is then measured itself.
    const own = runsOf(project, asset, kind, data);
    if (own && (kind === 'vlm' || own.params.carried_from?.run === run.id)) return null;
    const items = [];
    for (const o of store.listObservations({ project, run: run.id, latest: false, full: true, limit: 1e6 })) {
      const about = shift.about(o.about);
      if (about === null) continue;
      items.push({ name: o.name, about, class: o.class, derived: [o.id], value: once(shift.value(o.value)), ...(o.text ? { text: o.text } : {}) });
    }
    const carried = store.startRun(extractorActor(kind, run.tool, run.version), project, {
      asset: id, params: { ...shift.value(unpaid(run.params)), carried_from: { asset: source.id, run: run.id, offset_s: offset } },
    });
    if (items.length) store.observe(carried, items);
    return { note: `${note} (${items.length} records)`, data: { carried_from: source.id } };
  }

  // What was heard in the very same file for another film, written for this one too: it would hear the same again. Only what the
  // programs that listen here now heard in all of it, with nothing silenced, and nothing of a clip that is held. The film it
  // was read for is not named, and no record of it: what a film has names its own records alone.
  async function readBefore(kind, tool, { project, ref, data }) {
    const none = () => !store.db.prepare('SELECT 1 FROM runs WHERE project = ? AND asset = ? AND extractor = ? LIMIT 1').get(project, ref, `cut0.${kind}`);
    if (data?.force === true || store.heldOf(ref) || !none()) return null;
    const found = store.db.prepare('SELECT id, project, params, tool, version FROM runs WHERE asset = ? AND extractor = ? AND project <> ? ORDER BY event DESC LIMIT 1').get(ref, `cut0.${kind}`, project);
    const { carried_from: from, held, muted, ...params } = JSON.parse(found?.params || '{}');
    if (!found || from || held?.length || muted?.length) return null;
    const env = await ctx.actor(kind, tool);
    if (env.tool !== found.tool || env.version !== found.version) return null;
    const [gate] = kind === 'speech' ? store.listObservations({ project, asset: ref, name: 'sound.speech' }) : [];
    if (kind === 'speech' && !gate) return null;
    const items = store.listObservations({ project: found.project, run: found.id, latest: false, full: true, limit: 1e6 })
      .map((o) => ({ name: o.name, about: o.about?.in === undefined ? { asset: ref } : { asset: ref, in: o.about.in, out: o.about.out }, class: o.class, value: o.value, derived: gate ? [gate.id] : [], ...(o.text ? { text: o.text } : {}) }));
    return store.atomic(() => {
      if (store.heldOf(ref) || !none()) return null;
      const run = store.startRun(env, project, { asset: ref, params: { ...params, ...(held ? { held, muted } : {}), read_before: true } });
      if (items.length) store.observe(run, items);
      return { note: `this file was listened to before (${items.length} records)` };
    });
  }

  function carryEmbeddings(project, source, asset, shift, note) {
    const rows = store.db.prepare('SELECT t, model, dim, vec FROM visual_embeddings WHERE project = ? AND asset = ?').all(project, source.id);
    const mine = store.db.prepare('SELECT count(*) AS c FROM visual_embeddings WHERE project = ? AND asset = ?').get(project, asset.id).c;
    if (!rows.length || mine) return null;
    const put = store.db.prepare('INSERT OR REPLACE INTO main.visual_embeddings (project, asset, t, model, dim, vec, created) VALUES (?, ?, ?, ?, ?, ?, ?)');
    const now = new Date().toISOString();
    store.atomic(() => { for (const r of rows) put.run(project, asset.id, shift.at(r.t), r.model, r.dim, r.vec, now); });
    return { note: `${note} (${rows.length} pictures)`, data: { carried_from: source.id } };
  }

  // What cloud models said of the very same file for the other films of this Mac, written for this one too: how many answers.
  // To each question, the whole clip and each moment of it, the last answer, where this film has none of its own. `asked`: that
  // of one model to one question alone, in place of asking it again. Nothing of a clip that is held, whole or in part, and nothing
  // that was read off another file. The film it was said for is not named, and no record of it. A clip that is out of that film
  // since was described all the same, so the tables themselves are read (clips-out.mjs).
  function saidBefore(project, id, asked = null) {
    if (store.heldOf(id)) return 0;
    const answers = (films, ...args) => store.db.prepare(`SELECT id, project, tool, version, params FROM main.runs AS r WHERE project ${films} AND extractor = 'cut0.vlm' AND asset = ?
      AND json_extract(params, '$.backend') = 'cloud' AND EXISTS (SELECT 1 FROM main.observations o WHERE o.run = r.id AND o.name = 'vlm.shot') ORDER BY event DESC`).all(...args).map((r) => ({ ...r, params: JSON.parse(r.params) }));
    const mine = asked ? [] : answers('= ?', project, id);
    const found = [];
    for (const r of answers('IN (SELECT id FROM projects WHERE id <> ?)', project, id)) {
      const question = { pass: r.params.pass ?? 'clip', momentRange: r.params.moment_range ?? null };
      if (r.params.carried_from || (asked && !sameQuestion(r.params, asked)) || [...mine, ...found].some((x) => sameQuestion(x.params, question))) continue;
      found.unshift(r);
    }
    if (!found.length) return 0;
    const of = store.db.prepare('SELECT t_in, t_out, name, class, value FROM main.observations WHERE run = ? ORDER BY event');
    return store.atomic(() => {
      for (const r of found) {
        const run = store.startRun(extractorActor('vlm', r.tool, r.version), project, { asset: id, params: { ...unpaid(r.params), read_before: true } });
        store.observe(run, of.all(r.id).map((o) => {
          const value = once(JSON.parse(o.value));
          return { name: o.name, about: o.t_in === null ? { asset: id } : { asset: id, in: o.t_in, out: o.t_out }, class: o.class, value, text: vlmSearchText(value) };
        }));
      }
      return found.length;
    });
  }

  // A step that first asks whether its work is there already, on the clip this one is a copy of.
  const carried = (kind, handler) => async (job) => {
    let done = null;
    try { done = carry(kind, job.project, job.ref, job.data ?? {}); } catch (e) { log(`what ${kind} found could not be carried over to ${job.ref}: ${e.message}. It is measured on its own.`); }
    if (done && kind === 'speech') await ctx.extractor.dropWav?.(`${job.ref}-${job.project}-16k`); // made by a sound step that ran here
    return done ?? handler(job);
  };

  // A step that listens, which first asks whether this file was listened to for another film.
  const heardOnce = (kind, handler) => async (job) => {
    let done = null;
    try { done = await readBefore(kind, HEARD_BY[kind], job); } catch (e) { log(`what was heard in ${job.ref} before could not be used: ${e.message}. It is listened to again.`); }
    if (done && kind === 'speech') await ctx.extractor.dropWav?.(`${job.ref}-${job.project}-16k`);
    return done ?? handler(job);
  };

  return { twin, carried, heardOnce };
}

// What a step cost was paid once, and what it sent was sent once: neither is written a second time.
const PAID = ['cost_usd', 'most_usd', 'sent', 'input_tokens', 'output_tokens', 'cache_creation_input_tokens', 'cache_read_input_tokens', 'wall_ms'];
const unpaid = (params) => Object.fromEntries(Object.entries(params).filter(([k]) => !PAID.includes(k)));
const once = (value) => (value?.cost_usd ? { ...value, cost_usd: 0 } : value);
const byOf = (seen) => [...(seen.sound === 'same' ? ['sound'] : []), ...(['same', 'little'].includes(seen.pictures) ? ['movement'] : []), 'pictures'];

// Times of the first clip as times of the copy: each a little later or earlier, and on the copy's own
// frames. Only fields that hold seconds of the clip are changed, wherever they are in a record.
const ONE = new Set(['t', 't_end', 'from_s', 'to_s', 'in_s', 'out_s', 'peak_s']);
const MANY = new Set(['spans', 'beats', 'downbeats', 'keyframes_s', 'words']);
const FIRST = new Set(['moves']); // rows whose first number is a time (clip.follow)
const TWO = new Set(['stretches', 'lines', 'perhaps']); // rows whose first two are (speech.voice, speech.also)
export function timesOf(asset, offset) {
  const grid = gridOf(asset);
  const end = exactly(asset);
  const at = (t) => round6(Math.max(0, Math.min(end, offset ? snap(seconds(round6(t + offset)), grid).toNumber() : t)));
  const rows = (v, n) => v.map((r) => (Array.isArray(r) ? r.map((x, i) => (i < n && typeof x === 'number' ? at(x) : x)) : value(r)));
  const each = (x) => (Array.isArray(x) ? x.map(each) : typeof x === 'number' ? at(x) : value(x));
  function value(x) {
    if (!offset || x === null || typeof x !== 'object') return x;
    if (Array.isArray(x)) return x.map(value);
    return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, ONE.has(k) && typeof v === 'number' ? at(v) : MANY.has(k) ? each(v) : FIRST.has(k) && Array.isArray(v) ? rows(v, 1) : TWO.has(k) && Array.isArray(v) ? rows(v, 2) : value(v)]));
  }
  function about(a) {
    if (!a || a.in_s === undefined || a.in_s === null) return { asset: asset.id };
    try {
      const r = toRange(asset, Math.max(0, a.in_s + offset), a.out_s + offset);
      return { asset: asset.id, in: r.in.toString(), out: r.out.toString() };
    } catch { return null; } // past the end of this file
  }
  return { at, value, about };
}
