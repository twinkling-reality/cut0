// What fits here: for a place in a film (between two shots, instead of one, after the last) the best few pieces of the
// footage with their exact seconds, and why, from what was measured of them. Each kind of fit is held between the place and
// every clip (fits-kinds.mjs); how much a kind counts is worked out from the cuts this person made, and is the same for
// every kind where there are none (fits-weights.mjs). The agent and the person decide: nothing is chosen here, nothing
// written, and it says so where nothing fits as the shots of this film fit theirs.
//
//   createFits({ store, filmCut, picture }).at({ project, cut, place: { after: 12 } })
//
// cut: a cut that was sent, by its name, or a version ("b12"); null: the newest cut. Shots are counted as its list counts
// them. picture(words): what those words look like, as numbers to hold pictures against (visual-search.mjs), or null.
import fs from 'node:fs';
import { candidates } from './clip-seconds.mjs';
import { onlyIn } from './clip-seconds-told.mjs';
import { copyIndexOf } from './copies.mjs';
import { formatClock } from './clock.mjs';
import { parseEditTableTsv } from './edit-table-parse.mjs';
import { readFootage, levelIn, lookOf, shared, topIn, wordsOf } from './fits-footage.mjs';
import { FEATURES, KINDS, SECONDS, momentsOf, seenIn, thingsIn } from './fits-kinds.mjs';
import { learnedFrom, toldLearned } from './film-lessons.mjs';
import { apartBy, evenly, learn, scoreByKind, scoreOf, spreadOf } from './fits-weights.mjs';
import { askFirstAt, neverOf, withNever } from './keep-out.mjs';
import { activeGuidanceFactsByAsset } from './range-facts-store.mjs';
import { hears } from './own-film.mjs';
import { Refusal, checkProjectId } from './refusal.mjs';
import { shotsOfVersion } from './shots.mjs';
import { clipOfRow } from './sent-films.mjs';
import { asksAt, asksOutOf } from './asks-out.mjs';
import { loadProjectLabelContext } from './clip-labels.mjs';
import { keptShots } from './kept-in-film.mjs';
import { sceneClaims } from './story.mjs';
import { readStoryPlan } from './story-plan.mjs';
import { agentShown } from './reasons.mjs';
import { saidOfPart } from './unsaid.mjs';
import { listKey } from './work-folders/version-file.mjs';

export { KINDS };
// That the seconds of a piece come from clip-seconds.mjs, for who measures one cut0 against another (scripts/fits-eval).
export const INSIDE = true;
const OWNER = Object.freeze({ owner: true, seen: () => true, speechSeen: () => true, shown: () => true });
// What a film says to an agent that is told nothing private.
const PLAIN = Object.freeze({ owner: false, seen: (_, cls) => cls === 'D', speechSeen: () => false, shown: () => false });
const known = Number.isFinite;
const round2 = (x) => Math.round(x * 100) / 100;
const MOST = 50;
// So much of a shot at a cut is what one still sees when the next one comes.
const EDGE_S = 0.8;
// How many stretches of a clip are held against a place, and how fine they are looked for.
const STRETCHES = 6;
const STEP_S = 0.5;
// So many pieces of one clip are told, for somebody who looks at each and takes one.
const PIECES = 3;
// Where even the best piece is less near to what stands beside it than nearly all shots of the film are, nothing fits well.
const FEW = 0.1;
// So many other films of a person are asked how they cut.
const MOST_FILMS = 3;
// To each shot that was taken so many clips that were not: those filmed nearest to it, and some of all the others, which
// then stand for all of them.
const NEAR = 60;
const FAR = 90;

// How strongly what is learned is held to what was there before, and a bend to none (fits-weights.mjs). Set on shoots that were
// made up, with persons who each cut by another rule (test/fits-made.mjs), not on anybody's film.
const HOW = Object.freeze({ hold: 12, bent: 3, enough: 24 });

const refuse = (field, fix, status) => { throw new Refusal({ field, fix }, status); };

