// The shape of a cut, read: what was measured of its clips, its songs and its movie, laid along it and given to the two that
// say something of it (film-shape.mjs: how strong it is; film-stretches.mjs: what is new in it), with what an agent said
// it sets up (set-ups.mjs).
//
//   GET /api/board/film-cut/shape?project=<id>[&name=<cut>]       beside the film, for its owner (src/board/film-shape.js)
//   read("cut0://film-shape/<project>[/<cut>]")                   for an agent, less what it may not be told
//
// It is a read of its own and not part of the story of the cut, which is there at once: the first time the whole movie may
// have to be heard for it. That is done ahead, when a cut is sent or found (film-sound.mjs), and what is made of it is kept
// until something new is measured. It is read on a thread of its own (film-shape-worker.mjs), so that cut0 answers others
// meanwhile, and stops often where it is not.
import fs from 'node:fs';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { Refusal, checkProjectId } from './refusal.mjs';
import { formatClock } from './clock.mjs';
import { copyIndexOf } from './copies.mjs';
import { cleanLabel, labelKey, SUBJECT_LABELS } from './footage/common.mjs';
import { median, SHAPE, shapeSteps, soundEnd } from './film-shape.mjs';
import { createFilmSound } from './film-sound.mjs';
import { openGate } from './heavy/gate.mjs';
import { comesBack, nothingNew, notLookedAt, seenTwice, STRETCH, unseenIn } from './film-stretches.mjs';
import { parsePiecesTsv } from './kit/render-part.mjs';
import { timeOfDay } from './local-time.mjs';
import { kept } from './newest.mjs';
import { namesFor, peopleOf } from './people.mjs';
import { inferProjectRoot, readSentFilmTimeline, readSentLedger, resolveSentFilmMediaInRoot, rowsOfPart } from './sent-films.mjs';
import { setUpsIn, setUpsInLog, setUpsLine } from './set-ups.mjs';
import { clipSignals } from './shot-signals.mjs';
import { decodeEmbeddingBufInto } from './visual-search.mjs';
import { isCredits } from './unsaid.mjs';
import { biggestPlayed, projectSongMaps } from './song-maps.mjs';
import { readProjectFormat } from './work-folders/project-format.mjs';
import { listKey } from './work-folders/version-file.mjs';
import { songNames } from './story-plan.mjs';

const OWNER = Object.freeze({ owner: true, seen: () => true, shown: () => true });
const round = (x, n = 1) => (Number.isFinite(x) ? Math.round(x * 10 ** n) / 10 ** n : null);
const mean = (xs) => xs.reduce((a, b) => a + b, 0) / (xs.length || 1);
const at = (s) => formatClock(s, { hours: true, floor: true });
const breathe = () => new Promise((go) => { setImmediate(go); });
// So long at most in one piece, in milliseconds.
const PIECE_MS = 20;
function pieces() { let from = performance.now(); return async () => { if (performance.now() - from > PIECE_MS) { await breathe(); from = performance.now(); } }; }
// A still picture moves as little as this, so that a run of them is the slowest place there is and not an endless one.
const STILL = 0.15;
// Quieter than this in the cut, what is said in a clip is not heard.
const HEARD_DB = -25;
// Two clips filmed within this of each other are of one place.
const PLACE_KM = 1;

// ---------- what is known of each shot ----------

const kmBetween = (a, b) => {
  const rad = Math.PI / 180;
  const x = (b.lon - a.lon) * rad * Math.cos(((a.lat + b.lat) / 2) * rad);
  return Math.hypot(x, (b.lat - a.lat) * rad) * 6371;
};
const PLACE_FACTS = new Set(['place', 'location', 'setting', 'venue', 'landmark']);
const THING_FACTS = new Set(['object', 'prop', 'item', 'thing', 'animal', 'vehicle']);

// The newest of a few measurements of the clips that play: { place: Map, taken: Map, words: Map of a clip to [[from, to]] }.
export async function measuredOf(store, project, clips, pause) {
  const out = { place: new Map(), taken: new Map(), words: new Map() };
  const rows = store.db.prepare("SELECT asset, run, name, in_s, out_s, class, value FROM observations WHERE project = ? AND asset = ? AND name IN ('meta.place', 'meta.taken', 'speech.text') ORDER BY CAST(substr(run, 2) AS INTEGER) DESC, event DESC");
  for (const id of clips) {
    await pause();
    let run = null;
    for (const r of rows.all(project, id)) {
      if (r.name === 'speech.text') {
        // One hearing of a clip, the newest, and never two laid over each other.
        run ??= r.run;
        if (r.run === run && r.class !== 'N' && r.in_s !== null && r.out_s > r.in_s) out.words.set(id, [...(out.words.get(id) ?? []), [r.in_s, r.out_s]]);
      } else {
        const where = r.name === 'meta.place' ? out.place : out.taken;
        if (!where.has(id)) try { where.set(id, JSON.parse(r.value)); } catch { /* not readable: as if not there */ }
      }
    }
  }
  return out;
}

