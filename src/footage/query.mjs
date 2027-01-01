// Single-query compound multi-layer footage search (sync & async visual search) and board route views.
import { Refusal, checkProjectId } from '../refusal.mjs';
import { round6, rangeUri } from '../records.mjs';
import { scopeOf } from '../scene-work.mjs';
import { notSearched } from '../not-searched.mjs';
import { readerKey } from '../reader-key.mjs';
import { continuityOf } from '../continuity.mjs';
import { vlmSearchText } from '../vlm.mjs';
import {
  encodeVisualQuery, searchVisualEmbeddings, defaultSiglipModelsDir, siglipAvailable, vectorsTurn, visualAssets,
} from '../visual-search.mjs';
import {
  OWNER_READER, DEFAULT_LIMIT,
  round2, round3, canSeeSpeech, canSeeClass, mergeSpans, intersectSpanLists, subtractSpanList, hasLabel,
} from './common.mjs';
import { projectClipProfiles } from './profile-cache.mjs';
import { among } from './among.mjs';
import { openLine, playedIn } from '../moments.mjs';
import { laughsView } from './laughs.mjs';
import { howMany, peopleOf } from '../people.mjs';
import { measureConceptLinks } from './concept-links.mjs';
import { anglesView, detectTakeGroups, retakesView } from './together.mjs';
import { describedIn, isAsked, namesPeople } from './described.mjs';
import { askedOf, emptiedLine, footageSteps } from './asked.mjs';
import { findLines, saidInLines, secondsIn } from '../happenings/search.mjs';
import { seenByClip, seenTold, wroteOfSeconds } from '../happenings.mjs';
import { lookedBy, saidBy } from '../happenings/store.mjs';
import { picturesLike, tellApart, wanting, withPictureWords } from './picture-words.mjs';
import { projectPlaces } from '../places-infer.mjs';
import { placesNamed } from '../places-named.mjs';
import { timeOfDay } from '../local-time.mjs';
import { SHORT, shortMatch } from './short.mjs';
import { doubtsOf, unsureOf } from './doubt.mjs';
import { clipLine, knownLine, knownOf, knownOfClip, sureLine } from '../known.mjs';
import { findingClips } from '../kit/files-in.mjs';
import { countedMark, footageHere } from '../footage-here.mjs';
import { damagedIn, damagedLine, unbroken, wholly } from '../damaged.mjs';
import { KEEP_OUT, askFirstAt, leftOf, neverLine, neverOf } from '../keep-out.mjs';
import { BY_PICTURE, NOBODY, SEEN, WHO, failedMark, notLooked, notLookedLine } from '../not-looked.mjs';
import { A_MOMENT_S, LITTLE, LOOK_AT_THEM, MORE_COME, NEAR, NOTHING, coverageOf, heardLine, heardOf, lookedLine, nextStep, picturesLine, seenLine, shortEventsLine } from './looked.mjs';
import { MOMENT_VIEWS, parseAnalyzersQuery, analyzersOfProject, parseFootageQuery, matchCameraMotionFilter } from './filters.mjs';
import { forgettable } from '../newest.mjs';
import { openGate } from '../heavy/gate.mjs';
import { copyIndexOf } from '../copies.mjs';
import { recordUnderHold } from '../holds.mjs';
import { inferProjectRoot } from '../sent-films.mjs';
import { SPEECH_WITHHELD } from '../speech-switch.mjs';
import { oncePerMoment } from './same-moment.mjs';
import { wordsLeft } from '../words-read.mjs';
import { collectReferencedMedia } from '../work-folders/referenced-media.mjs';

const queryFootageCache = forgettable();
// A line answers a question from so much of it on, and from so much of what the best has; a clip that fits by its labels alone,
// where others have a line, counts so much.
const TOLD_LEAST = 0.42; const TOLD_NEAR = 0.6; const NO_LINE = 0.6;

// The person asked for: a single letter (A..H), a word of their name, or their number.
const isNumber = (word) => /^person-\d+$/.test(word);
const isLetter = (word) => /^[a-z]$/i.test(word);
const personWanted = (store, project, person) => {
  if (!person) return null;
  const word = String(person).trim().toLowerCase();
  if (!word) return null;
  const p = peopleOf(store, project);
  if (isLetter(word)) return p.byLetter(word)?.id ?? word;
  if (isNumber(word)) return p.numbered(word)?.id ?? word;
  return word;
};

// Collect assets currently used in the live FILM.tsv part tables + credits photo table JSON (in addition to branches).
function liveFilmUsedAssets(store, project) {
  const used = new Set();
  const root = inferProjectRoot(store, project);
  if (!root) return used;
  try {
    const collected = collectReferencedMedia(root);
    const byPath = new Map();
    for (const r of store.db.prepare('SELECT asset, path FROM asset_paths WHERE project = ?').all(project)) {
      byPath.set(r.path, r.asset);
    }
    for (const f of collected.files) {
      if (f.parts.length > 0 && byPath.has(f.path)) {
        used.add(byPath.get(f.path));
      }
    }
  } catch { /* ignore */ }
  return used;
}

// The facts an agent or the person stored of the film's clips, by clip, as this reader may have them: none of a
// stretch that is held back.
function storedFacts(store, project, reader) {
  const by = new Map();
  for (const rf of store.listRangeFacts({ project, includeCrossProject: true, limit: 10000 })) {
    if (rf.kind === 'question' || rf.kind === KEEP_OUT) continue; // what somebody asks about a clip, or why it stays out, is nothing that is in it (clip-questions, keep-out.mjs)
    if (rf.checked === 'rejected' || rf.superseded_by) continue;
    if (!canSeeClass(reader, project, rf.class)) continue;
    if (!reader.owner && !recordUnderHold({ in_s: rf.from_s, out_s: rf.to_s }, store.heldOf(rf.asset))) continue;
    let arr = by.get(rf.asset);
    if (!arr) { arr = []; by.set(rf.asset, arr); }
    arr.push(rf);
  }
  return by;
}
// What of the film's footage this reader could not look in: what is said, private records, people by their
// faces, as not-searched.mjs names them.
const keptBack = (reader, project, prof) => [...(canSeeSpeech(reader, project, 'P') ? [] : ['speech']), ...(canSeeClass(reader, project, 'P') ? [] : ['records']), ...(prof.facesEnabled ? [] : ['faces'])];
const ofClip = (prof, asset) => [...prof.clips.values()].filter((c) => !asset || c.asset.id === asset);
// What is heard in a clip, which a search of what a shot shows leaves alone.
const SPOKEN = new Set(['speech', 'sound_event']);
const covered = (prof, descriptionsOf, files, lost, asset = null) => coverageOf(ofClip(prof, asset), (c) => descriptionsOf(c).some((x) => x.whole), { hasFile: (c) => files.has(c.asset.id), lost: (c) => lost.has(c.asset.id) });
// Those of them that could not be looked at, less those that are described all the same.
const lostSaid = (prof, descriptionsOf, lost, coverage, asset = null) => (coverage.lost ? notLookedLine(lost, { more: !!(coverage.read || coverage.unread), ids: new Set(ofClip(prof, asset).filter((c) => !descriptionsOf(c).some((x) => x.whole)).map((c) => c.asset.id)) }) : null);
// The clips that are known from a model's word alone and from stills too far apart for what is over in a moment: { clips, apart_s }, or null where there are none.
function farApart(store, project, reader, clips, factsOf) {
  const seen = seenByClip(store, project, reader); const wrote = wroteOfSeconds(store, project, reader); const gaps = [];
  for (const c of clips) {
    const of = seen.get(c.asset.id); if (c.asset.type !== 'video' || [of, ...(of?.parts ?? []), ...(wrote.get(c.asset.id) ?? [])].some((x) => lookedBy(x?.by))) continue;
    const at = [...new Set(factsOf(c).filter((f) => f.kind === 'vlm_shot').flatMap((f) => f.raw?.keyframes_s ?? []))].sort((a, b) => a - b); if (!at.length) continue;
    const gap = Math.max(...[...at, Number(c.asset.duration) || 0].map((t, i) => t - (at[i - 1] ?? 0))); if (gap > A_MOMENT_S) gaps.push(gap);
  }
  if (!gaps.length) return null; const middle = gaps.sort((a, b) => a - b)[gaps.length >> 1]; return { clips: gaps.length, apart_s: middle < 3 ? Math.round(middle * 10) / 10 : Math.round(middle) };
}
// The clips with a file on this Mac: not those that are known from a library or a board alone.
const withFile = (store) => new Set(store.db.prepare("SELECT DISTINCT asset FROM asset_paths WHERE path LIKE '/%'").all().map((r) => r.asset));
// The clips whose pictures can be searched by words here, or null where that cannot be done on this Mac.
const picturesHere = (store, project, dataDir) => (dataDir && siglipAvailable(defaultSiglipModelsDir(dataDir)) ? visualAssets(store, project) : null);
// What an answer with little in it says of the clips that cannot be found by their pictures.
function picturesLeft(store, project, prof, pictures, files, asset = null) {
  if (!pictures) return null;
  const left = ofClip(prof, asset).filter((c) => ['video', 'image'].includes(c.asset.type) && !pictures.has(c.asset.id));
  const lost = notLooked(store, project, BY_PICTURE);
  const here = left.filter((c) => files.has(c.asset.id));
  const why = new Map();
  for (const x of here.map((c) => lost.get(c.asset.id)).filter(Boolean)) why.set(x.why, (why.get(x.why) ?? 0) + 1);
  return picturesLine({ soon: here.filter((c) => !lost.has(c.asset.id)).length, fileless: left.length - here.length, lost: [...why].map(([w, n]) => [n, w]) });
}
// What a search of the pictures looked through, and what of the film it could not find: said however much it found,
// since nothing in the shots themselves tells that most of the film was not looked at yet.
function seenThrough(store, project, prof, pictures, files, asset = null, known = null) {
  const open = new Map(store.db.prepare("SELECT ref, max(json_extract(data, '$.begun')) AS begun FROM jobs WHERE kind = 'visual-embed' AND project = ? AND status IN ('queued', 'running') GROUP BY ref").all(project).map((r) => [r.ref, !!r.begun]));
  const clips = ofClip(prof, asset);
  const seen = clips.filter((c) => pictures.has(c.asset.id));
  return seenLine(seen.length, { begun: seen.filter((c) => open.get(c.asset.id)).length, left: picturesLeft(store, project, prof, pictures, files, asset), coming: clips.some((c) => open.has(c.asset.id)), known });
}
// How well the film, or the one clip that was asked for, is known (known.mjs).
const knownHere = (store, project, reader, asset) => (asset ? clipLine(knownOfClip(store, project, asset, reader)) : knownLine(knownOf(store, project, reader)));
// Whether anyone could be heard to say it: not where every clip was listened to and nobody speaks in any.
function mayBeSaid(store, project, prof, asset = null) {
  const silent = new Set(store.db.prepare("SELECT asset FROM observations WHERE project = ? AND name = 'sound.speech' AND json_array_length(value, '$.spans') = 0").all(project).map((r) => r.asset));
  return ofClip(prof, asset).some((c) => c.asset.type !== 'image' && !(silent.has(c.asset.id) && c.sound.speech_s === 0));
}
// A clip was asked for that the film has not, or that is kept from whoever asks: the same is said of both.
const isStrange = (prof, asset) => !!asset && !!prof.clips.size && !ofClip(prof, asset).length;
const joined = (...lines) => lines.filter(Boolean).join(' ');

