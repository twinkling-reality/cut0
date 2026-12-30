// Presence read: seconds on screen per person, place, and object for the film, each part, each
// version, and unused footage. Built strictly from local observations (opt-in vision.faces clusters
// joined with owner-assigned person_names, vision.frames / vision.labels, meta.place for the owner,
// what somebody wrote who looked, and active range_facts). Strictly enforces holds, Class P / Class N, token class caps, scene
// scope, and bound-token isolation. Zero hardcoded people, places, or objects.
//
//   GET /api/board/presence?project=<id>[&version=<ref>][&scene=<id>]
//   read("cut0://presence/<project>[/<version>]")
import { Refusal, checkProjectId } from './refusal.mjs';
import { overlaps, underHold } from './holds.mjs';
import { readHappenings } from './happenings.mjs';
import { scopeOf } from './scene-work.mjs';
import { createProjectContext, filmForReader, filmParts, resolveRef } from './compare.mjs';
import { sampleOf } from './faces.mjs';
import { onScreen, onScreenOfList, seenIn, withPieces } from './on-screen.mjs';
import { clipsToRead, howMany, namesFor, openNames, peopleOf, shownFace, toReadSaid } from './people.mjs';
import { NOBODY, WHO, notLooked, notLookedLine } from './not-looked.mjs';
import { readerKey } from './reader-key.mjs';
import { FILM } from './scenes.mjs';
import { SUBJECT_LABELS, cleanLabel, labelKey } from './footage/common.mjs';
import { changeLines, changesOf, filmLines, leastSeen, standsOut } from './presence-words.mjs';
import { seenSpans, stepOf } from './seen-spans.mjs';
import { maySpeech, spokenOf, SPOKEN_LEFT_OUT } from './spoken-of.mjs';
import { readSentLedger } from './sent-films.mjs';
import { versionShotsOf } from './version-shots.mjs';
import { forgettable } from './newest.mjs';

import { picturesInside } from './made-pieces.mjs';
const OWNER_READER = Object.freeze({ owner: true, seen: () => true, shown: () => true });
const LABEL_SCORE_FLOOR = 0.3;
// Not who speaks: a voice is heard over other pictures too.
const PERSON_FACT_KINDS = new Set(['person', 'people', 'character', 'subject']);
const PLACE_FACT_KINDS = new Set(['place', 'location', 'setting', 'venue', 'scene_place', 'landmark']);
const OBJECT_FACT_KINDS = new Set(['object', 'prop', 'item', 'thing', 'animal', 'vehicle', 'gear']);

// Broad generic Vision scene/environment categories treated as places rather than objects.
const PLACE_VISION_LABELS = new Set([
  'airport', 'alley', 'auditorium', 'backyard', 'balcony', 'bar', 'barn', 'bathroom', 'bay',
  'beach', 'bedroom', 'bridge', 'building', 'cafe', 'camp', 'campsite', 'canal', 'canyon',
  'castle', 'cave', 'church', 'city', 'cityscape', 'classroom', 'cliff', 'coast', 'coastline',
  'corridor', 'courtyard', 'creek', 'desert', 'dining_room', 'dock', 'downtown', 'driveway',
  'farm', 'field', 'fjord', 'forest', 'garden', 'glacier', 'gym', 'hallway', 'harbor', 'harbour',
  'highway', 'hill', 'home', 'hospital', 'hotel', 'house', 'indoor', 'interior', 'island',
  'jungle', 'kitchen', 'lagoon', 'lake', 'landscape', 'lawn', 'library', 'living_room', 'lobby',
  'market', 'meadow', 'mountain', 'museum', 'nature', 'ocean', 'office', 'outdoor', 'park',
  'parking_lot', 'path', 'patio', 'pier', 'plaza', 'pond', 'pool', 'port', 'porch', 'prairie',
  'restaurant', 'ridge', 'river', 'road', 'roof', 'rooftop', 'room', 'ruins', 'school', 'sea',
  'seashore', 'shore', 'shoreline', 'sidewalk', 'sky', 'skyline', 'slope', 'snow', 'square',
  'stadium', 'stage', 'stairs', 'station', 'store', 'stream', 'street', 'studio', 'suburb',
  'summit', 'temple', 'terrace', 'theater', 'town', 'trail', 'train_station', 'tunnel', 'valley',
  'village', 'volcano', 'waterfall', 'waterfront', 'woods', 'yard',
]);

const round2 = (x) => Math.round(x * 100) / 100;
const round3 = (x) => Math.round(x * 1000) / 1000;
const slugOf = (raw) => cleanLabel(raw).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'item';

function mergeIntervals(raw) {
  if (!raw || !raw.length) return [];
  const valid = [];
  for (const [a, b] of raw) {
    if (Number.isFinite(a) && Number.isFinite(b) && b > a) valid.push([a, b]);
  }
  if (!valid.length) return [];
  valid.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  const out = [valid[0]];
  for (let i = 1; i < valid.length; i++) {
    const prev = out[out.length - 1];
    const cur = valid[i];
    if (cur[0] <= prev[1] + 1e-6) {
      if (cur[1] > prev[1]) prev[1] = cur[1];
    } else {
      out.push([cur[0], cur[1]]);
    }
  }
  return out;
}

function sumIntervals(merged) {
  let s = 0;
  for (const [a, b] of merged) s += (b - a);
  return s;
}

// What is left of one range outside the others, which are in order and apart.
function outsideOf([from, to], used) {
  const out = [];
  let cursor = from;
  for (const [a, b] of used) {
    const lo = Math.min(to, Math.max(from, a));
    if (lo > cursor + 1e-6) out.push([cursor, lo]);
    cursor = Math.max(cursor, Math.min(to, b));
  }
  if (to > cursor + 1e-6) out.push([cursor, to]);
  return out;
}

