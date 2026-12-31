// What is known of every clip of a film second by second, made small, for the question what fits a place (fits.mjs):
// how the picture moves, where a face stands and how large, how light it is, how loud, what is seen, when it was filmed
// and how alike its pictures are to others. Nothing is measured here: it is what the reading of the footage found
// (vision.frames, motion.ydif, loudness.momentary, visual_embeddings) and what the library says of a clip
// (footage/profile-cache.mjs), laid side by side so that a thousand clips are gone through in a moment.
import path from 'node:path';
import { cameraWay } from './camera-way.mjs';
import { SHOTS, shotLimits } from './clip-cuts.mjs';
import { readClip } from './clip-seconds.mjs';
import { seenByClip } from './happenings.mjs';
import { copyIndexOf } from './copies.mjs';
import { damagedIn, wholly } from './damaged.mjs';
import { overlaps } from './holds.mjs';
import { labelKey, safeJson } from './footage/common.mjs';
import { projectClipProfiles } from './footage/profile-cache.mjs';
import { retakesOf, timesOf } from './footage/together.mjs';
import { rankMoments } from './moments.mjs';
import { at30 } from './motion-rate.mjs';
import { kept } from './newest.mjs';
import { createProjectContext } from './timeline-expand.mjs';
import { picturesByClip } from './visual-search.mjs';

const NAMES = ['vision.frames', 'motion.ydif', 'loudness.momentary', SHOTS];
const SURE = 0.3;
const MOST_LABELS = 12;
const num = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : NaN);

// ---------- one clip, second by second ----------

// Where one looks in a picture: at the largest face, else at the largest person, else at what stands out.
function lookedAt(f) {
  const boxes = (list) => (list ?? []).map((b) => (Array.isArray(b) ? b : b?.box)).filter((b) => Array.isArray(b) && b.length >= 4 && b.every(Number.isFinite));
  const largest = (list) => list.sort((a, b) => b[2] * b[3] - a[2] * a[3])[0] ?? null;
  const face = largest(boxes(f.face_boxes));
  const human = largest(boxes(f.human_boxes));
  const at = face ?? human ?? (Array.isArray(f.saliency) && f.saliency.length >= 4 ? f.saliency : null);
  const way = face ? num((f.face_boxes ?? []).find((b) => (Array.isArray(b) ? b : b?.box) === face)?.yaw) : NaN;
  return { x: at ? at[0] + at[2] / 2 : NaN, y: at ? at[1] + at[3] / 2 : NaN, face: face ? face[3] : 0, human: human ? human[3] : 0, way };
}
function secondsOf(frames) {
  const list = (Array.isArray(frames) ? frames : []).filter((f) => Number.isFinite(Number(f?.t)) && f.t >= 0).sort((a, b) => a.t - b.t);
  if (!list.length) return null;
  const row = () => new Float32Array(list.length).fill(NaN);
  const s = { n: list.length, t: Float64Array.from(list, (f) => f.t), dx: row(), dy: row(), grow: row(), x: row(), y: row(), face: row(), human: row(), way: row(), many: row(), aes: row(), luma: row(), warm: row(), sat: row(), sharp: row(), plain: row(), change: row(), labels: [] };
  list.forEach((f, i) => {
    const way = cameraWay(f);
    s.dx[i] = way.x; s.dy[i] = way.y; s.grow[i] = way.grow;
    const at = lookedAt(f);
    s.x[i] = at.x; s.y[i] = at.y; s.face[i] = at.face; s.human[i] = at.human; s.way[i] = at.way;
    s.many[i] = Math.max(Number(f.people) || 0, Number(f.faces) || 0);
    s.aes[i] = num(f.aesthetics);
    s.plain[i] = f.utility === true ? 1 : 0;
    s.change[i] = num(f.change);
    if (f.quality) { s.luma[i] = num(f.quality.luma_mean); s.warm[i] = num(f.quality.warmth); s.sat[i] = num(f.quality.saturation); s.sharp[i] = num(f.quality.sharpness); }
    const seen = new Map();
    for (const l of f.labels ?? []) {
      const [name, sure] = Array.isArray(l) ? l : [l?.label, l?.score ?? l?.confidence];
      if (typeof name !== 'string' || !(Number(sure) >= SURE)) continue;
      const word = labelKey(name.trim().toLowerCase().replace(/\s+/g, '_'));
      if (!seen.has(word) && seen.size < MOST_LABELS) seen.set(word, Number(sure));
    }
    s.labels.push([...seen]);
  });
  return s;
}
// A series of many values a second, as one value for each second of the clip.
function perSecond(times, values, pick, from = 0) {
  const sum = []; const many = [];
  for (let i = from; i < values.length; i++) {
    const v = Number(values[i]); const t = times(i);
    if (!Number.isFinite(v) || !(t >= 0)) continue;
    const k = Math.floor(t);
    sum[k] = pick(sum[k], v); many[k] = (many[k] ?? 0) + 1;
  }
  return sum.length ? Float32Array.from(sum, (v, k) => (v === undefined ? NaN : v / (pick === add ? many[k] : 1))) : null;
}
const add = (a = 0, b) => a + b;
const most = (a = -Infinity, b) => Math.max(a, b);

