// What the cameras filmed at the same moment: the pairs of clips of two cameras, what shows a moment of the
// film from another side, and what one camera filmed again. All of it goes by the time each clip began, with
// the clocks of the cameras put right by what they heard (clocks.mjs), and says so.
import { clocksTold } from '../clock-words.mjs';
import { rangeUri } from '../records.mjs';
import { copyIndexOf } from '../copies.mjs';
import { playedIn } from '../moments.mjs';
import { picturesByClip } from '../visual-search.mjs';
import { OWNER_READER, DERIVED_ANALYZER_VERSION, mergeSpans, n, round2, round3, subtractSpanList } from './common.mjs';
import { AUDIO_SYNC_ANALYZER, correlateAudioEnvelopes } from './derived-audio.mjs';
import { clocksFrom, clocksSteps, heardTheSame, meet } from './clocks.mjs';
import { differences, filmedAgain, measuresOf, retakesLine } from './retakes.mjs';
import { projectClipProfiles } from './profile-cache.mjs';
import { keepClocks, keptClocks } from '../kept-over.mjs';

const WHO = Object.freeze(['asset', 'device', 'day', 'from', 'to', 'in_film', 'folder', 'since']);
export const TAKES_TAKE = Object.freeze([...WHO, 'window_s', 'diff_camera', 'include_inferred', 'version', 'limit']);
export const ANGLES_TAKE = Object.freeze([...WHO.filter((k) => k !== 'in_film'), 'include_inferred', 'version', 'limit']);
export const RETAKES_TAKE = Object.freeze([...WHO, 'include_inferred', 'version', 'limit']);

// ---------- when each clip began ----------

// Working the clocks out takes a second or two for a thousand clips, so it is done again only when a clip's
// time or sound is another one, whatever else is written in between.
const worked = new WeakMap();
const KEPT = 6;
const numbers = new WeakMap(); let last = 0;
const numberOf = (env) => { if (!env) return 0; if (!numbers.has(env)) numbers.set(env, last += 1); return numbers.get(env); };
// Over a stop it is kept beside the records (kept-over.mjs), where every curve names the run that measured it.
export function* settledSteps(store, project, clips) {
  let by = worked.get(store);
  if (!by) worked.set(store, by = new Map());
  // The curve is made anew with whatever else is found in its clip: the run that measured it tells whether it is another.
  const key = clips.map((c) => `${c.asset}|${c.cam}|${c.start}|${c.day}|${c.zone}|${c.env?.run ?? numberOf(c.env)}`).join('\n');
  let was = by.get(key);
  if (!was) {
    const lasting = clips.every((c) => !c.env || c.env.run); const kept = lasting ? keptClocks(store, project, key) : null;
    was = kept ? clocksFrom(kept) : yield* clocksSteps(clips);
    if (lasting && !kept) keepClocks(store, project, key, { cameras: was.cameras, at: was.at });
  }
  by.delete(key); by.set(key, was);
  if (by.size > KEPT) by.delete(by.keys().next().value);
  return was;
}

// Which file of a clip says when it was filmed: { file, time, by }, or null. The one with the camera's own words
// in it, its name and its time; else the one with the earliest time, since every copy was made later. One that
// says none itself has the time it was written at, and counts before a time in another file only where that is
// later than any clock can be set ahead: then it is the time the copy was made. A day alone is no time to go by.
const WRITTEN = 'file.written';
const AHEAD_S = 14 * 3600; // the time zone furthest ahead
function saysWhen(files, asWritten) {
  const said = files.map((c) => (asWritten && c.clock ? { file: c, time: c.clock.said, by: c.clock.source } : c.taken_time ? { file: c, time: c.taken_time, by: c.taken_source } : { file: c, time: c.file_written ?? '', by: WRITTEN }))
    .filter((x) => /\dT\d/.test(x.time) && Number.isFinite(Date.parse(x.time))).map((x) => ({ ...x, at: Date.parse(x.time) / 1000 })).sort((x, y) => x.at - y.at);
  const own = said.filter((x) => x.by === 'meta.taken');
  const first = own.find((x) => x.file.device) ?? own[0];
  return first && (first.file.device || first.at - said[0].at <= AHEAD_S) ? first : said[0] ?? null;
}
// The clips that go by when their file was written are told apart from a camera of the same name that writes
// its own times, for the two do not mean the same.
const LOOSE = '\n';

