// Made-up reads for the Breakdown (src/board/breakdown.js): a film of 10 min 58 s in six parts
// (names of 5 to 21 characters) with 35 people, none named, 50 things and 8 places; in the footage
// the film does not use, 130 people, 220 things and 34 places; 900 clips, most upright (their
// stills come as wide frames with black bars, as a phone's stills do), some wide, a few
// square and very wide, 400 of them used in the film, each with the things seen in it and when.
// A few things and places are seen in no clip's list, and one person's still is of a clip that is
// not in cut0: those have no picture. Most people carry where their face is in their still
// (`sample_box`), some hard against a corner, some filling the frame; some carry none. Every word and picture here is made up; nothing reaches a
// model or the network. A stand-in daemon answers the Breakdown's reads, and the Library's, on a
// test page of its own, and keeps each owner act.
//
// The reads a newer daemon also answers (src/people-moments.mjs and src/faces.mjs), made up with
// their own fields: the faces read gives every person a stable key
// beside the same sample still, under numbers that differ from the presence read's; people-moments
// gives moments by those keys, 200 a read unless more are asked. The places read
// (src/places-infer.mjs) gives 880 entries, one a clip: its place from its own GPS, from the clips
// taken near it, or from what is seen in it, or none. The song-maps read (src/song-maps.mjs) gives
// 40 songs, each with its length, tempo, bars, beats, sections and vocal entries, and 5 joins, one
// at each boundary between two of the film's six parts, naming the song that leaves the one and the
// song that enters the next; the songs' names are their sound files' in the media read (kind
// audio). The stand-in answers them only once
// `morning` turns them on; until then it answers 404, as an older daemon does.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import http from 'node:http';
import { ROOT, tmpDir } from './helpers.mjs';
import { emptyRead } from './stand-in-empty.mjs';
import { breakdownPart, mediaPart } from './stand-in-reads.mjs';

export const COUNTS = { duration: 658, people: 35, things: 50, places: 8, parts: 6, unusedPeople: 130, unusedThings: 220, unusedPlaces: 34, clips: 900, used: 400 };
export const PROJECT = 'film';
export const TITLE = 'A made-up reel';
// Six part names of 5 to 21 characters and their lengths, 658 s in all.
export const PARTS = [['Plans', 138], ['A shed full of planks', 156], ['Wet paint', 117], ['Varnish all day', 98], ['Rope class', 97], ['The day she floats', 52]];
// How many of the 35 people each part holds; three of them are in a second part too.
const PART_PEOPLE = [5, 8, 4, 8, 4, 6];
const THINGS = ['boat', 'backpack', 'water bottle', 'paddle', 'camera', 'hat', 'jacket', 'car', 'dog', 'kayak', 'map', 'bicycle', 'coffee cup', 'sunglasses', 'tent', 'phone', 'rope', 'bench', 'umbrella', 'surfboard',
  'flag', 'sign', 'van', 'helmet', 'boots', 'scarf', 'guitar', 'lantern', 'blanket', 'bird', 'sheep', 'horse', 'ice axe', 'drone', 'bus', 'cake', 'wine glass', 'basket', 'fire', 'fishing rod',
  'book', 'chair', 'table', 'plate', 'gloves', 'binoculars', 'ticket', 'suitcase', 'paddleboard', 'bucket'];
const PLACES = ['beach', 'lake', 'mountain', 'harbour', 'forest', 'road', 'meadow', 'orchard'];
// The harbour is a GPS place: the presence read gives it its cell, to a tenth of a degree.
export const HARBOUR = { label: 'harbour', cell: '10.0,20.0' };
const ADJ = ['red', 'small', 'old', 'wet', 'white', 'green', 'long', 'dark', 'wooden', 'stone'];
const MORE_PLACES = ['river', 'valley', 'town', 'cafe', 'hotel', 'kitchen', 'street', 'pier', 'field', 'hill', 'bridge', 'campsite', 'waterfall', 'airport', 'market', 'park', 'trail', 'garden', 'station', 'shore', 'cliff', 'farm', 'island', 'tunnel', 'car park', 'summit'];
// What is seen in no clip's own list, so has no picture: four of the film's things (one of them
// among those most on screen), every fifth of the other things, the last four of the other places.
const NO_CLIP_THINGS = [5, 46, 47, 48];
// A clip that is not in cut0: a still asked of it has none.
export const GONE = 'a00000000000dead';

function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const r2 = (x) => Math.round(x * 100) / 100;
const r3 = (x) => Math.round(x * 1000) / 1000;
const asset = (k) => `a${(0xc0ffee000000 + k).toString(16).padStart(16, '0')}`;
const slug = (l) => l.toLowerCase().replace(/[^a-z0-9]+/g, '-');
const thingNames = [...THINGS, ...Array.from({ length: COUNTS.unusedThings - THINGS.length }, (_, j) => `${ADJ[j % ADJ.length]} ${THINGS[j % THINGS.length]}${j >= ADJ.length * THINGS.length ? ` ${j}` : ''}`)];
const placeNames = [...PLACES, ...MORE_PLACES].slice(0, COUNTS.unusedPlaces);
export const NO_PICTURE = new Set([...NO_CLIP_THINGS.map((j) => THINGS[j]), ...thingNames.filter((_, j) => j >= THINGS.length && j % 5 === 3), ...placeNames.slice(-4)]);

