// Single-query compound multi-layer footage search (sync & async visual search) and board route views.
import { Refusal, checkProjectId } from '../refusal.mjs';
import { round6, rangeUri } from '../records.mjs';
import { scopeOf } from '../scene-work.mjs';
import { notSearched } from '../not-searched.mjs';
import { readerKey } from '../reader-key.mjs';
import { continuityOf } from '../continuity.mjs';
import { vlmSearchText } from '../vlm.mjs';
import {
  encodeVisualQuery, searchVisualEmbeddings, defaultSiglipModelsDir, siglipAvailable, visualAssets,
} from '../visual-search.mjs';
import {
  OWNER_READER, DERIVED_ANALYZER_VERSION, DEFAULT_LIMIT, MAX_LIMIT, MAX_CACHE,
  round2, round3, canSeeSpeech, canSeeClass, mergeSpans, intersectSpanLists, subtractSpanList, hasLabel,
} from './common.mjs';
import { projectClipProfiles } from './profile-cache.mjs';
import { among } from './among.mjs';
import { playedIn } from '../moments.mjs';
import { laughsView } from './laughs.mjs';
import { peopleOf } from '../people.mjs';
import { measureConceptLinks } from './concept-links.mjs';
import { anglesView, detectTakeGroups, retakesView } from './together.mjs';
import { askedWords, describedIn, findWords, isAsked, namesPeople, PEOPLE_COUNTS } from './described.mjs';
import { projectPlaces } from '../places-infer.mjs';
import { timeOfDay } from '../local-time.mjs';
import { SHORT, shortMatch } from './short.mjs';
import { LITTLE, NOTHING, coverageOf, heardLine, lookedLine, nextStep, picturesLine, seenLine } from './looked.mjs';
import { MOMENT_VIEWS, parseAnalyzersQuery, analyzersOfProject, parseFootageQuery, matchCameraMotionFilter } from './filters.mjs';
import { forgettable } from '../newest.mjs';
import { openGate } from '../heavy/gate.mjs';

const queryFootageCache = forgettable();

// The person asked for: a word of their name, or their number, which may be a part of another by now.
const isNumber = (word) => /^person-\d+$/.test(word);
const personWanted = (store, project, person) => {
  const word = person ? person.toLowerCase() : null;
  return word && isNumber(word) ? peopleOf(store, project).numbered(word)?.id ?? word : word;
};