// The video clips that have a time, one for every clip that is there in more than one file, as clocksOf takes them. asWritten: with
// the time each camera wrote, also where another was found since.
export function clipsTimed(store, project, profiles, { includeInferred = true, asWritten = false } = {}) {
  const { canonicalOf, siblingsOf } = copyIndexOf(store, project);
  const clips = [];
  for (const c of profiles.clips.values()) {
    const id = c.asset.id;
    if (c.asset.type !== 'video' || (canonicalOf.get(id) ?? id) !== id) continue;
    const files = [c, ...(siblingsOf.get(id) ?? []).filter((x) => x !== id).map((x) => profiles.clips.get(x)).filter((x) => x?.asset.type === 'video')];
    const when = saysWhen(files, asWritten);
    if (!when || (!includeInferred && when.by !== 'meta.taken')) continue;
    const { file } = when; const loose = when.by === WRITTEN;
    const own = Date.parse(when.time) / 1000;
    const env = [file, ...files].map((x) => profiles.audioEnvs.get(x.asset.id)).find(Boolean) ?? null;
    clips.push({
      asset: id, c, file, files, by: when.by, loose, cam: `${[file, ...files].map((x) => x.named_device).find(Boolean) ?? file.inferred_device ?? 'unknown'}${loose ? LOOSE : ''}`, start: own, dur: Number(file.asset.duration) || 0, env,
      day: asWritten && file.clock ? new Date(own * 1000).toISOString().slice(0, 10) : file.day ?? new Date(own * 1000).toISOString().slice(0, 10), zone: !file.zone_from && /[+-]\d{2}:?\d{2}$/.test(when.time), seen: new Set(c.seen.map((s) => s.label)),
    });
  }
  return { clips, canonicalOf };
}

const memo = new WeakMap();
// The video clips that have a time, one for every clip that is there in more than one file, in the order
// they were filmed: { items, clocks, of }, start and end in seconds. Kept with the profiles of the reader.
// files: the clip in each of its files. held: the parts of it this reader is told nothing of.
function timed(...given) { const steps = timesSteps(...given); let x; do x = steps.next(); while (!x.done); return x.value; }
export function* timesSteps(store, project, profiles, reader, includeInferred) {
  let by = memo.get(profiles);
  if (!by) memo.set(profiles, by = new Map());
  if (by.has(includeInferred)) return by.get(includeInferred);
  const { clips, canonicalOf } = clipsTimed(store, project, profiles, { includeInferred });
  const clocks = yield* settledSteps(store, project, clips);
  const against = new Map(clocks.cameras.map((x) => [x.camera, x.against]));
  const borneOut = new Set(clocks.cameras.filter((x) => x.pairs).map((x) => x.against));
  const items = [];
  for (const x of clips) {
    // placed: the camera its clock is held against, or undefined.
    const placed = against.get(x.cam);
    // When a file was written says nothing of when its clip was filmed until a second camera bears it out.
    if (x.loose && !borneOut.has(placed)) continue;
    const at = placed ? clocks.timeOf(x) : x.start;
    const holds = reader.owner ? [] : x.files.flatMap((f) => { const h = store.heldOf(f.asset.id); return Array.isArray(h) ? h : []; });
    if (at !== null) items.push({ ...x, cam: x.cam.replace(LOOSE, ''), own: x.start, start: at, end: at + x.dur, placed, held: holds });
  }
  items.sort((a, b) => a.start - b.start || a.asset.localeCompare(b.asset));
  const out = { items, of: new Map(items.map((x) => [x.asset, x])), canonicalOf, longest: Math.max(0, ...items.map((x) => x.dur)), clocks: { ...clocksSaid(clocks.cameras, clips.length - items.length), ...clocksTold(store, project) }, met: new Map() };
  by.set(includeInferred, out);
  return out;
}

export { timed as timesOf };

