// Agent view builders, record visibility/hold filters, and version-range helpers for door tools.
import { SHOTS } from '../clip-cuts.mjs';
import { MARKS, MARK_WORDS } from '../clip-marks-told.mjs';
import { FOLLOW } from '../clip-tracks.mjs';
import { Refusal, isStr } from '../refusal.mjs';
import { scanSaid } from '../ingest/folder.mjs';
import { footageHere } from '../footage-here.mjs';
import { underHold, recordUnderHold, mutedBy, heardHeld, placementHeld } from '../holds.mjs';
import { ASSET_ID, readTime } from '../records.mjs';
import { PRIVATE } from '../graph.mjs';
import { seconds } from '../time.mjs';
import { outstanding } from '../presence.mjs';
import { versionResultsOf } from '../version-results.mjs';
import { versionShotsOf } from '../version-shots.mjs';
import { createNamedClips } from '../named-clips.mjs';
import { listed } from '../agent-loop/words.mjs';
import { smallFirstOf } from '../first-minute.mjs';
import { beforeLaid, shotsOfVersion, toldTo } from '../before-laid.mjs';
import { besideOf } from '../like-before.mjs';
import { heard, jobTold } from '../own-film.mjs';
import { SPEECH_WITHHELD } from '../speech-switch.mjs';
import { nextUseOf } from '../next-use.mjs';
import { postAt } from '../links.mjs';

export const short = (v, n = 80) => {
  const s = typeof v === 'string' ? v : JSON.stringify(v);
  return s.length > n ? `${s.slice(0, n - 1)}...` : s;
};
export const span = (a) => (a?.in_s !== null && a?.in_s !== undefined ? `${a.asset} ${a.in_s}-${a.out_s} s` : a?.asset ?? 'project');
export const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
// The owner's standing rules an answer carries (door-graph.mjs, told), with how many it leaves out.
export const rulesIn = (told) => (told ? { standing: told.list, ...(told.left ? { standing_left_out: told.left } : {}) } : {});
// The questions a chat took back in a call, said first.
export const tookBack = ({ withdraw: ids }) => (ids?.length ? `Took back ${listed(ids)}: nobody is asked ${ids.length === 1 ? 'it' : 'them'} any more. ` : '');

// What a version is, in words: the part it is of, and what it was made to do.
const whatItIs = (store, project, b) => [b.scene && store.sceneRow(project, b.scene)?.name, b.label, b.direction, b.rationale].filter(Boolean).join('. ');

// What stands against the versions an agent offers (before-laid.mjs): { reply, line }, the reply's `before` by the id of each.
export function againstVersions(store, project, ids, reader) {
  const of = beforeLaid(store, project, reader); const before = {}; const lines = []; const unlooked = { shots: 0, of: 0, clips: 0 }; let shots = 0; let first_minute = null;
  for (const id of ids ?? []) {
    const b = store.getBranch(id); const its = shotsOfVersion(store, b); if (!its.length) continue; shots += its.length;
    const told = toldTo(of(its, b.song?.asset ? [{ asset: b.song.asset, name: null, at_s: null }] : []), { files: false, how: 'Say it in the note of its range', head: `Against ${id}, and nothing is held up by it` });
    const small = smallFirstOf(store, project, its, { of: { branch: id }, id, reader }); if (small) { (first_minute ??= {})[id] = small; lines.push(small); }
    if (told) { before[id] = told.before; lines.push(told.line); for (const k of ['shots', 'clips']) unlooked[k] += told.unlooked?.[k] ?? 0; }
    // What they liked and turned down that is like it: said of the first of them, for a place of the film alone.
    if (id === ids[0]) lines.push(...besideOf(store, project, whatItIs(store, project, b), { reader }));
  }
  return { reply: { ...(unlooked.shots ? { unlooked: { ...unlooked, of: shots } } : {}), ...(Object.keys(before).length ? { before } : {}), ...(first_minute ? { first_minute } : {}) }, line: lines.map((l) => `\n${l}`).join('') };
}