function measuredOf(rows) {
  const by = new Map();
  for (const r of rows) if (!by.has(r.name)) { const v = safeJson(r.value); if (v) by.set(r.name, { v, class: r.class }); }
  const seen = by.get('vision.frames'); const moved = by.get('motion.ydif')?.v; const loud = by.get('loudness.momentary')?.v; const shots = by.get(SHOTS)?.v; const rate = at30(moved?.times);
  return {
    class: seen?.class ?? 'D',
    s: secondsOf(seen?.v?.frames),
    moves: moved?.values?.length ? perSecond((i) => Number(moved.times?.[i]), moved.values.map((v) => v * rate), add, 1) : null,
    loud: loud?.values?.length && loud.step > 0 ? perSecond((i) => (Number(loud.t0) || 0) + i * loud.step - 0.2, loud.values.map((v) => (v > -119 ? v : NaN)), most) : null,
    limits: Array.isArray(shots?.changes) ? shotLimits(shots) : [],
  };
}
const SELECT = `SELECT name, class, value FROM observations WHERE project = ? AND asset = ? AND name IN (${NAMES.map(() => '?').join(', ')}) ORDER BY CAST(substr(run, 2) AS INTEGER) DESC, event DESC`;
const readAll = (db, project, ids, into) => { const q = db.prepare(SELECT); for (const id of ids) into.set(id, measuredOf(q.iterate(project, id, ...NAMES))); return into; };
const LIKE = NAMES.map((n) => `'${n}'`).join(', ');
// Of each clip what was measured last, kept from one question to the next and read again where something new was found.
const measured = kept('what fits: the seconds of each clip',
  ({ db }, project) => readAll(db, project, db.prepare(`SELECT DISTINCT asset FROM observations WHERE project = ? AND name IN (${LIKE}) AND asset IS NOT NULL`).all(project).map((r) => r.asset), new Map()),
  ({ db }, project, was, since) => {
    const news = db.prepare(`SELECT DISTINCT about_asset AS asset FROM events WHERE id > ? AND kind = 'observation' AND project = ? AND json_extract(payload, '$.name') IN (${LIKE}) AND about_asset IS NOT NULL`).all(since, project);
    return news.length ? readAll(db, project, news.map((r) => r.asset), new Map(was)) : was;
  }, { say: (m) => [...m].map(([id, x]) => [id, x.s?.n ?? 0, x.moves?.length ?? 0, x.loud?.length ?? 0, x.limits.length]).sort((a, b) => (a[0] < b[0] ? -1 : 1)) });

// What was measured of a clip less the seconds of it that are held back, for whoever they are held from (holds.mjs): not what
// is seen there, not how it moves or how loud it is, and no picture of it.
function lessHeld(x, held) {
  if (!x || !held.length) return x;
  const out = (a, b) => overlaps(a, b, held);
  const seconds = (v) => v && v.map((y, k) => (out(k, k + 1) ? NaN : y));
  let s = null;
  if (x.s) {
    const at = [...x.s.t.keys()].filter((i) => !out(x.s.t[i], x.s.t[i] + 1e-6));
    if (at.length) s = Object.fromEntries(Object.entries(x.s).map(([k, v]) => [k, k === 'n' ? at.length : k === 'labels' ? at.map((i) => v[i]) : v.constructor.from(at, (i) => v[i])]));
  }
  return { ...x, s, moves: seconds(x.moves), loud: seconds(x.loud), limits: x.limits.filter(([a, b]) => !out(a - 1e-6, b + 1e-6)) };
}

// ---------- all clips ----------