// What was recognised in a stretch of a clip: { known, someone, things }, by the looks at it once a second.
function seenIn(frames, a, b) {
  if (!frames?.length) return { known: false, someone: null, things: null };
  let inside = frames.filter((f) => f.t >= a - 0.05 && f.t <= b + 0.05);
  if (!inside.length) inside = [frames.reduce((best, f) => (Math.abs(f.t - (a + b) / 2) < Math.abs(best.t - (a + b) / 2) ? f : best))];
  const things = {};
  for (const f of inside) for (const item of f.labels ?? []) {
    const [word, sure] = Array.isArray(item) ? [labelKey(String(item[0])), Number(item[1])] : [labelKey(String(item?.label ?? '')), Number(item?.score ?? item?.confidence ?? 1)];
    if (word && sure > 0.1 && !SUBJECT_LABELS.has(word)) things[word] = (things[word] ?? 0) + sure / inside.length;
  }
  return { known: true, someone: inside.some((f) => Number(f.people) > 0 || Number(f.faces) > 0), things };
}
// How much moves in a stretch of a clip, for each second of the shot.
export function movesIn(motion, a, b, long) {
  if (!motion?.values?.length || !motion.times?.length) return null;
  const n = Math.max(1, Math.ceil(long));
  const sum = Array(n).fill(0); const many = Array(n).fill(0);
  let k = lowest(motion.times, a);
  // The first value of a shot is the change from a picture that is not in it.
  for (k += 1; k < motion.times.length && motion.times[k] < b; k++) {
    const i = Math.min(n - 1, Math.floor(((motion.times[k] - a) * long) / (b - a)));
    sum[i] += motion.values[k]; many[i]++;
  }
  const all = many.reduce((x, y) => x + y, 0);
  return all ? sum.map((v, i) => Math.max(STILL, many[i] ? v / many[i] : sum.reduce((x, y) => x + y, 0) / all)) : null;
}
function lowest(xs, x) { let [a, b] = [0, xs.length]; while (a < b) { const m = (a + b) >> 1; if (xs[m] < x) a = m + 1; else b = m; } return a; }

// The pictures of the clips that play as the search by pictures has them: how alike two shots are, or null where that was
// never made ready. usual: how alike two shots of the film far from each other are at the most.
async function picturesOf(store, project, shots, pause) {
  let rows;
  try { rows = store.db.prepare('SELECT asset, t, vec, dim FROM visual_embeddings WHERE project = ? AND asset = ?'); } catch { return null; }
  const of = new Map();
  const decodeRow = (r) => {
    const dim = Number(r.dim);
    if (!r.vec || !(dim > 0)) return null;
    const buf = Buffer.isBuffer(r.vec) ? r.vec : Buffer.from(r.vec.buffer, r.vec.byteOffset, r.vec.byteLength);
    if (buf.length === dim * 4) return new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
    const v = new Float32Array(dim);
    return decodeEmbeddingBufInto(buf, v, 0, dim) ? v : null;
  };
  const vecOf = (s) => {
    if (!of.has(s.clip)) {
      const list = [];
      for (const r of rows.all(project, s.clip)) {
        const v = decodeRow(r);
        if (v) list.push({ t: r.t, v });
      }
      of.set(s.clip, list);
    }
    const all = of.get(s.clip);
    if (!all.length) return null;
    const mid = (s.src_in + s.src_out) / 2;
    const near = all.filter((x) => x.t >= s.src_in - 0.5 && x.t <= s.src_out + 0.5);
    const list = near.length ? near : [all.reduce((best, x) => (Math.abs(x.t - mid) < Math.abs(best.t - mid) ? x : best))];
    const sum = new Float32Array(list[0].v.length);
    for (const { v } of list) for (let i = 0; i < sum.length; i++) sum[i] += v[i];
    const long = Math.hypot(...sum);
    return long ? sum.map((x) => x / long) : null;
  };
  const vecs = new Map();
  for (const s of shots) if (s.kind === 'pic' && s.clip) { await pause(); vecs.set(s.index, vecOf(s)); }
  const known = shots.filter((s) => vecs.get(s.index));
  if (known.length < 8) return null;
  const like = (a, b) => { const [x, y] = [vecs.get(a.index), vecs.get(b.index)]; if (!x || !y) return null; let sum = 0; for (let i = 0; i < x.length; i++) sum += x[i] * y[i]; return sum; };
  const far = [];
  const step = Math.max(1, Math.floor((known.length ** 2) / 20000));
  for (let i = 0, n = 0; i < known.length; i++, await pause()) for (let j = i + 1; j < known.length; j++) if (known[j].in_s - known[i].out_s > STRETCH.CLOSE_S * 2 && (n++) % step === 0) far.push(like(known[i], known[j]));
  far.sort((a, b) => a - b);
  // As two takes of one thing are told apart from two pictures of one day (footage/retakes.mjs).
  const usual = Math.max(0.85, far.length >= 20 ? far[Math.floor(far.length * 0.99)] : 0);
  return (a, b) => (like(a, b) ?? 0) > usual;
}

