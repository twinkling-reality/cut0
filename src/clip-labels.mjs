// What a clip is called, made in one place for every view and for what an agent hears: the owner's own
// name for it (hash-chained `asset_label` events), else the name somebody gave its file, else what is
// in it, where, who and when, from words cut0 was sure of, else the camera's file name. What a name
// looks like and how a view shortens one is in board/clip-name.js. Strictly local.
import { singleLine } from './refusal.mjs';
import { partOfDay } from './local-time.mjs';
import { underHold } from './holds.mjs';
import { peopleOf, namesFor } from './people.mjs';
import { labelKey, plainLabel, plainLabels } from './board/label-words.js';
import { givenName, nameOfParts } from './board/clip-name.js';
import { fileLinks, forgettable } from './newest.mjs';
import {
  CLIP_LABEL_KINDS, CLIP_LABEL_VIEWS, CLIP_LABEL_TABLES, LABEL_MAX,
  checkAssetLabelInput, applyAssetLabels, clipLabelStore,
} from './clip-labels-store.mjs';

export { CLIP_LABEL_KINDS, CLIP_LABEL_VIEWS, CLIP_LABEL_TABLES, checkAssetLabelInput, applyAssetLabels, clipLabelStore };

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const GENERIC_VISION = new Set([
  'adult', 'blue', 'clothing', 'conveyance', 'day', 'daylight', 'daytime', 'environment', 'event', 'human',
  'indoor', 'interior', 'land', 'landscape', 'light', 'material', 'nature', 'object', 'outdoor', 'people',
  'person', 'portal', 'scene', 'scenery', 'sky', 'structure', 'view',
]);
const PLACE_VISION = new Set([
  'airport', 'backyard', 'balcony', 'bar', 'barn', 'bathroom', 'bay', 'beach', 'bedroom', 'bridge',
  'building', 'cafe', 'camp', 'campsite', 'canal', 'canyon', 'castle', 'cave', 'church', 'city',
  'cityscape', 'classroom', 'cliff', 'coast', 'coastline', 'courtyard', 'creek', 'desert',
  'dining_room', 'dock', 'downtown', 'farm', 'field', 'fjord', 'forest', 'garden', 'glacier',
  'gym', 'hallway', 'harbor', 'harbour', 'highway', 'hill', 'home', 'hotel', 'house', 'island',
  'jungle', 'kitchen', 'lagoon', 'lake', 'lawn', 'library', 'living_room', 'lobby', 'market',
  'meadow', 'mountain', 'museum', 'ocean', 'office', 'park', 'patio', 'pier', 'plaza', 'pond',
  'pool', 'port', 'porch', 'restaurant', 'ridge', 'river', 'road', 'rooftop', 'room', 'ruins',
  'school', 'sea', 'seashore', 'shore', 'shoreline', 'sidewalk', 'slope', 'snow', 'stadium',
  'stage', 'stairs', 'station', 'store', 'stream', 'street', 'studio', 'summit', 'temple',
  'terrace', 'theater', 'town', 'trail', 'train_station', 'tunnel', 'valley', 'village', 'volcano',
  'waterfall', 'waterfront', 'woods', 'yard',
]);
// Words for what is around a thing rather than the thing, and words that are a whole drawer of things:
// said only where nothing nearer is seen. Those in GENERIC_VISION are never said alone.
const WIDE_VISION = new Set([
  'animal', 'automobile', 'blue_sky', 'canine', 'cloud', 'cloudy', 'consumer_electronics', 'container', 'drink', 'feline',
  'food', 'footwear', 'furniture', 'headgear', 'machine', 'mammal', 'musical_instrument', 'optical_equipment', 'plant',
  'sport', 'sun', 'tool', 'vehicle', 'water',
]);
const PERSON_FACT_KINDS = new Set(['person', 'people', 'character', 'subject', 'speaker']);
const PLACE_FACT_KINDS = new Set(['place', 'location', 'setting', 'venue', 'scene_place', 'landmark']);
const WHAT_FACT_KINDS = new Set(['moment', 'action', 'event', 'object', 'prop', 'payoff', 'peak']);

