// Review: what cut0's checks found in the cut, and the notes on the film, opened over the board and
// the numbers are library.js layoutOf's): the ways to choose in plain text on the left, each with
// its count; the chosen row's findings in the middle, a row each with a small picture of the film
// there, its time and what was found, under the name of the part they are in; on the right the
// film's picture at the chosen finding or note, large, with its name, one sentence and its facts
// under it; the commands as key caps bottom right. Same tokens (board.css) and frame (frame.js).
//
// Under CHECKS stand more headings, each built as CHECKS is and each there only when its read
// answers and found something: EXPORT (what the checks of an export found), TASTE (what the
// owner's taste rules flag), FLAGS (stretches of his footage proposed for a hold) and FINAL CUT
// (where what Final Cut stored differs from the cut, and the faults of the cut list; "Matches" on
// the heading when nothing differs).
//
// Where the findings of a kind come in few sentences but for their numbers (pictured), rows would
// repeat them down the box: the middle box is then the things themselves, pictures drawn as the Breakdown draws its
// own (breakdown.js: four across in its measures, shapes kept, the chosen mark, the fade and the
// position bar), one line under each (the time in the film, or a stretch of a clip), and the
// sentence is said once, on the right. FLAGS is always so: its reasons are not shown.
//
// /api/board/export-checks, /api/board/taste, /api/board/flags (a kind's proposals a page at a time,
// when its row is chosen), /api/board/media (the clips' labels, for the rows of FLAGS),
// /api/board/readback, /api/board/edit-table and /api/board/shots (the film's shots: the clip and
// the time inside it at a time in the film, for the exact picture of what names no clip itself).
import { h } from './view.js';
import { frameOf, frameBar, frameLine, viewsRow } from './frame.js';
import { normalize } from './model.js';
import { previewOf, still } from './canvas.js';
import { setPicture } from './picture.js';
import { MOVE, calmNow } from './motion.js';