const spans = (facts, kind, ok = () => true) => facts.filter((f) => f.kind === kind && ok(f)).map((f) => [f.from_s, f.to_s]);
const dot = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };
export { dot };
function unit(v) { const g = Math.sqrt(dot(v, v)); if (!(g > 1e-9)) return null; for (let i = 0; i < v.length; i++) v[i] /= g; return v; }

// The words of a text that say something, without their endings.
const EMPTY = new Set('the and with from this that there into over near while view shot video camera seen appears one some two are was were has have for his her their its who which under behind front side frame scene visible background foreground looking standing wearing person people man woman men women'.split(' '));
export function wordsOf(text) {
  const out = new Set();
  for (const w of String(text ?? '').toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []) {
    if (EMPTY.has(w)) continue;
    out.add(w.length > 5 && w.endsWith('ing') ? w.slice(0, -3) : w.length > 4 && w.endsWith('ed') ? w.slice(0, -2) : w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w);
  }
  return out;
}

// When a photo was taken, by its own word: the settled clocks (footage/together.mjs) are of clips alone.
const takenAt = (c) => (c.asset.type === 'image' && /\dT\d/.test(c.taken_time ?? '') ? Date.parse(c.taken_time) / 1000 : null);

// What the name of a file says of when it was filmed: the day and second in it, and the number its camera gave it, which goes
// up from file to file. Only two files of one folder, named alike, have numbers that can be held beside each other.
export function namedOf(file) {
  const name = path.basename(String(file ?? '')).replace(/\.[^.]*$/, '');
  if (!name) return null;
  let [day, second] = [null, null];
  const d = /(?<!\d)((?:19|20)\d\d)([-_.]?)([01]\d)\2([0-3]\d)(?:[-_ .T]*([0-2]\d)[-_.]?([0-5]\d)[-_.]?([0-5]\d)(?!\d))?/.exec(name);
  if (d) {
    const at = Date.UTC(Number(d[1]), Number(d[3]) - 1, Number(d[4])) / 1000;
    if (new Date(at * 1000).getUTCDate() === Number(d[4])) { day = at / 86400; if (d[5] !== undefined && Number(d[5]) < 24) second = at + Number(d[5]) * 3600 + Number(d[6]) * 60 + Number(d[7]); }
  }
  const left = day === null ? name : name.slice(0, d.index) + '#' + name.slice(d.index + d[0].length);
  const n = /^(.*?)(?<!\d)(\d{1,8})(\D*)$/.exec(left);
  return day === null && !n ? null : { day, second, series: n ? `${path.dirname(file)}/${n[1]}#${n[3]}` : null, n: n ? Number(n[2]) : null };
}

// What footageOf reads, one thing after the other, each kept by who made it, with a turn for everybody else in between: on a
// large film together they take seconds, the first time.
export async function readFootage(store, project, reader) {
  const turn = () => new Promise((ok) => { setImmediate(ok); });
  const profiles = projectClipProfiles(store, project, reader);
  if (made.has(profiles)) return footageOf(store, project, reader);
  await turn();
  for (const read of [() => measured(store, project), () => picturesByClip(store, project), () => rankMoments(store, project, { sort: 'time', limit: Infinity }, reader), () => timesOf(store, project, profiles, reader, true), () => retakesOf(store, project, profiles, reader), () => seenByClip(store, project, reader)]) { read(); await turn(); }
  return footageOf(store, project, reader);
}