// The clips as the media read gives them: shape, length, where the film uses each, and what is
// seen in each with the stretches where it is. The first is upright, as most are.
export function madeClips({ seed = 9 } = {}) {
  const r = rng(seed);
  const order = Array.from({ length: COUNTS.clips }, (_, i) => i);
  for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
  const used = new Set(order.slice(0, COUNTS.used));
  const clips = [];
  for (let i = 0; i < COUNTS.clips; i++) {
    const id = asset(i);
    const [width, height] = i === 0 ? [1080, 1920] : i % 20 === 7 ? [1080, 1080] : i % 20 === 13 ? [2560, 1080] : r() < 0.63 ? [1080, 1920] : [1920, 1080];
    const duration = Math.round((4 + r() * 70) * 10) / 10;
    const file = i % 7 === 0 ? `DJI_${String(20260 + i).padStart(5, '0')}.MP4` : `IMG_${4100 + i}.MOV`;
    const film = used.has(i) ? { s: 3, ranges: [[1, 4]], uses: [{ scene: `sc${1 + (i % PARTS.length)}`, version: null, in_s: 1, out_s: 4, at_s: i % 60 }] } : null;
    clips.push({
      id, type: 'video', duration, width, height, rate: 30, status: 'ready', url: null, poster: `/media/asset/${id}/poster?sig=made-up`,
      file: id, name: file, label: file, label_source: 'filename', label_parts: {}, file_name: file,
      day: '2025-06-14', device: 'Apple iPhone 15 Pro', place: null, held: 'open', uses: film ? 1 : 0, sequences: [], library: false, has: ['meta.camera', 'vision.frames', ...(i % 3 ? [] : ['speech.text'])], film, folder: null, tags: [], seen: [],
    });
  }
  const see = (c, label, a, b) => { if (!c.seen.some((s) => s.label === label)) c.seen.push({ label, category: 'object', score: 0.7, max_score: 0.9, frames: Math.round(b - a), ranges: [[a, b]] }); };
  // Each thing and place of the film is seen in a clip the film uses, inside what it plays; each
  // one of the footage in a clip the film leaves out. Then a few more in every clip.
  const inFilm = order.slice(0, COUNTS.used);
  const out = order.slice(COUNTS.used);
  [...THINGS, ...PLACES].filter((l) => !NO_PICTURE.has(l)).forEach((l, j) => see(clips[inFilm[j]], l, 0.5, 3.5));
  [...thingNames, ...placeNames].filter((l) => !NO_PICTURE.has(l)).forEach((l, j) => see(clips[out[j]], l, 1, 3.5));
  const pool = [...THINGS, ...PLACES].filter((l) => !NO_PICTURE.has(l));
  for (const c of clips) for (let k = 0; k < 3; k++) { const a = Math.round(r() * (c.duration - 3) * 10) / 10; see(c, pool[Math.floor(r() * pool.length)], a, a + 2); }
  return clips;
}

