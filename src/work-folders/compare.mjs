// A followed version's movie beside the movie of the version before: what is asked of the movie
// comparison (../movie-compare.mjs, called here and changed nowhere) and how its answer is read.
// What it finds is a warning on the version: nothing is refused.
//
// What is asked is built from the two versions' shot lists as the follower matched them
// (changes.mjs), each shot with its seconds in its own movie:
//   - a shot that is the same, or only moved, is compared with itself where it now lies: same;
//   - a shot whose range changed is compared over the part of its source both versions play
//     (same), and what it plays beyond that is new;
//   - a shot shown another way (transition, scale, speed, reframe) is expected to change;
//   - a shot the version before did not have is new.
// A shot that does not play its source range as it is (a speed other than 100, or a place whose
// length is not its range's) cannot be laid over itself by source time: it is compared whole, and
// expected to change when its range, its length or how it is shown differs.
//
// Sound is compared only where a shot lies at the same seconds in both movies. Sound that is not
// the shot's own (music, a voice laid over) does not move with the shot, and nothing here can
// tell which sound is the shot's: a shot that lies elsewhere is compared by its picture alone,
// and the answer counts how many were.
//
// The comparison keeps its answer where any agent of the project may read it, so it is handed no
// word of the file: shots, titles and meant stretches go by their number, a rendered piece by a
// number that stands for its file. The owner's read puts the words back.
import fs from 'node:fs';
import { withQos } from '../media.mjs';
import { compareVersionMovies } from '../movie-compare.mjs';
import { formatClock } from '../export-checks.mjs';
import { SHOWN } from './changes.mjs';
import { pieceKey } from './extras.mjs';

// How many stretches a read for an agent lists; the counts say how many there are.
export const MAX_STRETCHES = 200;

const round6 = (x) => Math.round(x * 1e6) / 1e6;
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const ranged = (s) => typeof s.in === 'number' && typeof s.out === 'number' && s.out > s.in;
const lengthOf = (x) => x[1] - x[0];

// The pairs of stretches to compare: { pairs, picture_only }. now and was are the two versions'
// shots, changes what happened to each shot of now (changes.mjs), nowAt and wasAt each shot's
// [from, to] in its own movie, frame one frame in seconds, and the two lengths the movies' own.
export function pairsOf({ now, was, changes, nowAt, wasAt, frame, oldLength, newLength }) {
  const near = frame + 1e-6;
  const pairs = [];
  let pictureOnly = 0;
  // Whether a shot plays its source range as it is.
  const asItIs = (s, at) => ranged(s) && (s.speed === undefined || s.speed === 100) && Math.abs(lengthOf(at) - (s.out - s.in)) <= near;
  const fresh = (id, n) => {
    const nn = [Math.max(0, n[0]), Math.min(n[1], newLength)];
    if (lengthOf(nn) > 0) pairs.push({ id, new: nn.map(round6), expect: 'new' });
  };
  // Only what both movies hold of a pair is compared: a movie may begin after a shot does, or end before it.
  const both = (id, o, n, expect) => {
    const head = Math.max(0, -o[0], -n[0]);
    const oo = [o[0] + head, Math.min(o[1], oldLength)];
    const nn = [n[0] + head, Math.min(n[1], newLength)];
    if (expect === 'same') {
      const len = Math.min(lengthOf(oo), lengthOf(nn));
      oo[1] = oo[0] + len;
      nn[1] = nn[0] + len;
    }
    if (lengthOf(oo) <= 0 || lengthOf(nn) <= 0) return;
    const sound = Math.abs(oo[0] - nn[0]) <= near;
    if (!sound) pictureOnly++;
    pairs.push({ id, old: oo.map(round6), new: nn.map(round6), expect, ...(sound ? {} : { sound: false }) });
  };
  now.forEach((a, i) => {
    const n = nowAt[i];
    const c = changes[i];
    const id = `shot ${i + 1}`;
    if (c.change === 'new') { fresh(id, n); return; }
    const b = was[c.was];
    const o = wasAt[c.was];
    const shownAnotherWay = Boolean(c.adjusted?.length);
    if (asItIs(a, n) && asItIs(b, o)) {
      // The part of the source both versions play, where each movie has it.
      const from = Math.max(a.in, b.in);
      const to = Math.min(a.out, b.out);
      const nn = [n[0] + (from - a.in), n[0] + (to - a.in)];
      both(id, [o[0] + (from - b.in), o[0] + (to - b.in)], nn, shownAnotherWay ? 'changed' : 'same');
      if (from - a.in > near) fresh(`${id} head`, [n[0], nn[0]]);
      if (a.out - to > near) fresh(`${id} tail`, [nn[1], n[1]]);
      return;
    }
    const rangeChanged = c.change === 'trimmed' || c.trimmed === true;
    const sameLength = Math.abs(lengthOf(n) - lengthOf(o)) <= near;
    both(id, o, n, !rangeChanged && !shownAnotherWay && sameLength ? 'same' : 'changed');
  });
  return { pairs, picture_only: pictureOnly };
}