// All that was written of what is seen in the clips, as one text: by this it is known whether a word of it is new.
const texts = new WeakMap();
const written = (seen) => { if (!texts.has(seen)) texts.set(seen, JSON.stringify([...seen].map(([id, x]) => [id, x.what, x.at_s, x.by, x.parts.map((p) => [p.from_s, p.to_s, p.what, p.by])]))); return texts.get(seen); };
const made = new WeakMap();
// { clips: Map of a clip to all of the above, best: which file stands for a clip, dim, usual, idf }. Made once for what
// was measured, what was written of what is seen, and who asks; what is new of the film's story does not change it.
export function footageOf(store, project, reader) {
  const profiles = projectClipProfiles(store, project, reader);
  const seconds = measured(store, project);
  const pictures = picturesByClip(store, project);
  const seen = seenByClip(store, project, reader);
  const was = made.get(profiles);
  if (was && was.seconds === seconds && was.pictures === pictures && written(was.seen) === written(seen)) return was.out;

  const { canonicalOf, siblingsOf } = copyIndexOf(store, project);
  const best = (id) => canonicalOf.get(id) ?? id;
  const ctx = createProjectContext(store, project, reader);
  const times = timesOf(store, project, profiles, reader, true);
  const strong = new Map();
  for (const m of rankMoments(store, project, { sort: 'time', limit: Infinity }, reader).moments) {
    const id = best(m.asset);
    if (!strong.has(id)) strong.set(id, []);
    strong.get(id).push([m.in_s, m.out_s, m.score, m.peak_s ?? (m.in_s + m.out_s) / 2]);
  }

  // A clip is a file of its own: what is known from a Final Cut library alone nobody can look at, or use from here.
  const paths = new Map();
  for (const r of store.db.prepare("SELECT asset, path FROM asset_paths WHERE project = ? AND path NOT LIKE 'fcp://%' ORDER BY event").all(project)) if (!paths.has(r.asset)) paths.set(r.asset, r.path);

  const clips = new Map();
  const dim = pictures.dim;
  const middle = new Float32Array(dim);
  let pics = 0;
  const damaged = damagedIn(store, project);
  for (const [id, c] of profiles.clips) {
    if (wholly(damaged.get(id))) continue;
    if (best(id) !== id || !['video', 'image'].includes(c.asset.type)) continue;
    const held = ctx.mergedHoldOf(id);
    if (held === true) continue;
    const files = [id, ...(siblingsOf.get(id) ?? []).filter((x) => x !== id)];
    if (!files.some((f) => paths.has(f))) continue;
    // What is held back of it, for whoever asks: nothing for its owner.
    const shut = !reader.owner && Array.isArray(held) ? held : [];
    const own = lessHeld(files.map((f) => seconds.get(f)).find((x) => x?.s) ?? seconds.get(id) ?? null, shut);
    if (own && !reader.owner && own.class !== 'D' && !reader.seen?.(project, own.class)) continue;
    const list = (files.map((f) => pictures.of.get(f)).find((x) => x?.length) ?? []).filter((p) => !overlaps(p.t - 0.5, p.t + 0.5, shut));
    for (const p of list) for (let k = 0; k < dim; k++) middle[k] += pictures.matrix[p.at + k];
    pics += list.length;
    const when = times.of.get(id) ?? null;
    const long = Number(c.asset.duration) || c.duration_s || 0;
    // What is seen in it: as who looked wrote it, or a model, and what a model said of the place and the light.
    const line = seen.get(id); const said = [line?.what, ...(line?.does ?? []), ...(line?.parts ?? []).map((p) => p.what), ...(c.vlm ? [c.vlm.shot_description, c.vlm.action, c.vlm.place_setting, c.vlm.lighting] : [])].filter(Boolean).join(' ');
    clips.set(id, {
      id, files, still: c.asset.type === 'image', long, at: when?.start ?? takenAt(c), takes: null, named: namedOf(files.map((f) => paths.get(f)).find(Boolean)), day: when?.day ?? c.day ?? null, cam: c.device ?? c.inferred_device ?? null,
      s: own?.s ?? null, moves: own?.moves ?? null, loud: own?.loud ?? null, limits: own?.limits ?? [],
      held: [...(Array.isArray(held) ? held : []), ...(damaged.get(id)?.spans ?? [])], shut,
      strong: strong.get(id) ?? [], people: c.people.clusters.filter((p) => !p.passing).map((p) => ({ id: p.id, name: p.name ?? null, ranges: p.ranges })),
      talk: spans(c.facts, 'speech').sort((a, b) => a[0] - b[0]), heard: !!c.analyzers.sound,
      laughs: spans(c.facts, 'sound_event', (f) => /laugh|giggl|chuckl|cheer|applau|sing/i.test(f.label)), told: wordsOf(said), pics: list, place: c.place_cell ?? null,
      wide: c.asset.width && c.asset.height ? c.asset.width / c.asset.height : null,
    });
  }
  for (const list of retakesOf(store, project, profiles, reader)) for (const id of list) { const c = clips.get(best(id)); if (c) c.takes = list[0]; }
  // How alike two pictures of one shoot are anyway is taken off, so that what is left tells one place from another.
  if (pics) for (let k = 0; k < dim; k++) middle[k] /= pics;
  const less = (at) => { const v = new Float32Array(dim); for (let k = 0; k < dim; k++) v[k] = pictures.matrix[at + k] - middle[k]; return v; };
  for (const c of clips.values()) {
    c.vec = null;
    if (!c.pics.length) continue;
    const sum = new Float32Array(dim);
    for (const p of c.pics) { const v = unit(less(p.at)); if (v) for (let k = 0; k < dim; k++) sum[k] += v[k]; }
    c.vec = unit(sum);
  }
  // The clips in the order they were filmed.
  [...clips.values()].filter((c) => c.at !== null).sort((a, b) => a.at - b.at).forEach((c, i) => { c.nth = i; });
  const idf = new Map();
  for (const c of clips.values()) for (const w of c.told) idf.set(w, (idf.get(w) ?? 0) + 1);
  const many = [...clips.values()].filter((c) => c.told.size).length;
  for (const [w, k] of idf) idf.set(w, Math.log(1 + many / k));

  // The pictures of a stretch as one, less what all have in common.
  const picture = (c, a, b) => {
    if (!c?.pics.length) return null;
    let list = c.pics.filter((p) => p.t >= a - 0.25 && p.t <= b + 0.25);
    if (!list.length) list = [nearest(c, (a + b) / 2)];
    const sum = new Float32Array(dim);
    for (const p of list) for (let k = 0; k < dim; k++) sum[k] += pictures.matrix[p.at + k] - middle[k];
    return unit(sum);
  };
  const nearest = (c, t) => c.pics.reduce((x, p) => (Math.abs(p.t - t) < Math.abs(x.t - t) ? p : x));
  const far = new Map();
  // How alike one picture of a clip is to something seen elsewhere (`like`: what likeOf made of it), from -1 to 1.
  const alike = (pic, like) => {
    if (!pic || !like) return NaN;
    if (!far.has(pic.at)) { let g = 0; for (let k = 0; k < dim; k++) g += (pictures.matrix[pic.at + k] - middle[k]) ** 2; far.set(pic.at, Math.sqrt(g) || 1); }
    let s = 0;
    for (let k = 0, i = pic.at; k < dim; k++, i++) s += pictures.matrix[i] * like.v[k];
    return (s - like.less) / far.get(pic.at);
  };
  const likeOf = (v) => (v ? { v, less: dot(middle, v) } : null);
  // How alike a whole clip is to each other one: a row is made when it is first asked for.
  const list = [...clips.values()];
  list.forEach((c, i) => { c.i = i; });
  const rows = new Map();
  const rowOf = (id) => {
    if (!rows.has(id)) { const v = clips.get(id)?.vec; rows.set(id, v ? Float32Array.from(list, (c) => (c.vec ? dot(c.vec, v) : NaN)) : null); }
    return rows.get(id);
  };
  const usual = usualOf(list, rowOf);
  // Where a stretch of a song lies among its own seconds, by how loud they are.
  const songs = new Map();
  const loudnessOf = (id) => {
    if (!songs.has(id)) { const held = reader.owner ? null : ctx.mergedHoldOf(id); const v = held === true ? null : lessHeld(seconds.get(id), held ?? [])?.loud ?? null; const at = v ? rankIn(Float32Array.from(v).filter(Number.isFinite).sort()) : null; songs.set(id, at ? (a, b) => at(levelIn(v, a, b)) : null); }
    return songs.get(id);
  };
  // What happens in a clip and when, as clip-seconds.mjs reads it, made when it is first asked for; null where nothing of it was measured.
  const insides = new Map();
  const insideOf = (c) => {
    if (!insides.has(c.id)) { let read = null; if (!c.still) for (const f of c.files) if ((read = readClip(store, project, f, { reader, written: seen.get(f) ?? null }))) break; insides.set(c.id, read); }
    return insides.get(c.id);
  };
  // The clip of a shot of a film, or null where cut0 has none, or where the shot lies in seconds that are held back from whoever asks.
  const shut = (s) => overlaps(s.in, s.out, clips.get(s.clip)?.shut ?? []);
  const clipOf = (s) => (shut(s) ? null : clips.get(s.clip) ?? null);
  const out = { insideOf, clips, clipOf, shut, list, best, loudnessOf, dim, idf, picture, nearest, alike, likeOf, rowOf, usual, levels: levelsOf(clips) };
  made.set(profiles, { seconds, pictures, seen, out });
  return out;
}