// Each clip's width over its height, by its place in madeClips.
let aspects = null;
const aspectOf = (i) => (aspects ??= madeClips().map((c) => c.width / c.height))[i];
// Where a person's face is in the sample still, as the daemon gives it: [x, y from the top, width,
// height] in shares of the upright frame as it is shown. Most are a face of some size, about as
// wide as four fifths of its height, away from the edges; every twelfth is hard in the top left
// corner, another in the bottom right, another is so close that 2.4 of its heights are more than
// the frame holds, and another has none.
function madeBox(k) {
  if (k % 12 === 5) return null;
  const a = aspectOf((k * 7) % COUNTS.clips);
  const hh = k % 12 === 10 ? r3(0.62 * Math.min(1, a)) : [0.12, 0.16, 0.2, 0.14][k % 4];
  const w = r3(Math.min(0.9, (hh * 0.8) / a));
  if (k % 12 === 10) return [r3(0.5 - w / 2), r3(0.45 - hh / 2), w, hh];
  if (k % 12 === 2) return [0, 0, w, hh];
  if (k % 12 === 8) return [r3(1 - w), r3(1 - hh), w, hh];
  return [r3([0.5, 0.44, 0.56, 0.4, 0.6][k % 5] - w / 2), r3([0.3, 0.38, 0.26, 0.45][Math.floor(k / 3) % 4] - hh / 2), w, hh];
}
// One item as the presence read gives it. A person's sample still as the daemon writes it now, in
// and out as numbers; every second one as it wrote them before, as decimal strings.
function item(kind, id, label, seconds, duration, k) {
  const at = (k % 3) + 0.52;
  const box = kind === 'people' ? madeBox(k) : null;
  return {
    id, label,
    ...(kind === 'people' ? { name: null, named: false, sample_still: { project: PROJECT, recipe: 'range', of: { asset: asset((k * 7) % COUNTS.clips), in: k % 2 ? `${at}` : at, out: k % 2 ? `${at + 1}` : at + 1 } } } : {}),
    ...(box ? { sample_box: box } : {}),
    ...(kind === 'places' && label === HARBOUR.label ? { cell: HARBOUR.cell } : {}),
    seconds: r2(seconds), share: duration > 0 ? r3(Math.min(1, seconds / duration)) : 0,
    clips: 1 + (k % 4), assets: 1 + (k % 3), sources: [kind === 'people' ? 'vision.faces' : 'vision.frames'],
  };
}
// The places read, 880 entries in the order the clips were taken. Most clips fall, by their number,
// on one of sixteen spots:
//   a place of the film by its name in another case, from its own GPS (Lake, Meadow, Mountain)
//   the harbour, which the two reads join only by its GPS cell: here `geo:` and the cell to a
//   hundredth, some clips from their own GPS and some from the clips taken near them
//   forest, only from nearby clips; road, only from what is seen (neither GPS nor nearby)
//   island and tunnel, two places not in the film that no clip's own list shows
// Every 41st clip has no place. Three places no other read names: Old jetty (three clips the film
// does not use, two of them placed from nearby clips), Ice rink (five, by what is seen) and Boat
// shed (two, one of them used in the film, so it is not a place "not in the film").
const SPOTS = [
  ['Lake', 'gps_named', '11.03,21.06'], ['Lake', 'gps_named', '11.03,21.06'], ['Lake', 'gps_named', '11.03,21.06'],
  ['geo:10.03,19.97', 'gps', '10.03,19.97'], ['geo:10.03,19.97', 'gps', '10.03,19.97'], ['geo:10.03,19.97', 'inferred_from_gps', '10.03,19.97'],
  ['Meadow', 'gps_named', '12.47,22.02'], ['Meadow', 'gps_named', '12.47,22.02'],
  ['forest', 'inferred_from_neighbors', null], ['road', 'vlm_setting', null], ['Mountain', 'gps_named', '13.25,23.01'],
  ['island', 'vlm_setting', null], ['tunnel', 'inferred_from_neighbors', null], ['river', 'gps_named', '14.99,24.31'], ['valley', 'range_fact', null], ['town', 'gps_named', '15.41,25.72'],
];
export const ADDED = [['Old jetty', ['inferred_from_neighbors', 'vlm_setting', 'inferred_from_neighbors'], false], ['Ice rink', ['vlm_setting', 'vlm_setting', 'vlm_setting', 'vlm_setting', 'vlm_setting'], false], ['Boat shed', ['vlm_setting', 'vlm_setting'], true]];
export function madePlaces(clips = madeClips()) {
  const entries = 880;
  // The clips the added places take: the first the film does not use and, for Boat shed, one it uses.
  const free = clips.slice(0, entries).filter((c) => !c.film).map((c) => c.id);
  const used = clips.slice(0, entries).filter((c) => c.film).map((c) => c.id);
  const own = new Map();
  for (const [name, sources, inFilm] of ADDED) sources.forEach((source, k) => own.set(k === 0 && inFilm ? used.shift() : free.shift(), [name, source, null]));
  const places = clips.slice(0, entries).map((c, i) => {
    const taken = new Date(Date.UTC(2025, 5, 10, 8, 0, 0) + i * 90000).toISOString();
    const [place, source, cell] = own.get(c.id) ?? (i % 41 === 0 ? [null, 'none', null] : SPOTS[i % SPOTS.length]);
    const inferred = source.startsWith('inferred');
    return {
      asset: c.id, taken, has_gps: source === 'gps' || source === 'gps_named', place, ...(cell ? { cell } : {}), inferred, source,
      ...(inferred ? { inferred_from: { asset: clips[Math.max(0, i - 1)].id, delta_s: 90, direction: 'before', source: cell ? 'gps' : 'vlm_setting', method: 'nearest_taken_time' } } : {}),
    };
  });
  const n = (test) => places.filter(test).length;
  return {
    project: PROJECT, max_gap_s: 14400, total: places.length, with_gps: n((x) => x.has_gps), inferred_count: n((x) => x.inferred), visual_setting_count: n((x) => !x.has_gps && !x.inferred && x.place), unresolved_count: n((x) => !x.place),
    places, line: `Places for ${PROJECT}: ${places.length} clips.`,
  };
}
// The places read as the daemon answers it: its filters, then at most `limit` (1000 unless asked).
function placesAnswer(made, q) {
  let list = made.places;
  if (q.get('asset')) list = list.filter((x) => x.asset === q.get('asset'));
  if (q.get('inferred_only') === 'true') list = list.filter((x) => x.inferred);
  return { ...made, total: list.length, places: list.slice(0, Math.min(2000, Number(q.get('limit') ?? 1000))) };
}
const bySeconds = (a, b) => b.seconds - a.seconds || a.label.localeCompare(b.label);