function latestObsByAsset(db, project, names, canonical) {
  const qs = names.map(() => '?').join(', ');
  const rows = db.prepare(`SELECT o.asset AS asset, o.name AS name, o.class AS class, o.value AS value, r.params AS params
    FROM observations o LEFT JOIN runs r ON r.id = o.run
    WHERE o.project = ? AND o.asset IS NOT NULL AND o.name IN (${qs})
    ORDER BY CAST(substr(o.run, 2) AS INTEGER) DESC, o.event DESC`).all(project, ...names);
  const byAsset = new Map();
  for (const r of rows) {
    const asset = canonical(r.asset);
    let am = byAsset.get(asset);
    if (!am) { am = new Map(); byAsset.set(asset, am); }
    if (!am.has(r.name)) {
      let value = null;
      let params = null;
      try { value = JSON.parse(r.value); params = JSON.parse(r.params ?? 'null'); } catch { /* not readable: as if not there */ }
      am.set(r.name, { class: r.class, value, params });
    }
  }
  return byAsset;
}

// Who and what is in each clip, and when: kept until something of it changes. A version is counted by
// laying its stretches over this, so asking for one more version costs little.
const signalsMemo = forgettable();
function signalsMark(store, project) {
  const of = (sql, ...a) => Object.values(store.db.prepare(sql).get(...a)).join(':');
  return [
    of("SELECT MAX(event), COUNT(*) FROM observations WHERE project = ? AND name IN ('vision.frames', 'vision.labels', 'meta.place', 'vision.faces', 'vision.faces_reid', 'fcp.file')", project),
    of('SELECT MAX(event), COUNT(*) FROM assets'), of('SELECT MAX(event), COUNT(*) FROM asset_paths WHERE project = ?', project), of('SELECT MAX(event), COUNT(*) FROM holds'),
    of('SELECT MAX(event), COUNT(*) FROM person_names WHERE project = ?', project), of('SELECT MAX(event), COUNT(*) FROM person_links WHERE project = ?', project),
    of('SELECT MAX(event), COUNT(*) FROM place_names WHERE project = ?', project),
    of("SELECT MAX(event), COUNT(*), COUNT(superseded_by), SUM(checked = 'rejected') FROM range_facts WHERE project = ?", project), of('SELECT MAX(event), COUNT(*) FROM happening_acts WHERE project = ?', project),
    store.settingOf(project, 'vision.faces') === true,
    String(store.settingOf(project, 'faces.me') ?? ''),
  ].join('|');
}
function assetSignals(ctx) {
  const { store, project, reader } = ctx;
  let cache = signalsMemo.get(store.db);
  if (!cache) signalsMemo.set(store.db, (cache = new Map()));
  const k = `${project}\0${readerKey(reader, project)}`;
  const now = signalsMark(store, project);
  const was = cache.get(k);
  if (was?.now === now) return was.value;
  const value = buildAssetSignals(ctx);
  if (cache.size >= 16) cache.clear();
  cache.set(k, { now, value });
  return value;
}