const long = (s) => {
  const x = Math.abs(s); const [d, h, m] = [Math.floor(x / 86400), Math.floor(x / 3600) % 24, Math.floor(x / 60) % 60];
  const words = [d && n(d, 'day'), h && n(h, 'hour'), m && n(m, 'minute'), !d && (x % 60 >= 0.05 || x < 60) && `${Math.round((x % 60) * 10) / 10} seconds`].filter(Boolean);
  return words.join(' ');
};
const WHY = { no_sound: 'nothing of its sound is measured yet, or it has none', nothing_shared: 'too few of its clips were heard together with another camera to tell' };
function clocksSaid(all, timeless) {
  const bare = (cam) => cam.replace(LOOSE, '');
  const main = all[0]?.camera;
  const cameras = all.map(({ against, ...c }) => ({
    ...c, camera: bare(c.camera), ...(against && against !== main ? { held_against: bare(against) } : {}),
    ...(c.camera.endsWith(LOOSE) ? { times: 'when its files were written' } : {}),
  }));
  const said = (c) => {
    if (c.state === 'reference') return `${c.camera}${c.held_against ? ` shared nothing with ${cameras[0].camera} that could be heard, so the next are held against its own clock` : ': the clock the others are held against'}${c.writes ? '; it writes when a clip ended' : ''}.`;
    if (c.state === 'unplaced') return `${c.camera} could not be placed: ${WHY[c.why]}. ${c.times ? 'Its clips do not say when they were filmed, and are left out.' : 'Its clips stand at the times it wrote.'}`;
    const how = `${c.times ? 'by when its files were written, ' : ''}${c.pairs} of ${n(c.of, 'pair')} of clips heard together ${c.pairs === 1 ? 'agrees' : 'agree'}`;
    if (c.state === 'agrees') return `${c.camera} agrees (${how}).`;
    return `${c.camera} was put right by ${c.settings.map((s) => `${long(s.add_s)} ${s.add_s < 0 ? 'back' : 'on'}${c.settings.length > 1 ? ` from ${s.from_day}${s.to_day === s.from_day ? '' : ` to ${s.to_day}`}` : ''}`).join(', ')} (${how}${c.writes ? '; it writes when a clip ended' : ''}).`;
  };
  return {
    line: cameras.length < 2 ? (cameras.length ? 'One camera: there is no other clock to hold it against.' : 'No clip says when it was filmed.') : cameras.map(said).join(' '),
    cameras: cameras.map(({ pairs, of, settings, ...c }) => ({
      ...c, ...(pairs === undefined ? {} : { pairs_agree: pairs, pairs_heard: of }),
      ...(settings && c.state === 'set' ? { settings: settings.map((s) => ({ from_day: s.from_day, to_day: s.to_day, add_s: round2(s.add_s), ...(s.most_s - s.least_s > 0.5 ? { least_s: round2(s.least_s), most_s: round2(s.most_s) } : {}), pairs_agree: s.pairs, pairs_heard: s.of })) } : {}),
    })),
    ...(timeless ? { clips_left_out: timeless } : {}),
  };
}

// ---------- two clips ----------

// Of two cameras. Two clips of one name that were running at once are of two cameras of one make: one
// cannot film two at a time.
const twoCameras = (a, b) => a.cam !== b.cam || (a.by === 'meta.taken' && b.by === 'meta.taken' && !!a.c.device && Math.min(a.own + a.dur, b.own + b.dur) - Math.max(a.own, b.own) >= 2);

// How two clips lie to each other: { offset, by, sync }, offset being where b begins in seconds of a. by says
// what it goes by: 'sound' where the two were heard to fit, 'clocks' where both clocks are known to agree or
// were put right, 'own clocks' where that could not be told.
const LONE_PAIRS = 250;
const keyOf = (a, b) => `${a.asset}|${b.asset}`;
function lies(t, a, b) {
  if (!a.placed || a.placed !== b.placed) return t.lone?.get(keyOf(a, b)) ?? { offset: b.start - a.start, by: 'own clocks', sync: null };
  const key = keyOf(a, b);
  if (!t.met.has(key)) {
    const offset = b.start - a.start;
    const m = a.env && b.env && Math.min(a.end, b.end) - Math.max(a.start, b.start) > -2 ? meet(a, b, { within: 2.5 }) : null;
    t.met.set(key, heardTheSame(m) ? { offset: offset - m.add, by: 'sound', sync: { verified: true, offset_s: round3(offset - m.add), correlation: round3(m.r), next_best: round3(m.next), above_chance: round2(m.z), overlap_s: round2(m.common_s), analyzer: AUDIO_SYNC_ANALYZER } } : { offset, by: 'clocks', sync: null });
  }
  return t.met.get(key);
}
// The clips of cameras whose clocks are not held against one, each beside those near it by its own clock: a
// pair that fits well says where those two lie, though not where the camera's other clips do.
function loneOnes(t) {
  if (t.lone) return;
  t.lone = new Map();
  if (new Set(t.items.map((x) => x.placed)).size === 1 && t.items[0].placed) return;
  let looked = 0;
  for (let i = 0; i < t.items.length; i += 1) {
    const a = t.items[i];
    for (let j = i + 1; j < t.items.length && t.items[j].start - a.end <= 60; j += 1) {
      const b = t.items[j];
      if ((a.placed && a.placed === b.placed) || !a.env || !b.env || !twoCameras(a, b)) continue;
      if ((looked += 1) > LONE_PAIRS) return;
      const s = correlateAudioEnvelopes(a.env, b.env, { clockOffsetS: b.start - a.start, maxDriftS: 60 });
      if (!s?.verified) continue;
      const both = { offset: s.offset_s, by: 'sound', sync: s };
      t.lone.set(keyOf(a, b), both);
      t.lone.set(keyOf(b, a), { ...both, offset: -s.offset_s });
    }
  }
}