// Sure of a word: more likely right than not in the pictures that show it, and in enough of the clip's
// pictures (one is read each second) to be what the clip is of.
const SURE = 0.5;
const ENOUGH = 0.2;
// Pictures as read (vision.frames, each with labels [word, how sure]) -> the words cut0 is sure of,
// [[word, how sure]], those that fill the clip most first. A word counts once for its two names.
export function sureOf(frames) {
  const list = Array.isArray(frames) ? frames : [];
  const by = new Map();
  for (const f of list) {
    const here = new Map();
    for (const l of Array.isArray(f?.labels) ? f.labels : []) {
      const [word, sure] = Array.isArray(l) ? l : [l?.label, l?.score];
      if (typeof word !== 'string' || !word.trim() || !Number.isFinite(Number(sure))) continue;
      const key = labelKey(word);
      here.set(key, Math.max(here.get(key) ?? 0, Number(sure)));
    }
    for (const [key, sure] of here) { const e = by.get(key) ?? { n: 0, sum: 0 }; e.n++; e.sum += sure; by.set(key, e); }
  }
  return [...by].filter(([, e]) => e.sum / e.n >= SURE && e.n / list.length >= ENOUGH)
    .sort((a, b) => b[1].sum - a[1].sum || a[0].localeCompare(b[0])).map(([key, e]) => [key, Math.round((e.sum / e.n) * 1000) / 1000]);
}

export function formatTakenWhen(taken) {
  const raw = typeof taken === 'string' ? taken : (typeof taken?.time === 'string' ? taken.time : (typeof taken?.day === 'string' ? taken.day : null));
  if (!raw) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/.exec(raw.trim());
  if (!m) return null;
  const month = MONTHS[Number(m[2]) - 1];
  const day = Number(m[3]);
  if (!month || !day) return null;
  const datePart = `${month} ${day}`;
  if (m[4] === undefined) return datePart;
  return `${datePart} ${partOfDay(Number(m[4]))}`;
}

export function buildClipLabel({
  type = 'video',
  visionLabels = [],
  visionPeopleMax = 0,
  soundEvents = [],
  speechSnippet = null,
  namedPeople = [],
  place = null,
  placeName = null,
  placeFact = null,
  whatFact = null,
  taken = null,
  ownerLabel = null,
  fileName = null,
  otherNames = [],
  assetId = null,
} = {}) {
  const file_name = fileName || assetId || '';
  // What was seen, the most of it first: [[word, how sure], ...] (sureOf) or [{label, score}, ...]. What
  // is not sure is no name.
  const normVis = [];
  for (const item of Array.isArray(visionLabels) ? visionLabels : []) {
    const raw = Array.isArray(item) ? item[0] : item?.label;
    const score = Array.isArray(item) ? Number(item[1]) : Number(item?.score ?? 1);
    if (typeof raw !== 'string' || !raw.trim()) continue;
    if (Number.isFinite(score) && score < SURE) continue;
    const key = labelKey(raw);
    const twin = normVis.find((v) => v.key === key); // two names for one thing
    const s = Number.isFinite(score) ? score : 1;
    if (twin) twin.score = Math.max(twin.score, s);
    else normVis.push({ key, text: plainLabel(key), score: s });
  }

  // Where: explicit place fact -> owner place_name -> meta.place name/label -> top Vision place label.
  let where = null;
  let whereKey = null;
  if (typeof placeFact === 'string' && placeFact.trim()) {
    where = singleLine(placeFact, 60);
  } else if (typeof placeName === 'string' && placeName.trim()) {
    where = singleLine(placeName, 60);
  } else if (typeof place?.name === 'string' && place.name.trim()) {
    where = singleLine(place.name, 60);
  } else if (typeof place?.label === 'string' && place.label.trim()) {
    where = singleLine(place.label, 60);
  } else {
    const vp = normVis.find((v) => PLACE_VISION.has(v.key));
    if (vp) { where = vp.text; whereKey = vp.key; }
  }

  // What: explicit what fact -> specific non-place non-generic Vision label(s) -> concise speech snippet -> top sound event (for audio).
  let what = null;
  if (typeof whatFact === 'string' && whatFact.trim()) {
    what = singleLine(whatFact, 60);
  } else {
    const telling = normVis.filter((v) => v.key !== whereKey && !PLACE_VISION.has(v.key) && !GENERIC_VISION.has(v.key));
    const near = telling.filter((v) => !WIDE_VISION.has(v.key));
    const specific = near.length ? near : telling.slice(0, 1);
    if (specific.length) {
      what = specific.slice(0, 2).map((v) => v.text).join(' and ');
    } else if (typeof speechSnippet === 'string' && speechSnippet.trim()) {
      what = `"${singleLine(speechSnippet, 48)}"`;
    } else if (type === 'audio' && Array.isArray(soundEvents) && soundEvents.length) {
      what = plainLabels(soundEvents).slice(0, 2).join(' and ');
    }
  }

  // Who: owner-named people -> detected people count.
  const uniqPeople = [...new Set((Array.isArray(namedPeople) ? namedPeople : []).filter((x) => typeof x === 'string' && x.trim()).map((x) => x.trim()))];
  let who = null;
  if (uniqPeople.length === 1) who = uniqPeople[0];
  else if (uniqPeople.length === 2) who = `${uniqPeople[0]} and ${uniqPeople[1]}`;
  else if (uniqPeople.length > 2) who = `${uniqPeople[0]}, ${uniqPeople[1]} +${uniqPeople.length - 2}`;
  else if (Number(visionPeopleMax) === 1) who = '1 person';
  else if (Number(visionPeopleMax) > 1) who = `${Math.round(Number(visionPeopleMax))} people`;

  // When: short date + time of day.
  const when = formatTakenWhen(taken);

  const label_parts = { what, who, where, when };

  if (typeof ownerLabel === 'string' && ownerLabel.trim()) {
    return {
      label: singleLine(ownerLabel, LABEL_MAX),
      label_source: 'owner',
      label_parts,
      file_name,
      owner_label: singleLine(ownerLabel, LABEL_MAX),
    };
  }

  // The name somebody gave the file says it better than anything cut0 sees in it.
  const given = [fileName, ...otherNames].map(givenName).find(Boolean);
  if (given) return { label: singleLine(given, LABEL_MAX), label_source: 'given', label_parts, file_name, owner_label: null };

  const seen = nameOfParts(label_parts);
  if (seen) return { label: singleLine(seen, LABEL_MAX), label_source: 'analysis', label_parts, file_name, owner_label: null };

  return {
    label: file_name || (type === 'image' ? 'Still' : type === 'audio' ? 'Audio' : 'Clip'),
    label_source: 'filename',
    label_parts,
    file_name,
    owner_label: null,
  };
}

