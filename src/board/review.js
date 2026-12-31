// Review: what cut0's checks found in the cut, and the notes on the film: one page (page.js) over the film,
// closed with Escape. At the left the ways to choose, each with its count; in the middle the chosen row's
// findings, a row each with a small picture of the film there, its time and what was found, under the name of
// the part they are in; at the right the film's picture at the chosen one, large, with its name, one sentence
// and its facts under it. On a phone the findings, and over them the one he pressed.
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
// Reads, from this daemon only: /api/board/findings (the checks that ran, and one check's findings a
// page at a time), /api/board/preview (what Space plays), /api/board/notes (the notes),
// /api/board/story (the film's parts, for the frame of the film at a time), /api/board/stills (the pictures)
// /api/board/export-checks, /api/board/taste, /api/board/flags (a kind's proposals a page at a time,
// when its row is chosen), /api/board/media (the clips' labels, for the rows of FLAGS),
// /api/board/readback, /api/board/edit-table and /api/board/shots (the film's shots: the clip and
// the time inside it at a time in the film, for the exact picture of what names no clip itself).
// Acts: note_status, note_verify and note_reopen, sent as the Library sends asset_label, and finding_fine.
//
// A finding says one sentence, then what can be done about it. One that is of several places (a clip used in
// four shots) is one finding with all of them: in its row where it comes back, on the right the places as
// pictures side by side (places.js), and Space plays the one, then the other; a cut from one shot to the next
// has its two shots so. What he says is fine as it is leaves the lists until it changes, and stands under
// FINE AS IT IS, from where he can bring it back.
import { h, fill } from './view.js';
import { sheet } from './live.js';
import { openPage } from './page.js';
import { fadeHead } from './fade.js';
import { normalize, frameAsk, stretchAsk } from './model.js';
import { previewOf } from './canvas.js';
import { setPicture } from './picture.js';
import { clipLabels } from './clips.js';
import { partOf, placeOf } from './checks.js';
import { calledBy } from './chat-words.js';
import { drawPlaces, placesPlayer, uncut, MOST_PLACES } from './places.js';
import { playSign } from './icons.js';
import { GAP, UNDER, FADE, LABEL_LINE, shapeOf, sizeIn, clipAsk, stillsKeeper } from './grid.js';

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
const frames = (n) => plural(Math.round(Math.abs(n)), 'frame');
// How much the sound changes over a cut, as a person says it (1 LU is 1 dB).
const steps = (d) => `${Math.round(Math.abs(Number(d.delta_lu) || 0))} dB`;
const factsOf = (f) => f.detail ?? f;

// Every check the daemon runs (src/continuity.mjs), in film words: its name in the list, `says`, what one
// finding is in one sentence, and `can`, what can be done about it. `rows`: the numbers the sentence leaves
// out. `many`: the finding has several places, each a picture. `pair`: it is of a cut between two shots, both
// shown, each with what it says under it. A check whose findings say something else each time stands as rows,
// with `line` in them; the others are pictures, for a row would say the same of every one. loudness_jumps and
// clip_used_twice are the same findings as join_level_jump and duplicate_footage under other names; song_joins
// describes every music join and is not a check.
const CAMERAS = { 'interlaced-camcorder': 'An older camcorder', 'progressive-hd': 'An HD camera' };
const camera = (name) => CAMERAS[name] ?? name ?? 'Another camera';
const levels = {
  name: 'Level jumps',
  says: (f) => { const d = factsOf(f); return `The sound ${d.delta_lu < 0 ? 'drops' : 'rises'} by ${steps(d)} from one ${{ scene: 'part', song: 'song' }[d.join_kind ?? d.boundary] ?? 'clip'} to the next.`; },
  can: () => 'Bring the two closer in level, or let the sound of one fade into the other.',
  pair: (f) => { const d = factsOf(f); return d.join_kind === 'song' ? null : d.delta_lu < 0 ? ['Louder', `${steps(d)} quieter`] : ['Quieter', `${steps(d)} louder`]; },
};
// Where a shot of the film ends or starts in the clip it is of, when that is in another shot of the clip.
const endSaid = (e) => {
  const into = { dissolve: 'a dissolve', fade: 'a fade' }[e.into]; const light = e.light === 'dark' ? 'a dark flash' : 'a flash';
  if (e.edge === 'end') return e.into === 'flash' ? `Ends on ${light}.` : !into ? `Ends ${frames(e.frames)} into the next shot.` : e.past ? `Ends after ${into}, in the next shot.` : `Ends ${frames(e.frames)} into ${into}.`;
  return e.into === 'flash' ? `Starts on ${light}.` : `Starts ${frames(e.frames)} too early, in ${!into ? 'the shot before' : e.past ? `the shot before ${into}` : into}.`;
};
const KINDS = {
  off_beat_cuts: {
    name: 'Cuts off the beat',
    says: (f) => (num(f.offset_frames) != null ? `This cut comes ${frames(f.offset_frames)} ${f.offset_frames < 0 ? 'before' : 'after'} the beat.` : 'No beat of the music is near this cut.'),
    can: (f) => (num(f.offset_frames) != null ? `Move the cut ${frames(f.offset_frames)} ${f.offset_frames < 0 ? 'later' : 'earlier'}.` : null),
  },
  join_level_jump: levels,
  loudness_jumps: { ...levels, name: 'Loudness jumps' },
  gaps: {
    name: 'Gaps',
    says: (f) => `Nothing plays here for ${span(f.duration_s)}, and the picture is black.`,
    can: () => 'Let the shot before it run on, or take the gap out.',
  },
  flash_frames: {
    name: 'Flash frames',
    says: (f) => `This shot lasts only ${frames(f.frames)}: it flashes past.`,
    can: () => 'Make it longer, or take it out.',
  },
  shot_ends: {
    name: 'Frames of another shot',
    says: (f) => (factsOf(f).ends ?? []).map(endSaid).join(' '),
    can: (f) => (factsOf(f).ends ?? []).map((e) => (e.edge === 'end' ? `End it ${frames(e.frames)} sooner.` : `Start it ${frames(e.frames)} later.`)).join(' ') || null,
  },
  duplicate_footage: {
    name: 'Footage used twice',
    many: true,
    // Where again first: that it is one clip, its name says already.
    // One place with its part; of several the times, for each has its part beside its picture.
    line: (f) => { const [first, ...more] = f.ranges ?? []; return more.length > 1 ? `Again at ${listed(more.slice(0, 5).map((r) => time(r.film_in_s)), more.length - 5)}` : more.length ? `Again at ${whereOf(more[0], first.scene)}` : 'Used twice'; },
    says: (f) => { const n = f.ranges?.length ?? 2; return n > 2 ? `The same stretch of one clip is in the film ${n} times.` : `The same ${span(f.detail?.overlap?.duration_s)} of one clip is in the film twice.`; },
    can: (f) => `Keep one, and use another stretch of the clip for the ${(f.ranges?.length ?? 2) > 2 ? 'others' : 'other'}.`,
  },
  adjacent_same_moment: {
    name: 'Same moment twice',
    says: (f) => sameSaid(reasonOf(f) ?? ''),
    can: (f) => (/again after/.test(reasonOf(f) ?? '') ? 'Keep one of the two, or let the second come much later.' : 'Keep one of the two, or put another shot between them.'),
    pair: (f) => (f.ranges ?? f.clips ?? []).map((r) => time(r.film_in_s ?? r.part_in_s)),
  },
  weak_drop_pick: {
    name: 'Drop on a quiet shot',
    says: (f) => `The ${f.detail?.mark_kind ?? 'drop'} in the music lands on a quiet shot.`,
    can: () => 'Put a shot with more movement there.',
  },
  song_fade_cut: {
    name: 'Song change by fade',
    says: (f) => `One song fades out over ${span(f.detail?.fade_out_s)} and the next fades in over ${span(f.detail?.fade_in_s)}${f.detail?.gap_s > 0 ? `, with ${span(f.detail.gap_s)} of silence between` : ''}.`,
    can: () => 'Let the two songs overlap, or let a sound carry on from one to the other.',
  },
  camera_clash: {
    name: 'Camera jump',
    says: () => 'The cut goes from one camera to another, with nothing to carry it.',
    can: () => 'Let the sound of one shot run on over the cut, or let the music change there.',
    pair: (f) => [camera(f.detail?.from_camera), camera(f.detail?.to_camera)],
    rows: (f) => [['From', camera(f.detail?.from_camera)], ['To', camera(f.detail?.to_camera)]],
  },
  placeholder_done: {
    name: 'Placeholder left in',
    says: (f) => `This part is ${f.detail?.status ?? 'done'}, and ${{ gap: 'a gap', 'stand-in': 'a title that only holds the place', marker: 'a note of something still to do', 'held-note': 'an open note' }[f.detail?.placeholder_kind] ?? 'something that only holds the place'} is still in it.`,
    can: () => 'Finish it before the film goes out.',
  },
  mid_word_cut: {
    name: 'Cut mid-word',
    says: (f) => `The sound ${f.detail?.edge === 'in' ? 'starts' : 'ends'} ${f.detail?.voice ? 'while a voice is heard' : 'in the middle of a word'}.`,
    can: (f) => { const d = f.detail ?? {}; const it = d.voice ? 'the voice' : 'the word'; const by = d.edge === 'in' ? d.source_at_s - d.word_in_s : d.word_out_s - d.source_at_s; const s = by > 0 ? `${Math.max(0.1, one(by + 0.04))} s ` : ''; return d.edge === 'in' ? `Start the shot ${s}earlier, before ${it}.` : `End the shot ${s}later, after ${it}.`; },
  },
  unducked_music: {
    name: 'Music over speech',
    says: (f) => `The music stays loud over ${span(f.detail?.overlap_s)} of speech.`,
    can: () => 'Turn the music down while someone speaks.',
  },
  song_mid_phrase_cut: {
    name: 'Music cut mid-phrase',
    says: (f) => `The music ${f.detail?.edge === 'entry' ? 'starts' : 'stops'} in the middle of a phrase.`,
    can: (f) => (f.detail?.edge === 'entry' ? 'Start it at the beginning of a phrase, or fade it in.' : 'Let it play to the end of the phrase, or fade it out.'),
  },
  clipped_before_payoff: {
    name: 'Cut before the payoff',
    says: (f) => `The shot ends ${span(f.detail?.clipped_by_s)} before its moment is over.`,
    can: (f) => `Let it run ${span(f.detail?.clipped_by_s)} longer.`,
    rows: (f) => [(f.detail?.label || f.detail?.kind) && ['Moment', cap(f.detail.label ?? f.detail.kind)]],
  },
  outside_group_face: {
    name: 'Face outside the group',
    says: () => 'This person is seen in one clip only.',
    can: () => 'Use another shot if they should not be in the film.',
  },
};
// A place as a person says it: "4:12 in The long drive north", the part left out where it is the one named
// already.
const whereOf = (r, scene = null) => `${time(r.film_in_s ?? r.part_in_s)}${r.scene_name && r.scene !== scene ? ` ${r.film_in_s == null ? 'of' : 'in'} ${r.scene_name}` : ''}`;
const listed = (list, more = 0) => (more > 0 ? `${list.join(', ')} and in ${plural(more, 'more place')}` : list.length > 1 ? `${list.slice(0, -1).join(', ')} and ${list.at(-1)}` : list[0] ?? '');
const cap = (s) => { const t = String(s ?? '').trim(); return t ? t[0].toUpperCase() + t.slice(1) : t; };
const reasonOf = (f) => f.detail?.reason ?? f.reason ?? (typeof f.message === 'string' ? /\(([^)]+)\)\.?$/.exec(f.message)?.[1] : null) ?? null;
// Why two shots are the same moment, in a sentence.
const sameSaid = (r) => {
  const n = Number(/again after (\d+) other/.exec(r)?.[1]);
  if (n) return `The same clip comes back after ${plural(n, 'other shot')}.`;
  if (/overlapping/.test(r)) return 'These two shots show the same stretch of one clip, one after the other.';
  if (/repeated take/.test(r)) return 'These two shots are almost the same moment of one clip, one after the other.';
  if (/speech/.test(r)) return 'These two shots are the same moment with the same words, one after the other.';
  return 'These two shots show the same moment, one after the other.';
};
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
  cut_in_word: { name: 'Cut inside a word' },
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
  level_mismatches: { line: (x) => `Shot ${x.index} plays at ${db(x.stored_db)} in Final Cut, not ${db(x.intended_db)}.`, rows: (x) => [['In the Cut', db(x.intended_db)], ['In Final Cut', db(x.stored_db)]] },
  speed_mismatches: { line: (x) => `Shot ${x.index} runs at ${percent(x.stored_speed)} of its speed in Final Cut, not ${percent(x.intended_speed)}.`, rows: (x) => [['In the Cut', percent(x.intended_speed)], ['In Final Cut', percent(x.stored_speed)]] },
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
  song_played_twice: 'plays a song that plays elsewhere too',
  boundary_continuity: 'does not carry on exactly from the part before it',
  song_real_start: 'starts its song where the song has no real start',
};
// The names and sentences of each heading's kinds; a finding with no heading named is a check's.
const SETS = { export: EXPORT, taste: TASTE, flags: FLAGS, cut: CUT, fine: KINDS };
const kindOf = (x) => (SETS[x.set] ?? KINDS)[x.kind];