// The songs of a cut and what is heard in it that was said: from the rows of its lists that have sound.
//   { songs: [{ asset, from_s, to_s, marks, sections, biggest }], talk: [[from_s, to_s]] }
const MARKS = new Set(['drop', 'lift', 'stop']);
function soundOf(tl, lists, idOf, words, maps) {
  const songs = [];
  const talk = [];
  const muted = (r) => r.level_db === 'mute' || (Number.isFinite(r.level_db) && r.level_db < HEARD_DB);
  for (const { part: { start_s: start }, rows } of lists) {
    for (const r of rows) {
      if (!['pic', 'snd'].includes(r.kind) || !(r.rec_out > r.rec_in) || !(r.src_out > r.src_in) || muted(r)) continue;
      const id = idOf(r);
      if (!id) continue;
      const from_s = start + r.rec_in / tl.fps;
      const to_s = start + r.rec_out / tl.fps;
      const speed = (r.src_out - r.src_in) / (to_s - from_s);
      if (r.role === 'music' || (r.kind === 'snd' && maps.has(id))) {
        const last = songs.findLast((s) => s.asset === id);
        // Over the end of a part the song goes on in a row of its own.
        if (last && Math.abs(from_s - last.to_s) < 0.2 && Math.abs(r.src_in - last.src_out) < 0.2) { last.to_s = to_s; last.src_out = r.src_out; } else songs.push({ asset: id, from_s, to_s, src_in: r.src_in, src_out: r.src_out, speed });
      } else for (const [a, b] of words.get(id) ?? []) if (b > r.src_in && a < r.src_out) talk.push([from_s + (Math.max(a, r.src_in) - r.src_in) / speed, from_s + (Math.min(b, r.src_out) - r.src_in) / speed]);
    }
  }
  songs.sort((a, b) => a.from_s - b.from_s);
  talk.sort((a, b) => a[0] - b[0]);
  const said = talk.reduce((all, [a, b]) => { const last = all.at(-1); if (last && a - last[1] < 1) last[1] = Math.max(last[1], b); else all.push([a, b]); return all; }, []);
  // Where a song is at its biggest in this cut. Rows of one song that follow each other are one song, also where it was cut to a length.
  const runs = [];
  for (const s of songs) { const last = runs.findLast((r) => r[0].asset === s.asset); if (last && Math.abs(s.from_s - last.at(-1).to_s) < 0.2) last.push(s); else runs.push([s]); }
  const big = (asset, from_s) => { const x = biggestPlayed(runs.find((r) => r.some((s) => s.asset === asset && s.from_s === from_s)), maps.get(asset)); return x && { from_s: round(x.from_s, 2), to_s: round(x.to_s, 2) }; };
  return {
    talk: said,
    songs: songs.map(({ asset, from_s, to_s, src_in, src_out, speed }) => {
      const m = maps.get(asset);
      const there = (t) => from_s + (t - src_in) / speed;
      const sections = (m?.sections ?? []).filter((x) => x.to_s > src_in + 0.5 && x.from_s < src_out - 0.5)
        .map((x) => ({ from_s: round(Math.max(from_s, there(x.from_s))), to_s: round(Math.min(to_s, there(x.to_s))), level_db: x.level_db ?? null, starts: x.from_s > src_in + 0.5 }));
      // The song changes where a section is clearly louder or quieter than the one before it, and at its marks.
      const steps = sections.flatMap((x, i) => (i && x.starts && Math.abs((x.level_db ?? 0) - (sections[i - 1].level_db ?? 0)) >= 3 ? [{ at_s: x.from_s, what: x.level_db > sections[i - 1].level_db ? 'louder' : 'quieter' }] : []));
      const marks = (m?.hits ?? []).filter((h) => MARKS.has(h.kind) && h.at_s > src_in + 0.5 && h.at_s < src_out - 0.5).map((h) => ({ at_s: round(there(h.at_s)), what: h.kind }));
      return {
        asset, from_s: round(from_s), to_s: round(to_s), sections: sections.map(({ starts, ...x }) => x), marks: [...marks, ...steps.filter((s) => !marks.some((k) => Math.abs(k.at_s - s.at_s) < 2))].sort((a, b) => a.at_s - b.at_s),
        // Where it is at its biggest in this cut, and whether anything is known of that: not of a song nobody has listened to yet.
        known: sections.some((x) => x.level_db !== null), biggest: big(asset, from_s),
        under_talk_s: round(said.reduce((n, [a, b]) => n + Math.max(0, Math.min(b, to_s) - Math.max(a, from_s)), 0)),
      };
    }),
  };
}

// The rows of the lists of a cut, a part each; none where its list is gone.
function listsOf(tl) {
  return tl.parts.map((part) => {
    let rows = [];
    try { rows = rowsOfPart(part, tl); } catch { /* its list is gone: nothing is known of it */ }
    return { part, rows };
  });
}
// What stands over or in place of the shots: { over: [[from_s, to_s]], made: (part, shot) => whether a ready-made piece of
// the kit is shown there }. Over them lie the words and pictures of another row, and all through the credits.
function overOf(tl, lists) {
  const over = [];
  const ready = new Map();
  for (const { part, rows } of lists) {
    if (isCredits(part.name)) over.push([part.start_s, part.end_s]);
    for (const r of rows) if (r.lane && ['pic', 'title'].includes(r.kind) && r.rec_out > r.rec_in) over.push([part.start_s + r.rec_in / tl.fps, part.start_s + r.rec_out / tl.fps]);
    if (!part.list) continue;
    const dir = path.dirname(part.list);
    if (!ready.has(dir)) try { ready.set(dir, parsePiecesTsv(fs.readFileSync(path.join(dir, 'PIECES.tsv'), 'utf8'))); } catch { ready.set(dir, []); }
  }
  const of = new Map(lists.map(({ part }) => [part.name, part.list ? ready.get(path.dirname(part.list)).filter((x) => listKey(x.table.replace(/\.tsv$/i, '')) === listKey(part.name)) : []]));
  return { over, made: (s) => (of.get(s.part) ?? []).some((x) => s.rec_in >= x.from && s.rec_out <= x.to) };
}

// ---------- a cut ----------

