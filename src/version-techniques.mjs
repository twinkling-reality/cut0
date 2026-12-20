// The editing techniques of a version of the film, found by cut0 itself (techniques.mjs): gathers what
// is known of the version and hands it to the rules. A version followed from a work folder plays what
// its file gives, which says nothing of songs. Where its sound lies is known when the file says it
// (sound_in, sound_out), or when it names a Final Cut project that holds the very same shots
// (heardIn); else nothing is said of it.
import { copyIndexOf } from './copies.mjs';
import { createCheckHelpers } from './continuity/context.mjs';
import { rateFor } from './frame-rate.mjs';
import { Refusal } from './refusal.mjs';
import { FILM } from './scenes.mjs';
import { round6 } from './records.mjs';
import { kindsOf } from './preview-plan.mjs';
import { loadShotSignals } from './shot-signals.mjs';
import { findTechniques, looksFor, sheetOf, sheetOfFile } from './techniques.mjs';
import { resolveRef } from './timeline-expand.mjs';
import { seconds } from './time.mjs';
import { previewId } from './work-folders/settings.mjs';
import { versionShotsOf } from './version-shots.mjs';

// Copies of one clip are the same shot: clipOf names the one that stands for them all, copiesOf gives
// those of them a version uses.
function copiesFor(store, project, ids, copies = copyIndexOf(store, project)) {
  const clipOf = (id) => copies.canonicalOf.get(id) ?? id;
  const alike = new Map();
  for (const id of ids) { const k = clipOf(id); if (!alike.has(k)) alike.set(k, []); alike.get(k).push(id); }
  return { clipOf, copiesOf: (id) => alike.get(id) ?? [id] };
}
// Whether a scene holds the start of the film.
function startsTheFilm(film, scene) {
  for (let n = film?.nodes?.get(FILM), i = 0; n && i < 50; n = n.children?.[0], i++) if (n.id === scene) return true;
  return false;
}

// tl: what the version plays, as timeline-expand.mjs gives it; active: its shots in film order, whose
// numbers the answer goes by; parts: [{ at, end, version, pinned }], the parts it is made of and the version
// that plays in each, pinned when its file went on after the owner picked it, for a read of more than one.
export function techniquesIn({ store, project, ctx, film, ref, scene = null, tl, active, sigMap = null, copies, fps, parts = null }) {
  const ids = new Set(active.map((it) => it.asset ?? it.libAsset).filter(Boolean));
  const { clipOf, copiesOf } = copiesFor(store, project, ids, copies);
  const signals = sigMap ?? loadShotSignals(store.db, project, ids);
  const list = parts ?? [{ at: 0, end: tl.duration.toNumber(), ...(/^b\d+$/.test(ref) ? { version: ref } : { version: film.nodes.get(scene)?.pick?.version?.branch ?? null, pinned: film.nodes.get(scene)?.pick?.pinned ?? null }) }];
  const sheet = sheetOf({
    ctx, helpers: createCheckHelpers(store, project, ctx, ctx.reader), tl, active, clipOf, sigs: looksFor(ctx, signals, copiesOf), fps, edges: list.slice(1).map((x) => x.at),
    opening: startsTheFilm(film, ref === FILM || (/^x\d+$/.test(ref) && !scene) ? FILM : scene),
  });
  // What a version file says of its shots is more than the ranges cut0 plays for it.
  sheet.deaf = [];
  // More than one part read as one: where they meet is not known here, so nothing is known of the sound.
  if (!parts && film.nodes.get(ref)?.children?.length && !film.nodes.get(ref).pick) sheet.deaf.push({ at: 0, end: tl.duration.toNumber() });
  const heard = [];
  for (const part of list) {
    const v = part.pinned ? versionShotsOf(store).stateOf(part.pinned) : part.version ? fileOf(store, part.version) : null;
    if (!v) continue;
    sheet.deaf.push({ at: part.at, end: part.end });
    const here = sheet.shots.filter((x) => x.at >= part.at - sheet.frame / 2 && x.end <= part.end + sheet.frame / 2);
    const own = fileSheet({ store, ctx, film, v, signals });
    const fits = own.shots.length === here.length && own.shots.every((x, i) => Math.abs(x.at + part.at - here[i].at) < sheet.frame);
    // Places that do not fit what plays: which shot is which is not known.
    here.forEach((x, i) => Object.assign(x, fits ? { ...own.shots[i], n: x.n, at: x.at, end: x.end } : { mixed: true }));
    if (!fits) continue;
    for (const k of ['joins', 'titles']) sheet[k].push(...own[k].map((x) => ({ ...x, at: x.at + part.at, end: x.end + part.at })));
    for (const h of [{ read: findTechniques(own), first: 0 }, heardIn({ store, ctx, film, v, own })]) heard.push([h, here.map((x) => x.n), part.at]);
  }
  const read = findTechniques(sheet);
  for (const x of heard) withHeard(read, ...x);
  return read;
}