// The asks an answer leaves open, or null: a shot the owner asked back is back only when a version plays
// it (shot-back.mjs).
export function stillOpen(store, ids) {
  const asks = [...new Set(ids)].filter((id) => store.getAsk(id)?.status === 'open');
  return asks.length ? { asks, line: ` ${asks.join(', ')} ${asks.length === 1 ? 'stays' : 'stay'} open until a version plays the shot the owner asked back; your answer is kept with ${asks.length === 1 ? 'it' : 'them'}.` } : null;
}

// The versions a propose made or changed, measured against the owner's standing rules: what they
// break rides back as warnings, never a refusal (version-results.mjs).
const MOST_COUNTED = 4;
export function measuredReply(store, project, reader, records = {}) {
  const list = [...(records.branches ?? []), ...(records.version_states ?? [])].filter((id) => typeof id === 'string' && /^b\d+$/.test(id));
  if (!list.length) return { reply: {}, line: '' };
  let reply = {};
  try { reply = versionResultsOf(store).replyFor(versionResultsOf(store).measureMany(list.map((branch) => ({ project, branch }))), reader); } catch { /* advisory: a write is never refused for it */ }
  // Who and what stands out in them, counted: told by itself, in two lines at most, where the owner has it on.
  const seen = [];
  for (const id of [...new Set(list)].slice(-MOST_COUNTED)) {
    try { for (const x of outstanding(store, project, id, reader)) if (!seen.some((y) => y.text === x.text)) seen.push({ version: id, text: x.text }); } catch { /* advisory */ }
  }
  if (seen.length) reply = { ...reply, counted: seen.slice(0, 2) };
  const n = reply.warnings?.length ?? 0;
  return { reply, line: n ? ` ${plural(n, 'rule')} of the owner's broken in what you made, listed in warnings (advisory, nothing refused).` : '' };
}

// What an agent is asked of the versions it just marked as done and saved without a reason.
export const doneOf = (list) => (Array.isArray(list) ? list.filter((x) => x?.state === 'done').map((x) => x.branch) : []);

// A short form of a long series: counts and ranges, never the samples.
export function summarize(o) {
  const v = o.value;
  if (!v || typeof v !== 'object') return v;
  if (o.name === 'loudness.momentary') { const vals = v.values.filter((x) => x > -120); return { points: v.values.length, step: v.step, max: vals.length ? Math.max(...vals) : null, unit: v.unit }; }
  if (o.name === 'music.heard' || o.name === 'listen.song') return { seconds: v.seconds, step: v.step, voice: v.voice !== null, more: 'in words, with exact seconds: cut0://song' };
  if (o.name === 'motion.ydif') return { frames: v.values.length };
  if (o.name === 'sound.windows') return { windows: v.windows.length };
  if (o.name === 'vision.frames') return { frames: v.frames.length };
  if (o.name === 'speech.voice') return { stretches: v.stretches.length };
  if (o.name === 'speech.also') return { lines: v.lines.length };
  if (o.name === SHOTS) return { frames: v.frames, rate: v.rate, changes: v.changes.length };
  if (o.name === MARKS) return { found: v.pictures.length + v.text.length + v.logos.length };
  if (o.name === MARK_WORDS) return { lines: v.lines.length };
  if (o.name === FOLLOW) return { step: v.step, moves: v.moves.length, people: v.people.length };
  if (o.name === 'music.beats') return { beats: v.beats.length, downbeats: v.downbeats.length, meter: v.meter };
  if (o.name === 'listen.loudness') return { label: v.label, points: v.mix.length, step: v.step, max: Math.max(...v.mix), unit: v.unit };
  return v;
}