// How alike two clips filmed an hour and more apart are at the most: two of one thing have to be more alike than that.
const HOUR_S = 3600;
function usualOf(list, rowOf) {
  const all = [];
  const known = list.filter((c) => c.vec && c.at !== null);
  const step = Math.max(1, Math.floor(known.length / 60));
  for (let i = 0; i < known.length; i += step) { const row = rowOf(known[i].id); for (const c of known) if (Math.abs(c.at - known[i].at) > HOUR_S) all.push(row[c.i]); }
  all.sort((a, b) => a - b);
  return all.length >= 40 ? all[Math.floor(all.length * 0.99)] : 0.6;
}

// Where a value lies among all the seconds of this footage, from 0 to 1: a film of still water and one of a football
// match each have their own quiet and their own wild.
const rankIn = (sorted) => (x) => {
  if (!sorted.length || !Number.isFinite(x)) return NaN;
  let [a, b] = [0, sorted.length];
  while (a < b) { const m = (a + b) >> 1; if (sorted[m] < x) a = m + 1; else b = m; }
  let c = a; let e = sorted.length;
  while (c < e) { const m = (c + e) >> 1; if (sorted[m] <= x) c = m + 1; else e = m; }
  return (a + c) / 2 / sorted.length;
};
function levelsOf(clips) {
  const take = (get) => { const all = []; for (const c of clips.values()) { const v = get(c); if (v) for (const x of v) if (Number.isFinite(x)) all.push(x); } return Float32Array.from(all).sort(); };
  return {
    moves: rankIn(take((c) => c.moves)), loud: rankIn(take((c) => c.loud)), aes: rankIn(take((c) => c.s?.aes)), luma: rankIn(take((c) => c.s?.luma)), sharp: rankIn(take((c) => c.s?.sharp)),
    strong: rankIn(Float32Array.from([...clips.values()].flatMap((c) => c.strong.map((m) => m[2]))).sort()),
  };
}