// The longest piece that is left of a stretch, at least this long.
const longest = (stretch, without, least = 0) => subtractSpanList(stretch, mergeSpans(without)).filter(([p, q]) => q - p > least).sort((p, q) => (q[1] - q[0]) - (p[1] - p[0]))[0] ?? null;

// The pairs of clips filmed at the same moment, or within windowS of each other.
function pairsOf(t, { windowS, diffCameraOnly }) {
  loneOnes(t);
  const { items } = t;
  const pairs = [];
  for (let i = 0; i < items.length; i += 1) {
    const a = items[i];
    for (let j = i + 1; j < items.length; j += 1) {
      const b = items[j];
      if (b.start - a.end > windowS) break;
      const two = twoCameras(a, b);
      if (diffCameraOnly && !two) continue;
      const { offset, by, sync } = two ? lies(t, a, b) : { offset: b.start - a.start, by: 'own clocks', sync: null };
      let [from, to] = [Math.max(0, offset), Math.min(a.dur, offset + b.dur)];
      if (to > from && (a.held.length || b.held.length)) {
        const open = longest([[from, to]], [...a.held, ...b.held.map(([p, q]) => [p + offset, q + offset])]);
        if (!open) continue;
        [from, to] = open;
      }
      const both = round2(Math.max(0, to - from));
      let shared = 0; for (const l of a.seen) if (b.seen.has(l)) shared += 1;
      const either = a.seen.size + b.seen.size - shared; const alike = either ? round3(shared / either) : 0;
      const exact = a.by === 'meta.taken' && b.by === 'meta.taken';
      const confidence = by === 'sound' ? round3(Math.min(0.99, 0.9 + (sync.correlation ?? 0) * 0.1)) : by === 'clocks' ? (both ? 0.9 : 0.72) : exact ? (both ? 0.6 : 0.4) : round3((both ? 0.45 : 0.3) + alike * 0.15);
      const take = (x, range) => ({ asset: x.asset, camera: x.cam, exact_camera: !!x.c.device, duration_s: round2(x.dur), ...(range && both ? { sync_range_s: range, subject: rangeUri(x.asset, String(range[0]), String(range[1])) } : {}) });
      pairs.push({
        kind: both ? 'simultaneous_overlap' : 'near_moment', told_by: by, confidence,
        overlap_s: both, gap_s: both ? 0 : round2(Math.max(0, offset > 0 ? offset - a.dur : -offset - b.dur)), offset_s: round2(offset), clock_offset_s: round3(b.own - a.own),
        same_camera: !two, visual_label_jaccard: alike, timing_sources: [a.by, b.by], ...(sync ? { audio_sync: sync } : {}),
        takes: [take(a, [round2(from), round2(to)]), take(b, [round2(from - offset), round2(to - offset)])],
      });
    }
  }
  const rank = { sound: 0, clocks: 1, 'own clocks': 2 };
  return pairs.sort((x, y) => rank[x.told_by] - rank[y.told_by] || Number(y.overlap_s > 0) - Number(x.overlap_s > 0) || y.confidence - x.confidence || y.overlap_s - x.overlap_s || x.gap_s - y.gap_s);
}

// Which clips are asked for, and what "in the film" is held against: all of them, and the film as it plays.
const every = (store, project, reader) => ({ fits: () => true, some: false, has: (c) => c.in_film === true, against: playedIn(store, project, null, reader) });
// Of what else a pair of clips is asked for, the first few beside it.
const BESIDE = 2;