// What the comparison is asked for one version against the one before: the pairs, the stretches
// the newer file means to change, both versions' rendered pieces, and the newer version's shots
// and titles for what its list promises. No word of either file is in it.
export function askOf({ version, before, now, was, changes, nowAt, wasAt, frame, oldLength, newLength, lists, listsBefore }) {
  const { pairs, picture_only } = pairsOf({ now, was, changes, nowAt, wasAt, frame, oldLength, newLength });
  const files = [...new Set([...(listsBefore.pieces ?? []), ...(lists.pieces ?? [])].map(pieceKey))].sort();
  const piece = (p) => ({ from_s: p.from_s, to_s: p.to_s, file: `#${files.indexOf(pieceKey(p)) + 1}` });
  return {
    version, before, pairs, picture_only,
    meant: (lists.meant ?? []).map((m, i) => ({ from_s: m.from_s, to_s: m.to_s, what: `meant ${i + 1}` })),
    pieces: { old: (listsBefore.pieces ?? []).map(piece), new: (lists.pieces ?? []).map(piece) },
    shots: now.map((s, i) => ({
      id: `shot ${i + 1}`, from_s: round6(nowAt[i][0]), to_s: round6(nowAt[i][1]),
      ...Object.fromEntries(SHOWN.filter((k) => s[k] !== undefined).map((k) => [k, s[k]])),
    })),
    titles: (lists.titles ?? []).map((t, i) => ({ id: `title ${i + 1}`, from_s: t.from_s, to_s: t.to_s })),
  };
}

const COUNTED = ['pairs', 'new_stretches', 'uncovered', 'gone', 'piece_missing', 'promised_not_seen', 'promised_seen', 'not_measured'];
// How much of each thing an answer holds.
export const countsOf = (r) => ({
  changed_not_said: r.changed_not_said ?? 0, said_not_changed: r.said_not_changed ?? 0,
  ...Object.fromEntries(COUNTED.map((k) => [k, Array.isArray(r[k]) ? r[k].length : 0])),
  picture_only: r.picture_only ?? 0,
});

// The comparison itself, in the background: what is kept on the version, or null when it was
// stopped before it ended. With either movie gone from its folder it says so and measures nothing.
export async function runCompare(store, project, { ask, oldMovie, newMovie, names }, signal) {
  const began = Date.now();
  const { picture_only, ...asked } = ask;
  for (const [file, name] of [[newMovie, names.now], [oldMovie, names.before]]) {
    if (!fs.existsSync(file)) return { status: 'not compared', line: `the movie of ${name} is no longer in its folder, so the two movies are not compared` };
  }
  const report = await withQos('background', () => compareVersionMovies(store, project, { ...asked, oldMovie, newMovie, signal }));
  // A stopped read of a movie may come back short, not refused: it is never kept as an answer.
  if (signal?.aborted) return null;
  const { project: _p, states: _s, stored, ...answer } = report;
  return { status: 'done', ...answer, picture_only, ran: !stored, took_ms: Date.now() - began };
}

