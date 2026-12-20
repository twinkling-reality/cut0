// Door tool handlers, URI reader, agent view builders, and write validators.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { Refusal, checkProjectId, isStr, unknownFields, didYouMean } from './refusal.mjs';
import { checkAddress } from './addresses.mjs';
import { keyRefusal } from './own-keys.mjs';
import { validatePost } from './posts.mjs';
import { contentId, inspect, withHold, inside, attachPushedIds } from './media.mjs';
import { mediaType, resolveAsset } from './ingest.mjs';
import { createFolderIngest, scanSaid } from './ingest/folder.mjs';
import { WHYS } from './ingest/why.mjs';
import { agentMayRead } from './scan-rules.mjs';
import { heardNew } from './claude-code/heard.mjs';
import { createAgentLoop } from './agent-loop/loop.mjs';
import { underHold, recordUnderHold, mutedBy, heardHeld, placementHeld } from './holds.mjs';
import { parseSubject, checkHold, checkRanges, mergeHolds, readTime, round6, gridOf, ASSET_ID, checkAnswersNotes } from './records.mjs';
import { PRIVATE } from './graph.mjs';
import { coveredBy, filmIn } from './not-searched.mjs';
import { buildFcpxml, buildCutListFcpxml } from './fcpxml.mjs';
import { FRAMING_FIELDS, checkFraming } from './fcpxml-framing.mjs';
import { MOST_EDITS, MOST_RANGES, unknownEditFields } from './fcp/export.mjs';
import { NO_BASE_LINE, STALE_LINE } from './fcp/bases.mjs';
import { seconds, readTv, readRangeUri, rateOf, isProjectRate } from './time.mjs';
import { copyOf } from './copies.mjs';
import { heldSince, holdsNow } from './held-copies.mjs';
import { GRAPH_TYPES, RECORD_LISTS } from './door-graph.mjs';
import { scopeOf, writeScopeOf } from './scene-work.mjs';
import { FILM } from './scenes.mjs';
import { ASK_AFTER } from './rulings.mjs';
import { placementOf } from './levels.mjs';
import { heard, hears } from './own-film.mjs';
import { planFilmParts, planFilmPatch } from './scene-plan.mjs';
import { reviewVersion, applyCriticHold } from './critic.mjs';
import { outstanding } from './presence.mjs';
import { versionResultsOf } from './version-results.mjs';
import { versionShotsOf } from './version-shots.mjs';
import { BUDGET, fitList, inboxForAgent, firstAssets, projectForAgent } from './read-budget.mjs';
import { CEILING, asItGoes, firstOf, fitAnswer, restOf, splitMore } from './read-parts.mjs';
import { BEST, BESIDE, pageOf } from './footage/short.mjs';
import { NOTHING } from './footage/looked.mjs';
import { plainLabels } from './footage/common.mjs';
import { problemsAt } from './problems.mjs';
import { keepsOf, keepsLine } from './keeps.mjs';
import { askInRecords } from './says-why.mjs';
import { checkShape } from './door-filter.mjs';
import { createNamedClips, namedLine } from './named-clips.mjs';
import { listed } from './agent-loop/words.mjs';
import { queryRangeFacts } from './range-facts.mjs';
import { deriveCameraMotionFacts, deriveShotFramingFacts, deriveVisualQualityFacts, loadRunsIndex } from './footage-analysis.mjs';
import { BATCH_ID, clampLimit } from './batches/schema.mjs';
import { batchMetricsOf, taskCountsOf, elapsedSecondsOf } from './batches/digest.mjs';

const READ_MANY_MAX = 50;
const READ_MANY_DEFAULT_BYTES = CEILING;
const READ_MANY_MAX_BYTES = 1024 * 1024;
const PROPOSE_MANY_MAX = 50;
const DIRECT_CLAIM_FIELDS = ['subject', 'asset', 'in', 'out', 'predicate', 'value', 'confidence', 'basis', 'how', 'evidence', 'supersedes', 'class'];
const DIRECT_FACT_FIELDS = ['asset', 'range', 'from_s', 'to_s', 'in', 'out', 'kind', 'label', 'value', 'raw', 'confidence', 'source', 'analyzer', 'analyzer_version', 'run', 'checked', 'note', 'class', 'supersedes'];

const ONE = {
  concepts: 'concept', decisions: 'decision', branches: 'branch', version_states: 'version state',
  links: 'link', steps: 'step', guides: 'guide', actions: 'action', setups: 'setup', payoffs: 'payoff',
  facts: 'fact', range_facts: 'range fact', fact_checks: 'fact check', lifts: 'lift', check_proposals: 'check proposal', conflicts: 'conflict', references: 'reference', scenes: 'scene change',
  threads: 'thread', prior_routes: 'prior route',
};
const MANY = { scenes: 'scene changes', version_states: 'version states', prior_routes: 'prior routes', range_facts: 'range facts', fact_checks: 'fact checks' };

// What export_fcpxml takes, at the top and on a range given as an object; and a field name that
// looks like a split edit (sound and picture cut apart), which a range gives as audioStart and audioDuration.
// Why a post does not take a file, the same for every one it does not take: where it would be taken,
// what the owner does for it, and the way that needs no post.
export const NO_POST_FILE = 'a post takes a video, still or sound file only from a folder the owner added as footage of a film, and not from a folder of frames, proxies or renders inside it: give its absolute path there, or ask the owner to add its folder in cut0 (Settings, Footage, Add footage). The movie of a version needs no post: saved beside its version file in a followed folder, under the same name with -preview at the end, it plays with that version by itself.';
const EXPORT_FIELDS = ['project', 'name', 'ranges', 'title', 'event', 'labels', 'rate', 'dry_run'];
const EXPORT_EXTRA_FIELDS = ['version', 'answers_notes'];
const RANGE_FIELDS = ['asset', 'in', 'out', 'audioStart', 'audioDuration'];
const BASE_FIELDS = ['base', 'base_version', 'edits'];
const SPLIT_EDIT = /audio|sound|video|picture|split|[jl][-_ ]?cut|lead|lag|offset/i;
export const SPLIT_EDIT_LINE = 'A split edit (sound and picture cut at different times, as in a J-cut or an L-cut) is given on a range as audioStart (where its sound starts, seconds on the asset) and audioDuration (how long the sound runs), and no other way.';

// What names a thing in the footage, not a record of the story.
const FOOTAGE_TYPES = new Set(['asset', 'observation', 'fact', 'range_fact']);

