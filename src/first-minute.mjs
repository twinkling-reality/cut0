// Small first: a cut of over LONG_S whose first minute has no yes from the person. Whoever would send, offer or post it hears so in a plain
// line, with the call that sends its first minute alone. It is a warning: sent again on purpose the whole goes out.
//
//   firstMinute(store, project, { root })   -> { of(cut), standing() }
//     of({ long_s, rows, pics, self })      what they said of the first minute as this cut has it:
//                                           { says: 'yes' | 'no' | null, end_s, id?, text?, cut?, changed?, small }
//   endOf(ends, long_s)                     where a first minute stops: at the end of a shot, the one nearest to a minute
//   rowsOfCut(tl)                           the rows of a cut (sent-films.mjs readSentFilmTimeline, with lists), in seconds of the film
//   smallFirst(is, { long_s, call, again }) the line for an agent, or null where there is nothing to say
//   smallFirstOf(store, project, shots, …) the same of shots offered or written out through cut0's tools
//
// Their yes is a verdict as any other: to the stretch from the start of a cut, to a cut as a whole, or to a version they picked. It holds for every
// cut whose first minute shows and sounds the same, and no more once anything in it is another. The newest word counts.
import fs from 'node:fs';
import path from 'node:path';
import { copyIndexOf } from './copies.mjs';
import { formatClock } from './clock.mjs';
import { quoted } from './agent-loop/words.mjs';
import { parseEditTableTsv } from './edit-table-parse.mjs';
import { marksOf } from './loudness-marks.mjs';
import { parseNoteOrigin } from './note-origin.mjs';
import { round6 } from './records.mjs';
import { inferProjectRoot, readSentFilmTimeline } from './sent-films.mjs';
import { readProjectFormat } from './work-folders/project-format.mjs';
import { shotsOfVersion } from './before-laid.mjs';
import { andSo, wording } from './whose-words.mjs';

export const LONG_S = 75; export const MINUTE_S = 60;
const LEAST_S = 30; // a shot that ends sooner ends no first minute
const NEAR_S = 0.06; // one list counts in frames, another in seconds
const clock = (s) => formatClock(s, { hours: true, floor: true });

export function endOf(ends, long_s = Infinity) {
  if (long_s <= LONG_S) return long_s; const fit = ends.filter((t) => t >= LEAST_S && t <= LONG_S && t < long_s - 0.5); if (!fit.length) return MINUTE_S;
  return fit.reduce((best, t) => (Math.abs(t - MINUTE_S) < Math.abs(best - MINUTE_S) ? t : best));
}

const LOOKS = ['framing', 'scale', 'pos_x', 'pos_y', 'crop_l', 'crop_r', 'crop_t', 'crop_b', 'speed'];
const plain = (v) => { const t = String(v ?? '').trim(); return t !== '' && Number.isFinite(Number(t)) ? String(Number(t)) : t; };
const looksOf = (r) => LOOKS.map((k) => (k === 'speed' ? plain(r.speed || 100) : k === 'scale' ? plain(r.scale || 100) : k === 'framing' ? String(r.framing || 'fill') : plain(r[k] || 0))).join(',');
export function rowsOfCut(tl) {
  return (tl?.parts ?? []).filter((p) => p.list && fs.existsSync(p.list)).flatMap((p) => parseEditTableTsv(fs.readFileSync(p.list, 'utf8')).rows.filter((r) => r.rec_out > r.rec_in && r.kind !== 'gap').map((r) => {
    const at = (f) => p.start_s + f / tl.fps;
    return { kind: r.kind, of: tl.clip_of?.(r.file, r.media) ?? (r.file || r.media || r.text || ''), from: at(r.rec_in), to: at(r.rec_out), in: r.src_in ?? null, rate: r.src_out > r.src_in ? (r.src_out - r.src_in) / ((r.rec_out - r.rec_in) / tl.fps) : 0, look: looksOf(r), level: r.level_db === 'mute' ? 'mute' : plain(r.level_db || 0), keys: marksOf(r.keys).map(([f, db]) => [at(f), db]), text: r.kind === 'title' ? String(r.note ?? r.text ?? '') : '' };
  }));
}
// What a cut shows and sounds like up to a second, a line for each row: two cuts with the same lines are the same till there.
function sameTill(a, b, end, one) {
  const of = (rows) => rows.filter((r) => r.from < end - NEAR_S).sort((x, y) => x.kind.localeCompare(y.kind) || x.from - y.from || String(one(x.of)).localeCompare(String(one(y.of))));
  const [x, y] = [of(a), of(b)]; const near = (p, q) => Math.abs(p - q) < NEAR_S; const level = (r, t) => { const { keys } = r; if (!keys.length) return 0; const i = keys.findIndex(([at]) => at > t); if (i === 0) return keys[0][1]; if (i < 0) return keys.at(-1)[1]; const [[p, m], [q, n]] = [keys[i - 1], keys[i]]; return m + ((n - m) * (t - p)) / (q - p); };
  return x.length === y.length && x.every((r, i) => {
    const s = y[i]; const [e, f] = [Math.min(end, r.to), Math.min(end, s.to)]; const at = [...r.keys, ...s.keys].map(([t]) => t).filter((t) => t >= r.from && t <= e);
    return r.kind === s.kind && one(r.of) === one(s.of) && near(r.from, s.from) && near(e, f) && near(r.in ?? 0, s.in ?? 0) && Math.abs(r.rate - s.rate) < 0.02 && r.look === s.look && r.level === s.level && r.text === s.text && [r.from, ...at, e].every((t) => Math.abs(level(r, t) - level(s, t)) < 0.6);
  });
}
// Where only the clips are known, as of a version that is no list: by those.
const picsOnly = (rows) => rows.filter((r) => r.kind === 'pic').map((r) => ({ ...r, look: '', level: '', keys: [], text: '' }));
export const picsOf = (shots) => shots.map((s) => ({ kind: 'pic', of: s.asset, from: s.at_s, to: s.at_s + s.out_s - s.in_s, in: s.in_s, rate: 1 }));