// Everything that is measured of a cut. tl: as readSentFilmTimeline gives it with its lists; loud: how loud its movie is
// (film-sound.mjs), or what gives it, null where it has no sound and undefined where it could not be heard; given: the set-ups that stand (set-ups.mjs). An agent is told nothing of a clip the owner holds, and no place or name
// that is the owner's alone.
export async function readShape({ store, project, tl, loud: heard = null, given = null, reader = OWNER }) {
  const pause = pieces();
  // It is heard while the rest is read.
  const hearing = typeof heard === 'function' ? heard() : heard;
  const { canonicalOf } = copyIndexOf(store, project);
  await breathe();
  const best = (id) => (id ? canonicalOf.get(id) ?? id : null);
  const byPath = new Map(tl.shots.filter((s) => s.asset).map((s) => [s.file || s.media, s.asset]));
  const closed = (id) => !reader.owner && !!id && !!store.heldOf(id);
  const pics = tl.shots.map((s) => ({ ...s, clip: best(s.asset) }));
  const clips = [...new Set(pics.map((s) => s.clip).filter(Boolean))];
  await breathe();
  const idOf = soundIds(store, project, tl, byPath, best);
  await pause();
  const lists = listsOf(tl);
  const { over, made } = overOf(tl, lists);
  await breathe();
  // Of a song that the owner holds, in whole or in part, an agent is told that it plays and nothing of what is heard in it.
  const maps = new Map(projectSongMaps(store, project).songs.map((m) => [m.asset, closed(m.asset) ? { asset: m.asset } : m]));
  await breathe();
  const { place, taken, words } = await measuredOf(store, project, new Set([...clips, ...soundClips(lists, idOf)]), pause);
  await breathe();
  const names = new Map();
  const people = new Map();
  const faces = peopleOf(store, project);
  await breathe();
  const called = namesFor(store, project, reader);
  for (const p of faces.seenBy(reader)) if (!p.passing) for (const c of p.clips) if (!c.likely) { people.set(c.asset, [...(people.get(c.asset) ?? []), { id: p.id, ranges: c.ranges }]); names.set(p.id, called.get(p.id)?.name ?? null); }
  const looked = faces.enabled ? faces.looked(reader) : null;
  const facts = new Map();
  for (const f of store.listRangeFacts?.(project, { limit: 10000 }) ?? []) if (f && f.checked !== 'rejected' && !f.superseded_by && f.to_s > f.from_s && (reader.owner || reader.seen(project, f.class))) facts.set(best(f.asset), [...(facts.get(best(f.asset)) ?? []), f]);
  // Places by where the camera was, the first clip of each standing for those within a kilometre of it.
  const spots = [];
  const cells = store.placeNameMap?.(project) ?? new Map();
  const spotOf = (id) => {
    const p = place.get(id);
    if (!Number.isFinite(p?.lat) || !Number.isFinite(p?.lon)) return null;
    let spot = spots.find((x) => kmBetween(x, p) <= PLACE_KM);
    if (!spot) {
      spot = { id: `spot-${spots.length + 1}`, lat: p.lat, lon: p.lon };
      spots.push(spot);
      if (reader.owner) names.set(spot.id, cells.get(`${p.lat.toFixed(1)},${p.lon.toFixed(1)}`)?.name ?? (typeof p.name === 'string' && p.name.trim() ? p.name.trim() : null));
    }
    return spot.id;
  };
  await breathe();
  const shots = [];
  for (const s of pics) { await pause(); shots.push(shotOf(s)); }
  function shotOf(s) {
    const [a, b] = [s.src_in_s ?? 0, s.src_out_s ?? 0];
    const long = s.film_out_s - s.film_in_s;
    const out = { index: s.index, part: s.part, kind: s.kind, in_s: s.film_in_s, out_s: s.film_out_s, clip: s.clip, src_in: a, src_out: b, known: false, still: false, made: made(s), places: [], people: null, someone: null, things: null, light: null, moves: null };
    if (s.kind !== 'pic' || !s.clip || closed(s.clip)) return out;
    const { values } = clipSignals(store.db, project, s.clip);
    const asset = store.getAsset(s.clip);
    const still = out.still = asset?.type === 'image';
    const [from, to] = still ? [0, 1] : [a, b];
    const its = (facts.get(s.clip) ?? []).filter((f) => f.from_s < to && f.to_s > from && typeof (f.label ?? f.value) === 'string');
    Object.assign(out, seenIn(values.get('vision.frames')?.frames, from, to));
    const spot = spotOf(s.clip);
    out.places = [...new Set([...(spot ? [spot] : []), ...its.filter((f) => PLACE_FACTS.has(f.kind)).map((f) => { const id = `said-${labelKey(f.label ?? f.value)}`; names.set(id, f.label ?? f.value); return id; })])];
    for (const f of its) if (THING_FACTS.has(f.kind)) out.things = { ...out.things, [labelKey(f.label ?? f.value)]: 1 };
    out.people = looked?.(s.clip) || people.has(s.clip) ? (people.get(s.clip) ?? []).filter((p) => p.ranges.some(([x, y]) => x < to && y > from)).map((p) => p.id) : null;
    out.light = timeOfDay(taken.get(s.clip)?.time ?? asset?.taken);
    out.moves = still ? STILL : movesIn(values.get('motion.ydif'), a, b, long);
    return out;
  }
  await breathe();
  const { songs, talk } = soundOf(tl, lists, idOf, words, maps);
  const songName = reader.owner ? songNames(store, project) : () => null;
  for (const s of songs) names.set(s.asset, songName(s.asset));
  const loud = await hearing ?? null;
  const { duration_s } = tl;
  const changes = [
    ...songs.map((s) => ({ at_s: s.from_s, what: 'song' })), ...tl.parts.slice(1).map((p) => ({ at_s: p.start_s, what: 'part' })),
    ...shots.slice(1).flatMap((s, i) => (s.light && shots[i].light && s.light !== shots[i].light ? [{ at_s: s.in_s, what: 'time of day' }] : [])),
  ];
  // Where the lists have no shot of a clip that is in cut0.
  const holes = unseenIn({ duration_s, shots }, (s) => s.kind === 'pic' && !!s.clip).filter((x) => x.to_s - x.from_s >= SHAPE.HOLE_S);
  const film = { duration_s, shots, songs, talk, loud, names, changes, over, holes };
  await breathe();
  let shape;
  for (const steps = shapeSteps(film); ;) { const { done, value } = steps.next(); if (done) { shape = value; break; } await pause(); }
  await breathe();
  const dull = nothingNew(film);
  await breathe();
  const alike = await picturesOf(store, project, shots, pause);
  await breathe();
  const twice = seenTwice(film, alike ?? undefined);
  await breathe();
  const back = comesBack(film).filter((b) => reader.owner || b.what !== 'place' || !b.id.startsWith('spot-'));
  return shaped({ project, tl, film, shape, dull, twice, back, placed: placedIn({ store, project, tl, given, best, reader }), given, reader });
}
// What the cut sets up, each where it is in it: what was given with a cut, and what is in the log.
function placedIn({ store, project, tl, given, best, reader }) {
  const own = tl.shots.map((s) => ({ in_s: s.film_in_s, out_s: s.film_out_s, clip: best(s.asset) ?? (s.file || s.media), src_in: s.src_in_s, src_out: s.src_out_s }));
  const placed = setUpsIn(given, own);
  placed.push(...setUpsInLog(store, project, own, { best, seen: (cls) => reader.owner || reader.seen(project, cls) }).filter((x) => !placed.some((y) => y.text === x.text)));
  return placed.sort((a, b) => (a.at_s ?? a.back_s) - (b.at_s ?? b.back_s));
}
// What of the shape is known without measuring anything, for the page to hold its room and to say at once what an agent said
// (film-story.mjs): { duration_s, songs: [{ from_s, to_s }], set_ups, set_ups_given }. null: this cut is too short for one.
export async function shapeSoon({ store, project, tl, films, cut }) {
  const own = tl.shots.filter((s) => s.kind === 'pic' && s.asset);
  if (own.length < SHAPE.LEAST_SHOTS || own.reduce((n, s) => n + s.film_out_s - s.film_in_s, 0) < SHAPE.LEAST_S) return null;
  const { canonicalOf } = copyIndexOf(store, project);
  const best = (id) => (id ? canonicalOf.get(id) ?? id : null);
  const maps = new Map(projectSongMaps(store, project).songs.map((m) => [m.asset, m]));
  await breathe();
  const { songs } = soundOf(tl, listsOf(tl), soundIds(store, project, tl, new Map(tl.shots.filter((s) => s.asset).map((s) => [s.file || s.media, s.asset])), best), new Map(), maps);
  await breathe();
  const given = setUpsFor(store, project, films, tl.name, cut);
  const set_ups = placedIn({ store, project, tl, given, best, reader: OWNER });
  return { duration_s: tl.duration_s, songs: songs.map(({ from_s, to_s }) => ({ from_s, to_s })), set_ups, set_ups_given: given?.name ?? (set_ups.length ? tl.name : null) };
}