function buildAssetSignals(ctx) {
  const { store, project, reader } = ctx;
  const isOwner = !!reader.owner;
  const heldOf = (id) => ctx.mergedHoldOf(id);
  // Copies of one clip are one clip.
  const assets = store.listAssets(project).filter((a) => a.type !== 'sequence' && ctx.canonicalAsset(a.id) === a.id);
  const assetById = new Map(assets.map((a) => [a.id, a]));
  const facesEnabled = store.settingOf(project, 'vision.faces') === true;
  const obsMap = latestObsByAsset(store.db, project, ['vision.frames', 'vision.labels', ...(isOwner ? ['meta.place'] : [])], ctx.canonicalAsset);

  // Owner-assigned person and place names (respecting class P gating for non-owner readers).
  const visibleNames = namesFor(store, project, reader);
  const rawPlaceMap = store.placeNameMap?.(project) ?? new Map();
  const visiblePlaceNames = new Map();
  for (const [cell, row] of rawPlaceMap) {
    if (isOwner || reader.seen(project, row.class)) visiblePlaceNames.set(cell, row);
  }
  const cellStats = new Map();

  // Per-asset signal map: asset -> { people: Map, places: Map, objects: Map, someone: [], looked }.
  // looked: cut0 has looked for people in it, so where it names nobody, nobody was seen.
  const signals = new Map();
  const ensure = (assetId) => {
    let s = signals.get(assetId);
    if (!s) {
      s = { people: new Map(), places: new Map(), objects: new Map(), someone: [], looked: false };
      signals.set(assetId, s);
    }
    return s;
  };
  const addInterval = (bucket, id, meta, interval) => {
    let e = bucket.get(id);
    if (!e) {
      e = { id, ...meta, sources: new Set(meta.sources ?? []), intervals: [] };
      bucket.set(id, e);
    } else {
      if (meta.name && !e.name) { e.name = meta.name; e.label = meta.name; e.named = true; }
      for (const src of meta.sources ?? []) e.sources.add(src);
    }
    e.intervals.push(interval);
  };
  // What a reader may be told of a range: nothing of a clip held whole, and of one held in part the owner all of it.
  const open = (asset, spans) => {
    const hold = heldOf(asset);
    if (hold === true) return [];
    if (isOwner) return spans;
    return spans.flatMap(([a, b]) => (Array.isArray(hold) ? outsideOf([a, b], mergeIntervals(hold)) : [[a, b]])).filter(([a, b]) => reader.shown({ asset, in_s: a, out_s: b }));
  };

  // 1. The people whose faces were found (people.mjs).
  const found = peopleOf(store, project);
  const letters = typeof found.letters === 'function' ? found.letters() : new Map();
  const rawMe = String(store.settingOf(project, 'faces.me') ?? '').trim();
  const me = rawMe ? found.byKey?.(rawMe) ?? found.numbered?.(rawMe) ?? found.byLetter?.(rawMe) : null;
  const people = found.seenBy(reader);
  for (const cl of people) {
    const name = visibleNames.get(cl.id)?.name ?? null;
    const letter = letters.get(cl.id) ?? null;
    const isMe = cl.id === me?.id;
    const { sample, box } = isOwner ? sampleOf(store, project, cl) : { sample: null, box: null };
    // For the owner, the face a person is shown by: what he says of them is said of that face.
    const face = isOwner ? shownFace(cl) : null;
    for (const c of cl.clips) {
      for (const span of open(c.asset, c.ranges)) {
        addInterval(ensure(c.asset).people, cl.id, {
          label: name ?? cl.id, name, named: !!name, ...(letter ? { letter } : {}), ...(isMe ? { is_me: true } : {}), ...(cl.passing ? { passing: true } : {}),
          ...(sample ? { sample_still: sample } : {}), ...(box ? { sample_box: box } : {}), ...(face ? { face } : {}),
          ...(c.likely ? { likely: true } : {}), sources: ['vision.faces'],
        }, span);
      }
    }
  }
  for (const x of found.someone) if (isOwner || reader.seen(project, x.class)) ensure(x.asset).someone.push(...open(x.asset, x.ranges));
  // Of the people with a face, the one a word names: their name, when it is one person's alone.
  const calledBy = new Map();
  for (const cl of people) {
    const word = visibleNames.get(cl.id)?.name?.trim().toLowerCase();
    if (word) calledBy.set(word, calledBy.has(word) ? null : cl.id);
  }

  // 2. What was seen in the looks at a clip, its labels, and for the owner alone where it was taken.
  for (const asset of assets) {
    const hold = heldOf(asset.id);
    if (hold === true) continue;
    const am = obsMap.get(asset.id);
    if (!am) continue;
    const dur = typeof asset.duration === 'number' && Number.isFinite(asset.duration) && asset.duration > 0 ? asset.duration : 0;
    const sig = ensure(asset.id);

    const vf = am.get('vision.frames');
    if (vf?.value && (isOwner || reader.seen(project, vf.class))) {
      const still = asset.type === 'image';
      const looks = (Array.isArray(vf.value.frames) ? vf.value.frames : []).filter((fr) => Number.isFinite(Number(fr?.t)));
      const step = stepOf(vf.params, { duration: dur || null, looks: looks.map((fr) => Number(fr.t)) });
      const spans = (times) => (still ? [[0, 1]] : seenSpans(times, { step, duration: dur || null }));
      sig.looked = true;
      const when = new Map();
      const add = (k, t) => { if (!when.has(k)) when.set(k, new Set()); when.get(k).add(t); };
      for (const fr of (!isOwner && Array.isArray(hold) ? underHold({ name: 'vision.frames', value: { frames: looks } }, hold)?.value?.frames ?? [] : looks)) {
        const t = Number(fr.t);
        if (!isOwner && !reader.shown({ asset: asset.id, in_s: t, out_s: t })) continue;
        if (Number(fr?.people) > 0 || Number(fr?.faces) > 0) add('', t);
        for (const item of Array.isArray(fr?.labels) ? fr.labels : []) {
          const rawKey = Array.isArray(item) ? item[0] : item?.label;
          const score = Array.isArray(item) ? Number(item[1]) : Number(item?.score ?? item?.confidence ?? 1);
          if (typeof rawKey !== 'string' || !rawKey.trim()) continue;
          if (Number.isFinite(score) && score < LABEL_SCORE_FLOOR) continue;
          const word = labelKey(rawKey);
          if (!SUBJECT_LABELS.has(word)) add(word, t); // a word for people is no thing
        }
      }
      for (const [word, times] of when) {
        const at = open(asset.id, spans([...times]));
        if (!word) { sig.someone.push(...at); continue; }
        for (const span of at) addInterval(PLACE_VISION_LABELS.has(word) ? sig.places : sig.objects, slugOf(word), { label: cleanLabel(word), sources: ['vision.frames'] }, span);
      }
    } else {
      const vl = am.get('vision.labels');
      if (vl?.value && dur > 0 && (isOwner || reader.seen(project, vl.class))) {
        const labels = Array.isArray(vl.value.labels) ? vl.value.labels : [];
        for (const item of labels) {
          const rawKey = Array.isArray(item) ? item[0] : item?.label;
          const score = Array.isArray(item) ? Number(item[1]) : Number(item?.score ?? 1);
          if (typeof rawKey !== 'string' || !rawKey.trim()) continue;
          if (Number.isFinite(score) && score < LABEL_SCORE_FLOOR) continue;
          const normKey = labelKey(rawKey);
          if (SUBJECT_LABELS.has(normKey)) continue;
          const display = cleanLabel(normKey);
          const id = slugOf(normKey);
          const span = !isOwner && Array.isArray(hold) ? outsideOf([0, dur], mergeIntervals(hold)) : [[0, dur]];
          for (const seg of span) {
            if (PLACE_VISION_LABELS.has(normKey)) {
              addInterval(sig.places, id, { label: display, sources: ['vision.labels'] }, seg);
            } else {
              addInterval(sig.objects, id, { label: display, sources: ['vision.labels'] }, seg);
            }
          }
        }
      }
    }

    if (isOwner) {
      const mp = am.get('meta.place');
      if (mp?.value && dur > 0) {
        const pv = mp.value;
        const cell = Number.isFinite(pv.lat) && Number.isFinite(pv.lon) ? `${pv.lat.toFixed(1)},${pv.lon.toFixed(1)}` : null;
        const ownerPlace = cell ? visiblePlaceNames.get(cell)?.name ?? null : null;
        const placeLabel = ownerPlace
          ?? (typeof pv.name === 'string' && pv.name.trim() ? pv.name.trim()
            : (typeof pv.label === 'string' && pv.label.trim() ? pv.label.trim() : cell));
        if (cell) {
          let cs = cellStats.get(cell);
          if (!cs) {
            const [lat, lon] = cell.split(',').map(Number);
            cs = { cell, lat, lon, assets: 0, seconds: 0, named: !!ownerPlace, sample_still: null };
            cellStats.set(cell, cs);
          }
          cs.assets += 1;
          cs.seconds += dur;
          if (!cs.sample_still && asset.type === 'video') {
            const end = Math.floor(dur * 1000) / 1000 || round3(dur);
            cs.sample_still = { project, recipe: 'range', of: { asset: asset.id, in: 0, out: round3(Math.min(end, 4)) } };
          }
        }
        if (placeLabel) {
          const id = cell ? `geo:${cell}` : slugOf(placeLabel);
          addInterval(sig.places, id, { label: placeLabel, ...(cell ? { cell } : {}), sources: ownerPlace ? ['meta.place', 'place_name'] : ['meta.place'] }, [0, dur]);
        }
      }
    }
  }

  // 3. Active non-rejected range facts (person / place / object).
  const factRows = store.listRangeFacts?.(project, { limit: 10000 }) ?? [];
  for (const f of factRows) {
    if (!f || f.checked === 'rejected' || f.superseded_by) continue;
    const asset = ctx.canonicalAsset(f.asset);
    if (!asset || !assetById.has(asset)) continue;
    if (!isOwner && !reader.seen(project, f.class)) continue;
    const hold = heldOf(asset);
    if (hold === true) continue;
    if (!isOwner && (Array.isArray(hold) && overlaps(f.from_s, f.to_s, hold))) continue;
    if (!isOwner && !reader.shown({ asset: f.asset, in_s: f.from_s, out_s: f.to_s })) continue;
    if (!(f.to_s > f.from_s)) continue;
    const kind = String(f.kind ?? '').toLowerCase().trim();
    const rawName = (typeof f.label === 'string' && f.label.trim())
      ? f.label.trim()
      : (typeof f.value === 'string' && f.value.trim() ? f.value.trim() : null);
    if (!rawName) continue;
    const sig = ensure(asset);
    if (PERSON_FACT_KINDS.has(kind)) {
      const word = rawName.toLowerCase();
      const isNumber = /^person-\d+$/.test(word);
      // A number that is of nobody who can be told of says that somebody is there, and not who.
      const numbered = isNumber ? found.numbered(word, f) : null;
      if (isNumber && people.length && !numbered) { sig.someone.push([f.from_s, f.to_s]); continue; }
      const key = isNumber ? numbered?.id ?? word : calledBy.get(word) ?? slugOf(rawName);
      const name = visibleNames.get(key)?.name ?? (isNumber ? null : rawName);
      addInterval(sig.people, key, {
        label: name ?? key,
        name,
        named: !!name,
        sources: ['range_fact'],
      }, [f.from_s, f.to_s]);
    } else if (PLACE_FACT_KINDS.has(kind)) {
      const key = slugOf(rawName);
      addInterval(sig.places, key, { label: rawName, sources: ['range_fact'] }, [f.from_s, f.to_s]);
    } else if (OBJECT_FACT_KINDS.has(kind)) {
      const key = slugOf(rawName);
      addInterval(sig.objects, key, { label: rawName, sources: ['range_fact'] }, [f.from_s, f.to_s]);
    }
  }

  // Who is in a clip by the words of whoever looked at it (happenings.mjs): at the seconds somebody is counted in it, else in
  // all of it. A name that is a known face's too is that person; where faces say who is there, only those names are added.
  for (const c of readHappenings(store, project, reader).happenings.flatMap((h) => h.clips.filter((x) => x.who?.length).map((x) => ({ ...x, people: h.who.filter((p) => x.who.includes(p.key)) })))) {
    const asset = ctx.canonicalAsset(c.asset); const dur = Number(assetById.get(asset)?.duration) || 0; const hold = heldOf(asset); if (!dur || hold === true) continue; const sig = ensure(asset); const faced = [...sig.people.values()].some((e) => !e.sources?.has?.('range_fact'));
    const whole = !isOwner && Array.isArray(hold) ? outsideOf([0, dur], mergeIntervals(hold)) : [[0, dur]]; const at = sig.someone.length ? sig.someone : whole; sig.looked = true;
    for (const p of c.people) { const face = p.name ? calledBy.get(p.name.toLowerCase()) : null; if (faced && !face) continue; const label = p.name ?? p.looks ?? p.key; for (const span of at) addInterval(sig.people, face ?? p.key, { label, name: p.name, named: !!p.name, sources: ['looked'] }, span); }
  }

  // Pre-merge all asset-level intervals once so every part/version projection is O(k).
  for (const sig of signals.values()) {
    for (const bucket of [sig.people, sig.places, sig.objects]) {
      for (const e of bucket.values()) e.merged = mergeIntervals(e.intervals);
    }
    sig.someoneMerged = mergeIntervals(sig.someone);
    sig.anyone = mergeIntervals([...sig.someone, ...[...sig.people.values()].flatMap((e) => e.merged)]);
  }

  // Who is in how much of all the footage, what in how many of its clips, and the words they go by.
  const totals = new Map();
  const clipsWith = new Map();
  const called = { people: new Map([...visibleNames].map(([id, row]) => [id, row.name])), things: new Map() };
  for (const [asset, sig] of signals) {
    const film = assetById.get(asset)?.type === 'video';
    for (const e of sig.people.values()) {
      if (e.passing) continue;
      const t = totals.get(e.id) ?? { id: e.id, label: e.label, name: e.name ?? null, seconds: 0 };
      if (film) t.seconds += sumIntervals(e.merged);
      totals.set(e.id, t);
      if (e.named) called.people.set(e.id, e.name);
    }
    for (const e of [...sig.objects.values(), ...sig.places.values()]) { clipsWith.set(e.id, (clipsWith.get(e.id) ?? 0) + 1); if (!/^geo:/.test(e.id) && !/^-?\d/.test(e.label)) called.things.set(e.id, e.label); }
  }
  const footage = { people: [...totals.values()].map((t) => ({ ...t, seconds: round2(t.seconds) })).sort((a, b) => b.seconds - a.seconds || a.label.localeCompare(b.label)), things: clipsWith, clips: assets.filter((a) => a.type === 'video' || a.type === 'image').length };

  return { assets, signals, facesEnabled, visibleNames, visiblePlaceNames, cellStats, footage, called, asked: new Set(people.filter((p) => p.asked).map((p) => p.id)) };
}