// The daemon's own message, for a kind of check this screen does not know: clip ids out, seconds
// as places in the film.
function plainMessage(m) {
  return String(m ?? '').replace(/\s*\ba[0-9a-f]{16}\b/g, '').replace(/(\d+\.\d{2,})\s?s\b/g, (_, s) => `${one(s)} s`).trim();
}

// ---------- the reads, made into lines ----------

function findingOf(kind, x) {
  const k = KINDS[kind];
  const line = k ? (k.line ?? k.says)(x) : plainMessage(x.message) || words(kind);
  return { kind, film_s: placeOf(x), part: partOf(x), line, rows: (k?.rows?.(x) ?? []).filter((r) => r && r[1]), raw: x };
}
// Whether a check's findings are drawn as pictures: those that say the same of each, but for a number.
const alike = (kind) => !!KINDS[kind] && !KINDS[kind].line;
// What he said is fine as it is (finding-fine.mjs), under the check it is of, as that check is drawn.
function fineOf(r) {
  const set = setOf(KINDS, (Array.isArray(r?.findings) ? r.findings : []).map((x) => ({ ...findingOf(x.check, x), set: 'fine' })));
  if (set) set.grid = new Set(set.found.filter(alike));
  return set;
}
// The checks that ran, from how many each found: those that found something the most first, and those
// that found nothing. What one found is read when it is first shown (readCheck).
function checksOf(c) {
  const n = new Map(c?.checks ?? []);
  const order = Object.keys(KINDS);
  const rank = (k) => (order.includes(k) ? order.indexOf(k) : order.length);
  const kinds = [...n.keys()].sort((a, b) => n.get(b) - n.get(a) || rank(a) - rank(b) || a.localeCompare(b));
  return { n, by: new Map(), asked: new Map(), found: kinds.filter((k) => n.get(k)), nothing: kinds.filter((k) => !n.get(k)) };
}
// Neutral measured notes (measurements with no owner rule failing yet), shown quietly apart from Checks.
function measuredOf(c) {
  const n = new Map(c?.measured_notes ?? []);
  const order = Object.keys(KINDS);
  const rank = (k) => (order.includes(k) ? order.indexOf(k) : order.length);
  const kinds = [...n.keys()].filter((k) => n.get(k) > 0).sort((a, b) => n.get(b) - n.get(a) || rank(a) - rank(b) || a.localeCompare(b));
  const bySuggestion = new Map((c?.suggestions ?? []).map((s) => [s.kind, s]));
  return { n, by: new Map(), asked: new Map(), found: kinds, suggestions: bySuggestion };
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
// The export checks' findings, but for those of a check that stands under CHECKS: there they are, with what
// can be done. Where one lasts, the time it lasts until is a fact of it.
function exportOf(e) {
  const list = (Array.isArray(e?.findings) ? e.findings : []).filter((x) => typeof x?.kind === 'string' && !x.of);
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
// A stretch of a clip: from when to when inside it. It is of the footage, so it has no place or part
// in the film.
function stretchOf(x) {
  const a = num(x.in_s) ?? 0;
  const b = Math.max(a, num(x.out_s) ?? a);
  return { footage: true, film_s: null, part: null, clip: { asset: x.asset, at: a, end: b > a ? b : null }, range: time(b) === time(a) ? time(a) : `${time(a)} to ${time(b)}` };
}
// One proposed for a hold, and whether it is held already.
const flagOf = (x) => ({ set: 'flags', kind: x.kind, ...stretchOf(x), rows: x.held ? [['Hold', 'Already held']] : [], raw: x });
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
  // A piece is faulted once for each piece it meets (footage used in four places, three times): to him that is one fault, said once.
  const told = new Set();
  for (const x of Array.isArray(table?.checks?.faults) ? table.checks.faults : []) {
    // Footage used twice stands under CHECKS, with where it comes back.
    if (x.check === 'clip_used_twice') continue;
    const same = x.row == null ? null : `${x.check} ${x.part ?? ''} ${x.row}`;
    if (told.has(same)) continue;
    if (same) told.add(same);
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
  { key: 'export', title: 'Export', reads: [(project) => `/api/board/export-checks?${new URLSearchParams({ project, without: 'detail,time' })}`], of: exportOf },
  { key: 'taste', title: 'Taste', reads: [(project) => `/api/board/taste?${new URLSearchParams({ project })}`], of: tasteOf },
  { key: 'flags', title: 'Flags', reads: [(project) => `/api/board/flags?${new URLSearchParams({ project, limit: '1' })}`], of: flagsOf },
  { key: 'cut', title: 'Final Cut', reads: [(project) => `/api/board/readback?${new URLSearchParams({ project })}`, (project) => `/api/board/edit-table?${new URLSearchParams({ project, fields: 'row,rec_in', without: '.columns' })}`], of: cutOf },
  { key: 'fine', title: 'Fine as it is', reads: [(project) => `/api/board/findings?${new URLSearchParams({ project, check: 'fine' })}`], of: fineOf },
];
// Nothing has run when the daemon measured no cut at all and found nothing.
const nothingRan = (c) => !c?.any;

const STATE = (n) => (n.verified ? 'verified' : n.status === 'answered' ? 'answered' : 'open');
const STATES = [['open', 'Open'], ['answered', 'Answered'], ['verified', 'Verified']];
function byOf(b) {
  if (!b || b.kind === 'owner') return 'You';
  if (b.kind === 'critic') return 'cut0 critic';
  return cap(calledBy(b.role || b.name) || 'An agent');
}
// Of seconds of a clip, with no time or part of the film, a note is of that stretch of the footage.
function noteOf(n) {
  const [film_s, part, clip] = [num(n.pin?.film_s), n.pin?.part ?? (n.scene_name ? { id: n.scene, name: n.scene_name } : null), n.pin?.clip];
  return { kind: 'note', id: n.id, film_s, part, ...(film_s == null && !part && clip?.asset ? stretchOf(clip) : null), line: String(n.text ?? '').replace(/\s+/g, ' ').trim(), raw: n };
}

// ---------- open and close ----------

// What each heading holds now, for the Film page (film-holds.js), read as Review reads it: { key, title, count },
// or `says` in the place of a count; the notes are those still open. Those with nothing are not there.
export async function reviewHolds({ api, project }) {
  const q = new URLSearchParams({ project });
  const ask = (path) => api.read(path).catch(() => null);
  const [found, notes, ...more] = await Promise.all([ask(`/api/board/findings?${q}`), ask(`/api/board/notes?${q}`), ...MORE.map((s) => Promise.all(s.reads.map((read) => ask(read(project)))))]);
  const all = (counts) => (counts ?? []).reduce((n, [, k]) => n + k, 0);
  return [
    { key: 'notes', title: 'Notes', count: (notes?.notes ?? []).filter((n) => STATE(n) === 'open').length },
    { key: 'checks', title: 'Checks', count: all(found?.checks) },
    { key: 'measured', title: 'Measured notes', count: all(found?.measured_notes) },
    { key: 'exempted', title: 'Agent-marked intent', count: Number(found?.exempted_count ?? found?.exempted?.length ?? 0) },
    ...MORE.map((s, i) => { const set = s.of(...more[i]); return { key: s.key, title: s.title, count: set ? set.found.reduce((n, k) => n + set.n(k), 0) : 0, ...(set?.says ? { says: set.says } : {}) }; }),
  ].filter((x) => x.count || x.says);
}

// Opens Review over the board, at the heading `at` names (reviewHolds) once what it holds is read.
// `onGoto({ part, film_s })` is called on Return with the chosen finding's or note's place in the film;
// `closed` when it closes.
export async function openReview({ api, project, title, film = null, at = null, onGoto = null, closed = () => {} } = {}) {
  if (R || !api || !project) return;
  R = {
    api, project, onGoto, page: null,
    cont: null, notes: null, said: '', checks: checksOf(null), measured: measuredOf(null),
    // What the reads under CHECKS found, by heading, each once its read has answered.
    more: new Map(),
    // The clips' plain labels by clip, for stretches of the footage: null until asked for.
    labels: null,
    // The film's shots in film order and by row: null until read, false when they cannot be.
    shots: null,
    // `his`: he went somewhere himself; `at`: the heading it was put at for him.
    row: null, his: false, at: null, list: [], lines: [], linesH: 0, tiles: false, cw: 0, high: new Map(), els: new Map(), chosen: 0, nothingOpen: false, sending: false, walks: false, signs: {},
    // The pictures: the film's parts (null until read, false when they cannot be), and the stills
    // asked and kept for this view (grid.js).
    film: null, k: stillsKeeper(api, () => draw()),
    // What plays, and what he said is fine as it is that the daemon has not answered yet.
    play: placesPlayer({ api, draw: () => draw() }), acts: Promise.resolve(), owed: 0,
  };
  const me = R;
  await styled();
  if (R !== me) return;
  me.page = openPage({ name: 'review-page', label: 'Review', here: 'film', under: true, title, field: false, closed: () => { R = null; closed(); } });
  me.room = me.page.add(room());
  me.page.show(me.room, null);
  // The parts, for their pictures: those the film screen holds, else read beside the checks and
  // the notes, and not waited for.
  if (film) me.film = film;
  else api.read(`/api/board/story?${new URLSearchParams({ project, without: 'checks' })}`).then(normalize).catch(() => false).then((film) => { if (R === me) { me.film = film; relist(); draw(); } });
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
      if (at === s.key) stand(at);
      draw();
    }, () => {}));
  }
  // The film's shots, not waited for either. Without them a picture is as exact as its own read
  // makes it.
  api.read(`/api/board/shots?${new URLSearchParams({ project, fields: 'index,row,clip,film_in_s,film_out_s,source_in_s,source_out_s' })}`).then((s) => {
    const list = (Array.isArray(s?.shots) ? s.shots : []).filter((x) => typeof x?.clip === 'string' && [x.film_in_s, x.film_out_s, x.source_in_s, x.source_out_s].every((v) => num(v) != null));
    return list.length ? { list, byRow: new Map(list.map((x) => [String(x.row), x])) } : false;
  }, () => false).then((shots) => {
    if (R !== me) return;
    me.shots = shots;
    placeByShot();
    relist();
    draw();
  });
  await readBoth(at);
}
// The checks and the notes: what stands at the left, and the row that is open at first.
async function readBoth(at = null) {
  const me = R;
  const { api, project } = me;
  const [cont, notes] = await Promise.all([
    api.read(`/api/board/findings?${new URLSearchParams({ project })}`).catch((e) => ({ failed: e?.line ?? '' })),
    api.read(`/api/board/notes?${new URLSearchParams({ project })}`).catch((e) => ({ failed: e?.line ?? '' })),
  ]);
  if (R !== me) return;
  me.cont = cont;
  me.notes = notes;
  me.checks = checksOf(cont?.failed === undefined ? cont : null);
  me.measured = measuredOf(cont?.failed === undefined ? cont : null);
  // At rest: the open notes when there are any, else the check with the most findings, else measured notes. What he
  // pressed while these were read stays as he pressed it.
  const first = notes?.notes ?? [];
  const row = first.some((n) => STATE(n) === 'open') ? 'note:open' : me.checks.found.length ? `check:${me.checks.found[0]}` : me.measured.found.length ? `measured:${me.measured.found[0]}` : first.length ? `note:${STATE(first[0])}` : null;
  if (!went()) go(row, row ? groupOf(row) : 'notes');
  if (at) stand(at);
  // Its check's findings with it, so that its list is there when it is drawn.
  if (me.row?.startsWith('check:')) await readCheck(me.row.slice(6));
  if (me.row?.startsWith('measured:')) await readMeasured(me.row.slice(9));
  if (R !== me) return;
  relist();
  draw();
}
// One check's findings, a page at a time: with the first page where every one of them stands, so that
// the list is as long as it is from the start; the page a finding is on when it comes into view.
const CHECK_PAGE = 100;
function readCheck(kind, i = 0, set = R.checks) {
  const me = R;
  const offset = Math.floor(i / CHECK_PAGE) * CHECK_PAGE;
  const key = `${kind} ${offset}`;
  if (!set.asked.has(key)) {
    set.asked.set(key, me.api.read(`/api/board/findings?${new URLSearchParams({ project: me.project, check: kind, offset: String(offset), limit: String(CHECK_PAGE) })}`).then((r) => {
      if (!set.by.has(kind)) set.by.set(kind, (r?.places ?? []).map(([film_s, part]) => ({ kind, film_s, part: r.parts?.[part] ?? null, line: '', rows: [], raw: null })));
      const list = set.by.get(kind);
      (r?.findings ?? []).forEach((x, k) => { if (list[offset + k]) Object.assign(list[offset + k], findingOf(kind, x)); });
    }, () => { if (!set.by.has(kind)) set.by.set(kind, []); }));
  }
  return set.asked.get(key);
}
function readMeasured(kind, i = 0, set = R.measured) {
  const me = R;
  const offset = Math.floor(i / CHECK_PAGE) * CHECK_PAGE;
  const key = `${kind} ${offset}`;
  if (!set.asked.has(key)) {
    set.asked.set(key, me.api.read(`/api/board/findings?${new URLSearchParams({ project: me.project, measured: kind, offset: String(offset), limit: String(CHECK_PAGE) })}`).then((r) => {
      if (!set.by.has(kind)) set.by.set(kind, (r?.places ?? []).map(([film_s, part]) => ({ set: 'measured', kind, film_s, part: r.parts?.[part] ?? null, line: '', rows: [], raw: null })));
      const list = set.by.get(kind);
      (r?.findings ?? []).forEach((x, k) => { if (list[offset + k]) Object.assign(list[offset + k], { ...findingOf(kind, x), set: 'measured' }); });
    }, () => { if (!set.by.has(kind)) set.by.set(kind, []); }));
  }
  return set.asked.get(key);
}
// The finding in the row's place, read if it is not: drawn again when it has come.
function wantFinding(i) {
  const me = R;
  const x = me.list[i];
  if (!x || x.raw) return;
  const fn = x.set === 'measured' ? readMeasured : readCheck;
  fn(x.kind, i).then(() => { if (R === me && me.list[i] === x && x.raw) { relist(); drawSoon(); } });
}