export const short = (v, n = 80) => {
  const s = typeof v === 'string' ? v : JSON.stringify(v);
  return s.length > n ? `${s.slice(0, n - 1)}...` : s;
};
const span = (a) => (a?.in_s !== null && a?.in_s !== undefined ? `${a.asset} ${a.in_s}-${a.out_s} s` : a?.asset ?? 'project');
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
// The owner's standing rules an answer carries (door-graph.mjs, told), with how many it leaves out.
const rulesIn = (told) => (told ? { standing: told.list, ...(told.left ? { standing_left_out: told.left } : {}) } : {});
// The questions a chat took back in a call, said first.
const tookBack = ({ withdraw: ids }) => (ids?.length ? `Took back ${listed(ids)}: nobody is asked ${ids.length === 1 ? 'it' : 'them'} any more. ` : '');
// The asks an answer leaves open, or null: a shot the owner asked back is back only when a version plays
// it (shot-back.mjs).
function stillOpen(store, ids) {
  const asks = [...new Set(ids)].filter((id) => store.getAsk(id)?.status === 'open');
  return asks.length ? { asks, line: ` ${asks.join(', ')} ${asks.length === 1 ? 'stays' : 'stay'} open until a version plays the shot the owner asked back; your answer is kept with ${asks.length === 1 ? 'it' : 'them'}.` } : null;
}
// The versions a propose made or changed, measured against the owner's standing rules: what they
// break rides back as warnings, never a refusal (version-results.mjs).
const MOST_COUNTED = 4;
function measuredReply(store, project, reader, records = {}) {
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
const doneOf = (list) => (Array.isArray(list) ? list.filter((x) => x?.state === 'done').map((x) => x.branch) : []);

export function createDoorTools({
  store, ingest, dataDir, keyDir, origin, footage, previews, remakeFor, exportStep, bases, listener, deliver = null, chatView = null, frames = null,
  graph, checks, rulings, gate, need, sameLane, env, hourAgo, boundOf, filmsOf,
  exportDir, partOf, withHolds, wholly, baseShown, guard = (x) => x, carries = () => false, markClean = (x) => x, redact = (e) => e, workFolders = null, loopTiming = {}, log = () => {},
}) {
  const addFolder = createFolderIngest({ store, ingest, dataDir, keyDir });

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
  const withheld = (cls) => ({ withheld: cls === 'P' ? 'class P: transcript lines are shared with agents only when the owner turns on share.speech for this project' : cls === 'held' ? 'about media the owner holds' : 'class N' });
  const claimWithheld = (c) => (c.class === 'N' ? withheld('N') : c.class === 'P' && !claimAllowed(c) ? PRIVATE : withheld('held'));
  // The owner's hold on an asset now, from the log.
  const heldOf = (asset) => (typeof asset === 'string' ? store.heldOf(asset) : null);
  const muted = mutedBy(store);
  // The files of a film an agent may know of: none that is held whole.
  const clipsTold = (project, opts) => store.listAssets(project, opts).filter((a) => heldOf(a.id) !== true);
  const visible = (about) => !about?.asset || recordUnderHold(about, heldOf(about.asset));
  const clipNames = createNamedClips({ store, workFolders, heldOf, shown: visible });
  const checkModel = (v, field = 'model') => {
    if (v === undefined || v === null) return null;
    if (typeof v !== 'string' || !v.trim() || v.length > 120) {
      throw new Refusal({ field, fix: 'model is the name of the model you run on, up to 120 characters.' });
    }
    return v.trim();
  };
  const resolveModel = (ctx, explicit = null) => checkModel(explicit) ?? checkModel(ctx.model) ?? store.activity?.laneModel?.(ctx.lane) ?? null;

  // ---------- views an agent sees ----------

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
  // A short form of a long series: counts and ranges, never the samples.
  function summarize(o) {
    const v = o.value;
    if (!v || typeof v !== 'object') return v;
    if (o.name === 'loudness.momentary') { const vals = v.values.filter((x) => x > -120); return { points: v.values.length, step: v.step, max: vals.length ? Math.max(...vals) : null, unit: v.unit }; }
    if (o.name === 'motion.ydif') return { frames: v.values.length };
    if (o.name === 'sound.windows') return { windows: v.windows.length };
    if (o.name === 'vision.frames') return { frames: v.frames.length };
    if (o.name === 'music.beats') return { beats: v.beats.length, downbeats: v.downbeats.length, meter: v.meter };
    if (o.name === 'listen.loudness') return { label: v.label, points: v.mix.length, step: v.step, max: Math.max(...v.mix), unit: v.unit };
    return v;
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
    where: p.where, status: p.status, supersedes: p.supersedes, superseded_by: p.superseded_by, older: p.older, url: `${origin}/#/p/${p.id}`,
    media: p.media.map((m) => ({ n: m.n, label: m.label ?? null, asset: m.asset, ...(m.preview ? { preview: m.preview } : {}), type: m.type, duration: m.duration ?? null, status: m.status ?? null })),
    answers: p.answers, comments: p.comments,
  };
  const wordsView = (w) => (w.class === 'N' || !visible(w.about) ? null : privateAllowed(w.class, w.project) ? w : { id: w.id, time: w.time, about: w.about, ...(w.class === 'P' ? PRIVATE : withheld(w.class)) });

  // searched: found by a word in it, so one that is withheld is not given at all.
  function line(hit, searched = false) {
    const story = graph.line(hit);
    if (story !== undefined) return story;
    if (hit.type === 'claim') {
      const c = store.getClaim(hit.ref);
      return c && claimView(c) && { id: c.id, type: 'claim', uri: `cut0://claim/${c.id}`, line: `${c.predicate} = ${short(c.value)} on ${span(c.about)} (${c.status}, ${c.author})`, status: c.status };
    }
    if (hit.type === 'observation') {
      const o = store.getObservation(hit.ref);
      const v = observationView(o, { full: true });
      if (!v || (searched && v.withheld)) return null;
      const text = v.withheld ? '[withheld]' : o.name === 'speech.text' ? `"${short(o.value.text)}"` : o.name === 'segment.moment' ? o.value.why.join(', ') : short(summarize(o));
      return { id: o.id, type: 'observation', uri: v.uri, line: `${o.name} ${text} on ${span(o.about)}`, name: o.name };
    }
    if (hit.type === 'post') {
      const p = store.getPost(hit.ref);
      return p && { id: p.id, type: 'post', uri: `cut0://post/${p.id}`, url: `${origin}/#/p/${p.id}`, line: `${p.kind} "${short(p.title)}" by ${p.lane} (${p.status})`, status: p.status };
    }
    if (hit.type === 'owner_words') {
      const w = store.listOwnerWords({ project: hit.project }).find((x) => x.id === hit.ref);
      const v = w && wordsView(w);
      if (!v || (searched && v.withheld)) return null;
      const who = w.author === 'owner' ? 'owner' : 'relayed';
      return { id: w.id, type: 'owner_words', voice: who, line: v.withheld ? `${who} words [withheld]` : `${who}: "${short(w.text)}"${w.about ? ` on ${span(w.about)}` : ''}` };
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

  // ---------- read ----------

  function projectView(uri, p) {
    const all = store.jobSummary(p.id);
    const jobs = { ...all, running: all.running.map((j) => ({ id: j.id, kind: j.kind, progress: j.progress, ...(/^(a[0-9a-f]{16}|p\d+)$/.test(j.ref ?? '') && heldOf(j.ref) !== true ? { ref: j.ref } : {}) })) };
    // A folder whose scan failed, found nothing or could not read something, with why.
    const scans = store.folders(p.id).map((f) => store.jobFor('scan', f.path, p.id)).map((s) => ({ job: s?.id, status: s?.status, line: scanSaid(s).join(' ') })).filter((s) => s.line);
    // The steps that failed, by cause: how many, why, and what fixes it. Files are not named here, and
    // neither is a tool's own answer: the owner reads both on the clip's record.
    const failed = (ingest?.problems?.(p.id, { scans: false }) ?? []).map(({ why, ready, steps, files: clips, line: l, fix }) => ({
      why, steps, ...(clips ? { clips } : {}), line: l, ...(fix ? { fix } : {}), ...(ready ? { ready } : {}),
    }));
    const line = ingest?.statusLine ? ingest.statusLine(jobs) : (jobs.idle ? `ingest idle: ${jobs.finished} of ${jobs.total} jobs finished` : `ingest running: ${jobs.finished} of ${jobs.total} jobs finished`);
    return {
      uri, project: p,
      ingest: {
        ...jobs, ...(ingest?.paused ? { paused: ingest.paused } : {}), line, ...(scans.length ? { scans } : {}), ...(failed.length ? { failures: failed } : {}),
        // What tries them again, once they are put right.
        ...(scans.length || failed.length ? { again: `node bin/cut0.mjs ingest --project ${p.id} --retry-failed` } : {}),
      },
      folders: store.folders(p.id).length, assets: clipsTold(p.id).map((a) => ({ id: a.id, type: a.type, duration: a.duration ?? null, uri: `cut0://asset/${a.id}` })),
      exports: store.listExports(p.id).map((x) => ({ id: x.id, name: x.name, time: x.time, clips: x.clips?.length ?? null })),
      open_decisions: store.queue(p.id).map((x) => ({ id: x.id, title: x.title })),
    };
  }

  // The film a lane's last call was about.
  const lastFilm = store.db.prepare('SELECT project FROM calls WHERE lane = ? AND project IS NOT NULL AND status < 400 ORDER BY id DESC LIMIT 1');
  const lastPost = store.db.prepare('SELECT project FROM posts WHERE lane = ? ORDER BY event DESC LIMIT 1');
  // The film a lane is on: its token's, else its work's, else the one it called cut0 about last, else the
  // one its last checkpoint or post names, else the only one there is. Of those it hears of alone.
  const onlyFilm = () => { const ps = store.listProjects(); return ps.length === 1 ? ps[0].id : null; };
  const filmOf = (ctx) => {
    const films = filmsOf(ctx);
    const of = (film) => (film && (!films || films.includes(film)) ? film : null);
    return boundOf(ctx) ?? of(scopeOf(store, ctx.lane)?.project) ?? of(store.workOfLane(ctx.lane)?.project) ?? of(lastFilm.get(ctx.lane)?.project)
      ?? of(store.lastCheckpoint(ctx.lane)?.project) ?? of(lastPost.get(ctx.lane)?.project) ?? films?.[0] ?? onlyFilm();
  };
  // What an agent hears without asking (agent-loop/): its own tools, beside those an agent calls.
  const loop = createAgentLoop({ store, graph, need, filmOf, origin, follows: workFolders, keyDir, carries, log, timing: loopTiming });
  // What a chat with no hooks gives the person of what it has just made (agent-loop/hand-over.mjs).
  const handed = (ctx, project, records) => (records.branches?.length || records.decisions?.length || records.version_states?.length ? loop.offer(ctx.lane, project) : {});
  // What the owner typed that this lane has not read, for brief and lane_resume: nothing for a token that
  // may not read it (a run's, or one capped to class D).
  const heardOf = (ctx, project) => (boundOf(ctx) || !graph.allows('P') || !graph.ofFilm(ctx.lane, project) ? null : heardNew(store.db, project, ctx.lane));
  // An address, with what was left out of its answer for a switch of the owner's, said first: a long
  // answer is cut at its end. That there is no such record says it too, alike whether one is kept back.
  function readUri(uri, bound = null) {
    const refused = (e) => {
      const line = e instanceof Refusal && e.status === 404 ? graph.notShared(coveredBy(uri, { missing: true }), bound ?? filmIn(uri)) : null;
      throw line ? new Refusal(e.problems.map((p, i) => (i ? p : { ...p, fix: `${p.fix} ${line}` })), 404) : e;
    };
    // As much as a chat takes whole, unless it says how many it wants; or what was left out of an answer.
    const more = splitMore(uri);
    const at = more?.uri ?? uri;
    const fit = (r) => { const said = saidFirst(at, bound, r); return more ? restOf(said, { ...more, limit: more.limit ?? pageOf(at, more.path) }) : /[?&]limit=/.test(at) ? said : fitAnswer(said, at); };
    let res;
    try { res = readBare(at, bound, more ?? false); } catch (e) { refused(e); }
    return typeof res?.then === 'function' ? res.then(fit, refused) : fit(res);
  }
  function saidFirst(uri, bound, res) {
    const covers = coveredBy(uri);
    if (!covers.length || / not searched/.test(res.line ?? '')) return res;
    const line = graph.notShared(covers, bound ?? filmIn(uri) ?? res.project ?? res.branch?.project ?? (res.asset ? store.assetPaths(res.asset)[0]?.project : null) ?? null);
    if (!line) return res;
    const { uri: at, ...rest } = res;
    return { uri: at, not_shared: line, ...rest };
  }
  // rest: with nothing left out, for the rest of a list; { limit } when that many of it were asked for.
  function readBare(uri, bound, rest = false) {
    checkAddress(uri, Object.keys(tools));
    gate.uri(uri, bound);
    // The film it is answered for: a run's one, or the one of a chat's that the address is of.
    const film = bound ?? gate.film(uri);
    let m;
    if (uri === 'cut0://projects') return { uri, projects: store.listProjects().filter((p) => hears(p.id)).map((p) => ({ ...p, uri: `cut0://project/${p.id}` })) };
    if (heard() && uri === 'cut0://identities') return { uri, identities: store.listIdentities().filter((x) => heard().some((film) => x.id === placementOf(store.db, film)?.identity)) };
    if ((m = /^cut0:\/\/project\/([^/?]+)(?:\?limit=(.*))?$/.exec(uri))) {
      const p = store.needProject(m[1]) && store.getProject(m[1]);
      if (m[2] && !/^[1-9]\d{0,6}$/.test(m[2])) throw new Refusal({ field: 'limit', fix: 'limit is a whole number, 1 or more.' });
      const limit = m[2] ? Number(m[2]) : null;
      const fit = (res) => (limit ? firstOf({ ...res, uri: `cut0://project/${p.id}`, assets: firstAssets(res.assets) }, 'assets', limit) : projectForAgent(res, { project: p.id, rest }));
      // Something failed for a tool: the tools are looked at first, so that no tool that is here now
      // is said to be missing.
      if (ingest?.waitsOnTool?.(p.id)) return ingest.look(p.id).then(() => fit(projectView(uri, p)));
      return fit(projectView(uri, p));
    }
    if ((m = /^cut0:\/\/asset\/([^/]+)$/.exec(uri))) {
      const a = ASSET_ID.test(m[1]) ? store.getAsset(m[1]) : null;
      if (!a) throw new Refusal({ field: 'uri', fix: `no asset ${m[1]}.` }, 404);
      const project = film ?? store.assetPaths(a.id)[0]?.project;
      const hold = heldOf(a.id);
      const copy = hold === true ? null : copyOf(store, project, a.id);
      const obs = store.listObservations({ asset: a.id, project, full: true }).map((o) => underHold(o, hold, muted)).filter(Boolean);
      const moments = obs.filter((o) => o.name === 'segment.moment').map((o) => ({ id: o.id, in_s: o.about.in_s, out_s: o.about.out_s, why: o.value.why, speech: o.value.speech, uri: `cut0://range/${a.id}/${o.about.in}-${o.about.out}` }));
      const speech = obs.filter((o) => o.name === 'speech.text').map((o) => observationView(o, { full: true })).filter(Boolean);
      return {
        uri, project, asset: assetView(a, project), ...(copy ? { copy } : {}),
        observations: obs.filter((o) => !['segment.moment', 'speech.text'].includes(o.name)).map((o) => observationView(o)).filter(Boolean),
        moments, speech: speech.map((s) => (s.withheld ? { id: s.id, about: s.about, withheld: s.withheld } : { id: s.id, about: s.about, text: s.value.text })),
        claims: store.listClaims({ project, asset: a.id }).map(claimView).filter(Boolean),
      };
    }
    if ((m = readRangeUri(uri))) {
      const a = ASSET_ID.test(m.asset) ? store.getAsset(m.asset) : null;
      if (!a) throw new Refusal({ field: 'uri', fix: `no asset ${m.asset}.` }, 404);
      const project = film ?? store.assetPaths(a.id)[0]?.project;
      const s = parseSubject(m, { project, getAsset: () => a }, 'uri');
      const lo = seconds(s.about.in).toNumber();
      const hi = seconds(s.about.out).toNumber();
      const hold = heldOf(a.id);
      const obs = store.listObservations({ asset: a.id, project, full: true }).map((o) => underHold(o, hold, muted)).filter(Boolean);
      const within = (t) => t >= lo && t < hi;
      const loud = obs.find((o) => o.name === 'loudness.momentary')?.value;
      const lv = loud ? loud.values.filter((v, k) => within(loud.t0 + k * loud.step - 0.2) && v > -120) : [];
      const mot = obs.find((o) => o.name === 'motion.ydif')?.value;
      const mv = mot ? mot.values.filter((v, k) => k > 0 && within(mot.times[k])) : [];
      const held = obs.find((o) => o.name === 'motion.held')?.value?.frames?.filter((f) => within(f.t)) ?? [];
      const frames = obs.find((o) => o.name === 'vision.frames')?.value?.frames?.filter((f) => within(f.t)) ?? [];
      const sound = obs.find((o) => o.name === 'sound.windows')?.value?.windows?.filter((w) => within(w.t + w.d / 2)) ?? [];
      const overlap = (o) => o.about?.in_s < hi && o.about?.out_s > lo;
      const beats = obs.find((o) => o.name === 'music.beats')?.value;
      const spans = (name) => obs.filter((o) => o.name === name && overlap(o)).map((o) => ({ id: o.id, in_s: o.about.in_s, out_s: o.about.out_s, ...o.value }));
      const vObs = obs.find((o) => o.name === 'vision.frames');
      const fObs = store.settingOf(project, 'vision.faces') === true ? obs.find((o) => o.name === 'vision.faces') : null;
      const mObs = obs.find((o) => o.name === 'motion.ydif');
      const runsIdx = loadRunsIndex(store, project);
      const camMotion = vObs ? deriveCameraMotionFacts(frames, mObs?.value ?? null, a.id, hi, runsIdx.byId.get(vObs.run), mObs ? runsIdx.byId.get(mObs.run) : null, vObs.id, vObs.time).filter((x) => x.from_s < hi && x.to_s > lo) : [];
      const framing = (vObs || fObs) ? deriveShotFramingFacts(frames, (fObs?.value?.frames ?? []).filter((f) => within(f.t)), a.id, hi, vObs ? runsIdx.byId.get(vObs.run) : null, fObs ? runsIdx.byId.get(fObs.run) : null, vObs?.id ?? fObs?.id, vObs?.time ?? fObs?.time).filter((x) => x.from_s < hi && x.to_s > lo) : [];
      const visQuality = vObs ? deriveVisualQualityFacts(frames, a.id, hi, runsIdx.byId.get(vObs.run), vObs.id, vObs.time).filter((x) => x.from_s < hi && x.to_s > lo) : [];
      const rangeAnalyzers = {};
      for (const o of obs) {
        const rm = runsIdx.byId.get(o.run);
        if (rm && !rangeAnalyzers[rm.extractor]) rangeAnalyzers[rm.extractor] = { tool: rm.tool, version: rm.version, run: rm.id, at: rm.time };
      }
      return {
        uri: s.subject, asset: a.id, in: s.about.in, out: s.about.out, in_s: round6(lo), out_s: round6(hi),
        loudness: lv.length ? { max: Math.max(...lv), mean: round6(10 * Math.log10(lv.reduce((x, v) => x + 10 ** (v / 10), 0) / lv.length)), unit: 'LUFS momentary' } : null,
        motion: mv.length ? { mean: round6(mv.reduce((x, v) => x + v, 0) / mv.length), max: Math.max(...mv), held_frames: held } : null,
        camera_motion: camMotion.map((x) => ({ from_s: x.from_s, to_s: x.to_s, label: x.label, raw: x.raw, analyzer: x.analyzer })),
        framing: framing.map((x) => ({ from_s: x.from_s, to_s: x.to_s, label: x.label, raw: x.raw, analyzer: x.analyzer })),
        visual_quality: visQuality.map((x) => ({ from_s: x.from_s, to_s: x.to_s, label: x.label, raw: x.raw, analyzer: x.analyzer })),
        sound: sound.length ? { speech: round6(sound.filter((w) => w.speech >= 0.5).length / sound.length), labels: plainLabels(sound.flatMap((w) => w.top.map((t) => t[0]))).slice(0, 8) } : null,
        vision: frames.length ? { people_max: Math.max(...frames.map((f) => f.people ?? 0)), labels: plainLabels(frames.flatMap((f) => (f.labels ?? []).map((l) => l[0]))).slice(0, 8) } : null,
        moments: obs.filter((o) => o.name === 'segment.moment' && overlap(o)).map((o) => ({ id: o.id, in_s: o.about.in_s, out_s: o.about.out_s, why: o.value.why })),
        music: beats ? { beats: beats.beats.filter(within), downbeats: beats.downbeats.filter(within), sections: spans('music.section'), marks: spans('music.mark') } : null,
        speech: obs.filter((o) => o.name === 'speech.text' && overlap(o)).map((o) => observationView(o, { full: true })).filter(Boolean)
          .map((v) => (v.withheld ? { id: v.id, about: v.about, withheld: v.withheld } : { id: v.id, about: v.about, text: v.value.text })),
        analyzers: rangeAnalyzers,
        claims: store.listClaims({ project, asset: a.id, overlap: [lo, hi] }).map(claimView).filter(Boolean),
        owner_words: store.listOwnerWords({ project, asset: a.id, overlap: [lo, hi] }).map(wordsView).filter(Boolean),
      };
    }
    if ((m = /^cut0:\/\/observation\/(o\d+)$/.exec(uri))) {
      const o = store.getObservation(m[1]);
      const refused = refusedRecord(o);
      if (refused === 403) throw new Refusal({ field: 'uri', fix: `${m[1]} is about media the owner holds; it is not shared.` }, 403);
      if (refused) throw new Refusal({ field: 'uri', fix: `no observation ${m[1]}.` }, 404);
      return { uri, observation: observationView(o, { full: true }) };
    }
    if ((m = /^cut0:\/\/claim\/(c\d+)$/.exec(uri))) {
      const refused = refusedRecord(store.getClaim(m[1]));
      if (refused === 403) throw new Refusal({ field: 'uri', fix: `${m[1]} is about media the owner holds; it is not shared.` }, 403);
      if (refused) throw new Refusal({ field: 'uri', fix: `no claim ${m[1]}.` }, 404);
      const c = claimView(store.getClaim(m[1]));
      const current = {};
      for (const [pred, v] of Object.entries(store.currentValues(c.project, c.subject, { classes: ['D', 'P'] }))) {
        const other = store.getClaim(v.claim);
        current[pred] = claimView(other) ? v : { claim: v.claim, ...claimWithheld(other) };
      }
      return { uri, claim: c, verdicts: store.verdictsOn(c.id), current };
    }
    if ((m = /^cut0:\/\/post\/(p\d+)$/.exec(uri))) {
      const p = store.getPost(m[1]);
      if (!p) throw new Refusal({ field: 'uri', fix: `no post ${m[1]}.` }, 404);
      return { uri, post: postView(p) };
    }
    if ((m = /^cut0:\/\/run\/(r\d+)$/.exec(uri))) {
      const r = store.getRun(m[1]);
      const refused = refusedRecord(r);
      if (refused === 403) throw new Refusal({ field: 'uri', fix: `${m[1]} measured media the owner holds; it is not shared.` }, 403);
      if (refused) throw new Refusal({ field: 'uri', fix: `no run ${m[1]}.` }, 404);
      // What was carried over from another file of the recording names that file, unless it is held since.
      const { carried_from: from, ...params } = r.params ?? {};
      return { uri, run: from && heldOf(from.asset) === true ? { ...r, params } : r };
    }
    if ((m = /^cut0:\/\/export\/(x\d+)$/.exec(uri))) {
      const x = store.getExport(m[1]);
      if (!x) throw new Refusal({ field: 'uri', fix: `no export ${m[1]}.` }, 404);
      const { file, ...rest } = x;
      return { uri, export: rest };
    }
    if ((m = /^cut0:\/\/batches\/([^/?]+)(?:\/([^/?]+))?(?:\?(.*))?$/.exec(uri))) {
      const project = checkProjectId(m[1], 'project');
      store.needProject(project);
      const allowPrivate = privateAllowed('P', project);
      const params = new URLSearchParams(m[3] ?? '');
      const visibleAssets = (list) => (Array.isArray(list) ? list.filter((aid) => heldOf(aid) !== true) : undefined);
      const formatBatch = (b, tasks, includeTasks = false) => {
        const metrics = batchMetricsOf(store, b, tasks);
        const base = {
          id: b.id,
          project: b.project,
          title: allowPrivate ? b.title : null,
          status: b.status,
          stop_reason: b.stop_reason,
          pause_reason: b.pause_reason,
          stop_at: b.stop_at,
          started_at: b.started_at,
          ended_at: b.ended_at,
          updated_at: b.updated_at,
          elapsed_s: elapsedSecondsOf(b),
          reported_cost_usd: b.reported_cost_usd,
          limits: b.limits,
          policy: b.policy,
          ...(b.shard ? { shard: b.shard } : {}),
          active_runs: metrics.active_runs,
          shards_done: metrics.shards_done,
          shards_total: metrics.shards_total,
          clips_done: metrics.clips_done,
          clips_total: metrics.clips_total,
          eta_s: metrics.eta_s,
          counts: taskCountsOf(tasks, b),
          progress: metrics.progress,
        };
        if (includeTasks) {
          base.tasks = tasks.map((t) => ({
            key: t.key,
            idx: t.idx,
            scene: t.scene ?? null,
            mode: t.mode,
            status: t.status,
            attempts: t.attempts,
            run: t.run ?? null,
            exports: t.exports,
            cost_usd: t.cost_usd,
            after: t.after,
            ...(t.shard_assets ? { shard_assets: visibleAssets(t.shard_assets) } : {}),
            ...(allowPrivate ? { text: t.text, ...(t.held ? { held: t.held } : {}) } : {}),
            progress: store.getProgress?.('batch_task', `${b.id}:${t.key}`) ?? null,
            started_at: t.started_at,
            ended_at: t.ended_at,
            updated_at: t.updated_at,
          }));
        }
        return base;
      };
      if (m[2]) {
        if (!BATCH_ID.test(m[2])) throw new Refusal({ field: 'uri', fix: `invalid batch id ${m[2]}.` });
        const b = store.getBatch(m[2]);
        if (!b || b.project !== project) throw new Refusal({ field: 'uri', fix: `no batch ${m[2]} in project ${project}.` }, 404);
        const tasks = store.listBatchTasks(b.id);
        return { uri, project, batch: formatBatch(b, tasks, true) };
      }
      const limit = clampLimit(params.get('limit'), 50, 200);
      const statusParam = params.get('status');
      const rows = store.listBatches({ project, ...(statusParam ? { status: statusParam.split(',').filter(Boolean) } : {}), limit });
      const tasksByBatch = store.listBatchTasksFor(rows.map((b) => b.id));
      const batches = rows.map((b) => formatBatch(b, tasksByBatch.get(b.id) ?? [], false));
      return { uri, project, progress: store.batchProgressSummary?.(project) ?? null, batches };
    }
    const story = graph.read(uri, bound, rest);
    if (story) return story;
    throw new Refusal({ field: 'uri', fix: `${uri} is not a cut0 address this door knows. Try "cut0://projects".` }, 404);
  }

  // ---------- tools ----------

  const tools = {
    find(ctx, a = {}) {
      need(ctx, 'read');
      const limit = Math.max(1, Math.min(100, Number(a.limit) || 20));
      if (a.project !== undefined) store.needProject(a.project);
      const types = a.type ? [].concat(a.type) : undefined;
      const known = ['claim', 'observation', 'post', 'owner_words', 'asset', 'fact', 'range_fact', ...GRAPH_TYPES];
      if (types && types.some((t) => !known.includes(t))) throw new Refusal({ field: 'type', fix: `type is one of ${known.join(', ')}.` });
      const phrasings = graph.phrasingsOf(a);
      const said = graph.declared(a);
      const standing = a.project ? graph.standing(a.project, said) : undefined;
      const asked = isStr(a.text) ? a.text.trim() : '';
      const ofFootage = !types || types.some((t) => FOOTAGE_TYPES.has(t));
      // Who looks for laughing is told which lines end in a laugh, which no words find.
      const laughs = a.project && ofFootage ? graph.laughsFor(a.project, [asked, ...phrasings], { asset: a.asset ?? null }) : null;
      const out = (found, past = 0, left = null) => {
        // Where the footage was searched too: how much of it there was to look through, and where to look next.
        const there = a.project && asked && ofFootage ? graph.lookedFor(a.project, { asset: a.asset ?? null, said: ['speech', 'records'], found: found.length }) : null;
        const looked = there ? { looked: there.looked, ...(found.length ? {} : { next: `${NOTHING} ${there.next}` }) } : {};
        const { items, items_left_out: cut } = fitList({ items: found, ...(laughs ? { laughs } : {}), ...rulesIn(standing) }, 'items', BUDGET.find, null);
        const more = past + (cut?.count ?? 0);
        return { count: items.length, ...(more ? { more, line: `${items.length} of ${items.length + more} listed: ${cut ? 'more would be too long for one answer, so narrow the list' : 'give limit (up to 100), or narrow the list,'} for the rest.${left ? ` ${left}` : ''}` } : left ? { line: left } : {}), ...looked, ...(laughs ? { laughs } : {}), items, ...rulesIn(standing) };
      };
      if (phrasings.length) {
        // One thing said in several ways. What is asked for by its type, or the footage where no type or one of
        // footage is named, is in items; the other of the two stands beside it under its own name.
        const own = types?.filter((t) => !FOOTAGE_TYPES.has(t));
        const records = graph.search({ text: a.text, phrasings, project: a.project, scene: said.scene, topics: said.topics, types: own, limit, show: (h) => line(h, true) });
        if (!a.project) {
          const footage = { looked: 'No footage was searched: it is searched in one film at a time, so name a project.' };
          return types && !own.length ? { count: 0, ...footage, items: [], records: records.slice(0, BESIDE.records) } : { ...out(records, 0, graph.notShared(['records'])), ...footage };
        }
        const time = (t) => (t === undefined || t === null ? NaN : Number(readTime(t)?.toNumber()));
        const within = a.asset ? [time(a.in), time(a.out)] : [];
        const shots = graph.shotsFor(a.project, asked ? [asked, ...phrasings] : phrasings, { asset: a.asset ?? null, within: within.length && within.every(Number.isFinite) ? within : null });
        const typed = shots.matches.map((m) => ({ type: 'shot', ...m }));
        if (own?.length) return { ...out(records, 0, graph.leftOut(a.project, own)), looked: shots.looked, shots: typed.slice(0, Math.min(shots.close, BESIDE.shots)) };
        const { items, items_left_out: cut, ...beside } = fitList({ items: typed.slice(0, a.limit === undefined ? BEST : limit), records: records.slice(0, BESIDE.records), ...(laughs ? { laughs } : {}), ...rulesIn(standing) }, 'items', BUDGET.find, null);
        const { close, total_clips: all } = shots;
        const some = `${plural(all - close, close ? 'more clip' : 'clip')} ${all - close === 1 ? 'has' : 'have'} a word or two of yours`;
        const fit = !all ? NOTHING : !close ? `Nothing fits closely, which does not say that there is none: ${some}, best first.` : `${plural(close, 'clip')} ${close === 1 ? 'fits' : 'fit'}${all > close ? `, ${some}` : ''}, best first.`;
        const rest = all > items.length ? ` ${items.length} given: ${cut ? 'more would be too long for one answer' : 'limit (up to 100) gives more'}.` : '';
        const how = [...(items.length ? ['One shot with every measure: cut0://range/<asset>/<from_s>-<to_s>.'] : []), ...(records.length > BESIDE.records ? ['More of the records: name their type.'] : [])].join(' ');
        return {
          count: items.length, ...(all > items.length ? { more: all - items.length } : {}), line: `${fit}${rest}`, looked: shots.looked,
          ...(close ? {} : { next: graph.lookedFor(a.project, { asset: a.asset ?? null, ways: Math.max(2, phrasings.length) }).next }), items, ...(how ? { how } : {}), ...beside,
        };
      }
      if (types?.length === 1 && (types[0] === 'fact' || types[0] === 'range_fact')) {
        if (!a.project) throw new Refusal({ field: 'project', fix: 'give project to search or list range facts, e.g. {"project": "demo", "type": "fact"}.' });
        const fromS = a.in !== undefined && a.in !== null ? Number(readTime(a.in)?.toNumber()) : null;
        const toS = a.out !== undefined && a.out !== null ? Number(readTime(a.out)?.toNumber()) : null;
        const res = queryRangeFacts(
          store,
          a.project,
          {
            asset: a.asset ?? null,
            kind: a.kind ?? null,
            label: a.label ?? null,
            q: isStr(a.text) ? a.text : null,
            source: a.source ?? null,
            checked: a.checked ?? a.status ?? null,
            from_s: Number.isFinite(fromS) ? fromS : null,
            to_s: Number.isFinite(toS) ? toS : null,
            limit,
          },
          {
            owner: false,
            seen: (p, cls) => privateAllowed(cls, p),
            speechSeen: (p, cls) => speechAllowed(cls, p),
            shown: visible,
            lane: ctx.lane,
          },
          { bound: boundOf(ctx) },
        );
        const mapped = res.facts.map((f) => ({
          id: f.id,
          type: 'range_fact',
          uri: f.id.startsWith('rf') ? `cut0://fact/${f.id}` : f.subject,
          subject: f.subject,
          asset: f.asset,
          from_s: f.from_s,
          to_s: f.to_s,
          kind: f.kind,
          label: f.label,
          source: f.source,
          checked: f.checked,
          line: `${f.kind}${f.label ? ` (${short(f.label, 60)})` : ''} on ${f.asset} ${f.from_s}-${f.to_s} s (${f.source}, ${f.checked})`,
        }));
        return out(mapped, 0, graph.leftOut(a.project, types, a.kind));
      }
      if (isStr(a.text)) {
        const among = types?.some((t) => t !== 'asset') ? types.filter((t) => t !== 'asset') : undefined;
        return out(graph.shownHits({ text: a.text, project: a.project, types: among, classes: ['D'].filter(graph.allows), privateTypes: a.project ? graph.privateTypes(a.project) : [] }, limit, (h) => {
          if (a.asset && h.asset !== a.asset) return null;
          const l = line(h, true);
          return l && (!a.status || l.status === a.status) ? l : null;
        }), 0, graph.leftOut(a.project, among));
      }
      let items = [];
      if (!a.project) throw new Refusal({ field: 'text', fix: 'give text to search for, or a project and a type to list, e.g. {"project": "demo", "type": "asset"}.' });
      const t = types?.[0] ?? 'asset';
      const overlap = a.asset && a.in !== undefined && a.out !== undefined ? [Number(readTime(a.in)?.toNumber()), Number(readTime(a.out)?.toNumber())] : undefined;
      if (t === 'asset') items = clipsTold(a.project, { type: a.kind }).map((x) => ({ id: x.id, type: 'asset', uri: `cut0://asset/${x.id}`, line: `${x.type} ${x.duration ?? ''}${x.duration ? ' s' : ''} ${x.width ? `${x.width}x${x.height}` : ''} ${x.rate ? `${round6(seconds(x.rate).toNumber())} fps` : ''}`.replace(/\s+/g, ' ').trim() }));
      if (t === 'claim') items = store.listClaims({ project: a.project, asset: a.asset, predicate: a.predicate, status: a.status, author: a.author, overlap }).map((c) => line({ type: 'claim', ref: c.id })).filter(Boolean);
      if (t === 'observation') items = store.listObservations({ project: a.project, asset: a.asset, prefix: a.name, overlap }).map((o) => line({ type: 'observation', ref: o.id })).filter(Boolean);
      if (t === 'post') items = store.listPosts({ project: a.project, lane: a.lane }).map((p) => line({ type: 'post', ref: p.id }));
      if (t === 'owner_words') items = store.listOwnerWords({ project: a.project, asset: a.asset }).map((w) => line({ type: 'owner_words', ref: w.id, project: a.project })).filter(Boolean);
      if (GRAPH_TYPES.includes(t)) items = graph.list(t, { project: a.project, scene: said.scene, status: a.status, kind: a.kind, decision: a.decision, branch: a.branch });
      // The rules that reach the part named come with the list, so what is kept back of them is said too.
      return out(items.slice(0, limit), Math.max(0, items.length - limit), graph.leftOut(a.project, [t, ...(standing ? ['precedent'] : [])]));
    },

    brief(ctx, a = {}) {
      need(ctx, 'read');
      const { res, prefixBuf, pushedIds, standingById } = graph.briefCached(a);
      const heard = heardOf(ctx, a.project);
      const rolesPart = guard({ ...graph.roles(ctx.lane, boundOf(ctx), standingById, a.project), ...(heard ? { heard } : {}) });
      const out = { ...res, standing: [...res.standing], ...rolesPart };
      const rolesJson = JSON.stringify(rolesPart);
      if (prefixBuf && rolesJson.length > 2 && rolesJson.startsWith('{')) {
        markClean(out, [prefixBuf, Buffer.from(`,${rolesJson.slice(1)}`)]);
      }
      if (pushedIds) attachPushedIds(out, pushedIds);
      return out;
    },

    read(ctx, a = {}) {
      need(ctx, 'read');
      return readUri(a.uri, boundOf(ctx));
    },

    async read_many(ctx, a = {}) {
      need(ctx, 'read');
      const bad = unknownFields(a, ['uris', 'max_bytes'], { what: 'read_many' });
      if (bad.length) throw new Refusal(bad);
      if (!Array.isArray(a.uris) || a.uris.length < 1 || a.uris.length > READ_MANY_MAX) {
        throw new Refusal({ field: 'uris', fix: `uris must be a list of 1 to ${READ_MANY_MAX} cut0:// addresses.` });
      }
      for (let i = 0; i < a.uris.length; i++) {
        if (typeof a.uris[i] !== 'string' || !a.uris[i].startsWith('cut0://')) {
          throw new Refusal({ field: `uris[${i}]`, fix: 'each entry in uris must be a cut0:// address.' });
        }
      }
      let maxBytes = READ_MANY_DEFAULT_BYTES;
      if (a.max_bytes !== undefined) {
        if (!Number.isInteger(a.max_bytes) || a.max_bytes < 1024 || a.max_bytes > READ_MANY_MAX_BYTES) {
          throw new Refusal({ field: 'max_bytes', fix: `max_bytes must be a whole number from 1024 to ${READ_MANY_MAX_BYTES}.` });
        }
        maxBytes = a.max_bytes;
      }
      const bound = boundOf(ctx);
      const results = [];
      let usedBytes = 0;
      let truncated = false;
      let okCount = 0;
      let errorCount = 0;
      for (const uri of a.uris) {
        let entry;
        try {
          const raw = await readUri(uri, bound);
          entry = { uri, ok: true, data: guard(raw) };
        } catch (e) {
          if (e instanceof Refusal) {
            const safe = redact(e);
            entry = { uri, ok: false, status: safe.status, error: 'refused', problems: safe.problems };
          } else {
            throw e;
          }
        }
        const entryBytes = Buffer.byteLength(asItGoes(entry), 'utf8');
        if (usedBytes + entryBytes > maxBytes) {
          truncated = true;
          break;
        }
        usedBytes += entryBytes;
        results.push(entry);
        if (entry.ok) okCount += 1;
        else errorCount += 1;
      }
      const omitted = a.uris.length - results.length;
      return {
        requested: a.uris.length,
        returned: results.length,
        ok_count: okCount,
        error_count: errorCount,
        truncated,
        omitted,
        bytes: usedBytes,
        max_bytes: maxBytes,
        results,
        line: `Read ${okCount} of ${a.uris.length} URIs${errorCount ? ` (${errorCount} refused)` : ''}${truncated ? ` (truncated at ${usedBytes} bytes; ${omitted} omitted)` : ''}.`,
      };
    },

    propose_many(ctx, a = {}) {
      const b = need(ctx, 'propose');
      sameLane(ctx, a);
      const bad = unknownFields(a, ['project', 'model', 'scene', 'topics', 'items', 'lane'], { what: 'propose_many' });
      if (bad.length) throw new Refusal(bad);
      checkProjectId(a.project, 'project');
      store.needProject(a.project);
      if (!Array.isArray(a.items) || a.items.length < 1 || a.items.length > PROPOSE_MANY_MAX) {
        throw new Refusal({ field: 'items', fix: `items must be a list of 1 to ${PROPOSE_MANY_MAX} proposal objects.` });
      }
      const taken = a.items.map((item, i) => (item && typeof item === 'object' && !Array.isArray(item) ? clipNames.take(a.project, item, { mayAsk: graph.ofFilm(ctx.lane, a.project), item: `items[${i}]` }) : { input: item, named: [], already: new Map() }));
      const named = taken.flatMap((t) => t.named);
      // A version cut0 has from its file is not added once more; an item that was nothing else is done.
      a = { ...a, items: taken.filter((t) => !(t.already.size && !Object.keys(t.input).some((k) => !['scene', 'topics'].includes(k)))).map((t) => t.input) };
      if (!a.items.length) return { project: a.project, items_count: taken.length, committed: 0, ids: [], named, line: namedLine(named) };
      checkShape(a.items, 'items');
      const recordListKeys = Object.keys(RECORD_LISTS);
      const bundleAllowed = ['scene', 'topics', 'claims', ...recordListKeys];
      const allClaims = [];
      const mergedLists = {};
      const addListItem = (k, v) => {
        if (!mergedLists[k]) mergedLists[k] = [];
        mergedLists[k].push(v);
      };

      const checkHeldRef = (assetId, inVal, outVal, field) => {
        if (typeof assetId !== 'string' || !ASSET_ID.test(assetId)) return;
        const hold = heldOf(assetId);
        if (!hold) return;
        const lo = inVal !== undefined && inVal !== null ? (readTime(inVal)?.toNumber() ?? null) : null;
        const hi = outVal !== undefined && outVal !== null ? (readTime(outVal)?.toNumber() ?? null) : null;
        if (!visible({ asset: assetId, in_s: lo, out_s: hi })) {
          throw new Refusal({ field, fix: `${assetId} is held by the owner; proposals on held media are not allowed.` }, 403);
        }
      };

      const checkClaimHold = (c, field) => {
        const sub = c?.subject;
        if (typeof sub === 'string') {
          let m = /^cut0:\/\/asset\/(a[0-9a-f]{16})$/.exec(sub);
          if (m) checkHeldRef(m[1], null, null, field);
          const r = readRangeUri(sub);
          if (r) checkHeldRef(r.asset, r.in, r.out, field);
        } else if (sub && typeof sub === 'object' && !Array.isArray(sub) && sub.asset) {
          checkHeldRef(sub.asset, sub.in, sub.out, field);
        }
      };

      const checkFactHold = (f, field) => {
        let assetId = f?.asset ?? null;
        let inVal = f?.from_s ?? f?.in ?? null;
        let outVal = f?.to_s ?? f?.out ?? null;
        if (typeof f?.range === 'string') {
          const r = readRangeUri(f.range.trim());
          if (r) { assetId = assetId ?? r.asset; inVal = inVal ?? r.in; outVal = outVal ?? r.out; }
        } else if (f?.range && typeof f.range === 'object') {
          assetId = assetId ?? f.range.asset;
          inVal = inVal ?? f.range.from_s ?? f.range.in;
          outVal = outVal ?? f.range.to_s ?? f.range.out;
        }
        if (assetId) checkHeldRef(assetId, inVal, outVal, field);
      };

      for (let i = 0; i < a.items.length; i++) {
        const item = a.items[i];
        const pf = `items[${i}]`;
        if (!item || typeof item !== 'object' || Array.isArray(item)) {
          throw new Refusal({ field: pf, fix: `${pf} must be a claim, clip label / range fact, or proposal bundle object.` });
        }
        const hasBundleKey = item.claims !== undefined || recordListKeys.some((k) => item[k] !== undefined);
        if (hasBundleKey) {
          const badItem = unknownFields(item, bundleAllowed, { prefix: pf, what: 'a proposal item' });
          if (badItem.length) throw new Refusal(badItem);
          if (item.claims !== undefined) {
            if (!Array.isArray(item.claims) || !item.claims.length) {
              throw new Refusal({ field: `${pf}.claims`, fix: 'claims must be a non-empty list.' });
            }
            item.claims.forEach((c, ci) => { checkClaimHold(c, `${pf}.claims[${ci}]`); allClaims.push(c); });
          }
          for (const k of recordListKeys) {
            if (item[k] === undefined) continue;
            if (!Array.isArray(item[k]) || !item[k].length) {
              throw new Refusal({ field: `${pf}.${k}`, fix: `${k} must be a non-empty list.` });
            }
            for (let j = 0; j < item[k].length; j++) {
              if (k === 'range_facts' || (k === 'facts' && isRangeFactInput(item[k][j]))) {
                checkFactHold(item[k][j], `${pf}.${k}[${j}]`);
              }
              addListItem(k, item[k][j]);
            }
          }
        } else if (item.predicate !== undefined) {
          const badItem = unknownFields(item, DIRECT_CLAIM_FIELDS, { prefix: pf, what: 'a claim item' });
          if (badItem.length) throw new Refusal(badItem);
          const claim = { ...item };
          if (claim.subject === undefined && typeof claim.asset === 'string') {
            claim.subject = claim.in !== undefined || claim.out !== undefined
              ? { asset: claim.asset, ...(claim.in !== undefined ? { in: claim.in } : {}), ...(claim.out !== undefined ? { out: claim.out } : {}) }
              : `cut0://asset/${claim.asset}`;
            delete claim.asset;
            delete claim.in;
            delete claim.out;
          }
          checkClaimHold(claim, pf);
          allClaims.push(claim);
        } else if (item.asset !== undefined || item.range !== undefined || item.label !== undefined || item.kind !== undefined) {
          const badItem = unknownFields(item, DIRECT_FACT_FIELDS, { prefix: pf, what: 'a clip label or range fact item' });
          if (badItem.length) throw new Refusal(badItem);
          const fact = { ...item, kind: item.kind ?? 'label' };
          checkFactHold(fact, pf);
          addListItem('range_facts', fact);
        } else {
          throw new Refusal({ field: pf, fix: `${pf} must specify a claim (subject + predicate + value), a clip label / range fact (asset + from_s/to_s + kind/label), or a proposal bundle (claims / range_facts / branches / etc.).` });
        }
      }

      const listKeys = Object.keys(mergedLists);
      const totalCount = allClaims.length + listKeys.reduce((s, k) => s + mergedLists[k].length, 0);
      if (totalCount === 0) throw new Refusal({ field: 'items', fix: 'items must contain at least one claim or record to propose.' });
      if (allClaims.length > 500 || totalCount > 500) {
        throw new Refusal({ field: 'items', fix: `propose_many accepts up to 500 total claims/records across up to ${PROPOSE_MANY_MAX} items (got ${totalCount}).` });
      }
      const used = store.countSince(ctx.lane, ['claim', 'project_premise', 'agent_ask_reply', ...Object.values(RECORD_LISTS)], hourAgo());
      if (used + totalCount > b.claims_per_hour) {
        throw new Refusal({ field: 'budget', fix: `${ctx.lane} proposed ${used} claims and records in the last hour; the budget is ${b.claims_per_hour}.` }, 429);
      }

      const explicitModel = checkModel(a.model);
      const who = env({ ...ctx, model: explicitModel ?? ctx.model });
      const said = graph.declared(a);
      const mergedBody = { project: a.project, ...mergedLists };
      const { ids, records } = store.atomic(() => {
        const outIds = allClaims.length ? store.propose(who, a.project, allClaims) : [];
        const outRecords = listKeys.length ? graph.writeLists(who, a.project, mergedBody, listKeys) : {};
        return { ids: outIds, records: outRecords };
      });
      const standing = graph.standing(a.project, said);
      const checked = checks.run(a.project, checks.rangesOf(ids, records));
      const measured = measuredReply(store, a.project, graph.reader(), records);
      const counts = [
        ...(ids.length ? [`${ids.length} claim${ids.length === 1 ? '' : 's'} (${ids.slice(0, 5).join(', ')}${ids.length > 5 ? ', ...' : ''})`] : []),
        ...Object.entries(records).filter(([k]) => k !== 'actions_skipped' && k !== 'withdraw').map(([k, v]) => `${v.length} ${v.length === 1 ? ONE[k] : MANY[k] ?? k}`),
      ];
      return {
        project: a.project,
        items_count: a.items.length,
        committed: totalCount,
        ids,
        ...(listKeys.length ? { records } : {}),
        ...handed(ctx, a.project, records),
        ...(named.length ? { named } : {}),
        ...rulesIn(standing),
        ...(checked.checks && checked.ranges ? { checks: checked } : {}),
        ...measured.reply,
        line: records.withdraw && !counts.length ? tookBack(records).trim() : `${tookBack(records)}Proposed ${counts.join(', ') || 'nothing new'} across ${a.items.length} item${a.items.length === 1 ? '' : 's'} in ${a.project}.${named.length ? ` ${namedLine(named)}` : ''}${checks.line(checked)}${measured.line}${askInRecords(store, a.project, doneOf(mergedLists.version_states), ctx.lane)}`,
      };
    },

    propose(ctx, a = {}) {
      const b = need(ctx, 'propose');
      sameLane(ctx, a);
      const bad = unknownFields(a, ['project', 'model', 'scene', 'topics', 'claims', 'premise', 'answers_asks', ...Object.keys(RECORD_LISTS), 'lane'], { what: 'propose', skip: ['part'] });
      if (bad.length) throw new Refusal(bad);
      const { input, named, already } = clipNames.take(a.project, a, { mayAsk: graph.ofFilm(ctx.lane, a.project) });
      a = input;
      if (already.size && !['claims', 'premise', 'answers_asks', ...Object.keys(RECORD_LISTS)].some((k) => a[k] !== undefined)) return { ids: [], named, line: namedLine(named) };
      const lists = graph.listsIn(a);
      const said = graph.declared(a);
      const hasPremise = a.premise !== undefined;
      const hasAsks = a.answers_asks !== undefined;
      if (a.claims === undefined && !lists.length && !hasPremise && !hasAsks) throw new Refusal({ field: 'claims', fix: `add claims, premise, answers_asks, or one of ${Object.keys(RECORD_LISTS).join(', ')}: each a list of records.` });
      const n = (Array.isArray(a.claims) ? a.claims.length : 0) + (hasPremise ? 1 : 0) + (hasAsks ? 1 : 0) + lists.reduce((s, k) => s + a[k].length, 0);
      const used = store.countSince(ctx.lane, ['claim', 'project_premise', 'agent_ask_reply', ...Object.values(RECORD_LISTS)], hourAgo());
      if (used + n > b.claims_per_hour) throw new Refusal({ field: 'budget', fix: `${ctx.lane} proposed ${used} claims and records in the last hour; the budget is ${b.claims_per_hour}.` }, 429);
      if (Array.isArray(a.claims)) checkShape(a.claims, 'claims');
      if (hasPremise) checkShape(a.premise, 'premise');
      for (const k of lists) checkShape(a[k], k);
      const explicitModel = checkModel(a.model);
      const answerModel = resolveModel(ctx, explicitModel);
      const who = env({ ...ctx, model: explicitModel ?? ctx.model });
      const { ids, records, premiseRecorded, asksAnswered } = store.atomic(() => {
        const outIds = a.claims !== undefined ? store.propose(who, a.project, a.claims) : [];
        const outRecords = lists.length ? graph.writeLists(who, a.project, a, lists) : {};
        let prem = null;
        if (hasPremise) {
          const ev = store.setProjectPremise(who, a.project, a.premise);
          prem = ev.id;
        }
        let answered = null;
        if (hasAsks) {
          const linkedRef = outRecords.branches?.[0] ?? outRecords.version_states?.[0] ?? outRecords.decisions?.[0] ?? outIds[0] ?? null;
          const ev = store.answerAsks(who, a.project, a.answers_asks, { ref: linkedRef, model: answerModel });
          answered = ev.id;
        }
        return { ids: outIds, records: outRecords, premiseRecorded: prem, asksAnswered: answered };
      });
      const standing = graph.standing(a.project, said);
      const checked = checks.run(a.project, checks.rangesOf(ids, records));
      const measured = measuredReply(store, a.project, graph.reader(), records);
      const open = hasAsks ? stillOpen(store, a.answers_asks) : null;
      let criticHolds = null;
      if (records.branches?.length && store.settingsOf(a.project)['run.critic'] === true) {
        criticHolds = [];
        for (let i = 0; i < records.branches.length; i++) {
          const bid = records.branches[i];
          const srcBr = Array.isArray(a.branches) ? a.branches[i] : null;
          if (srcBr?.held !== undefined && srcBr?.held !== null) continue;
          const br = store.getBranch(bid);
          if (!br?.ranges?.length) continue;
          try {
            const rev = reviewVersion(store, a.project, bid);
            if (rev.verdict === 'hold') {
              const applied = applyCriticHold(store, a.project, bid, rev);
              if (applied.held) criticHolds.push({ branch: bid, verdict: 'hold', reason: rev.reason, blocking: rev.blocking, findings: rev.findings });
            }
          } catch { /* ignore unmeasurable branches */ }
        }
        if (!criticHolds.length) criticHolds = null;
      }
      const counts = [
        ...(ids.length ? [`${ids.length} claim${ids.length === 1 ? '' : 's'} (${ids.slice(0, 5).join(', ')}${ids.length > 5 ? ', ...' : ''})`] : []),
        ...(premiseRecorded ? ['film premise'] : []),
        ...(asksAnswered ? ['ask reply'] : []),
        ...Object.entries(records).filter(([k]) => k !== 'actions_skipped' && k !== 'withdraw').map(([k, v]) => `${v.length} ${v.length === 1 ? ONE[k] : MANY[k] ?? k}`),
      ];
      return {
        ids, ...(lists.length ? { records } : {}), ...(named.length ? { named } : {}), ...handed(ctx, a.project, records), ...(premiseRecorded ? { premise_event: premiseRecorded } : {}), ...(asksAnswered ? { ask_reply_event: asksAnswered } : {}), ...rulesIn(standing), ...(checked.checks && checked.ranges ? { checks: checked } : {}), ...(criticHolds ? { critic: criticHolds } : {}), ...(records.branches?.length ? { problems: records.branches.map((id) => problemsAt(a.project, id)) } : {}), ...measured.reply, ...(open ? { asks_open: open.asks } : {}),
        line: records.withdraw && !counts.length ? tookBack(records).trim() : `${tookBack(records)}Proposed ${counts.join(', ') || 'nothing new'} in ${a.project}.${named.length ? ` ${namedLine(named)}` : ''} The owner's verdicts and rulings come back in board_inbox.${standing?.list.length ? ` Follow the ${standing.list.length} standing precedent${standing.list.length === 1 ? '' : 's'} listed for this scene and its topics.${standing.left ? ` ${standing.left.line}` : ''}` : ''}${checks.line(checked)}${criticHolds ? ` Critic held back ${criticHolds.map((h) => h.branch).join(', ')}.` : ''}${measured.line}${records.branches?.length ? ` What is wrong with ${records.branches.length === 1 ? 'it' : 'each'}, in one list: read ${problemsAt(a.project, records.branches.length === 1 ? records.branches[0] : '<version>')}.` : ''}${askInRecords(store, a.project, doneOf(a.version_states), ctx.lane)}${open?.line ?? ''}`,
      };
    },

    async board_post(ctx, input = {}) {
      const b = need(ctx, 'post');
      sameLane(ctx, input);
      if (store.countSince(ctx.lane, ['post'], hourAgo()) >= b.posts_per_hour) throw new Refusal({ field: 'budget', fix: `${ctx.lane} posted ${b.posts_per_hour} times in the last hour, its budget.` }, 429);
      const p = validatePost({ ...input, lane: ctx.lane });
      checkShape({ key: input.key, title: p.title, body: p.body, detail: p.detail, where: p.where, labels: p.media.map((m) => m.label ?? '') }, 'post');
      const said = graph.declared(input);
      const pushed = graph.standing(p.project, said);
      const first = store.postUnder(ctx.lane, p.key);
      if (first) {
        return { id: first.id, duplicate: true, url: `${origin}/#/p/${first.id}`, line: `Already posted: ${p.key.startsWith('auto:') ? 'the same content' : `key "${p.key}"`} is ${first.id} "${first.title}"; returned that post. To post a new version, use a new key and "supersedes": "${first.id}".` };
      }
      if (p.kind === 'measurement' && typeof p.detail.about === 'string' && !store.getPost(p.detail.about)) throw new Refusal({ field: 'detail.about', fix: `post ${p.detail.about} does not exist.` });
      if (p.kind === 'decision' && Array.isArray(p.detail.evidence)) {
        const missing = p.detail.evidence.filter((id) => !store.getPost(id));
        if (missing.length) throw new Refusal({ field: 'detail.evidence', fix: `post ${missing.join(', ')} does not exist: evidence lists ids of posts already on the board.` });
      }
      const roots = [...store.allFolders(), ...footage];
      const pub = [];
      const files = [];
      const postNotes = [];
      const holds = [];
      for (const [i, m] of p.media.entries()) {
        if (m.preview) {
          const nope = new Refusal({ field: `media[${i}].preview`, fix: `${m.preview} is not a preview of project ${p.project}: make one with the preview tool and give the id it returned.` }, 404);
          if (!previews) throw nope;
          let v;
          try { v = previews.request({ id: m.preview, project: p.project }, { lane: ctx.lane, queue: false }); } catch (e) { if (e instanceof Refusal) throw nope; throw e; }
          const [w, h] = v.size.split('x').map(Number);
          pub.push({ n: i, label: m.label ?? null, preview: v.id, type: 'video', duration: v.duration_s, width: w, height: h, fps: v.fps });
          continue;
        }
        const field = `media[${i}].path`;
        const nowhere = () => new Refusal({ field, fix: NO_POST_FILE });
        let real;
        let sampled;
        try {
          real = await fsp.realpath(m.path);
          if (!inside(real, roots) || !mediaType(real) || !(await fsp.stat(real)).isFile()) throw nowhere();
          sampled = await contentId(real);
          if (!agentMayRead(store, real, sampled.id, { footage, skip: [dataDir, keyDir].filter(Boolean) })) throw nowhere();
        } catch { throw nowhere(); }
        const { id } = await resolveAsset(store, real, sampled.id);
        const info = await inspect(real, field, { id }).catch(() => { throw nowhere(); });
        if (m.hold) holds.push({ asset: id, path: real, hold: checkHold(m.hold, `media[${i}].hold`) });
        const served = real;
        const mine = holds.filter((h) => h.asset === id).reduce((h, x) => mergeHolds(h, x.hold, { cap: false }), null);
        const hold = mergeHolds(store.holdOf(id, real), checkRanges(store.holdOf(id, real), mine, `media[${i}].hold`));
        if (Array.isArray(hold) && info.type === 'image') throw new Refusal({ field: `media[${i}].hold`, fix: 'hold ranges apply to video or sound; for a still use "hold": true.' });
        const item = withHold({ ...info, path: served, hold: hold ?? undefined });
        pub.push({ n: i, label: m.label ?? null, asset: id, type: info.type, duration: info.duration ?? null, width: info.width ?? null, height: info.height ?? null, fps: info.fps ?? null });
        const { hold: _h, ...file } = item;
        files.push({ ...file, n: i, asset: id, status: hold === true ? 'held' : item.status, poster_status: hold === true ? 'held' : item.poster_status });
      }
      const explicitModel = checkModel(input.model);
      const answerModel = resolveModel(ctx, explicitModel);
      const who = env({ ...ctx, model: explicitModel ?? ctx.model });
      const was = holdsNow(store);
      const { post, duplicate } = store.atomic(() => {
        const out = store.addPost(who, { ...p, media: pub, ...(said.scene ? { scene: said.scene } : {}) }, files);
        if (!out.duplicate) {
          for (const h of holds) store.hold(who, { ...h, project: p.project });
          if (input.answers_asks !== undefined) {
            store.answerAsks(who, p.project, input.answers_asks, { ref: out.post.id, note: p.title, model: answerModel });
          }
        }
        return out;
      });
      if (duplicate) return { id: post.id, duplicate: true, url: `${origin}/#/p/${post.id}`, line: `Already posted as ${post.id}; returned that post.` };
      for (const id of heldSince(store, was)) remakeFor(id);
      ingest.queuePostMedia(post);
      for (const m of pub.filter((x) => x.preview)) {
        try { previews.request({ id: m.preview }, { lane: ctx.lane }); } catch (e) { if (!(e instanceof Refusal)) throw e; postNotes.push(`preview ${m.preview} is made when the owner opens it`); }
      }
      const proxies = files.filter((f) => f.proxy);
      if (proxies.length) postNotes.push(`making ${proxies.length === 1 ? 'a proxy' : `${proxies.length} proxies`} (${[...new Set(proxies.flatMap((f) => f.reasons))].join(', ')})`);
      if (p.supersedes) postNotes.push(`folds ${p.supersedes} under it`);
      const left = input.answers_asks === undefined ? null : stillOpen(store, input.answers_asks);
      return { id: post.id, url: `${origin}/#/p/${post.id}`, ...(p.kind === 'decision' ? loop.offer(ctx.lane, p.project) : {}), ...rulesIn(pushed), ...(left ? { asks_open: left.asks } : {}), line: `Posted ${p.kind} ${post.id} "${p.title}" in ${ctx.lane}${postNotes.length ? `; ${postNotes.join('; ')}` : ''}.${pushed?.left ? ` ${pushed.left.line}` : ''}${left?.line ?? ''}` };
    },

    board_inbox(ctx, a = {}) {
      need(ctx, 'read');
      sameLane(ctx, a);
      if (a.after !== undefined && !(Number.isInteger(a.after) && a.after >= 0)) throw new Refusal({ field: 'after', fix: 'after must be the "next" number from your last inbox read, or 0.' });
      const { from, line } = store.inboxPlace(ctx.lane, a.after, { tell: true });
      const box = store.inbox(ctx.lane, from);
      const out = inboxForAgent({ ...box, items: box.items.map(graph.inboxItem), ...(line ? { line } : {}) });
      loop.read(ctx.lane, out.items);
      return out;
    },

    lane_checkpoint(ctx, cp = {}) {
      need(ctx, 'post');
      sameLane(ctx, cp);
      const bad = unknownFields(cp, ['done', 'next', 'open_questions', 'files', 'cursor', 'project', 'scene', 'lane'], { what: 'lane_checkpoint' });
      if (bad.length) throw new Refusal(bad);
      checkShape({
        done: cp.done,
        next: cp.next,
        open_questions: cp.open_questions,
        ...(typeof cp.scene === 'string' ? { scene: cp.scene } : {}),
      }, 'checkpoint');
      const bound = boundOf(ctx);
      const ws = writeScopeOf(store, ctx.lane);
      let resolvedProject = null;
      if (cp.project !== undefined && cp.project !== null) {
        checkProjectId(cp.project, 'project');
        store.needProject(cp.project);
        if (bound && bound !== cp.project) throw new Refusal({ field: 'project', fix: `this token is bound to project ${bound}.` }, 403);
        if (ws && ws.project !== cp.project) throw new Refusal({ field: 'project', fix: `your work is in project ${ws.project}: write there, or ask the lead for work in ${cp.project}.` }, 403);
        resolvedProject = cp.project;
      }
      let hasScene = false;
      let resolvedScene = null;
      if (cp.scene !== undefined) {
        hasScene = true;
        if (cp.scene === null) {
          resolvedScene = null;
        } else {
          if (!resolvedProject) {
            resolvedProject = bound
              ?? ws?.project
              ?? store.workOfLane(ctx.lane)?.project
              ?? onlyFilm();
          }
          if (!resolvedProject) {
            throw new Refusal({ field: 'project', fix: 'give project alongside scene so cut0 knows which project that scene belongs to.' });
          }
          checkProjectId(resolvedProject, 'project');
          store.needProject(resolvedProject);
          if (bound && bound !== resolvedProject) throw new Refusal({ field: 'project', fix: `this token is bound to project ${bound}.` }, 403);
          if (ws && ws.project !== resolvedProject) throw new Refusal({ field: 'project', fix: `your work is in project ${ws.project}: write there, or ask the lead for work in ${resolvedProject}.` }, 403);
          const s = store.sceneFor(resolvedProject, cp.scene, 'scene');
          if (!s?.id) {
            throw new Refusal({ field: 'scene', fix: `no scene ${JSON.stringify(cp.scene)} in project ${resolvedProject}: read cut0://story/${resolvedProject} for its scenes.` }, 404);
          }
          if (s.id === FILM) {
            throw new Refusal({ field: 'scene', fix: 'scene is a part of the film, not "film"; pass scene: null to clear.' });
          }
          if (ws?.scenes && !ws.scenes.has(s.id)) {
            const where = ws.scene ? `${ws.scene} and the scenes inside it` : `the scenes ${ws.thread} spans`;
            throw new Refusal({ field: 'scene', fix: `${s.id} is outside your work: you write on ${where}.` }, 403);
          }
          resolvedScene = s.id;
        }
      }
      // A place in the log as it was before an older backup was put back is not kept.
      const lost = Number.isInteger(cp.cursor) ? store.inboxPlace(ctx.lane, cp.cursor) : null;
      const kept = !lost || lost.from === cp.cursor;
      const nextCp = {
        ...cp,
        ...(kept ? {} : { cursor: undefined }),
        ...(resolvedProject ? { project: resolvedProject } : {}),
        ...(hasScene ? { scene: resolvedScene } : {}),
      };
      const ev = store.checkpoint(env(ctx), nextCp);
      const sceneNote = hasScene ? (resolvedScene ? `; active scene ${resolvedScene}` : '; cleared active scene') : '';
      return {
        id: ev.id,
        ...(resolvedProject ? { project: resolvedProject } : {}),
        ...(hasScene ? { scene: resolvedScene } : {}),
        line: `Checkpoint ${ev.id} stored for ${ctx.lane}${Number.isInteger(cp?.cursor) ? (kept ? `; inbox cursor now ${cp.cursor}` : '; its cursor was not kept') : ''}${sceneNote}.${kept ? '' : ` ${lost.line}`}`,
      };
    },

    lane_resume(ctx, a = {}) {
      need(ctx, 'read');
      sameLane(ctx, a);
      if (a.model !== undefined && !(typeof a.model === 'string' && a.model.length <= 120)) throw new Refusal({ field: 'model', fix: 'model is the name of the model you run on, up to 120 characters.' });
      const lane = ctx.lane;
      const films = filmsOf(ctx);
      const row = store.lane(lane);
      const { from: cursor, line: wentBack } = store.inboxPlace(lane, null, { tell: true });
      const posts = store.listPosts({ lane }).filter((p) => hears(p.project)).map((p) => ({ id: p.id, project: p.project, kind: p.kind, title: p.title, time: p.time, status: p.status, url: `${origin}/#/p/${p.id}`, older: p.older }));
      const box = store.inbox(lane, cursor);
      const inbox = inboxForAgent({ ...box, items: box.items.map(graph.inboxItem) });
      loop.read(lane, inbox.items);
      const open = posts.filter((p) => p.kind === 'decision' && p.status === 'open').length;
      const claims = store.listClaims({ author: lane }).filter((c) => hears(c.project));
      const w = store.workOfLane(lane);
      const on = scopeOf(store, lane);
      const project = on?.project ?? w?.project ?? null;
      const work = { role: w?.name ?? null, title: w?.title ?? null, team_goal: w?.team?.title ?? null, project, scene: on?.scene ?? null, thread: on?.thread ?? null };
      const last = store.lastCheckpoint(lane);
      const checkpoint = last && !hears(last.project) ? null : last;
      const film = filmOf(ctx);
      const part = on?.scene ?? (() => { const aw = store.activeWorkOf?.(lane); return aw?.project === film ? aw?.scene ?? null : null; })();
      const keeps = film && store.getProject(film) ? { project: film, scene: part, ...keepsOf(store).countsFor(film, part) } : null;
      const heard = film && store.getProject(film) ? heardOf(ctx, film) : null;
      const asks = film && store.getProject(film) ? graph.openAsks(film, { lane, scene: part }) : [];
      const where = work.scene ? ` You write on scene ${work.scene} and the scenes inside it: call brief with project ${project} and scene ${work.scene} next.`
        : work.thread ? ` You write on the scenes thread ${work.thread} spans: read cut0://story/${project}, then call brief with project ${project} next.`
          : project ? ` It is on project ${project}: call brief with project ${project} next.${writeScopeOf(store, lane) ? ` You write only in project ${project}${!films ? '; you read every project' : films.length > 1 ? `, and hear of ${films.join(' and ')} alone` : ', and hear of no other'}.` : ''}` : ' Read cut0://projects for the project ids, then call brief with yours.';
      const bound = `${work.title ? ` Your work: ${work.title}.` : ''}${where}`;
      const unshared = film ? graph.notShared(['records'], film) : null;
      return {
        lane, ...(unshared ? { not_shared: unshared } : {}), work, checkpoint, cursor, posts, inbox, ...(keeps ? { keeps } : {}), ...(heard ? { heard } : {}), open_asks: asks,
        claims: { total: claims.length, by_status: claims.reduce((m, c) => ({ ...m, [c.status]: (m[c.status] ?? 0) + 1 }), {}) },
        line: (row || claims.length
          ? `${lane}: ${posts.length} posts (${open} open decisions), ${claims.length} live claims, ${inbox.items.length} owner answers, comments or verdicts since cursor ${cursor}.`
          : `${lane} has no posts, claims or checkpoints yet.`) + (wentBack ? ` ${wentBack}` : '') + bound + (keeps ? keepsLine(keeps, { project: keeps.project }) : '') + (heard ? ` ${heard.line}` : '')
          + (asks.length ? ` The owner waits for ${plural(asks.length, 'answer')}${asks.length >= 100 ? ' or more' : ''}: open_asks lists what he asked and how to answer.` : ''),
      };
    },

    async ingest(ctx, a = {}) {
      need(ctx, 'ingest');
      const bad = unknownFields(a, ['project', 'folder', 'title', 'reference', 'skip', 'derived', 'retry_failed', 'layer', 'assets', 'downstream', 'backend', 'pass', 'cap_usd', 'local_server_url', 'max_frames', 'concurrency', 'force', 'items'], { what: 'ingest' });
      if (bad.length) throw new Refusal(bad);
      checkProjectId(a.project);
      if (a.layer !== undefined) {
        if (a.folder !== undefined || a.retry_failed !== undefined) {
          throw new Refusal({ field: 'layer', fix: 'give layer to re-run one analysis layer, or folder/retry_failed, not both.' });
        }
        store.needProject(a.project);
        const assets = a.assets === undefined ? null : (Array.isArray(a.assets) ? a.assets : [a.assets]);
        if (assets && (!assets.length || assets.length > 2000 || !assets.every((id) => typeof id === 'string' && ASSET_ID.test(id)))) {
          throw new Refusal({ field: 'assets', fix: 'assets is a list of 1 to 2000 asset ids.' });
        }
        const r = ingest.reanalyseLayer(a.project, a.layer, {
          assets,
          downstream: a.downstream === true,
          ...(a.backend !== undefined ? { backend: a.backend } : {}),
          ...(a.pass !== undefined ? { pass: a.pass } : {}),
          ...(a.cap_usd !== undefined ? { cap_usd: a.cap_usd } : {}),
          ...(a.local_server_url !== undefined ? { local_server_url: a.local_server_url } : {}),
          ...(a.max_frames !== undefined ? { max_frames: a.max_frames } : {}),
          ...(a.concurrency !== undefined ? { concurrency: a.concurrency } : {}),
          ...(a.force !== undefined ? { force: a.force === true } : {}),
          ...(Array.isArray(a.items) ? { items: a.items } : {}),
        });
        return {
          ...r,
          line: `Queued non-destructive ${r.layer} re-run for ${r.queued} asset${r.queued === 1 ? '' : 's'} in ${a.project}${r.skipped ? ` (${r.skipped} skipped)` : ''}; previous runs remain kept for comparison at cut0://analyzers/${a.project}.`,
        };
      }
      if (a.retry_failed !== undefined) {
        const cause = WHYS.includes(a.retry_failed) ? a.retry_failed : null;
        if (a.retry_failed !== true && a.retry_failed !== 'all' && !cause) {
          throw new Refusal({ field: 'retry_failed', fix: `retry_failed is true for the failed jobs whose cause is put right or that cut0 now handles, "all" for every failed job, or one cause: ${WHYS.join(', ')}.` });
        }
        if (a.folder !== undefined) throw new Refusal({ field: 'folder', fix: 'give a folder or retry_failed, not both.' });
        store.needProject(a.project);
        const { said, ...r } = await ingest.tryAgain(a.project, { all: a.retry_failed === 'all', why: cause });
        const left = Object.values(r.left).reduce((x, y) => x + y, 0);
        return { ...r, line: `Queued ${r.requeued} failed jobs of ${a.project} again${r.then ? ` and ${r.then} that use their results` : ''}; ${left} failed jobs left as they are.${r.scans ? ` Looking through ${r.scans} folder${r.scans === 1 ? '' : 's'} again.` : ''}${said ? ` ${said}` : ''}` };
      }
      return addFolder(env(ctx), a);
    },

    async export_fcpxml(ctx, a = {}) {
      need(ctx, 'export');
      store.needProject(a.project);
      const named = versionNamed(a);
      let said = null;
      if (named && a.ranges === undefined && a.edits === undefined && a.cut_list === undefined) {
        const own = rangesToWrite(named, a.base);
        said = own.said;
        a = { ...a, ranges: own.ranges };
      }
      const withBase = a.base !== undefined && a.base !== null && a.base !== false;
      if (a.edits !== undefined && !withBase) throw new Refusal({ field: 'edits', fix: 'edits are edits of a base, the owner\'s own timeline: give base too (its id and base_version, from the listing), or give ranges alone.' });
      if (a.edits !== undefined && a.ranges !== undefined) throw new Refusal({ field: 'edits', fix: 'give ranges (a version: cut0 works out the edits) or edits (your own), not both.' });
      if (a.cut_list !== undefined && (withBase || a.ranges !== undefined || a.edits !== undefined)) {
        throw new Refusal({ field: 'cut_list', fix: 'give cut_list alone (without ranges, edits or base).' });
      }
      const unknown = [
        ...Object.keys(a).filter((k) => !EXPORT_FIELDS.includes(k) && !EXPORT_EXTRA_FIELDS.includes(k) && !BASE_FIELDS.includes(k) && k !== 'cut_list').map((k) => ({ field: k, k, of: `a field of export_fcpxml. export_fcpxml takes ${EXPORT_FIELDS.slice(0, -1).join(', ')} and ${EXPORT_FIELDS.at(-1)} (plus ${EXPORT_EXTRA_FIELDS.join(', ')}); over the owner's timeline, ${BASE_FIELDS.join(', ')} too; or cut_list for a multi-lane timeline` })),
        ...(Array.isArray(a.ranges) ? a.ranges : []).flatMap((r, i) => (r && typeof r === 'object' && !Array.isArray(r) ? Object.keys(r).filter((k) => !RANGE_FIELDS.includes(k)).map((k) => ({ field: `ranges[${i}].${k}`, k, of: 'a field of a range' })) : [])),
      ];
      const badEdits = Array.isArray(a.edits) ? a.edits.flatMap((e, i) => unknownEditFields(e, `edits[${i}]`)) : [];
      if (unknown.length || badEdits.length) {
        throw new Refusal([
          ...unknown.map((u) => ({
            field: u.field, code: 'unknown-field',
            fix: `${u.k} is not ${u.of}.${didYouMean(u.k, u.field.startsWith('ranges[') ? RANGE_FIELDS : [...EXPORT_FIELDS, ...EXPORT_EXTRA_FIELDS, ...BASE_FIELDS, 'cut_list'])} A range is a claim id ("c12"), an observation id ("o40"), a range address ("cut0://range/<asset>/<in>-<out>") or {"asset", "in", "out"}, with "audioStart" and "audioDuration" where its sound is cut apart from its picture, and nothing more.${SPLIT_EDIT.test(u.k) ? ` ${SPLIT_EDIT_LINE}` : ''}`,
          })),
          ...badEdits,
        ]);
      }
      if (a.dry_run !== undefined && typeof a.dry_run !== 'boolean') throw new Refusal({ field: 'dry_run', fix: 'dry_run is true to check the export and write nothing, or left out.' });
      if (withBase && Array.isArray(a.ranges) && a.ranges.length > MOST_RANGES) throw new Refusal({ field: 'ranges', fix: `${a.ranges.length} ranges; one export over a base carries at most ${MOST_RANGES}.` }, 413);
      if (Array.isArray(a.edits) && a.edits.length > MOST_EDITS) throw new Refusal({ field: 'edits', fix: `${a.edits.length} edits; one export carries at most ${MOST_EDITS}. Give a version (ranges) instead, or export in steps.` }, 413);
      const base = withBase ? bases.pick(a.project, a.base) : null;
      if (base && !base.newest) throw new Refusal({ field: 'base', fix: `base ${base.id} is no longer the newest of its timeline: list the timeline again (export_fcpxml with base: true, or the newest base's id).` }, 409);
      if (base && a.edits !== undefined) {
        if (typeof a.base !== 'string') throw new Refusal({ field: 'base', fix: 'edits name the base by the id the listing gave (base: "b3") and its base_version; base: true is for a listing.' });
        if (typeof a.base_version !== 'string') throw new Refusal({ field: 'base_version', fix: 'edits name the base_version the listing gave, so they are never done on a timeline other than the one listed.' });
        if (a.base_version !== base.base_version) throw new Refusal({ field: 'base_version', fix: `base ${base.id} is not the timeline those items were listed from: list the timeline again.` }, 409);
      }
      const job = base ? { base: base.id, file: base.file, sha256: base.sha256 } : null;
      if (base && a.ranges === undefined && a.edits === undefined) {
        if (a.name !== undefined) throw new Refusal({ field: 'name', fix: 'a name is for an export: give ranges (a version) or edits with it, or leave name out to list the base.' });
        const other = Object.keys(a).find((k) => !['project', 'base', 'base_version'].includes(k));
        if (other) throw new Refusal({ field: other, fix: `${other} is not a field of export_fcpxml with a base: give ranges (a version) or edits (with base_version), or base alone to list it.` });
        const r = await withHolds(a.project, { op: 'list', ...job });
        return { base: baseShown(base), base_version: base.base_version, items: r.items, version: r.version, line: `${base.line} Give ranges (a version) or edits of these items, with base "${base.id}" and base_version "${base.base_version}", to export over it.` };
      }
      if (!isStr(a.name) || !/^[\w .-]{1,80}$/.test(a.name)) throw new Refusal({ field: 'name', fix: 'name is a short file name: letters, digits, spaces, dots and dashes, e.g. "rough cut 1".' });
      const withCutList = a.cut_list !== undefined && a.cut_list !== null;
      if (!base && !withCutList && (!Array.isArray(a.ranges) || !a.ranges.length)) throw new Refusal({ field: 'ranges', fix: 'ranges lists what goes in, in order: claim ids ("c12"), observation ids ("o40"), range URIs, or {"asset", "in", "out"}, or give cut_list.' });
      if (a.ranges !== undefined && (!Array.isArray(a.ranges) || !a.ranges.length)) throw new Refusal({ field: 'ranges', fix: 'ranges lists what goes in, in order: claim ids ("c12"), observation ids ("o40"), range URIs, or {"asset", "in", "out"}.' });
      checkShape({ title: a.title, event: a.event, labels: a.labels }, 'export');
      let exportAnswersNotes;
      if (a.answers_notes !== undefined && a.answers_notes !== null) {
        const noteExists = (id) => !!store.db.prepare("SELECT 1 FROM precedents WHERE id = ? AND project = ? AND kind = 'note'").get(id, a.project);
        const list = checkAnswersNotes(a.answers_notes, 'answers_notes', { noteExists });
        if (list.length) exportAnswersNotes = list;
      }
      const getAsset = (id) => (store.inProject(a.project, id) ? store.getAsset(id) : null);

      const resolveCutList = (cl) => {
        if (!cl || typeof cl !== 'object' || Array.isArray(cl)) {
          throw new Refusal({ field: 'cut_list', fix: 'cut_list is an object { spine: [...], connected?: [...], markers?: [...] }.' });
        }
        const badTop = unknownFields(cl, ['spine', 'connected', 'markers'], { what: 'cut_list' });
        if (badTop.length) throw new Refusal(badTop);
        if (!Array.isArray(cl.spine) || !cl.spine.length || cl.spine.length > MOST_RANGES) {
          throw new Refusal({ field: 'cut_list.spine', fix: `cut_list.spine is a non-empty list of up to ${MOST_RANGES} spine items (clip, gap, or transition).` });
        }
        if (cl.connected !== undefined && (!Array.isArray(cl.connected) || cl.connected.length > MOST_RANGES)) {
          throw new Refusal({ field: 'cut_list.connected', fix: `cut_list.connected is a list of up to ${MOST_RANGES} connected clips.` });
        }
        if (cl.markers !== undefined && (!Array.isArray(cl.markers) || cl.markers.length > 500)) {
          throw new Refusal({ field: 'cut_list.markers', fix: 'cut_list.markers is a list of up to 500 markers.' });
        }
        const checkMarkers = (list, field) => {
          if (list === undefined) return [];
          if (!Array.isArray(list) || list.length > 100) throw new Refusal({ field, fix: `${field} is a list of up to 100 markers.` });
          return list.map((m, idx) => {
            const f = `${field}[${idx}]`;
            if (!m || typeof m !== 'object' || Array.isArray(m)) throw new Refusal({ field: f, fix: 'marker is { at_s, value, duration_s?, kind? }.' });
            const bad = unknownFields(m, ['at_s', 'duration_s', 'value', 'kind'], { what: 'marker' });
            if (bad.length) throw new Refusal(bad);
            if (typeof m.at_s !== 'number' || !Number.isFinite(m.at_s) || m.at_s < 0) throw new Refusal({ field: `${f}.at_s`, fix: 'at_s is a non-negative number of seconds.' });
            if (m.duration_s !== undefined && (typeof m.duration_s !== 'number' || !Number.isFinite(m.duration_s) || m.duration_s <= 0)) {
              throw new Refusal({ field: `${f}.duration_s`, fix: 'duration_s is a positive number of seconds.' });
            }
            if (!isStr(m.value) || !m.value.trim() || m.value.length > 200) throw new Refusal({ field: `${f}.value`, fix: 'value is marker text up to 200 characters.' });
            const kind = m.kind ?? 'standard';
            if (!['standard', 'chapter', 'todo', 'todo-done'].includes(kind)) throw new Refusal({ field: `${f}.kind`, fix: 'kind is standard, chapter, todo, or todo-done.' });
            return { at_s: m.at_s, duration_s: m.duration_s, value: m.value.trim(), kind };
          });
        };
        const checkAudioOpts = (item, f) => {
          const out = {};
          if (item.volume_db !== undefined) {
            if (typeof item.volume_db !== 'number' || !Number.isFinite(item.volume_db) || item.volume_db < -96 || item.volume_db > 24) {
              throw new Refusal({ field: `${f}.volume_db`, fix: 'volume_db is a number from -96 to 24 dB.' });
            }
            out.volume_db = item.volume_db;
          }
          for (const k of ['fade_in_s', 'fade_out_s']) {
            if (item[k] !== undefined) {
              if (typeof item[k] !== 'number' || !Number.isFinite(item[k]) || item[k] < 0 || item[k] > 60) {
                throw new Refusal({ field: `${f}.${k}`, fix: `${k} is a number from 0 to 60 seconds.` });
              }
              out[k] = item[k];
            }
          }
          for (const k of ['fade_in_type', 'fade_out_type']) {
            if (item[k] !== undefined) {
              if (!['linear', 'easeIn', 'easeOut', 'easeInOut'].includes(item[k])) {
                throw new Refusal({ field: `${f}.${k}`, fix: `${k} is linear, easeIn, easeOut, or easeInOut.` });
              }
              out[k] = item[k];
            }
          }
          if (item.volume_keyframes !== undefined) {
            if (!Array.isArray(item.volume_keyframes) || item.volume_keyframes.length > 200) {
              throw new Refusal({ field: `${f}.volume_keyframes`, fix: 'volume_keyframes is a list of up to 200 { at_s, db, interp? } points.' });
            }
            out.volume_keyframes = item.volume_keyframes.map((k, idx) => {
              const kf = `${f}.volume_keyframes[${idx}]`;
              if (!k || typeof k !== 'object' || Array.isArray(k)) throw new Refusal({ field: kf, fix: 'each volume keyframe is { at_s, db, interp? }.' });
              const bad = unknownFields(k, ['at_s', 'db', 'interp'], { what: 'volume keyframe' });
              if (bad.length) throw new Refusal(bad);
              if (typeof k.at_s !== 'number' || !Number.isFinite(k.at_s) || k.at_s < 0) {
                throw new Refusal({ field: `${kf}.at_s`, fix: 'at_s is a non-negative number of seconds relative to the clip start.' });
              }
              if (typeof k.db !== 'number' || !Number.isFinite(k.db) || k.db < -96 || k.db > 24) {
                throw new Refusal({ field: `${kf}.db`, fix: 'db is a number from -96 to 24 dB.' });
              }
              if (k.interp !== undefined && !['linear', 'ease', 'easeIn', 'easeOut'].includes(k.interp)) {
                throw new Refusal({ field: `${kf}.interp`, fix: 'interp is linear, ease, easeIn, or easeOut.' });
              }
              return { at_s: round6(k.at_s), db: Math.round(k.db * 100) / 100, ...(k.interp ? { interp: k.interp } : {}) };
            }).sort((a, b) => a.at_s - b.at_s);
          }
          if (item.role !== undefined) {
            if (!isStr(item.role) || item.role.length > 40) throw new Refusal({ field: `${f}.role`, fix: 'role is a short role name like video, music, dialogue, or effects.' });
            out.role = item.role.trim();
          }
          return out;
        };
        const resolveMediaItem = (item, f) => {
          if (typeof item.asset !== 'string' || !ASSET_ID.test(item.asset)) {
            throw new Refusal({ field: `${f}.asset`, fix: 'asset is an asset id like a0123456789abcdef.' });
          }
          const asset = getAsset(item.asset);
          const src = asset && store.assetPaths(asset.id, a.project)[0]?.path;
          if (!asset || !src) throw new Refusal({ field: `${f}.asset`, fix: `asset ${item.asset} is not in project ${a.project}.` }, 404);
          const held = store.holdOf(asset.id, src);
          if (held === true) throw new Refusal({ field: f, fix: `${asset.id} is held by the owner; it is not exported.` }, 403);
          const common = {
            asset,
            src,
            held,
            name: typeof item.label === 'string' && item.label.trim() ? item.label.trim() : undefined,
            note: typeof item.note === 'string' && item.note.trim() ? item.note.trim() : undefined,
            markers: checkMarkers(item.markers, `${f}.markers`),
            ...checkAudioOpts(item, f),
            ...checkFraming({ ...item, asset }, f),
          };
          if (asset.type === 'image') {
            const dur = item.duration ?? (item.out !== undefined && item.in !== undefined ? Number(item.out) - Number(item.in) : null);
            if (typeof dur !== 'number' || !Number.isFinite(dur) || dur <= 0 || dur > 3600) {
              throw new Refusal({ field: `${f}.duration`, fix: 'a still image item requires a positive duration in seconds.' });
            }
            return { ...common, duration: dur };
          }
          const ri = item.in !== undefined ? readTime(item.in) : readTime(0);
          const ro = item.out !== undefined ? readTime(item.out) : (item.duration !== undefined ? readTime(Number(ri?.toNumber() ?? 0) + Number(item.duration)) : readTime(asset.duration));
          if (!ri || !ro || ro.cmp(ri) <= 0) {
            throw new Refusal({ field: f, fix: 'in and out are seconds on the asset with out > in.' });
          }
          const split = {};
          for (const k of ['audioStart', 'audioDuration']) {
            if (item[k] === undefined) continue;
            split[k] = readTime(item[k]);
            if (split[k] === null) throw new Refusal({ field: `${f}.${k}`, fix: `${k} is seconds on the asset.` });
          }
          return { ...common, in: ri.toString(), out: ro.toString(), ...split };
        };

        const spine = cl.spine.map((item, i) => {
          const f = `cut_list.spine[${i}]`;
          if (!item || typeof item !== 'object' || Array.isArray(item)) throw new Refusal({ field: f, fix: 'each spine item is an object.' });
          const bad = unknownFields(item, ['kind', 'asset', 'in', 'out', 'duration', 'label', 'note', 'name', 'role', 'audioStart', 'audioDuration', 'volume_db', 'volume_keyframes', 'fade_in_s', 'fade_out_s', 'fade_in_type', 'fade_out_type', 'markers', ...FRAMING_FIELDS], { what: 'spine item' });
          if (bad.length) throw new Refusal(bad);
          const kind = item.kind ?? (item.asset ? 'clip' : 'gap');
          if (!['clip', 'gap', 'transition'].includes(kind)) throw new Refusal({ field: `${f}.kind`, fix: 'kind is clip, gap, or transition.' });
          const framed = kind !== 'clip' && FRAMING_FIELDS.find((k) => item[k] !== undefined);
          if (framed) throw new Refusal({ field: `${f}.${framed}`, fix: `a ${kind} has no picture to frame: leave the field out.` });
          if (kind === 'transition') {
            const dur = item.duration ?? 0.5;
            if (typeof dur !== 'number' || !Number.isFinite(dur) || dur <= 0 || dur > 10) {
              throw new Refusal({ field: `${f}.duration`, fix: 'transition duration is a positive number up to 10 seconds.' });
            }
            return { kind: 'transition', name: item.name ?? item.label ?? 'Cross Dissolve', duration: dur };
          }
          if (kind === 'gap') {
            if (typeof item.duration !== 'number' || !Number.isFinite(item.duration) || item.duration <= 0 || item.duration > 3600) {
              throw new Refusal({ field: `${f}.duration`, fix: 'gap duration is a positive number of seconds.' });
            }
            return { kind: 'gap', duration: item.duration, label: item.label ?? 'Gap', note: item.note, markers: checkMarkers(item.markers, `${f}.markers`) };
          }
          return { kind: 'clip', ...resolveMediaItem(item, f) };
        });

        const connected = (cl.connected ?? []).map((item, i) => {
          const f = `cut_list.connected[${i}]`;
          if (!item || typeof item !== 'object' || Array.isArray(item)) throw new Refusal({ field: f, fix: 'each connected item is an object.' });
          const bad = unknownFields(item, ['lane', 'at_s', 'asset', 'in', 'out', 'duration', 'label', 'note', 'role', 'volume_db', 'volume_keyframes', 'fade_in_s', 'fade_out_s', 'fade_in_type', 'fade_out_type', 'markers', ...FRAMING_FIELDS], { what: 'connected item' });
          if (bad.length) throw new Refusal(bad);
          if (!Number.isInteger(item.lane) || item.lane === 0 || item.lane < -16 || item.lane > 16) {
            throw new Refusal({ field: `${f}.lane`, fix: 'lane is a non-zero whole number (-16 to -1 for audio/music, 1 to 16 for B-roll/photos).' });
          }
          const atS = item.at_s ?? 0;
          if (typeof atS !== 'number' || !Number.isFinite(atS) || atS < 0) {
            throw new Refusal({ field: `${f}.at_s`, fix: 'at_s is a non-negative timeline time in seconds.' });
          }
          return { lane: item.lane, at_s: atS, ...resolveMediaItem(item, f) };
        });

        const markers = checkMarkers(cl.markers, 'cut_list.markers');
        return { spine, connected, markers };
      };

      const resolvedCutList = withCutList ? resolveCutList(a.cut_list) : null;
      const clips = withCutList ? [] : (a.ranges ?? []).map((r, i) => {
        const field = `ranges[${i}]`;
        let about = null;
        let note = null;
        if (typeof r === 'string' && /^[co]\d+$/.test(r)) {
          const rec = r.startsWith('c') ? store.getClaim(r) : store.getObservation(r);
          const refused = rec?.project === a.project ? refusedRecord(rec) : 404;
          if (refused === 403) throw new Refusal({ field, fix: `${r} is about media the owner holds; it is not exported.` }, 403);
          if (refused) throw new Refusal({ field, fix: `${r} is not a record of project ${a.project}.` }, 404);
          if (!rec.about?.in) throw new Refusal({ field, fix: `${r} is not about a range of an asset.` });
          about = rec.about;
          note = `cut0 ${r}`;
        } else {
          const uriM = base ? readRangeUri(r) : null;
          const explicit = uriM ? uriM
            : (base && r && typeof r === 'object' && !Array.isArray(r) && (r.in !== undefined || r.out !== undefined) ? r : null);
          if (explicit) {
            const a0 = typeof explicit.asset === 'string' && ASSET_ID.test(explicit.asset) ? getAsset(explicit.asset) : null;
            if (!a0) throw new Refusal({ field, fix: `asset ${JSON.stringify(explicit.asset)} is not in project ${a.project}: find asset ids with find or read("cut0://project/${a.project}").` }, 404);
            const grid = gridOf(a0);
            if (!grid) throw new Refusal({ field, fix: `${a0.id} is a ${a0.type}: ranges apply to video, sound and sequences only. Use "cut0://asset/${a0.id}" as the subject.` });
            const ri = readTime(explicit.in); const ro = readTime(explicit.out);
            if (!ri || !ro) throw new Refusal({ field, fix: 'in and out are seconds from the start of the asset, as numbers (3.5) or exactly ("7007/2000"), with out after in.' });
            if (ro.cmp(ri) <= 0) throw new Refusal({ field, fix: 'in is a time from 0 on, and out later than in.' });
            const dur = seconds(a0.media?.duration_exact ?? a0.duration_exact ?? a0.duration ?? 0);
            if (ro.sub(dur).toNumber() > 2 / grid.toNumber() + 0.001) throw new Refusal({ field, fix: `out ${round6(ro.toNumber())} s is past the end of ${a0.id} (${a0.duration} s).` });
            about = { asset: a0.id, in: ri.toString(), out: ro.toString() };
            note = `cut0 cut0://range/${a0.id}/${about.in}-${about.out}`;
          } else {
            const s = parseSubject(r, { project: a.project, getAsset, extraFields: ['audioStart', 'audioDuration'] }, field);
            if (!s.about?.in) {
              const asset = getAsset(s.about?.asset);
              if (!asset) throw new Refusal({ field, fix: 'give a range, not the whole project.' });
              about = { asset: asset.id, in: '0', out: String(asset.duration) };
            } else about = s.about;
            note = `cut0 ${s.subject}`;
          }
        }
        const asset = getAsset(about.asset);
        const src = store.assetPaths(about.asset, a.project)[0]?.path;
        if (!asset || !src) throw new Refusal({ field, fix: `asset ${about.asset} is not in project ${a.project}.` }, 404);
        const split = {};
        for (const k of ['audioStart', 'audioDuration']) {
          if (r?.[k] === undefined) continue;
          split[k] = readTime(r[k]);
          if (split[k] === null) throw new Refusal({ field: `${field}.${k}`, fix: `${k} is seconds on the asset, like in and out: a number or an exact time like "1001/30000".` });
        }
        // The range lies on the clip's own frames. What was asked for, before it was put there, says how long it
        // lasts and where its sound is (fcpxml.mjs).
        const asked = said?.[i] ?? (r && typeof r === 'object' && readTime(r.in) && readTime(r.out) ? { in: readTime(r.in).toString(), out: readTime(r.out).toString() } : null);
        return { asset, src, in: about.in, out: about.out, ...(asked ? { said: asked } : {}), note, name: a.labels?.[i], ...split, held: store.holdOf(asset.id, src) };
      });
      // The rate of a file that is asked for with none: the version's own, else the film's, where a Final Cut
      // project can have it; else the one most of its clips have (sequenceRate).
      const shotsIn = versionShotsOf(store);
      const projectRate = (x) => { const r = rateOf(x?.toString()); return r && isProjectRate(r) ? r.toString() : undefined; };
      const isOf = versionOf(ctx, a, named, a.edits !== undefined ? null : withCutList ? resolvedCutList.spine.filter((x) => x.kind === 'clip' && x.in !== undefined) : clips);
      let text; let info; let format; let made = null; let sha;
      if (base) {
        const media = new Map();
        const want = (id, field) => {
          if (typeof id !== 'string' || media.has(id)) return;
          const asset = getAsset(id);
          const src = asset && store.assetPaths(id, a.project)[0]?.path;
          if (!src) return;
          if (wholly(asset.id)) throw new Refusal({ field, fix: `${asset.id} is held by the owner; it is not exported.` }, 403);
          media.set(id, { asset, src });
        };
        (Array.isArray(a.edits) ? a.edits : []).forEach((e, i) => { if (e?.op === 'insert') want(e.asset, `edits[${i}].asset`); });
        clips.forEach((c, i) => want(c.asset.id, `ranges[${i}]`));
        try {
          made = await withHolds(a.project, a.edits !== undefined
            ? { op: 'edits', ...job, edits: a.edits, media: [...media] }
            : { op: 'version', ...job, media: [...media], ranges: clips.map((c) => ({ asset: c.asset.id, in: String(c.in), out: String(c.out), ...(c.audioStart !== undefined ? { audioStart: String(c.audioStart) } : {}), ...(c.audioDuration !== undefined ? { audioDuration: String(c.audioDuration) } : {}) })) });
        } catch (e) {
          if (e instanceof Refusal && a.edits !== undefined && e.status !== 503) throw new Refusal([...e.problems, { field: 'base', fix: 'or export without a base: the plain export writes ranges as they are, without the timeline\'s titles and effects.' }], e.status);
          throw e;
        }
        ({ text, sha256: sha } = made);
        format = `FCPXML ${/<fcpxml\s[^>]*version="([^"]+)"/.exec(text)?.[1] ?? ''}`;
        const m = made.info;
        const unlaid = m.unread.map((u) => `${u.count} ${u.what}${u.count === 1 ? '' : 's'}`);
        info = {
          base: base.id, base_sha256: base.sha256, edits: m.edits, made: m.made, notes: m.notes, carried: m.carried ?? [], clips: m.laid, duration: m.duration, rate: m.rate, stale: base.stale,
          ...(unlaid.length ? { not_laid: [`what cut0 cannot play here, black and silent in this preview: ${unlaid.join(', ')}`] } : {}),
        };
      } else if (withCutList) {
        ({ text, info } = buildCutListFcpxml({
          title: a.title ?? a.name,
          event: a.event ?? `cut0 ${a.project}`,
          rate: a.rate ?? projectRate(shotsIn.filmRate(a.project)),
          ...resolvedCutList,
        }));
        format = 'FCPXML 1.14';
        sha = crypto.createHash('sha256').update(text).digest('hex');
      } else {
        ({ text, info } = buildFcpxml({ title: a.title ?? a.name, event: a.event ?? `cut0 ${a.project}`, clips, rate: a.rate ?? projectRate((isOf ? shotsIn.playing(isOf.id, a.project, {})?.rate : null) ?? null) ?? projectRate(shotsIn.filmRate(a.project)) }));
        format = 'FCPXML 1.14';
        sha = crypto.createHash('sha256').update(text).digest('hex');
      }
      const ours = new Map();
      const isOurs = (id) => { if (!ours.has(id)) ours.set(id, !!getAsset(id)); return ours.get(id); };
      const ranges = base
        ? made.info.played.filter((r) => isOurs(r.asset)).map((r) => ({ asset: r.asset, in_s: readTv(r.in).toNumber(), out_s: readTv(r.out).toNumber() }))
        : withCutList
          ? [
            ...resolvedCutList.spine.filter((x) => x.kind === 'clip' && x.in !== undefined).map((c) => ({ asset: c.asset.id, in_s: seconds(c.in).toNumber(), out_s: seconds(c.out).toNumber() })),
            ...resolvedCutList.connected.filter((c) => c.in !== undefined).map((c) => ({ asset: c.asset.id, in_s: seconds(c.in).toNumber(), out_s: seconds(c.out).toNumber() })),
          ]
          : clips.map((c) => ({ asset: c.asset.id, in_s: seconds(c.in).toNumber(), out_s: seconds(c.out).toNumber() }));
      const secs = (x) => readTv(x).toNumber();
      const over = base ? {
        length: secs(made.info.duration), unread: made.info.unread,
        shots: made.info.shots.map((x) => ({ where: `${x.item} (${x.kind}) at ${round6(secs(x.at))} s`, length_s: secs(x.duration) })),
      } : {};
      const turn = () => (base ? new Promise((go) => setImmediate(go)) : null);
      await turn();
      const most = ctx.budget?.exports;
      if (Number.isInteger(most)) {
        const mine = rulings.madeBy(ctx.lane);
        const splits = (x) => `${(x.clips ?? []).some((c) => c.audio) ? JSON.stringify(x.clips.map((c) => c.audio ?? null)) : ''}${x.framing ? JSON.stringify(x.framing.map((f) => f.line)) : ''}`;
        const same = mine.find((x) => x.project === a.project && x.info && splits(x.info) === splits(info) && rulings.samePlayed(info, x.info));
        if (same) {
          throw new Refusal({ field: 'ranges', code: 'same-version', fix: `${base ? 'this export makes' : 'these ranges make'} the same version as ${same.id}, which this run made already as "${same.name}". A version needs ranges of its own; if the change cannot be made with ranges alone, say so in your done line instead.` }, 409);
        }
        if (mine.length >= most) {
          rulings.refused(ctx.lane, 'versions');
          throw new Refusal({ field: 'budget', code: 'versions-made', fix: `${ctx.lane} has made ${mine.length} of the ${most} version${most === 1 ? '' : 's'} the plan the owner agreed to allows. Do not export again: end with your done line. The owner starts a new run for more.` }, 409);
        }
      }
      const against = rulings.broken(a.project, info, ctx.lane, over);
      if (against.length) {
        const t = rulings.refused(ctx.lane, 'noes', against.map((x) => x.ruling));
        const run = Number.isInteger(ctx.budget?.exports);
        const then = !run ? '' : t.noes >= ASK_AFTER ? ` This run has had ${t.noes} exports refused for the owner's standing noes: it ends here and asks the owner.`
          : ` After ${ASK_AFTER} exports refused for the owner's standing noes, dry runs included, the run ends and asks the owner.`;
        throw new Refusal(against.map((x) => ({
          field: x.field, code: 'standing-no', ruling: x.ruling,
          fix: `${x.ruling}: the owner said no to this change, and that no stands. Leave the change out of this version, or end without exporting and say that the owner must allow ${x.ruling} for this run.${then}`,
        })), 409);
      }
      // How each clip that asked for it sits in the frame, read from the file; and what the file cannot carry.
      const framedAs = withCutList ? {
        ...(info.framing ? { frame: `${info.frame.width} by ${info.frame.height}${info.frame.guessed ? ', a guess' : ''}`, framing: info.framing.map((x) => x.line) } : {}),
        ...(info.not_carried ? { not_carried: info.not_carried } : {}),
      } : {};
      const lost = framedAs.not_carried?.length ? ` ${framedAs.not_carried.length === 1 ? 'One thing' : `${framedAs.not_carried.length} things`} Final Cut cannot take from this file: see not_carried.` : '';
      if (a.dry_run === true) {
        await turn();
        const checked = checks.run(a.project, ranges, { whole: true, ...over });
        const what = base ? `the owner's timeline (base ${base.id}) with ${plural(made.info.edits, 'edit')}` : `${info.clips.length} clips, ${round6(info.duration_s)} s at ${info.rate_name} fps`;
        return {
          dry_run: true, written: false, name: a.name, format, ...(isOf ? { version: isOf.id } : {}), ...(base ? { base: base.id, base_version: base.base_version, edits: made.edits, notes: made.info.notes } : { rate: info.rate_name, duration_s: round6(info.duration_s), clips: info.clips.length, warnings: info.warnings, ...framedAs }),
          ...(checked.checks ? { checks: checked } : {}),
          line: `Checked "${a.name}": ${what}. Nothing was written, and a dry run is not an export.${lost}${checks.line(checked)}`,
        };
      }
      const dir = path.join(exportDir, a.project);
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      const file = path.join(dir, `${a.name.replace(/\s+/g, '-')}-${Date.now()}.fcpxml`);
      const part = partOf(file);
      let ev;
      const parentBranch = typeof ctx.budget?.parent === 'string' ? ctx.budget.parent : null;
      try {
        await fsp.writeFile(part, text, { mode: 0o600 });
        exportStep('written');
        await turn();
        ev = store.recordExport(env(ctx), a.project, { name: a.name, file, sha256: sha, info: { ...info, format, ...(isOf ? { version: isOf.id } : {}), ...(parentBranch ? { parent: parentBranch } : {}), ...(exportAnswersNotes?.length ? { answers_notes: exportAnswersNotes } : {}) } });
      } catch (e) {
        await fsp.rm(part, { force: true });
        throw e;
      }
      exportStep('recorded');
      await fsp.rename(part, file);
      await turn();
      const checked = checks.run(a.project, ranges, { whole: true, ...over });
      const link = `${origin}/#/x/${ev.ref}`;
      const opens = isOf ? `It is the file of ${isOf.id} ("${short(isOf.label)}"), and the owner finds it there (${link}).`
        : `The owner opens it from the board (${link}).${Number.isInteger(ctx.budget?.exports) ? '' : ' It is the file of no version: give version ("b12") and it stands with that one.'}`;
      if (base) {
        const m = made.info;
        return {
          id: ev.ref, name: a.name, format, ...(isOf ? { version: isOf.id } : {}), base: base.id, base_version: base.base_version, ...(parentBranch ? { parent: parentBranch } : {}), edits: made.edits, made: m.made, notes: m.notes, carried: m.carried ?? [], stale: base.stale, sha256: sha,
          ...(checked.checks ? { checks: checked } : {}),
          line: `Exported "${a.name}" as ${ev.ref}: the owner's timeline (base ${base.id}) with ${plural(m.edits, 'edit')}${m.notes.length ? `; ${m.notes.join(' ')}` : ''}. ${base.stale ? `Base ${base.id}: ${STALE_LINE}. ` : ''}${opens}${checks.line(checked)}${checked.unchecked?.length ? ` Checks ${checked.unchecked[0].words}.` : ''}`,
        };
      }
      return {
        id: ev.ref, name: a.name, format, ...(isOf ? { version: isOf.id } : {}), ...(parentBranch ? { parent: parentBranch } : {}), rate: info.rate_name, duration_s: round6(info.duration_s), clips: info.clips.length,
        ...(withCutList ? { connected: info.connected?.length ?? 0, transitions: info.transitions ?? 0, markers: info.markers ?? 0 } : {}),
        warnings: info.warnings, ...framedAs, sha256: sha,
        ...(checked.checks ? { checks: checked } : {}),
        line: `Exported "${a.name}" as ${ev.ref}: ${info.clips.length} clips${withCutList && info.connected?.length ? `, ${info.connected.length} connected` : ''}, ${round6(info.duration_s)} s at ${info.rate_name} fps. ${NO_BASE_LINE} ${opens}${lost}${checks.line(checked)}`,
      };
    },

    async frame_lookup(ctx, a = {}) {
      need(ctx, 'read');
      return ingest.frames.forAgent(a, { footage, lane: ctx.lane });
    },

    preview(ctx, a = {}) {
      need(ctx, 'read');
      if (!previews) throw new Refusal({ field: 'tool', fix: 'previews are not set up on this daemon.' }, 404);
      return previews.request(a, { lane: ctx.lane });
    },

    show_footage(ctx, a = {}) {
      need(ctx, 'read');
      if (!chatView) throw new Refusal({ field: 'tool', fix: 'showing footage is not set up on this daemon.' }, 404);
      return chatView.show(ctx, a, { ...graph.reader(), lane: ctx.lane });
    },

    open_shown(ctx, a = {}) {
      need(ctx, 'read');
      if (!chatView) throw new Refusal({ field: 'tool', fix: 'showing footage is not set up on this daemon.' }, 404);
      return chatView.open(ctx, a);
    },

    look_at_frames(ctx, a = {}) {
      need(ctx, 'read');
      if (!frames) throw new Refusal({ field: 'tool', fix: 'frames are not set up on this daemon.' }, 404);
      // What the owner shares of a film goes to its own agents, pictures as well as words.
      if (typeof a.project === 'string' && !graph.ofFilm(ctx.lane, a.project)) throw new Refusal({ field: 'project', fix: 'still pictures of a film go to the agents of that film alone, and your work is in another.' }, 403);
      return frames.look(ctx, a, graph.reader());
    },

    async listen(ctx, a = {}) {
      need(ctx, 'propose');
      if (!listener) throw new Refusal({ field: 'tool', fix: 'listening is not set up on this daemon.' }, 404);
      const text = JSON.stringify(a ?? {});
      let plain = text;
      for (let i = 0; i < 3; i++) { try { plain = decodeURIComponent(plain); } catch { plain = plain.replace(/%([0-9a-f]{2})/gi, (m, h) => String.fromCharCode(parseInt(h, 16))); } }
      const key = store.activity.carries?.(text) || store.activity.carries?.(plain);
      if (key) throw key === 'kept' ? new Refusal({ field: 'arguments', fix: 'the arguments carry a key cut0 keeps secret: leave it out.' }) : keyRefusal(key, 'arguments');
      return listener.request(ctx, a);
    },

    async deliver(ctx, a = {}) {
      need(ctx, 'export');
      if (!deliver) throw new Refusal({ field: 'tool', fix: 'film files are not set up on this daemon.' }, 404);
      return deliver.request(ctx, a, { seen: (cls) => privateAllowed(cls, a.project) });
    },

    relay(ctx, a = {}) {
      need(ctx, 'relay');
      const bad = unknownFields(a, [
        'post', 'text', 'chat_time', 'option', 'yes', 'project', 'about', 'context', 'class', 'model',
        'precedent', 'practice', 'identity', 'outlet', 'placement', 'override', 'arc', 'series', 'reference',
      ], { what: 'relay', skip: ['author', 'words'] });
      if (bad.length) throw new Refusal(bad);
      const relayModel = resolveModel(ctx, a.model);
      const voice = { actor: 'relayed', type: 'agent', relayed_by: ctx.lane, ...(relayModel ? { relayed_model: relayModel } : {}) };
      if (a.precedent !== undefined || a.practice !== undefined) {
        const what = a.precedent !== undefined ? 'precedent' : 'practice';
        checkShape(a[what], what);
        if (what === 'precedent') {
          const r = store.addPrecedent(voice, a.project, a.precedent);
          return { id: r.id, duplicate: r.duplicate, line: `${r.duplicate ? 'Already recorded' : 'Recorded'} the owner's words as precedent ${r.id} (author relayed).` };
        }
        const r = store.addPractice(voice, a.project, a.practice);
        return { event: r.event, line: `Recorded how the step went (event ${r.event}, author relayed).` };
      }
      const lv = graph.relayKey(a);
      if (lv) { checkShape(a[lv], lv); return graph.relayLevel(voice, lv, a[lv]); }
      checkShape({ text: a.text, context: a.context }, 'relay');
      if (a.post !== undefined) {
        const ev = store.relay(ctx.lane, a, { model: relayModel });
        return { id: ev.id, line: `Relayed the owner's chat words on ${a.post} (event ${ev.id}, author relayed).` };
      }
      const ev = store.words(voice, a);
      return { id: ev.ref, line: `Recorded the owner's words as ${ev.ref} (author relayed).` };
    },

    film_parts(ctx, a = {}) {
      need(ctx, 'propose');
      sameLane(ctx, a);
      const bad = unknownFields(a, ['project', 'parts', 'patch', 'replace', 'prior_routes', 'premise', 'lane'], { what: 'film_parts' });
      if (bad.length) throw new Refusal(bad);
      checkShape(a, 'film_parts');
      const project = a.project;
      checkProjectId(project, 'project');
      store.needProject(project);
      const plan = a.patch !== undefined
        ? planFilmPatch(store, project, a, { owner: false })
        : planFilmParts(store, project, a, { owner: false });
      const res = store.addFilmParts(env(ctx), project, plan);
      const verb = plan.patch_mode ? 'Patched' : 'Grouped';
      return {
        project,
        scenes: res.scenes,
        branches: res.branches,
        claims: res.claims,
        prior_routes: res.prior_routes,
        line: `${verb} ${res.scenes.length} scene${res.scenes.length === 1 ? '' : 's'} and ${res.branches.length} version${res.branches.length === 1 ? '' : 's'} in ${project}.${askInRecords(store, project, res.branches.map((b) => b.id), ctx.lane)}`,
      };
    },
  };

  return { tools: { ...tools, ...loop.tools }, readUri, loop };
}
