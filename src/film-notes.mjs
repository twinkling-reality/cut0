// A note the owner gives by the clock of a film they were sent ("3:12 too long, 4:05 keep"): which shot
// that is, and what is kept of it.
//
// A phone shows whole seconds, so "3:12" is the whole second. The shot that fills most of it is the one
// meant; where a cut falls in that second the other one is named too, so that the person can say so.
//
// The note keeps the film and the time, never the clip: which clip plays there is read again from the
// film's own list (kept-in-film.mjs), and an agent is told a part and a shot number, never a file name.
import { Refusal, isStr } from './refusal.mjs';
import { round6 } from './records.mjs';
import { formatClock } from './clock.mjs';
import { noteOrigin, parseNoteOrigin } from './note-origin.mjs';
import { parseTimecode } from './timecode.mjs';
import { readSentFilmTimeline, shotAt } from './sent-films.mjs';
import { matchShots } from './work-folders/changes.mjs';
import { listKey } from './work-folders/version-file.mjs';

// How much of the second the other shot has to fill to be named.
const NEAR_S = 0.2;
const EPS = 1e-4;

const clockOf = (s) => formatClock(s, { hours: true, floor: true });
const shotOut = (s) => ({ part: s.part, shot: s.index, row: s.row });
const nameOf = (s) => `shot ${s.index} in ${s.part}`;

// What cut0 needs to watch over a shot: its clip and the range it plays. null with why where it has not.
export function keepableOf(shot) {
  if (!shot || shot.kind !== 'pic') return { range: null, why: 'no clip plays there' };
  if (!shot.asset) return { range: null, why: 'its clip is not in cut0' };
  if (shot.src_in_s === null || shot.src_out_s === null || !(shot.src_out_s > shot.src_in_s)) return { range: null, why: 'the list does not say which range of the clip it plays' };
  return { range: { asset: shot.asset, in_s: shot.src_in_s, out_s: shot.src_out_s }, why: null };
}

// The shots that play at a time somebody read off a clock, the one that fills most of that second first.
function shotsIn(tl, s) {
  const until = Number.isInteger(s) ? Math.min(s + 1, tl.duration_s) : s + EPS;
  return tl.shots
    .map((shot) => ({ shot, for_s: Math.min(shot.film_out_s, until) - Math.max(shot.film_in_s, s) }))
    .filter((x) => x.for_s > 0)
    .sort((a, b) => b.for_s - a.for_s || a.shot.index - b.shot.index);
}
// The shots of a stretch: those that play for half their length in it, else the one that fills most of it.
export function shotsOver(tl, from, to) {
  const over = tl.shots.map((shot) => ({ shot, for_s: Math.min(shot.film_out_s, to) - Math.max(shot.film_in_s, from) })).filter((x) => x.for_s > EPS);
  const most = over.filter((x) => x.for_s >= (x.shot.film_out_s - x.shot.film_in_s) / 2 - EPS);
  return (most.length ? most : over.sort((a, b) => b.for_s - a.for_s).slice(0, 1)).map((x) => x.shot);
}
const STRETCH = /^\s*(\S+?)\s*(?:-|\u2013|\s(?:to|until)\s)\s*(\S+)\s*$/i;
// "shots 5 to 7 in Weekend", and the same of each part it goes on in: a whole film is said in a line too.
function nameAll(shots) {
  const parts = [];
  for (const s of shots) { const last = parts.at(-1); if (last?.[0].part === s.part) last.push(s); else parts.push([s]); }
  return parts.map((l) => (l.length > 1 ? `shots ${l[0].index} to ${l.at(-1).index} in ${l[0].part}` : nameOf(l[0]))).join(', ');
}

// Such a time as one that lies in the shot meant with it, so that the shot is found again.
const timeIn = (shot, s) => Math.max(s, Math.ceil(shot.film_in_s * 100 - 1e-6) / 100);