export function detectTakeGroups(store, project, { windowS = 60, diffCameraOnly = true, includeInferred = true, limit = 50 } = {}, reader = OWNER_READER, chosen = every(store, project, reader)) {
  const { fits, some, has, against, gone = () => false } = chosen;
  const profiles = projectClipProfiles(store, project, reader);
  const t = timed(store, project, profiles, reader, includeInferred);
  const kept = `${windowS}|${diffCameraOnly}`;
  t.pairs ??= new Map();
  if (!t.pairs.has(kept)) { if (t.pairs.size >= KEPT) t.pairs.clear(); t.pairs.set(kept, pairsOf(t, { windowS, diffCameraOnly })); }
  const ok = (id) => t.of.get(id).files.some(fits);
  const pairs = t.pairs.get(kept).filter((p) => (!some || p.takes.some((x) => ok(x.asset))) && !p.takes.some((x) => gone(x.asset)));
  const exact = pairs.filter((p) => p.timing_sources.every((x) => x === 'meta.taken'));
  const together = pairs.filter((p) => p.overlap_s > 0).length;
  const synced = pairs.filter((p) => p.told_by === 'sound').length;
  const angles = anglesView(store, project, { includeInferred, limit: BESIDE }, reader, chosen);
  const retakes = retakesView(store, project, { includeInferred, limit: BESIDE }, reader, chosen);
  const held = against.versions ? `&version=${against.versions.join(',')}` : '';
  return {
    project, window_s: windowS, in_film_means: against.means, diff_camera_only: diffCameraOnly, include_inferred: includeInferred,
    clocks: t.clocks,
    clips_with_timestamps: t.items.length, clips_with_exact_taken: t.items.filter((x) => x.by === 'meta.taken').length,
    total_pairs: pairs.length, simultaneous_pairs: together, audio_synced_pairs: synced, exact_taken_pairs: exact.length, exact_taken_simultaneous: exact.filter((p) => p.overlap_s > 0).length,
    ...(angles.total ? { other_angles: { line: angles.line, first: angles.angles, all: `cut0://footage/${encodeURIComponent(project)}?view=angles${held}` } } : {}),
    ...(retakes.total ? { retakes: { line: retakes.line, first: retakes.retakes, all: `cut0://footage/${encodeURIComponent(project)}?view=retakes${held}` } } : {}),
    // What the film has changes while the pairs stay as they are.
    pairs: pairs.slice(0, limit).map((p) => ({ ...p, takes: p.takes.map((x) => ({ ...x, in_film: has(profiles.clips.get(x.asset)) })) })),
    analyzer: { name: 'cut0.takes', version: DERIVED_ANALYZER_VERSION, audio_sync: AUDIO_SYNC_ANALYZER },
    line: `${n(pairs.length, 'pair')} of clips${some ? ' with one of the clips asked for' : ''} filmed at the same moment or within ${round2(windowS)} s of each other: ${together} at the same moment, ${synced} of them heard to fit. Held against ${against.said}.`,
  };
}

// ---------- what shows a moment of the film from another side ----------