export function closeReview() {
  const was = R;
  R = null;
  was?.page?.close();
}

// Review's own sheet, and the strong weight its rows are broken in (lines2), once, before it first
// draws.
function styled() {
  const face = getComputedStyle(document.documentElement).getPropertyValue('--face').trim();
  const font = face ? document.fonts.load(`600 13px ${face}`).catch(() => {}) : Promise.resolve();
  return Promise.all([sheet('page'), sheet('review'), font]);
}

// What Review is of its page (page.js).
function room() {
  const me = R;
  const list = h('div', { class: 'rv-list pg-mid scroll-fade' }, h('div', { class: 'rv-space' }));
  list.addEventListener('scroll', drawSoon, { passive: true });
  const large = h('div', { class: 'rv-large pg-one', onclick: () => play() });
  const places = h('div', { class: 'rv-places pg-one' });
  const words = h('div', { class: 'rv-words pg-one' });
  me.parts = { list, large, places, words };
  return {
    el: h('div', { class: 'review' }, list, large, places, words), shows: true, sections: groups, chosen: () => [me.row], take: pickRow, show: () => {},
    draw: drawRoom, said: () => me.said, commands, command, key: onKey, hand: () => whichOf(chosen()),
    // A choice or a tick of the new rule has its own keys.
    passes: (ev) => ev.target.matches?.('input, select'),
    end() { me.k.stop(); me.play.stop(false); },
  };
}
const draw = () => R?.page?.draw();
const drawSoon = () => R?.page?.drawSoon();
// Whether he pressed a row, or opened or closed a heading, since it was put somewhere for him.
const went = () => R.his || R.page.open !== R.at;
// At a row, for him.
function go(row, open) {
  Object.assign(R, { row, at: open });
  R.page.stand(row, open, R.room);
}