// What is heard at the cuts of a followed version, from the Final Cut project its file names: only when
// that project holds the very same shots now, as many, each the same clip from the same frame and at
// the same place. A project that went on since is another cut, and says nothing of this one.
const HEARD = ['j-cut', 'l-cut'];
function heardIn({ store, ctx, film, v, own }) {
  if (!v.fcp?.sequence || !own.shots.length) return null;
  let tl;
  try { tl = resolveRef(ctx, film, v.fcp.sequence, 'version'); } catch (e) { if (e instanceof Refusal) return null; throw e; }
  const active = tl.items.filter((it) => it.enabled !== false && it.kind !== 'transition' && it.kind !== 'gap').sort((a, b) => a.at.cmp(b.at) || a.end.cmp(b.end));
  if (active.length !== own.shots.length) return null;
  const { clipOf } = copiesFor(store, v.project, new Set(active.map((it) => it.asset ?? it.libAsset).filter(Boolean)));
  const sheet = sheetOf({ ctx, helpers: createCheckHelpers(store, v.project, ctx, ctx.reader), tl, active, clipOf, sigs: () => null, fps: rateFor(store, v.project, tl.rate).fps });
  const first = sheet.shots[0].at;
  const near = (a, b) => typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) < sheet.frame;
  if (!sheet.shots.every((x, i) => { const y = own.shots[i]; return x.clip && near(x.at - first, y.at) && near(x.end - first, y.end) && (y.under || (x.clip === y.clip && near(x.in, y.in))); })) return null;
  // Under a rendered piece of the version another sound plays than the project's.
  sheet.shots = sheet.shots.map((x, i) => (own.shots[i].under ? { ...x, clip: null, mixed: true } : x));
  return { read: findTechniques(sheet), first };
}
// Whether it is known, at any cut of a version, when its sound comes in or ends.
export const knowsSound = (read) => read.found.some((x) => HEARD.includes(x.concept)) || [...read.settled.values()].some((m) => HEARD.some((c) => m.has(c)));
// Puts it into what was found in the version, where nothing is known there yet: numbers are those of its
// shots there, at where it starts.
function withHeard(read, heard, numbers, at) {
  if (!heard) return;
  const known = new Set([...read.found.map((x) => `${x.shot} ${x.concept}`), ...[...read.settled].flatMap(([n, m]) => [...m.keys()].map((c) => `${n} ${c}`))]);
  const moved = (t) => Math.round((t - heard.first + at) * 1000) / 1000;
  for (const x of heard.read.found) {
    if (!HEARD.includes(x.concept) || known.has(`${numbers[x.shot - 1]} ${x.concept}`)) continue;
    const { at_frame: _f, ...rest } = x;
    read.found.push({ ...rest, shot: numbers[x.shot - 1], at_s: moved(x.at_s), ...(read.fps ? { at_frame: Math.round(moved(x.at_s) * read.fps) } : {}), ...Object.fromEntries(['cut_s', 'to_s'].filter((k) => x[k] !== undefined).map((k) => [k, moved(x[k])])) });
  }
  for (const [shot, map] of heard.read.settled) {
    for (const c of HEARD) {
      const n = numbers[shot - 1];
      if (!map.has(c) || known.has(`${n} ${c}`)) continue;
      if (!read.settled.has(n)) read.settled.set(n, new Map());
      read.settled.get(n).set(c, map.get(c));
    }
  }
  read.found.sort((x, y) => (x.cut_s ?? x.at_s) - (y.cut_s ?? y.at_s));
}

// The newest state of the file a version is followed from, or null.
export function fileOf(store, branch) {
  const plays = versionShotsOf(store);
  plays.sync();
  for (const v of plays.versions.values()) if (v.branch === branch) return v;
  return null;
}
// The field a J-cut or an L-cut at the start of a shot hangs on in a version's file, and the shot it
// belongs on, when the file leaves it out; null when it gives it, or the version has no file.
export function soundLeftOut(store, version, shot, concept) {
  const [field, on] = concept === 'j-cut' ? ['sound_in', shot] : concept === 'l-cut' ? ['sound_out', shot - 1] : [];
  const s = field && /^b\d+$/.test(version) ? fileOf(store, version)?.shots?.[on - 1] : null;
  return s && s[field] === undefined ? { field, shot: on } : null;
}
// How far a followed version's movie is behind its first shot: what plays at second s of the movie is at
// s minus this in the version. The movie begins preview_from_s into the part, the first shot where rec
// puts it; null when that is not known.
const aheadOf = (v, place) => (place.placed ? place.first / place.fps - (v.preview_from_s ?? 0) : v.preview_from_s ? null : 0);
// For a preview that played, by its id: 0 for every one cut0 makes itself, which begins with the first shot.
export function movieAhead(store, version, preview) {
  const v = preview && /^b\d+$/.test(version) ? fileOf(store, version) : null;
  return v && previewId(v.id) === preview ? aheadOf(v, versionShotsOf(store).placeOf(v.project, v.shots, v.fps ?? null, v.fcp?.sequence ?? null)) : 0;
}