// An answer where the two lists say themselves that the sound differs: a stretch that changed in nothing else is as said.
export function soundSaid(r) {
  const only = (p) => p.verdict === 'changed_not_said' && !p.length_changed && p.stretches?.length && p.stretches.every((s) => s.by.every((b) => b === 'sound'));
  const pairs = (r.pairs ?? []).map((p) => (only(p) ? { ...p, verdict: 'as_said' } : p));
  return { ...r, pairs, changed_not_said: pairs.filter((p) => p.verdict === 'changed_not_said').length };
}

// The stretches an answer flags, by number and seconds alone: what an agent may read of it.
export function flaggedOf(r) {
  const out = [];
  const at = (x) => ({ from_s: x[0], to_s: x[1] });
  for (const p of r.pairs ?? []) {
    if (p.verdict === 'changed_not_said') {
      if (p.stretches?.length) for (const s of p.stretches) out.push({ kind: 'changed_not_said', id: p.id, ...at(s.new), by: s.by });
      else out.push({ kind: 'changed_not_said', id: p.id, ...at(p.new), by: ['length'] });
    } else if (p.verdict === 'said_not_changed') out.push({ kind: 'said_not_changed', id: p.id, ...at(p.new) });
  }
  for (const p of r.piece_missing ?? []) out.push({ kind: 'piece_missing', ...at(p.new) });
  for (const p of r.promised_not_seen ?? []) out.push({ kind: 'promised_not_seen', id: p.id, promised: p.kind, ...(p.at_s !== undefined ? { at_s: p.at_s } : { from_s: p.from_s, to_s: p.to_s }) });
  for (const s of r.uncovered ?? []) out.push({ kind: 'uncovered', ...at(s) });
  return out.slice(0, MAX_STRETCHES);
}

