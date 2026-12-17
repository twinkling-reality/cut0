import { singleLine } from './refusal.mjs';
import { underHold } from './holds.mjs';
import { decodeFacePrint, clusterFaceDetections } from './faces.mjs';
import {
  CLIP_LABEL_KINDS, CLIP_LABEL_VIEWS, CLIP_LABEL_TABLES, LABEL_MAX,
  checkAssetLabelInput, applyAssetLabels, clipLabelStore,
} from './clip-labels-store.mjs';

export { CLIP_LABEL_KINDS, CLIP_LABEL_VIEWS, CLIP_LABEL_TABLES, checkAssetLabelInput, applyAssetLabels, clipLabelStore };

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const GENERIC_VISION = new Set([
  'adult', 'blue', 'day', 'daylight', 'environment', 'event', 'human', 'indoor', 'interior',
  'landscape', 'light', 'nature', 'object', 'outdoor', 'people', 'person', 'scene', 'scenery',
  'sky', 'structure', 'view',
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
const PERSON_FACT_KINDS = new Set(['person', 'people', 'character', 'subject', 'speaker']);
const PLACE_FACT_KINDS = new Set(['place', 'location', 'setting', 'venue', 'scene_place', 'landmark']);
const WHAT_FACT_KINDS = new Set(['moment', 'action', 'event', 'object', 'prop', 'payoff', 'peak']);

const cleanWord = (s) => String(s ?? '').trim().replace(/_/g, ' ').replace(/\s+/g, ' ');
const capFirst = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);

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
  const hour = Number(m[4]);
  const bucket = hour < 5 ? 'night' : hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : hour < 21 ? 'evening' : 'night';
  return `${datePart} ${bucket}`;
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
  assetId = null,
} = {}) {
  const file_name = fileName || assetId || '';
  const normVis = [];
  for (const item of Array.isArray(visionLabels) ? visionLabels : []) {
    const raw = Array.isArray(item) ? item[0] : item?.label;
    const score = Array.isArray(item) ? Number(item[1]) : Number(item?.score ?? 1);
    if (typeof raw !== 'string' || !raw.trim()) continue;
    if (Number.isFinite(score) && score < 0.3) continue;
    const key = raw.trim().toLowerCase().replace(/\s+/g, '_');
    normVis.push({ key, text: cleanWord(key), score: Number.isFinite(score) ? score : 1 });
  }
  normVis.sort((a, b) => b.score - a.score || a.key.localeCompare(b.key));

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
    const specific = normVis.filter((v) => v.key !== whereKey && !PLACE_VISION.has(v.key) && !GENERIC_VISION.has(v.key));
    if (specific.length) {
      what = specific.slice(0, 2).map((v) => v.text).join(' and ');
    } else if (typeof speechSnippet === 'string' && speechSnippet.trim()) {
      what = `"${singleLine(speechSnippet, 48)}"`;
    } else if (type === 'audio' && Array.isArray(soundEvents) && soundEvents.length) {
      what = soundEvents.slice(0, 2).map(cleanWord).join(' and ');
    } else if (!where && normVis.length) {
      const nonPlace = normVis.find((v) => !PLACE_VISION.has(v.key));
      if (nonPlace) what = nonPlace.text;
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

  const segments = [];
  if (what && where && what.toLowerCase() !== where.toLowerCase()) {
    segments.push(`${capFirst(what)} at ${where}`);
  } else if (what) {
    segments.push(capFirst(what));
  } else if (where) {
    segments.push(capFirst(where));
  }
  if (who) segments.push(segments.length ? who : capFirst(who));
  if (when) segments.push(when);

  if (segments.length) {
    return {
      label: singleLine(segments.join(', '), LABEL_MAX),
      label_source: 'analysis',
      label_parts,
      file_name,
      owner_label: null,
    };
  }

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

export function loadProjectLabelContext(store, project, { isOwner = true, seen = () => true, speechSeen = () => false } = {}) {
  const db = store.db;
  const obsNames = ['vision.labels', 'vision.people', 'sound.windows'];
  const facesEnabled = store.settingOf(project, 'vision.faces') === true;
  if (facesEnabled) obsNames.push('vision.faces');
  const allowSpeech = isOwner || speechSeen(project);
  const qs = obsNames.map(() => '?').join(', ');
  const obsByAsset = new Map();
  for (const r of db.prepare(`SELECT asset, name, value FROM observations
    WHERE project = ? AND asset IS NOT NULL AND name IN (${qs})
    ORDER BY CAST(substr(run, 2) AS INTEGER) DESC, event DESC`).all(project, ...obsNames)) {
    let m = obsByAsset.get(r.asset);
    if (!m) { m = new Map(); obsByAsset.set(r.asset, m); }
    if (!m.has(r.name)) {
      try { m.set(r.name, JSON.parse(r.value)); } catch { /* ignore */ }
    }
  }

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
      if (!isOwner && hold === true) continue;
      let v = null;
      try { v = JSON.parse(r.value); } catch { continue; }
      if (!isOwner && Array.isArray(hold)) {
        const checked = underHold({ name: 'speech.text', about: { in_s: r.in_s, out_s: r.out_s }, value: v }, hold);
        if (!checked) continue;
      }
      const snip = cleanSpeechSnippet(v?.text);
      if (snip) speechByAsset.set(r.asset, snip);
    }
  }

  const ownerLabels = store.assetLabels?.(project) ?? new Map();
  const personNames = store.personNameMap?.(project) ?? new Map();
  const placeNames = store.placeNameMap?.(project) ?? new Map();

  const peopleByAsset = new Map();
  const addPerson = (assetId, name) => {
    if (!name) return;
    let arr = peopleByAsset.get(assetId);
    if (!arr) { arr = []; peopleByAsset.set(assetId, arr); }
    if (!arr.includes(name)) arr.push(name);
  };
  if (facesEnabled && personNames.size > 0) {
    const detections = [];
    for (const [assetId, am] of obsByAsset) {
      const fv = am.get('vision.faces');
      const frames = Array.isArray(fv?.frames) ? fv.frames : [];
      for (const fr of frames) {
        const t = Number(fr?.t);
        if (!Number.isFinite(t)) continue;
        const list = Array.isArray(fr.faces) ? fr.faces : [];
        for (let fi = 0; fi < list.length; fi++) {
          const vec = decodeFacePrint(list[fi]);
          if (vec) detections.push({ asset: assetId, t, face_index: fi, vec });
        }
      }
    }
    if (detections.length) {
      for (const cl of clusterFaceDetections(detections)) {
        const named = personNames.get(cl.id);
        if (!named || (!isOwner && !seen(project, named.class))) continue;
        for (const aid of cl.assets) addPerson(aid, named.name);
      }
    }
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
      const named = personNames.get(raw.toLowerCase());
      const resolved = named && (isOwner || seen(project, named.class)) ? named.name : (/^person-\d+$/.test(raw.toLowerCase()) ? null : raw);
      if (resolved) addPerson(f.asset, resolved);
    } else if (PLACE_FACT_KINDS.has(kind) && !placeFactByAsset.has(f.asset)) {
      placeFactByAsset.set(f.asset, raw);
    } else if (WHAT_FACT_KINDS.has(kind) && !whatFactByAsset.has(f.asset)) {
      whatFactByAsset.set(f.asset, raw);
    }
  }

  return {
    forAsset(asset, { fileName = null, place = null, taken = null } = {}) {
      const aid = asset?.id ?? asset;
      const am = obsByAsset.get(aid);
      const vl = am?.get('vision.labels')?.labels ?? [];
      const vp = am?.get('vision.people')?.max ?? 0;
      const sw = am?.get('sound.windows');
      const soundEvents = [];
      if (sw && Array.isArray(sw.windows)) {
        const counts = new Map();
        for (const w of sw.windows) {
          const top = Array.isArray(w?.top) ? w.top[0]?.[0] : (typeof w?.label === 'string' ? w.label : null);
          if (top && top !== 'silence') counts.set(top, (counts.get(top) ?? 0) + 1);
        }
        for (const [k] of [...counts].sort((a, b) => b[1] - a[1]).slice(0, 2)) soundEvents.push(k);
      }
      const ol = ownerLabels.get(aid);
      const ownerLabel = ol && (isOwner || seen(project, ol.class)) ? ol.label : null;
      const cell = place && Number.isFinite(place.lat) && Number.isFinite(place.lon)
        ? `${place.lat.toFixed(1)},${place.lon.toFixed(1)}`
        : null;
      const pn = cell ? placeNames.get(cell) : null;
      const placeName = pn && (isOwner || seen(project, pn.class)) ? pn.name : null;
      return buildClipLabel({
        type: asset?.type ?? 'video',
        visionLabels: vl,
        visionPeopleMax: vp,
        soundEvents,
        speechSnippet: speechByAsset.get(aid) ?? null,
        namedPeople: peopleByAsset.get(aid) ?? [],
        place,
        placeName,
        placeFact: placeFactByAsset.get(aid) ?? null,
        whatFact: whatFactByAsset.get(aid) ?? null,
        taken: taken ?? asset?.taken ?? null,
        ownerLabel,
        fileName,
        assetId: aid,
      });
    },
  };
}