function cleanSpeechSnippet(raw) {
  const s = singleLine(String(raw ?? ''), 80).replace(/^["']+|["']+$/g, '').trim();
  if (s.length < 3) return null;
  if (s.length <= 44) return s;
  const cut = s.slice(0, 44);
  const sp = cut.lastIndexOf(' ');
  return (sp > 20 ? cut.slice(0, sp) : cut).trim();
}

// The words cut0 is sure of, by the observation they come from: what was seen once is not read again.
const sure = forgettable();

// What the clips of a project are called, for one reader: everything a name is made of is read here, so
// that whoever asks gets the same name. `forAsset` takes a clip, or Final Cut's entry for one, which is
// called as its file is. An agent's names leave out what it may not know: a file's name, where the
// footage was taken, and words said unless the owner lets speech out. The owner's leave out the words of a held
// part, and of a clip held whole say only which it is: `given` asks for that of any clip.
export function loadProjectLabelContext(store, project, { isOwner = true, seen = () => true, speechSeen = () => false } = {}) {
  const reader = { owner: isOwner, seen };
  const db = store.db;
  const obsNames = ['vision.labels', 'vision.people', 'sound.windows', ...(isOwner ? ['fcp.name', 'meta.place'] : []), 'meta.taken'];
  const facesEnabled = store.settingOf(project, 'vision.faces') === true;
  const allowSpeech = isOwner || speechSeen(project);
  const qs = obsNames.map(() => '?').join(', ');
  const obsByAsset = new Map();
  for (const r of db.prepare(`SELECT asset, name, value, class FROM observations
    WHERE project = ? AND asset IS NOT NULL AND name IN (${qs})
    ORDER BY CAST(substr(run, 2) AS INTEGER) DESC, event DESC`).all(project, ...obsNames)) {
    if (!isOwner && !seen(project, r.class)) continue;
    let m = obsByAsset.get(r.asset);
    if (!m) { m = new Map(); obsByAsset.set(r.asset, m); }
    if (!m.has(r.name)) {
      try { m.set(r.name, JSON.parse(r.value)); } catch { /* ignore */ }
    }
  }

  // Which picture-by-picture reading is the newest of each clip, and what it was sure of.
  const framesOf = new Map();
  for (const r of db.prepare(`SELECT asset, id FROM observations WHERE project = ? AND asset IS NOT NULL AND name = 'vision.frames'
    ORDER BY CAST(substr(run, 2) AS INTEGER) DESC, event DESC`).all(project)) if (!framesOf.has(r.asset)) framesOf.set(r.asset, r.id);
  const framesAt = db.prepare('SELECT value FROM observations WHERE id = ?');
  if (!sure.has(db)) sure.set(db, new Map());
  const seenIn = (asset, hold) => {
    const id = framesOf.get(asset);
    if (!id) return null;
    const read = () => { try { return JSON.parse(framesAt.get(id)?.value ?? 'null')?.frames ?? []; } catch { return []; } };
    if (hold) return sureOf(underHold({ name: 'vision.frames', about: null, value: { frames: read() } }, hold)?.value?.frames ?? []);
    const known = sure.get(db);
    if (!known.has(id)) known.set(id, sureOf(read()));
    return known.get(id);
  };

  // Every clip's file, and for the owner the names it goes by there and in Final Cut Pro.
  const fileAt = new Map();
  for (const r of db.prepare("SELECT asset, path FROM asset_paths WHERE project = ? AND path NOT LIKE 'fcp://%' ORDER BY event").all(project)) if (!fileAt.has(r.asset)) fileAt.set(r.asset, r.path);
  const { newest: fileOfEntry } = fileLinks(store, project);
  const entriesOf = new Map();
  if (isOwner) for (const [entry, file] of fileOfEntry) if (file && file !== entry) entriesOf.set(file, [...(entriesOf.get(file) ?? []), entry]);
  const inFinalCut = (id) => { const n = obsByAsset.get(id)?.get('fcp.name'); return (n?.of ?? 'media') === 'media' && typeof n?.name === 'string' && n.name ? n.name.split('/').pop() : null; };

  // First clean spoken line per asset from newest speech.text run (hold-safe).
  const speechByAsset = new Map();
  if (allowSpeech) {
    const newestSpeechRun = new Map();
    for (const r of db.prepare(`SELECT asset, run, in_s, out_s, value FROM observations
      WHERE project = ? AND asset IS NOT NULL AND name = 'speech.text'
      ORDER BY CAST(substr(run, 2) AS INTEGER) DESC, coalesce(in_s, 0) ASC, event ASC`).all(project)) {
      const topRun = newestSpeechRun.get(r.asset);
      if (topRun && topRun !== r.run) continue;
      if (!topRun) newestSpeechRun.set(r.asset, r.run);
      if (speechByAsset.has(r.asset)) continue;
      const hold = typeof store.heldOf === 'function' ? store.heldOf(r.asset) : null;
      if (hold === true) continue;
      let v = null;
      try { v = JSON.parse(r.value); } catch { continue; }
      if (Array.isArray(hold)) {
        const checked = underHold({ name: 'speech.text', about: { in_s: r.in_s, out_s: r.out_s }, value: v }, hold);
        if (!checked) continue;
      }
      const snip = cleanSpeechSnippet(v?.text);
      if (snip) speechByAsset.set(r.asset, snip);
    }
  }

  const ownerLabels = store.assetLabels?.(project) ?? new Map();
  const personNames = namesFor(store, project, reader);
  const placeNames = store.placeNameMap?.(project) ?? new Map();

  // Named people by asset from vision.faces (when enabled and person names exist), of the clips that are
  // surely theirs.
  const peopleByAsset = new Map();
  const addPerson = (assetId, name) => {
    if (!name) return;
    let arr = peopleByAsset.get(assetId);
    if (!arr) { arr = []; peopleByAsset.set(assetId, arr); }
    if (!arr.includes(name)) arr.push(name);
  };
  const found = facesEnabled ? peopleOf(store, project) : null;
  if (found && personNames.size > 0) {
    for (const p of found.seenBy(reader)) for (const c of p.clips) if (!c.likely) addPerson(c.asset, personNames.get(p.id)?.name);
  }

  // Active range facts enrich who/where/what.
  const placeFactByAsset = new Map();
  const whatFactByAsset = new Map();
  for (const f of store.listRangeFacts?.(project, { limit: 10000 }) ?? []) {
    if (!f || f.checked === 'rejected' || f.superseded_by || !f.asset) continue;
    if (!isOwner && !seen(project, f.class)) continue;
    const raw = (typeof f.label === 'string' && f.label.trim())
      ? f.label.trim()
      : (typeof f.value === 'string' && f.value.trim() ? f.value.trim() : null);
    if (!raw) continue;
    const kind = String(f.kind ?? '').toLowerCase().trim();
    if (PERSON_FACT_KINDS.has(kind)) {
      const isNumber = /^person-\d+$/.test(raw.toLowerCase());
      const named = personNames.get(isNumber && found?.people.length ? found.numbered(raw.toLowerCase(), f)?.id : raw.toLowerCase());
      const resolved = named && (isOwner || seen(project, named.class)) ? named.name : (isNumber ? null : raw);
      if (resolved) addPerson(f.asset, resolved);
    } else if (PLACE_FACT_KINDS.has(kind) && !placeFactByAsset.has(f.asset)) {
      placeFactByAsset.set(f.asset, raw);
    } else if (WHAT_FACT_KINDS.has(kind) && !whatFactByAsset.has(f.asset)) {
      whatFactByAsset.set(f.asset, raw);
    }
  }

  return {
    forAsset(asset, { fileName = null, given = false } = {}) {
      const asked = asset?.id ?? asset;
      const file = fileAt.has(asked) ? null : fileOfEntry.get(asked);
      const aid = file && fileAt.has(file) ? file : asked;
      const am = obsByAsset.get(aid);
      const hold = isOwner ? null : store.heldOf?.(aid) ?? null;
      const vl = seenIn(aid, hold) ?? am?.get('vision.labels')?.labels ?? [];
      const vp = am?.get('vision.people')?.max ?? 0;
      const sw = am?.get('sound.windows');
      const place = isOwner ? am?.get('meta.place') ?? null : null;
      const taken = am?.get('meta.taken') ?? (aid === asked ? asset?.taken : null) ?? store.getAsset(aid)?.taken ?? null;
      const onDisk = isOwner && fileAt.has(aid) ? fileAt.get(aid).split('/').pop() : null;
      const names = isOwner ? [onDisk, ...[asked, ...(entriesOf.get(aid) ?? [])].map(inFinalCut)].filter(Boolean) : [];
      const soundEvents = [];
      if (sw && Array.isArray(sw.windows)) {
        const counts = new Map();
        for (const w of sw.windows) {
          const top = Array.isArray(w?.top) ? w.top[0]?.[0] : (typeof w?.label === 'string' ? w.label : null);
          if (top && top !== 'silence') counts.set(top, (counts.get(top) ?? 0) + 1);
        }
        for (const [k] of [...counts].sort((a, b) => b[1] - a[1]).slice(0, 2)) soundEvents.push(k);
      }
      // A name the owner gave the entry itself is the entry's.
      const ol = ownerLabels.get(asked) ?? ownerLabels.get(aid);
      const ownerLabel = ol && (isOwner || seen(project, ol.class)) ? ol.label : null;
      const cell = place && Number.isFinite(place.lat) && Number.isFinite(place.lon)
        ? `${place.lat.toFixed(1)},${place.lon.toFixed(1)}`
        : null;
      const pn = cell ? placeNames.get(cell) : null;
      const placeName = pn && (isOwner || seen(project, pn.class)) ? pn.name : null;
      const which = { type: asset?.type ?? 'video', ownerLabel, fileName: fileName ?? names[0] ?? null, otherNames: names, assetId: asked };
      if (given || (isOwner && [asked, aid].some((id) => store.heldOf?.(id) === true))) return buildClipLabel(which);
      return buildClipLabel({
        ...which,
        visionLabels: vl,
        visionPeopleMax: vp,
        soundEvents,
        speechSnippet: speechByAsset.get(aid) ?? null,
        namedPeople: peopleByAsset.get(aid) ?? [],
        place,
        placeName,
        placeFact: placeFactByAsset.get(aid) ?? null,
        whatFact: whatFactByAsset.get(aid) ?? null,
        taken,
      });
    },
  };
}