// How much of the film there is to look through, for a search that goes another way through it: { looked, next }.
// said: what the answer says elsewhere is left out of it. next: the one step that could still find it.
// speech: the search is of what people say alone. words: it is of that too. found: how much that search gave.
export function footageLooked(store, project, reader, { asset = null, ways = 1, dataDir = null, said = [], speech = false, words = true, found = 0 } = {}) {
  const prof = projectClipProfiles(store, project, reader);
  const because = reader.unread?.(project) ?? null;
  const off = keptBack(reader, project, prof);
  const finding = findingClips(store, project);
  if (speech) {
    const shared = !off.includes('speech');
    const heard = heardOf(store, project, prof.clips.values(), (c) => !asset || c.asset.id === asset);
    const none = finding && !prof.clips.size;
    return { looked: heardLine(heard, shared, { finding, known: shared ? sureLine(knownOf(store, project, reader, asset ? new Set([asset]) : null)) : null }), next: nextStep(project, shared || because || none ? { ways: 1, coverage: heard, finding: none } : { coverage: { read: 1 }, speech: mayBeSaid(store, project, prof, asset) }) };
  }
  const stored = storedFacts(store, project, reader);
  const files = withFile(store);
  const pictures = picturesHere(store, project, dataDir);
  const lost = notLooked(store, project, SEEN);
  const descriptions = (c) => describedIn([...c.facts, ...(stored.get(c.asset.id) ?? [])]);
  const coverage = covered(prof, descriptions, files, lost, asset);
  const looked = joined(lookedLine(coverage, { off: off.filter((w) => !said.includes(w)), because, finding, strange: isStrange(prof, asset), lost: lostSaid(prof, descriptions, lost, coverage, asset), known: knownHere(store, project, reader, asset) }), found < LITTLE ? picturesLeft(store, project, prof, pictures, files, asset) : null, words && found < LITTLE && !off.includes('speech') ? wordsLeft(store, project, { among: asset ? new Set([asset]) : null }) : null);
  return { looked, next: nextStep(project, { ways, coverage, finding: finding && !prof.clips.size, pictures: !!pictures?.size, speech: off.includes('speech') && !because && mayBeSaid(store, project, prof, asset) }) };
}

// What the words of a question are looked for in, some clips at a time, before the first question.
export function* wordsReady(store, project, reader = OWNER_READER) {
  const prof = projectClipProfiles(store, project, reader); const stored = storedFacts(store, project, reader); yield;
  yield* footageSteps(prof, store.head?.()?.hash ?? null, (c) => [...c.facts, ...(stored.get(c.asset.id) ?? [])]);
}