// ---------- the rows on the left ----------

function notesList() { return (R.notes?.notes ?? []).map(noteOf); }
function rowsOf() {
  const notes = R.notes?.notes ?? [];
  const noteRows = STATES.map(([k, text]) => ({ key: `note:${k}`, group: 'notes', text, count: notes.filter((n) => STATE(n) === k).length }));
  const checkRows = R.checks.found.map((k) => ({ key: `check:${k}`, group: 'checks', kind: k, text: KINDS[k]?.name ?? words(k), count: R.checks.n.get(k) }));
  const measuredRows = R.measured.found.map((k) => ({ key: `measured:${k}`, group: 'measured', kind: k, text: KINDS[k]?.name ?? words(k), count: R.measured.n.get(k) }));
  const exemptedCount = Number(R.cont?.exempted_count ?? R.cont?.exempted?.length ?? 0);
  const exemptedRows = exemptedCount > 0 ? [{ key: 'exempted:all', group: 'exempted', kind: 'exempted', text: 'Exempted ranges', count: exemptedCount }] : [];
  const more = new Map();
  for (const [g, set] of R.more) more.set(g, set.found.map((k) => ({ key: `${g}:${k}`, group: g, kind: k, text: set.names[k]?.name ?? words(k), count: set.n(k) })));
  return { noteRows, checkRows, measuredRows, exemptedRows, more };
}
// The heading a row is under, from its key.
const groupOf = (key) => ({ note: 'notes', check: 'checks', measured: 'measured', exempted: 'exempted' }[key.slice(0, key.indexOf(':'))] ?? key.slice(0, key.indexOf(':')));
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
// rests clear of the fade. The box begins TOP above the first of them, for the marks round a picture.
const partName = (x) => partIn(x)?.name ?? (x.footage ? 'Footage' : 'Whole Film');
// Notes in film order, then those of the whole film, then those of the footage, each kind together under its name.
const inNotes = (a, b) => inFilm(a, b) || Number(!!a.footage) - Number(!!b.footage);
const TOP = 8;
const LINE_H = 56;
const LINE_GAP = 8;
const PART_H = 22;
const PART_GAP = 10;
function relist() {
  const was = R.list[R.chosen];
  const row = R.row ?? '';
  if (row.startsWith('note:')) {
    const k = row.slice(5);
    R.list = notesList().filter((n) => STATE(n.raw) === k).sort(inNotes);
    readLabels();
  } else if (row.startsWith('check:')) {
    const kind = row.slice(6);
    R.list = R.checks.by.get(kind) ?? [];
    if (!R.checks.by.has(kind)) { const me = R; readCheck(kind).then(() => { if (R === me && me.row === row) { relist(); draw(); } }); }
  } else if (row.startsWith('measured:')) {
    const kind = row.slice(9);
    R.list = R.measured.by.get(kind) ?? [];
    if (!R.measured.by.has(kind)) { const me = R; readMeasured(kind).then(() => { if (R === me && me.row === row) { relist(); draw(); } }); }
  } else if (row === 'exempted:all') {
    R.list = R.checks.by.get('exempted') ?? [];
    if (!R.checks.by.has('exempted')) { const me = R; readCheck('exempted').then(() => { if (R === me && me.row === row) { relist(); draw(); } }); }
  } else R.list = R.more.get(groupOf(row))?.by.get(row.slice(row.indexOf(':') + 1)) ?? [];
  const at = was?.id ? R.list.findIndex((x) => x.id === was.id) : R.list.indexOf(was);
  R.chosen = at >= 0 ? at : clamp(R.chosen, 0, Math.max(0, R.list.length - 1));
  // On a phone nothing stands over the list when the last one in hand is gone from it.
  if (!R.list.length && R.page?.phase === 'one') R.page.phase = 'middle';
  for (const el of R.els.values()) el.remove();
  R.els.clear();
  R.lines = [];
  R.linesH = 0;
  // A kind drawn as pictures is placed as it is drawn (drawTiles).
  const set = R.more.get(groupOf(row));
  const kind = row.slice(row.indexOf(':') + 1);
  R.tiles = row.startsWith('check:') ? alike(kind) : !!set?.grid?.has(kind);
  if (R.tiles) return;
  let y = TOP;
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
// At a heading's first row that holds something, unless he went elsewhere meanwhile.
function stand(key) {
  if (went()) return;
  const { noteRows, checkRows, measuredRows, exemptedRows, more } = rowsOf();
  const row = ({ notes: noteRows, checks: checkRows, measured: measuredRows, exempted: exemptedRows }[key] ?? more.get(key) ?? []).find((r) => r.count);
  if (!row && !R.more.has(key)) return;
  go(row?.key ?? R.row, key);
  relist();
}
function pickRow(key) {
  R.his = true;
  if (R.row === key) return;
  Object.assign(R, { row: key, chosen: 0, list: [] });
  const rows = rowsOf();
  if ((groupOf(key) === 'checks' ? rows.checkRows : rows.more.get(groupOf(key)) ?? []).findIndex((r) => r.key === key) >= ROWS_SHOWN) R.page.unfolded = groupOf(key);
  relist();
  R.parts.list.scrollTop = 0;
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
// What the clips of the stretches in hand are called, as the Library says it, asked by the clips' ids
// (clips.js); without it the right box says the stretch alone.
function readLabels() {
  const me = R;
  me.labels ??= clipLabels({ api: me.api, project: me.project, changed: () => { if (R === me) { relist(); draw(); } } });
  me.labels.want(me.list.filter((x) => x.clip).map((x) => x.clip.asset));
}
const labelOf = (x) => R.labels?.get(x.clip.asset) ?? null;

// ---------- the pictures ----------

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
  // Of a cut, what comes after it; of what comes back, where it is first.
  const places = placesOf(x);
  if (places) return places[KINDS[x.kind].many ? 0 : 1].ask;
  if (x.clip) return clipAsk(R.project, x.clip.asset, x.clip.at, x.clip.end);
  return pin?.clip?.asset && num(pin.source_s) != null ? clipAsk(R.project, pin.clip.asset, pin.source_s, pin.clip.out_s) : null;
}
// The places a finding is about, each with its picture, what stands under it and where it is: in the film and
// in its clip. Those of a moment that comes back; the two shots of a cut, as its read names them, else as the
// shots of the film do. Null for what is of one place.
function placesOf(x) {
  const k = x?.raw && (!x.set || x.set === 'fine') ? KINDS[x.kind] : null;
  if (!k?.many && !k?.pair) return null;
  if (x.placed?.shots !== R.shots) x.placed = { shots: R.shots, places: placesFrom(x, k) };
  return x.placed.places;
}
function placesFrom(x, k) {
  const place = (r, line, last = false) => {
    const [a, b] = [num(r.source_in_s) ?? 0, num(r.source_out_s)];
    const at = k.many ? Math.max(a, num(x.raw.detail?.overlap?.in_s) ?? a) : last && b != null ? Math.max(a, b - 0.5) : a;
    return { line, short: k.many ? time(r.film_in_s) : line, part: r.scene_name, ask: clipAsk(R.project, r.asset, at, b), film: num(r.film_in_s) != null && num(r.film_out_s) != null ? [r.film_in_s, r.film_out_s] : null, clip: { asset: r.asset, in: a, out: b } };
  };
  const named = (x.raw.ranges ?? x.raw.clips ?? []).filter((r) => r?.asset);
  if (k.many) return named.length > 1 ? named.map((r) => place(r, whereOf(r))) : null;
  const lines = k.pair(x.raw);
  let two = named;
  if (two.length !== 2 && R.shots && x.film_s != null) {
    const i = R.shots.list.findIndex((s) => Math.abs(s.film_in_s - x.film_s) < 0.02);
    two = i > 0 && Math.abs(R.shots.list[i - 1].film_out_s - x.film_s) < 0.02 ? [R.shots.list[i - 1], R.shots.list[i]].map((s) => ({ ...s, asset: s.clip })) : [];
  }
  return lines && two.length === 2 ? two.map((r, i) => place(r, lines[i], i === 0)) : null;
}
// What Space plays of a finding, with the film's own sound: each place of one that comes back, the one, then
// the other; a cut from before it to after it; what lasts, with a second round it; a stretch of a clip. The
// clip alone where the film does not give it.
const ROUND_S = 2;
const LONG_S = 12;
function runsOf(x) {
  if (!x?.raw || x.kind === 'note') return [];
  const film = (a, b) => (R.film ? stretchAsk(R.film, Math.max(0, a), Math.min(b, Math.max(0, a) + LONG_S, R.film.root.out)) : null);
  const clip = (c, a = c.in, b = c.out) => (b > a ? { project: R.project, recipe: 'range', of: { asset: c.asset, in: a, out: Math.min(b, a + LONG_S) } } : null);
  const run = (shows, ...asks) => ({ asks: asks.filter(Boolean), shows });
  const places = placesOf(x);
  let runs;
  if (places && KINDS[x.kind].many) runs = places.slice(0, MOST_PLACES).map((p, at) => run([{ at, from: 0 }], p.film && film(...p.film), clip(p.clip)));
  else if (places) {
    const [a, b] = places;
    const from = Math.max(a.film[0], b.film[0] - ROUND_S);
    const to = Math.min(b.film[1], b.film[0] + ROUND_S);
    const whole = film(from, to);
    // Over the end of a part, each side in its own.
    runs = whole && whole.of.out - whole.of.in > to - from - 0.05 ? [run([{ at: 0, from: 0 }, { at: 1, from: b.film[0] - from }], whole)]
      : [run([{ at: 0, from: 0 }], film(from, b.film[0]), clip(a.clip, Math.max(a.clip.in, a.clip.out - ROUND_S))), run([{ at: 1, from: 0 }], film(b.film[0], to), clip(b.clip, b.clip.in, Math.min(b.clip.out, b.clip.in + ROUND_S)))];
  } else if (x.footage) runs = [run([{ at: 0, from: 0 }], clip({ asset: x.clip.asset, in: x.clip.at, out: x.clip.end ?? x.clip.at + ROUND_S }))];
  else {
    const lasts = [x.raw, x.raw.detail].find((r) => num(r?.film_in_s) != null && num(r?.film_out_s) != null);
    runs = x.film_s == null ? [] : [run([{ at: 0, from: 0 }], lasts ? film(lasts.film_in_s - 1, lasts.film_out_s + 1) : film(x.film_s - ROUND_S, x.film_s + ROUND_S))];
  }
  return runs.every((r) => r.asks.length) ? runs : [];
}
// Space, or a press on a picture: from the place pressed.
function play(at = null) {
  const x = chosen();
  const runs = runsOf(x);
  if (runs.length) R.play.press(x, runs, at);
}

// The asks that could give a finding's or note's picture, the most exact first, each of the moment it
// names and of no other: the clip it names itself; else the clip of the shot it is in, as far into
// what the shot uses of the clip as its time is into the shot (at the shot's own speed); else the
// frame of the film at its time (model.js frameAsk). What names a part and no time has the part's own.
function asksOf(x) {
  const out = [];
  const own = ownAsk(x);
  const s = own ? null : shotOf(x);
  if (own) out.push(own);
  else if (s) {
    const speed = s.film_out_s > s.film_in_s && s.source_out_s > s.source_in_s ? (s.source_out_s - s.source_in_s) / (s.film_out_s - s.film_in_s) : 1;
    out.push(clipAsk(R.project, s.clip, s.source_in_s + Math.max(0, x.film_s - s.film_in_s) * speed, s.source_out_s));
  }
  const frame = x.film_s != null ? frameAsk(R.film, x.film_s) : R.film && x.part?.id ? partAsk(R.film.byId.get(x.part.id)) : null;
  if (frame) out.push(frame);
  return out;
}
// A finding's or note's picture at a place on the screen (its row, or large): its still once
// decoded (null while it is on its way, or when none has one: `none`), from the most exact ask that
// has one. A picture of another moment never stands in: the place stays, empty. Nothing at all for
// what names no moment and no part. `wanted`: a still not there yet is put among those to ask for.
function pictureOf(x, place, wanted = true) {
  if (!x) return null;
  // A finding not read yet.
  if (!x.raw) return { img: null };
  const own = ownAsk(x);
  if (!own && x.film_s == null && x.shot == null && !x.part?.id) return null;
  // Its exact picture may come through the shots, then through the film's parts: until each is read
  // its place waits.
  if (R.shots === null && !own && (x.film_s != null || x.shot != null)) return { img: null };
  return R.k.pick(asksOf(x), place, wanted, { img: null, none: R.film !== null });
}
// Where a finding's picture is kept for its place on the screen: by what it is, so it stays with it when one
// before it leaves the list.
const spot = (x, i) => `${R.row} ${x.raw?.mark ? `${x.raw.mark} ${x.film_s}` : i}`;
// ---------- drawing ----------

function drawRoom(lay) {
  if (!R.play.of(chosen())) R.play.stop(false);
  // The stills this drawing wants: the chosen one's large picture first, then the rows in view.
  R.k.wants.clear();
  drawChosen(lay, lay.fr.H);
  drawList(lay);
  R.k.askSoon();
}

// The left list (groups.js): NOTES, CHECKS and the headings after it, each a section with its
// count and its rows; a long one folded after ROWS_SHOWN; a row with nothing in it pale, passed over
// by the keys.
function groups() {
  const { noteRows, checkRows, measuredRows, exemptedRows, more } = rowsOf();
  const loaded = R.cont !== null;
  const row = (r) => ({ key: r.key, text: r.text, count: r.count, pale: !r.count, skip: !r.count });
  const sections = [];
  // A heading carries its count at its right, open or folded, when the read gives rows to list.
  // Its count is what its rows add up to.
  const sum = (rows) => rows.reduce((n, r) => n + r.count, 0);
  const notesN = loaded && R.notes?.failed === undefined && (R.notes?.notes ?? []).length ? sum(noteRows) : null;
  const checksN = loaded && R.cont?.failed === undefined && !nothingRan(R.cont) ? sum(checkRows) : null;
  sections.push({ key: 'notes', heading: 'Notes', count: notesN, rows: loaded ? noteRows.map(row) : [],
    empty: emptyOf('notes'), again: unreadOf('notes') ? () => readBoth() : null });
  const none = loaded && R.cont?.failed === undefined && !nothingRan(R.cont) ? R.checks.nothing : [];
  sections.push({ key: 'checks', heading: 'Checks', count: checksN, rows: loaded ? checkRows.map(row) : [], fold: ROWS_SHOWN,
    empty: emptyOf('checks'), again: unreadOf('checks') ? () => readBoth() : null,
    extra: none.length ? [h('button', { class: 'grp-row grp-more hover-band rv-nothing', type: 'button', 'data-nothing': '', onmousedown: (ev) => ev.preventDefault(), onclick: () => { R.nothingOpen = !R.nothingOpen; draw(); } },
      h('span', { class: 'grp-text', text: !checkRows.length ? `All ${plural(none.length, 'check')} found nothing` : `${plural(none.length, 'check')} found nothing` })),
    ...(R.nothingOpen ? none.map((k) => h('p', { class: 'grp-pale rv-none', 'data-kind': k, text: KINDS[k]?.name ?? words(k) })) : [])] : [] });
  if (loaded && measuredRows.length) {
    sections.push({ key: 'measured', heading: 'Measured notes', count: sum(measuredRows), rows: measuredRows.map(row), fold: ROWS_SHOWN });
  }
  if (loaded && exemptedRows.length) {
    sections.push({ key: 'exempted', heading: 'Agent-marked intent', count: sum(exemptedRows), rows: exemptedRows.map(row) });
  }
  // The headings under CHECKS, each as CHECKS: its count, and its rows when it is open.
  for (const s of MORE) {
    const rows = more.get(s.key);
    if (rows) sections.push({ key: s.key, heading: s.title, count: R.more.get(s.key).says ?? sum(rows), rows: rows.map(row), fold: ROWS_SHOWN });
  }
  R.walks = sections.flatMap((x) => x.rows).filter((r) => !r.skip).length > 1;
  return sections;
}
// What stands in the place of a heading's rows when it has none to list.
const unreadOf = (key) => (key === 'notes' ? R.notes : R.cont)?.failed !== undefined;
function emptyOf(key) {
  if (R.cont === null) return null;
  if (key === 'notes') return R.notes?.failed !== undefined ? 'The notes could not be read.' : !(R.notes?.notes ?? []).length ? 'No notes.' : null;
  return R.cont.failed !== undefined ? 'The checks could not be read.' : nothingRan(R.cont) ? 'No owner rules have run on this film yet.' : !R.checks.found.length && !R.checks.nothing.length ? 'No owner rules broken.' : null;
}

// The middle list: under each part's name as a heading, a row for each finding or note, drawn as
// the Library draws its search results: only the rows in the window are on the page, each placed
// by its own place down the list.
function drawList(lay) {
  const box = R.parts.list;
  const space = box.firstChild;
  if (R.tiles) return drawTiles(lay);
  space.querySelector(':scope > .rv-mark')?.remove();
  Object.assign(box.style, lay.box);
  space.style.height = `${R.linesH}px`;
  let empty = space.querySelector(':scope > .rv-list-empty');
  const row = R.row ?? '';
  // With no note at all the left list says it, and on a phone, where that is not in sight, this.
  const none = !row || (row.startsWith('note:') && !(R.notes?.notes ?? []).length);
  const left = lay.small && none ? emptyOf('notes') : null;
  if (left || (!none && R.cont !== null && !R.list.length && !(row.startsWith('check:') && !R.checks.by.has(row.slice(6))))) {
    if (!empty) empty = space.appendChild(h('p', { class: 'rv-pale rv-list-empty', 'data-empty': 'list' }));
    empty.textContent = left ?? (row.startsWith('note:') ? (row === 'note:open' ? 'No open notes.' : row === 'note:answered' ? 'No answered notes.' : 'No verified notes.')
      : nothingRan(R.cont) ? 'No checks have run on this film yet.' : 'Nothing found.');
  } else empty?.remove();
  const top = box.scrollTop;
  const end = top + box.clientHeight;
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
    // A row reaches 8 past its words on each side for its band (review.css).
    Object.assign(el.style, { transform: `translateY(${l.y}px)`, width: `${lay.grid.w + 16}px` });
    if (l.part == null) { wantFinding(l.i); drawLine(el, l.i, l.y + l.h > top && l.y < end); }
  });
  for (const [k, el] of R.els) if (!seen.has(k)) { el.remove(); R.els.delete(k); }
  fadeHead(box);
}