export function firstMinute(store, project, { root = null, cutOf = (name) => readSentFilmTimeline(store, project, { name, root, lists: true }), reader = null } = {}) {
  const { canonicalOf } = copyIndexOf(store, project); const one = (id) => canonicalOf.get(id) ?? id; let list = null;
  // What they said of the first minute of a cut or a version, the newest first, each with what it was said of.
  function standing() {
    if (list) return list; const cuts = new Map(); const rowsOf = (name) => { if (!cuts.has(name)) { const b = /^b\d+$/.test(name) ? store.getBranch(name) : null; if (b) { const rows = b.project === project ? picsOf(shotsOfVersion(store, b)) : []; cuts.set(name, { rows, pics: true, long_s: rows.at(-1)?.to ?? 0, ends: rows.map((r) => r.to) }); return cuts.get(name); } const tl = cutOf(name); const rows = tl?.sent === false ? [] : rowsOfCut(tl); cuts.set(name, { rows, long_s: tl?.duration_s ?? 0, ends: rows.filter((r) => r.kind === 'pic').map((r) => r.to) }); } return cuts.get(name); };
    const all = store.listPrecedents({ project, status: 'standing' }).filter((p) => ['pick', 'rejection'].includes(p.kind) && ['owner', 'relayed'].includes(p.voice) && !p.superseded_by);
    const num = (p) => Number(String(p.id).slice(1)); all.sort((a, b) => String(b.time ?? '').localeCompare(String(a.time ?? '')) || num(b) - num(a));
    list = all.flatMap((p) => {
      const base = { id: p.id, says: p.kind === 'pick' ? 'yes' : 'no', text: (reader?.owner || (p.class ?? 'D') === 'D' || reader?.seen?.(project, p.class)) ? p.words?.text ?? p.text ?? null : null, ...wording(p), time: p.time ?? null }; const on = parseNoteOrigin(p.origin); const whole = /^cut:(.+)$/.exec(p.origin ?? '')?.[1] ?? null;
      if (on) return on.t <= 1 && on.until >= LEAST_S ? [{ ...base, cut: on.film, end_s: on.until, pics: /^b\d+$/.test(on.film), rows: () => rowsOf(on.film).rows }] : [];
      // Of a cut as a whole a yes is one to its first minute too; a no to all of it says nothing of where it is wrong.
      if (whole) { const small = rowsOf(whole).long_s <= LONG_S; return base.says === 'yes' || small ? [{ ...base, cut: whole, end_s: endOf(rowsOf(whole).ends, rowsOf(whole).long_s), rows: () => rowsOf(whole).rows }] : []; }
      const versions = [...new Set((base.says === 'yes' ? [p.pick] : p.rejected ?? []).map((x) => x?.id ?? x?.option).filter((id) => /^b\d+$/.test(id ?? '')))];
      return versions.flatMap((id) => { const { rows, ends, long_s } = rowsOf(id); return rows.length ? [{ ...base, cut: id, end_s: endOf(ends, long_s), rows: () => rows, pics: true }] : []; });
    });
    return list;
  }
  return {
    standing,
    of({ long_s, rows, pics = false, self = null }) {
      const ends = rows.filter((r) => r.kind === 'pic').map((r) => r.to); const end_s = round6(endOf(ends, long_s)); const small = long_s <= LONG_S; let was = null;
      for (const s of standing()) {
        const its = s.rows(); if (!its.length) continue; const [a, b] = pics || s.pics ? [picsOnly(rows), picsOnly(its)] : [rows, its];
        if (sameTill(a, b, Math.min(s.end_s, small ? long_s : s.end_s), one)) return { says: s.says, end_s, small, id: s.id, text: s.text, ...(s.by ? { by: s.by } : {}), cut: s.cut, time: s.time };
        if (s.says === 'yes') was ??= s;
      }
      return { says: null, end_s, small, ...(was && was.cut !== self ? { changed: { cut: was.cut, id: was.id } } : {}) };
    },
  };
}