// The answer with the words of the two files put back, for the owner: what each meant stretch,
// rendered piece and title is called. lists and listsBefore are the two versions' own lists.
export function withWords(r, { lists, listsBefore }) {
  const files = [...new Set([...(listsBefore.pieces ?? []), ...(lists.pieces ?? [])].map(pieceKey))].sort();
  const all = [...(lists.pieces ?? []), ...(listsBefore.pieces ?? [])];
  const pieceOf = (stand) => {
    const key = files[Number(String(stand ?? '').replace(/^(piece:)?#/, '')) - 1];
    const p = key === undefined ? null : all.find((x) => pieceKey(x) === key);
    return p ? { file: p.file, what: p.what ?? null } : null;
  };
  const numbered = (id, list) => list?.[Number(String(id ?? '').split(' ')[1]) - 1] ?? null;
  const pair = (p) => ({
    ...p,
    ...(p.meant !== undefined ? { meant: numbered(p.meant, lists.meant)?.what ?? null } : {}),
    ...(p.piece !== undefined ? { piece: pieceOf(p.piece) } : {}),
  });
  const title = (t) => (t.kind === 'title' ? { ...t, what: numbered(t.id, lists.titles)?.what ?? null } : t);
  return {
    ...r,
    ...(r.pairs ? { pairs: r.pairs.map(pair) } : {}),
    ...(r.piece_missing ? { piece_missing: r.piece_missing.map(({ line: _l, ...p }) => ({ ...p, ...(pieceOf(p.file) ?? { file: null, what: null }) })) } : {}),
    ...Object.fromEntries(['promised_not_seen', 'promised_seen', 'not_measured'].filter((k) => r[k]).map((k) => [k, r[k].map(title)])),
  };
}

// One plain line for an answer.
export function compareLine(names, r) {
  if (r.status === 'failed') return `the movie of ${names.now} could not be compared with the movie of ${names.before}: ${r.error}`;
  if (r.status !== 'done') return r.line;
  const n = countsOf(r);
  const said = [
    ...(n.changed_not_said ? [`${plural(n.changed_not_said, 'stretch', 'stretches')} changed that the file does not say`] : []),
    ...(n.said_not_changed ? [`${plural(n.said_not_changed, 'change')} the file says ${n.said_not_changed === 1 ? 'is' : 'are'} not seen`] : []),
    ...(n.piece_missing ? [`${plural(n.piece_missing, 'rendered piece')} of ${names.before} ${n.piece_missing === 1 ? 'is' : 'are'} not in it as before`] : []),
    ...(n.promised_not_seen ? [`${plural(n.promised_not_seen, 'thing')} the file's list says ${n.promised_not_seen === 1 ? 'is' : 'are'} not in the movie`] : []),
  ];
  const tail = [
    ...(n.uncovered ? [`${plural(n.uncovered, 'stretch', 'stretches')} of the movie no shot of the file covers`] : []),
    ...(n.picture_only ? [`${plural(n.picture_only, 'shot')} that ${n.picture_only === 1 ? 'lies' : 'lie'} elsewhere compared by picture alone`] : []),
  ];
  const clean = n.pairs ? `${plural(n.pairs, 'stretch', 'stretches')} compared, all as the file says` : `no shot of ${names.before} is in it, so no stretch was compared`;
  return `the movie of ${names.now} against the movie of ${names.before}: ${said.length ? said.join('; ') : clean}${tail.length ? ` (${tail.join('; ')})` : ''}`;
}

// One line for each kind of thing an answer warns of: [{ kind, count, reason }]. Shots go by
// their number and times by the movie's clock: no word of the file is in a line.
export function compareProblems(names, r) {
  if (r.status === 'failed') return [{ kind: null, count: 0, reason: compareLine(names, r) }];
  if (r.status !== 'done') return [];
  const lead = `the movie of ${names.now} against the movie of ${names.before}`;
  const more = (n) => (n > 1 ? ` (and ${n - 1} more of this kind)` : '');
  const span = (x) => `${formatClock(x[0])} to ${formatClock(x[1])}`;
  const out = [];
  const unsaid = (r.pairs ?? []).filter((p) => p.verdict === 'changed_not_said');
  if (unsaid.length) {
    const p = unsaid[0];
    const s = p.stretches?.[0];
    out.push({ kind: 'changed_not_said', count: unsaid.length, reason: `${lead}: ${p.id} changed and the file does not say so, ${s ? `its ${s.by.join(' and ')} at ${span(s.new)}` : `its length, at ${span(p.new)}`}${more(unsaid.length)}` });
  }
  const unseen = (r.pairs ?? []).filter((p) => p.verdict === 'said_not_changed');
  if (unseen.length) {
    const p = unseen[0];
    out.push({ kind: 'said_not_changed', count: unseen.length, reason: `${lead}: the file says ${p.id} changed, and at ${span(p.new)} it looks and sounds as it did${more(unseen.length)}` });
  }
  if (r.piece_missing?.length) {
    const p = r.piece_missing[0];
    out.push({ kind: 'piece_missing', count: r.piece_missing.length, reason: `${lead}: a rendered piece of ${names.before} is not in it as it was, at ${span(p.new)}${more(r.piece_missing.length)}` });
  }
  if (r.promised_not_seen?.length) {
    const p = r.promised_not_seen[0];
    const what = { dissolve: 'a dissolve', reframe_move: 'a moving reframe', title: 'a title' }[p.kind] ?? p.kind;
    const where = p.at_s !== undefined ? formatClock(p.at_s) : span([p.from_s, p.to_s]);
    out.push({ kind: 'promised_not_seen', count: r.promised_not_seen.length, reason: `the movie of ${names.now}: the file says ${what} at ${where}, and the movie does not show it${more(r.promised_not_seen.length)}` });
  }
  return out;
}