export function createFits({ store, filmCut = null, picture = null, how = HOW }) {
  // ---------- the film ----------

  // Its shots in their order, those of a clip cut0 knows, and where anything stands at all, a title too: { name, stands, shots: [{ index, clip, in, out, in_s, out_s, part }], parts: [{ name, from_s, to_s, list, fps }] }.
  // A version is read as whoever asks may read it: one kept private is not there for them, a shot held back has no clip.
  function filmOf(project, cut, reader) {
    if (cut === null || !/^(?:[bx]\d+|sc\d+(?:-\d+)?|film)$/.test(cut)) {
      const from = filmCut?.reader(project);
      const film = from?.films.find((f) => f.name === (cut ?? from.current));
      if (film) {
        const parts = filmCut.partsOf(from, project, film);
        return { name: film.name, root: from.root, sent: true, film, from, stands: from.cut(film.name).shots.filter((x) => x.kind !== 'gap').map((x) => [x.film_in_s, x.film_out_s]), parts: parts.map(({ name, from_s, to_s, list, fps }) => ({ name, from_s, to_s, list, fps })),
          shots: parts.flatMap((p) => p.shots.map((s) => ({ index: s.index, clip: s.asset, in: s.in, out: s.out, in_s: s.in_s, out_s: s.out_s, part: p.name }))).sort((a, b) => a.in_s - b.in_s) };
      }
      if (cut !== null) refuse('cut', 'cut is the name of a cut that was sent, or a version ("b12").', 404);
      cut = 'film';
    }
    const { canonicalOf } = copyIndexOf(store, project);
    const read = shotsOfVersion(store, project, cut, {}, reader);
    const clipOf = (s) => { const id = typeof s.clip === 'string' ? s.clip : s.clip?.asset ?? null; return id ? canonicalOf.get(id) ?? id : null; };
    const shots = read.shots.filter((s) => clipOf(s) && known(s.source_in_s) && s.source_out_s > s.source_in_s).map((s) => ({ index: s.index, clip: clipOf(s), in: s.source_in_s, out: s.source_out_s, in_s: s.film_in_s, out_s: s.film_out_s, part: [s.part, s.scene_name, s.scene].find((x) => typeof x === 'string') ?? cut }));
    const names = [...new Set(shots.map((s) => s.part))];
    return { name: cut, sent: false, shots, stands: read.shots.filter((s) => known(s.film_in_s) && known(s.film_out_s)).map((s) => [s.film_in_s, s.film_out_s]), parts: names.map((name) => { const l = shots.filter((s) => s.part === name); return { name, from_s: l[0].in_s, to_s: l.at(-1).out_s, list: null, fps: null }; }) };
  }

  // Of a version of one part: what the newest cut plays in the other parts, `in_s` telling only whether it comes before or after.
  function withRest(project, film, reader) {
    if (film.sent || film.name === 'film' || film.parts.length !== 1) return film;
    const whole = newestCut(project, reader);
    const at = whole?.parts.findIndex((p) => listKey(p.name) === listKey(film.parts[0].name)) ?? -1;
    if (at < 0) return film;
    const place = new Map(whole.parts.map((p, k) => [p.name, k]));
    return { ...film, rest: whole.shots.filter((s) => place.get(s.part) !== at).map((s) => ({ clip: s.clip, in: s.in, out: s.out, part: null, in_s: place.get(s.part) < at ? -1 : Infinity })) };
  }
  // The rows of the list of a part, read again where the file is another one.
  const lists = new Map();
  function rowsOf(file) {
    if (!file) return [];
    try {
      const st = fs.statSync(file); const key = `${st.size} ${st.mtimeMs}`;
      if (lists.get(file)?.key !== key) lists.set(file, { key, rows: parseEditTableTsv(fs.readFileSync(file, 'utf8')).rows });
      return lists.get(file).rows;
    } catch { return []; }
  }

  // The songs under it: [{ from_s, to_s, level(t) }], level being where that second lies among all the seconds of the song.
  function songsOf(project, film, fo) {
    const out = [];
    if (!film.sent) return out;
    let clipOf = null;
    for (const p of film.parts) {
      for (const r of rowsOf(p.list)) {
        if (r.kind !== 'snd' || r.role !== 'music' || !(r.rec_out > r.rec_in) || !known(r.src_in) || !(r.src_out > r.src_in)) continue;
        clipOf ??= clipOfRow(store, project, film.root);
        const level = fo.loudnessOf(clipOf(r.file || '', r.media || ''));
        if (!level) continue;
        const [from_s, to_s] = [p.from_s + r.rec_in / p.fps, p.from_s + r.rec_out / p.fps];
        out.push({ from_s, to_s, level: (a, b) => level(r.src_in + Math.max(0, a - from_s), r.src_in + Math.max(0.5, b - from_s)) });
      }
    }
    return out;
  }

  // The reason written for a shot of a cut that was sent, with the version it comes from or else in its list, or null. An
  // agent is told only of a version it may read and whose reasons were shown (reasons.mjs).
  function reasonsOf(project, film, reader) {
    if (!film.sent) return () => null;
    const made = filmCut.madeIn(project);
    const shown = reader.owner ? null : agentShown(store, project, reader.lane ?? null, ['D', 'P'].filter((c) => reader.seen(project, c)));
    const may = (v) => { const b = shown && store.getBranch(v.id); return !shown || (!!b && reader.seen(b.project, b.class) && shown.branch(b)); };
    const parts = new Map(filmCut.partsOf(film.from, project, film.film).map((x) => [x.name, { list: made.playing(x), at: new Map(x.shots.map((y, k) => [y.index, k])), note: new Map(rowsOf(x.list).filter((r) => r.kind === 'pic' && r.note).map((r) => [r.rec_in, r.note])), rec: x.shots.map((y) => y.rec_in) }]));
    return (s) => { const x = parts.get(s.part); const k = x?.at.get(s.index); return k === undefined || !x.list.every(may) ? null : filmCut.whyAt(project, x.list, k) ?? x.note.get(x.rec[k]) ?? null; };
  }

  // ---------- a place ----------

  // One shot as it stands beside a place, before it or after it.
  function beside(fo, s) {
    const c = fo.clipOf(s);
    const x = { clip: fo.shut(s) ? null : s.clip, c, in: s.in, out: s.out, index: s.index, all: null, first: null, last: null, like: null, t0: NaN, t1: NaN, level: NaN, loudness: NaN };
    if (!c) return x;
    const cut = Math.min(EDGE_S, (s.out - s.in) / 2);
    return Object.assign(x, {
      all: lookOf(c, s.in, s.out), first: lookOf(c, s.in, s.in + cut), last: lookOf(c, s.out - cut, s.out), v: fo.picture(c, s.in, s.out),
      t0: c.at === null ? NaN : c.at + s.in, t1: c.at === null ? NaN : c.at + s.out, level: fo.levels.moves(levelIn(c.moves, s.in, s.out)), loudness: fo.levels.loud(topIn(c.loud, s.in, s.out)),
      things: thingsIn(c, s.in, s.out),
    });
  }
  const sides = (fo, film) => { const all = new Map(); return (s) => { if (!s) return null; if (!all.has(s)) all.set(s, beside(fo, s)); return all.get(s); }; };
  const asBefore = (fo, x) => (x ? { ...x, look: x.last, like: (x.likeOf ??= fo.likeOf(x.v)), t: x.t1 } : null);
  const asAfter = (fo, x) => (x ? { ...x, look: x.first, like: (x.likeOf ??= fo.likeOf(x.v)), t: x.t0 } : null);

  // What the film plays without the shot at `gap` and those left out, for every place asked of it. Where it plays seconds that
  // are held back from whoever asks, that is not told: no clip is in the film for it.
  function filmAround(fo, film, side, left = () => false) {
    const shots = film.shots.filter((s) => !left(s));
    const uses = new Map();
    for (const s of [...shots, ...(film.rest ?? [])]) if (!fo.shut(s)) uses.set(s.clip, [...(uses.get(s.clip) ?? []), s]);
    // Of each clip the two clips in the film it is most alike to, itself left out.
    const n = fo.list.length;
    const [one, two] = [new Float32Array(n).fill(-1), new Float32Array(n).fill(-1)];
    const whose = new Array(n).fill(null);
    for (const id of uses.keys()) {
      const row = fo.rowOf(id);
      if (!row) continue;
      for (let i = 0; i < n; i++) { const v = row[i]; if (fo.list[i].id === id || !(v > two[i])) continue; if (v > one[i]) { two[i] = one[i]; one[i] = v; whose[i] = id; } else two[i] = v; }
    }
    return { shots, uses, nearest: (but) => (i) => { const x = whose[i] === null ? -1 : whose[i] === but && uses.get(but)?.length === 1 ? two[i] : one[i]; return x > -1 ? x : NaN; } };
  }

  // A place: gap is the shot whose place it is (left out of all that is known of the film), or null where nothing stood.
  function placeAt(fo, film, around, side, songs, { gap = null, a, b, part, at_s, long, need = null }) {
    const others = around.shots.filter((s) => s.part === part && s !== gap && s !== a && s !== b);
    const mean = new Float32Array(fo.dim);
    let many = 0;
    for (const s of others.length ? others : [a, b]) { const v = side(s)?.v; if (v) { many++; for (let k = 0; k < fo.dim; k++) mean[k] += v[k]; } }
    const g = Math.sqrt(mean.reduce((x, y) => x + y * y, 0));
    if (g > 0) for (let k = 0; k < fo.dim; k++) mean[k] /= g;
    const used = new Map();
    for (const [id, list] of around.uses) { const l = list.filter((s) => s !== gap).map((s) => [s.in, s.out]); if (l.length) used.set(id, l); }
    // Where else the film shows a clip: the last time before the place and the first time after it, and how many shots away the nearer is.
    const spots = new Map(film.shots.map((s, k) => [s, k]));
    const here = b ? spots.get(b) - (gap ? 1 : 0.5) : spots.get(a) + (gap ? 1 : 0.5);
    const seen = new Map();
    const elsewhere = (c) => {
      if (seen.has(c.id)) return seen.get(c.id);
      let out = null;
      for (const s of around.uses.get(c.id) ?? []) {
        const k = spots.get(s);
        if (s === gap || k === undefined) continue;
        out ??= { last: null, next: null, away: Infinity };
        out.away = Math.min(out.away, Math.ceil(Math.abs(k - here)));
        if (k < here && (!out.last || k > spots.get(out.last))) out.last = s;
        if (k > here && (!out.next || k < spots.get(out.next))) out.next = s;
      }
      seen.set(c.id, out);
      return out;
    };
    const before = new Set();
    for (const s of [...(film.rest ?? []), ...around.shots]) if (s !== gap && s.in_s < at_s - 1e-3) for (const w of side(s).things?.keys() ?? []) before.add(w);
    const by = apartIn([side(a)?.t1, side(b)?.t0]);
    const order = by && fo.list.filter((c) => !used.has(c.id) && c.at !== null).map((c) => by(c)).sort((x, y) => x - y);
    const turn = by && ((c) => (c.at === null ? NaN : 1 - Math.log2(1 + below(order, by(c))) / Math.log2(2 + order.length)));
    const song = songs.find((x) => at_s >= x.from_s - 0.05 && at_s < x.to_s) ?? null;
    return {
      long, at_s, turn, elsewhere, a: asBefore(fo, side(a)), b: asAfter(fo, side(b)), part: { like: many ? fo.likeOf(mean) : null, times: others.map((s) => side(s).t0).filter(known) },
      used, before: around.shots.length > 1 ? before : null, nearest: around.nearest(gap && !fo.shut(gap) ? gap.clip : null), song: song ? { level: song.level(at_s, at_s + long) } : null, need,
    };
  }

  // ---------- the pieces of a clip ----------

  const piece = (fo, c, from, long, x = null) => {
    const to = c.still ? long : from + long;
    const cut = Math.min(EDGE_S, long / 2);
    const s = c.strong.reduce((m, [a, b, score]) => { const both = Math.min(b, to) - Math.max(from, a); return both > 0.5 * Math.min(long, b - a) && !(m >= score) ? score : m; }, NaN);
    return {
      c, in: c.still ? 0 : from, out: to, all: lookOf(c, from, to), first: lookOf(c, from, from + cut), last: lookOf(c, to - cut, to), pic: c.pics.length ? fo.nearest(c, (from + to) / 2) : null,
      level: fo.levels.moves(levelIn(c.moves, from, to)), loudness: fo.levels.loud(topIn(c.loud, from, to)), strong: known(s) ? fo.levels.strong(s) : c.strong.length ? 0 : NaN, ...x,
    };
  };
  const closed = (c, a, b, dead) => c.held.some(([x, y]) => a < y && b > x) || c.limits.some(([x, y]) => a < y - 1e-6 && b > x + 1e-6) || (dead?.get(c.id) ?? []).some(([x, y]) => a < y && b > x);
  function startsOf(c, long, step = STEP_S) {
    if (c.still) return [0];
    const last = c.long - long;
    if (last < -0.02) return [];
    const out = [];
    for (let t = 0; t <= last + 1e-6; t += Math.max(step, last / 120)) out.push(round2(t));
    if (!out.length || last - out.at(-1) > step / 2) out.push(round2(Math.max(0, last)));
    return out;
  }
  // The few stretches of a clip that are worth holding against any place of about this length, by what is known of them
  // alone: where they begin, kept for lengths a quarter of a second apart.
  function startsWorth(fo, model, c, long, dead) {
    const about = Math.round(long * 4) / 4;
    const at = `${about} ${dead?.size ? dead.key : ''}`;
    const by = model.kept.get(at) ?? model.kept.set(at, new Map()).get(at);
    if (!by.has(c.id)) {
      const all = startsOf(c, Math.min(long, about)).filter((t) => !closed(c, t, t + long, dead)).map((t) => [t, scoreRow(model.seconds, SECONDS, ALONE, piece(fo, c, t, about), fo)]).sort((x, y) => y[1] - x[1]);
      const out = [];
      // Not the same moment six times.
      for (const [t] of all) { if (out.length === STRETCHES) break; if (out.every((x) => Math.abs(x - t) >= Math.max(STEP_S, about / 2))) out.push(t); }
      by.set(c.id, out);
    }
    return by.get(c.id);
  }
  // Those stretches at the very length that is asked for.
  function stretchesOf(fo, model, c, long, dead) {
    if (!c.still && c.long < long - 0.02) return [];
    const out = [];
    for (const t of startsWorth(fo, model, c, long, dead)) { const from = c.still ? 0 : Math.max(0, Math.min(t, c.long - long)); if (!closed(c, from, from + long, dead)) out.push(piece(fo, c, from, long)); }
    return out;
  }

  // Which seconds of this clip one would take there, the first few, chosen together (clip-seconds.mjs): by what happens in it, by what the
  // seconds that were taken in this film have more of than the rest of their clips, and by how each would stand beside the shots around the
  // place, all of it weighed together. Every answer that names seconds takes them from here. Null where nothing was measured of the clip second by second.
  function piecesIn(fo, project, p, c, { shots = null, without = [], dead = null, but = null, most = PIECES, reader }) {
    const read = c.still || c.long < p.long - 0.02 ? null : fo.insideOf(c); // a clip that is shorter than the place has no piece for it
    if (!read) return null;
    const words = p.need?.words; const asked = words && momentsOf(c, words).length > 0;
    const list = candidates(read, p.long, {
      most, learnt: shots && learnedOf(fo, project, shots, reader, c.id), used: p.used.get(c.id) ?? [],
      ...(p.a?.clip === c.id ? { goes_on: p.a.out } : {}), ...(p.b?.clip === c.id ? { leads_to: p.b.in } : {}),
      may: (a, b) => b <= c.long + 0.02 && !closed(c, a, b, dead) && !(but && shared([but], a, b) > 0.2 * p.long), beside: besideOf(fo, p, c, without),
      ...(asked ? { shows: (a, b) => { const has = seenIn(c, a, b); let n = 0; for (const x of words) if (has.has(x)) n++; return n; } } : {}),
    });
    const only = list.length > 1 ? onlyIn(read, list) : [];
    return list.map((x, i) => ({ ...x, only: only[i] ?? [], w: piece(fo, c, x.from_s, p.long) }));
  }
  // How a stretch of a clip stands beside the shots around a place: { sign: 0 to 1 }, one half where nothing is known of it or its kind is left out.
  const besideOf = (fo, p, c, without = []) => (from, to) => { const w = piece(fo, c, from, to - from); return Object.fromEntries(BESIDE.map(([sign, kind, of]) => { let [sum, n] = [0, 0]; if (!without.includes(kind)) for (const f of of) { const x = f.of(p, w, fo); if (known(x)) { sum += x; n++; } } return [sign, n ? sum / n : 0.5]; })); };
  // The shots that say how this person takes seconds, each with how what was not taken of its clip would have stood beside the same shots: those
  // of the cut that is asked about, without the ones that are not to be learned from; where it has too few, those of the newest cut that was sent. Null where nothing
  // is to be learned.
  async function takenIn(fo, project, film, songs, gap, { hidden, weights, without = [], told, reader }) {
    if (weights === 'even') return null;
    const { left } = leftOut(film, gap); const many = film.shots.filter((s) => !left(s)).length; const newest = many >= how.enough || hidden ? null : newestCut(project, reader);
    const other = newest && newest.name !== film.name && newest.shots.length > many;
    return (await modelsOf(fo, project, other ? newest : film, other ? songsOf(project, newest, fo) : songs, other ? null : gap, { without, told, reader }).done)?.taught ?? [];
  }
  const learnedOf = (fo, project, shots, reader, without = null) => learnedFrom(store, project, reader, shots, { without, read: (id) => { const c = fo.clips.get(id); return c ? fo.insideOf(c) : null; } });

  // ---------- how much each kind counts ----------

  const rowOf = (features, p, w, fo, into, at) => { for (let k = 0; k < features.length; k++) { const x = features[k].of(p, w, fo); into[at + k] = known(x) ? x : NaN; } };
  function scoreRow(model, features, p, w, fo) { const row = new Float32Array(features.length); rowOf(features, p, w, fo, row, 0); return scoreOf(model, row); }
  const fresh = (clips, seconds, from, shots) => ({ clips, seconds, from, shots, kept: new Map() });

  // Before anything is known of how somebody cuts: every kind the same. How far the pieces lie apart is taken from the footage.
  // before: what is known from other films of this person, in place of all alike.
  function evenModel(fo, places, without, before = null) {
    const e = before ? { clips: Float64Array.from(before.clips), seconds: Float64Array.from(before.seconds) } : { clips: evenly(FEATURES), seconds: evenly(SECONDS) };
    leaveOut(e, without);
    const some = pick(fo.list, 200, 7);
    const [r, q] = [[], []];
    for (const p of places) for (const c of some) {
      const starts = startsOf(c, p.long); if (!starts.length) continue;
      const w = piece(fo, c, starts[starts.length >> 1], p.long);
      const a = new Float32Array(FEATURES.length); rowOf(FEATURES, p, w, fo, a, 0); r.push(...a);
      for (const t of [starts[0], starts.at(-1)]) { const b = new Float32Array(SECONDS.length); rowOf(SECONDS, p, piece(fo, c, t, p.long), fo, b, 0); q.push(...b); }
    }
    const rows = Float32Array.from(r);
    const model = fresh({ w: e.clips, ...spreadOf(rows, FEATURES.length) }, { w: e.seconds, ...spreadOf(Float32Array.from(q), SECONDS.length) }, before ? 'other films of this person' : 'even', before?.shots ?? 0);
    model.of = apartBy(model.clips, FEATURES, rows);
    return model;
  }
  function leaveOut(e, without) { for (const [l, f] of [[e.clips, FEATURES], [e.seconds, SECONDS]]) f.forEach((x, k) => { if (without.includes(x.kind)) l[k] = 0; }); }

  // The shots of a cut as so many choices: at each, the clip that was taken and some that were not, and in its clip the
  // seconds that were taken and the others.
  async function learnFrom(fo, project, film, songs, { key, left = () => false, without = [], before = null, told = false, reader = OWNER } = {}) {
    const rest = resting();
    const places = placesOf(fo, project, film, songs, { left, told, reader });
    if (!places.length) return null;
    const taught = places.map(({ s, p }) => [s.clip, s.in, s.out, besideOf(fo, p, fo.clips.get(s.clip), without)]);
    const some = places.filter((_, i) => i % Math.max(1, Math.floor(places.length / 8)) === 0).slice(0, 8).map((x) => x.p);
    const even = evenModel(fo, some, without, before);
    if (places.length < how.enough) return { even, learned: null, taught };
    // The numbers are kept for the next question too, so they are worked out with nothing left out, whatever this one leaves out.
    const { r2, asks2, seconds: all_, rows, plus, asks } = await numbersOf(fo, key, places, without.length ? evenModel(fo, some, [], before) : even, rest);
    const mask = (features) => features.map((f) => without.includes(f.kind));
    const seconds = without.some((k) => SECONDS.some((f) => f.kind === k)) ? await secondsFrom(r2, asks2, even, mask(SECONDS), rest) : all_;
    const model = fresh(null, seconds, film.name, places.length);
    const d = FEATURES.length;
    model.clips = await learn({ rows, d, asks, even: even.clips.w, out: mask(FEATURES), plus, rest, hold: how.hold, bent: how.bent });
    model.of = apartBy(model.clips, FEATURES, rows); even.of = apartBy(even.clips, FEATURES, rows);
    // How near what was taken is to what stands beside it, at each of these places: what is usual in this film.
    model.usual = asks.map((a) => nearnessOf(model.clips, rows, a.took * d)).sort((x, y) => x - y);
    return { even, learned: model, taught };
  }
  function placesOf(fo, project, film, songs, { left, told, reader }) {
    // Where nothing is said of what is wanted, nothing may lean on it: the other kinds count for more then.
    const [wordsOfPart, reason] = [partWords(project, reader), told ? reasonsOf(project, film, reader) : () => null];
    const side = sides(fo, film);
    const around = filmAround(fo, film, side, left);
    const beside_ = (x) => (x && !left(x) ? x : null);
    return around.shots.map((s, i) => {
      if (!fo.clipOf(s) || s.out - s.in < 0.2) return null;
      const at = film.shots.indexOf(s);
      const [a, b] = [beside_(film.shots[at - 1]), beside_(film.shots[at + 1])];
      return a || b ? { s, i, p: placeAt(fo, film, around, side, songs, { gap: s, a, b, part: s.part, at_s: s.in_s, long: s.out_s - s.in_s, need: needOf(wordsOfPart(s.part), reason(s)) }) } : null;
    }).filter(Boolean);
  }
  const secondsFrom = (r2, asks2, even, out, rest) => (asks2.length >= how.enough / 2 ? learn({ rows: r2, d: SECONDS.length, asks: asks2, even: even.seconds.w, out, rest }) : even.seconds);
  // All that is held against those places: at each the seconds of the clip that was taken, and that clip and others. It is
  // the same whichever kinds are left out of the weighing, so it is kept for the cut asked about last.
  const numbers = new WeakMap();
  function numbersOf(fo, key, places, even, rest) {
    if (numbers.get(fo)?.key !== key) {
      const x = { key, of: holdAgainst(fo, places, even, rest) };
      numbers.set(fo, x);
      x.of.catch(() => { if (numbers.get(fo) === x) numbers.delete(fo); });
    }
    return numbers.get(fo).of;
  }
  async function holdAgainst(fo, places, even, rest) {
    // First which seconds of a clip, then, with those, which clip.
    const d2 = SECONDS.length; const r2 = []; const asks2 = [];
    for (const { s, p } of places) {
      await rest();
      const c = fo.clips.get(s.clip); if (c.still) continue;
      const starts = startsOf(c, p.long); if (starts.length < 2) continue;
      const at = starts.reduce((x, t, k) => (Math.abs(t - s.in) < Math.abs(starts[x] - s.in) ? k : x), 0);
      const from = r2.length / d2;
      for (const t of starts) { const row = new Float32Array(d2); rowOf(SECONDS, p, piece(fo, c, t, p.long), fo, row, 0); r2.push(...row); }
      asks2.push({ from, to: r2.length / d2, took: from + at });
    }
    const seconds = await secondsFrom(Float32Array.from(r2), asks2, even, [], rest);
    const model = fresh(null, seconds, null, places.length);
    const d = FEATURES.length; const rows = []; const plus = []; const asks = [];
    for (const { s, i, p } of places) {
      await rest();
      const from = rows.length / d;
      const own = fo.clips.get(s.clip);
      const add = (c, more) => {
        const w = bestOf(fo, model, p, c);
        if (!w && c !== own) return;
        const row = new Float32Array(d);
        rowOf(FEATURES, p, w ?? piece(fo, c, Math.max(0, Math.min(s.in, c.long - p.long)), p.long), fo, row, 0);
        rows.push(...row); plus.push(more);
      };
      add(own, 0);
      const near = nearTo(fo, p, own);
      for (const c of near) add(c, 0);
      const others = fo.list.filter((c) => c !== own && !near.has(c));
      const some = pick(others, FAR, 11 + i);
      for (const c of some) add(c, Math.log(others.length / some.length));
      asks.push({ from, to: rows.length / d, took: from });
    }
    return { r2: Float32Array.from(r2), asks2, seconds, rows: Float32Array.from(rows), plus: Float64Array.from(plus), asks };
  }
  // The clips filmed nearest to the shots beside a place.
  function nearTo(fo, p, own) {
    const by = apartIn([p.a?.t, p.b?.t]);
    return new Set(by ? fo.list.filter((c) => c !== own && c.at !== null).map((c) => [by(c), c]).sort((x, y) => x[0] - y[0]).slice(0, NEAR).map((x) => x[1]) : []);
  }
  // How far in time a clip was filmed from the nearer of some moments.
  function apartIn(moments) {
    const ts = moments.filter(known);
    return ts.length ? (c) => Math.min(...ts.map((t) => (t < c.at ? c.at - t : t > c.at + c.long ? t - c.at - c.long : 0))) : null;
  }
  // The stretch of a clip that suits a place best, or null where none is long enough.
  function bestOf(fo, model, p, c, dead = null) {
    let best = null;
    const all = [...stretchesOf(fo, model, c, p.long, dead)];
    // A clip the film shows elsewhere can go on from there, or lead up to it.
    const x_ = p.elsewhere?.(c);
    for (const from of [x_?.last ? x_.last.out : NaN, x_?.next ? x_.next.in - p.long : NaN]) if (from >= 0 && from + p.long <= c.long && !c.still && !closed(c, from, from + p.long, dead)) all.push(piece(fo, c, from, p.long));
    // What is asked for in words is looked for in the clip second by second: a stretch that shows it goes before any that does not.
    const asked = p.need?.words && !c.still ? momentsOf(c, p.need.words) : [];
    const shows = (w) => { const has = seenIn(c, w.in, w.out); let n = 0; for (const x of p.need.words) if (has.has(x)) n++; return n; };
    for (const m of asked.slice(0, STRETCHES)) { const from = round2(Math.max(0, Math.min((m.from + m.to - p.long) / 2, c.long - p.long))); if (from + p.long <= c.long + 0.02 && !closed(c, from, from + p.long, dead)) all.push(piece(fo, c, from, p.long)); }
    for (const w of all) { const x = scoreRow(model.seconds, SECONDS, p, w, fo); const n = asked.length ? shows(w) : 0; if (!best || n > best.n || (n === best.n && x > best.x)) best = { w, x, n }; }
    return best && Object.assign(best.w, { of: all.length });
  }

  // The shots from which nothing is learned for the place of one: its part, or, where the other parts are too few to learn from, only that shot
  // and those within two places of it.
  function leftOut(film, gap) {
    const part = gap?.part ?? null; const i = film.shots.indexOf(gap); const elsewhere = gap && film.shots.filter((s) => s.part !== part).length >= how.enough;
    return { part, i, elsewhere, left: !gap ? () => false : elsewhere ? (s) => s.part === part : (s) => Math.abs(film.shots.indexOf(s) - i) <= 2 };
  }
  // Kept for a cut until it, or what is known of the footage, is another one. gap: the shot whose place is asked about, from
  // which, and from its part, nothing is learned; null where nothing stood there.
  const kept = new WeakMap();
  function modelsOf(fo, project, film, songs, gap, { without = [], before = null, told = false, reader = OWNER } = {}) {
    let by = kept.get(fo);
    if (!by) kept.set(fo, by = new Map());
    const { left, part, elsewhere, i } = leftOut(film, gap);
    // What was learned with a reason answers only who may read that reason too: one can be there for the chat that wrote it alone.
    const same = JSON.stringify([film.name, part, elsewhere ? null : i, told && film.shots.map(reasonsOf(project, film, reader)), before ? [before.shots, before.of] : 0, film.rest?.length ?? 0, film.shots.map((s) => [s.clip, s.in, s.out])]);
    const key = `${same} ${without.join()}`;
    if (!by.has(key)) {
      if (by.size > 60) by.delete(by.keys().next().value);
      const x = { got: undefined, done: null };
      x.done = learnFrom(fo, project, film, songs, { key: same, without, left, before, told, reader }).then((got) => (x.got = got), (e) => { by.delete(key); throw e; });
      by.set(key, x);
    }
    return by.get(key);
  }
  // Which weights a question is answered with: what this cut says of how its person cuts; where it has too few shots, the
  // newest cut that was sent of the same film; else their other films; else every kind alike.
  async function modelFor(fo, project, film, songs, p, { gap, hidden, without, weights, reader }) {
    if (weights === 'even') return evenModel(fo, [p], without);
    const told = !!p.need?.words;
    const own = await modelsOf(fo, project, film, songs, gap, { without, told, reader }).done;
    if (own?.learned) return own.learned;
    const newest = hidden ? null : newestCut(project, reader);
    if (newest?.shots.length >= how.enough && newest.name !== film.name) { const x = (await modelsOf(fo, project, newest, songsOf(project, newest, fo), null, { without, told, reader }).done)?.learned; if (x) return x; }
    const before = await otherFilms(project, told, reader.owner ? OWNER : PLAIN);
    if (!before) return own?.even ?? evenModel(fo, [p], without);
    return (await modelsOf(fo, project, film, songs, gap, { without, before, told, reader }).done)?.even ?? evenModel(fo, [p], without, before);
  }
  // The newest cut that was sent, else the whole film as its parts stand; null where there is neither.
  const newestCut = (project, reader) => { try { return filmOf(project, null, reader); } catch (e) { if (e instanceof Refusal) return null; throw e; } };
  // What the newest cuts of this person's other films say, those this call hears of (own-film.mjs), the ones with the most shots counting the most. Only the weights
  // leave a film: nothing of what is in it, and to an agent none that come from what is private there.
  const others = new Map();
  async function otherFilms(project, told, reader) {
    const found = []; const of = [];
    for (const { id } of store.listProjects?.() ?? []) {
      if (id === project || !hears(id)) continue;
      const film = newestCut(id, reader);
      if (!(film?.shots.length >= how.enough)) continue;
      const key = JSON.stringify([film.name, film.shots.length, told]); const at = `${id} ${reader.owner}`;
      if (others.get(at)?.key !== key) {
        const fo = await readFootage(store, id, reader);
        const got = (await modelsOf(fo, id, film, songsOf(id, film, fo), null, { told, reader }).done)?.learned;
        others.set(at, { key, got: got ? { clips: got.clips.w, seconds: got.seconds.w, shots: got.shots } : null });
      }
      if (others.get(at).got) { found.push(others.get(at).got); of.push(id); }
      if (found.length === MOST_FILMS) break;
    }
    if (!found.length) return null;
    const shots = found.reduce((n, x) => n + x.shots, 0);
    const mean = (kind) => found[0][kind].map((_, k) => found.reduce((n, x) => n + x[kind][k] * x.shots, 0) / shots);
    return { clips: mean('clips'), seconds: mean('seconds'), shots, of };
  }

  // ---------- the question ----------

  const numbered = (film, n, field) => film.shots.find((s) => s.index === n) ?? refuse(field, `there is no shot ${JSON.stringify(n)} with a clip cut0 knows in ${film.name}: it has ${film.shots.length ? `${film.shots[0].index} to ${film.shots.at(-1).index}` : 'none'}.`, 404);
  function asked(film, { hidden, place, long_s }) {
    const all = film.shots;
    if (!all.length) refuse('cut', 'this cut has no shot of a clip cut0 knows, so there is no place in it to fill.');
    const said = hidden !== null ? { instead_of: hidden } : place;
    const kinds = said && typeof said === 'object' ? Object.keys(said).filter((k) => ['instead_of', 'after', 'before'].includes(k) && said[k] !== undefined && said[k] !== null) : [];
    if (kinds.length !== 1) refuse('place', 'say one place: { after: 12 }, { before: 1 } or { instead_of: 12 }, 12 being the number of a shot in this cut.');
    const [kind] = kinds;
    const s = numbered(film, said[kind], hidden !== null ? 'hidden' : `place.${kind}`);
    const i = all.indexOf(s);
    // How long it has to be: as the shot whose place it is, as the hole in the list where there is one, else as shots of this film are.
    const usual = [...all].map((x) => x.out_s - x.in_s).sort((x, y) => x - y)[all.length >> 1];
    const [x, y] = kind === 'after' ? [s, all[i + 1]] : [all[i - 1], s];
    const [open_s, shut_s] = [x ? x.out_s : 0, y ? y.in_s : Math.max(s.out_s, ...film.parts.map((p) => p.to_s))];
    // A hole is what nothing covers between the two: with a title or a picture of no known clip beside it, the free stretch nearest to the shot that was named.
    const free = [];
    let at = open_s;
    for (const [from, to] of [...(film.stands ?? []).filter(([from, to]) => to > open_s + 1e-3 && from < shut_s - 1e-3).sort((q, r) => q[0] - r[0]), [shut_s, shut_s]]) { if (from - at > 0.2) free.push([at, from]); at = Math.max(at, to); }
    const [from_s, to_s] = (kind === 'before' ? free.at(-1) : free[0]) ?? (kind === 'before' ? [shut_s, shut_s] : [open_s, open_s]);
    const hole = to_s > from_s ? to_s - from_s : null;
    const long = long_s ?? (kind === 'instead_of' ? s.out_s - s.in_s : hole ?? usual);
    if (!(long > 0.1 && long <= 600)) refuse('long_s', 'long_s is how many seconds the piece has to be, from 0.2 to 600.');
    if (kind === 'instead_of') return { gap: s, a: all[i - 1] ?? null, b: all[i + 1] ?? null, part: s.part, at_s: s.in_s, long };
    const [a, b] = kind === 'after' ? [s, all[i + 1] ?? null] : [all[i - 1] ?? null, s];
    return { gap: null, a, b, part: s.part, at_s: from_s, long };
  }
  // What is said of a part: what it is for in the film, and what happens in it.
  function partWords(project, reader) {
    const claims = sceneClaims(store, project);
    const may = (x) => x?.text && (reader.owner || (x.cls !== 'N' && reader.seen(project, x.cls)));
    const plan = readStoryPlan(store, project, { reader, includeAvailable: false }).plan?.parts ?? [];
    const of = new Map();
    return (part) => {
      if (!of.has(part)) {
        const { line, role } = saidOfPart(store, project, part, claims);
        const x = plan.find((y) => listKey(y.name) === listKey(part));
        const words = wordsOf([part, may(line) ? line.text : null, may(role) ? role.text : null, x?.role, x?.feel].filter((y) => typeof y === 'string').join(' '));
        of.set(part, words.size ? words : null);
      }
      return of.get(part);
    };
  }
  const needOf = (part, asked, like = null) => { const words = asked ? wordsOf(asked) : null; return part || words?.size || like ? { part, words: words?.size ? words : null, like } : null; };
  // What words look like, where the program that knows is on this Mac.
  async function looksLike(fo, words) {
    if (!picture || !words) return null;
    try { const v = await picture(words); return v?.length === fo.dim ? fo.likeOf(v) : null; } catch { return null; }
  }
  // The seconds of clips that were said to be of no use, or are never to be used in this film.
  function deadOf(project, reader) {
    const of = withNever(store, project, activeGuidanceFactsByAsset(store.db, project, { canSee: (cls) => reader.owner || (cls !== 'N' && !!reader.seen?.(project, cls)), includeCrossProject: true }));
    const out = new Map([...of].filter(([, g]) => g.dead.length).map(([id, g]) => [id, g.dead.map((d) => [d.from_s, d.to_s])]));
    out.key = JSON.stringify([...out]);
    return out;
  }

  async function at({ project, cut = null, hidden = null, place = null, most = 5, long_s = null, reason = false, without = [], weights = null, need = null, explain = false, reader = OWNER }) {
    checkProjectId(project, 'project');
    store.needProject(project);
    if (!Number.isInteger(most) || most < 1 || most > MOST) refuse('most', `most is a whole number from 1 to ${MOST}.`);
    const odd = without.find((k) => !KINDS.some((x) => x.id === k));
    if (odd !== undefined) refuse('without', `without names kinds of fit: ${KINDS.map((k) => k.id).join(', ')}.`);
    if (weights !== null && !['even', 'learned'].includes(weights)) refuse('weights', 'weights is "even" or "learned".');
    const film = hidden === null ? withRest(project, filmOf(project, cut, reader), reader) : filmOf(project, cut, reader);
    const spot = asked(film, { hidden, place, long_s });
    const fo = await readFootage(store, project, reader);
    const songs = songsOf(project, film, fo);
    const side = sides(fo, film);
    const around = filmAround(fo, film, side);
    // What is asked for goes before the reason of the shot that goes: that one may be just what is not wanted any more.
    const wanted = need || (reason && spot.gap ? reasonsOf(project, film, reader)(spot.gap) : null) || null;
    const p = placeAt(fo, film, around, side, songs, { ...spot, need: needOf(partWords(project, reader)(spot.part), wanted, await looksLike(fo, wanted)) });
    const model = await modelFor(fo, project, film, songs, p, { gap: spot.gap, hidden: hidden !== null, without, weights, reader });
    const dead = deadOf(project, reader);

    const own = spot.gap && hidden === null ? spot.gap : null;
    const people = peopleSaid(fo, project, reader, hidden !== null);
    const found = [];
    let pieces = 0;
    for (const c of fo.list) {
      if (people.out.has(c.id)) continue;
      const w = bestOf(fo, model, p, c, dead);
      if (!w) continue;
      pieces += w.of;
      if (own && c.id === own.clip && shared([[own.in, own.out]], w.in, w.out) > 0.2 * p.long) continue;
      const row = new Float32Array(FEATURES.length);
      rowOf(FEATURES, p, w, fo, row, 0);
      found.push({ w, row, fit: 0 });
    }
    let clips = withNews(model.clips, found);
    // Whether anything that is known of the footage could tell what was asked for from the rest, and whether a word of it does.
    const named = !!need && found.some((x) => ASKED.some((k) => FEATURES[k].name !== 'picture' && x.row[k] > 0));
    const unheard = !!need && !named && !found.some((x) => ASKED.some((k) => FEATURES[k].name === 'picture' && known(x.row[k])));
    if (need && !unheard) clips = withAsked(clips, found);
    for (const x of found) x.fit = scoreOf(clips, x.row);
    found.sort((x, y) => y.fit - x.fit || (x.w.c.id < y.w.c.id ? -1 : 1));
    // Which clips is known: now the seconds of those that are told, and of their other takes.
    const shots = await takenIn(fo, project, film, songs, spot.gap, { hidden: hidden !== null, weights, without, told: !!p.need?.words, reader });
    const of = (x) => { const list = piecesIn(fo, project, p, x.w.c, { shots, without, dead, but: own && x.w.c.id === own.clip ? [own.in, own.out] : null, reader }); if (list?.length) x.list = list; return x; };
    const told = grouped(fo, found, most).map((g) => said(fo, p, clips, { best: of(g.best), takes: g.takes.map(of) }, { explain, people }));
    // How many shots of this film are less near to what stands beside them than the best piece is here.
    const near = found.length ? nearnessOf(model.clips, found[0].row) : null;
    // Told only by what was learned from somebody's shots: with every kind alike the number says nothing of it.
    const rank = near !== null && model.usual ? model.usual.filter((x) => x < near).length / model.usual.length : null;
    const fits_well = !found.length ? false : rank === null ? null : rank >= FEW;
    return {
      project, cut: film.name,
      place: { part: spot.part, at_s: round2(spot.at_s), long_s: round2(p.long), after: spot.a?.index ?? null, before: spot.b?.index ?? null },
      fits_well, line: `${!need || named ? '' : unheard ? `What you asked for is not in this order: ${wordsOf(need).size ? 'nothing that is known of these clips has a word of it, and it could not be looked for in their pictures' : 'there is no word in it to look for. Name a thing, a place or what happens'}. ` : 'No word that is known of these clips names what you asked for. Only how alike their pictures are to it speaks for this order, so it may be in none of them. '}${lineOf(told, spot, fits_well, found.length, named)}`, pieces: told, ...(need ? { need_known: !unheard } : {}),
      weights: { from: ['even', 'other films of this person'].includes(model.from) ? model.from : 'this film', shots: model.shots, of: countsOf(model.of), seconds: shots && toldLearned(learnedOf(fo, project, shots, reader)) }, looked_at: { clips: found.length, pieces }, ...(explain ? { rank } : {}),
    };
  }
  // What people said of clips: what the owner keeps, who asks to stay out of the video, which clips they are to be asked about first (keep-out.mjs),
  // and which ones stay out of it: those are not proposed at all. Nothing of what the owner keeps is told where a shot is hidden.
  function peopleSaid(fo, project, reader, hidden) {
    const asks = asksOutOf(store, project, reader);
    const keeps = new Map();
    for (const k of hidden ? [] : keptShots(store, project)) {
      if (!reader.owner && !(reader.seen(project, k.private ? 'P' : 'D') && reader.shown(k))) continue;
      const id = fo.best(k.asset);
      keeps.set(id, [...(keeps.get(id) ?? []), k]);
    }
    return { what: whatIs(project, reader), keeps, out: new Set([...asks.filter((x) => x.said).map((x) => x.clip), ...[...neverOf(store, project)].filter(([, x]) => x === true).map(([id]) => id)].map((id) => fo.best(id))), first: (id, a, b) => askFirstAt(store, project, reader, id, a, b), asks: new Map(asks.filter((x) => !x.said).map((x) => [fo.best(x.clip), x.asks])) };
  }
  const whatIs = (project, reader) => { let of = null; return (id) => { const a = store.getAsset(id); of ??= loadProjectLabelContext(store, project, { isOwner: !!reader.owner, seen: reader.seen, speechSeen: reader.speechSeen ?? (() => false) }); const l = a ? of.forAsset(a) : null; return l && l.label_source !== 'filename' ? l.label : null; }; };
  // The best of each moment, with its other takes under it: what one camera filmed again (footage/retakes.mjs), and what two
  // cameras filmed at once.
  const oneMoment = (fo, x, y) => (x.takes !== null && x.takes === y.takes) || (x.cam !== y.cam && x.at !== null && y.at !== null && Math.min(x.at + x.long, y.at + y.long) - Math.max(x.at, y.at) > 0 && (fo.rowOf(x.id)?.[y.i] ?? -1) >= Math.max(0.6, fo.usual));
  function grouped(fo, found, most) {
    const out = [];
    for (const x of found) {
      const { c } = x.w;
      const of = out.find((g) => oneMoment(fo, g.best.w.c, c));
      if (of) { if (of.takes.length < 3) of.takes.push(x); continue; }
      if (out.length === most) { if (out.every((g) => g.takes.length) || found.indexOf(x) > most * 6) break; continue; }
      out.push({ best: x, takes: [] });
    }
    return out;
  }
  const countsOf = (of) => Object.fromEntries(Object.entries(of ?? {}).filter(([, x]) => x >= 0.005).sort((a, b) => b[1] - a[1]).map(([k, x]) => [k, round2(x)]));

  // What a piece has that the others have not, the strongest first.
  function said(fo, p, clips, { best: { w: found, row, fit, list }, takes }, { explain, people }) {
    const w = list?.[0].w ?? found; const kinds = scoreByKind(clips, FEATURES, row);
    const now = list ? new Float32Array(FEATURES.length) : row; if (list) rowOf(FEATURES, p, w, fo, now, 0);
    const why = KINDS.map((k) => [k, (list ? scoreByKind(clips, FEATURES, now) : kinds)[k.id] ?? 0]).filter(([, v]) => v > 0.05).sort((a, b) => b[1] - a[1]).map(([k]) => k.say(p, w, fo)).filter(Boolean).slice(0, 4);
    const seconds = ({ w: x, list: l }) => { const y = l?.[0].w ?? x; return { clip: x.c.id, from_s: round2(y.in), to_s: round2(y.out) }; };
    const used = p.used.get(w.c.id);
    const [asks, keeps] = [people.asks.get(w.c.id), people.keeps.get(w.c.id)];
    // What is asked for and seen in this clip, but at other seconds than these.
    const here = p.need?.words ? seenIn(w.c, w.in, w.out) : null;
    const away = here && !w.c.still ? momentsOf(w.c, [...p.need.words].filter((x) => !here.has(x) && !w.c.told.has(x)))[0] : null;
    const times = (list) => list.slice(0, 2).map((x) => `${round2(x.in_s)} to ${round2(x.out_s)} s`).join(' and ');
    const first = people.first(w.c.id, w.in, w.out);
    const but = [
      first ? `the person is to be asked before it is used${first.why ? `: ${first.why}` : ''}` : null,
      asks ? `somebody in it ${asksAt(asks, times)} that it stays out of the video: ask the person first` : null,
      away ? `${away.words.slice(0, 4).join(', ')} is seen in it at ${round2(away.from)} to ${round2(away.to + 1)} s, not in these seconds` : null,
      used ? `its clip is in the film already, with ${shared(used, w.in, w.out) > 0.05 ? 'some of these seconds' : 'other seconds'}${p.a?.clip === w.c.id && w.in >= p.a.out - 0.05 ? ': it would go on from the shot before it' : p.b?.clip === w.c.id && w.out <= p.b.in + 0.05 ? ': it would lead up to the shot after it' : ''}` : null,
    ].filter(Boolean);
    if (!why.length) why.push('nothing that is measured speaks for it');
    if (keeps) why.unshift(`the person keeps ${times(keeps)} of it`);
    return { ...seconds({ w }), what: people.what(w.c.id), why, ...(but.length ? { but } : {}), fit: round2(fit), ...(explain ? { kinds: Object.fromEntries(Object.entries(kinds).map(([k, v]) => [k, round2(v)])) } : {}),
      // The other seconds of this clip one would take there, and what each of all of them has that the others have not.
      ...(list?.length > 1 ? { only_here: list[0].only, or: list.slice(1).map((x) => ({ from_s: x.from_s, to_s: x.to_s, only_here: x.only })) } : {}), takes: takes.map(seconds) };
  }
  function lineOf(told, spot, well, many, asked = false) {
    const where = spot.a && spot.b ? `between shot ${spot.a.index} and shot ${spot.b.index}` : spot.a ? `after shot ${spot.a.index}, the last` : spot.b ? `before shot ${spot.b.index}, the first` : 'in place of the only shot there is';
    const clips = `${many} clip${many === 1 ? '' : 's'}`;
    if (!told.length) return `Nothing fits ${where}: no clip has ${round2(spot.long)} s that may be used.`;
    const [x] = told;
    const first = `${x.clip}${x.what ? ` (${x.what})` : ''} from ${formatClock(Math.floor(x.from_s))}`;
    if (asked && well === false) return `Of ${clips}, ${first} shows best what you asked for, but it fits less ${where} than nearly all shots of this film fit where they are.`;
    return well !== false ? `Of ${clips}, ${first} fits best ${where}. Look before you take one.` : `Nothing fits well ${where}: even the best of ${clips} fits less than nearly all shots of this film fit where they are. The nearest is ${first}.`;
  }

  // ---------- the best seconds of one clip ----------

  async function seconds({ project, cut = null, hidden = null, place = null, clip = null, long_s = null, most = PIECES, weights = null, inside = true, reader = OWNER }) {
    checkProjectId(project, 'project');
    store.needProject(project);
    const film = filmOf(project, cut, reader);
    const spot = asked(film, { hidden, place, long_s });
    const fo = await readFootage(store, project, reader);
    const songs = songsOf(project, film, fo);
    const side = sides(fo, film);
    const c = fo.clips.get(fo.best(clip ?? spot.gap?.clip ?? refuse('clip', 'say which clip: its id.')));
    if (!c) refuse('clip', 'that clip is not known, or is held back.', 404);
    const p = placeAt(fo, film, filmAround(fo, film, side), side, songs, spot);
    const model = await modelFor(fo, project, film, songs, p, { gap: spot.gap, hidden: hidden !== null, without: [], weights, reader });
    const dead = deadOf(project, reader);
    const list = inside ? piecesIn(fo, project, p, c, { shots: await takenIn(fo, project, film, songs, spot.gap, { hidden: hidden !== null, weights, told: false, reader }), dead, most, reader }) : null;
    const out = list ? list.map((x) => x.w) : [];
    // inside: false, or nothing measured second by second: by how each stretch stands beside the place alone, and where in the clip it lies.
    if (!list) {
      const all = startsOf(c, p.long, 0.2).filter((t) => !closed(c, t, t + p.long, dead)).map((t) => { const w = piece(fo, c, t, p.long); return { w, x: scoreRow(model.seconds, SECONDS, p, w, fo) }; }).sort((a, b) => b.x - a.x);
      for (const { w } of all) { if (out.length === most) break; if (out.every((o) => Math.abs(o.in - w.in) >= p.long / 2)) out.push(w); }
    }
    return { clip: c.id, pieces: out.map((w, i) => ({ from_s: round2(w.in), to_s: round2(w.out), why: [...(list?.[i].why ?? []), ...KINDS.map((k) => (k.seconds || k.only ? k.say(p, w, fo) : null)).filter(Boolean)].slice(0, 3) })) };
  }

  return { at, seconds };
}