// Where each shot of a version file plays, in seconds from the version's first shot: by its rec frames
// (place.placed, version-shots.mjs), or one after the other by in and out. Without rec, film times run
// until a shot has no length in the file: from there none is given, rather than a wrong one. stop is
// that shot's number.
export function filmTimes(list, place) {
  if (place.placed) return { times: list.map((s) => s.rec.map((x) => round6((x - place.first) / place.fps))), length: round6((place.last - place.first) / place.fps), stop: null };
  let at = 0;
  let stop = null;
  const times = list.map((s, i) => {
    const from = at === null ? null : round6(at);
    if (at !== null && typeof s.in === 'number' && typeof s.out === 'number') at += s.out - s.in;
    else if (at !== null) { at = null; stop = i + 1; }
    return [from, at === null ? null : round6(at)];
  });
  return { times, length: at === null ? null : round6(at), stop };
}

// v: the newest state of a version file (version-shots.mjs). movieFps: the rate of its movie, for a
// file that gives none.
export function techniquesInFile(o) {
  const own = fileSheet(o);
  const read = findTechniques(own);
  withHeard(read, heardIn({ ...o, own }), own.shots.map((x) => x.n), 0);
  return read;
}
function fileSheet({ store, ctx, film, v, signals = null, movieFps = null }) {
  const plays = versionShotsOf(store);
  const list = plays.matched(v);
  const place = plays.placeOf(v.project, v.shots, v.fps ?? null, v.fcp?.sequence ?? null);
  const { times } = filmTimes(list, place);
  const ids = new Set(list.map((s) => s.asset).filter(Boolean));
  const { clipOf, copiesOf } = copiesFor(store, v.project, ids);
  const takenAt = store.db.prepare("SELECT value FROM observations WHERE project = ? AND asset = ? AND name = 'meta.taken' ORDER BY event DESC LIMIT 1");
  const takenOf = (id) => {
    let t = null;
    try { t = JSON.parse(takenAt.get(v.project, id)?.value ?? 'null')?.time ?? null; } catch { /* one that cannot be read says nothing */ }
    const ms = Date.parse(t ?? ctx.assetOf(id)?.taken ?? '');
    return Number.isFinite(ms) ? ms / 1000 : null;
  };
  // The titles and the rendered pieces are timed in the version's movie. Where that is not known, a piece
  // may lie over any shot.
  const ahead = aheadOf(v, place);
  return sheetOfFile({
    shots: list.map((s, i) => ({
      index: i + 1, film_in_s: times[i][0], film_out_s: times[i][1], missing: !s.asset || !!s.unusable, clip: s.asset ? clipOf(s.asset) : null, asset: s.asset ?? null,
      source_in_s: typeof s.in === 'number' ? s.in : null, source_out_s: typeof s.out === 'number' ? s.out : null,
      speed: s.speed ?? null, scale: s.scale ?? null, reframe: s.reframe ?? null, transition_out: s.transition_out ?? null,
      sound_in_s: s.sound_in ?? null, sound_out_s: s.sound_out ?? null,
    })),
    fps: place.placed ? place.fps : movieFps, titles: v.titles && ahead !== null ? v.titles.map((t) => ({ from_s: t.from_s - ahead, to_s: t.to_s - ahead })) : null,
    pieces: (v.pieces ?? []).map((p) => (ahead === null ? { from_s: -Infinity, to_s: Infinity } : { from_s: p.from_s - ahead, to_s: p.to_s - ahead })),
    look: looksFor(ctx, signals ?? loadShotSignals(store.db, v.project, ids), copiesOf), takenOf,
    soundIn: (id) => kindsOf(ctx.assetOf(id)).sound, loudOf: (id) => ctx.getLoudness(id),
    stillOf: (id) => kindsOf(ctx.assetOf(id)).still, heldOf: (s) => !ctx.reader.owner && ctx.isAssetRangeHeld(s.asset, ...[s.source_in_s, s.source_out_s].map((x) => (x === null ? null : seconds(x)))), opening: !!v.scene && startsTheFilm(film, v.scene),
  });
}