function makeAccumulator() {
  return {
    people: new Map(),
    places: new Map(),
    objects: new Map(),
    someone: [], // when somebody is seen whose face says nothing
    anyone: [], // when anybody is seen at all
    unknown: [], // when it is not known whether anybody is
  };
}

// One stretch of what plays (on-screen.mjs), laid over what is known of its clip.
function recordStretch(acc, x, sig) {
  if (x.way === 'black') return;
  if (!x.asset || !sig?.looked) acc.unknown.push([x.at, x.end]);
  if (!x.asset || !sig) return;
  for (const kind of ['people', 'places', 'objects']) {
    for (const [id, e] of sig[kind]) {
      const at = seenIn(e.merged, x);
      if (!at.length) continue;
      let target = acc[kind].get(id);
      if (!target) {
        target = {
          id,
          label: e.label,
          ...(e.name !== undefined ? { name: e.name, named: !!e.named } : {}),
          ...(e.letter ? { letter: e.letter } : {}),
          ...(e.is_me ? { is_me: true } : {}),
          ...(e.passing ? { passing: true } : {}),
          ...(e.cell ? { cell: e.cell } : {}),
          ...(e.sample_still ? { sample_still: e.sample_still } : {}),
          ...(e.sample_box ? { sample_box: e.sample_box } : {}),
          ...(e.face ? { face: e.face } : {}),
          intervals: [],
          likely: [], // the stretches of clips where it is only likely that it is them
          clips: 0,
          assets: new Set(),
          perhaps: new Set(), // the clips of them where that is only likely
          sources: new Set(),
        };
        acc[kind].set(id, target);
      }
      target.intervals.push(...at);
      if (e.likely) target.likely.push(...at);
      target.clips += 1;
      (e.likely ? target.perhaps : target.assets).add(x.asset);
      for (const s of e.sources) target.sources.add(s);
    }
  }
  acc.someone.push(...seenIn(sig.someoneMerged, x));
  const any = seenIn(sig.anyone, x);
  acc.anyone.push(...any);
  // Somebody is in a part of the range, and it is not said whether that part plays.
  if (x.way === 'some' && !any.length && sig.anyone.some(([a, b]) => b > x.from && a < x.to)) acc.unknown.push([x.at, x.end]);
}
const recordAll = (stretches, signals) => {
  const acc = makeAccumulator();
  for (const x of stretches) recordStretch(acc, x, x.asset ? signals.get(x.asset) : null);
  return acc;
};