// The clip of a row of a list that has a sound: as the pictures of the cut have it, else by its file, else by its name.
function soundIds(store, project, tl, byPath, best) {
  const rows = store.db.prepare('SELECT asset, path FROM asset_paths WHERE project = ?').all(project);
  const known = new Map();
  const put = (k, id) => { const was = known.get(k); known.set(k, was === undefined || was === id ? id : null); };
  for (const r of rows) { const base = r.path.split('/').pop().toLowerCase(); put(base, r.asset); put(base.replace(/\.[^.]+$/, ''), r.asset); }
  const ids = new Set(rows.map((r) => r.asset));
  return (r) => {
    const name = (r.file || r.media || '').split('/').pop().toLowerCase();
    return best(byPath.get(r.file || r.media) ?? known.get(name) ?? known.get(name.replace(/\.[^.]+$/, '')) ?? (ids.has(r.media) ? r.media : null));
  };
}
function soundClips(lists, idOf) {
  const out = new Set();
  for (const { rows } of lists) for (const r of rows) if (r.kind === 'snd') { const id = idOf(r); if (id) out.add(id); }
  return out;
}

// ---------- what is told ----------

// What came back, in words: "the same person", or who; a thing by what it was recognised as.
const THE_SAME = { person: 'the same person', place: 'the same place', clip: 'the same clip', song: 'the same song', thing: 'the same thing' };
const saidOf = (b) => (b.what === 'thing' ? `the same thing (${cleanLabel(b.name).toLowerCase()})` : b.name && b.what !== 'clip' ? b.name : THE_SAME[b.what]);