// is: what of() gives. call: what sends the first minute alone. again: how the whole goes out all the same, where it was held up.
export function smallFirst(is, { long_s, call, again = null, name = 'this cut' }) {
  if (!is || is.small || is.says === 'yes' || !(long_s > LONG_S)) return null;
  const why = is.says === 'no' ? `They said no to the first minute of ${name}${andSo(is, (t) => quoted(t, 160))} (${is.id}).`
    : is.changed ? `They said yes to the first minute of ${is.changed.cut}, and in ${name} it is another one now.` : `They have not said yes to the first minute of ${name} yet.`;
  return `Small first. ${why} The whole is ${clock(long_s)} long: show them ${clock(0)} to ${clock(is.end_s)} of it, and the rest once they say yes. ${call}${again ?? ''}`;
}
// The same of shots an agent offers or writes out through cut0's tools, [{ asset, in_s, out_s, at_s }] (before-laid.mjs shotsOfVersion): the line
// with the call that makes a clip of their first minute, which is at most 60 s long, or null. of: what that call shows, as `preview` takes it;
// id: the version they are, where they are one.
export function smallFirstOf(store, project, shots, { of, id = null, reader = null, name = id ?? 'this cut' }) {
  const rows = picsOf(shots); const long_s = rows.at(-1)?.to ?? 0; if (!(long_s > LONG_S)) return null;
  const is = firstMinute(store, project, { reader }).of({ long_s, rows, pics: true, self: id }); const end = Math.min(MINUTE_S, is.end_s);
  const call = `The first minute alone: preview ${JSON.stringify({ project, recipe: 'range', of: { ...of, in: 0, out: end } })}, then board_post with that preview in media.${id ? ` Their yes to it: relay with origin ${JSON.stringify(firstMinuteOrigin(id, end))}.` : ''}`;
  return smallFirst(is, { long_s, call, name });
}
// And of a movie that is shown on the board: where it is one the kit made of the film's lists, or a finished file of them. file: { path, duration }.
export function smallFirstOfMovie(store, project, file, reader = null) {
  if (!(file.duration > LONG_S)) return null; const root = inferProjectRoot(store, project); if (!root || !fs.existsSync(root)) return null;
  const dirs = [readProjectFormat(root, store, project)?.previews_dir ?? 'renders', 'exports'].map((d) => path.join(fs.realpathSync(root), d) + path.sep); if (!dirs.some((d) => file.path.startsWith(d))) return null;
  const name = path.parse(file.path).name.replace(/-phone$/, ''); const sent = readSentFilmTimeline(store, project, { name, root, lists: true }); const tl = sent.sent ? sent : readSentFilmTimeline(store, project, { working: true, root, lists: true });
  // A part of it, or a movie of other lists by now: how it begins is not known.
  if (Math.abs(tl.duration_s - file.duration) > 1) return null;
  const is = firstMinute(store, project, { root, reader }).of({ long_s: tl.duration_s, rows: rowsOfCut(tl), self: name });
  return smallFirst(is, { long_s: tl.duration_s, call: 'The first minute alone, from the folder of the film: cut0 kit send . --first-minute --told "<what they will see and hear in it>".' });
}
export const firstMinuteOrigin = (name, end_s) => `watch:${name}:0.00-${(Math.floor(end_s * 100 + 1e-6) / 100).toFixed(2)}`;