function finalizePresence(acc, durationS) {
  const formatBucket = (map, isPeople) => {
    const out = [];
    for (const e of map.values()) {
      const merged = mergeIntervals(e.intervals);
      const seconds = round2(sumIntervals(merged));
      if (seconds <= 0) continue;
      out.push({
        id: e.id,
        label: e.label,
        ...(isPeople ? { name: e.name ?? null, named: !!e.named, ...(e.letter ? { letter: e.letter } : {}), ...(e.is_me ? { is_me: true } : {}), ...(e.passing ? { passing: true } : {}) } : {}),
        ...(e.cell ? { cell: e.cell } : {}),
        ...(e.sample_still ? { sample_still: e.sample_still } : {}),
        ...(e.sample_box ? { sample_box: e.sample_box } : {}),
        ...(e.face ? { face: e.face } : {}),
        seconds,
        ...(e.likely.length ? { only_likely_s: round2(sumIntervals(mergeIntervals(e.likely))) } : {}),
        share: durationS > 0 ? round3(Math.min(1, seconds / durationS)) : 0,
        clips: e.clips,
        // The clips they are surely in, and apart from them those where that is only likely.
        assets: e.assets.size, ...(e.perhaps.size ? { only_likely_assets: e.perhaps.size } : {}),
        sources: [...e.sources].sort(),
      });
    }
    out.sort((a, b) => !!a.passing - !!b.passing || b.seconds - a.seconds || a.label.localeCompare(b.label));
    return out;
  };
  return {
    duration_s: round2(durationS),
    people: formatBucket(acc.people, true),
    places: formatBucket(acc.places, false),
    objects: formatBucket(acc.objects, false),
    unidentified_people_s: round2(sumIntervals(mergeIntervals(acc.someone))),
  };
}

// For a film, a part or a version, what a list of people cannot say: how long nobody is seen, how long at
// the very end, and how long cut0 cannot say it (a clip it has not looked at, is not told of, or may not say).
function nobodyIn(acc, durationS) {
  const span = [0, durationS];
  const known = mergeIntervals([...acc.anyone, ...acc.unknown]);
  const nobody = outsideOf(span, known);
  const last = nobody.at(-1);
  const unknown = sumIntervals(mergeIntervals(acc.unknown));
  return {
    nobody_s: round2(sumIntervals(nobody)),
    nobody_at_end_s: last && last[1] >= durationS - 1e-3 ? round2(last[1] - last[0]) : 0,
    ...(unknown > 0.005 ? { not_known_s: round2(unknown) } : {}),
  };
}

// What a version plays, stretch by stretch: { stretches, duration, open, res, listed }. One followed from a file is
// read shot by shot as the file gives it, so that a list of shots not cut yet counts too, and one shot
// cut0 has no clip for does not hide the rest. pinned: the state of its file the owner picked, when it
// changed since.
function playedBy(ctx, film, ref, scope, pinned = null) {
  const isOwner = !!ctx.reader.owner;
  const plays = versionShotsOf(ctx.store);
  plays.sync();
  const res = resolveRef(ctx, film, ref, 'version', { scope });
  const id = /^b\d+$/.test(res.ref ?? '') ? res.ref : /^b\d+$/.test(ref) ? ref : null;
  const file = id ? [...plays.versions.values()].find((v) => v.branch === id && v.project === ctx.project) : null;
  if (file?.shots?.length) {
    const when = pinned ? { event: pinned } : null;
    const shots = (when && plays.filedAt(id, when)) ?? plays.matched(file);
    const list = onScreenOfList(ctx, shots, plays.placeOf(file.project, shots, file.fps ?? null, file.fcp?.sequence ?? null));
    const shown = plays.shownBy(id, when); const stretches = withPieces(ctx, list.stretches, [...shown?.pieces ?? [], ...picturesInside(shown?.made)]);
    return { res, ...list, stretches, listed: true, under: stretches };
  }
  return { res, stretches: onScreen(ctx, res, { isOwner }), get under() { return onScreen(ctx, res, { isOwner, under: true }); }, duration: res.duration.toNumber(), open: 0 };
}
const versionPresence = (played, signals) => {
  const acc = recordAll(played.stretches, signals);
  return { ...finalizePresence(acc, played.duration), ...nobodyIn(acc, played.duration), ...(played.open ? { shots_without_length: played.open } : {}) };
};