export function madePresence({ seed = 5 } = {}) {
  const r = rng(seed);
  const duration = COUNTS.duration;
  let at = 0;
  const parts = PARTS.map(([name, len], i) => { const p = { id: `sc${i + 1}`, name, duration_s: len, film_in_s: at, people: [], objects: [], places: [], unidentified_people_s: 0, versions: [] }; at += len; return p; });
  // Seconds a thing is on screen in a part, longest for the first ones.
  const secs = (k, n, top) => Math.max(0.6, top * Math.pow(1 - k / (n + 4), 2.2) * (0.7 + 0.6 * r()));
  // People: 35, each in one part; three of them in a second part too.
  let k = 0;
  const homes = new Map();
  PART_PEOPLE.forEach((n, i) => { for (let j = 0; j < n; j++) homes.set(`person-${++k}`, [i]); });
  for (const [id, i] of [['person-1', 3], ['person-2', 5], ['person-6', 2]]) homes.get(id).push(i);
  const peopleIds = [...homes.keys()];
  // Things: 50, about 25 a part; places: 8, about 3 a part.
  const spread = (labels, perPart) => labels.map((l, j) => {
    const in_ = new Set([j % parts.length]);
    const want = Math.max(1, Math.min(parts.length, Math.round((perPart * parts.length) / labels.length * (j < labels.length / 3 ? 1.6 : 0.7))));
    while (in_.size < want) in_.add(Math.floor(r() * parts.length));
    return [l, [...in_]];
  });
  const things = spread(THINGS, 25);
  const places = spread(PLACES, 3);
  const add = (kind, id, label, homesOf, j, n, top) => {
    let total = 0;
    for (const i of homesOf) {
      const s = Math.min(parts[i].duration_s * 0.8, secs(j, n, top));
      total += s;
      parts[i][kind].push(item(kind, id, label, s, parts[i].duration_s, j));
    }
    return item(kind, id, label, total, duration, j);
  };
  const film = {
    duration_s: duration,
    people: peopleIds.map((id, j) => add('people', id, id, homes.get(id), j, peopleIds.length, 30)),
    objects: things.map(([l, hs], j) => add('objects', slug(l), l, hs, j, things.length, 40)),
    places: places.map(([l, hs], j) => add('places', slug(l), l, hs, j, places.length, 60)),
    unidentified_people_s: 31.5,
  };
  for (const list of [film, ...parts]) for (const kind of ['people', 'objects', 'places']) list[kind].sort(bySeconds);
  // The footage not used: 130 people (20 of them also in the film), 220 things, 34 places.
  const unusedLen = 9200;
  const up = Array.from({ length: COUNTS.unusedPeople }, (_, j) => { const id = j % 2 === 0 && j / 2 < 20 ? peopleIds[j / 2] : `person-${COUNTS.people + 1 + j}`; return item('people', id, id, Math.max(0.8, 400 * Math.pow(1 - j / 140, 4)), unusedLen, peopleIds.includes(id) ? peopleIds.indexOf(id) : j + 40); });
  const ut = thingNames.map((l, j) => item('objects', slug(l), l, Math.max(0.8, 700 * Math.pow(1 - j / 230, 3)), unusedLen, j));
  const ul = placeNames.map((l, j) => item('places', slug(l), l, Math.max(2, 1500 * Math.pow(1 - j / 40, 2)), unusedLen, j));
  const unused = { duration_s: unusedLen, people: up.sort(bySeconds), objects: ut.sort(bySeconds), places: ul.sort(bySeconds), unidentified_people_s: 620, assets: 700 };
  // The person least on screen was found in a clip that is no longer in cut0.
  const gone = film.people.at(-1).id;
  for (const list of [film, unused, ...parts]) for (const x of list.people) if (x.id === gone) x.sample_still.of.asset = GONE;
  return {
    project: PROJECT, vision_faces_enabled: true, named_people: [], named_places: [], unnamed_places: [],
    film, parts, versions: [], unused,
    line: `Presence in ${PROJECT}: ${film.people.length} people, ${film.places.length} places, ${film.objects.length} objects across ${parts.length} parts (${duration} s film, ${unusedLen} s unused footage).`,
  };
}

// The people of a read, each once, those of the film first, as the film lists them.
const everyone = (p) => { const by = new Map(); for (const x of [...p.film.people, ...p.unused.people]) if (!by.has(x.id)) by.set(x.id, x); return [...by.values()]; };
// The faces read: each person under another number than the presence read's, with a stable key and
// the same sample still (in and out as numbers) and face box. The fourth person of the film is not
// in it, so nothing joins them to their moments.
export const NOT_JOINED = 3;
export const keyOf = (id) => `pk_${(0xabc0000000 + Number(id.split('-')[1]) * 7919).toString(16)}`;
export function madeFaces(p) {
  const clusters = everyone(p).filter((x) => x.id !== p.film.people[NOT_JOINED].id).map((x, j) => ({
    id: `person-${j + 501}`, person_key: keyOf(x.id), is_me: x.id === p.film.people[1].id, recurring: true, asset_count: x.assets, appearance_count: x.clips, appearances: [],
    sample_still: { ...x.sample_still, of: { ...x.sample_still.of, in: Number(x.sample_still.of.in), out: Number(x.sample_still.of.out) } }, ...(x.sample_box ? { sample_box: x.sample_box } : {}),
  }));
  return { project: PROJECT, enabled: true, local_only: true, total_people: clusters.length, clusters, line: `${clusters.length} unnamed people clustered locally in ${PROJECT}.` };
}
// How many moments each person has, by their place in the read: the first of the film 23 (three
// rows of eight, the last short), the second (the owner, once marked) 9, the third 3, the fifth none.
const MOMENTS_EACH = [23, 9, 3, 5, 0, 12, 1, 8, 4, 16, 2];
// The moments of the people-moments read, in time order: each of a clip at a moment inside it,
// a score of 1 to 5, who is in frame by key (every third the person alone, the rest with one of the
// people who are only in the footage not used), who speaks, and how many people the frame holds.
export function madeMoments(p) {
  const all = everyone(p);
  const others = all.filter((x) => !p.film.people.some((y) => y.id === x.id));
  const me = keyOf(p.film.people[1].id);
  const moments = [];
  all.forEach((x, j) => {
    const key = keyOf(x.id);
    for (let i = 0; i < MOMENTS_EACH[j % MOMENTS_EACH.length]; i++) {
      const in_s = 0.5 + (i % 3) * 0.5;
      const in_frame = i % 3 === 0 ? [key] : [key, `${keyOf(others[(j + i) % others.length].id)}x`];
      const max_people = in_frame.length + (i % 5 === 0 ? 1 : 0);
      moments.push({
        asset: asset((j * 31 + i * 17 + 5) % COUNTS.clips), in_s, out_s: in_s + 2.5, peak_s: r3(in_s + 0.75 + (i % 4) * 0.25), score_5: 1 + ((i * 3 + j) % 5),
        in_frame, featured: [key], speaking: i % 4 === 1 ? [key] : i % 4 === 3 ? ['speaker-2'] : [], strangers: false, me_alone: key === me && in_frame.length === 1 && max_people <= 1, max_people,
      });
    }
  });
  moments.sort((a, b) => a.asset.localeCompare(b.asset) || a.in_s - b.in_s);
  return { me, moments };
}
// The people-moments read as the daemon answers it: its filters, then at most `limit` (200 unless asked).
function momentsAnswer({ me, moments }, q) {
  let list = moments;
  if (q.get('asset')) list = list.filter((m) => m.asset === q.get('asset'));
  if (q.get('person')) list = list.filter((m) => [m.in_frame, m.featured, m.speaking].some((x) => x.includes(q.get('person'))));
  for (const k of ['strangers', 'me_alone']) if (q.get(k) !== null) list = list.filter((m) => m[k] === (q.get(k) === 'true'));
  return {
    project: PROJECT, faces_enabled: true, me_marked: true, me_person_key: me, known_group_count: COUNTS.people, total: list.length,
    strangers_count: list.filter((m) => m.strangers).length, me_alone_count: list.filter((m) => m.me_alone).length, moments: list.slice(0, Math.min(1000, Number(q.get('limit') ?? 200))),
    line: `People per moment for ${PROJECT}: ${list.length} moments.`,
  };
}