export function queryFootage(...given) { const steps = querySteps(...given); let x; do x = steps.next(); while (!x.done); return x.value; }
// The same some clips at a time. What it gives is kept for the state of the records it began with, so it is asked for once more after it, and is
// worked out again where something was written meanwhile.
export function* querySteps(store, project, opts = {}, reader = OWNER_READER, { bound = null, visualHits = null, dataDir = null } = {}) {
  checkProjectId(project, 'project');
  const isOwner = !!reader.owner;
  const scope = !isOwner && typeof reader.lane === 'string' ? scopeOf(store, reader.lane) : null;
  if (scope && scope.project !== project) {
    throw new Refusal({ field: 'project', fix: `your work is in project ${scope.project}: query footage inside that project.` }, 403);
  }
  store.needProject(project);

  const head = !visualHits && !bound ? (store.head?.()?.hash ?? null) : null;
  // Which pictures can be searched is not in the log, so the answer is kept for as many as there were; nor is whether a
  // folder is still gone through, or which clips could not be looked at.
  const pictures = picturesHere(store, project, dataDir);
  const finding = findingClips(store, project);
  const wanted = new Set();
  // Whether what is said was read is not in the log either: it is told where the question is of that, or little is found.
  const unspoken = opts.visual_q || !canSeeSpeech(reader, project, 'P') ? null : wordsLeft(store, project, { among: opts.asset ? new Set([opts.asset]) : null, owner: isOwner });
  const qfKey = head ? `${unspoken}\0${knownHere(store, project, reader, opts.asset)}\0${project}\0${pictures ? `${pictures.size}:${vectorsTurn()}` : ''}\0${readerKey(reader, project)}${reader.unread?.(project) ?? ''}:${scope?.scene ?? ''}:${finding}:${failedMark(store, project)}:${countedMark(store, project)}\0${JSON.stringify(opts)}` : null;
  if (head && qfKey) {
    let entry = queryFootageCache.get(store);
    if (!entry || entry.head !== head) {
      entry = { head, byKey: new Map() };
      queryFootageCache.set(store, entry);
    }
    const hit = entry.byKey.get(qfKey);
    if (hit) return hit;
  }

  const view = opts.view ?? 'ranges';
  if (view === 'concepts') {
    return measureConceptLinks(store, project, { concept: opts.concept ?? null, limitPerConcept: Math.min(25, opts.limit ?? 8) }, reader);
  }
  if (view === 'beats') {
    const { clips } = projectClipProfiles(store, project, reader);
    const songs = [];
    for (const c of clips.values()) {
      if (c.asset.type !== 'audio' && !c.facts.some((f) => f.kind.startsWith('music_'))) continue;
      const beatsObs = store.listObservations({ project, asset: c.asset.id, name: 'music.beats', full: true })[0];
      const tempoObs = store.listObservations({ project, asset: c.asset.id, name: 'music.tempo', full: true })[0];
      if (!beatsObs && !tempoObs) continue;
      songs.push({
        asset: c.asset.id,
        duration_s: c.duration_s,
        bpm: tempoObs?.value?.bpm ?? null,
        meter: beatsObs?.value?.meter ?? tempoObs?.value?.meter ?? null,
        beats_count: beatsObs?.value?.beats?.length ?? 0,
        downbeats_count: beatsObs?.value?.downbeats?.length ?? 0,
        sections: c.facts.filter((f) => f.kind === 'music_section').map((f) => ({ from_s: f.from_s, to_s: f.to_s, ...f.raw })),
        marks: c.facts.filter((f) => f.kind === 'music_mark').map((f) => ({ from_s: f.from_s, to_s: f.to_s, kind: f.label, ...f.raw })),
        phrases: c.facts.filter((f) => f.kind === 'music_phrase').map((f) => ({ from_s: f.from_s, to_s: f.to_s, ...f.raw })),
        analyzer: c.analyzers.music ?? null,
      });
    }
    let beatSync = null;
    try { beatSync = continuityOf(store, project, { reader }).beat_sync ?? null; } catch { beatSync = null; }
    return {
      project,
      view: 'beats',
      songs,
      beat_sync: beatSync,
      line: `${songs.length} analyzed song${songs.length === 1 ? '' : 's'}${beatSync?.available ? `; ${beatSync.aligned}/${beatSync.total} film cuts on beat (${beatSync.downbeat_aligned} on downbeat)` : ''}.`,
    };
  }

  const prof = projectClipProfiles(store, project, reader);
  // In the film: as it plays, or in the versions the question names.
  const against = opts.version || MOMENT_VIEWS.has(view) ? playedIn(store, project, opts.version ?? null, reader, { scope }) : null;
  const inFilm = against?.versions ? (c) => against.uses.has(c.asset.id) : (c) => c.in_film === true;
  // What shows a moment from another side is asked of the clips on that side; a clip asked for may be on either.
  // Of stretches it is asked by their seconds and not by their clip: what the film has of it, and what is left (LEAST_FREE_S and longer).
  const bySeconds = view === 'ranges' || view === 'laughs'; const film = against ?? playedIn(store, project, null, reader);
  const usedIn = (c) => {
    const at = film.uses.get(c.asset.id)?.ranges ?? []; const all = inFilm(c) && (c.asset.type === 'image' || !at.length); const long = Number(c.duration_s ?? c.asset.duration) || Infinity;
    return { all, at, free: all ? [] : subtractSpanList([[0, long]], at).filter(([a, b]) => !at.length || b - a >= LEAST_FREE_S) };
  };
  const chosen = { ...among(store, project, prof.clips, view === 'angles' ? { ...opts, asset: null } : bySeconds ? { ...opts, in_film: null } : opts, inFilm), has: inFilm, against, in_film: bySeconds ? opts.in_film ?? null : null };
  // Nothing of a file that cannot be read is offered, and to no agent what is never to be used in this film, unless that clip is asked for itself: then its answer says so (keep-out.mjs).
  const damaged = damagedIn(store, project); const never = isOwner ? new Map() : neverOf(store, project); const gone = (id) => (wholly(damaged.get(id)) || never.get(id) === true) && id !== opts.asset; const usable = (c) => !gone(c.asset.id);
  if (damaged.size || never.size) { const { fits } = chosen; Object.assign(chosen, { fits: (c) => usable(c) && fits(c), clips: chosen.clips.filter(usable), gone }); }
  const together = { windowS: opts.window_s ?? 60, diffCameraOnly: opts.diff_camera ?? true, includeInferred: opts.include_inferred ?? true, asset: opts.asset ?? null, limit: opts.limit ?? DEFAULT_LIMIT };
  const coming = (out) => (finding ? { ...out, line: joined(out.line, MORE_COME) } : out);
  if (view === 'takes') return coming(detectTakeGroups(store, project, together, reader, chosen));
  if (view === 'angles') return coming(anglesView(store, project, together, reader, chosen));
  if (view === 'retakes') return coming(retakesView(store, project, together, reader, chosen));
  if (view === 'laughs') {
    // A laugh is only heard: beside each, what was seen at its seconds and who says so, or that nobody looked.
    const out = laughsView(store, project, prof, reader, chosen, { limit: opts.limit ?? DEFAULT_LIMIT, sort: opts.sort }); const seen = seenTold(store, project, reader);
    return coming({ ...out, laughs: out.laughs.map((l) => ({ ...l, ...seen(l.asset, l.laugh.from_s, l.to_s) })) });
  }
  if (view === 'people') {
    const qPerson = personWanted(store, project, opts.person);
    const filtered = prof.people.filter((p) => !qPerson || p.id.toLowerCase() === qPerson || (p.name && p.name.toLowerCase().includes(qPerson)));
    return coming({
      project,
      view: 'people',
      vision_faces_enabled: prof.facesEnabled,
      clustering: prof.faceClustering,
      total: filtered.filter((p) => !p.passing).length,
      seen_in_passing: filtered.filter((p) => p.passing).length,
      recurring: filtered.filter((p) => p.recurring).length,
      people: filtered.slice(0, opts.limit ?? DEFAULT_LIMIT),
      line: joined(`${howMany(filtered)} in ${project}.`, notLookedLine(notLooked(store, project, WHO), { what: NOBODY })),
    });
  }

  // Gather stored range_facts for the project as well (so agent/owner shot descriptions, actions,
  // places, payoffs, dead_ranges are searchable in the EXACT same single query!).
  const storedFactsByAsset = storedFacts(store, project, reader);

  // Optional concept filter pre-index
  let conceptRangesByAsset = null;
  if (opts.concept) {
    const cl = measureConceptLinks(store, project, { concept: opts.concept, limitPerConcept: 500 }, reader);
    conceptRangesByAsset = new Map();
    for (const c of cl.concepts) {
      for (const ex of c.measured_examples) {
        let arr = conceptRangesByAsset.get(ex.asset);
        if (!arr) { arr = []; conceptRangesByAsset.set(ex.asset, arr); }
        arr.push([ex.from_s, ex.to_s]);
      }
    }
  }

  const speechAllowed = canSeeSpeech(reader, project, 'P');
  const speechTokens = opts.speech_q ? opts.speech_q.toLowerCase().split(/\s+/).filter(Boolean) : [];
  const vlmTokens = opts.vlm_q ? opts.vlm_q.toLowerCase().split(/\s+/).filter(Boolean) : [];
  if (speechTokens.length && !speechAllowed) {
    return {
      project,
      view,
      total: 0,
      count: 0,
      matches: [],
      withheld: SPEECH_WITHHELD,
      line: notSearched(['speech'], { because: reader.unread?.(project) ?? null }),
      ...footageLooked(store, project, reader, { asset: opts.asset, speech: true }),
    };
  }

  const facts = new Map();
  const factsOf = (c) => { const id = c.asset.id; if (!facts.has(id)) facts.set(id, [...c.facts, ...(storedFactsByAsset.get(id) ?? [])]); return facts.get(id); };
  const descriptionsOf = (c) => describedIn(factsOf(c), opts.vlm_backend ?? null);
  const inWords = (c) => descriptionsOf(c).some((x) => x.whole);
  const people = opts.people?.length ? new Set(opts.people) : null;
  // The places this reader may know, by clip, as cut0://places gives them.
  let places = null;
  const placesOf = () => { places ??= new Map(projectPlaces(store, project, { limit: Infinity }, reader).places.filter((x) => x.place).map((x) => [x.asset, x])); return places; };
  // The question in words (opts.q), or one thing said in several ways (opts.ways, find), or its pieces as an agent hands
  // them over (opts.pieces): read as one sentence and looked for all together (asked.mjs). What another
  // option of this question says already is not read out of its words.
  const ways = opts.ways ?? null;
  const asked = opts.q || ways || opts.pieces ? askedOf({
    ways: ways ?? (opts.q ? [opts.q] : []), given: opts.pieces ?? null, skip: Object.entries(SAID_BY).filter(([, keys]) => keys.some((key) => isSet(opts[key]))).map(([kind]) => kind),
    prof, head: store.head?.()?.hash ?? null, isOwner, factsOf, descriptionsOf, placesOf, usedIn, speechAllowed,
    speechBecause: reader.unread?.(project) ?? null, personWanted: (name) => personWanted(store, project, name),
    forPage: opts.for_page === true,
    pictured: pictures?.size ? picturesLike(store, project, reader, { dataDir, asset: opts.asset ?? null, wanted }) : null,
    spots: placesNamed(store, project, reader),
    placeNames: [...(store.placeNameMap?.(project)?.values() ?? [])].filter((x) => x.name && canSeeClass(reader, project, x.class)).map((x) => x.name),
  }) : null;
  yield;
  // What somebody wrote who looked at the footage goes before what a label says: the clips by what happens in them.
  const written = new Map(); if (asked && !asked.top && asked.saying.length) {
    const lines = findLines(store, project, reader, asked.saying); if (pictures?.size) tellApart(store, project, reader, lines, opts.q || ways?.[0], { dataDir, wanted });
    for (const x of lines) written.set(x.asset, x);
  }
  // Next to a line that has all of it one with little of it does not fit; what somebody saw is held against what was asked alone.
  const mostTold = Math.max(0, ...[...written.values()].filter((x) => !x.misses).map((x) => x.score)); const leastTold = (line) => (line.looked ? TOLD_LEAST : Math.max(TOLD_LEAST, TOLD_NEAR * mostTold));
  // opts.short: each shot in one line (short.mjs), with the part of its description, or of what is said in
  // it, that has what was asked for.
  // The words as they were typed go before the others they were looked for under.
  const askedFor = [...(asked?.stems ?? []), ...vlmTokens, ...(opts.seen ?? []), ...speechTokens];
  // Who wrote what a stored fact says: nobody is named for an agent.
  const writer = (f) => (f?.kind === 'vlm_shot' ? { by: f.raw?.backend === 'cloud' ? 'cloud' : 'local', model: f.raw?.model } : f?.author ? { by: f.actor_type === 'owner' ? 'person' : f.actor_type === 'agent' ? 'agent' : 'local' } : null);
  // A line that is quoted says where its words are not sure.
  let doubt = null; const quoted = (f) => { doubt ??= doubtsOf(store, project); const unsure = unsureOf(f.value, doubt(f.asset, f.from_s, f.to_s)); return { said: f.value.text, ...(unsure ? { unsure } : {}) }; };
  const fitsBy = (words, vlm, fa, fb, spoken) => {
    const hit = words?.shots.find((x) => x.from_s < fb && x.to_s > fa)?.fact ?? vlm;
    // A word that was said, or a thing that was recognised, is given as that, beside what the shot shows.
    const kind = { speech: 'said', vision_label: 'seen', sound_event: 'sound' }[hit?.kind];
    if (kind) return { text: vlm?.raw?.shot_description, from: writer(vlm), ...(kind === 'said' ? quoted(hit) : { by: { [kind]: hit.label } }) };
    const best = hit;
    const text = best?.kind === 'vlm_shot' ? best.raw?.shot_description : best && [best.label, best.note].filter(Boolean).join(', ').replace(/_/g, ' ');
    const holds = (t, list) => list.some((a) => String(t ?? '').split(' ').some((w) => isAsked(w, a)));
    const typed = asked?.own ?? [];
    const has = (t) => holds(t, best?.kind === 'vlm_shot' && holds(vlmSearchText(best.raw), typed) ? typed : askedFor);
    const line = speechTokens.length ? spoken.find((f) => f.kind === 'speech' && speechTokens.every((t) => String(f.value?.text ?? '').toLowerCase().includes(t))) : null; const said = line?.value.text;
    // Where the sentence has none of the words, they stand in the rest of what was written: the place, a sign.
    return { text: best?.kind === 'vlm_shot' && askedFor.length && !said && !has(text) && has(vlmSearchText(best.raw)) ? vlmSearchText(best.raw) : text, ...(line ? quoted(line) : {}), from: writer(best) };
  };
  // What a shot shows in one line, with who says so: the line it was found by, else what it is described as where it fits, else, where it was found by
  // what is heard or recognised alone, what was seen in the clip. looked: false where neither an agent nor the person looked at it.
  const seenIn = opts.short || written.size ? seenByClip(store, project, reader) : null;
  const shown = (aid, line, by) => {
    const all = seenIn.get(aid) ?? null; const parts = all?.parts ?? []; const told = line ? { text: line.part?.what ?? line.c.what ?? line.h.title, from: line.part?.by ? line.part : line.c.what ? line.c : null } : by().text ? by() : { ...by(), text: all?.what ?? parts[0]?.what, from: all?.what ? all : parts[0] };
    return { ...told, who: { ...(told.text && told.from && told.from.by !== 'agent' ? { by: saidBy(told.from) } : {}), ...([told.from, all, ...parts].some((p) => lookedBy(p?.by)) ? {} : { looked_at: false }) } };
  };
  // Clips that fit everything else and could not be looked through for one thing, each counted once.
  const apart = { not_described: 0, not_looked: 0, unsure: 0, time_unknown: 0, no_time_zone: 0 };

  const matches = [];
  const near = [];
  const fitting = [];
  const personWant = personWanted(store, project, opts.person);
  const peopleHasWants = (opts.people_has ?? []).map((tok) => ({
    raw: tok.toLowerCase(),
    resolved: personWanted(store, project, tok),
  }));
  const liveUsed = opts.unused === true ? liveFilmUsedAssets(store, project) : null;
  const copyIdx = opts.dedupe_near === true ? copyIndexOf(store, project) : null;
  // When both unused=true and dedupe_near=true, exclude any asset that is a near-copy of an already-used asset.
  let usedCopyGroups = null;
  if (opts.unused === true && copyIdx) {
    usedCopyGroups = new Set();
    for (const c of prof.clips.values()) {
      if (inFilm(c) || liveUsed.has(c.asset.id)) {
        const g = copyIdx.groupOf.get(c.asset.id);
        if (g) usedCopyGroups.add(g);
      }
    }
  }
  const candidateClips = visualHits
    ? [...visualHits.hitsByAsset.keys()].map((aid) => prof.clips.get(aid)).filter(Boolean)
    : prof.clips.values();

  let looked = 0; yield;
  for (const c of candidateClips) {
    if (++looked % 200 === 0) yield;
    const aid = c.asset.id;
    if (!chosen.fits(c)) continue;
    if (opts.unused === true && (inFilm(c) || liveUsed.has(aid))) continue;
    if (usedCopyGroups && copyIdx.groupOf.has(aid) && usedCopyGroups.has(copyIdx.groupOf.get(aid))) continue;
    if (opts.no_clipping === true && c.loudness?.clipping) continue;
    if (opts.has_stutter === true && !(c.motion?.held_frames > 0)) continue;
    if (opts.has_stutter === false && (c.motion?.held_frames > 0)) continue;
    if (opts.analyzer || opts.analyzer_version) {
      const anList = Object.values(c.analyzers);
      const hitAn = anList.some((a) => (
        (!opts.analyzer || String(a.extractor ?? '').toLowerCase().includes(opts.analyzer))
        && (!opts.analyzer_version || String(a.version ?? '').toLowerCase().includes(opts.analyzer_version)
          || Object.values(a.backends ?? {}).some((b) => String(b.version ?? '').toLowerCase().includes(opts.analyzer_version)))
      ));
      if (!hitAn) continue;
    }

    const dur = Number(c.asset.duration) || 0;
    const baseDur = dur > 0 ? dur : 1;
    const allFacts = factsOf(c);

    // Place filter: matches owner place_name/cell (owner only), stored place range_fact, Vision place label, OR VLM place_setting.
    if (opts.place) {
      const ownerPlaceHit = isOwner && ((c.place_name && c.place_name.toLowerCase().includes(opts.place)) || (c.place_cell && c.place_cell.toLowerCase() === opts.place));
      const factPlaceHit = allFacts.some((f) => ['place', 'location', 'setting', 'venue', 'scene_place', 'landmark'].includes(String(f.kind).toLowerCase()) && String(f.label ?? '').toLowerCase().includes(opts.place));
      const visPlaceHit = allFacts.some((f) => f.kind === 'vision_label' && hasLabel(f, opts.place));
      const vlmPlaceHit = allFacts.some((f) => f.kind === 'vlm_shot' && (!opts.vlm_backend || f.raw?.backend === opts.vlm_backend) && String(f.raw?.place_setting ?? '').toLowerCase().includes(opts.place));
      const told = placesOf().get(aid);
      const toldHit = told && told.place.toLowerCase().includes(opts.place);
      if (!ownerPlaceHit && !factPlaceHit && !visPlaceHit && !vlmPlaceHit && !toldHit) continue;
    }

    // Start with the full clip span [0, baseDur] and intersect every active time-ranged predicate!
    let spans = opts.within ? intersectSpanLists([[0, round6(baseDur)]], [opts.within]) : [[0, round6(baseDur)]];
    spans = unbroken(spans, damaged.get(aid)); if (aid !== opts.asset) spans = leftOf(spans, never.get(aid));
    if (!spans.length) continue;
    if (bySeconds && isSet(opts.in_film)) {
      const { all, at, free } = usedIn(c);
      if (all ? !opts.in_film : !(opts.in_film ? at : free).length) continue;
      if (!all && at.length) spans = intersectSpanLists(spans, opts.in_film ? at : free);
      if (!spans.length) continue;
    }

    // 1. Person filter (single person) and multi-person AND filter (people_has=E,F)
    const matchFaceFact = (f, want, rawTok = want) => f.kind === 'face_appearance' && (
      want === 'any'
      || String(f.raw?.person ?? '').toLowerCase() === want
      || (f.raw?.letter && String(f.raw.letter).toLowerCase() === rawTok)
      || String(f.label ?? '').toLowerCase() === want
      || (!isNumber(want) && !isLetter(rawTok) && String(f.label ?? '').toLowerCase().includes(want))
    );
    if (personWant) {
      const faceSpans = allFacts
        .filter((f) => matchFaceFact(f, personWant, String(opts.person ?? '').trim().toLowerCase()))
        .map((f) => [f.from_s, f.to_s]);
      spans = intersectSpanLists(spans, mergeSpans(faceSpans, 0.5));
      if (!spans.length) continue;
    }
    if (peopleHasWants.length) {
      let allPresent = true;
      for (const req of peopleHasWants) {
        const faceSpans = allFacts
          .filter((f) => matchFaceFact(f, req.resolved, req.raw))
          .map((f) => [f.from_s, f.to_s]);
        if (!faceSpans.length) { allPresent = false; break; }
        spans = intersectSpanLists(spans, mergeSpans(faceSpans, 0.5));
        if (!spans.length) { allPresent = false; break; }
      }
      if (!allPresent) continue;
    }

    // 2. Seen (Vision labels / VLM descriptions / stored description/action/object facts): ANY of the comma-separated labels.
    if (opts.seen?.length) {
      const hitSpans = allFacts
        .filter((f) => {
          if (f.kind === 'vision_label' || ['shot_description', 'action', 'object', 'place'].includes(f.kind)) {
            return opts.seen.some((w) => hasLabel(f, w));
          }
          if (f.kind === 'vlm_shot' && (!opts.vlm_backend || f.raw?.backend === opts.vlm_backend)) {
            const txt = vlmSearchText(f.raw).toLowerCase();
            return opts.seen.some((w) => txt.includes(w));
          }
          return false;
        })
        .map((f) => [f.from_s, f.to_s]);
      spans = intersectSpanLists(spans, mergeSpans(hitSpans, 0.5));
      if (!spans.length) continue;
    }

    // 3. Not seen (subtract matching Vision label spans)
    if (opts.not_seen?.length) {
      const badSpans = allFacts
        .filter((f) => f.kind === 'vision_label' && opts.not_seen.some((w) => hasLabel(f, w)))
        .map((f) => [f.from_s, f.to_s]);
      if (badSpans.length) spans = subtractSpanList(spans, mergeSpans(badSpans));
      if (!spans.length) continue;
    }

    // 4. Sound events (ANY of comma-separated sound labels)
    if (opts.sound?.length) {
      const sndSpans = allFacts
        .filter((f) => f.kind === 'sound_event' && opts.sound.some((w) => hasLabel(f, w)))
        .map((f) => [f.from_s, f.to_s]);
      spans = intersectSpanLists(spans, mergeSpans(sndSpans, 0.5));
      if (!spans.length) continue;
    }

    // 5. Speech presence / absence / query
    if (opts.no_speech === true) {
      const silSpans = allFacts.filter((f) => f.kind === 'speech_silence').map((f) => [f.from_s, f.to_s]);
      spans = intersectSpanLists(spans, mergeSpans(silSpans, 0.2));
      if (!spans.length) continue;
    }
    if (opts.has_speech === true) {
      const spSpans = allFacts
        .filter((f) => f.kind === 'speech' || (f.kind === 'sound_event' && f.label === 'speech'))
        .map((f) => [f.from_s, f.to_s]);
      spans = intersectSpanLists(spans, mergeSpans(spSpans, 0.5));
      if (!spans.length) continue;
    }
    if (speechTokens.length) {
      const spSpans = allFacts
        .filter((f) => f.kind === 'speech' && speechTokens.every((t) => String(f.value?.text ?? '').toLowerCase().includes(t)))
        .map((f) => [f.from_s, f.to_s]);
      spans = intersectSpanLists(spans, mergeSpans(spSpans, 0.5));
      if (!spans.length) continue;
    }

    // 6. Camera motion filter
    if (opts.camera_motion?.length) {
      const cmSpans = allFacts
        .filter((f) => (
          (f.kind === 'camera_motion' && matchCameraMotionFilter(f.label, opts.camera_motion))
          || (f.kind === 'vlm_shot' && (!opts.vlm_backend || f.raw?.backend === opts.vlm_backend) && matchCameraMotionFilter(f.raw?.camera_motion, opts.camera_motion))
        ))
        .map((f) => [f.from_s, f.to_s]);
      spans = intersectSpanLists(spans, mergeSpans(cmSpans, 0.5));
      if (!spans.length) continue;
    }

    // 7. Framing filter
    if (opts.framing?.length) {
      const frSpans = allFacts
        .filter((f) => (
          (f.kind === 'shot_framing' && opts.framing.includes(String(f.label ?? '').toLowerCase()))
          || (f.kind === 'vlm_shot' && (!opts.vlm_backend || f.raw?.backend === opts.vlm_backend) && opts.framing.includes(String(f.raw?.framing ?? '').toLowerCase()))
        ))
        .map((f) => [f.from_s, f.to_s]);
      spans = intersectSpanLists(spans, mergeSpans(frSpans, 0.5));
      if (!spans.length) continue;
    }

    // 8. Visual quality / aesthetics / utility filters
    if (opts.exclude_utility === true) {
      const utilSpans = allFacts.filter((f) => f.kind === 'visual_quality' && f.label === 'utility_frame').map((f) => [f.from_s, f.to_s]);
      if (utilSpans.length) spans = subtractSpanList(spans, mergeSpans(utilSpans));
      if (!spans.length) continue;
    }
    if (opts.min_aesthetics !== null && opts.min_aesthetics !== undefined) {
      const qSpans = allFacts
        .filter((f) => f.kind === 'visual_quality' && typeof f.raw?.aesthetics_mean === 'number' && f.raw.aesthetics_mean >= opts.min_aesthetics)
        .map((f) => [f.from_s, f.to_s]);
      spans = intersectSpanLists(spans, mergeSpans(qSpans, 0.5));
      if (!spans.length) continue;
    }
    if (opts.max_aesthetics !== null && opts.max_aesthetics !== undefined) {
      const qSpans = allFacts
        .filter((f) => f.kind === 'visual_quality' && typeof f.raw?.aesthetics_mean === 'number' && f.raw.aesthetics_mean <= opts.max_aesthetics)
        .map((f) => [f.from_s, f.to_s]);
      spans = intersectSpanLists(spans, mergeSpans(qSpans, 0.5));
      if (!spans.length) continue;
    }

    // 9. Raw motion YDIF filter
    if (opts.min_motion != null || opts.max_motion != null) {
      const mSpans = allFacts
        .filter((f) => f.kind === 'motion_level'
          && (opts.min_motion == null || (typeof f.raw?.ydif_mean === 'number' && f.raw.ydif_mean >= opts.min_motion))
          && (opts.max_motion == null || (typeof f.raw?.ydif_mean === 'number' && f.raw.ydif_mean <= opts.max_motion)))
        .map((f) => [f.from_s, f.to_s]);
      spans = intersectSpanLists(spans, mergeSpans(mSpans, 0.5));
      if (!spans.length) continue;
    }

    // 10. Raw loudness LUFS filter
    if (opts.min_lufs != null || opts.max_lufs != null) {
      const lSpans = allFacts
        .filter((f) => f.kind === 'loudness_level'
          && (opts.min_lufs == null || (typeof f.raw?.mean_lufs === 'number' && f.raw.mean_lufs >= opts.min_lufs))
          && (opts.max_lufs == null || (typeof f.raw?.mean_lufs === 'number' && f.raw.mean_lufs <= opts.max_lufs)))
        .map((f) => [f.from_s, f.to_s]);
      spans = intersectSpanLists(spans, mergeSpans(lSpans, 0.5));
      if (!spans.length) continue;
    }

    // 11. Concept filter
    if (conceptRangesByAsset) {
      const cSpans = conceptRangesByAsset.get(aid) ?? [];
      spans = intersectSpanLists(spans, mergeSpans(cSpans, 0.2));
      if (!spans.length) continue;
    }

    // 12. VLM structured free-text search (across shot_description, action, place_setting, ocr_signs, lighting, expression, wardrobe, quality_notes)
    if (vlmTokens.length || opts.vlm_backend) {
      const vSpans = allFacts
        .filter((f) => {
          if (f.kind !== 'vlm_shot') return false;
          if (opts.vlm_backend && f.raw?.backend !== opts.vlm_backend) return false;
          if (!vlmTokens.length) return true;
          const hay = vlmSearchText(f.raw).toLowerCase();
          return vlmTokens.every((t) => hay.includes(t));
        })
        .map((f) => [f.from_s, f.to_s]);
      spans = intersectSpanLists(spans, mergeSpans(vSpans, 0.5));
      if (!spans.length) continue;
    }

    // 13. Local SigLIP 2 semantic visual search (visual_q)
    const visHit = visualHits ? (visualHits.hitsByAsset.get(aid) ?? null) : null;
    if (visualHits) {
      if (!visHit || !visHit.spans.length) continue;
      spans = intersectSpanLists(spans, mergeSpans(visHit.spans, 1.0));
      if (!spans.length) continue;
    }

    // 14. The time of day, the words of the descriptions and how many people: a clip in which one of them
    // was never looked at is counted apart, not taken for one that does not fit.
    const pictured = c.asset.type === 'video' || c.asset.type === 'image';
    if (opts.time_of_day?.length) {
      if (!pictured) continue;
      // When a file was made is not when it was filmed.
      const time = c.taken_source === 'container.created' ? null : timeOfDay(c.taken_time);
      if (!opts.time_of_day.includes(time ?? 'unknown')) { if (!time) apart.time_unknown += 1; continue; }
      if (time && /Z$/i.test(c.taken_time)) apart.no_time_zone += 1;
    }
    const counted = prof.counted.get(aid) ?? null;
    if (people || opts.faces === true || opts.faces === false) {
      if (!counted) continue;
      if (!counted.looked) { if (!people?.has('not_looked')) { apart.not_looked += 1; continue; } }
      else {
        // Where the words name somebody and no one was counted, or the other way round, neither is trusted.
        const nobodySaid = mergeSpans(descriptionsOf(c).filter((x) => x.whole && namesPeople(x.text)).map((x) => [x.from_s, x.to_s]));
        const unsure = intersectSpanLists(counted.none, nobodySaid);
        if (people) {
          const by = { ...counted, none: subtractSpanList(counted.none, nobodySaid), unsure, not_looked: [] };
          const wanted = intersectSpanLists(spans, mergeSpans([...people].flatMap((k) => by[k])));
          if (!people.has('unsure') && !wanted.length && intersectSpanLists(spans, unsure).length) apart.unsure += 1;
          spans = wanted;
        }
        if (opts.faces === true) spans = intersectSpanLists(spans, counted.faces);
        if (opts.faces === false) spans = subtractSpanList(spans, counted.faces);
        if (!spans.length) continue;
      }
    }

    // The question itself: what fits all of it, and apart from it what has a part of it.
    if (asked) {
      const line = written.get(aid) ?? null; if (asked.empty && !line) { if (!ways && !asked.asks) fitting.push({ c, spans, r: null, visHit, counted }); continue; }
      const r = asked.of(c); const fair = line ? line.score * asked.allows(c, line.h.who.filter((p) => line.c.who?.includes(p.key)).map((p) => p.name).filter(Boolean)) : 0;
      const lacks = line ? line.lacks.map((w) => `${w} is not in what is said of it`) : [];
      // A clip of which nobody wrote that somebody falls has only a part of a question for who falls, however much else of it is there.
      if (fair && fair >= leastTold(line) && !line.misses) {
        const at = intersectSpanLists(spans, [secondsIn(line, baseDur)]); const fits = r?.fits ? r : null;
        fitting.push({ c, spans: at.length ? [at[0]] : spans, r: { words: line.has, shots: [], in_short: [], without: [], first: null, ...fits, why: [`what happens in it: ${line.has.join(', ')}`, ...(fits?.why ?? []).filter((w) => !/^its description/.test(w))], score: 0, told: fair + 0.15 * Math.min(1, (fits?.score ?? 0) / 2) + (line.looked ? 1 : 0) }, line, visHit, counted }); continue;
      }
      if (fair >= TOLD_LEAST / 2 && !r?.fits) { const at = intersectSpanLists(spans, [secondsIn(line, baseDur)]); near.push({ c, spans: at.length ? [at[0]] : spans, r: { words: line.has, shots: [], first: null, why: [`what happens in it: ${line.has.join(', ')}`], without: lacks, in_short: line.lacks.length ? [`nothing says ${line.lacks.map((w) => `"${w}"`).join(' or ')}`] : [], near: 1 + fair, part: 1, score: 0, told: fair }, line, visHit, counted }); continue; }
      if (!r) continue;
      const both = intersectSpanLists(spans, r.spans);
      if (r.fits && both.length) { fitting.push({ c, spans: both, r: { ...r, spans: both }, visHit, counted }); if (r.zone) apart.no_time_zone += 1; continue; }
      if (pictured && r.what && Object.hasOwn(apart, r.what) && !(ways && r.what === 'not_described')) apart[r.what] += 1;
      if (r.some && r.lacking && r.why.length) near.push({ c, spans: both.length ? both : spans, r, visHit, counted });
      continue;
    }
    fitting.push({ c, spans, r: null, visHit, counted });
  }

  // Whether the film has these seconds, and which of the clip it has, as others of it may still be good.
  const filmHas = (c, a, b) => { if (!inFilm(c)) return { in_film: false }; const { all, at } = usedIn(c); return { in_film: all || at.some(([x, y]) => a < y - 1e-6 && b > x + 1e-6), ...(at.length ? { film_has: at.map((r) => r.map(round2)) } : {}) }; };
  // One clip and its stretches as the answer gives them. words: what of the question it has.
  function put(to, { c, spans, r: words, visHit, counted, line = null }) {
    const aid = c.asset.id;
    const allFacts = factsOf(c);
    // Build rich match record for each surviving [from_s, to_s] span.
    for (const [fa, fb] of spans) {
      const spanDur = round2(fb - fa);
      if (spanDur < 0.25) continue;
      if (opts.min_duration_s !== null && opts.min_duration_s !== undefined && spanDur < opts.min_duration_s) continue;
      if (opts.max_duration_s !== null && opts.max_duration_s !== undefined && spanDur > opts.max_duration_s) continue;

      const ov = (f) => f.from_s < fb - 1e-6 && f.to_s > fa + 1e-6;
      const ovFacts = allFacts.filter(ov);
      const ovSeen = [...new Set(ovFacts.filter((f) => f.kind === 'vision_label').sort((x, y) => (y.confidence ?? 0) - (x.confidence ?? 0)).map((f) => f.label))].slice(0, 8);
      const ovSound = [...new Set(ovFacts.filter((f) => f.kind === 'sound_event').sort((x, y) => (y.confidence ?? 0) - (x.confidence ?? 0)).map((f) => f.label))].slice(0, 6);
      const ovPeople = [...new Map(ovFacts.filter((f) => f.kind === 'face_appearance').map((f) => [f.raw?.person ?? f.label, { id: f.raw?.person ?? f.label, ...(f.raw?.name ? { name: f.raw.name } : {}), ...(f.raw?.likely ? { likely: true } : {}) }])).values()];
      const camF = ovFacts.find((f) => f.kind === 'camera_motion');
      const motF = ovFacts.find((f) => f.kind === 'motion_level');
      const loudF = ovFacts.find((f) => f.kind === 'loudness_level');
      const qualF = ovFacts.find((f) => f.kind === 'visual_quality');
      const frameF = ovFacts.find((f) => f.kind === 'shot_framing');
      // No speech in a range: quiet all through it, told as the no_speech filter tells it. One quiet
      // stretch in a range with a spoken line says nothing of the whole.
      const quiet = mergeSpans(ovFacts.filter((f) => f.kind === 'speech_silence').map((f) => [f.from_s, f.to_s]), 0.2).some(([a, b]) => a <= fa + 0.01 && b >= fb - 0.01);
      const silF = quiet ? ovFacts.find((f) => f.kind === 'speech_silence') : null;
      const vlmF = ovFacts
        .filter((f) => f.kind === 'vlm_shot' && (!opts.vlm_backend || f.raw?.backend === opts.vlm_backend))
        .sort((x, y) => (words ? Number(words.shots.some((w) => w.fact === y)) - Number(words.shots.some((w) => w.fact === x)) : 0) || ((y.raw?.pass === 'moment' ? 4 : 0) + (y.raw?.backend === 'cloud' ? 2 : 0)) - ((x.raw?.pass === 'moment' ? 4 : 0) + (x.raw?.backend === 'cloud' ? 2 : 0)))[0] ?? null;
      let visBest = null;
      if (visHit) {
        const spanFrames = visHit.frames.filter((fr) => fr.t >= fa - 1.5 && fr.t <= fb + 1.5);
        const top = (spanFrames.length ? spanFrames : visHit.frames).reduce((best, cur) => (!best || cur.score > best.score ? cur : best), null);
        if (top) visBest = { score: round3(top.score), peak_t: round2(top.t), model: visualHits.model };
      }

      const aes = qualF?.raw?.aesthetics_mean ?? c.quality?.aesthetics_mean ?? null;
      const spd = camF?.raw?.speed_mean ?? c.motion?.camera_speed_mean ?? null;
      const ydif = motF?.raw?.ydif_mean ?? c.motion?.median_ydif ?? null;
      const lufsVal = loudF?.raw?.mean_lufs ?? c.loudness?.integrated_lufs ?? null;
      // Opening score: rewards high aesthetics, smooth/stable camera, wide framing without faces, outdoor/place labels, >= 3s duration.
      const openingScore = round3(
        ((aes ?? 0) + 1) * 40
        + (spd !== null ? Math.max(0, 20 - spd * 60) : 5)
        + (ovPeople.length === 0 ? 15 : 0)
        + (frameF?.label === 'wide' ? 10 : 0)
        + Math.min(15, spanDur * 2.5),
      );
      const analyzersUsed = [...new Map(ovFacts.filter((f) => f.analyzer?.name).map((f) => [`${f.analyzer.name}@${f.analyzer.version ?? ''}`, { name: f.analyzer.name, version: f.analyzer.version ?? null, run: f.analyzer.run ?? null }])).values()];

      to.push({
        asset: aid,
        subject: rangeUri(aid, String(fa), String(fb)),
        from_s: fa,
        to_s: fb,
        duration_s: spanDur,
        clip: {
          type: c.asset.type,
          duration_s: c.duration_s,
          device: c.device ?? c.inferred_device,
          day: c.day,
          ...filmHas(c, fa, fb),
          ...(isOwner && c.place_name ? { place_name: c.place_name } : {}),
        },
        seen: ovSeen,
        sound: ovSound,
        people: ovPeople,
        ...(counted?.looked ? { counted: counted.at(fa, fb) } : {}),
        ...(words ? { ...(words.words.length ? { words: words.words } : {}), ...(words.why.length ? { why: words.why.join(', ') } : {}), ...(to === nearby && words.without.length ? { without: words.without.join(', '), ...(words.in_short.length ? { in_short: words.in_short.join(', ') } : {}) } : {}) } : {}),
        ...((opts.place || asked?.pieces.some((p) => p.is === 'place')) && !isOwner && placesOf().get(aid) ? { place: { name: placesOf().get(aid).place, ...(placesOf().get(aid).inferred ? { inferred: true } : {}) } } : {}),
        measurements: {
          camera_motion: camF ? { label: camF.label, ...camF.raw } : null,
          motion: motF ? { label: motF.label, ...motF.raw } : null,
          loudness: loudF ? { label: loudF.label, ...loudF.raw } : null,
          visual_quality: qualF ? { label: qualF.label, ...qualF.raw } : null,
          framing: frameF ? { label: frameF.label, ...frameF.raw } : null,
          ...(vlmF ? { vlm: { ...vlmF.raw, run: vlmF.analyzer?.run ?? null } } : {}),
          ...(visBest ? { visual_search: visBest } : {}),
          no_speech: quiet,
          ...(silF ? { speech_silence: silF.raw } : {}),
          held_frames: c.motion?.held_frames ?? 0,
        },
        analyzers: analyzersUsed,
        ...(line?.h.title ? { happening: { id: line.h.id, title: line.h.title } } : {}),
        ...(line && !opts.short ? (({ text, who }) => ({ shows: text, ...who }))(shown(aid, line)) : {}),
        _fits: opts.short ? { ...shown(aid, line, () => fitsBy(words, vlmF, fa, fb, ovFacts)), ...(words?.words.length ? { typed: words.words } : {}) } : null,
        _opening: openingScore,
        _aes: aes ?? -99,
        _mot: ydif ?? -99,
        _lufs: lufsVal ?? -120,
        _time: c.taken_time ?? '9999',
        _vis: visBest ? visBest.score : -99,
        _rel: (visBest ? visBest.score : written.size ? (words?.told ?? NO_LINE * Math.min(1, words?.score ?? 0)) * 1e5 + ((ovFacts.length * 0.1) + ((aes ?? 0) * 5) + Math.min(10, spanDur)) : (words ? words.score * 2000 : 0) + (words?.first && fa < words.first[1] && fb > words.first[0] ? 20 : 0) + ((ovFacts.length * 0.1) + ((aes ?? 0) * 5) + Math.min(10, spanDur))) - Math.min(5, c.motion?.held_frames ?? 0) - (qualF?.label === 'utility_frame' ? 3 : 0),
      });
    }
  }

  const nearby = [];
  let comeNear = 0;
  for (const one of asked && !asked.empty ? asked.most(fitting) : fitting) { put(matches, one); if (++looked % 50 === 0) yield; }
  yield;
  // Where few or none fit all of it: the clips that have most of it, a stretch each, with what each lacks.
  if (asked && (!asked.empty || written.size) && !asked.top && new Set(matches.map((m) => m.asset)).size < NEAR) {
    near.sort((a, b) => b.r.near - a.r.near || a.c.asset.id.localeCompare(b.c.asset.id));
    // What has not half of what the best has is not near next to it.
    // Under what fits, only what has half of all that was asked.
    const least = 0.5 * (matches.length ? 1 : Math.max(...near.map((x) => x.r.part)));
    const those = near.filter((x) => x.r.part >= least);
    comeNear = matches.length ? those.length : near.length;
    for (const one of those.slice(0, NEAR)) put(nearby, { ...one, spans: [one.spans.reduce((a, b) => (b[1] - b[0] > a[1] - a[0] ? b : a))] });
  }

  const sortMode = opts.sort ?? 'relevance';
  if (sortMode === 'visual' || (visualHits && sortMode === 'relevance')) {
    matches.sort((a, b) => b._vis - a._vis || b.duration_s - a.duration_s || a.asset.localeCompare(b.asset));
  } else if (sortMode === 'opening') {
    matches.sort((a, b) => b._opening - a._opening || b.duration_s - a.duration_s || a.asset.localeCompare(b.asset));
  } else if (sortMode === 'aesthetics') {
    matches.sort((a, b) => b._aes - a._aes || b.duration_s - a.duration_s || a.asset.localeCompare(b.asset));
  } else if (sortMode === 'motion') {
    matches.sort((a, b) => b._mot - a._mot || a.asset.localeCompare(b.asset));
  } else if (sortMode === 'loudness') {
    matches.sort((a, b) => b._lufs - a._lufs || a.asset.localeCompare(b.asset));
  } else if (sortMode === 'duration') {
    matches.sort((a, b) => b.duration_s - a.duration_s || a.asset.localeCompare(b.asset));
  } else if (sortMode === 'time') {
    matches.sort((a, b) => String(a._time).localeCompare(String(b._time)) || a.asset.localeCompare(b.asset) || a.from_s - b.from_s);
  } else {
    matches.sort((a, b) => b._rel - a._rel || a.asset.localeCompare(b.asset) || a.from_s - b.from_s);
  }

  // If view=clips, collapse to one best range per asset for crisp top-N clip selection (e.g., "best 3 openings").
  let finalList = matches;
  if (view === 'clips' || sortMode === 'opening') {
    const seenAssets = new Set();
    finalList = [];
    for (const m of matches) {
      if (seenAssets.has(m.asset)) continue;
      seenAssets.add(m.asset);
      finalList.push(m);
    }
  }
  // If dedupe_near=true, collapse near-copy groups (videos and burst photos) to at most one best representative.
  if (opts.dedupe_near === true && copyIdx) {
    const seenGroups = new Set();
    const deduped = [];
    for (const m of finalList) {
      const g = copyIdx.groupOf.get(m.asset);
      if (g) {
        if (seenGroups.has(g)) continue;
        seenGroups.add(g);
      }
      deduped.push(m);
    }
    finalList = deduped;
  }

  // In the short list an agent chooses from, one moment has one place, however many files it lies in.
  if (opts.short) finalList = oncePerMoment(store, project, prof.clips, finalList);
  yield; const files = withFile(store);
  const lost = notLooked(store, project, SEEN);
  const broken = damagedLine(damaged, { ids: opts.asset ? new Set([opts.asset]) : null }); const shut = isOwner || opts.asset ? null : neverLine(store, project);
  const here = opts.asset ? null : footageHere(store, project, { owner: isOwner });
  const coverage = covered(prof, descriptionsOf, files, lost, opts.asset);
  const close = ways ? new Set(matches.map((m) => m.asset)).size : null;
  const because = reader.unread?.(project) ?? null;
  const off = isOwner ? [] : keptBack(reader, project, prof);
  // Every condition of the question that is not a word looked for.
  const conditions = finalList.length ? [] : CONDITIONS.filter((k) => isSet(opts[k]));
  const wordy = opts.q || opts.vlm_q || opts.speech_q || opts.seen?.length || opts.sound?.length;

  const lim = opts.short ? Infinity : opts.limit ?? DEFAULT_LIMIT;
  const told = (list) => (opts.short ? list.map((m) => shortMatch(m, { opts, asked: askedFor, own: asked?.own, ...m._fits })) : list.slice(0, lim).map(({ _fits, _opening, _aes, _mot, _lufs, _time, _vis, _rel, ...rest }) => ({
    ...rest,
    ...(sortMode === 'opening' ? { opening_score: _opening } : {}),
    ...(visualHits && _vis > -90 ? { visual_score: _vis } : {}),
  })));
  const outMatches = told(finalList);
  // Asked for what is over in a moment: how much of the film is known from stills that may not show it.
  const far = asked?.quick ? farApart(store, project, reader, ofClip(prof, opts.asset), factsOf) : null; const missed = far && shortEventsLine(far, isOwner);
  // How it is known of a shot the film has where no list names its clip there, and once what of the film is not known.
  const unknown = openLine(film.open, reader);
  const byWhat = (m) => { const how = [...new Set((film.uses.get(m.asset)?.uses ?? []).filter((u) => u.how && u.in_s < m.to_s && u.out_s > m.from_s).map((u) => u.how))].join(', '); return !how ? m : opts.short ? { ...m, in_film_by: how } : { ...m, clip: { ...m.clip, in_film_by: how } }; };
  outMatches.forEach((m, i) => { outMatches[i] = byWhat(m); });
  // Of what the person is to be asked about first each says so, with the reason.
  if (!isOwner) outMatches.forEach((m, i) => { const ask = askFirstAt(store, project, reader, m.asset, m.from_s ?? null, m.to_s ?? null); if (ask) outMatches[i] = { ...m, ask_first: ask.why ?? true }; });

  const asAsked = !asked ? {} : matches.length || asked.empty ? { ...asked.told } : { ...asked.told, ...asked.emptied() };
  // A word that no label and no description has, and a line of what happens does, was looked for all the same.
  if (written.size) for (const k of ['not_there', 'could_not_use']) if (asAsked[k]) { asAsked[k] = asAsked[k].filter((x) => !saidInLines(store, project, reader, x.said, asked.as)); if (!asAsked[k].length) delete asAsked[k]; }
  const out = {
    project,
    view,
    sort: sortMode,
    ...(visualHits ? { visual_search: { query: opts.visual_q ?? null, model: visualHits.model, indexed_frames: visualHits.indexed_frames } } : {}),
    total_ranges: matches.length,
    total_clips: new Set((opts.short ? finalList : matches).map((m) => m.asset)).size,
    count: outMatches.length,
    ...(asked?.asks ? { asked: asAsked } : {}),
    ...(asked?.words.length ? { words: { clips_with: Object.fromEntries(asked.words.map((w) => [w.said, w.clips])), ...(asked.words.some((w) => !w.clips) && !ways ? { common_here: asked.common() } : {}) } } : {}),
    ...(Object.values(apart).some(Boolean) ? { counted_apart: Object.fromEntries(Object.entries(apart).filter(([, n]) => n)) } : {}),
    ...(ways ? { close } : {}),
    looked: joined(
      visualHits ? seenThrough(store, project, prof, visualHits.clips, files, opts.asset, knownHere(store, project, reader, opts.asset)) + (finding ? ` ${MORE_COME}` : '') : lookedLine(coverage, { because, finding, strange: isStrange(prof, opts.asset), lost: lostSaid(prof, descriptionsOf, lost, coverage, opts.asset), known: knownHere(store, project, reader, opts.asset), off: ways ? off : off.filter((w) => w === 'faces' && !opts.person) }),
      !visualHits && (close ?? finalList.length) < LITTLE ? picturesLeft(store, project, prof, pictures, files, opts.asset) : null,
      opts.speech_q || opts.no_speech || opts.has_speech || (close ?? finalList.length) < LITTLE ? unspoken : null,
    ),
    ...(here ? { footage_here: here.line } : {}), ...(broken ? { damaged: broken } : {}), ...(shut ? { never_used: shut } : {}),
    ...(missed ? { short_events: missed } : {}), ...(missed && !isOwner ? { next: LOOK_AT_THEM } : finalList.length || ways ? {} : { next: `${NOTHING} ${nextStep(project, { ways: wordy ? 1 : 0, conditions, coverage, finding: finding && !prof.clips.size, pictures: !opts.visual_q && !!pictures?.size, speech: off.includes('speech') && !because && mayBeSaid(store, project, prof, opts.asset) })}` }),
    ...(opts.short ? { short: SHORT } : {}),
    // In twelve lines only where it is asked, or where it is not the film as it plays here.
    ...(!opts.short || film.apart || isSet(opts.in_film) || opts.unused ? { in_film_means: { line: opts.short ? `Held against ${film.said}.` : film.means.line } } : {}),
    ...(unknown ? { film_not_known: unknown } : {}),
    matches: outMatches,
    ...(nearby.length ? { near: told(nearby), near_clips: comeNear } : {}),
    line: `${outMatches.length} of ${finalList.length} matching ${view === 'clips' ? 'clips' : 'ranges'} in ${new Set((opts.short ? finalList : matches).map((m) => m.asset)).size} clips.${against ? ` Held against ${against.said}.` : ''}${nearby.length && !matches.length ? ' Nothing fits all of it: near holds what comes nearest, each with what it lacks.' : nearby.length ? ' Under them near holds what fits in part, with what it lacks.' : ''}${asAsked.emptied_by ? ` ${emptiedLine(asAsked)}` : ''}${missed ? ` ${missed}` : ''}${asAsked.could_not_use?.length ? ` Without ${asAsked.could_not_use.map((x) => `"${x.said}"`).join(', ')}, which could not be looked for.` : ''}${asked && !asked.asks ? ' q held no word to look for.' : ''}${apartLine(apart)}${broken ? ` ${broken}` : ''}`,
  };
  wanting(out, wanted);
  if (head && qfKey) {
    const slot = queryFootageCache.get(store);
    if (slot?.head === head) {
      if (slot.byKey.size >= 64) slot.byKey.clear();
      slot.byKey.set(qfKey, out);
    }
  }
  return out;
}