// The film as it is now, part by part and in its order, as everywhere else (timeline-expand.mjs filmParts): of
// each part the version the owner picked, else the one in the newest whole film, else the newest, or what
// plays there where none came after it. { parts: [{ n, at, seconds, branch, newest, stretches, under }],
// seconds }: the stretches by their place in the film, the parts one after the other; branch the version, or
// null; newest when it is there because it was made last, and not picked or what plays.
function filmPlays(ctx, film, { opsCounter = { count: 0 } } = {}) {
  const isOwner = !!ctx.reader.owner;
  const versionOf = (branch, pinned) => {
    try { const p = playedBy(ctx, film, branch, null, pinned); return p.duration > 0 ? p : null; } catch (e) { if (e instanceof Refusal) return null; throw e; }
  };
  const current = new Map([...film.branchesById.values()].filter((b) => b.current === true && b.state !== 'superseded').map((b) => [b.scene, b.id]));
  let at = 0;
  const parts = filmParts(ctx, film, { opsCounter }).flatMap(({ node: n, branch, pinned, startAt, plays, made, under }) => {
    // A version of the part it lies in has it.
    if (under) return [];
    const own = branch ? versionOf(branch.id, pinned) : null;
    const played = made ? null : plays;
    if (!played && !own) return [];
    // A version followed from a file plays as its list says, where that is what the film plays of it: the
    // list also knows a shot that was slowed, and one laid over another.
    const file = played && !(own?.listed && !own.open && Math.abs(own.duration - played.duration.toNumber()) <= 0.1) ? null : own;
    const seconds = played ? played.duration.toNumber() : own.duration;
    const by = (list, from) => list.map((x) => ({ ...x, at: x.at - from + at, end: x.end - from + at }));
    const part = {
      n, at, seconds, branch: branch?.id ?? (n.plays === 'cut' ? current.get(n.id) : null) ?? null, newest: !played && !n.chosen,
      stretches: file ? by(file.stretches, 0) : by(onScreen(ctx, played, { isOwner }), startAt.toNumber()),
      under: file ? by(file.under, 0) : by(onScreen(ctx, played, { isOwner, under: true }), startAt.toNumber()),
    };
    at += seconds;
    return [part];
  });
  return { parts, seconds: at };
}

// Whom one sees least in what plays, and what is known of it: in how many of its clips faces were looked for, and in how many somebody was noted by name.
function leastIn(ctx, { stretches }, now, { called, signals, footage, facesEnabled }) {
  const looked = peopleOf(ctx.store, ctx.project).looked(ctx.reader); const clips = [...new Set(stretches.map((x) => x.asset).filter(Boolean))]; const noted = (a) => [...signals.get(a)?.people.values() ?? []].some((e) => e.sources.has('range_fact') || e.sources.has('looked'));
  return leastSeen(now, { called, everybody: footage.people, faces_on: facesEnabled, rests: { clips: clips.length, faces: looked ? clips.filter((a) => looked(a)).length : 0, noted: clips.filter(noted).length } });
}

// Who and what is said in what plays: for the owner always, for an agent where he shares what people say.
function spokenIn(ctx, stretches, called) {
  return maySpeech(ctx.reader, ctx.project) ? { spoken: spokenOf(ctx, stretches, called) } : { spoken_left_out: SPOKEN_LEFT_OUT };
}

// The version a version is held beside: the one it says it was made from, else the one before it in its part.
function versionBefore(ctx, branch) {
  const seen = (b) => b && b.project === ctx.project && (ctx.reader.owner || ctx.reader.seen(ctx.project, b.class));
  const b = ctx.store.getBranch(branch);
  if (!b) return null;
  const from = b.parent ? ctx.store.getBranch(b.parent) : null;
  if (seen(from) && from.scene === b.scene) return { b: from, why: 'made from it' };
  const num = (x) => Number(x.id.slice(1));
  const last = ctx.store.listBranches({ project: ctx.project, scene: b.scene }).filter((x) => seen(x) && num(x) < num(b)).sort((x, y) => num(y) - num(x))[0];
  return last ? { b: last, why: 'the one before it in its part' } : null;
}
// Of a whole cut it is the cut that was sent before it.
function cutBefore(ctx, name) {
  const parent = readSentLedger(ctx.store, ctx.project, { words: false }).films.find((f) => f.name === name)?.parent;
  return parent && parent !== name ? { b: { id: parent, label: parent }, why: 'the cut that was sent before it' } : null;
}
function besideBefore(ctx, film, scope, signals, footage, id, now, before = versionBefore(ctx, id)) {
  if (!before) return {};
  let was;
  try { was = versionPresence(playedBy(ctx, film, before.b.id, scope), signals); } catch (e) { if (e instanceof Refusal) return {}; throw e; }
  if (!(was.duration_s > 0)) return {};
  const changed = changesOf(now, was);
  return { before: { version: before.b.id, label: before.b.label ?? null, why: before.why, duration_s: was.duration_s, nobody_at_end_s: was.nobody_at_end_s, ...changed, lines: changeLines(now, was, changed, { footage: footage.people }) } };
}

// What stands out in a version as it is now, for the agent that just saved it: at most two lines
// [{ key, text }], from what is known already. Nothing when the owner turned it off.
export const COUNTS_SAID = 'presence.say';
export function outstanding(store, project, branch, reader = OWNER_READER, { safe = (x) => x } = {}) {
  // Opt-in only: keep Vision label / presence counts behind cut0://presence/<project> unless explicitly enabled.
  if (store.settingOf(project, COUNTS_SAID) !== true) return [];
  const ctx = createProjectContext(store, project, reader);
  const { signals, footage } = assetSignals(ctx);
  if (![...signals.values()].some((s) => s.people.size || s.objects.size)) return [];
  const scope = !reader.owner && typeof reader.lane === 'string' ? scopeOf(store, reader.lane) : null;
  const film = filmForReader(ctx);
  const played = playedBy(ctx, film, branch, scope);
  const acc = recordAll(played.stretches, signals);
  const now = { ...finalizePresence(acc, played.duration), ...nobodyIn(acc, played.duration) };
  for (const o of now.objects) o.at = mergeIntervals(acc.objects.get(o.id).intervals);
  const inFilm = new Set();
  for (const x of filmPlays(ctx, film).parts.flatMap((p) => p.stretches)) {
    for (const [id, e] of signals.get(x.asset)?.people ?? []) if (!inFilm.has(id) && seenIn(e.merged, x).length) inFilm.add(id);
  }
  return standsOut(now, footage, inFilm, safe);
}