// The song-maps read: 40 songs, of which the film plays five. The joins between its six parts:
//   Plans into A shed full of planks: the first song carries on
//   into Wet paint: the first gives way to the second
//   into Varnish all day: the second to the third
//   into Rope class: the fourth (the second song of the varnish) to the fifth
//   into The day she floats: the fifth rings out, no song enters
// The third song has no tempo. The sound files: the first carries a name the owner gave, the
// fourth is not among them (so it is named by its number), the others are named by their files.
export const SONGS = [['Harbour theme', 212.4, 96], ['Low Tide', 184.07, 120.2], ['Long Way Round', 251.9, null], [null, 143.5, 128], ['Evening Song', 198.26, 84.5]];
const song = (i) => `a${(0x50f6000000 + i).toString(16).padStart(16, '0')}`;
export function madeSongs(p = madePresence()) {
  const songs = Array.from({ length: 40 }, (_, i) => {
    const duration_s = SONGS[i]?.[1] ?? r3(95 + ((i * 37) % 170) + 0.5);
    const bpm = i < SONGS.length ? SONGS[i][2] : 80 + ((i * 11) % 70);
    const beats = bpm ? Math.floor((duration_s * bpm) / 60) : 0;
    return {
      asset: song(i), duration_s, bpm, meter: 4, tempo_curve: [], real_starts: [{ at_s: 0, frame: 0, bar: null, reason: 'file start', source: 'file' }],
      bar_count: Math.floor(beats / 4), bars: [], beat_count: beats, beats: [], downbeats: [],
      sections: [{ n: 1, kind: 'head', from_s: 0, to_s: 12, frame_in: 0, start_bar: 1, level_db: -22, confidence: 0.7 }, { n: 2, kind: 'verse', from_s: 12, to_s: r3(duration_s), frame_in: 287, start_bar: 5, level_db: -15, confidence: 0.7 }],
      hits: [], vocal_entries: i % 3 ? [{ from_s: 14, to_s: 31, frame: 335, confidence: 0.8, source: 'sound.windows' }] : [],
    };
  });
  const parts = p.parts.slice().sort((a, b) => a.film_in_s - b.film_in_s);
  const pairs = [[0, 0, 'continuation'], [0, 1, 'crossfade'], [1, 2, 'clean_stop'], [3, 4, 'L-cut'], [4, null, 'ring-out']];
  const joins = pairs.map(([from, to, kind], k) => ({
    index: k + 1, from_scene: parts[k].id, from_scene_name: parts[k].name, to_scene: parts[k + 1].id, to_scene_name: parts[k + 1].name, boundary_film_s: parts[k + 1].film_in_s, kind,
    from_song: song(from), outgoing_source_out_s: 40 + k, to_song: to === null ? null : song(to), incoming_source_in_s: to === null ? null : to === from ? 40 + k : 0, ...(to === from ? { carry_delta_s: 0 } : {}),
  }));
  // The sound files as the media read gives them.
  const audio = songs.map((x, i) => {
    const file = `${SONGS[i]?.[0] ?? `Track ${String(i + 1).padStart(2, '0')}`}.m4a`;
    return { id: x.asset, type: 'audio', duration: x.duration_s, status: 'ready', url: null, poster: null, file: x.asset, name: i === 0 ? '01 master v3.m4a' : file, label: i === 0 ? SONGS[0][0] : file, label_source: i === 0 ? 'owner' : 'filename', file_name: i === 0 ? '01 master v3.m4a' : file, film: null, seen: [] };
  }).filter((_, i) => i !== 3);
  return { project: PROJECT, song_count: songs.length, join_count: joins.length, songs, joins, audio, line: `Song maps for ${PROJECT}: ${songs.length} songs mapped, ${joins.length} part-boundary song joins.` };
}