// Which shot of one reading of a cut is which of another's, worked out once for the two.
const matches = new WeakMap();
function matchOf(was, tl) {
  if (!matches.has(was)) matches.set(was, new WeakMap());
  const of = matches.get(was);
  const listOf = (x) => x.shots.map((s) => ({ asset: s.asset, media: s.media, in: s.src_in_s, out: s.src_out_s, part: s.part }));
  if (!of.has(tl)) of.set(tl, matchShots(listOf(was), listOf(tl)));
  return of.get(tl);
}
// Where a moment of another cut (`was`, at `t`) is in this one (`tl`): { at_s, shot, from }, from the shot it was in. The same
// moment of its shot where that still plays, else where the shot was, right after the one before it, with no shot. null: that
// is not there either.
export function momentIn(was, tl, t) {
  const from = shotAt(was.shots, t);
  if (!from) return null;
  const to = matchOf(was, tl);
  const i = was.shots.indexOf(from);
  const shot = tl.shots[to[i]];
  if (shot) return { from, shot, at_s: round6(Math.min(Math.max(t - from.film_in_s + from.src_in_s - shot.src_in_s, 0), shot.duration_s - 0.05) + shot.film_in_s) };
  const part = tl.parts.find((p) => listKey(p.name) === listKey(from.part));
  const before = to.findLast((j, k) => k < i && j !== null && was.shots[k].part === from.part && tl.shots[j].part === part?.name);
  const at = before === undefined ? part?.start_s : tl.shots[before].film_out_s;
  return at < part?.end_s ? { from, shot: null, at_s: at } : null;
}
// The time of a reply in the cut it came with (`tl`), or null: the one it gives, else where the comment is in it.
export function timeOfReply(tl, { at_s }, on, read) {
  if (at_s === null) { const was = on && read(on.film); return was?.sent ? momentIn(was, tl, on.t)?.at_s ?? null : null; }
  const shot = shotsIn(tl, at_s)[0]?.shot;
  return shot ? timeIn(shot, at_s) : at_s < tl.duration_s ? at_s : null;
}

// The shot of a sent film at a time the owner named. film: its name, or the one sent last.
export function placeNote(store, project, { film = null, t, field = 't' }) {
  const two = isStr(t) ? STRETCH.exec(t) : null;
  const { s } = parseTimecode(two ? two[1] : t, { field });
  const end = two ? parseTimecode(two[2], { field }).s : null;
  if (end !== null && end <= s) throw new Refusal({ field, fix: `${JSON.stringify(t)} ends before it starts: give the earlier time first.` });
  const tl = readSentFilmTimeline(store, project, { name: film });
  if (!tl.sent) throw new Refusal({ field: field.replace(/t$/, 'version'), fix: isStr(film) ? `${JSON.stringify(film)} is no film that was sent in ${project}: give the name it was sent under.` : `no film was sent in ${project} yet, so a time points at nothing.` });
  if (!tl.shots.length) throw new Refusal({ field, fix: `cut0 cannot read the shot list of ${tl.name}, so it cannot tell what plays at ${clockOf(s)}.` });
  if (s >= tl.duration_s - EPS) throw new Refusal({ field, fix: `${tl.name} is ${clockOf(tl.duration_s)} long: ${clockOf(s)} is past its end. Ask which moment they mean.` });
  if (end > tl.duration_s + 1) throw new Refusal({ field, fix: `${tl.name} is ${clockOf(tl.duration_s)} long: ${clockOf(end)} is past its end. Ask which moment they mean.` });
  const fills = shotsIn(tl, s);
  // A part can run on past the last shot of its list (credits): the note is then on the part.
  if (!fills.length) {
    const part = tl.parts.find((p) => s >= p.start_s - EPS && s < p.end_s)?.name ?? null;
    return { film: tl.name, clock: clockOf(s), t_s: s, part, shot: null, row: null, name: part ?? 'no shot of the list', origin: noteOrigin(tl.name, s), range: null, why: 'the list has no shot there' };
  }
  const over = end === null ? [] : shotsOver(tl, s, end);
  if (over.length) {
    const all = over.map((x) => ({ ...shotOut(x), ...keepableOf(x) }));
    const cannot = all.find((x) => !x.range);
    return {
      film: tl.name, clock: `${clockOf(s)} to ${clockOf(end)}`, t_s: round6(s), ...shotOut(over[0]), name: nameAll(over), shots: all,
      origin: noteOrigin(tl.name, s, end), range: cannot ? null : all[0].range, why: cannot?.why ?? null,
    };
  }
  const { shot } = fills[0];
  const other = fills.find((x) => x.shot !== shot && x.for_s >= NEAR_S)?.shot ?? null;
  const at = timeIn(shot, s);
  const { range, why } = keepableOf(shot);
  return {
    film: tl.name, clock: clockOf(s), t_s: round6(at), ...shotOut(shot), name: nameOf(shot),
    ...(other ? { or: { ...shotOut(other), name: nameOf(other) } } : {}),
    origin: noteOrigin(tl.name, at), range, why,
  };
}