// How much of everybody, of the things and of the places is in the film as it is now, for an agent that
// starts: the ways to say it in one line, the longest first. Nothing when the owner turned it off, or for
// an agent that was given some parts of the film alone.
export function filmSaid(store, project, reader = OWNER_READER, { safe = (x) => x, scenes = null } = {}) {
  // Opt-in only: keep session-start briefs strictly actionable unless presence.say is explicitly true.
  if (scenes || store.settingOf(project, COUNTS_SAID) !== true) return [];
  const ctx = createProjectContext(store, project, reader);
  const { signals } = assetSignals(ctx);
  const film = filmForReader(ctx);
  const plays = filmPlays(ctx, film);
  const newest = plays.parts.filter((p) => p.newest).map((p) => p.branch);
  const acc = recordAll(plays.parts.flatMap((p) => p.stretches), signals);
  return filmLines({ ...finalizePresence(acc, plays.seconds), ...nobodyIn(acc, plays.seconds) }, project, safe, { newest, all: newest.length === plays.parts.length });
}

// What of each clip is in the film as it is now, seen or only heard, as a reader may know it: a clip -> [stretches].
export function playedInFilm(store, project, reader = OWNER_READER) {
  const ctx = createProjectContext(store, project, reader);
  const out = new Map();
  const film = filmForReader(ctx); const add = (asset, x) => out.set(asset, [...(out.get(asset) ?? []), x]);
  for (const x of filmPlays(ctx, film).parts.flatMap((p) => p.stretches)) if (x.asset) add(x.asset, x);
  for (const h of filmParts(ctx, film).flatMap((p) => p.heard ?? [])) if (h.asset && h.sourceIn !== null && (reader.owner || !h.held)) add(h.asset, { asset: h.asset, way: 'range', from: h.sourceIn.toNumber(), to: h.sourceOut.toNumber(), at: h.at.toNumber(), end: h.end.toNumber() });
  return out;
}

const MOST_ASKED = 4;
const LEAST_ASKED_S = 10;
const presenceMemo = forgettable();