// What a question knows that no shot it was learned from did, as what is wanted there in words: held beside each other as far
// apart as these pieces lie, and counted as before anything was learned.
function withNews(clips, found) {
  const news = FEATURES.map((_, k) => k).filter((k) => !clips.per[k] && clips.w[k] && found.some((x) => known(x.row[k])));
  if (!news.length) return clips;
  const rows = new Float32Array(found.length * FEATURES.length).fill(NaN);
  found.forEach((x, i) => { for (const k of news) rows[i * FEATURES.length + k] = x.row[k]; });
  const { mu, per } = spreadOf(rows, FEATURES.length);
  const out = { ...clips, mu: Float64Array.from(clips.mu), per: Float64Array.from(clips.per) };
  for (const k of news) { out.mu[k] = mu[k]; out.per[k] = per[k]; }
  return out;
}
// The features that hold a piece against what is asked for.
const ASKED = FEATURES.map((f, k) => (f.kind === 'story' && f.name !== 'part' ? k : -1)).filter((k) => k >= 0);
// What somebody asks for in so many words is no kind of fit among others: it sets the pieces twice as
// far apart as all the rest together does.
function withAsked(clips, found) {
  const own = ASKED;
  const d = FEATURES.length;
  const rows = new Float32Array(found.length * d);
  found.forEach((x, i) => rows.set(x.row, i * d));
  const { mu, per } = spreadOf(rows, d);
  const spread = (list) => { const m = list.reduce((a, b) => a + b, 0) / list.length; return Math.sqrt(list.reduce((a, b) => a + (b - m) ** 2, 0) / list.length); };
  const out = { ...clips, w: Float64Array.from(clips.w), mu: Float64Array.from(clips.mu), per: Float64Array.from(clips.per), bend: clips.bend && Float64Array.from(clips.bend) };
  for (const k of own) { out.w[k] = 0; out.mu[k] = mu[k]; out.per[k] = per[k]; if (out.bend) for (let b = 0; b < out.bend.length / d; b++) out.bend[(k * out.bend.length) / d + b] = 0; }
  const rest = spread(found.map((x) => scoreOf(out, x.row)));
  const only = spread(found.map((x) => own.reduce((n, k) => n + (known(x.row[k]) ? (x.row[k] - mu[k]) * per[k] : 0), 0)));
  for (const k of own) out.w[k] = only > 0 ? (2 * rest) / only : 0;
  return out;
}
// Lets others have their turn now and then in work that takes seconds.
function resting(each = 40) { let last = performance.now(); return async () => { if (performance.now() - last < each) return; await new Promise((ok) => { setImmediate(ok); }); last = performance.now(); }; }
const TIES = new Set(KINDS.filter((k) => k.ties).map((k) => k.id));
// What is asked for in words is no part of it: a piece that shows it can still be of another place and day than all beside it.
const NEARS = FEATURES.map((f, k) => (TIES.has(f.kind) && !ASKED.includes(k) ? k : -1)).filter((k) => k >= 0);
const nearnessOf = (model, row, at = 0) => scoreOf(model, row, at, NEARS);
// A place with nothing around it: what is left is what a stretch has of itself.
const ALONE = Object.freeze({ long: 0, a: null, b: null, part: Object.freeze({ like: null, times: Object.freeze([]) }), used: new Map(), before: null, nearest: null, song: null, need: null });
// What tells one stretch of a clip from another by the shots around the place. What a stretch has of itself, whoever stands beside it, is
// for clip-seconds.mjs to say, and so are the seconds the film has already.
const BESIDE = Object.entries({ runs_on: ['movement'], same_spot: ['eyes'], other_size: ['size'], same_light: ['light'], same_person: ['who', 'same'], with_song: ['song'], follows: ['edges', 'on'] }).map(([sign, [kind, name]]) => [sign, kind, SECONDS.filter((f) => f.kind === kind && (!name || f.name === name))]);
// How many of a sorted list are less than x.
function below(sorted, x) { let [a, b] = [0, sorted.length]; while (a < b) { const m = (a + b) >> 1; if (sorted[m] < x) a = m + 1; else b = m; } return a; }
// So many clips of a list by a fixed rule, spread over all of it, the same each time.
function pick(list, many, seed) {
  if (list.length <= many) return list;
  let s = (seed * 2654435761) >>> 0;
  const out = new Set();
  while (out.size < many) { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; out.add(Math.floor((s / 4294967296) * list.length)); }
  return [...out].map((i) => list[i]);
}