let R = null;
export const reviewOpen = () => !!R;

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
// A place in the film: 2:14, or 1:02:14 past an hour.
const time = (t) => {
  const s = Math.max(0, Math.round(Number(t) || 0));
  const m = Math.floor(s / 60);
  return m >= 60 ? `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}` : `${m}:${String(s % 60).padStart(2, '0')}`;
};
// An amount of time: 0.4 s, 42 s, 18 min.
const span = (t) => {
  const s = Math.max(0, Number(t) || 0);
  if (s < 10) return `${Math.round(s * 10) / 10} s`;
  if (s < 60) return `${Math.round(s)} s`;
  return `${Math.round(s / 60)} min`;
};
const one = (v) => Math.round(Math.abs(Number(v) || 0) * 10) / 10;
const plural = (n, a, many = `${a}s`) => `${n} ${n === 1 ? a : many}`;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const when = (iso) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return `${d.getDate()} ${MONTHS[d.getMonth()]}, ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};
const JOIN = { audio: 'Between two clips', cut: 'Between two clips', scene: 'Between two parts', song: 'Between two songs' };
const frames = (n) => plural(Math.round(Math.abs(n)), 'frame');
const louder = (d) => `${one(d.delta_lu)} LU ${d.delta_lu < 0 ? 'quieter' : 'louder'}`;

const KINDS = {
  off_beat_cuts: {
    name: 'Cuts off the beat',
    looks: 'A cut that lands more than 2 frames away from the nearest beat of the music playing under it.',
    line: (f) => (num(f.offset_frames) != null ? `${frames(f.offset_frames)} ${f.offset_frames < 0 ? 'before' : 'after'} the beat` : 'No beat near this cut'),
    rows: (f) => [
      num(f.offset_frames) != null && ['Off by', `${frames(f.offset_frames)} ${f.offset_frames < 0 ? 'before' : 'after'} the beat`],
      num(f.offset_s) != null && ['That is', `${one(f.offset_s)} s`],
      num(f.nearest_beat_s) != null && ['Beat at', time(f.nearest_beat_s)],
    ],
  },
  join_level_jump: {
    name: 'Level jumps at a join',
    looks: 'Where one clip, part or song meets the next, the sound level changes by more than 8 LU in an instant.',
    line: (f) => { const d = f.detail ?? f; return `${louder(d)}${d.join_kind === 'song' ? ' at a song change' : d.join_kind === 'scene' ? ' into a new part' : ''}`; },
    rows: (f) => { const d = f.detail ?? f; return [['Jump', louder(d)], JOIN[d.join_kind] && ['Join', JOIN[d.join_kind]]]; },
  },
  loudness_jumps: {
    name: 'Loudness jumps',
    looks: 'Where one clip or part meets the next, the sound level changes by more than 8 LU in an instant.',
    line: (f) => `${louder(f)} at a cut`,
    rows: (f) => [['Jump', louder(f)], JOIN[f.boundary] && ['Join', JOIN[f.boundary]]],
  },
  gaps: {
    name: 'Gaps',
    looks: 'An empty stretch on the main storyline, where nothing plays and the picture goes black.',
    line: (f) => `Gap of ${span(f.duration_s)}`,
    rows: (f) => [['Length', `${span(f.duration_s)}${num(f.frames) != null ? `, ${frames(f.frames)}` : ''}`]],
  },
  flash_frames: {
    name: 'Flash frames',
    looks: 'A clip shorter than 4 frames: too short to read as a shot, it flashes past.',
    line: (f) => `A clip of only ${frames(f.frames)}`,
    rows: (f) => [['Length', frames(f.frames)]],
  },
  duplicate_footage: {
    name: 'Footage used twice',
    looks: 'The same stretch of one clip appears twice in the film.',
    line: (f) => `${span(f.detail?.overlap?.duration_s)} of one clip, used twice`,
    rows: (f) => [
      ['Shared', span(f.detail?.overlap?.duration_s)],
      f.ranges?.[1] && ['Again at', `${time(f.ranges[1].film_in_s)}${f.ranges[1].scene_name ? ` in ${f.ranges[1].scene_name}` : ''}`],
    ],
  },
  adjacent_same_moment: {
    name: 'Same moment twice',
    looks: 'Two clips back to back that show the same moment: the same stretch of one clip, one detected moment, or two takes within 3 s with the same words.',
    line: (f) => sameShort(reasonOf(f)),
    rows: (f) => [reasonOf(f) && ['Why', cap(reasonOf(f))]],
  },
  weak_drop_pick: {
    name: 'Drop on a quiet shot',
    looks: 'A drop, lift or accent in the song lands on a still or quiet shot, or on a gap.',
    line: (f) => `The ${f.detail?.mark_kind ?? 'drop'} lands on a quiet shot`,
    rows: (f) => [['Mark', cap(f.detail?.mark_kind ?? 'drop')], reasonOf(f) && ['Why', cap(reasonOf(f))]],
  },
  song_fade_cut: {
    name: 'Song change by fade',
    looks: 'One song fades out and the next fades in with nothing carrying across: no crossfade and no bridge.',
    line: (f) => `Out over ${span(f.detail?.fade_out_s)}, in over ${span(f.detail?.fade_in_s)}`,
    rows: (f) => [['Fade out', span(f.detail?.fade_out_s)], ['Fade in', span(f.detail?.fade_in_s)], num(f.detail?.gap_s) && ['Silence', span(f.detail.gap_s)]],
  },
  camera_clash: {
    name: 'Camera jump',
    looks: "A cut from one camera's footage to another's with no transition, sound bridge or music carrying it.",
    line: (f) => `Cut to ${f.detail?.to_camera ?? 'another camera'}`,
    rows: (f) => [['From', f.detail?.from_camera], ['To', f.detail?.to_camera]],
  },
  placeholder_done: {
    name: 'Placeholder left in',
    looks: 'A part marked done or exported still holds a gap, a stand-in title, a todo marker or a held note.',
    line: (f) => ({ gap: 'A gap left in', 'stand-in': 'A stand-in left in', marker: 'A todo marker left in', 'held-note': 'A held note left in' }[f.detail?.placeholder_kind] ?? 'A placeholder left in'),
    rows: (f) => [f.detail?.status && ['Part is', f.detail.status]],
  },
  mid_word_cut: {
    name: 'Cut mid-word',
    looks: "A clip's sound starts or ends inside a word someone is saying.",
    line: (f) => `Sound ${f.detail?.edge === 'in' ? 'starts' : 'ends'} mid-word`,
    rows: (f) => [['Edge', f.detail?.edge === 'in' ? 'Where the clip starts' : 'Where the clip ends']],
  },
  unducked_music: {
    name: 'Music over speech',
    looks: 'Music stays louder than -4 dB for half a second or more while someone is speaking.',
    line: (f) => `Music up over ${span(f.detail?.overlap_s)} of speech`,
    rows: (f) => [['Music at', `${Math.round((f.detail?.music_db ?? 0) * 10) / 10} dB`], ['Over', `${span(f.detail?.overlap_s)} of speech`]],
  },
  song_mid_phrase_cut: {
    name: 'Music cut mid-phrase',
    looks: 'A song comes in or goes out in the middle of a musical phrase, not at a phrase start, an ending, a drop or a crossfade.',
    line: (f) => `Music ${f.detail?.edge === 'entry' ? 'comes in' : 'goes out'} mid-phrase`,
    rows: (f) => [['Music', f.detail?.edge === 'entry' ? 'Comes in' : 'Goes out'], num(f.detail?.song_at_s) != null && ['Song at', time(f.detail.song_at_s)]],
  },
  clipped_before_payoff: {
    name: 'Cut before the payoff',
    looks: 'A clip ends up to 4 s before a moment it was building to has finished, a payoff noted on that clip.',
    line: (f) => `Ends ${span(f.detail?.clipped_by_s)} before its payoff`,
    rows: (f) => [['Short by', span(f.detail?.clipped_by_s)], (f.detail?.label || f.detail?.kind) && ['Payoff', cap(f.detail.label ?? f.detail.kind)]],
  },
  outside_group_face: {
    name: 'Face outside the group',
    looks: 'A face seen in only one clip, not one of the people who recur across the film.',
    line: () => 'A face seen nowhere else',
    rows: (f) => [num(f.detail?.recurring_group_size) != null && ['Group', plural(f.detail.recurring_group_size, 'recurring face')]],
  },
};
const ALIAS = { clip_used_twice: 'duplicate_footage' };
const NOT_CHECKS = new Set(['song_joins', 'findings', 'total_issues', 'clip_used_twice']);
const cap = (s) => { const t = String(s ?? '').trim(); return t ? t[0].toUpperCase() + t.slice(1) : t; };
const reasonOf = (f) => f.detail?.reason ?? f.reason ?? (typeof f.message === 'string' ? /\(([^)]+)\)\.?$/.exec(f.message)?.[1] : null) ?? null;
const sameShort = (r) => (/overlapping/.test(r ?? '') ? 'Same stretch of one clip' : /detected moment/.test(r ?? '') ? 'Both from one detected moment' : /repeated take/.test(r ?? '') ? 'A take repeated within 2 s' : /speech/.test(r ?? '') ? 'Same words within 3 s' : 'Two clips in a row, one moment');
const words = (k) => cap(String(k).replace(/_/g, ' '));

// The owner's taste rules (src/taste-rules.mjs), each named in film words from that rule's code.
// They flag and never block, so nothing here says how strict they are. What a warning says is the
// read's own sentence.
const TASTE = {
  long_hold_no_payoff: { name: 'Hold with no payoff' },
  person_streak: { name: 'Same person in a row' },
  action_missing_setup_or_payoff: { name: 'Action cut short' },
  posed_smile_on_drop: { name: 'Posed smile on a drop' },
  duplicate_scenery_reveal: { name: 'Same view twice' },
  missing_group_introduction: { name: 'Not introduced yet' },
};
// What the checks of an export look for (src/export-checks.mjs), each named in film words from that
// check's code. What a finding says is the read's own sentence.
const EXPORT = {
  off_beat_cut: { name: 'Cuts off the beat' },
  loudness_jump: { name: 'Level jumps' },
  fade_in_speech: { name: 'Fade inside a line' },
  black_frames: { name: 'Black frames' },
  silent_stretch: { name: 'Silent stretches' },
  music_stops_early: { name: 'Music stops early' },
};
// The kinds of stretch the daemon proposes to flag in the footage (src/flag-proposals.mjs). Why a
// stretch is proposed is not shown: the read words it for a program.
const FLAGS = {
  number_plate: { name: 'Number plates' },
  readable_sign: { name: 'Readable signs' },
  private_talk: { name: 'Private talk' },
  food: { name: 'Food' },
  strangers: { name: 'Strangers' },
};
// Where what Final Cut stored differs from the cut (src/fcp/readback.mjs, a list each), and the
// faults the cut list's own checks find before it goes to Final Cut (src/edit-table.mjs; the
// backend calls the cut list its edit table, a word not shown).
const CUT = {
  missing_in_fcp: { name: 'Missing in Final Cut' },
  extra_in_fcp: { name: 'Extra in Final Cut' },
  frame_drifts: { name: 'Frame drifts' },
  level_mismatches: { name: 'Level mismatches' },
  speed_mismatches: { name: 'Speed mismatches' },
  faults: { name: 'Cut list faults' },
};
const db = (v) => `${Math.round((Number(v) || 0) * 10) / 10} dB`;
const percent = (v) => `${Math.round((Number(v) || 0) * 10) / 10} percent`;
// One difference in a sentence, and its numbers as facts, from the fields of its list.
const DIFFERS = {
  missing_in_fcp: { line: (x) => `Shot ${x.index} is in the cut and not in Final Cut.`, rows: () => [] },
  extra_in_fcp: { line: (x) => `Shot ${x.index} is in Final Cut and not in the cut.`, rows: () => [] },
  frame_drifts: {
    line: (x) => (x.delta_in_frames ? `Shot ${x.index} starts ${frames(x.delta_in_frames)} ${x.delta_in_frames > 0 ? 'late' : 'early'} in Final Cut.` : `Shot ${x.index} is ${frames(x.delta_frames)} ${x.delta_frames > 0 ? 'longer' : 'shorter'} in Final Cut.`),
    rows: (x) => [x.delta_in_frames && ['Starts', `${frames(x.delta_in_frames)} ${x.delta_in_frames > 0 ? 'late' : 'early'}`], x.delta_frames && ['Length', `${frames(x.delta_frames)} ${x.delta_frames > 0 ? 'longer' : 'shorter'}`]],
  },
  level_mismatches: { line: (x) => `Shot ${x.index} plays at ${db(x.stored_db)} in Final Cut, not ${db(x.intended_db)}.`, rows: (x) => [['In the cut', db(x.intended_db)], ['In Final Cut', db(x.stored_db)]] },
  speed_mismatches: { line: (x) => `Shot ${x.index} runs at ${percent(x.stored_speed)} of its speed in Final Cut, not ${percent(x.intended_speed)}.`, rows: (x) => [['In the cut', percent(x.intended_speed)], ['In Final Cut', percent(x.stored_speed)]] },
};
// What each of the cut list's checks faults a piece of it for, to follow "Shot 12" (or "The piece
// here" where the piece is no shot of the film).
const FAULTS = {
  invalid_range: 'ends before it starts',
  overlap: 'overlaps the piece before it',
  gap: 'leaves a hole before it that is not written as a gap',
  two_songs_at_once: 'plays while another song is still playing',
  missing_file: 'has no file',
  rate_conform: 'does not fit its place at the speed it is given',
  source_length: 'runs past the end of its file',
  clip_used_twice: 'uses footage that is used elsewhere too',
  song_played_twice: 'plays a song that plays elsewhere too',
  boundary_continuity: 'does not carry on exactly from the part before it',
  song_real_start: 'starts its song where the song has no real start',
};
// The names and sentences of each heading's kinds; a finding with no heading named is a check's.
const SETS = { export: EXPORT, taste: TASTE, flags: FLAGS, cut: CUT };
const kindOf = (x) => (SETS[x.set] ?? KINDS)[x.kind];

// The daemon's own message, for a kind of check this screen does not know: clip ids out, seconds
// as places in the film.
function plainMessage(m) {
  return String(m ?? '').replace(/\s*\ba[0-9a-f]{16}\b/g, '').replace(/(\d+\.\d{2,})\s?s\b/g, (_, s) => `${one(s)} s`).trim();
}

// ---------- the reads, made into lines ----------

function partOf(x) {
  const p = x?.pin?.part;
  if (p) return { id: p.id ?? null, name: p.name ?? null };
  const r = x?.ranges?.[0] ?? x?.clips?.[0] ?? null;
  const id = x?.scene ?? x?.to_scene ?? r?.scene ?? null;
  const name = x?.scene_name ?? x?.to_scene_name ?? r?.scene_name ?? null;
  return id || name ? { id, name } : null;
}
function placeOf(x) {
  return num(x?.pin?.film_s) ?? num(x?.at_s) ?? num(x?.film_at_s) ?? num(x?.film_in_s) ?? num(x?.ranges?.[0]?.film_in_s) ?? null;
}
function findingOf(kind, x) {
  const k = KINDS[kind];
  const line = k ? k.line(x) : plainMessage(x.message) || words(kind);
  return { kind, film_s: placeOf(x), part: partOf(x), line, rows: k ? k.rows(x).filter((r) => r && r[1]) : [], raw: x };
}
function checksOf(c) {
  const by = new Map();
  const add = (kind, x) => { if (!by.has(kind)) by.set(kind, []); by.get(kind).push(findingOf(kind, x)); };
  for (const f of c?.findings ?? []) add(ALIAS[f.check] ?? f.check, f);
  for (const x of c?.beat_sync?.off_beat_cuts ?? []) add('off_beat_cuts', x);
  if (!by.has('gaps')) for (const x of c?.gaps ?? []) add('gaps', x);
  if (!by.has('flash_frames')) for (const x of c?.flash_frames ?? []) add('flash_frames', x);
  if (c?.counts && !('join_level_jump' in c.counts) && !by.has('loudness_jumps')) for (const x of c?.loudness_jumps ?? []) add('loudness_jumps', x);
  for (const list of by.values()) list.sort((a, b) => (a.film_s ?? 1e12) - (b.film_s ?? 1e12));
  const ran = new Set(Object.keys(c?.counts ?? {}).map((k) => ALIAS[k] ?? k).filter((k) => !NOT_CHECKS.has(k)));
  if ('join_level_jump' in (c?.counts ?? {})) ran.delete('loudness_jumps');
  for (const k of by.keys()) ran.add(k);
  const order = Object.keys(KINDS);
  const rank = (k) => (order.includes(k) ? order.indexOf(k) : order.length);
  const kinds = [...ran].sort((a, b) => (by.get(b)?.length ?? 0) - (by.get(a)?.length ?? 0) || rank(a) - rank(b) || a.localeCompare(b));
  return { by, found: kinds.filter((k) => by.get(k)?.length), nothing: kinds.filter((k) => !by.get(k)?.length) };
}
// The order of the film; what has no place in it last, as it came.
const inFilm = (a, b) => (a.film_s ?? 1e12) - (b.film_s ?? 1e12);
// One read's findings as CHECKS keeps its own: by kind, each kind in film order, the kinds that
// found the most first. `counts`: how many of each kind there are, where the read says so itself
// and gives its findings a page at a time; else those in hand are counted. Nothing when it found
// nothing: its heading is then not there.
function setOf(names, items, counts = null) {
  const by = new Map();
  for (const x of items) { if (!by.has(x.kind)) by.set(x.kind, []); by.get(x.kind).push(x); }
  for (const list of by.values()) list.sort(inFilm);
  const n = (k) => (counts ? num(counts[k]) ?? 0 : by.get(k).length);
  const order = Object.keys(names);
  const rank = (k) => (order.includes(k) ? order.indexOf(k) : order.length);
  const found = (counts ? Object.keys(counts) : [...by.keys()]).filter((k) => n(k) > 0).sort((a, b) => n(b) - n(a) || rank(a) - rank(b) || a.localeCompare(b));
  return found.length ? { names, by, found, n } : null;
}
// A read's own sentence for one finding, without the time it opens with (the row says the time
// above it) and with a long number of seconds said to one place. Its row holds it to two lines;
// the right box says it whole.
const said = (t) => cap(String(t ?? '').replace(/^At \d+(?::\d\d)+(?: in [^,]+)?,\s*/, '').replace(/\d+\.\d{2,}/g, (v) => String(one(v))));
// The kinds of a set drawn as pictures (the chosen one's sentence said once, on the right): a kind
// of one finding, and a kind whose sentences come in few shapes, at most half as many shapes as
// findings, a shape being a sentence with every number in it taken out; as rows they would repeat
// down the box. A kind whose sentences really differ stays rows. Decided from the read in hand,
// kind by kind.
const bare = (s) => String(s ?? '').replace(/\d+(?:[.,:]\d+)*/g, '#').trim();
function pictured(set) {
  const few = (list) => list.length === 1 || new Set(list.map((x) => bare(x.raw.sentence))).size * 2 <= list.length;
  if (set) set.grid = new Set(set.found.filter((k) => few(set.by.get(k))));
  return set;
}
function exportOf(e) {
  const list = (Array.isArray(e?.findings) ? e.findings : []).filter((x) => typeof x?.kind === 'string');
  return pictured(setOf(EXPORT, list.map((x) => ({
    set: 'export', kind: x.kind, film_s: num(x.at_s), part: null, line: said(x.sentence) || (EXPORT[x.kind]?.name ?? words(x.kind)), whole: true,
    rows: num(x.to_s) != null && time(x.to_s) !== time(x.at_s) ? [['Until', time(x.to_s)]] : [], raw: x,
  }))));
}
// The taste read's warnings. The severity most of them carry goes unsaid; another is a fact of its
// warning.
function tasteOf(t) {
  const list = (Array.isArray(t?.warnings) ? t.warnings : []).filter((w) => typeof w?.rule === 'string');
  const n = new Map();
  for (const w of list) n.set(w.severity, (n.get(w.severity) ?? 0) + 1);
  const common = [...n].sort((a, b) => b[1] - a[1])[0]?.[0];
  return pictured(setOf(TASTE, list.map((w) => ({
    set: 'taste', kind: w.rule, film_s: num(w.at_s), part: null, line: said(w.sentence) || (TASTE[w.rule]?.name ?? words(w.rule)), whole: true,
    rows: typeof w.severity === 'string' && w.severity !== common && w.severity !== 'advisory' ? [['Severity', cap(w.severity)]] : [], raw: w,
  }))));
}
// The flags read's counts by kind: how many stretches of each kind are proposed in all. The
// stretches themselves are read a kind at a time (readFlags), so `pages` keeps how far each is read.
// Every kind is drawn as pictures.
function flagsOf(f) {
  const set = setOf(FLAGS, [], f?.counts && typeof f.counts === 'object' ? f.counts : {});
  return set && { ...set, pages: new Map(), grid: new Set(set.found) };
}
// A proposed stretch of a clip: from when to when inside it, and whether it is held already. It is
// of the footage, so it has no place or part in the film.
function flagOf(x) {
  const a = num(x.in_s) ?? 0;
  const b = Math.max(a, num(x.out_s) ?? a);
  return {
    set: 'flags', kind: x.kind, footage: true, film_s: null, part: null, clip: { asset: x.asset, at: a, end: b > a ? b : null },
    range: time(b) === time(a) ? time(a) : `${time(a)} to ${time(b)}`, rows: x.held ? [['Hold', 'Already held']] : [], raw: x,
  };
}
// A fault of the cut list in plain words: the shot it is on, by its number in the film, when the
// piece faulted is a shot the shots read gives; else the piece is no shot (a gap, a sound), and the
// sentence names none: its time says where. A check not named here is said by its own name.
function faultLine(x) {
  const what = FAULTS[x.raw.check];
  if (!what) return cap(words(x.raw.check ?? 'fault'));
  const s = x.shot != null && R?.shots ? R.shots.byRow.get(x.shot) : null;
  return s ? `Shot ${s.index} ${what}.` : `The piece here ${what}.`;
}
// Final Cut: the readback's five lists and the cut list's faults, a row for each that holds
// something. Either read may be the only one that answers. When they hold nothing the heading says
// "Matches" where its count would be, if the readback says all of it matches; else it is not there.
// Each names a shot of the cut by its row and no time (what is only in Final Cut is no shot of the
// cut): where it is in the film comes from the shots, once they are read (placeByShot). A fault's
// piece of the cut list also says where it starts in the film, in frames at the list's rate.
function cutOf(back, table) {
  const items = [];
  for (const kind of Object.keys(DIFFERS)) {
    for (const x of Array.isArray(back?.[kind]) ? back[kind] : []) items.push({ set: 'cut', kind, shot: kind === 'extra_in_fcp' || x.row == null ? null : String(x.row), film_s: null, part: null, line: DIFFERS[kind].line(x), whole: true, rows: DIFFERS[kind].rows(x).filter(Boolean), raw: x });
  }
  const pieces = Array.isArray(table?.rows) ? table.rows : [];
  const fps = num(table?.fps);
  for (const x of Array.isArray(table?.checks?.faults) ? table.checks.faults : []) {
    const piece = x.row == null ? null : pieces.find((r) => String(r?.row) === String(x.row));
    const at = fps > 0 && num(piece?.rec_in) != null ? piece.rec_in / fps : null;
    const item = { set: 'cut', kind: 'faults', shot: x.row == null ? null : String(x.row), film_s: at, part: null, line: '', whole: true, rows: [], raw: x };
    item.line = faultLine(item);
    items.push(item);
  }
  return setOf(CUT, items) ?? (back?.ok === true ? { names: CUT, by: new Map(), found: [], n: () => 0, says: 'Matches' } : null);
}
// The headings under CHECKS, in the order they stand: its key, its name, its reads and what makes
// their answers (one not there yet, or never, is null) into findings by kind.
const MORE = [
  { key: 'export', title: 'Export', reads: [(project) => `/api/board/export-checks?${new URLSearchParams({ project })}`], of: exportOf },
  { key: 'taste', title: 'Taste', reads: [(project) => `/api/board/taste?${new URLSearchParams({ project })}`], of: tasteOf },
  { key: 'flags', title: 'Flags', reads: [(project) => `/api/board/flags?${new URLSearchParams({ project, limit: '1' })}`], of: flagsOf },
  { key: 'cut', title: 'Final Cut', reads: [(project) => `/api/board/readback?${new URLSearchParams({ project })}`, (project) => `/api/board/edit-table?${new URLSearchParams({ project })}`], of: cutOf },
];
// Nothing has run when the daemon measured no cut at all and found nothing.
const nothingRan = (c) => !c || (!(c.findings?.length) && !(c.beat_sync?.total) && !(c.gaps?.length) && !(c.flash_frames?.length) && !(c.counts?.total_issues));

const STATE = (n) => (n.verified ? 'verified' : n.status === 'answered' ? 'answered' : 'open');
const STATES = [['open', 'Open'], ['answered', 'Answered'], ['verified', 'Verified']];
function byOf(b) {
  if (!b || b.kind === 'owner') return 'You';
  if (b.kind === 'critic') return 'cut0 critic';
  return b.role ? cap(b.role) : b.name ? cap(b.name) : 'An agent';
}
function noteOf(n) {
  return { kind: 'note', id: n.id, film_s: num(n.pin?.film_s), part: n.pin?.part ?? (n.scene_name ? { id: n.scene, name: n.scene_name } : null), line: String(n.text ?? '').replace(/\s+/g, ' ').trim(), raw: n };
}

// ---------- open and close ----------

// Opens Review over the board. `onGoto({ part, film_s })` is called on Return with the chosen
// finding's or note's place in the film; `closed` when it closes.
export async function openReview({ api, project, title, film = null, onGoto = null, closed = () => {} } = {}) {
  if (R || !api || !project) return;
  R = {
    api, project, title, onGoto, closed,
    cont: null, notes: null, said: '', checks: { by: new Map(), found: [], nothing: [] },
    // What the reads under CHECKS found, by heading, each once its read has answered.
    more: new Map(),
    // The clips' plain labels by clip, for stretches of the footage: null until asked for.
    labels: null,
    // The film's shots in film order and by row: null until read, false when they cannot be.
    shots: null,
    open: null, row: null, list: [], lines: [], linesH: 0, tiles: false, tl: null, els: new Map(), chosen: 0, unfolded: null, nothingOpen: false, sending: false, rows: [],
    film: null, stills: new Map(), wants: new Map(), asking: false, pics: { stills: new Map(), media: new Map(), row: { byKey: new Map() } }, coming: new Set(),
  };
  const me = R;
  await styled();
  if (R !== me) return;
  build();
  addEventListener('keydown', onKey, true);
  addEventListener('resize', draw);
  draw();
  // The parts, for their pictures: those the film screen holds, else read beside the checks and
  // the notes, and not waited for.
  if (film) me.film = film;
  else api.read(`/api/board/story?${new URLSearchParams({ project })}`).then(normalize).catch(() => false).then((film) => { if (R === me) { me.film = film; relist(); draw(); } });
  // The reads under CHECKS, not waited for. One that is refused or missing (a daemon from before
  // these reads) leaves its heading out, and nothing is said.
  for (const s of MORE) {
    const got = s.reads.map(() => null);
    s.reads.forEach((read, i) => api.read(read(project)).then((x) => {
      if (R !== me) return;
      got[i] = x;
      const set = s.of(...got);
      if (set) me.more.set(s.key, set);
      else me.more.delete(s.key);
      placeByShot();
      if (groupOf(me.row ?? '') === s.key) relist();
      draw();
    }, () => {}));
  }
  // The film's shots, not waited for either. Without them a picture is as exact as its own read
  // makes it.
  api.read(`/api/board/shots?${new URLSearchParams({ project })}`).then((s) => {
    const list = (Array.isArray(s?.shots) ? s.shots : []).filter((x) => typeof x?.clip === 'string' && [x.film_in_s, x.film_out_s, x.source_in_s, x.source_out_s].every((v) => num(v) != null));
    return list.length ? { list, byRow: new Map(list.map((x) => [String(x.row), x])) } : false;
  }, () => false).then((shots) => {
    if (R !== me) return;
    me.shots = shots;
    placeByShot();
    relist();
    draw();
  });
  const [cont, notes] = await Promise.all([
    api.read(`/api/board/continuity?${new URLSearchParams({ project })}`).catch((e) => ({ failed: e?.line ?? '' })),
    api.read(`/api/board/notes?${new URLSearchParams({ project })}`).catch((e) => ({ failed: e?.line ?? '' })),
  ]);
  if (R !== me) return;
  me.cont = cont;
  me.notes = notes;
  me.checks = cont?.failed === undefined ? checksOf(cont) : { by: new Map(), found: [], nothing: [] };
  const open = (notes?.notes ?? []).filter((n) => STATE(n) === 'open').length;
  if (open) { me.open = 'notes'; me.row = 'note:open'; }
  else if (me.checks.found.length) { me.open = 'checks'; me.row = `check:${me.checks.found[0]}`; }
  else { me.open = 'notes'; me.row = (notes?.notes ?? []).length ? `note:${STATE(notes.notes[0])}` : null; }
  relist();
  draw();
}

export function closeReview() {
  if (!R) return;
  clearTimeout(rest);
  clearTimeout(later);
  cancelAnimationFrame(soon);
  rest = later = soon = 0;
  removeEventListener('keydown', onKey, true);
  removeEventListener('resize', draw);
  R.el?.remove();
  document.getElementById('board')?.removeAttribute('aria-hidden');
  const was = R;
  R = null;
  was.closed();
}

// Review's own sheet, and the strong weight its rows are broken in (lines2), once, before it first
// draws.
function styled() {
  const face = getComputedStyle(document.documentElement).getPropertyValue('--face').trim();
  const font = face ? document.fonts.load(`600 13px ${face}`).catch(() => {}) : Promise.resolve();
  if (document.querySelector('link[data-review]')) return font;
  const link = h('link', { rel: 'stylesheet', href: '/review.css', 'data-review': '' });
  const done = new Promise((r) => { link.onload = r; link.onerror = r; });
  document.head.append(link);
  return Promise.all([done, font]);
}

function build() {
  const el = h('section', { class: 'review', 'aria-label': 'Review' });
  const list = h('div', { class: 'rv-list' }, h('div', { class: 'rv-space' }));
  list.addEventListener('scroll', drawSoon, { passive: true });
  el.append(h('header', { class: 'rv-top' }), h('nav', { class: 'rv-groups' }), list, h('div', { class: 'rv-large' }), h('div', { class: 'rv-words' }), h('div', { class: 'rv-commands' }));
  document.body.append(el);
  document.getElementById('board')?.setAttribute('aria-hidden', 'true');
  R.el = el;
  R.parts = { top: el.querySelector('.rv-top'), groups: el.querySelector('.rv-groups'), list, large: el.querySelector('.rv-large'), words: el.querySelector('.rv-words'), commands: el.querySelector('.rv-commands') };
}

// ---------- the rows on the left ----------

function notesList() { return (R.notes?.notes ?? []).map(noteOf); }
function rowsOf() {
  const notes = R.notes?.notes ?? [];
  const noteRows = STATES.map(([k, text]) => ({ key: `note:${k}`, group: 'notes', text, count: notes.filter((n) => STATE(n) === k).length }));
  const checkRows = R.checks.found.map((k) => ({ key: `check:${k}`, group: 'checks', kind: k, text: KINDS[k]?.name ?? words(k), count: R.checks.by.get(k).length }));
  const more = new Map();
  for (const [g, set] of R.more) more.set(g, set.found.map((k) => ({ key: `${g}:${k}`, group: g, kind: k, text: set.names[k]?.name ?? words(k), count: set.n(k) })));
  return { noteRows, checkRows, more };
}
// The heading a row is under, from its key.
const groupOf = (key) => ({ note: 'notes', check: 'checks' }[key.slice(0, key.indexOf(':'))] ?? key.slice(0, key.indexOf(':')));
// The part a finding or note is in: the one its read names, else the film's part that holds its time.
function partIn(x) {
  if (!x || x.part || x.film_s == null || !R.film) return x?.part ?? null;
  const p = R.film.root.children.find((c) => x.film_s >= c.in && x.film_s < c.out);
  return p ? { id: p.id, name: p.name } : null;
}
// The shot a finding or note is in: the one it names by its row, else the one that holds its time
// in the film.
function shotOf(x) {
  if (!R.shots) return null;
  if (x.shot != null) return R.shots.byRow.get(x.shot) ?? null;
  return x.film_s == null ? null : R.shots.list.find((s) => x.film_s >= s.film_in_s && x.film_s < s.film_out_s) ?? null;
}
// What names a shot and no time is where its shot starts in the film, so it stands in the film's
// order under its part as every finding does, once both it and the shots are read (a fault's own
// time from the cut list stays where its piece is no shot). A fault of the cut list then names its
// shot.
function placeByShot() {
  if (!R.shots) return;
  for (const set of R.more.values()) {
    for (const list of set.by.values()) {
      for (const x of list) {
        if (x.shot != null) x.film_s = shotOf(x)?.film_in_s ?? x.film_s;
        if (x.set === 'cut' && x.kind === 'faults') x.line = faultLine(x);
      }
      list.sort(inFilm);
    }
  }
}
// The list in the middle: the chosen row's findings or notes in film order, a row each, the name
// of the part they are in said once above them. Where each sits down the list: a row as high as
// the Library's row of a search result and as far from the next (56 and 8), a part's name as high
// as the Library's heading of a group and as clear above (22 and 10); 32 under the last row, so it
// rests clear of the fade.
const partName = (x) => partIn(x)?.name ?? 'Whole film';
const LINE_H = 56;
const LINE_GAP = 8;
const PART_H = 22;
const PART_GAP = 10;
function relist() {
  const was = R.list[R.chosen];
  const row = R.row ?? '';
  if (row.startsWith('note:')) {
    const k = row.slice(5);
    R.list = notesList().filter((n) => STATE(n.raw) === k).sort((a, b) => (a.film_s ?? 1e12) - (b.film_s ?? 1e12));
  } else if (row.startsWith('check:')) R.list = R.checks.by.get(row.slice(6)) ?? [];
  else R.list = R.more.get(groupOf(row))?.by.get(row.slice(row.indexOf(':') + 1)) ?? [];
  const at = was?.id ? R.list.findIndex((x) => x.id === was.id) : R.list.indexOf(was);
  R.chosen = at >= 0 ? at : clamp(R.chosen, 0, Math.max(0, R.list.length - 1));
  for (const el of R.els.values()) el.remove();
  R.els.clear();
  R.lines = [];
  R.linesH = 0;
  // A kind drawn as pictures is placed as it is drawn (drawTiles).
  const set = R.more.get(groupOf(row));
  R.tiles = !!set?.grid?.has(row.slice(row.indexOf(':') + 1));
  if (R.tiles) return;
  let y = 0;
  // Where no row of the list is in a part (what cannot be placed in the film), the rows stand with
  // no name over them.
  const parted = R.list.some((x) => partIn(x));
  R.list.forEach((x, i) => {
    if (parted && (i === 0 || partName(x) !== partName(R.list[i - 1]))) {
      if (i) y += PART_GAP;
      R.lines.push({ part: partName(x), y, h: PART_H });
      y += PART_H;
    }
    R.lines.push({ i, y, h: LINE_H });
    y += LINE_H + LINE_GAP;
  });
  R.linesH = R.list.length ? y + 32 - LINE_GAP : 0;
}
function pickRow(key) {
  if (R.row === key) return;
  R.row = key;
  R.open = groupOf(key);
  const rows = rowsOf();
  if ((R.open === 'checks' ? rows.checkRows : rows.more.get(R.open) ?? []).findIndex((r) => r.key === key) >= ROWS_SHOWN) R.unfolded = R.open;
  R.chosen = 0;
  R.list = [];
  relist();
  R.parts.list.scrollTop = 0;
  draw();
}
function toggle(g) {
  R.open = R.open === g ? null : g;
  draw();
}
// The rows under CHECKS, and under each heading after it, rest folded as a long group of the
// Library's does: the first ROWS_SHOWN (those that found the most), then one row with the count of
// the rest, which unfolds them; so does moving onto one of them. They fold again when their group
// closes.
const ROWS_SHOWN = 8;

// A kind of flag's stretches are read when its row is chosen, FLAGS_PAGE more each time (the read
// gives the first so many of a kind): again once the last picture in hand comes into view, until a
// page comes back short or the read gives no more at once. One that cannot be read ends there.
const FLAGS_PAGE = 200;
const FLAGS_MOST = 1000;
function readFlags(kind) {
  const set = R.more.get('flags');
  if (!set.pages.has(kind)) set.pages.set(kind, { limit: 0, asking: false, done: false });
  const pg = set.pages.get(kind);
  if (pg.asking || pg.done) return;
  const me = R;
  const limit = Math.min(FLAGS_MOST, pg.limit + FLAGS_PAGE);
  pg.asking = true;
  me.api.read(`/api/board/flags?${new URLSearchParams({ project: me.project, kind, limit: String(limit) })}`).then((f) => {
    if (R !== me) return;
    const list = (Array.isArray(f?.flags) ? f.flags : []).filter((x) => x?.kind === kind && typeof x.asset === 'string');
    Object.assign(pg, { limit, asking: false, done: list.length < limit || limit >= FLAGS_MOST });
    set.by.set(kind, list.map(flagOf));
    if (me.row === `flags:${kind}`) { relist(); draw(); }
  }, () => { if (R === me) { Object.assign(pg, { asking: false, done: true }); draw(); } });
}
// The kind of flag whose stretches the middle box shows.
const flagKind = () => (R.row?.startsWith('flags:') && R.more.has('flags') ? R.row.slice(6) : null);
function readLabels() {
  if (R.labels) return;
  const me = R;
  me.labels = new Map();
  (async () => {
    for (let got = 0; ;) {
      const r = await me.api.read(`/api/board/media?${new URLSearchParams({ project: me.project, kind: 'video', limit: '1000', offset: String(got) })}`);
      const assets = r?.assets ?? [];
      if (R !== me || !assets.length) return;
      for (const c of assets) me.labels.set(c.id, c.label_source && c.label_source !== 'filename' && typeof c.label === 'string' && c.label.trim() ? c.label.trim() : null);
      got += assets.length;
      relist();
      draw();
      if (got >= (r.matching ?? 0)) return;
    }
  })().catch(() => {});
}
const labelOf = (x) => R.labels?.get(x.clip.asset) ?? null;

// ---------- the pictures ----------

// Half a second of a clip from t, as the Library asks a clip's still, kept inside what the film
// uses of the clip when the read says where that ends. In and out as numbers of seconds.
const STILL_S = 0.5;
const sec3 = (t) => Math.round(Math.max(0, Number(t) || 0) * 1000) / 1000;
function clipAsk(asset, t, end) {
  let a = sec3(t);
  let b = sec3(a + STILL_S);
  if (end > 0 && b > end) { b = sec3(end); a = Math.min(a, sec3(Math.max(0, b - STILL_S))); }
  return { project: R.project, recipe: 'range', of: { asset, in: a, out: b } };
}
// A part's own picture, as the film shows it: the ask of what plays there (canvas.js previewOf),
// else of the first scene inside it that has one.
function partAsk(node) {
  if (!node) return null;
  const ask = previewOf({ node })?.ask;
  if (ask) return ask;
  for (const c of node.children) { const inner = partAsk(c); if (inner) return inner; }
  return null;
}
// The ask of the clip a finding or note names itself, with the time inside it: a stretch of the
// footage where it starts; one in the film its pin's clip there at that moment. Null when it names
// none.
function ownAsk(x) {
  const pin = x.raw.pin;
  if (x.clip) return clipAsk(x.clip.asset, x.clip.at, x.clip.end);
  return pin?.clip?.asset && num(pin.source_s) != null ? clipAsk(pin.clip.asset, pin.source_s, pin.clip.out_s) : null;
}
function asksOf(x) {
  const out = [];
  const own = ownAsk(x);
  if (own) out.push(own);
  else {
    const s = shotOf(x);
    if (s) {
      const speed = s.film_out_s > s.film_in_s && s.source_out_s > s.source_in_s ? (s.source_out_s - s.source_in_s) / (s.film_out_s - s.film_in_s) : 1;
      out.push(clipAsk(s.clip, s.source_in_s + Math.max(0, x.film_s - s.film_in_s) * speed, s.source_out_s));
    }
    if (typeof x.raw.to_asset === 'string') out.push(clipAsk(x.raw.to_asset, 0, null));
  }
  const at = partIn(x);
  const part = R.film && at?.id ? partAsk(R.film.byId.get(at.id)) : null;
  if (part) out.push(part);
  return out;
}
// A finding's or note's picture at a place on the screen (its row, or large): its still once
function pictureOf(x, place, wanted = true) {
  if (x && R.shots === null && !ownAsk(x) && (x.film_s != null || x.shot != null)) return { img: null };
  let pic = x && R.film === null && (x.part ? x.part.id : x.film_s != null) ? { img: null } : null;
  for (const ask of x ? asksOf(x) : []) {
    const key = JSON.stringify(ask.of);
    const s = R.stills.get(key);
    if (s?.status === 'none') continue;
    if (s?.url) pic = { img: decoded(place, key, s.url) };
    else {
      pic = { img: null };
      if (wanted && s?.status !== 'asked') R.wants.set(key, { ask, next: s?.next ?? 0 });
    }
    break;
  }
  return pic;
}
// A still decoded, kept as the film keeps its own (canvas.js still), once for each place it shows
// at: black bars inside it are cut off, so an upright clip in a wide frame shows at its own shape.
// It fades in when it arrives, as the Library's pictures do. One that does not decode is no picture.
function decoded(place, key, url) {
  R.pics.stills.set(key, { url });
  const at = `${place}\u0000${key}`;
  const img = still(R.pics, { key: at, it: { preview: { id: key } } });
  const coming = R.pics.media.get(`still:${at}`);
  if (!img && !R.coming.has(coming)) {
    R.coming.add(coming);
    const me = R;
    coming.decode().then(() => {
      if (R !== me) return;
      me.coming.delete(coming);
      draw();
      if (coming.isConnected && !calmNow()) coming.animate([{ opacity: 0 }, { opacity: 1 }], { duration: MOVE.picture, easing: 'ease-out' });
    }, () => { if (R === me) { me.coming.delete(coming); me.stills.set(key, { url: null, status: 'none' }); draw(); } });
  }
  return img;
}
function shapeOf(img) {
  const fw = parseFloat(img.style.getPropertyValue('--fw'));
  const fh = parseFloat(img.style.getPropertyValue('--fh'));
  return fw && fh ? (fw / fh) * (16 / 9) : img.naturalWidth / Math.max(1, img.naturalHeight);
}
const STILLS_ASKED = 24;
const REST_MS = 120;
const AGAIN_MS = 1500;
const FAILED_MS = 15000;
let rest = 0;
let later = 0;
function askSoon() {
  clearTimeout(later);
  later = 0;
  if (R.asking || rest || !R.wants.size) return;
  const me = R;
  const now = Date.now();
  const first = Math.min(...[...me.wants.values()].map((w) => w.next));
  // What is wanted may have changed by then: the call takes what is due, and what is not waits.
  if (first <= now) rest = setTimeout(() => { rest = 0; if (R === me) { askStills(); askSoon(); } }, REST_MS);
  // Drawn again when the soonest still not ready is due, so it asks again if it is still in view.
  else later = setTimeout(() => { later = 0; if (R === me) draw(); }, first - now + 20);
}
async function askStills() {
  const me = R;
  const due = [...me.wants].filter(([, w]) => w.next <= Date.now()).slice(0, STILLS_ASKED);
  if (me.asking || !due.length) return;
  me.asking = true;
  for (const [key] of due) me.stills.set(key, { url: null, status: 'asked' });
  const answers = await stillsOf(me.api, due.map(([, w]) => w.ask));
  if (R !== me) return;
  due.forEach(([key], i) => {
    const x = answers[i];
    if (x?.status === 'ready' && typeof x.url === 'string' && x.url.startsWith('/media/still/')) me.stills.set(key, { url: x.url, status: 'ready' });
    else if (x?.status === 'none' || x?.status === 'refused') me.stills.set(key, { url: null, status: 'none' });
    else me.stills.set(key, { url: null, status: x?.status ?? 'failed', next: Date.now() + (x?.status === 'pending' || x?.status === 'waiting' || x?.status === 'not made' ? AGAIN_MS : FAILED_MS) });
  });
  // Drawn again, each place says what it waits for now: its still again later, another, or none.
  me.asking = false;
  draw();
}
// One call's answers, one for each ask. When the daemon refuses a call (4xx) that holds several,
// each is asked alone, as the film screen does, so a clip that cannot be shown does not take the
// others' pictures with it; refused alone, it is a still refused. Any other failure leaves its
// asks without an answer, to be asked again later.
async function stillsOf(api, asks) {
  const call = async (list) => (await api.post('/api/board/stills', { stills: list }))?.stills ?? [];
  const refusal = (e) => e?.status >= 400 && e.status < 500 && !e.gone;
  try { return await call(asks); } catch (e) {
    if (!refusal(e)) return [];
    if (asks.length === 1) return [{ status: 'refused' }];
  }
  const out = [];
  for (const ask of asks) {
    try { out.push((await call([ask]))[0] ?? null); } catch (e) { out.push(refusal(e) ? { status: 'refused' } : null); }
  }
  return out;
}

// ---------- drawing ----------

// Where everything sits at a window W by H: the Library's own boxes (library.js layoutOf, the same
// numbers), with no search field over the two lists.
function layoutOf(W, H) {
  const fr = frameOf(W, H);
  const mid = Math.round(W / 2);
  const left = { x: fr.left, r: mid - 20 };
  const right = { x: mid + 20, r: fr.right };
  // The lists end one clear gap above the command row: the bottom band is the commands' alone.
  const end = fr.barTop - 24;
  const groupsW = Math.round(clamp(0.12 * W, 176, 200));
  const lx = left.x + groupsW + 28;
  // Room on the right for the scroll bar.
  return { fr, top: fr.top, left, right, end, bottom: fr.barTop - 20, groupsW, list: { x: lx, y: fr.top, w: left.r - lx - 14, h: end - fr.top } };
}

function draw() {
  if (!R?.el) return;
  const lay = layoutOf(innerWidth, innerHeight);
  const P = R.parts;
  const n = R.cont && R.cont.failed === undefined && !nothingRan(R.cont) ? R.checks.found.reduce((s, k) => s + R.checks.by.get(k).length, 0) : null;
  // The film's name as on the film, then one count as in every view: what the checks found (the
  // notes are counted in their rows on the left). REVIEW is said once, in the row of views.
  frameLine(P.top, lay.fr, [h('span', { class: 'frame-title', text: R.title ?? '' }), h('span', { class: 'rv-count', text: n == null ? '' : plural(n, 'finding') })], viewsRow('review'));
  // The stills this drawing wants: the chosen one's large picture first, then the rows in view.
  R.wants.clear();
  drawGroups(lay);
  drawChosen(lay, innerHeight);
  drawList(lay);
  drawCommands(lay);
  askSoon();
}
let soon = 0;
function drawSoon() { if (!soon) soon = requestAnimationFrame(() => { soon = 0; draw(); }); }

function drawGroups(lay) {
  const P = R.parts;
  const kids = [];
  const { noteRows, checkRows, more } = rowsOf();
  R.rows = [];
  if (R.open !== R.unfolded) R.unfolded = null;
  const loaded = R.cont !== null;
  // A heading carries its count at its right, open or folded, when the read gives rows to list.
  const head = (g, title, rows, n) => {
    const open = R.open === g;
    const on = rows.find((r) => r.key === R.row);
    kids.push(h('button', { class: `rv-group${open ? ' open' : ''}`, type: 'button', 'data-group': g, onclick: () => toggle(g) },
      h('span', { class: 'rv-group-title', text: title }), on && !open ? h('span', { class: 'rv-group-on', text: on.text }) : null,
      n == null ? null : h('span', { class: 'rv-group-count', text: String(n) })));
    return open;
  };
  const row = (r) => {
    R.rows.push(r);
    kids.push(h('button', { class: `rv-row${r.key === R.row ? ' on' : ''}${r.count ? '' : ' pale'}`, type: 'button', 'data-group': r.group, 'data-row': r.key, onclick: () => pickRow(r.key) },
      h('span', { class: 'rv-row-text', text: r.text }), h('span', { class: 'rv-row-count', text: String(r.count) })));
  };
  const fold = (g, rows) => {
    const shown = R.unfolded === g || rows.findIndex((r) => r.key === R.row) >= ROWS_SHOWN ? rows.length : ROWS_SHOWN;
    rows.slice(0, shown).forEach(row);
    for (const r of rows.slice(shown)) R.rows.push(r);
    if (rows.length > shown) kids.push(h('button', { class: 'rv-more', type: 'button', 'data-more': '', onclick: () => { R.unfolded = g; draw(); } }, h('span', { class: 'rv-row-text', text: `and ${rows.length - shown} more` })));
  };
  const notesN = loaded && R.notes?.failed === undefined && (R.notes?.notes ?? []).length ? noteRows.length : null;
  const checksN = loaded && R.cont?.failed === undefined && !nothingRan(R.cont) ? checkRows.length : null;
  if (head('notes', 'Notes', noteRows, notesN)) {
    if (!loaded) { /* the reads are on their way */ } else if (R.notes?.failed !== undefined) kids.push(h('p', { class: 'rv-pale', 'data-empty': 'notes', text: 'The notes could not be read.' }));
    else if (!(R.notes?.notes ?? []).length) kids.push(h('p', { class: 'rv-pale', 'data-empty': 'notes', text: 'No notes.' }));
    else noteRows.forEach(row);
  } else if (loaded) noteRows.filter((r) => r.count).forEach((r) => R.rows.push(r));
  if (head('checks', 'Checks', checkRows, checksN)) {
    if (!loaded) { /* waiting */ } else if (R.cont?.failed !== undefined) kids.push(h('p', { class: 'rv-pale', 'data-empty': 'checks', text: 'The checks could not be read.' }));
    else if (nothingRan(R.cont)) kids.push(h('p', { class: 'rv-pale', 'data-empty': 'checks', text: 'No checks have run on this film yet.' }));
    else {
      fold('checks', checkRows);
      const none = R.checks.nothing;
      if (none.length) {
        kids.push(h('button', { class: 'rv-nothing', type: 'button', 'data-nothing': '', onclick: () => { R.nothingOpen = !R.nothingOpen; draw(); } },
          h('span', { class: 'rv-row-text', text: !checkRows.length ?`All ${plural(none.length, 'check')} found nothing` : `${plural(none.length, 'check')} found nothing` })));
        if (R.nothingOpen) for (const k of none) kids.push(h('p', { class: 'rv-none', 'data-kind': k, text: KINDS[k]?.name ?? words(k) }));
      }
    }
  } else if (loaded) checkRows.forEach((r) => R.rows.push(r));
  // The headings under CHECKS, each as CHECKS: its count, and its rows when it is open.
  for (const s of MORE) {
    const rows = more.get(s.key);
    if (!rows) continue;
    if (head(s.key, s.title, rows, R.more.get(s.key).says ?? rows.length)) fold(s.key, rows);
    else for (const r of rows) R.rows.push(r);
  }
  if (R.said) kids.unshift(h('p', { class: 'rv-said', text: R.said }));
  P.groups.replaceChildren(...kids);
  Object.assign(P.groups.style, { left: `${lay.left.x}px`, top: `${lay.top}px`, width: `${lay.groupsW}px`, maxHeight: `${lay.end - lay.top}px` });
}

// The middle list: under each part's name as a heading, a row for each finding or note, drawn as
// the Library draws its search results: only the rows in the window are on the page, each placed
// by its own place down the list.
function drawList(lay) {
  const box = R.parts.list;
  const space = box.firstChild;
  if (R.tiles) return drawTiles(lay);
  box.classList.remove('tiles');
  space.querySelector(':scope > .rv-mark')?.remove();
  // The Library's box for its clips: 8 px clear at its left, the scroll bar's room at its right.
  Object.assign(box.style, { left: `${lay.list.x - 8}px`, top: `${lay.list.y}px`, width: `${lay.list.w + 30}px`, height: `${lay.list.h}px` });
  space.style.height = `${R.linesH}px`;
  let empty = space.querySelector(':scope > .rv-list-empty');
  if (R.cont !== null && !R.list.length) {
    const row = R.row ?? '';
    if (!empty) empty = space.appendChild(h('p', { class: 'rv-pale rv-list-empty', 'data-empty': 'list' }));
    empty.textContent = !row || (row.startsWith('note:') && !(R.notes?.notes ?? []).length) ? 'No notes.' : row.startsWith('note:') ? (row === 'note:open' ? 'No open notes.' : row === 'note:answered' ? 'No answered notes.' : 'No verified notes.')
      : nothingRan(R.cont) ? 'No checks have run on this film yet.' : 'Nothing found.';
  } else empty?.remove();
  const top = box.scrollTop;
  const end = top + lay.list.h;
  const seen = new Set();
  R.lines.forEach((l, k) => {
    // One row more above and under what is seen, so none pops in at an edge.
    if (l.y + l.h <= top - LINE_H || l.y >= end + LINE_H) return;
    seen.add(k);
    let el = R.els.get(k);
    if (!el) {
      el = l.part != null ? h('p', { class: 'rv-part', text: l.part }) : lineEl(l.i);
      R.els.set(k, el);
      space.append(el);
    }
    Object.assign(el.style, { transform: `translateY(${l.y}px)`, width: `${lay.list.w}px` });
    if (l.part == null) drawLine(el, l.i, l.y + l.h > top && l.y < end);
  });
  for (const [k, el] of R.els) if (!seen.has(k)) { el.remove(); R.els.delete(k); }
}

// The middle box as pictures, in the Breakdown's measures (breakdown.js layoutOf and drawGrid, the
// same numbers): as many across as fit at least 64 wide (three to four), 12 apart; each picture at
// its own shape in a square place, its foot on the row's line, in the middle of its place; ONE line
// under it in the label size; the box 8 px above and left of the pictures so the chosen mark is
// never cut; room under the last row to scroll it clear of the fade. Only the rows in view are on
// the page, so only they ask for their stills.
const COLS = 4;
const CELL_LEAST = 64;
const GAP = 12;
const UNDER = 6;
const LABEL_LINE = 14;
const FADE = 32;
function tileLay(lay) {
  const cols = clamp(Math.floor((lay.list.w + GAP) / (CELL_LEAST + GAP)), 3, COLS);
  const cw = Math.floor((lay.list.w - (cols - 1) * GAP) / cols);
  return { cols, cw, rowH: cw + GAP + UNDER + LABEL_LINE };
}
// The one line under a picture: the time in the film, or the stretch of the clip.
const tileLine = (x) => (x.footage ? x.range : x.film_s == null ? '' : time(x.film_s));
// A picture's size in its square place of side cw: its own shape; one on its way, or with none,
// the room of a wide one.
const sizeIn = (cw, img) => { const a = img ? shapeOf(img) : 16 / 9; return a >= 1 ? [cw, cw / a] : [cw * a, cw]; };
const markEl = () => h('div', { class: 'rv-mark' }, ...['tl', 'tr', 'bl', 'br'].map((k) => h('i', { class: k })));
function drawTiles(lay) {
  const box = R.parts.list;
  const space = box.firstChild;
  box.classList.add('tiles');
  space.querySelector(':scope > .rv-list-empty')?.remove();
  Object.assign(box.style, { left: `${lay.list.x - 8}px`, top: `${lay.list.y - 8}px`, width: `${lay.list.w + 30}px`, height: `${lay.list.h + 8}px` });
  const t = tileLay(lay);
  R.tl = t;
  const { cols, cw, rowH } = t;
  const rows = Math.ceil(R.list.length / cols);
  space.style.height = `${8 + rows * rowH + FADE - GAP}px`;
  // The rows any part of whose picture or line is in the box.
  const from = Math.max(0, Math.floor((box.scrollTop - 8 + GAP) / rowH));
  const to = Math.min(rows, Math.ceil((box.scrollTop + box.clientHeight - 8) / rowH));
  const seen = new Set();
  let mark = null;
  for (let r = from; r < to; r++) for (let k = 0; k < cols; k++) {
    const i = r * cols + k;
    const x = R.list[i];
    if (!x) break;
    seen.add(i);
    let el = R.els.get(i);
    if (!el) {
      el = h('button', { class: 'rv-tile', type: 'button', 'data-i': String(i), onclick: () => { R.chosen = i; draw(); } }, h('span', { class: 'rv-pic' }), h('span', { class: 'rv-tile-at', text: tileLine(x) }));
      R.els.set(i, el);
      space.append(el);
    }
    el.classList.toggle('chosen', i === R.chosen);
    Object.assign(el.style, { transform: `translate(${8 + k * (cw + GAP)}px, ${8 + r * rowH}px)`, width: `${cw}px`, height: `${rowH - GAP}px` });
    const pic = pictureOf(x, `${R.row} ${i}`, true);
    const [pw, ph] = sizeIn(cw, pic?.img);
    setPicture(el.firstChild, pw, ph, pic?.img ?? null, pic ? 'waiting' : 'none');
    Object.assign(el.firstChild.style, { left: `${(cw - pw) / 2}px`, top: `${cw - ph}px` });
    el.lastChild.style.top = `${cw + UNDER}px`;
    if (i === R.chosen) mark = { x: 8 + k * (cw + GAP) + (cw - pw) / 2, y: 8 + r * rowH + cw - ph, w: pw, h: ph };
  }
  for (const [i, el] of R.els) if (!seen.has(i)) { el.remove(); R.els.delete(i); }
  // The chosen mark round the chosen picture, when it is in view.
  let m = space.querySelector(':scope > .rv-mark');
  if (mark) {
    if (!m) m = space.appendChild(markEl());
    Object.assign(m.style, { transform: `translate(${mark.x - 4}px, ${mark.y - 4}px)`, width: `${mark.w + 8}px`, height: `${mark.h + 8}px` });
  } else m?.remove();
  // A kind of flag: its next page once the last picture in hand comes into view, and the clips'
  // labels for the right box.
  const kind = flagKind();
  if (kind != null) {
    readLabels();
    if (8 + rows * rowH < box.scrollTop + box.clientHeight + rowH) readFlags(kind);
  }
}
// A row: a small picture of the film there, then its time over what was found.
function lineEl(i) {
  const x = R.list[i];
  const at = x.film_s == null ? null : time(x.film_s);
  return h('button', { class: 'rv-line', type: 'button', 'data-i': String(i), onclick: () => { R.chosen = i; draw(); } },
    h('span', { class: 'rv-line-words' }, at == null ? null : h('span', { class: 'rv-at', text: at }), h('span', { class: 'rv-text', 'data-text': x.line })));
}
// What was found, on two lines at most, broken where the strong weight breaks it: a row is drawn
// on the same two lines whether it is the chosen one (in the strong weight) or not, and is never cut
// earlier when chosen. What is past the second line ends in an ellipsis. Measured as the page draws
// the strong weight, once for each sentence and width.
let pen = null;
const broken = new Map();
function lines2(el, text, w) {
  const key = `${w}\u0000${text}`;
  if (broken.has(key)) return broken.get(key);
  if (!pen) {
    const cs = getComputedStyle(el);
    pen = document.createElement('canvas').getContext('2d');
    pen.font = `600 ${cs.fontSize} ${cs.fontFamily}`;
    pen.letterSpacing = cs.letterSpacing;
  }
  const wide = (s) => pen.measureText(s).width;
  const room = w - 1;
  const all = text.split(/\s+/).filter(Boolean);
  let k = 1;
  while (k < all.length && wide(all.slice(0, k + 1).join(' ')) <= room) k++;
  const out = { lines: [all.slice(0, k).join(' ')], cut: false };
  if (k < all.length) {
    let rest = all.slice(k).join(' ');
    if (wide(rest) > room) {
      let a = 0;
      let b = rest.length;
      while (a < b) { const m = Math.ceil((a + b) / 2); if (wide(`${rest.slice(0, m).trimEnd()}\u2026`) <= room) a = m; else b = m - 1; }
      rest = `${rest.slice(0, a).trimEnd()}\u2026`;
      out.cut = true;
    }
    out.lines.push(rest);
  }
  broken.set(key, out);
  return out;
}
// A row's small picture, sized as the Library sizes the picture of a search result: every one in
// one slot, so the words line up; 48 high, at its own shape, at most the slot wide. Its still is
// asked for only while the row is in view, and kept for this row of this list. A row with no
const SLOT_W = 64;
const SLOT_H = 48;
function drawLine(el, i, inView) {
  el.classList.toggle('chosen', i === R.chosen);
  const pic = pictureOf(R.list[i], `${R.row} ${i}`, inView);
  let slot = el.firstChild.classList.contains('rv-slot') ? el.firstChild : null;
  if (!pic) slot?.remove();
  else {
    if (!slot) { slot = h('span', { class: 'rv-slot' }, h('span', { class: 'rv-pic' })); el.prepend(slot); }
    const a = pic.img ? shapeOf(pic.img) : 16 / 9;
    const pw = Math.min(SLOT_W, SLOT_H * a);
    setPicture(slot.firstChild, pw, a >= 1 ? pw / a : SLOT_H, pic.img);
  }
  const text = el.querySelector('.rv-text');
  const w = parseFloat(el.style.width) - (pic ? SLOT_W + 12 : 0);
  if (text.dataset.w !== String(w)) {
    const { lines, cut } = lines2(text, text.dataset.text, w);
    text.replaceChildren(...lines.map((l, k) => h('span', { text: k < lines.length - 1 ? `${l} ` : l })));
    text.dataset.w = String(w);
    if (cut) text.dataset.cut = ''; else delete text.dataset.cut;
  }
}
// Keeps the chosen row in view, with its part's name when that is the line above it, scrolling
// only as far as it must: down, until the row is clear of the fade and then on to where a line
// starts, so none is cut through at the top.
function reveal() {
  const box = R.parts.list;
  if (R.tiles) {
    if (!R.tl) return;
    const { rowH, cols } = R.tl;
    const y = 8 + Math.floor(R.chosen / cols) * rowH;
    if (y < box.scrollTop + 8) box.scrollTop = y - 8;
    else if (y + rowH + FADE - GAP > box.scrollTop + box.clientHeight) box.scrollTop = y + rowH + FADE - GAP - box.clientHeight;
    return;
  }
  const k = R.lines.findIndex((l) => l.i === R.chosen);
  if (k < 0) return;
  const line = R.lines[k];
  const head = R.lines[k - 1]?.part != null ? R.lines[k - 1] : line;
  const least = line.y + line.h - box.clientHeight + 32;
  if (head.y < box.scrollTop) box.scrollTop = head.y;
  else if (least > box.scrollTop) box.scrollTop = R.lines.find((l) => l.y >= least)?.y ?? least;
}

function chosen() { return R.list[R.chosen] ?? null; }

// The chosen one in words. A finding: its check's name, which of how many, one sentence (what the
// check looks for, or the finding's own where its read gives one), then its facts. A note: who wrote it and when on one line, its words under
// that, then its facts.
function wordsOf(x) {
  const rows = [];
  if (x.film_s != null) rows.push(['Where', time(x.film_s), 'where']);
  // A stretch of the footage: its clip by its label, when it has one, and from when to when.
  if (x.footage) rows.push(labelOf(x) && ['Clip', labelOf(x), 'clip'], ['Stretch', x.range, 'stretch']);
  else if (!x.set || partIn(x)) rows.push(['Part', partName(x), 'part']);
  const kids = [];
  if (x.kind === 'note') {
    const n = x.raw;
    const st = STATE(n);
    kids.push(h('p', { class: 'rv-by', text: [byOf(n.by), when(n.at)].filter(Boolean).join(', ') }), h('p', { class: 'rv-sentence', text: x.line }));
    rows.push(['State', st === 'verified' ? 'Answered, and you checked it' : st === 'answered' ? 'Answered' : 'Open', 'state']);
    if (n.latest_answer) rows.push(['Answer', `${n.latest_answer.label ?? (n.latest_answer.kind === 'export' ? 'an export' : 'a new version')}, by ${byOf(n.latest_answer.by).replace(/^You$/, 'you')}`, 'answer']);
  } else {
    const k = kindOf(x);
    // A stretch of the footage says no sentence: the read's reasons are worded for a program.
    const sentence = x.footage ? null : x.whole ? x.line : k?.looks ?? plainMessage(x.raw.message);
    // Which of how many: of all the read counts, where only a page of them is in hand.
    kids.push(h('p', { class: 'rv-name', text: k?.name ?? words(x.kind) }), h('p', { class: 'rv-sub', text: `${R.chosen + 1} of ${R.more.get(x.set)?.n(x.kind) ?? R.list.length}` }), sentence ? h('p', { class: 'rv-sentence', text: sentence }) : null);
    const r0 = x.raw.ranges?.[0] ?? x.raw.clips?.[0] ?? null;
    const r1 = x.raw.ranges?.[1] ?? x.raw.clips?.[1] ?? null;
    if (r0 && num(r0.film_in_s) != null && num(r0.film_out_s) != null) rows.push([r1 ? 'Clips' : 'Clip', r1 ? `${time(r0.film_in_s)} to ${time(r0.film_out_s)}, then ${time(r1.film_in_s)} to ${time(r1.film_out_s)}` : `${time(r0.film_in_s)} to ${time(r0.film_out_s)}`, 'clip']);
    for (const [a, b] of x.rows) rows.push([a, b, 'number']);
    const bs = R.cont?.beat_sync;
    if (x.kind === 'off_beat_cuts' && bs?.total) rows.push(['In the film', `${bs.aligned} of ${plural(bs.total, 'cut')} on the beat`, 'beats']);
  }
  const dl = h('dl', { class: 'rv-rows' });
  for (const [a, b, id] of rows.filter(Boolean)) dl.append(h('dt', { text: a }), h('dd', { 'data-row': id, text: b }));
  return [...kids.filter(Boolean), dl];
}

// The right box, as the Library fills it for its chosen clip (library.js drawChosen, the same
// numbers): the picture as large as it can be at its own shape, the words under it (wide) or beside
function drawChosen(lay, H) {
  const P = R.parts;
  const x = chosen();
  const rw = lay.right.r - lay.right.x;
  P.words.replaceChildren(...(x ? wordsOf(x) : []));
  const pic = pictureOf(x, 'large');
  P.large.style.display = pic ? '' : 'none';
  if (!pic) {
    Object.assign(P.words.style, { left: `${lay.right.x}px`, top: `${lay.top}px`, width: `${rw}px`, maxHeight: `${lay.bottom - lay.top}px` });
    return;
  }
  const a = pic.img ? shapeOf(pic.img) : 16 / 9;
  let pw;
  let ph;
  let wx;
  let wy;
  let ww;
  if (a >= 1) {
    ww = rw;
    Object.assign(P.words.style, { width: `${ww}px`, maxHeight: '' });
    const need = P.words.scrollHeight;
    ph = Math.max(80, Math.min(0.5 * H, lay.bottom - lay.top - need - 24, rw / a));
    pw = ph * a;
    wx = lay.right.x;
    wy = lay.top + ph + 24;
  } else {
    // An upright picture stands at most half the right box wide, its words beside it.
    ph = Math.max(120, Math.min(0.68 * H, lay.bottom - lay.top, (0.5 * rw - 32) / a));
    pw = ph * a;
    wx = lay.right.x + pw + 32;
    wy = lay.top;
    ww = lay.right.r - wx;
  }
  Object.assign(P.words.style, { left: `${wx}px`, top: `${wy}px`, width: `${ww}px`, maxHeight: `${Math.max(0, lay.bottom - wy)}px` });
  Object.assign(P.large.style, { left: `${lay.right.x}px`, top: `${lay.top}px` });
  setPicture(P.large, pw, ph, pic.img);
}

// ---------- commands and keys ----------

function noteActions(x) {
  if (x?.kind !== 'note' || R.sending) return [];
  const st = STATE(x.raw);
  return [
    st === 'open' && { id: 'answered', keys: ['A'], label: 'Answered' },
    st !== 'verified' && { id: 'verify', keys: ['V'], label: 'Verify' },
    st !== 'open' && { id: 'reopen', keys: ['O'], label: 'Reopen' },
  ].filter(Boolean);
}
// At most four commands and the way out, in the order of every view: the groups on the left (Up
function drawCommands(lay) {
  const x = chosen();
  const cmds = [
    R.rows.length > 1 && { id: 'rows', keys: ['↑', '↓'], label: 'Groups' },
    x?.kind !== 'note' && R.list.length > 1 && { id: 'lines', keys: ['←', '→'], label: 'Findings' },
    x && R.onGoto && x.film_s != null && { id: 'goto', keys: ['Return'], label: 'Go to' },
    ...noteActions(x),
    { id: 'back', keys: ['Esc'], label: 'Film' },
  ].filter(Boolean);
  frameBar(R.parts.commands, lay.fr, cmds, command);
}
function command(id) {
  if (id === 'lines') return move(1);
  if (id === 'rows') return step(1);
  if (id === 'goto') return goto();
  if (id === 'answered' || id === 'verify' || id === 'reopen') return act(id);
  if (id === 'back') return closeReview();
}
function move(d) {
  if (!R.list.length) return;
  R.chosen = clamp(R.chosen + d, 0, R.list.length - 1);
  reveal();
  draw();
}
// To the row before or after among those with something in them, opening its group.
function step(d) {
  const rows = R.rows.filter((r) => r.count);
  if (!rows.length) return;
  const at = rows.findIndex((r) => r.key === R.row);
  const to = rows[clamp(at < 0 ? 0 : at + d, 0, rows.length - 1)];
  pickRow(to.key);
}
function goto() {
  const x = chosen();
  if (!x || !R.onGoto || x.film_s == null) return;
  R.onGoto({ part: partIn(x), film_s: x.film_s });
}
async function act(id) {
  const x = chosen();
  if (x?.kind !== 'note' || R.sending || !noteActions(x).some((c) => c.id === id)) return;
  const op = id === 'answered' ? { op: 'note_status', project: R.project, note: x.id, status: 'answered', verified: false }
    : id === 'verify' ? { op: 'note_verify', project: R.project, note: x.id }
      : { op: 'note_reopen', project: R.project, note: x.id };
  const me = R;
  me.sending = true;
  me.said = '';
  draw();
  try { await me.api.act([op]); } catch (e) {
    if (R !== me) return;
    me.sending = false;
    me.said = `Nothing was changed. ${e?.line ?? ''}`.trim();
    draw();
    return;
  }
  if (R !== me) return;
  const notes = await me.api.read(`/api/board/notes?${new URLSearchParams({ project: me.project })}`).catch(() => null);
  if (R !== me) return;
  me.sending = false;
  if (notes) me.notes = notes;
  relist();
  draw();
}
function onKey(ev) {
  if (!R) return;
  // While Review is open every key is its own.
  ev.stopPropagation();
  if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
  const k = ev.key;
  const map = { ArrowUp: () => step(-1), ArrowDown: () => step(1), ArrowLeft: () => move(-1), ArrowRight: () => move(1), Enter: goto, Escape: closeReview, a: () => act('answered'), A: () => act('answered'), v: () => act('verify'), V: () => act('verify'), o: () => act('reopen'), O: () => act('reopen') };
  if (!map[k]) return;
  ev.preventDefault();
  map[k]();
}