export function createDoorViews({ store, ingest, origin, graph, workFolders, log }) {
  // ---------- the version a file is of ----------

  // The version an export names, or null: one of this film this lane may read, with ranges to write.
  function versionNamed(a) {
    if (a.version === undefined || a.version === null) return null;
    if (!isStr(a.version) || !/^b\d+$/.test(a.version)) throw new Refusal({ field: 'version', fix: 'version is the id of the version the file is of ("b12"): read the story for its versions.' });
    const b = store.getBranch(a.version);
    if (!b || b.project !== a.project || !graph.seen(b.project, b.class)) throw new Refusal({ field: 'version', fix: `there is no version ${a.version} in project ${a.project}: read the story for its versions.` }, 404);
    if (!b.ranges.length) throw new Refusal({ field: 'version', fix: `${b.id} has no ranges yet, so there is nothing to write: propose a version with ranges first.` }, 409);
    return b;
  }
  // What a version plays, as the ranges of an export. Where its file says that a shot's sound comes in or
  // ends apart from the picture, the range says so too, as far as the version's movie plays it: inside the
  // clip and the version (preview-plan.mjs). A shot the owner holds part of keeps its sound with the picture,
  // and so does every shot over the owner's own timeline, whose edits are worked out from pictures.
  // said: each shot's in and out as the version's file has them, before they were put on the clip's frames.
  function rangesToWrite(b, base) {
    const plays = base ? null : versionShotsOf(store).playing(b.id, b.project, {});
    const sounds = plays?.sounds ?? [];
    const said = plays?.said ?? null;
    return { said, ranges: withSounds(b, sounds, b.ranges.map((r, i) => [readTime(said?.[i]?.in ?? r.in), readTime(said?.[i]?.out ?? r.out)])) };
  }
  function withSounds(b, sounds, spans) {
    const whole = spans.every(([from, to]) => from && to) ? spans.reduce((n, [from, to]) => n.add(to.sub(from)), seconds(0)) : null;
    let at = seconds(0);
    return b.ranges.map((r, i) => {
      const range = { asset: r.asset, in: r.in, out: r.out };
      const asset = whole && sounds[i] ? store.getAsset(r.asset) : null;
      const [from, to] = spans[i];
      const before = at;
      if (whole) at = at.add(to.sub(from));
      if (!asset?.sound || asset.type !== 'video' || store.holdOf(asset.id, store.assetPaths(asset.id, b.project)[0]?.path)) return range;
      const least = from.sub(before);
      const most = [from.add(whole.sub(before)), seconds(asset.media?.duration_exact ?? asset.duration_exact ?? asset.duration ?? 0)].reduce((x, y) => (y.cmp(x) < 0 ? y : x));
      const said = [sounds[i].in === null ? from : readTime(sounds[i].in), sounds[i].out === null ? to : readTime(sounds[i].out)];
      const start = said[0].cmp(least) < 0 ? least : said[0];
      const end = said[1].cmp(most) > 0 ? most : said[1];
      if (end.cmp(start) <= 0 || (start.cmp(from) === 0 && end.cmp(to) === 0)) return range;
      return { ...range, audioStart: start.toString(), audioDuration: end.sub(start).toString() };
    });
  }
  // Whether a list of clips plays what a version plays: the same files, in and out to the millisecond.
  const near = (x, y) => { const [p, q] = [readTime(x), readTime(y)]; return p !== null && q !== null && Math.abs(p.sub(q).toNumber()) < 0.001; };
  const plays = (b, cut) => b.ranges.length === cut.length && cut.every((c, i) => c.asset.id === b.ranges[i].asset && near(String(c.in), b.ranges[i].in) && near(String(c.out), b.ranges[i].out));
  // The version an export is of: the one it names, which must play the same, else the version with the
  // same ranges, the lane's own before another's and the newest first; null when there is none. cut: the
  // clips written, in order, or null for edits of the owner's timeline.
  function versionOf(ctx, a, named, cut) {
    if (named && !cut && named.author !== ctx.lane) throw new Refusal({ field: 'version', fix: `${named.id} is not a version of yours, and edits of the owner's timeline cannot be held beside it: leave edits out, and the base plays ${named.id} as it is.` }, 403);
    if (named && cut && !plays(named, cut)) throw new Refusal({ field: 'version', fix: `${named.id} plays other ranges than these. Give version alone to write ${named.id} as it is, or propose these ranges as a version of their own and name that one.` }, 409);
    if (named || !cut?.length) return named;
    const same = store.listBranches({ project: a.project }).filter((b) => graph.seen(b.project, b.class) && plays(b, cut));
    return same.filter((b) => b.author === ctx.lane).at(-1) ?? same.at(-1) ?? null;
  }

  // What may go out is said once, in door-graph.mjs: what is said in the footage, and every other
  // private record.
  const speechAllowed = (cls, project) => graph.speechSeen(project, cls);
  const privateAllowed = (cls, project) => graph.seen(project, cls);
  const claimAllowed = (c) => privateAllowed(c.class, c.project);
  const withheld = (cls) => ({ withheld: cls === 'P' ? SPEECH_WITHHELD : cls === 'held' ? 'about media the owner holds' : 'class N' });
  const claimWithheld = (c) => (c.class === 'N' ? withheld('N') : c.class === 'P' && !claimAllowed(c) ? PRIVATE : withheld('held'));
  // The owner's hold on an asset now, from the log.
  const heldOf = (asset) => (typeof asset === 'string' ? store.heldOf(asset) : null);
  const muted = mutedBy(store);
  // The files of a film an agent may know of: none that is held whole.
  const clipsTold = (project, opts) => store.listAssets(project, opts).filter((a) => heldOf(a.id) !== true);
  const visible = (about) => !about?.asset || recordUnderHold(about, heldOf(about.asset));
  const clipNames = createNamedClips({ store, workFolders, heldOf, shown: visible });
  // The clip an agent names by its whole file name; what is none is left as it is, and refused where it is used.
  function clipSaid(project, said) {
    if (typeof said !== 'string' || typeof project !== 'string' || ASSET_ID.test(said) || !store.getProject(project)) return said;
    const { hits } = clipNames.clipsCalled(project, said);
    if (hits.length > 1) throw new Refusal({ field: 'asset', fix: `${hits.length} clips of ${project} have that file name: ${hits.slice(0, 6).join(', ')}. Give the id of the one you mean.` });
    return hits[0] ?? said;
  }
  const checkModel = (v, field = 'model') => {
    if (v === undefined || v === null) return null;
    if (typeof v !== 'string' || !v.trim() || v.length > 120) {
      throw new Refusal({ field, fix: 'model is the name of the model you run on, up to 120 characters.' });
    }
    return v.trim();
  };
  const resolveModel = (ctx, explicit = null) => checkModel(explicit) ?? checkModel(ctx.model) ?? store.activity?.laneModel?.(ctx.lane) ?? null;

  // ---------- views an agent sees ----------

  // What the clip an agent has in its hands could be used for next (next-use.mjs). Beside the answer: where it cannot
  // be told, the answer goes out without it.
  function couldBe(project, asset, rangeSpan = null) {
    try {
      const lines = nextUseOf(store, project, graph.reader()).of(asset, rangeSpan);
      return lines.length ? { could_be: lines } : {};
    } catch (e) { log(`what ${asset} could be used for: ${e.stack ?? e.message}`); return {}; }
  }

  function assetView(a, project) {
    if (!a) return null;
    const hold = store.holdOf(a.id, store.assetPaths(a.id, project)[0]?.path);
    const { media, plan, reasons, proxy, full_hash: fh, ...probe } = a;
    const soundStatus = media?.sound_status ?? a.sound_status ?? null;
    return {
      ...probe, uri: `cut0://asset/${a.id}`, hashed: !!fh,
      media: {
        status: hold === true ? 'held' : media?.status ?? 'pending', proxy: !!media?.proxy, poster: media?.poster_status ?? 'pending',
        ...(soundStatus ? { sound_status: soundStatus } : {}),
        ...(media?.note ? { note: media.note } : {}),
        ...(Array.isArray(hold) ? { held_ranges: hold } : {}),
      },
      interlaced: !!plan?.interlaced,
    };
  }
  function observationView(o, { full = false } = {}) {
    if (!o || o.class === 'N') return null;
    if (o.about?.asset) {
      o = underHold(o, heldOf(o.about.asset), muted);
      if (!o) return null;
    }
    if (o.name === 'copy.of') return null; // said as copy in the read of the clip
    if (o.name === 'fcp.placement' && placementHeld(o.value, heldOf)) return null;
    if (o.name === 'fcp.file' && typeof o.value?.asset === 'string' && heldOf(o.value.asset) === true) return null;
    const out = { id: o.id, name: o.name, about: o.about, run: o.run, extractor: o.extractor, class: o.class, uri: `cut0://observation/${o.id}` };
    // What is said opens with share.speech; every other private measurement, such as a name in the
    // owner's library, with share.private.
    if (!(o.name.startsWith('speech.') ? speechAllowed : privateAllowed)(o.class, o.project)) return { ...out, ...(o.class === 'P' && !o.name.startsWith('speech.') ? PRIVATE : withheld(o.class)) };
    if (full || o.value !== undefined) out.value = full ? o.value : summarize(o);
    return out;
  }
  const claimView = (c) => (c && c.class !== 'N' && claimAllowed(c) && visible(c.about) ? { ...c, uri: `cut0://claim/${c.id}` } : null);
  const refusedRecord = (rec) => {
    if (!rec) return 404;
    if (rec.id.startsWith('r')) {
      const hold = heldOf(rec.asset);
      if (!hold) return null;
      if (hold === true) return 403;
      const p = rec.params ?? {};
      return (rec.extractor === 'cut0.speech' || 'heard_music' in p || 'pieces' in p) && heardHeld(hold, p.muted) ? 403 : null;
    }
    if (rec.class === 'N') return 404;
    if (rec.id.startsWith('c')) return !claimAllowed(rec) ? 404 : visible(rec.about) ? null : 403;
    return observationView(rec) ? null : 403;
  };
  const postView = (p) => p && {
    id: p.id, time: p.time, project: p.project, lane: p.lane, kind: p.kind, title: p.title, body: p.body, made: p.made, detail: p.detail,
    where: p.where, status: p.status, supersedes: p.supersedes, superseded_by: p.superseded_by, older: p.older, url: postAt(origin, p.id),
    media: p.media.map((m) => ({ n: m.n, label: m.label ?? null, asset: m.asset, ...(m.preview ? { preview: m.preview } : {}), type: m.type, duration: m.duration ?? null, status: m.status ?? null })),
    answers: p.answers, comments: p.comments,
  };
  const wordsView = (w) => (w.class === 'N' || !visible(w.about) ? null : privateAllowed(w.class, w.project) ? w : { id: w.id, time: w.time, about: w.about, ...(w.class === 'P' ? PRIVATE : withheld(w.class)) });

  // searched: found by a word in it, so one that is withheld is not given at all.
  const clipOf = (about) => (about?.asset ? { asset: about.asset } : {});
  function line(hit, searched = false) {
    const story = graph.line(hit);
    if (story !== undefined) return story;
    if (hit.type === 'claim') {
      const c = store.getClaim(hit.ref);
      return c && claimView(c) && { id: c.id, type: 'claim', uri: `cut0://claim/${c.id}`, line: `${c.predicate} = ${short(c.value)} on ${span(c.about)} (${c.status}, ${c.author})`, status: c.status, ...clipOf(c.about) };
    }
    if (hit.type === 'observation') {
      const o = store.getObservation(hit.ref);
      const v = observationView(o, { full: true });
      if (!v || (searched && v.withheld)) return null;
      const text = v.withheld ? '[withheld]' : o.name === 'speech.text' ? `"${short(o.value.text)}"` : o.name === 'segment.moment' ? o.value.why.join(', ') : short(summarize(o));
      return { id: o.id, type: 'observation', uri: v.uri, line: `${o.name} ${text} on ${span(o.about)}`, name: o.name, ...clipOf(o.about) };
    }
    if (hit.type === 'post') {
      const p = store.getPost(hit.ref);
      return p && { id: p.id, type: 'post', uri: `cut0://post/${p.id}`, url: postAt(origin, p.id), line: `${p.kind} "${short(p.title)}" by ${p.lane} (${p.status})`, status: p.status };
    }
    if (hit.type === 'owner_words') {
      const w = store.listOwnerWords({ project: hit.project }).find((x) => x.id === hit.ref);
      const v = w && wordsView(w);
      if (!v || (searched && v.withheld)) return null;
      const who = w.author === 'owner' ? 'owner' : 'relayed';
      return { id: w.id, type: 'owner_words', voice: who, line: v.withheld ? `${who} words [withheld]` : `${who}: "${short(w.text)}"${w.about ? ` on ${span(w.about)}` : ''}`, ...(v.withheld ? {} : clipOf(w.about)) };
    }
    if (hit.type === 'range_fact') {
      const rf = store.getRangeFact(hit.ref);
      if (!rf || rf.superseded_by) return null;
      if (!privateAllowed(rf.class, rf.project)) return null;
      if (!visible({ asset: rf.asset, in_s: rf.from_s, out_s: rf.to_s })) return null;
      return {
        id: rf.id, type: 'range_fact', uri: rf.uri, subject: rf.subject, asset: rf.asset,
        from_s: rf.from_s, to_s: rf.to_s, kind: rf.kind, label: rf.label, source: rf.source, checked: rf.checked,
        line: `${rf.kind}${rf.label ? ` (${short(rf.label, 60)})` : ''} on ${rf.asset} ${rf.from_s}-${rf.to_s} s (${rf.source}, ${rf.checked})`,
        status: rf.checked,
      };
    }
    return null;
  }

  function projectView(uri, p) {
    const all = store.jobSummary(p.id);
    const jobs = { ...all, running: all.running.map((j) => ({ ...(heard() ? {} : { id: j.id }), kind: j.kind, progress: j.progress, ...(/^(a[0-9a-f]{16}|p\d+)$/.test(j.ref ?? '') && heldOf(j.ref) !== true ? { ref: j.ref } : {}) })) };
    // A folder whose scan failed, found nothing or could not read something, with why.
    const scans = store.folders(p.id).map((f) => store.jobFor('scan', f.path, p.id)).map((s) => jobTold({ job: s?.id, status: s?.status, line: scanSaid(s).join(' ') })).filter((s) => s.line);
    // The steps that failed, by cause: how many, why, and what fixes it. Files are not named here, and
    // neither is a tool's own answer: the owner reads both on the clip's record.
    const failed = (ingest?.problems?.(p.id, { scans: false }) ?? []).map(({ why, ready, steps, files: clips, line: l, fix }) => ({
      why, steps, ...(clips ? { clips } : {}), line: l, ...(fix ? { fix } : {}), ...(ready ? { ready } : {}),
    }));
    const lineText = ingest?.statusLine ? ingest.statusLine(jobs) : (jobs.idle ? `ingest idle: ${jobs.finished} of ${jobs.total} jobs finished` : `ingest running: ${jobs.finished} of ${jobs.total} jobs finished`);
    const here = footageHere(store, p.id);
    return {
      uri, project: p,
      ingest: {
        ...jobs, ...(ingest?.paused ? { paused: ingest.paused } : {}), line: lineText, ...(scans.length ? { scans } : {}), ...(failed.length ? { failures: failed } : {}),
        // What tries them again, once they are put right.
        ...(scans.length || failed.length ? { again: `node bin/cut0.mjs ingest --project ${p.id} --retry-failed` } : {}),
      },
      folders: store.folders(p.id).length, ...(here ? { footage_here: here.line } : {}), assets: clipsTold(p.id).map((a) => ({ id: a.id, type: a.type, duration: a.duration ?? null, uri: `cut0://asset/${a.id}` })),
      exports: store.listExports(p.id).map((x) => ({ id: x.id, name: x.name, time: x.time, clips: x.clips?.length ?? null })),
      open_decisions: store.queue(p.id).map((x) => ({ id: x.id, title: x.title })),
    };
  }

  return {
    versionNamed, rangesToWrite, withSounds, versionOf,
    speechAllowed, privateAllowed, claimAllowed, withheld, claimWithheld,
    heldOf, muted, clipsTold, visible, clipNames, clipSaid, checkModel, resolveModel,
    couldBe, assetView, observationView, summarize, claimView, refusedRecord, postView, wordsView, line, projectView,
  };
}