// Less than this of a moment is no other angle on it.
const ENOUGH_S = 0.5;
const ENOUGH_SHARE = 0.25;
// For every shot of the versions named (the film as it plays when none is), the clips of other cameras that
// show the same moment and that none of those versions has there. fits is asked of those; asset is one clip,
// on either side.
export function anglesView(store, project, { includeInferred = true, asset = null, limit = 50 } = {}, reader = OWNER_READER, { fits, some, against } = every(store, project, reader)) {
  const profiles = projectClipProfiles(store, project, reader);
  const t = timed(store, project, profiles, reader, includeInferred);
  const shots = against.shots.filter((s) => s.out_s > s.in_s && profiles.clips.get(s.asset)?.asset.type === 'video');
  const one = (id) => t.canonicalOf.get(id) ?? id;
  const used = new Map();
  for (const s of shots) { const id = one(s.asset); if (!used.has(id)) used.set(id, []); used.get(id).push([s.in_s, s.out_s]); }
  loneOnes(t);
  const angles = [];
  let timeless = 0;
  for (const s of shots) {
    const me = t.of.get(one(s.asset));
    if (!me) { timeless += 1; continue; }
    const [from, to] = [me.start + s.in_s, me.start + s.out_s];
    const least = Math.max(ENOUGH_S, Math.min(1, (to - from) * ENOUGH_SHARE));
    const others = [];
    let i = 0;
    for (let hi = t.items.length; i < hi;) { const mid = (i + hi) >> 1; if (t.items[mid].start < from - t.longest - 3) i = mid + 1; else hi = mid; }
    for (; i < t.items.length && t.items[i].start < to + 3; i += 1) {
      const b = t.items[i];
      if (b === me || b.end < from - 3 || !twoCameras(me, b)) continue;
      if ((asset && ![me.asset, b.asset].includes(one(asset))) || !b.files.some(fits)) continue;
      const lie = lies(t, me, b);
      const [x, y] = [Math.max(0, s.in_s - lie.offset), Math.min(b.dur, s.out_s - lie.offset)];
      if (y - x < least) continue;
      const free = longest([[x, y]], [...used.get(b.asset) ?? [], ...b.held], least);
      if (!free) continue;
      others.push({ asset: b.asset, from_s: round2(free[0]), to_s: round2(free[1]), camera: b.cam, shows: round2(Math.min(1, (free[1] - free[0]) / (to - from))), told_by: lie.by, subject: rangeUri(b.asset, String(round2(free[0])), String(round2(free[1]))), ...(used.has(b.asset) ? { elsewhere_in_film: true } : {}) });
    }
    if (!others.length) continue;
    others.sort((p, q) => q.shows - p.shows || p.asset.localeCompare(q.asset));
    angles.push({ shot: s.shot, ...(s.version ? { version: s.version } : {}), ...(s.at_s === null ? {} : { film_at_s: s.at_s }), ...(s.scene ? { scene: s.scene } : {}), ...(s.inside ? { inside_piece: true } : {}), shown: { asset: s.asset, from_s: round2(s.in_s), to_s: round2(s.out_s), camera: me.cam }, others });
  }
  const named = against.versions; const what = named ? against.said : 'the film';
  const given = angles.slice(0, limit);
  return {
    project, view: 'angles', in_film_means: against.means, clocks: t.clocks, shots: shots.length, ...(against.lacks ? { shots_without_clip: against.lacks } : {}), ...(against.not_known ? { pieces_not_known: against.not_known } : {}), total: angles.length, count: given.length,
    angles: given,
    line: !shots.length ? `There is no shot in ${what} yet.${named ? '' : ` Held against ${against.said}.`}` : [
      `${angles.length} of ${n(shots.length, 'shot')} in ${what} ${angles.length === 1 ? 'is' : 'are'} also shown from another side by ${some || asset ? 'one of the clips asked for' : 'a clip'} that ${named?.length > 1 ? 'they do' : `${what} does`} not have there.`,
      timeless ? `${n(timeless, 'shot')} ${timeless === 1 ? 'is' : 'are'} of a clip that does not say when it was filmed.` : null,
      against.lacks ? `${n(against.lacks, 'more shot')} ${against.lacks === 1 ? 'is' : 'are'} of a clip cut0 does not have.` : null,
      against.not_known ? `${n(against.not_known, 'rendered piece')} ${against.not_known === 1 ? 'does' : 'do'} not say what is inside, so that is not looked for.` : null,
      named ? null : `Held against ${against.said}.`,
    ].filter(Boolean).join(' '),
  };
}

// ---------- the same thing filmed again by one camera ----------

function againIn(t, pictures) {
  if (t.retakes?.pictures !== pictures) t.retakes = { pictures, ...filmedAgain(pictures, t.items) };
  return t.retakes;
}
// The clips that show one thing again, each list in the order it was filmed (what fits a place counts them as one).
export const retakesOf = (store, project, profiles, reader) => againIn(timed(store, project, profiles, reader, true), picturesByClip(store, project)).groups.map((g) => g.takes.map((x) => x.asset));

export function retakesView(store, project, { includeInferred = true, limit = 50 } = {}, reader = OWNER_READER, { fits, some, has, against } = every(store, project, reader)) {
  const profiles = projectClipProfiles(store, project, reader);
  const t = timed(store, project, profiles, reader, includeInferred);
  const pictures = picturesByClip(store, project);
  const { groups, without } = againIn(t, pictures);
  const all = some ? groups.filter((g) => g.takes.some((x) => x.files.some(fits))) : groups;
  const given = all.slice(0, limit).map((g) => {
    const takes = g.takes.map((x) => ({ asset: x.asset, duration_s: x.c.duration_s, in_film: has(x.c), measured: measuresOf(x.c, profiles.faces.get(x.asset)) }));
    return { camera: g.takes[0].cam, day: g.takes[0].day, alike: round3(g.alike), ...(g.usual ? { others_alike: round3(g.usual) } : {}), takes, differs: differences(takes) };
  });
  return { project, view: 'retakes', total: all.length, count: given.length, in_film_means: against.means, retakes: given, line: `${retakesLine(all.length, without, t.items.length)} Held against ${against.said}.` };
}