// ---------- a stretch of a clip ----------

const mean = (v, a, b) => { let [n, s] = [0, 0]; for (let i = a; i < b; i++) if (Number.isFinite(v[i])) { s += v[i]; n++; } return n ? s / n : NaN; };
const top = (v, a, b) => { let m = NaN; for (let i = a; i < b; i++) if (Number.isFinite(v[i]) && !(m >= v[i])) m = v[i]; return m; };
// The looks (one a second) that lie in a stretch, or the nearest one where none does.
export function looksIn(s, a, b) {
  let i = 0; while (i < s.n && s.t[i] < a - 0.05) i++;
  let j = i; while (j < s.n && s.t[j] <= b + 0.05) j++;
  if (j > i) return [i, j];
  const mid = (a + b) / 2; let k = Math.min(i, s.n - 1);
  if (k > 0 && Math.abs(s.t[k - 1] - mid) < Math.abs(s.t[k] - mid)) k--;
  return [k, k + 1];
}
// What the picture does and shows in a stretch, on the average.
export function lookOf(c, a, b) {
  if (!c?.s) return null;
  const { s } = c; const [i, j] = looksIn(s, a, b); const at = j - 1;
  return {
    dx: mean(s.dx, i, j), dy: mean(s.dy, i, j), grow: mean(s.grow, i, j), x: mean(s.x, i, j), y: mean(s.y, i, j), face: top(s.face, i, j), human: top(s.human, i, j), way: mean(s.way, i, j),
    many: top(s.many, i, j), luma: mean(s.luma, i, j), warm: mean(s.warm, i, j), sat: mean(s.sat, i, j), aes: mean(s.aes, i, j), sharp: mean(s.sharp, i, j), plain: mean(s.plain, i, j), from: i, to: at,
  };
}
export function levelIn(v, a, b, how = mean) {
  if (!v) return NaN;
  const i = Math.max(0, Math.floor(a)); const j = Math.min(v.length, Math.max(i + 1, Math.ceil(b)));
  return how(v, i, j);
}
export const topIn = (v, a, b) => levelIn(v, a, b, top);
export const shared = (list, a, b) => { let n = 0; for (const [x, y] of list) n += Math.max(0, Math.min(b, y) - Math.max(a, x)); return n; };
export const cosine = (idf, a, b) => {
  if (!a.size || !b.size) return NaN;
  let [ab, aa, bb] = [0, 0, 0];
  for (const w of a) { const x = (idf.get(w) ?? 1) ** 2; aa += x; if (b.has(w)) ab += x; }
  for (const w of b) bb += (idf.get(w) ?? 1) ** 2;
  return ab / Math.sqrt(aa * bb);
};