// Which options of the search say the same as a piece of the sentence, by the piece.
const SAID_BY = {
  used: ['in_film', 'unused'], people: ['people'], person: ['person', 'people_has'], place: ['place'], day: ['day', 'from', 'to'], time: ['time_of_day'], sound: ['min_lufs', 'max_lufs'], feel: ['min_motion', 'max_motion'], camera: ['camera_motion'], framing: ['framing'],
  speech: ['no_speech', 'has_speech'], said: ['speech_q'], heard: ['sound'], length: ['min_duration_s', 'max_duration_s'], looks: ['min_aesthetics', 'max_aesthetics'],
};
const LEAST_FREE_S = 0.5; // shorter than this, what a film left of a clip is no stretch to offer
const isSet = (v) => v !== null && v !== undefined && !(Array.isArray(v) && !v.length);
const CONDITIONS = ['asset', 'in_film', 'device', 'day', 'from', 'to', 'folder', 'since', 'no_clipping', 'has_stutter', 'analyzer', 'analyzer_version', 'place', 'person', 'not_seen', 'no_speech', 'has_speech', 'camera_motion', 'framing', 'exclude_utility',
  'min_aesthetics', 'max_aesthetics', 'min_motion', 'max_motion', 'min_lufs', 'max_lufs', 'concept', 'vlm_backend', 'time_of_day', 'people', 'faces', 'min_duration_s', 'max_duration_s'];