// The shots right beside such a place (`at`, placeNote), the nearest first: a time read off a clock is good to a second or two,
// so at the edge of something it means that. Each as a place of its own in that shot, with `by_s`, how far it is.
export function besidePlace(store, project, at, within) {
  const tl = readSentFilmTimeline(store, project, { name: at.film });
  const o = parseNoteOrigin(at.origin);
  if (!o || !tl.sent) return [];
  const [from, to] = [Math.floor(o.t + EPS), o.until ?? Math.floor(o.t + EPS) + 1];
  return tl.shots.map((shot) => ({ shot, by_s: Math.max(shot.film_in_s - to, from - shot.film_out_s, 0) })).filter((x) => x.by_s <= within + EPS).sort((a, b) => a.by_s - b.by_s).map(({ shot, by_s }) => {
    const t = Math.max(timeIn(shot, from), Math.min(o.t, Math.floor(shot.film_out_s * 100 - 1 - EPS) / 100));
    const s = t < shot.film_out_s ? t : Math.floor(shot.film_out_s * 100 - 1 - EPS) / 100;
    return { film: at.film, clock: at.clock, t_s: round6(s), ...shotOut(shot), name: nameOf(shot), origin: noteOrigin(at.film, s), ...keepableOf(shot), by_s };
  });
}

// The shot a note points at, or null: when it points at none, or the film's list is gone. read: how to read a
// film's list, for one who asks about many notes at once.
export function shotOfNote(store, project, origin, { read = (q) => readSentFilmTimeline(store, project, q) } = {}) {
  const o = parseNoteOrigin(origin);
  if (!o) return null;
  let tl;
  try { tl = read({ name: o.film }); } catch { return null; }
  const shot = tl.sent ? shotAt(tl.shots, o.t) : null;
  const over = tl.sent && o.until !== undefined ? shotsOver(tl, o.t, o.until) : [];
  return shot ? { film: tl.name, clock: clockOf(o.t), ...shotOut(shot), ...keepableOf(shot), ...(over.length ? { shots: over.map((x) => ({ ...shotOut(x), ...keepableOf(x) })) } : {}) } : null;
}

// Where a comment was written, for an agent that reads it: the cut and its clock, with the part, the shot and what
// plays there where the cut's list says; or the version an agent made, and the second of it. null: it was written on
// neither. shown: whether this reader may have a range of a clip; one it may not is left out, never said to be there.
export function placeOfNote(store, project, origin, { shown = () => true, ...how } = {}) {
  const made = typeof origin === 'string' ? /^made:(b\d+):(\d+(?:\.\d+)?)$/.exec(origin) : null;
  if (made) return { version: made[1], at: clockOf(Number(made[2])), t_s: Number(made[2]) };
  const o = parseNoteOrigin(origin);
  if (!o) return null;
  const s = shotOfNote(store, project, origin, how);
  return {
    cut: o.film, at: clockOf(o.t), t_s: o.t, ...(o.until === undefined ? {} : { until: clockOf(o.until), until_s: o.until }),
    ...(s ? { part: s.part, shot: s.shot, row: s.row } : {}),
    ...(s?.range && shown(s.range) ? { clip: s.range } : {}),
    ...(s?.shots ? { shots: s.shots.map((x) => x.shot) } : {}),
  };
}