// The same film before anything was analysed: its parts, no one and nothing in them.
export function barePresence(p) {
  const none = (x) => ({ ...x, people: [], objects: [], places: [] });
  return { ...p, film: none(p.film), parts: p.parts.map(none), unused: none(p.unused), line: '' };
}

// Made-up pictures, eight calm looks in each shape a still comes in: wide (480 by 270); upright
// inside black bars in a wide frame, a dark disc in its upper third (a head, to judge the crop);
// square; very wide. A person's still with a face box has its head in that box instead.
const LOOKS = [[92, 156, 230], [230, 196, 150], [246, 156, 96], [70, 140, 160], [214, 216, 210], [120, 150, 110], [210, 120, 90], [150, 170, 200]];
// A still's width and height, and where the clip's own frame is in it: its left edge and width.
const FRAMES = { wide: [480, 270, 0, 480], up: [480, 270, 164, 152], square: [240, 240, 0, 240], long: [474, 200, 0, 474] };
function png(W, H, px) {
  const crcT = Array.from({ length: 256 }, (_, k) => { let c = k; for (let j = 0; j < 8; j++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const t = Buffer.from(type); const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const c = Buffer.alloc(4); c.writeUInt32BE(crc(Buffer.concat([t, data]))); return Buffer.concat([len, t, data, c]); };
  const raw = Buffer.alloc((W * 3 + 1) * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const o = y * (W * 3 + 1) + 1 + x * 3; const d = px(x, y); raw[o] = d[0]; raw[o + 1] = d[1]; raw[o + 2] = d[2]; }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const mix = (a, b, t) => a.map((v, k) => Math.round(v + (b[k] - v) * t));
// One picture: a sky over ground in look `i`, black outside the clip's own frame, and a dark disc
// for a head: `head` is its middle (shares of the frame's width and height) and its radius (a
// share of the height).
function madePicture(shape, i, head = null) {
  const [W, H, x0, w] = FRAMES[shape];
  const c = LOOKS[i];
  const ground = mix(c, [30, 50, 40], 0.6);
  const sky = mix(c, [250, 250, 250], 0.5);
  const scene = (y) => (y < H * 0.58 ? mix(sky, c, y / (H * 0.58)) : mix(c, ground, (y - H * 0.58) / (H * 0.42)));
  return png(W, H, (x, y) => (x < x0 || x >= x0 + w ? [0, 0, 0] : head && Math.hypot(x - x0 - head[0] * w, y - head[1] * H) < head[2] * H ? [44, 38, 48] : scene(y)));
}
function madePictures(dir) {
  for (const shape of Object.keys(FRAMES)) LOOKS.forEach((_, i) => fs.writeFileSync(path.join(dir, `${shape}-${i}.png`), madePicture(shape, i, shape === 'up' ? [0.5, 70 / 270, 26 / 270] : null)));
}
// The shape a clip's pictures come in, by its name here.
export const shapeName = (c) => (c.height > c.width ? 'up' : c.width === c.height ? 'square' : c.width / c.height > 2 ? 'long' : 'wide');

// The test page: the board's sheet, then Footage opened on the people (or, with #clips, on the clips) of
// the made-up daemon, as the board opens it, with the board's row of views on the top line.
// `window.made` counts closes.
const PAGE = `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>cut0</title>
<link rel="stylesheet" href="/board.css">
<main id="board" class="canvas"></main>
<script type="module">
import { createApi } from '/api.js';
import { openFootage, footageOpen } from '/footage.js';
import { setViews } from '/frame.js';
setViews(['Story', 'Film', 'Footage', 'Settings'].map((label) => ({ id: label.toLowerCase(), label })), () => {});
const api = createApi();
window.made = { closed: 0, footageOpen };
const deps = { api, project: '${PROJECT}', title: '${TITLE}', open: location.hash === '#clips' ? 'clips' : 'people', film: () => null, closed: () => { window.made.closed++; } };
openFootage(deps);
window.made.open = () => openFootage(deps);
</script>
</html>`;

// A port of its own from the Mac: a page another test left open goes on asking the port it was opened
// on, and must never ask here.
async function listen(server) {
  await new Promise((up, no) => { server.once('error', no).listen(0, '127.0.0.1', up); });
  return server.address().port;
}

// A stand-in daemon: the page's files from src/board, the test page at /breakdown-test.html, the
// Breakdown's own read (worked out by src/breakdown.mjs from the made-up presence read, clips, places,
// faces and moments), the presence read and the clips (swapped with `set` and `setClips`; `fail` and `failClips` answer
// 500), stills (at most 24 an ask, in and out numbers inside the clip, as the daemon reads them;
// `late(n)` answers each pending for its first n asks; a person's sample still has its head in
// the person's face box) and the owner acts, each kept in `acts` (`failActs` answers 500 and
// changes nothing).
// name_person names that person in every list of the read, as the daemon does. `stillPosts` keeps
// how many stills each ask held, `stillAsks` each still asked. Every other answer of 400 or more is
// kept in `refused`, every still ask the daemon would refuse in `refusedStills`.
// `morning({ faces, moments, places, songs })` turns on the reads a newer daemon answers, each with its made-up
// answer (`'fail'` answers 500); one that is off answers 404 and is not kept in `refused`. A
// parameter such a read does not know is refused with 400, as the daemon does.
export async function serveBreakdown(presence, clipList = madeClips()) {
  const newer = { faces: null, moments: null, places: null, songs: null };
  const NEWER = {
    '/api/board/faces': ['faces', ['project', 'version', 'end_s', 'extractor']],
    '/api/board/people-moments': ['moments', ['project', 'asset', 'strangers', 'me_alone', 'person', 'limit']],
    '/api/board/places': ['places', ['project', 'asset', 'inferred_only', 'max_gap_s', 'limit']],
    '/api/board/song-maps': ['songs', ['project', 'song']],
  };
  // The song-maps read without the sound files, which are the media read's.
  const songsAnswer = ({ audio, ...made }, q) => (q.get('song') ? { ...made, songs: made.songs.filter((x) => x.asset === q.get('song')), song_count: 1 } : made);
  let p = presence;
  let clips = clipList;
  let byId = new Map(clips.map((c, i) => [c.id, { c, i }]));
  let failing = false;
  let failingClips = false;
  let failingActs = false;
  let lateFor = 0;
  const asked = new Map();
  const acts = [];
  const refused = [];
  const refusedStills = [];
  const stillAsks = [];
  const stillPosts = [];
  const reads = [];
  const media = tmpDir('breakdown-stills');
  madePictures(media);
  const board = path.join(ROOT, 'src', 'board');
  const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.png': 'image/png' };
  const pictureOf = ({ c, i }, t = 0) => `${shapeName(c)}-${(i + Math.floor(t)) % LOOKS.length}.png`;
  // A person's sample still: the clip's picture with a head where the read says the face is.
  const faces = new Map();
  const faceOf = ({ c, i }, of) => {
    const who = [p.film, p.unused].flatMap((side) => side.people).find((x) => x.sample_box && x.sample_still?.of.asset === of.asset && Number(x.sample_still.of.in) === of.in);
    if (!who) return null;
    const [x, y, w, hh] = who.sample_box;
    const name = `face-${shapeName(c)}-${(i + Math.floor(of.in)) % LOOKS.length}-${who.sample_box.map((v) => Math.round(v * 1000)).join('-')}.png`;
    if (!faces.has(name)) faces.set(name, madePicture(shapeName(c), (i + Math.floor(of.in)) % LOOKS.length, [x + w / 2, y + hh / 2, hh / 2]));
    return name;
  };
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    const at = url.pathname;
    const q = url.searchParams;
    let body = '';
    for await (const c of req) body += c;
    const person = at === '/api/board/breakdown' ? q.get('person') : null;
    const meant = (['/api/board/presence', '/api/board/breakdown'].includes(at) && failing) || (person !== null && [newer.faces, newer.moments].some((x) => !x || x === 'fail')) || (at === '/api/board/media' && failingClips) || (at === '/api/owner/begin' && failingActs);
    const json = (o, status = 200) => { if (status >= 400 && !meant) refused.push(`${status} ${at}`); res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
    if (at === '/favicon.ico') { res.writeHead(204); return res.end(); }
    if (at === '/breakdown-test.html') { res.writeHead(200, { 'content-type': 'text/html', 'cache-control': 'no-store' }); return res.end(PAGE); }
    if (at.startsWith('/api/board/') && req.method === 'GET') {
      reads.push(`${at}${url.search}`);
      if (q.get('project') !== PROJECT) return json({ error: 'no such project' }, 404);
    }
    if (NEWER[at]) {
      const [name, known] = NEWER[at];
      const made = newer[name];
      if (!made || made === 'fail') { res.writeHead(made ? 500 : 404, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ error: made ? 'made up' : 'not here' })); }
      const odd = [...q.keys()].find((k) => !known.includes(k));
      if (odd) return json({ error: 'refused', field: odd }, 400);
      return json(name === 'moments' ? momentsAnswer(made, q) : name === 'places' ? placesAnswer(made, q) : name === 'songs' ? songsAnswer(made, q) : made);
    }
    // The Breakdown's own read, worked out from the made-up reads as the daemon works it out from its own:
    // without the clips when those fail, without the places read when that is not there.
    if (at === '/api/board/breakdown') {
      if (failing) return json({ error: 'made up', line: 'cut0 could not read it.' }, 500);
      if (person !== null && meant) return json({ error: 'made up' }, 500);
      return json(breakdownPart(q, PROJECT, {
        presence: p, clips: failingClips ? [] : clips, places: Array.isArray(newer.places?.places) ? newer.places.places : [],
        faces: newer.faces, moments: (key) => momentsAnswer(newer.moments, new URLSearchParams({ person: key, limit: '1000' })),
      }));
    }
    if (at === '/api/board/presence') return failing ? json({ error: 'made up', line: 'cut0 could not read it.' }, 500) : json(p);
    if (at === '/api/board/story/happenings') return json({ project: PROJECT, happenings: [], looked: 0, total: 0, looking: 0 });
    if (at === '/api/board/media') {
      if (failingClips) return json({ error: 'made up', line: 'cut0 could not read it.' }, 500);
      const limit = Math.min(1000, Number(q.get('limit') ?? 200));
      const offset = Number(q.get('offset') ?? 0);
      // The clips in short rows, and clips and sound files by their ids: a song's name.
      const part = mediaPart(q, PROJECT, [...clips, ...(newer.songs?.audio ?? [])]);
      if (part) return json(part);
      // The sound files (the songs), when the Breakdown asks their names.
      if (q.get('kind') === 'audio') { const audio = newer.songs?.audio ?? []; return json({ project: PROJECT, sources: 'files', total: clips.length + audio.length, matching: audio.length, offset, limit, filters: { kind: ['audio'] }, facets: {}, assets: audio.slice(offset, offset + limit) }); }
      return json({ project: PROJECT, sources: 'files', total: clips.length, matching: clips.length, offset, limit, filters: { kind: ['video'] }, facets: {}, assets: clips.slice(offset, offset + limit) });
    }
    // The clips' other reads.
    if (at === '/api/board/search') return json({ project: PROJECT, assets: 0, moments: 0, groups: [] });
    if (at === '/api/board/footage') return json({ project: PROJECT, asked: {}, matches: [] });
    const rec = /^\/api\/board\/asset\/(a[0-9a-f]{16})\/record$/.exec(at);
    if (rec && byId.has(rec[1])) { const { c } = byId.get(rec[1]); return json({ project: PROJECT, file: c.id, name: c.name, label: c.label, label_source: c.label_source, file_name: c.file_name, film: c.film, observations: [] }); }
    if (at === '/api/board/stills') {
      const { stills = [] } = JSON.parse(body || '{}');
      if (stills.length > 24) return json({ error: 'too many' }, 400);
      stillPosts.push(stills.length);
      return json({ stills: stills.map((x) => {
        const of = x?.of;
        const hit = byId.get(of?.asset);
        if (typeof of?.in !== 'number' || typeof of?.out !== 'number' || !(of.out > of.in) || (hit && (of.in >= hit.c.duration || of.out > hit.c.duration + 0.001))) { refusedStills.push(JSON.stringify(of)); return { id: null, status: 'refused', field: 'of', fix: 'made up: in and out as numbers inside the clip, out after in.' }; }
        stillAsks.push(`${of.asset}@${of.in}`);
        if (!hit) return { id: null, status: 'none', why: 'not in cut0' };
        const k = JSON.stringify(of);
        asked.set(k, (asked.get(k) ?? 0) + 1);
        if (asked.get(k) <= lateFor) return { status: 'pending' };
        return { status: 'ready', url: `/media/still/${faceOf(hit, of) ?? pictureOf(hit, of.in)}` };
      }) });
    }
    if (at === '/api/owner/begin') {
      const { ops } = JSON.parse(body || '{}');
      acts.push(...ops);
      if (failingActs) return json({ error: 'made up', line: 'cut0 could not change it.' }, 500);
      // A name somebody has already is asked back, as the daemon does, until it is said whose it is.
      const twin = ops.find((op) => op.name && op.same === undefined && p.named_people.some((x) => x.person !== op.person && x.name === op.name));
      if (twin) return json({ error: 'refused', problems: [{ field: 'same', fix: 'made up' }], line: 'made up' }, 409);
      for (const op of ops) if (op.op === 'name_person') { p.who_is = (p.who_is ?? []).filter((id) => id !== op.person); if (p.names_open) p.names_open = p.names_open.filter((x) => x !== op.name); }
      for (const op of ops) if (op.op === 'name_person' && !op.later) {
        for (const side of [p.film, p.unused, ...p.parts]) for (const x of side.people) if (x.id === op.person) { Object.assign(x, { name: op.name, named: !!op.name, label: op.name ?? x.id }); if (op.name) delete x.passing; }
        p.named_people = p.named_people.filter((x) => x.person !== op.person).concat(op.name ? [{ person: op.person, name: op.name, class: 'P' }] : []);
      }
      return json({ challenge: 'made-up', events: [] });
    }
    if (at === '/api/owner/finish') return json({ ok: true, events: [] });
    const poster = /^\/media\/asset\/([^/]+)\/poster$/.exec(at);
    if (poster && byId.has(poster[1])) { res.writeHead(200, { 'content-type': 'image/png' }); return res.end(fs.readFileSync(path.join(media, pictureOf(byId.get(poster[1]))))); }
    if (at.startsWith('/media/still/')) {
      if (faces.has(path.basename(at))) { res.writeHead(200, { 'content-type': 'image/png' }); return res.end(faces.get(path.basename(at))); }
      const f = path.join(media, path.basename(at));
      if (fs.existsSync(f)) { res.writeHead(200, { 'content-type': 'image/png' }); return res.end(fs.readFileSync(f)); }
    }
    if (req.method === 'GET') {
      const f = path.join(board, at === '/' ? 'index.html' : path.normalize(at).replace(/^\/+/, ''));
      if (f.startsWith(board) && fs.existsSync(f) && fs.statSync(f).isFile()) {
        res.writeHead(200, { 'content-type': TYPES[path.extname(f)] ?? 'application/octet-stream', 'cache-control': 'no-store' });
        return res.end(fs.readFileSync(f));
      }
    }
    const empty = emptyRead(at);
    if (empty) return json(empty);
    json({ error: 'not here' }, 404);
  });
  const port = await listen(server);
  return {
    url: `http://localhost:${port}/breakdown-test.html`, acts, refused, refusedStills, stillAsks, stillPosts, reads,
    set: (x) => { p = x; }, setClips: (x) => { clips = x; byId = new Map(clips.map((c, i) => [c.id, { c, i }])); },
    morning: (x) => { Object.assign(newer, x); },
    fail: (on = true) => { failing = on; }, failClips: (on = true) => { failingClips = on; }, failActs: (on = true) => { failingActs = on; }, late: (n) => { lateFor = n; asked.clear(); },
    close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(() => { fs.rmSync(media, { recursive: true, force: true }); r(); }); }),
  };
}