// What could not be looked through, in words: each with what to ask for it.
const APART = {
  not_described: (n) => `${n} more ${n === 1 ? 'has' : 'have'} no description.`,
  not_looked: (n) => `In ${n} more nobody counted people: people=not_looked.`,
  unsure: (n) => `In ${n} more the words name somebody and nobody was counted: people=unsure.`,
  time_unknown: (n) => `${n} more ${n === 1 ? 'has' : 'have'} no time of filming: time_of_day=unknown.`,
  no_time_zone: (n) => `${n} of these ${n === 1 ? 'has' : 'have'} a time without its place's time zone, so the hour may be off.`,
};
const apartLine = (apart) => Object.entries(APART).filter(([k]) => apart[k]).map(([k, say]) => ` ${say(apart[k])}`).join('');

export async function queryFootageAsync(store, project, opts = {}, reader = OWNER_READER, { bound = null, dataDir = null, modelsDir = null, queryVec = null, heavy = openGate } = {}) {
  if (!opts.visual_q && !queryVec) {
    return queryFootage(store, project, opts, reader, { bound, dataDir });
  }
  const t0 = performance.now();
  const models = modelsDir ?? defaultSiglipModelsDir(dataDir);
  if (!queryVec && !siglipAvailable(models)) throw new Refusal({ field: 'visual_q', fix: 'the files that search pictures by words are not on this Mac: search with seen, and ask the owner to run "cut0 doctor", which says what is missing.' }, 409);
  const vec = queryVec ?? await heavy.answer({ kind: 'finding pictures by words' }, () => encodeVisualQuery(opts.visual_q, { modelsDir: models }));
  const tEnc = performance.now();
  const visualHits = searchVisualEmbeddings(store, project, vec, {
    reader,
    asset: opts.asset ?? null,
    limit: opts.limit ?? DEFAULT_LIMIT,
  });
  visualHits.clips = visualAssets(store, project);
  const res = queryFootage(store, project, opts, reader, { bound, visualHits, dataDir });
  if (res.visual_search) {
    res.visual_search.encode_ms = round2(tEnc - t0);
    res.visual_search.search_ms = round2(performance.now() - tEnc);
  }
  return res;
}

export function createFootageViews({ store, dataDir = null, heavy = openGate }) {
  return {
    route(p, q) {
      if (p === '/api/board/footage') {
        const project = q.get('project');
        checkProjectId(project, 'project');
        // short: a line a clip, as an agent is given it: what a page needs of each.
        const given = new URLSearchParams(q);
        given.delete('short');
        const parsed = { ...parseFootageQuery(given), ...(q.get('short') === 'true' ? { short: true, for_page: true } : {}) };
        if (parsed.visual_q) return queryFootageAsync(store, project, parsed, OWNER_READER, { dataDir, heavy });
        return withPictureWords(() => queryFootage(store, project, parsed, OWNER_READER, { dataDir }), { dataDir, heavy });
      }
      if (p === '/api/board/analyzers') {
        const project = q.get('project');
        checkProjectId(project, 'project');
        return analyzersOfProject(store, project, parseAnalyzersQuery(q), OWNER_READER);
      }
      return undefined;
    },
  };
}