// The facts an agent or the person stored of the film's clips, by clip, as this reader may have them.
function storedFacts(store, project, reader) {
  const by = new Map();
  for (const rf of store.listRangeFacts({ project, includeCrossProject: true, limit: 10000 })) {
    if (rf.checked === 'rejected' || rf.superseded_by) continue;
    if (!canSeeClass(reader, project, rf.class)) continue;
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
const covered = (prof, descriptionsOf, files, asset = null) => coverageOf(ofClip(prof, asset), (c) => descriptionsOf(c).some((x) => x.whole), { hasFile: (c) => files.has(c.asset.id) });
// The clips with a file on this Mac: not those that are known from a library or a board alone.
const withFile = (store) => new Set(store.db.prepare("SELECT DISTINCT asset FROM asset_paths WHERE path LIKE '/%'").all().map((r) => r.asset));
const spoken = (prof, asset = null) => coverageOf([...prof.clips.values()].filter((c) => c.asset.type !== 'image' && (!asset || c.asset.id === asset)), () => false, { layers: ['speech'] });
// The clips whose pictures can be searched by words here, or null where that cannot be done on this Mac.
const picturesHere = (store, project, dataDir) => (dataDir && siglipAvailable(defaultSiglipModelsDir(dataDir)) ? visualAssets(store, project) : null);
// What an answer with little in it says of the clips that cannot be found by their pictures.
function picturesLeft(prof, pictures, files, asset = null) {
  if (!pictures) return null;
  const left = ofClip(prof, asset).filter((c) => ['video', 'image'].includes(c.asset.type) && !pictures.has(c.asset.id));
  const soon = left.filter((c) => files.has(c.asset.id)).length;
  return picturesLine({ soon, fileless: left.length - soon });
}
const joined = (...lines) => lines.filter(Boolean).join(' ');

// How much of the film there is to look through, for a search that goes another way through it: { looked, next }.
// said: what the answer says elsewhere is left out of it. next: the one step that could still find it.
// speech: the search is of what people say alone. found: how much that search gave.
export function footageLooked(store, project, reader, { asset = null, ways = 1, dataDir = null, said = [], speech = false, found = 0 } = {}) {
  const prof = projectClipProfiles(store, project, reader);
  const because = reader.unread?.(project) ?? null;
  const off = keptBack(reader, project, prof);
  if (speech) {
    const shared = !off.includes('speech');
    const heard = spoken(prof, asset);
    return { looked: heardLine(heard, shared), next: nextStep(project, shared || because ? { ways: 1, coverage: heard } : { coverage: {}, speech: true }) };
  }
  const stored = storedFacts(store, project, reader);
  const files = withFile(store);
  const pictures = picturesHere(store, project, dataDir);
  const coverage = covered(prof, (c) => describedIn([...c.facts, ...(stored.get(c.asset.id) ?? [])]), files, asset);
  const looked = joined(lookedLine(coverage, { off: off.filter((w) => !said.includes(w)), because }), found < LITTLE ? picturesLeft(prof, pictures, files, asset) : null);
  return { looked, next: nextStep(project, { ways, coverage, pictures: !!pictures?.size, speech: off.includes('speech') && !because }) };
}

export function queryFootage(store, project, opts = {}, reader = OWNER_READER, { bound = null, visualHits = null, dataDir = null } = {}) {
  checkProjectId(project, 'project');
  const isOwner = !!reader.owner;
  const scope = !isOwner && typeof reader.lane === 'string' ? scopeOf(store, reader.lane) : null;
  if (scope && scope.project !== project) {
    throw new Refusal({ field: 'project', fix: `your work is in project ${scope.project}: query footage inside that project.` }, 403);
  }
  store.needProject(project);

  const head = !visualHits && !bound ? (store.head?.()?.hash ?? null) : null;
  // Which pictures can be searched is not in the log, so the answer is kept for as many as there were.
  const pictures = picturesHere(store, project, dataDir);
  const qfKey = head ? `${project}\0${pictures?.size ?? ''}\0${readerKey(reader, project)}${reader.unread?.(project) ?? ''}:${scope?.scene ?? ''}\0${JSON.stringify(opts)}` : null;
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
  const chosen = { ...among(store, project, prof.clips, view === 'angles' ? { ...opts, asset: null } : opts, inFilm), has: inFilm, against };
  const together = { windowS: opts.window_s ?? 60, diffCameraOnly: opts.diff_camera ?? true, includeInferred: opts.include_inferred ?? true, asset: opts.asset ?? null, limit: opts.limit ?? DEFAULT_LIMIT };
  if (view === 'takes') return detectTakeGroups(store, project, together, reader, chosen);
  if (view === 'angles') return anglesView(store, project, together, reader, chosen);
  if (view === 'retakes') return retakesView(store, project, together, reader, chosen);
  if (view === 'laughs') return laughsView(store, project, prof, reader, chosen, { limit: opts.limit ?? DEFAULT_LIMIT, sort: opts.sort });
  if (view === 'people') {
    const qPerson = personWanted(store, project, opts.person);
    const filtered = prof.people.filter((p) => !qPerson || p.id.toLowerCase() === qPerson || (p.name && p.name.toLowerCase().includes(qPerson)));
    return {
      project,
      view: 'people',
      vision_faces_enabled: prof.facesEnabled,
      clustering: prof.faceClustering,
      total: filtered.length,
      recurring: filtered.filter((p) => p.recurring).length,
      people: filtered.slice(0, opts.limit ?? DEFAULT_LIMIT),
      line: `${filtered.length} ${filtered.length === 1 ? 'person' : 'people'} (${filtered.filter((p) => p.recurring).length} recurring) in ${project}.`,
    };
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
      withheld: 'class P: transcript lines are shared with agents only when the owner turns on share.speech for this project',
      line: notSearched(['speech'], { because: reader.unread?.(project) ?? null }),
      ...footageLooked(store, project, reader, { asset: opts.asset, speech: true }),
    };
  }

  // The words asked for, in the descriptions of the whole film, before any clip is left out for another
  // reason: how much a word says depends on how many shots are described with it.
  // opts.ways: the same thing said in several ways (find). What was recognised, heard and, where it is shared,
  // said is looked through with them too.
  const asked = opts.q || opts.ways ? askedWords(opts.ways ? opts.ways.join(' ') : opts.q) : null;
  const ways = opts.ways ? opts.ways.map((w) => askedWords(w).words.map((x) => x.stem)).filter((w) => w.length) : null;
  const facts = new Map();
  const factsOf = (c) => { const id = c.asset.id; if (!facts.has(id)) facts.set(id, [...c.facts, ...(storedFactsByAsset.get(id) ?? [])]); return facts.get(id); };
  const descriptionsOf = (c) => describedIn(factsOf(c), opts.vlm_backend ?? null);
  const textsOf = ways ? (c) => describedIn(factsOf(c), null, { all: true }) : descriptionsOf;
  const found = asked?.words.length ? findWords(asked.words, [...prof.clips.values()].map((c) => [c.asset.id, textsOf(c)]), ways) : null;
  const people = opts.people?.length ? new Set(opts.people) : null;
  // The places this reader may know, by clip, as cut0://places gives them.
  const placesOf = opts.place ? new Map(projectPlaces(store, project, { limit: Infinity }, reader).places.filter((x) => x.place).map((x) => [x.asset, x])) : null;
  // opts.short: each shot in one line (short.mjs), with the part of its description, or of what is said in
  // it, that has what was asked for.
  const askedFor = [...(asked?.words ?? []), ...vlmTokens, ...(opts.seen ?? []), ...speechTokens];
  const fitsBy = (words, vlm, fa, fb, spoken) => {
    const hit = words?.shots.find((x) => x.from_s < fb && x.to_s > fa)?.fact ?? vlm;
    // A word that was said, or a thing that was recognised, is given as that, beside what the shot shows.
    const kind = ways && { speech: 'said', vision_label: 'seen', sound_event: 'sound' }[hit?.kind];
    if (kind) return { text: vlm?.raw?.shot_description, ...(kind === 'said' ? { said: hit.value.text } : { by: { [kind]: hit.label } }) };
    const best = hit;
    const text = best?.kind === 'vlm_shot' ? best.raw?.shot_description : best && [best.label, best.note].filter(Boolean).join(', ').replace(/_/g, ' ');
    const has = (t) => askedFor.some((a) => String(t ?? '').split(' ').some((w) => isAsked(w, a)));
    const said = speechTokens.length ? spoken.find((f) => f.kind === 'speech' && speechTokens.every((t) => String(f.value?.text ?? '').toLowerCase().includes(t)))?.value.text : null;
    // Where the sentence has none of the words, they stand in the rest of what was written: the place, a sign.
    return { text: best?.kind === 'vlm_shot' && askedFor.length && !said && !has(text) && has(vlmSearchText(best.raw)) ? vlmSearchText(best.raw) : text, said };
  };
  // Clips that fit everything else and could not be looked through for one thing, each counted once.
  const apart = { not_described: 0, not_looked: 0, unsure: 0, time_unknown: 0, no_time_zone: 0 };

  const matches = [];
  const personWant = personWanted(store, project, opts.person);
  const candidateClips = visualHits
    ? [...visualHits.hitsByAsset.keys()].map((aid) => prof.clips.get(aid)).filter(Boolean)
    : prof.clips.values();

  for (const c of candidateClips) {
    const aid = c.asset.id;
    if (!chosen.fits(c)) continue;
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
      const told = placesOf.get(aid);
      const toldHit = told && told.place.toLowerCase().includes(opts.place);
      if (!ownerPlaceHit && !factPlaceHit && !visPlaceHit && !vlmPlaceHit && !toldHit) continue;
    }

    // Start with the full clip span [0, baseDur] and intersect every active time-ranged predicate!
    let spans = opts.within ? intersectSpanLists([[0, round6(baseDur)]], [opts.within]) : [[0, round6(baseDur)]];

    // 1. Person filter
    if (personWant) {
      const faceSpans = allFacts
        .filter((f) => f.kind === 'face_appearance' && (
          personWant === 'any'
          || String(f.raw?.person ?? '').toLowerCase() === personWant
          || String(f.label ?? '').toLowerCase() === personWant
          || (!isNumber(personWant) && String(f.label ?? '').toLowerCase().includes(personWant))
        ))
        .map((f) => [f.from_s, f.to_s]);
      spans = intersectSpanLists(spans, mergeSpans(faceSpans, 0.5));
      if (!spans.length) continue;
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
    const words = found?.best.get(aid) ?? null;
    // Several ways, and no word in any of them to look for: nothing was asked, so nothing fits.
    if (ways && !found) continue;
    if (found && !words) { if (!ways && pictured && !descriptionsOf(c).some((x) => x.whole)) apart.not_described += 1; continue; }
    if (words) { spans = intersectSpanLists(spans, mergeSpans(words.shots.map((x) => [x.from_s, x.to_s]))); if (!spans.length) continue; }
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

      matches.push({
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
          in_film: inFilm(c),
          ...(isOwner && c.place_name ? { place_name: c.place_name } : {}),
        },
        seen: ovSeen,
        sound: ovSound,
        people: ovPeople,
        ...(counted?.looked ? { counted: counted.at(fa, fb) } : {}),
        ...(words ? { words: [...new Set(words.shots.filter((x) => x.from_s < fb && x.to_s > fa).flatMap((x) => x.words))] } : {}),
        ...(placesOf?.get(aid) && !isOwner ? { place: { name: placesOf.get(aid).place, ...(placesOf.get(aid).inferred ? { inferred: true } : {}) } } : {}),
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
        _fits: opts.short ? fitsBy(words, vlmF, fa, fb, ovFacts) : null,
        _opening: openingScore,
        _aes: aes ?? -99,
        _mot: ydif ?? -99,
        _lufs: lufsVal ?? -120,
        _time: c.taken_time ?? '9999',
        _vis: visBest ? visBest.score : -99,
        _rel: visBest ? visBest.score : (words ? words.score * 1000 : 0) + ((ovFacts.length * 0.1) + ((aes ?? 0) * 5) + Math.min(10, spanDur)),
      });
    }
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

  const files = withFile(store);
  const coverage = covered(prof, descriptionsOf, files, opts.asset);
  const close = ways ? [...new Set(matches.map((m) => m.asset))].filter((id) => found?.best.get(id).close).length : null;
  const because = reader.unread?.(project) ?? null;
  const off = isOwner ? [] : keptBack(reader, project, prof);
  // Every condition of the question that is not a word looked for.
  const conditions = finalList.length ? [] : CONDITIONS.filter((k) => opts[k] !== null && opts[k] !== undefined && !(Array.isArray(opts[k]) && !opts[k].length));
  const wordy = opts.q || opts.vlm_q || opts.speech_q || opts.seen?.length || opts.sound?.length;

  const lim = opts.short ? Infinity : opts.limit ?? DEFAULT_LIMIT;
  const outMatches = opts.short ? finalList.map((m) => shortMatch(m, { opts, asked: askedFor, ...m._fits })) : finalList.slice(0, lim).map(({ _fits, _opening, _aes, _mot, _lufs, _time, _vis, _rel, ...rest }) => ({
    ...rest,
    ...(sortMode === 'opening' ? { opening_score: _opening } : {}),
    ...(visualHits && _vis > -90 ? { visual_score: _vis } : {}),
  }));

  const out = {
    project,
    view,
    sort: sortMode,
    ...(visualHits ? { visual_search: { query: opts.visual_q ?? null, model: visualHits.model, indexed_frames: visualHits.indexed_frames } } : {}),
    total_ranges: matches.length,
    total_clips: new Set(matches.map((m) => m.asset)).size,
    count: outMatches.length,
    ...(found ? { words: { shots_with: found.shots_with, ...(asked.words.length > 1 ? { clips_with_all: [...new Set(matches.map((m) => m.asset))].filter((id) => found.best.get(id).all).length } : {}), ...(Object.values(found.shots_with).includes(0) ? { common_here: found.common() } : {}) } } : {}),
    ...(Object.values(apart).some(Boolean) ? { counted_apart: Object.fromEntries(Object.entries(apart).filter(([, n]) => n)) } : {}),
    ...(ways ? { close } : {}),
    looked: joined(
      visualHits ? seenLine(ofClip(prof, opts.asset).filter((c) => visualHits.clips.has(c.asset.id)).length) : lookedLine(coverage, { because, off: ways ? off : off.filter((w) => w === 'faces' && !opts.person) }),
      (close ?? finalList.length) < LITTLE ? picturesLeft(prof, visualHits?.clips ?? pictures, files, opts.asset) : null,
    ),
    ...(finalList.length || ways ? {} : { next: `${NOTHING} ${nextStep(project, { ways: wordy ? 1 : 0, conditions, coverage, pictures: !opts.visual_q && !!pictures?.size, speech: off.includes('speech') && !because })}` }),
    ...(opts.short ? { short: SHORT } : {}),
    matches: outMatches,
    line: `${outMatches.length} of ${finalList.length} matching footage ${view === 'clips' ? 'clips' : 'ranges'} across ${new Set(matches.map((m) => m.asset)).size} clips in ${project}.${against ? ` Held against ${against.said}.` : ''}${asked?.nobody && !people ? ' Words do not count people: for shots with nobody in them add people=none.' : ''}${asked && !asked.words.length ? ' q held no word to look for.' : ''}${apartLine(apart)}`,
  };
  if (head && qfKey) {
    const slot = queryFootageCache.get(store);
    if (slot) {
      if (slot.byKey.size >= 64) slot.byKey.clear();
      slot.byKey.set(qfKey, out);
    }
  }
  return out;
}

const CONDITIONS = ['asset', 'in_film', 'device', 'day', 'from', 'to', 'folder', 'since', 'no_clipping', 'has_stutter', 'analyzer', 'analyzer_version', 'place', 'person', 'not_seen', 'no_speech', 'has_speech', 'camera_motion', 'framing', 'exclude_utility',
  'min_aesthetics', 'max_aesthetics', 'min_motion', 'max_motion', 'min_lufs', 'max_lufs', 'concept', 'vlm_backend', 'time_of_day', 'people', 'faces', 'min_duration_s', 'max_duration_s'];

// What could not be looked through, in words: each with what to ask for it.
const APART = {
  not_described: (n) => `${n} more ${n === 1 ? 'clip has' : 'clips have'} no description to look through: find them by what was seen, seen=<thing>.`,
  not_looked: (n) => `In ${n} more nobody counted people, so they are not said to be empty: people=not_looked.`,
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
        const parsed = parseFootageQuery(q);
        if (parsed.visual_q) return queryFootageAsync(store, project, parsed, OWNER_READER, { dataDir, heavy });
        return queryFootage(store, project, parsed, OWNER_READER, { dataDir });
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