// versions: false leaves every version's own presence out, which a view of the film does not show.
export function presenceOfProject(store, project, { version = null, scene = null, reader = OWNER_READER, versions = true } = {}) {
  checkProjectId(project, 'project');
  store.needProject(project);
  const isOwner = !!reader.owner;
  const scope = !isOwner && typeof reader.lane === 'string' ? scopeOf(store, reader.lane) : null;
  if (scope && scope.project !== project) {
    throw new Refusal({ field: 'project', fix: `project ${project} is outside your work scope.` }, 403);
  }

  let cache = presenceMemo.get(store);
  if (!cache) { cache = { head: null, made: new Map(), byKey: new Map() }; presenceMemo.set(store, cache); }
  const headHash = store.head().hash;
  // Which version was made last moves with the time of its file too, which the log does not have.
  const made = [...versionShotsOf(store).filmsOf(project).now.values()].map((x) => x.id).join();
  if (cache.head !== headHash || (cache.made.get(project) ?? made) !== made) { cache.head = headHash; cache.byKey.clear(); cache.made.clear(); }
  cache.made.set(project, made);
  const key = `${project}\0${version ?? ''}\0${scene ?? ''}\0${isOwner ? '1' : '0'}\0${reader.lane ?? ''}\0${reader.seen(project, 'P') ? '1' : '0'}\0${maySpeech(reader, project) ? '1' : '0'}\0${versions ? '1' : '0'}`;
  // How many clips are still to be read changes also while nothing is written: said as it is now.
  const told = (out) => {
    const n = clipsToRead(store, project);
    const lost = notLooked(store, project, WHO);
    return n || lost.size ? { ...out, ...(n ? { clips_to_read: n } : {}), ...(lost.size ? { clips_not_looked_at: lost.size } : {}), line: [out.line, n ? `${toReadSaid(n)}.` : null, notLookedLine(lost, { what: NOBODY })].filter(Boolean).join(' ') } : out;
  };
  if (cache.byKey.has(key)) return told(cache.byKey.get(key));

  const ctx = createProjectContext(store, project, reader);
  const film = filmForReader(ctx);
  const { assets, signals, facesEnabled, visibleNames, visiblePlaceNames, cellStats, footage, called, asked } = assetSignals(ctx);

  let requestedSceneId = null;
  if (scene) {
    const s = store.sceneFor(project, scene, 'scene');
    if (!s?.id || !film.nodes.has(s.id)) {
      throw new Refusal({ field: 'scene', fix: `no scene ${JSON.stringify(scene)} in project ${project}.` }, 404);
    }
    if (scope && s.id !== FILM && !scope.scenes.has(s.id)) {
      throw new Refusal({ field: 'scene', fix: `${s.id} is outside your scene scope.` }, 403);
    }
    requestedSceneId = s.id;
  }

  const allBranches = store.listBranches({ project });
  const branchesByScene = new Map();
  for (const br of allBranches) {
    if (!isOwner && !reader.seen(project, br.class)) continue;
    let arr = branchesByScene.get(br.scene);
    if (!arr) { arr = []; branchesByScene.set(br.scene, arr); }
    arr.push(br);
  }

  // Evaluate film & parts, tracking every source interval used anywhere in the film.
  const filmAcc = makeAccumulator();
  const filmUnder = [];
  const usedByAsset = new Map();
  const parts = [];
  const flatVersions = [];
  const plays = filmPlays(ctx, film);
  const filmDurationS = plays.seconds;

  for (const { n, branch, at: startAt, seconds: partDur, stretches, under } of plays.parts) {
    const allowedForReader = isOwner || !scope || scope.scenes.has(n.id);
    if (allowedForReader) {
      filmUnder.push(...under);
      const partAcc = recordAll(stretches.map((x) => ({ ...x, at: x.at - startAt, end: x.end - startAt })), signals);
      for (const x of stretches) {
        recordStretch(filmAcc, x, x.asset ? signals.get(x.asset) : null);
        if (x.asset && (x.way === 'range' || x.way === 'some')) usedByAsset.set(x.asset, [...(usedByAsset.get(x.asset) ?? []), [x.from, x.to]]);
      }

      if (!requestedSceneId || requestedSceneId === FILM || requestedSceneId === n.id) {
        const partVersions = [];
        // An agent that asks for one version is given that one.
        for (const br of versions && (isOwner || !version) ? branchesByScene.get(n.id) ?? [] : []) {
          try {
            const played = playedBy(ctx, film, br.id, scope);
            const vOut = {
              id: br.id,
              scene: n.id,
              label: isOwner || reader.seen(project, br.class) ? (br.label ?? br.id) : null,
              state: br.state ?? null,
              in_film: branch === br.id,
              ...versionPresence(played, signals),
            };
            partVersions.push(vOut);
            flatVersions.push(vOut);
          } catch { /* skip unresolvable branch */ }
        }
        parts.push({
          id: n.id,
          name: n.id === FILM || isOwner || reader.seen(project, n.row.class) ? n.row.name : null,
          film_in_s: round2(startAt),
          ...finalizePresence(partAcc, partDur), ...nobodyIn(partAcc, partDur),
          versions: partVersions,
        });
      }
    }
  }

  // Optional focused version breakdown (?version=<ref>).
  let requestedVersion = null;
  if (version) {
    const played = playedBy(ctx, film, version, scope);
    const { res } = played;
    if (scope && res.scene && res.scene !== FILM && !scope.scenes.has(res.scene)) {
      throw new Refusal({ field: 'version', fix: `${version} is outside your scene scope.` }, 403);
    }
    requestedVersion = {
      ref: version,
      label: res.label ?? version,
      scene: res.scene ?? null,
      ...versionPresence(played, signals),
      ...spokenIn(ctx, played.under, called),
    };
    requestedVersion.least = leastIn(ctx, played, requestedVersion, { called: res.kind === 'branch' ? res.ref : requestedVersion.label, signals, footage, facesEnabled });
    if (/^b\d+$/.test(res.ref ?? version)) Object.assign(requestedVersion, besideBefore(ctx, film, scope, signals, footage, res.ref ?? version, requestedVersion));
    else if (res.kind === 'cut') Object.assign(requestedVersion, besideBefore(ctx, film, scope, signals, footage, res.ref, requestedVersion, cutBefore(ctx, res.ref)));
  }

  // Unused footage breakdown: remaining intervals of every project video asset not played in the film.
  const unusedAcc = makeAccumulator();
  let unusedTotalS = 0;
  let unusedAssetCount = 0;
  const heldOf = (id) => ctx.mergedHoldOf(id);
  let unusedCursor = 0;
  for (const a of assets) {
    if (a.type !== 'video') continue;
    const dur = typeof a.duration === 'number' && Number.isFinite(a.duration) && a.duration > 0 ? a.duration : 0;
    if (!(dur > 0)) continue;
    const hold = heldOf(a.id);
    if (hold === true) continue;
    const blocked = [...(usedByAsset.get(a.id) ?? [])];
    if (!isOwner && Array.isArray(hold)) for (const h of hold) blocked.push(h);
    const rem = outsideOf([0, dur], mergeIntervals(blocked));
    if (!rem.length) continue;
    unusedAssetCount += 1;
    const sig = signals.get(a.id);
    for (const [uIn, uOut] of rem) {
      const len = uOut - uIn;
      if (!(len > 0)) continue;
      unusedTotalS += len;
      if (sig) recordStretch(unusedAcc, { at: unusedCursor, end: unusedCursor + len, asset: a.id, from: uIn, to: uOut, way: 'range' }, sig);
      unusedCursor += len;
    }
  }

  const filmPresence = { ...finalizePresence(filmAcc, filmDurationS), ...nobodyIn(filmAcc, filmDurationS), ...spokenIn(ctx, filmUnder, called) };
  const unusedPresence = { ...finalizePresence(unusedAcc, unusedTotalS), assets: unusedAssetCount };
  // Names he gave before cut0 kept whose face they were given to: on nobody, for him to give again.
  const names_open = isOwner ? openNames(store, project) : [];
  const namedPeople = [...visibleNames].map(([person, r]) => ({ person, name: r.name, class: r.class }));
  const namedPlaces = [...visiblePlaceNames.values()].map((r) => ({ cell: r.cell, name: r.name, class: r.class }));
  const unnamedPlaces = isOwner
    ? [...cellStats.values()]
      .filter((c) => !c.named)
      .sort((a, b) => b.seconds - a.seconds || a.cell.localeCompare(b.cell))
      .map((c) => ({ cell: c.cell, lat: c.lat, lon: c.lon, assets: c.assets, seconds: round2(c.seconds), ...(c.sample_still ? { sample_still: c.sample_still } : {}) }))
    : [];

  // The few who are in the most footage and have no name: the ones worth asking the owner for, until he
  // gives one or says not now. Those after them are never asked for.
  const nameless = isOwner ? footage.people.slice(0, MOST_ASKED).filter((p) => !p.name && p.seconds >= LEAST_ASKED_S && !asked.has(p.id)).map((p) => p.id) : [];

  const out = {
    project,
    vision_faces_enabled: facesEnabled,
    ...(isOwner ? { who_is: nameless } : {}),
    named_people: namedPeople,
    ...(isOwner && names_open.length ? { names_open } : {}),
    named_places: namedPlaces,
    ...(isOwner ? { unnamed_places: unnamedPlaces } : {}),
    film: filmPresence,
    parts,
    versions: flatVersions,
    ...(requestedVersion ? { version: requestedVersion } : {}),
    unused: unusedPresence,
    line: requestedVersion && !isOwner ? requestedVersion.least.line : `Presence in ${project}: ${howMany(filmPresence.people)}, ${filmPresence.places.length} ${filmPresence.places.length === 1 ? 'place' : 'places'}, ${filmPresence.objects.length} ${filmPresence.objects.length === 1 ? 'object' : 'objects'} across ${parts.length} part${parts.length === 1 ? '' : 's'} (${filmPresence.duration_s} s film, ${unusedPresence.duration_s} s unused footage).`,
  };
  cache.byKey.set(key, out);
  return told(out);
}

export function createPresenceViews({ store }) {
  return {
    route(p, q) {
      if (p !== '/api/board/presence') return undefined;
      const allowed = new Set(['project', 'version', 'scene']);
      for (const k of q.keys()) {
        if (!allowed.has(k)) throw new Refusal({ field: k, fix: `unknown query parameter ${JSON.stringify(k)} on presence.` });
      }
      const project = q.get('project');
      checkProjectId(project, 'project');
      return presenceOfProject(store, project, {
        version: q.get('version') || null,
        scene: q.get('scene') || null,
        reader: OWNER_READER,
      });
    },
  };
}