function shaped({ project, tl, film, shape, dull, twice, back, placed, given }) {
  const { names, songs, talk, shots, duration_s } = film;
  const called = (ids) => ids.map((id) => names.get(id)).filter(Boolean);
  const inside = (list, a, b) => list.reduce((n, [x, y]) => n + Math.max(0, Math.min(b, y) - Math.max(a, x)), 0);
  const levels = shape.measured.loud ? film.loud : null;
  const parts = tl.parts.map(({ name, start_s, end_s }) => {
    const own = shots.filter((s) => s.part === name && s.in_s >= start_s - 0.05 && s.in_s < end_s);
    const long = end_s - start_s;
    const heardIn = levels ? levels.values.slice(Math.floor(start_s / levels.step), Math.ceil(end_s / levels.step)).filter((v) => v > -50) : [];
    const moves = own.map((s) => (Array.isArray(s.moves) ? mean(s.moves) : s.moves)).filter((v) => v > 0);
    const every = shots.map((s) => (Array.isArray(s.moves) ? mean(s.moves) : s.moves)).filter((v) => v > 0);
    const people = [...new Set(own.flatMap((s) => s.people ?? []))];
    return {
      name, from_s: round(start_s), to_s: round(end_s), shots: own.length, shot_s: own.length ? round(median(own.map((s) => s.out_s - s.in_s))) : null,
      db: heardIn.length ? round(mean(heardIn)) : null, moves_times: moves.length && every.length ? round(median(moves) / median(every)) : null,
      talk_share: long > 0 ? round(inside(talk, start_s, end_s) / long, 2) : null,
      people: own.some((s) => s.people) ? people.length : null, people_named: called(people), places: called([...new Set(own.flatMap((s) => s.places))]),
      times_of_day: [...new Set(own.map((s) => s.light).filter(Boolean))],
      songs: songs.filter((x) => x.to_s > start_s + 1 && x.from_s < end_s - 1).map((x) => ({ asset: x.asset, name: names.get(x.asset) ?? null })),
    };
  });
  const stretch = ({ same, ...x }) => ({
    ...x, same: { place: same.places.length === 1, places: called(same.places), nobody: same.nobody, people: same.people === null ? null : same.people.length, people_named: called(same.people ?? []), song: same.song !== null, talk: same.talk },
    twice: twice.close.filter((c) => c.at_s[0] >= x.from_s - 0.1 && c.at_s[1] < x.to_s).length,
  });
  const nothing_new = dull.slice(0, 3).map(stretch).map((x) => ({ ...x, said: sameSaid(x) }));
  const top = shape.highest;
  // The song that plays where the film is at its highest, and where that song is at its biggest in this cut.
  const under = top ? songs.find((s) => s.from_s <= top.at_s && s.to_s > top.at_s) ?? null : null;
  const against = top ? { song: under ? names.get(under.asset) ?? null : null, plays: !!under, known: !!under?.known, biggest: under?.biggest ?? null, apart_s: under?.biggest ? round(top.at_s < under.biggest.from_s ? under.biggest.from_s - top.at_s : top.at_s > under.biggest.to_s ? under.biggest.to_s - top.at_s : 0) : null } : null;
  const pics = shots.filter((s) => s.kind === 'pic');
  const out = {
    project, name: tl.name, duration_s, line: shape.line, step_s: shape.step_s, window_s: shape.window_s, measured: shape.measured, why: shape.why,
    highest: top ? { ...top, said: numbersSaid(top.numbers), against } : null, builds: shape.builds, rests: shape.rests, turns: shape.turns,
    songs: songs.map((s) => ({ ...s, name: names.get(s.asset) ?? null })), talk: talk.map(([a, b]) => [round(a), round(b)]), parts,
    unseen: film.holes.map((x) => ({ from_s: round(x.from_s), to_s: round(x.to_s) })), nothing_new,
    twice: { moments: twice.moments, close: [...twice.close].sort((a, b) => (a.shots[1] - a.shots[0]) - (b.shots[1] - b.shots[0]) || a.at_s[0] - b.at_s[0]).slice(0, STRETCH.CLOSE_MOST), close_in_all: twice.close.length },
    back: back.map((b) => ({ ...b, id: undefined, said: saidOf(b) })).map(({ id, ...b }) => b),
    set_ups: placed, set_ups_given: given?.name ?? (placed.length ? tl.name : null),
    sound_end: soundEnd(film.loud, duration_s),
    known: { shots: pics.length, pictures: pics.filter((s) => s.known).length, movement: pics.filter((s) => s.moves !== null).length, sound: !!film.loud, faces: pics.some((s) => s.people !== null) },
  };
  const { name, ...rest } = out;
  const blind = notLookedAt(film).sort((a, b) => (b.to_s - b.from_s) - (a.to_s - a.from_s))[0];
  return { project, name, said: linesOf({ ...out, cuts_s: pics.map((s) => s.in_s) }, blind && blind.to_s - blind.from_s >= STRETCH.LEAST_S ? blind : null), ...rest };
}

// The three lines an agent is told when it sends a cut, and the first of its read: the longest stretch with nothing new, a
// set-up with no payoff, and the highest place against the song's.
const secondsOf = (s) => `${Math.round(s)} seconds`;
export function sameSaid({ same, shot_s, shots, clips, twice }) {
  const bits = [];
  if (same.place) bits.push(same.places[0] ? `all at ${same.places[0]}` : 'all at one place');
  if (same.nobody) bits.push('nobody in it');
  else if (same.people_named.length && same.people === same.people_named.length) bits.push(`only ${same.people_named.join(' and ')}`);
  else if (same.people !== null) bits.push('nobody new');
  if (shot_s !== null) bits.push(`${shots} shots of about ${Math.round(shot_s) || 1} s${clips < shots ? ` from ${clips} ${clips === 1 ? 'clip' : 'clips'}` : ''}`);
  if (same.song) bits.push('one song that does not change');
  if (twice) bits.push(`${twice} ${twice === 1 ? 'pair' : 'pairs'} of them as good as alike`);
  return bits.join(', ');
}
// blind: the longest stretch of which cut0 has seen nothing, where it is as long as one that would be told.
function linesOf(out, blind) {
  const lines = [];
  const [dull] = out.nothing_new;
  const looked = out.known.pictures;
  // Of a film too short to have a shape, only what somebody said of it.
  const long = out.duration_s >= SHAPE.LEAST_S && out.known.shots >= SHAPE.LEAST_SHOTS;
  if (!long) { /* nothing is measured of it */ } else if (dull) lines.push(`Nothing new for ${secondsOf(dull.long_s)}, from ${at(dull.from_s)} to ${at(dull.to_s)}: ${dull.said}.`);
  else if (looked >= out.known.shots * 0.8) lines.push(`Something new comes at least every ${STRETCH.LEAST_S} seconds${blind ? `, but for ${at(blind.from_s)} to ${at(blind.to_s)}, of which cut0 has seen nothing` : ''}.`);
  else lines.push(`Where nothing new comes cannot be said: cut0 has looked at the pictures of ${looked} of ${out.known.shots} shots.`);
  const set = setUpsLine(out.set_ups, { name: out.name, given: out.set_ups_given, back: out.back });
  if (set) lines.push(set);
  const top = out.highest;
  // Only where it does not go out: a sound that ends as a sound does is nothing to say.
  const stops = out.sound_end ? [`The sound does not go out at the end, it stops: at ${at(out.duration_s)} it is still at ${out.sound_end.db} dB, ${out.sound_end.fell_db ? `${out.sound_end.fell_db} dB under the loudest` : 'as loud as the loudest'} of the 3 seconds before.`] : [];
  if (!long) return [...lines, ...stops];
  if (top) {
    const { biggest, apart_s, plays, known } = top.against;
    const song = !plays ? 'No song plays there.' : !known && !biggest ? 'Where the song there is at its biggest is not known.' : !biggest ? 'The song there has no place that is bigger than the rest of it.' : apart_s === 0 ? `The song is at its biggest there too, from ${bigAt(biggest.from_s, out.cuts_s)}.` : `The song is at its biggest from ${bigAt(biggest.from_s, out.cuts_s)}, ${secondsOf(Math.abs(apart_s))} ${apart_s > 0 ? 'later' : 'earlier'}.`;
    lines.push(`It is at its highest at ${at(top.at_s)}: ${top.said}. ${song}`);
  } else {
    // Where the pictures and the cutting have no one highest place, what the song does is still known.
    const bigs = [...new Set(out.songs.filter((s) => s.biggest).map((s) => s.biggest.from_s))].sort((a, b) => a - b); const more = bigs.length - BIGS_MOST;
    const song = !bigs.length ? '' : bigs.length === 1 ? ` The song is at its biggest from ${bigAt(bigs[0], out.cuts_s)}.` : ` The songs are at their biggest from ${bigs.slice(0, BIGS_MOST).map(tenth).join(', ')}${more > 0 ? ` and ${more} more` : ''}.`;
    lines.push(`${out.why ? `It has no highest place: ${out.why.charAt(0).toLowerCase()}${out.why.slice(1)}` : 'It has no one highest place: two are as high, or what is measured does not agree.'}${song}`);
  }
  return [...lines, ...stops];
}
const BIGS_MOST = 6;
const tenth = (t) => { const r = Math.round(t * 10); return `${at(r / 10)}.${r % 10}`; };
// Where a song gets big, and whether a shot begins there: what an agent that wants to land a picture on it would measure next.
function bigAt(t, cuts) {
  const off = cuts.reduce((best, c) => (Math.abs(c - t) < Math.abs(best) ? c - t : best), Infinity); const by = Math.abs(Math.round(off * 10) / 10);
  return `${tenth(t)}, ${Math.abs(off) < 0.1 ? 'where a shot begins' : by > 1 ? 'inside a shot' : `${by.toFixed(1)} s ${off < 0 ? 'after' : 'before'} a shot begins`}`;
}
export function numbersSaid(n) {
  const times = (x) => (x >= 1.15 ? `${x} times the usual movement` : x <= 0.87 ? `${Math.round(x * 100)}% of the usual movement` : null);
  const db = n.over_mid_db;
  return [`shots of ${n.shot_s} s`, n.moves_times ? times(n.moves_times) : null, Number.isFinite(db) && Math.abs(db) >= 1 ? `${Math.abs(Math.round(db))} dB ${db > 0 ? 'louder' : 'quieter'} than most of it` : null].filter(Boolean).join(', ');
}