// The middle box as pictures, in the page's measures (page.js `across`): each picture at
// its own shape in a square place, its foot on the row's line, in the middle of its place; ONE line
// under it in the label size; room under the last row to scroll it clear of the fade. Only the rows in view are on
// the page, so only they ask for their stills.
// The one line under a picture: the time in the film, or the stretch of the clip.
const tileLine = (x) => (x.footage ? x.range : x.film_s == null ? '' : time(x.film_s));
const markEl = () => h('div', { class: 'rv-mark' }, ...['tl', 'tr', 'bl', 'br'].map((k) => h('i', { class: k })));
// Its rows: where each begins, how high its pictures are (as the highest one in it, so that wide ones leave no hole
// over them; one not seen yet is taken for a wide one), and how high it is with the line and the gap under them.
function tileRows() {
  const wide = sizeIn(R.cw, null)[1];
  const rows = [];
  let y = 8;
  for (let i = 0; i < R.list.length; i += R.cols) {
    const tall = Math.max(...R.list.slice(i, i + R.cols).map((x, k) => R.high.get(spot(x, i + k)) ?? wide));
    rows.push({ y, tall, h: tall + UNDER + LABEL_LINE + GAP });
    y += rows.at(-1).h;
  }
  return rows;
}
function drawTiles(lay) {
  const box = R.parts.list;
  const space = box.firstChild;
  space.querySelector(':scope > .rv-list-empty')?.remove();
  Object.assign(box.style, lay.box);
  const { cols, cw } = lay.across();
  if (R.cw !== cw) R.high.clear();
  Object.assign(R, { cols, cw });
  // The pictures any part of whose row is in the box.
  const was = tileRows();
  const inBox = was.flatMap((row, r) => (row.y + row.h - GAP > box.scrollTop && row.y < box.scrollTop + box.clientHeight ? R.list.slice(r * cols, (r + 1) * cols).map((x, k) => ({ x, i: r * cols + k, r, k })) : []));
  for (const t of inBox) {
    wantFinding(t.i);
    t.pic = pictureOf(t.x, spot(t.x, t.i), true);
    t.size = sizeIn(cw, t.pic?.img);
    R.high.set(spot(t.x, t.i), t.size[1]);
  }
  const rows = tileRows();
  const endOf = (all) => (all.length ? all.at(-1).y + all.at(-1).h : 8);
  const end = endOf(rows);
  space.style.height = `${end + FADE - GAP}px`;
  // A row that turned out higher than it was taken for pushes down what he looks at: the one in hand stays in view,
  // and the end of the list stays its end.
  const foot = box.scrollTop + box.clientHeight;
  const held = was[Math.floor(R.chosen / cols)];
  if (end !== endOf(was)) {
    if (held && held.y >= box.scrollTop && held.y + held.h - GAP <= foot) reveal();
    else if (box.scrollTop && foot >= endOf(was) + FADE - GAP - 1) box.scrollTop = box.scrollHeight;
  }
  const seen = new Set();
  let mark = null;
  for (const { x, i, r, k, pic, size: [pw, ph] } of inBox) {
    const { y, tall, h: high } = rows[r];
    seen.add(i);
    let el = R.els.get(i);
    if (!el) {
      el = h('button', { class: 'rv-tile', type: 'button', 'data-i': String(i), onclick: () => press(i) }, h('span', { class: 'rv-pic' }), h('span', { class: 'rv-tile-at', text: tileLine(x) }));
      R.els.set(i, el);
      space.append(el);
    }
    el.classList.toggle('chosen', i === R.chosen);
    Object.assign(el.style, { transform: `translate(${8 + k * (cw + GAP)}px, ${y}px)`, width: `${cw}px`, height: `${high - GAP}px` });
    setPicture(el.firstChild, pw, ph, pic?.img ?? null, pic && !pic.none ? 'waiting' : 'none');
    Object.assign(el.firstChild.style, { left: `${(cw - pw) / 2}px`, top: `${tall - ph}px` });
    el.lastChild.style.top = `${tall + UNDER}px`;
    if (i === R.chosen) mark = { x: 8 + k * (cw + GAP) + (cw - pw) / 2, y: y + tall - ph, w: pw, h: ph };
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
    if (end < box.scrollTop + box.clientHeight + cw) readFlags(kind);
  }
  fadeHead(box);
}
// One of them pressed: in hand, and on a phone over the others.
function press(i) { R.chosen = i; R.page.chose(); draw(); }
// A row: a small picture of the film there, then its time over what was found.
function lineEl(i) {
  const x = R.list[i];
  const at = x.film_s == null ? null : time(x.film_s);
  return h('button', { class: 'rv-line hover-band', type: 'button', 'data-i': String(i), onclick: () => press(i) },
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
// picture of its moment keeps its slot, empty; one that names no moment has no slot, and its words
// start where the picture would.
const SLOT_W = 64;
const SLOT_H = 48;
function drawLine(el, i, inView) {
  el.classList.toggle('chosen', i === R.chosen);
  el.classList.toggle('chosen-band', i === R.chosen);
  const pic = pictureOf(R.list[i], spot(R.list[i], i), inView);
  let slot = el.firstChild.classList.contains('rv-slot') ? el.firstChild : null;
  if (!pic) slot?.remove();
  else {
    if (!slot) { slot = h('span', { class: 'rv-slot' }, h('span', { class: 'rv-pic' })); el.prepend(slot); }
    // A picture on its way, or with none, is given the room of a wide one.
    const a = pic.img ? shapeOf(pic.img) : 16 / 9;
    const pw = Math.min(SLOT_W, SLOT_H * a);
    setPicture(slot.firstChild, pw, a >= 1 ? pw / a : SLOT_H, pic.img, pic.none ? 'none' : 'waiting');
  }
  // The words' lines, for the room left beside the picture (inside the 8 the band reaches each side).
  const text = el.querySelector('.rv-text');
  const w = parseFloat(el.style.width) - 16 - (pic ? SLOT_W + 12 : 0);
  if (text.dataset.w !== String(w)) {
    const { lines, cut } = lines2(text, text.dataset.text, w);
    fill(text, lines.map((l, k) => h('span', { text: k < lines.length - 1 ? `${l} ` : l })));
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
    const row = R.cw && tileRows()[Math.floor(R.chosen / R.cols)];
    if (!row) return;
    const { y, h: high } = row;
    // Clear of the fade at the head once scrolled; the first row at the top unscrolled.
    if (y < box.scrollTop + FADE) box.scrollTop = y <= 8 ? 0 : y - FADE;
    else if (y + high + FADE - GAP > box.scrollTop + box.clientHeight) box.scrollTop = y + high + FADE - GAP - box.clientHeight;
    return;
  }
  const k = R.lines.findIndex((l) => l.i === R.chosen);
  if (k < 0) return;
  const line = R.lines[k];
  const head = R.lines[k - 1]?.part != null ? R.lines[k - 1] : line;
  const least = line.y + line.h - box.clientHeight + 32;
  // Once scrolled, the line above stands in the fade at the head.
  const above = R.lines[R.lines.indexOf(head) - 1];
  if (head.y < box.scrollTop + (box.scrollTop ? FADE : TOP)) box.scrollTop = above ? above.y : 0;
  else if (least > box.scrollTop) box.scrollTop = R.lines.find((l) => l.y >= least)?.y ?? least;
}

function chosen() { return R.list[R.chosen] ?? null; }
// Which one it is, for what its words and its commands act on.
const whichOf = (x) => (x ? x.raw?.id ?? spot(x, R.chosen) : undefined);

// The chosen one in words. A finding: its check's name, which of how many, one sentence (what the
// check looks for, or the finding's own where its read gives one), then its facts. A note: who wrote it and when on one line, its words under
// that, then its facts.
function wordsOf(x) {
  if (!x.raw) return [];
  const rows = [];
  const places = placesOf(x);
  const many = places && KINDS[x.kind].many;
  // Where it is, unless its pictures say it.
  if (x.film_s != null && !many) rows.push(['Where', time(x.film_s), 'where']);
  // A stretch of the footage: its clip by its label, when it has one, and from when to when.
  if (x.footage) rows.push(labelOf(x) && ['Clip', labelOf(x), 'clip'], ['Stretch', x.range, 'stretch']);
  else if ((!x.set || partIn(x)) && !many) rows.push(['Part', partName(x), 'part']);
  const kids = [];
  if (x.kind === 'note') {
    const n = x.raw;
    const st = STATE(n);
    // Beside what he said of a version, where the version plays something else since: the read's own
    // line, as the version's page says it (kept.js byYou).
    const said = (words, since) => [words, since?.line].filter(Boolean).join(', ');
    kids.push(h('p', { class: 'rv-by', text: said([byOf(n.by), when(n.at)].filter(Boolean).join(', '), n.changed_since) }), h('p', { class: 'rv-sentence', text: x.line }));
    // Checked, or opened again: his own word on the answer. Answered alone is not.
    const his = st === 'verified' || (st === 'open' && n.owner_state?.status === 'open');
    rows.push(['State', said(st === 'verified' ? 'Answered, and you checked it' : st === 'answered' ? 'Answered' : 'Open', his ? n.owner_state?.changed_since : null), 'state']);
    if (n.latest_answer) rows.push(['Answer', `${n.latest_answer.label ?? (n.latest_answer.kind === 'export' ? 'an export' : 'a new version')}, by ${byOf(n.latest_answer.by).replace(/^You$/, 'you')}`, 'answer']);
  } else {
    const k = kindOf(x);
    // A stretch of the footage says no sentence: the read's reasons are worded for a program.
    const sentence = x.footage ? null : x.whole ? x.line : k?.says?.(x.raw) ?? plainMessage(x.raw.message);
    const can = k?.can?.(x.raw);
    const on = R.play.of(x);
    // Which of how many: of all the read counts, where only a page of them is in hand.
    kids.push(h('p', { class: 'rv-name', text: k?.name ?? words(x.kind) }), h('p', { class: 'rv-sub' }, h('span', { text: `${R.chosen + 1} of ${R.more.get(x.set)?.n(x.kind) ?? R.list.length}` }), on?.waits || on?.failed ? h('span', { class: 'rv-making', text: on.failed ? 'It could not be made' : 'Being Made' }) : null),
      sentence ? h('p', { class: 'rv-sentence', text: sentence }) : null, can ? h('p', { class: 'rv-can', text: can }) : null);
    // Of a check this screen does not know, the clips it names.
    const [r0, r1] = k ? [] : x.raw.ranges ?? x.raw.clips ?? [];
    if (r0 && num(r0.film_in_s) != null && num(r0.film_out_s) != null) rows.push([r1 ? 'Clips' : 'Clip', r1 ? `${time(r0.film_in_s)} to ${time(r0.film_out_s)}, then ${time(r1.film_in_s)} to ${time(r1.film_out_s)}` : `${time(r0.film_in_s)} to ${time(r0.film_out_s)}`, 'clip']);
    if (many && places.length > MOST_PLACES) rows.push(['Also At', listed(places.slice(MOST_PLACES, MOST_PLACES + 3).map((p) => p.line), places.length - MOST_PLACES - 3), 'also']);
    // The two shots say their own numbers under them.
    for (const [a, b] of places ? [] : x.rows) rows.push([a, b, 'number']);
    const bs = R.cont?.beat_sync;
    if (x.kind === 'off_beat_cuts' && bs?.total) rows.push(['In the Film', `${bs.aligned} of ${plural(bs.total, 'cut')} on the beat`, 'beats']);
  }
  const dl = h('dl', { class: 'rv-rows' });
  for (const [a, b, id] of rows.filter(Boolean)) dl.append(h('dt', { text: a }), h('dd', { 'data-row': id, text: b }));
  return [...kids.filter(Boolean), dl, intentOf(x), ruleOf(x)].filter(Boolean);
}
const button = (text, onclick, attrs = {}) => h('button', { class: 'rv-act', type: 'button', text, onclick, ...attrs });
// That an agent marked it as meant, and his word on that.
function intentOf(x) {
  const it = x.raw?.intent;
  if (!it) return null;
  return h('div', { class: 'rv-more', 'data-testid': 'agent-intent-badge' },
    h('p', { class: 'rv-more-head', text: 'Agent-marked intent' }), h('p', { class: 'rv-can', text: cap([it.label || it.kind, it.note].filter(Boolean).join(': ')) || null }),
    it.id ? h('div', { class: 'rv-acts' }, button('Approve', () => actIntent(it.id, 'confirmed'), { 'data-intent-approve': it.id }), button('Override', () => actIntent(it.id, 'rejected'), { 'data-intent-override': it.id })) : null);
}
// A number of the rule in words: its name, and its value with what it counts.
const UNITS = { s: 's', frames: 'frames', lu: 'LU', db: 'dB' };
function termOf([k, v]) {
  const [, name, unit] = /^(.*?)(?:_(s|frames|lu|db))?$/.exec(k);
  return [words(name), v === true ? 'Yes' : v === false ? 'No' : [typeof v === 'number' ? Math.round(v * 100) / 100 : Array.isArray(v) ? v.join(', ') : v, UNITS[unit]].filter((t) => t != null).join(' ')];
}
// What was only measured can be made a rule: asked, then where it holds.
function ruleOf(x) {
  const sug = x.set === 'measured' ? R.measured.suggestions.get(x.kind) : null;
  if (!sug?.measure) return null;
  const part = partIn(x)?.name || null;
  const dr = R.ruleDraft;
  if (dr?.kind !== x.kind) {
    return h('div', { class: 'rv-more', 'data-testid': 'rule-suggestion' }, h('p', { class: 'rv-can', text: sug.prompt || 'Make this a rule for this film?' }), h('div', { class: 'rv-acts' }, button('Make Rule', () => {
      R.ruleDraft = { kind: x.kind, measure: sug.measure, label: sug.label || words(x.kind), scope: 'film', part, exemptMarked: true, condition: { ...sug.suggested_condition } };
      draw();
    }, { 'data-testid': 'make-rule-btn' })));
  }
  const terms = Object.entries(dr.condition).filter(([k]) => k !== 'exempt_marked_intent').map(termOf);
  return h('div', { class: 'rv-more', 'data-testid': 'rule-builder' }, h('p', { class: 'rv-more-head', text: 'New Rule' }), h('p', { class: 'rv-can', text: dr.label }),
    terms.length ? h('dl', { class: 'rv-terms' }, ...terms.flatMap(([a, b]) => [h('dt', { text: a }), h('dd', { text: b })])) : null,
    h('select', { class: 'field rv-select', 'data-testid': 'rule-scope-select', 'aria-label': 'Where it holds', onchange: (ev) => { dr.scope = ev.target.value; } },
      ...[['film', 'This Film'], part && ['part', `Only in ${part}`], ['kind', `Only ${dr.label}`]].filter(Boolean).map(([value, text]) => h('option', { value, text, selected: dr.scope === value }))),
    h('label', { class: 'rv-check' }, h('input', { type: 'checkbox', checked: dr.exemptMarked, onchange: (ev) => { dr.exemptMarked = ev.target.checked; } }), 'Allow agent-marked exceptions'),
    h('div', { class: 'rv-acts' }, button('Save Rule', saveSuggestedRule, { 'data-testid': 'save-suggested-rule' }), button('Cancel', () => { R.ruleDraft = null; draw(); })));
}

// The sign of a player on the picture of what can be played: Play, or Pause while it plays. Where the picture is a
// button itself (its places) it is a sign alone; pressed, both do as Space does.
function signOf(x, tag) {
  if (!runsOf(x).length) return null;
  return R.signs[tag] = playSign(R.signs[tag], !!R.play.of(x)?.playing, () => play(), { tag });
}

// The right box, as the Library fills it for its chosen clip (library.js drawChosen, the same
// numbers): the picture as large as it can be at its own shape, the words under it (wide) or beside
// it (upright), never down onto the commands. A picture on its way, or with none, has the
// room of a wide one; what names no moment has its words from the top.
function drawChosen(lay, H) {
  const P = R.parts;
  const x = chosen();
  wantFinding(R.chosen);
  const rw = lay.right.r - lay.right.x;
  fill(P.words, x ? wordsOf(x) : [], whichOf(x));
  const on = x ? R.play.of(x) : null;
  // Its places side by side, the words under them.
  const places = placesOf(x)?.slice(0, MOST_PLACES);
  P.places.style.display = places ? '' : 'none';
  if (!places) P.places.replaceChildren();
  else {
    P.large.style.display = 'none';
    Object.assign(P.words.style, { left: `${lay.right.x}px`, width: `${rw}px`, maxHeight: '' });
    Object.assign(P.places.style, { left: `${lay.right.x}px`, top: `${lay.top}px`, width: `${rw}px` });
    const put = () => drawPlaces(P.places, places, { w: rw, room: Math.max(lay.small ? 160 : 0, Math.min((lay.small ? 0.42 : 0.62) * H, lay.bottom - lay.top - P.words.scrollHeight - 24)), look: (p, i) => R.k.pick([p.ask, p.film && frameAsk(R.film, i || KINDS[x.kind].many ? p.film[0] : Math.max(p.film[0], p.film[1] - 0.5))].filter(Boolean), `place ${i}`, true, { img: null, none: R.film !== null }), playing: on, press: (i) => play(i), sign: signOf(x, 'span') });
    let high = put();
    // Where a picture is too narrow for the name of its part, the parts stand with the facts.
    if (KINDS[x.kind].many && P.places.dataset.short) {
      P.words.querySelector('.rv-rows').prepend(...places.filter((p) => p.part).flatMap((p) => [h('dt', { text: p.short }), h('dd', { 'data-row': 'place', text: p.part })]));
      high = put();
    }
    Object.assign(P.words.style, { top: `${lay.top + high + 24}px`, maxHeight: `${Math.max(0, lay.bottom - lay.top - high - 24)}px` });
    R.play.go();
    return;
  }
  const pic = pictureOf(x, 'large');
  P.large.style.display = pic ? '' : 'none';
  if (!pic) {
    Object.assign(P.words.style, { left: `${lay.right.x}px`, top: `${lay.top}px`, width: `${rw}px`, maxHeight: `${lay.bottom - lay.top}px` });
    return;
  }
  // What plays stands in the place of the still, at its shape.
  const seen = on?.el ?? pic.img;
  const a = seen ? shapeOf(pic.img ?? seen) : 16 / 9;
  let pw;
  let ph;
  let wx;
  let wy;
  let ww;
  if (a >= 1 || lay.small) {
    ww = rw;
    Object.assign(P.words.style, { width: `${ww}px`, maxHeight: '' });
    const need = P.words.scrollHeight;
    ph = Math.max(lay.small ? 160 : 80, Math.min((lay.small ? 0.42 : 0.5) * H, lay.bottom - lay.top - need - 24, rw / a));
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
  setPicture(P.large, pw, ph, seen, pic.none ? 'none' : 'waiting', null, null, [signOf(x, 'button')].filter(Boolean));
  uncut(on?.el);
  R.play.go();
}

// ---------- commands and keys ----------

function noteActions(x) {
  if (x?.kind !== 'note') return [];
  const st = STATE(x.raw);
  return [
    st === 'open' && { id: 'answered', keys: ['A'], label: 'Answered' },
    st !== 'verified' && { id: 'verify', keys: ['V'], label: 'Verify' },
    st !== 'open' && { id: 'reopen', keys: ['O'], label: 'Reopen' },
  ].filter(Boolean);
}
// Whether he can say of it that it is fine as it is, or take that back.
const canWave = (x) => !!x?.raw?.mark && (!x.set || x.set === 'fine');
// At most four commands and the way out, in the order of every view: the groups on the left (Up
// and Down), the findings in the middle (Left and Right), the chosen one's own, the way out. What has three
// of its own (a note, a finding of the checks) has them in the place of Left and Right, which move through
// them all the same.
function commands() {
  const x = chosen();
  return [
    R.walks && { id: 'groups', keys: ['↑', '↓'], label: 'Groups' },
    x?.kind !== 'note' && !canWave(x) && R.list.length > 1 && { id: 'lines', keys: ['←', '→'], label: 'Findings' },
    // On a phone the sign on the picture is enough.
    !R.page.small && runsOf(x).length > 0 && { id: 'play', keys: ['Space'], label: R.play.of(x)?.playing ? 'Pause' : 'Play' },
    x && R.onGoto && x.film_s != null && { id: 'goto', keys: ['Return'], label: 'Go to' },
    canWave(x) && { id: 'fine', keys: ['F'], label: x.set === 'fine' ? 'Bring Back' : 'Fine as it is' },
    ...noteActions(x),
  ];
}
function command(id) {
  if (id === 'lines') return move(1);
  if (id === 'goto') return goto();
  if (id === 'play') return play();
  if (id === 'fine') return wave();
  if (id === 'answered' || id === 'verify' || id === 'reopen') return act(id);
}
function move(d) {
  if (!R.list.length) return;
  R.chosen = clamp(R.chosen + d, 0, R.list.length - 1);
  reveal();
  draw();
}
function goto() {
  const x = chosen();
  if (!x || !R.onGoto || x.film_s == null) return;
  R.onGoto({ part: partIn(x), film_s: x.film_s });
}
// Fine as it is, or not any more: gone from its list at once, the next one in hand, and written; the lists
// are read again when all he said is written. Refused, it is there again, with why.
async function wave() {
  const me = R;
  const x = chosen();
  if (!canWave(x)) return;
  const back = x.set === 'fine';
  me.list.splice(me.chosen, 1);
  if (!back) me.checks.n.set(x.kind, Math.max(0, me.checks.n.get(x.kind) - 1));
  me.said = '';
  me.owed += 1;
  relist();
  reveal();
  draw();
  const op = { op: 'finding_fine', project: me.project, check: x.kind, mark: x.raw.mark, ...(back ? { fine: false } : {}) };
  const failed = await (me.acts = me.acts.then(() => me.api.act([op], { shown: true })).then(() => null, (e) => e?.line ?? ''));
  me.owed -= 1;
  if (R !== me) return;
  if (failed != null) me.said = `Nothing was changed. ${failed}`.trim();
  if (!me.owed) await readAgain();
}
async function actIntent(factId, checked) {
  const me = R;
  if (!me || !factId) return;
  me.said = '';
  try {
    await me.api.act([{ op: 'range_fact_check', project: me.project, fact: factId, checked }]);
  } catch (e) {
    if (R !== me) return;
    me.said = `Nothing was changed. ${e?.line ?? ''}`.trim();
    draw();
    return;
  }
  if (R !== me) return;
  await readAgain();
}
async function saveSuggestedRule() {
  const me = R;
  const dr = me?.ruleDraft;
  if (!dr) return;
  me.said = '';
  draw();
  const condition = { ...(dr.condition || {}), exempt_marked_intent: dr.exemptMarked };
  if (dr.scope === 'part' && dr.part) condition.only_parts = [dr.part];
  const op = {
    op: 'check',
    project: me.project,
    measure: dr.measure,
    level: 'work',
    text: `${dr.label}${dr.scope === 'part' && dr.part ? ` in ${dr.part}` : ''}`,
    ...condition,
  };
  try {
    await me.api.act([op]);
  } catch (e) {
    if (R !== me) return;
    me.said = `Nothing was changed. ${e?.line ?? ''}`.trim();
    draw();
    return;
  }
  if (R !== me) return;
  me.ruleDraft = null;
  await readAgain();
}
async function readAgain() {
  const me = R;
  const read = (more) => me.api.read(`/api/board/findings?${new URLSearchParams({ project: me.project, ...more })}`).catch(() => null);
  const [cont, fine] = await Promise.all([read({}), read({ check: 'fine' })]);
  if (R !== me || me.owed || !cont) return;
  const next = checksOf(cont);
  const nextMeasured = measuredOf(cont);
  const row = me.row ?? '';
  const kind = row.startsWith('check:') ? row.slice(6) : null;
  const mKind = row.startsWith('measured:') ? row.slice(9) : null;
  // The list in hand with it, so that it is there when it is drawn.
  if (kind && next.n.get(kind)) await Promise.all([readCheck(kind, 0, next), readCheck(kind, Math.min(me.chosen, next.n.get(kind) - 1), next)]);
  if (mKind && nextMeasured.n.get(mKind)) await Promise.all([readMeasured(mKind, 0, nextMeasured), readMeasured(mKind, Math.min(me.chosen, nextMeasured.n.get(mKind) - 1), nextMeasured)]);
  if (row === 'exempted:all' && cont.exempted_count > 0) await readCheck('exempted', 0, next);
  if (R !== me || me.owed || me.row !== (row || null)) return;
  me.cont = cont;
  me.checks = next;
  me.measured = nextMeasured;
  const set = fineOf(fine);
  if (set) me.more.set('fine', set);
  else me.more.delete('fine');
  // The last of its kind is gone: the first kind of its heading that has some, else the first there is.
  const { noteRows, checkRows, measuredRows, exemptedRows, more } = rowsOf();
  const all = [...checkRows, ...measuredRows, ...exemptedRows, ...more.get('fine') ?? []];
  if (me.row && !me.row.startsWith('note:') && !all.concat(...more.values()).some((r) => r.key === me.row)) {
    const to = all.find((r) => r.group === groupOf(me.row)) ?? all[0] ?? noteRows.find((r) => r.count);
    if (to) { go(to.key, groupOf(to.key)); me.chosen = 0; }
  }
  relist();
  draw();
}
async function act(id) {
  const x = chosen();
  if (x?.kind !== 'note' || !noteActions(x).some((c) => c.id === id)) return;
  const op = id === 'answered' ? { op: 'note_status', project: R.project, note: x.id, status: 'answered', verified: false }
    : id === 'verify' ? { op: 'note_verify', project: R.project, note: x.id }
      : { op: 'note_reopen', project: R.project, note: x.id };
  const me = R;
  me.said = '';
  draw();
  try { await me.api.act([op]); } catch (e) {
    if (R !== me) return;
    me.said = `Nothing was changed. ${e?.line ?? ''}`.trim();
    draw();
    return;
  }
  if (R !== me) return;
  const notes = await me.api.read(`/api/board/notes?${new URLSearchParams({ project: me.project })}`).catch(() => null);
  if (R !== me) return;
  if (notes) me.notes = notes;
  relist();
  draw();
}
// The keys of what is in hand; the page has the others (page.js).
function onKey(ev) {
  const does = { ArrowLeft: () => move(-1), ArrowRight: () => move(1), Enter: goto, ' ': () => play(), f: wave, a: () => act('answered'), v: () => act('verify'), o: () => act('reopen') }[ev.key.length === 1 ? ev.key.toLowerCase() : ev.key];
  does?.();
  return !!does;
}