// ---------- the reads ----------

// Which set-ups stand for a cut: those given with the newest cut, up to this one, that was sent with any; with the shots
// of that cut, by which they are found in this one. An empty list was given too: it says that there are none.
export function setUpsFor(store, project, films, name, cut) {
  const upTo = films.slice(0, films.findIndex((f) => f.name === name) + 1);
  const film = upTo.findLast((f) => Array.isArray(f.set_ups));
  if (!film) return null;
  const { canonicalOf } = copyIndexOf(store, project);
  return { name: film.name, list: film.set_ups, shots: cut(film.name).shots.map((s) => ({ in_s: s.film_in_s, out_s: s.film_out_s, clip: s.asset ? canonicalOf.get(s.asset) ?? s.asset : s.file || s.media, src_in: s.src_in_s, src_out: s.src_out_s })) };
}

// What changes nothing in a shape is left alone: what was asked, said, run and sent.
const MATTERS = `kind IN ('asset', 'asset-path', 'asset-media', 'asset-hash', 'hold', 'range_fact', 'range_fact_check', 'person_name', 'person_link', 'place_name', 'asset_label', 'setting')
  OR (kind = 'observation' AND (json_extract(payload, '$.name') IN ('vision.frames', 'motion.ydif', 'speech.text', 'meta.place', 'meta.taken', 'copy.of', 'fcp.file') OR json_extract(payload, '$.name') GLOB 'music.*' OR json_extract(payload, '$.name') GLOB 'vision.faces*'))
  OR kind IN ('setup', 'payoff')`;
const shapes = kept('the shape of each cut', () => new Map(),
  (store, project, was, since) => (store.db.prepare(`SELECT 1 FROM events WHERE id > ? AND (project = ? OR project IS NULL OR kind IN ('asset', 'asset-path', 'asset-media', 'asset-hash', 'hold')) AND (${MATTERS}) LIMIT 1`).get(since, project) ? null : was),
  { say: () => null });

// The shape of a cut that was sent, by its name. root: the film's folder.
export async function shapeOfSent({ store, project, root, name, loud, reader }) {
  // On a thread of its own nobody has said yet who reads the names of the parts (scenes.mjs).
  if (reader && !reader.owner) return store.namedBy((p) => reader.seen(p, 'P'), () => shapeOf({ store, project, root, name, loud, reader }));
  return shapeOf({ store, project, root, name, loud, reader });
}
async function shapeOf({ store, project, root, name, loud, reader }) {
  const cuts = new Map();
  const cut = (n) => { if (!cuts.has(n)) cuts.set(n, { ...readSentFilmTimeline(store, project, { name: n, root, lists: true }), name: n }); return cuts.get(n); };
  const tl = cut(name);
  await breathe();
  const { films } = readSentLedger(store, project, { root, reader: OWNER });
  return readShape({ store, project, tl, loud, given: setUpsFor(store, project, films, name, cut), ...(reader ? { reader } : {}) });
}
const READER = new URL('./film-shape-worker.mjs', import.meta.url);
// How long one reading may take beyond the hearing, and how much memory it may have.
const THREAD_MS = 120000;
const THREAD_MB = 1024;
function onThread({ loud, ...job }) {
  return new Promise((resolve, reject) => {
    const w = new Worker(READER, { workerData: job, resourceLimits: { maxOldGenerationSizeMb: THREAD_MB } });
    let timer = null;
    const end = (go, v) => { clearTimeout(timer); w.removeAllListeners(); w.on('error', () => {}); w.terminate(); go(v); };
    w.once('message', (m) => end(resolve, m.shape));
    w.once('error', (e) => end(reject, e));
    w.once('exit', (code) => end(reject, new Error(`the reading of a shape ended with ${code}`)));
    Promise.resolve(loud()).then((v) => { w.postMessage({ loud: v }); timer = setTimeout(() => end(reject, new Error('the reading of a shape took too long')), THREAD_MS); });
  });
}

export function createFilmShape({ store, filmCut, dataDir = null, heavy = openGate, log = () => {} }) {
  const sound = createFilmSound({ dataDir, heavy, log });
  const soundCut = (root, film, movie, small, long_s) => ({ movie, small, long_s, dir: film.dir ? path.resolve(root, film.dir) : null });
  async function shapeFor(project, name, reader = OWNER) {
    checkProjectId(project, 'project');
    store.needProject(project);
    const from = filmCut.reader(project);
    await breathe();
    const film = from.films.find((f) => f.name === (name || from.current));
    if (!film) {
      if (!from.films.length && !name) return { project, name: null };
      throw new Refusal({ field: 'name', fix: 'name is a cut this film was sent as.' }, 404);
    }
    const of = shapes(store, project);
    const file = from.file(film.name);
    let mark = '';
    try { const st = file && fs.statSync(file); mark = st ? `${st.size}:${st.mtimeMs}` : ''; } catch { /* the movie is gone: without its sound */ }
    const key = [film.date, from.current, from.films.length, mark, JSON.stringify(from.films.map((f) => f.set_ups ?? null))].join('\u0000');
    const who = reader.owner ? '' : JSON.stringify([reader.seen(project, 'P'), reader.seen(project, 'D')]);
    const where = `${film.name}\u0000${who}`;
    let was = of.get(where);
    if (was?.key !== key) {
      was = { key };
      of.set(where, was);
      const made = was;
      // What could not be heard now is asked for again the next time.
      const loud = () => (file ? sound.hear(soundCut(from.root, film, file, from.phone(film.name), from.cut(film.name).duration_s), { now: true }).then((v) => { if (v === undefined) made.unheard = true; return v; }) : null);
      const job = { project, root: from.root, name: film.name };
      was.shape = dataDir
        ? heavy.answer({ kind: 'the shape of a cut' }, () => onThread({ ...job, file: path.join(dataDir, 'cut0.db'), sees: reader.owner ? null : ['P', 'D', 'N'].filter((cls) => reader.seen(project, cls)), loud }))
        : shapeOfSent({ ...job, store, loud, reader });
      const forget = () => { if (of.get(where) === made) of.delete(where); };
      was.shape.then(() => { if (made.unheard) forget(); }, forget);
    }
    return was.shape;
  }
  // The newest cut of each film is heard before anybody opens it.
  let turn = null;
  async function hearNewest() {
    for (const { id } of store.listProjects()) {
      await breathe();
      try {
        const root = inferProjectRoot(store, id);
        const { films, current } = root ? readSentLedger(store, id, { root, reader: OWNER }) : { films: [] };
        const film = films.find((f) => f.name === current);
        if (!film) continue;
        const format = readProjectFormat(root, store, id);
        const [movie, small] = [true, false].map((clean) => resolveSentFilmMediaInRoot(root, film, format, { clean })?.path ?? null);
        if (!movie || sound.known({ movie, dir: path.resolve(root, film.dir ?? '.') }) !== undefined) continue;
        await sound.hear(soundCut(root, film, movie, small, readSentFilmTimeline(store, id, { name: film.name, root }).duration_s));
      } catch (e) { log(`the newest cut of ${id} could not be listened to: ${String(e?.message ?? e).split('\n')[0].slice(0, 200)}`); }
    }
  }
  return {
    ahead(ms = 2000) { if (!turn) { turn = setTimeout(() => { turn = null; hearNewest(); }, ms); turn.unref?.(); } },
    close() { clearTimeout(turn); sound.close(); },
    route: (p, q) => (p === '/api/board/film-cut/shape' ? shapeFor(q.get('project'), q.get('name') || null) : undefined),
    // How loud a cut is along its length, for who measures at single seconds of it (song-changes.mjs): { loud, begins(spans): where sounds begin in
    // some of its seconds }, or { why } where that is not known.
    async loud(project, name) {
      const from = filmCut.reader(project); const film = from.films.find((f) => f.name === name); const file = film ? from.file(name) : null; if (!file) return { why: 'cut0 finds no finished film of it' };
      const cut = soundCut(from.root, film, file, from.phone(name), from.cut(name).duration_s); const loud = await sound.hear(cut, { now: true }); return loud ? { loud, begins: (spans) => sound.begins(cut, spans) } : { why: loud === null ? 'the film has no sound' : 'the film could not be listened to' };
    },
    // For an agent: the same less the line that is drawn, which is for the eye.
    async read(project, name, reader) {
      const { line, ...shape } = await shapeFor(project, name, reader);
      return shape;
    },
  };
}

// The lines an agent is told when it has sent a cut (kit/preview.mjs); with no cut0 to ask, only of what it sets up. Never a
// reason to stop: it says nothing when it cannot.
export async function shapeSaid({ store, project, root, name, loud, given }) {
  if (!store || !project) return given ? [] : [setUpsLine([], { name, given: null })];
  try {
    return (await shapeOfSent({ store, project, root, name, loud, reader: { owner: false, seen: (_, cls) => cls === 'D', shown: () => true } })).said;
  } catch { return []; }
}
