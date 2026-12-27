// A made-up film for the Review screen (src/board/review.js), with much to say about it: 120 findings
// and 3 notes, the longest note 240 characters, 6 parts with names up to 28 characters. The findings:
// 61 of 500 cuts off the beat, 26 level jumps at joins (one at a song join), 5 gaps, 9 cuts
// mid-word, 6 stretches of music over speech, 5 music cuts mid-phrase, 4 cuts before a payoff, 2
// stretches of footage used twice, 1 repeated moment and 1 camera jump; 5 checks found nothing.
// The shapes are those src/continuity.mjs, src/notes.mjs and src/story.mjs build: every finding and
// note carries a pin (its place in the film, its part, the clip there and the time inside it); a cut
// off the beat carries no pin, only the clips it joins; each part names its own picture.
// Every word, number and picture here is made up; nothing reaches a model or the network. A stand-in
// daemon answers the reads, makes the pictures and keeps every owner act in `acts`.
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import zlib from 'node:zlib';
import { ROOT } from './helpers.mjs';
import { findingsPart, mediaPart } from './stand-in-reads.mjs';

export const COUNTS = { cuts: 500, offBeat: 61, levelJumps: 26, gaps: 5, midWord: 9, overSpeech: 6, midPhrase: 5, payoff: 4, usedTwice: 2, sameMoment: 1, camera: 1, findings: 120, nothing: 5, notes: 3, openNotes: 2, answeredNotes: 1, verifiedNotes: 0, longestNote: 240 };
export const PARTS = [
  { id: 'sc1', name: 'Arrival', from: 0, to: 150 },
  { id: 'sc2', name: 'Ferry to the island', from: 150, to: 360 },
  { id: 'sc3', name: 'The ridge walk over the lake', from: 360, to: 560 },
  { id: 'sc4', name: 'Market morning', from: 560, to: 760 },
  { id: 'sc5', name: 'Night along the shore', from: 760, to: 960 },
  { id: 'sc6', name: 'Going home', from: 960, to: 1080 },
];
const PROJECT = 'film';

function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const r6 = (x) => Math.round(x * 1e6) / 1e6;
const r2 = (x) => Math.round(x * 100) / 100;
const partAt = (t) => PARTS.find((p) => t >= p.from && t < p.to) ?? PARTS.at(-1);

// The made-up clips, each known by its number: its shape and its length in seconds. Half are
// upright phone clips, and half of those come as a wide frame with the clip between black bars (as
// a still of the film's own cut does); one in eight is square, one in eight very wide.
// [file width, file height, inside width, inside height], the inside centred.
export const SHAPES = { wide: [480, 270, 480, 270], barred: [480, 270, 152, 270], upright: [270, 480, 270, 480], square: [240, 240, 240, 240], verywide: [480, 200, 480, 200] };
const SHAPE_BY = ['wide', 'barred', 'upright', 'wide', 'barred', 'square', 'verywide', 'upright'];
const BASE = 0xc0ffee000000;
export const asset = (i) => `a${(BASE + i).toString(16).padStart(16, '0')}`;
export const numberOf = (id) => (typeof id === 'string' && /^a[0-9a-f]{16}$/.test(id) ? parseInt(id.slice(1), 16) - BASE : null);
export const shapeOf = (id) => SHAPE_BY[numberOf(id) % SHAPE_BY.length];
export const lengthOf = (id) => 8 + (numberOf(id) % 5) * 4;
// The file the stand-in daemon answers a clip's still with: its shape and one of six looks.
export const fileOf = (id) => `/media/still/${shapeOf(id)}-${numberOf(id) % 6}.png`;
// The film itself, one sequence: each part is a stretch of it, asked as the story read asks it (the
// first minute, seconds as exact strings); the second part plays ranges of its own clips instead.
export const FILM = 'a27e6b1d0c9f8a331';
// What each part shows as its own picture: its first clip; the last part has none to show.
const PART_CLIPS = { sc1: 2000, sc2: 2003, sc3: 2001, sc4: 2008, sc5: 2006, sc6: 2011 };
const PART_NONE = 'sc6';

// `checks`: 'full' (the counts above) or 'none' (no cut measured, nothing found).
// `notes`: 'full' (3) or 'none'.
export function madeReview({ checks = 'full', notes = 'full' } = {}) {
  const r = rng(5);
  const findings = [];
  // A pin as the daemon builds it: the clip in the film at t, what the film uses of it (in_s to
  // out_s inside the clip), and the time inside it; at a join that is the outgoing clip's last frame.
  const pinOf = (t, { i = Math.floor(t), end = false, range = null, clip = true } = {}) => {
    const part = partAt(t);
    const [a, b] = range ?? [(i % 3) * 1.5, (i % 3) * 1.5 + 4];
    return { film_s: r6(t), part: { id: part.id, name: part.name }, clip: clip ? { asset: asset(i), item: null, in_s: a, out_s: b } : null, source_s: !clip ? null : end ? b : r6(a + ((t * 7) % (b - a - 0.6))), song: null };
  };
  const found = (check, t, message, detail, more = {}) => { const pin = more.pin ?? pinOf(t); findings.push({ check, severity: 'warning', message, scene: pin.part.id, version: null, at_s: t, detail, ...more, pin }); };

  // Cuts: 500 edges through the film; 61 of them off the beat, the rest on it.
  const edges = Array.from({ length: COUNTS.cuts }, (_, i) => r6(((i + 1) * 1080) / (COUNTS.cuts + 1) + (r() - 0.5) * 0.6));
  const offIdx = new Set();
  while (offIdx.size < COUNTS.offBeat) offIdx.add(Math.floor(r() * COUNTS.cuts));
  const off_beat_cuts = [];
  const aligned_cuts = [];
  edges.forEach((t, i) => {
    const p = partAt(t);
    if (offIdx.has(i)) {
      const fr = r2((r() < 0.5 ? -1 : 1) * (3 + Math.floor(r() * 10)));
      off_beat_cuts.push({ scene: p.id, scene_name: p.name, film_at: String(t), film_at_s: t, nearest_beat_s: r6(t - fr / 30), offset_s: r6(fr / 30), offset_frames: fr, from_asset: asset(i), to_asset: asset(i + 1) });
    } else aligned_cuts.push({ scene: p.id, scene_name: p.name, film_at: String(t), film_at_s: t, nearest_beat_s: t, offset_s: 0, offset_frames: 0, is_downbeat: i % 4 === 0, to_source_in_s: (i % 3) * 1.5 });
  });
  // Level jumps at 25 joins and at one song join: the daemon keeps each in the findings and in its
  // own lists. The first is on an upright clip.
  const loudness_jumps = [];
  const join_level_jump = [];
  for (let k = 0; k < COUNTS.levelJumps - 1; k++) {
    const t = edges[Math.floor((k + 0.5) * (COUNTS.cuts / (COUNTS.levelJumps - 1)))];
    const p = partAt(t);
    const scene = k % 6 === 4;
    const from = r2(-30 + r() * 8);
    const delta = r2((r() < 0.6 ? 1 : -1) * (8.2 + r() * 6));
    const lj = { boundary: scene ? 'scene' : 'cut', scene: p.id, scene_name: p.name, from_scene: p.id, from_scene_name: p.name, to_scene: p.id, to_scene_name: p.name, film_at: String(t), film_at_s: t, from_asset: asset(k), to_asset: asset(k + 1), from_lufs: from, to_lufs: r2(from + delta), delta_lu: delta, abs_delta_lu: Math.abs(delta) };
    const pin = pinOf(t, { i: 2 + k * 3, end: true });
    loudness_jumps.push(lj);
    join_level_jump.push({ ...lj, join_kind: scene ? 'scene' : 'audio', pin });
    found('join_level_jump', t, `Loudness jump of ${delta > 0 ? '+' : ''}${delta} LU at ${lj.boundary} join (${t} s: ${from} to ${lj.to_lufs} LUFS).`, { join_kind: scene ? 'scene' : 'audio', from_asset: lj.from_asset, to_asset: lj.to_asset, from_lufs: from, to_lufs: lj.to_lufs, delta_lu: delta, abs_delta_lu: Math.abs(delta) }, { pin });
  }
  {
    const t = 562.48;
    const pin = { ...pinOf(t, { end: true }), song: { asset: asset(900), song_s: 0 } };
    join_level_jump.push({ join_kind: 'song', boundary: 'song', scene: pin.part.id, scene_name: pin.part.name, film_at_s: t, from_asset: asset(899), to_asset: asset(900), from_lufs: -16.4, to_lufs: -7.1, delta_lu: 9.3, abs_delta_lu: 9.3, pin });
    found('join_level_jump', t, `Song join at ${t} s jumps +9.3 LU (-16.4 to -7.1 LUFS).`, { join_kind: 'song', from_asset: asset(899), to_asset: asset(900), from_lufs: -16.4, to_lufs: -7.1, delta_lu: 9.3, abs_delta_lu: 9.3 }, { pin });
  }
  // Five gaps on the main storyline, beside the findings as the daemon keeps them. Each is pinned
  // to the clip that ends where it starts (a square one, a very wide one, an upright in bars); the
  // second and the last come after nothing, so they name no clip, and the last part has no picture.
  const gaps = [[93.4, 0.2, { i: 5 }], [301.2, 1.4, { clip: false }], [488.06, 0.533333, { i: 6 }], [702.9, 3.2, { i: 1 }], [1011.5, 0.1, { clip: false }]].map(([t, d, at]) => {
    const p = partAt(t);
    return { scene: p.id, scene_name: p.name, kind: 'gap', film_in: String(t), film_out: String(r6(t + d)), film_in_s: t, film_out_s: r6(t + d), duration: String(d), duration_s: d, frames: Math.round(d * 30), pin: pinOf(t, { ...at, end: true }) };
  });
  // Cuts mid-word. The first is on an upright clip inside bars; the second ends on the last frame
  // of its whole clip, so its picture is the clip's last half second.
  [118.2, 204.6, 377.9, 431.4, 590.3, 655.7, 801.2, 873.5, 1002.8].forEach((t, k) => {
    const edge = k % 3 === 1 ? 'out' : 'in';
    const pin = k === 0 ? pinOf(t, { i: 9 }) : k === 1 ? pinOf(t, { i: 10, range: [4, lengthOf(asset(10))], end: true }) : pinOf(t, { end: edge === 'out' });
    found('mid_word_cut', t, `Clip audio ${edge === 'in' ? 'starts' : 'ends'} mid-word at ${t} s.`, { edge, source_at_s: pin.source_s }, { pin });
  });
  [[66.3, 2.5, -2.4], [240.8, 0.9, -3.1], [402.2, 4.2, -1.8], [611.9, 1.6, -3.6], [820.4, 12.4, -0.9], [1040.1, 0.6, -3.9]].forEach(([t, overlap, db]) => {
    found('unducked_music', t, `Music at ${db} dB over ${overlap} s of speech at ${t} s.`, { music_db: db, overlap_s: overlap, film_in_s: t, film_out_s: r6(t + overlap) });
  });
  [[150.6, 'entry', 0], [358.9, 'exit', 208.3], [560.2, 'entry', 12.5], [759.4, 'exit', 199.2], [960.3, 'entry', 0]].forEach(([t, edge, at]) => {
    found('song_mid_phrase_cut', t, `Song ${edge} at ${t} s lands mid-phrase.`, { edge, song_at_s: at }, { pin: { ...pinOf(t), song: { asset: asset(900 + Math.floor(t / 200)), song_s: at } } });
  });
  [[131.7, 1.5, 'the jump into the water'], [470.4, 0.8, 'the laugh'], [688.2, 2.6, 'the wave over the bow'], [905.9, 3.4, 'the toast']].forEach(([t, by, label]) => {
    found('clipped_before_payoff', t, `Clip ends ${by} s before its payoff (${label}) at ${t} s.`, { clipped_by_s: by, kind: 'payoff', label });
  });
  // Footage used twice; the second is on a clip the daemon will not show (it refuses the whole call).
  const refuseStill = new Set([asset(301)]);
  [[222.4, 815.6, 2.5], [512.9, 933.1, 1.2]].forEach(([t, again, d], k) => {
    const [p, q] = [partAt(t), partAt(again)];
    const ranges = [{ asset: asset(300 + k), scene: p.id, scene_name: p.name, film_in_s: t, film_out_s: r6(t + d + 1), source_in_s: 3, source_out_s: r6(4 + d) }, { asset: asset(300 + k), scene: q.id, scene_name: q.name, film_in_s: again, film_out_s: r6(again + d), source_in_s: 4, source_out_s: r6(4 + d) }];
    found('duplicate_footage', t, `${d} s of the same footage plays at ${t} s and at ${again} s.`, { overlap: { in_s: 4, out_s: r6(4 + d), duration_s: d } }, { ranges, pin: pinOf(t, { i: 300 + k, range: [3, r6(4 + d)] }) });
  });
  // The same moment twice in a row, once.
  {
    const t = 412.3;
    const p = partAt(t);
    const ranges = [{ asset: asset(48), scene: p.id, scene_name: p.name, film_in_s: 409.1, film_out_s: t, source_in_s: 12.2, source_out_s: 15.4 }, { asset: asset(48), scene: p.id, scene_name: p.name, film_in_s: t, film_out_s: 416.8, source_in_s: 14.1, source_out_s: 18.6 }];
    found('adjacent_same_moment', t, `Adjacent clips at ${t} s repeat the same moment (overlapping source range shown back to back).`, { reason: 'overlapping source range shown back to back' }, { ranges, pin: pinOf(t, { i: 48, range: [14.1, 18.6] }) });
  }
  // One camera jump, on a clip no picture can be made of: it shows its part's picture.
  const noStill = new Set([asset(704)]);
  found('camera_clash', 704.1, 'Cut at 704.1 s jumps from Apple iPhone 15 Pro to DJI Osmo Action 4 footage with nothing carrying it.', { from_camera: 'Apple iPhone 15 Pro', to_camera: 'DJI Osmo Action 4' }, { pin: pinOf(704.1, { i: 704 }) });

  // Each has the mark the daemon gives it (continuity/fine.mjs).
  [...findings, ...gaps, ...off_beat_cuts].forEach((x, i) => { x.mark = (i + 1).toString(16).padStart(16, '0'); });
  const none = checks === 'none';
  const n = (check) => (none ? 0 : findings.filter((f) => f.check === check).length);
  const counts = {
    duplicate_footage: n('duplicate_footage'), clip_used_twice: n('duplicate_footage'), flash_frames: 0, gaps: none ? 0 : gaps.length, loudness_jumps: none ? 0 : loudness_jumps.length, join_level_jump: n('join_level_jump'),
    adjacent_same_moment: n('adjacent_same_moment'), weak_drop_pick: 0, song_fade_cut: 0, song_mid_phrase_cut: n('song_mid_phrase_cut'), clipped_before_payoff: n('clipped_before_payoff'), outside_group_face: 0, camera_clash: n('camera_clash'), placeholder_done: 0,
    mid_word_cut: n('mid_word_cut'), unducked_music: n('unducked_music'), song_joins: none ? 0 : 9, findings: none ? 0 : findings.length, off_beat_cuts: none ? 0 : off_beat_cuts.length,
  };
  counts.total_issues = none ? 0 : findings.length + gaps.length;
  const continuity = {
    project: PROJECT, scene: null, threshold_lu: 8, counts,
    findings: none ? [] : findings, duplicate_footage: [], clip_used_twice: [], flash_frames: [], gaps: none ? [] : gaps, loudness_jumps: none ? [] : loudness_jumps, join_level_jump: none ? [] : join_level_jump,
    adjacent_same_moment: [], weak_drop_pick: [], song_fade_cut: [], song_mid_phrase_cut: [], clipped_before_payoff: [], outside_group_face: [], camera_clash: [], placeholder_done: [], mid_word_cut: [], unducked_music: [], song_joins: [],
    beat_sync: none
      ? { available: false, aligned: 0, downbeat_aligned: 0, off_beat: 0, total: 0, share: null, tolerance_frames: 2, aligned_cuts: [], off_beat_cuts: [] }
      : { available: true, aligned: aligned_cuts.length, downbeat_aligned: aligned_cuts.filter((c) => c.is_downbeat).length, off_beat: off_beat_cuts.length, total: COUNTS.cuts, share: r6(aligned_cuts.length / COUNTS.cuts), tolerance_frames: 2, aligned_cuts, off_beat_cuts },
    line: 'made up',
  };

  // Three notes, as he and his agents write them: his own on a clip (so pinned to the clip and the
  // time inside it), the critic's of 240 characters and an agent's on a part alone.
  const note = (id, t, text, by, at, pin) => { const p = partAt(t); return { id, uri: `cut0://precedent/${id}`, project: PROJECT, scene: p.id, scene_name: p.name, status: 'open', verified: false, text, by, at, sequence: null, t: null, time_anchored: true, pin, answered_by: [], latest_answer: null, owner_state: null, class: 'D' }; };
  const list = notes === 'none' ? [] : [
    note('t12', 171.4, 'The ferry horn comes in too loud after the quiet harbour shot; bring it down or start it later.', { kind: 'owner' }, '2026-12-16T14:05:00Z', pinOf(171.4, { i: 176 })),
    note('t15', 618.9, 'Market: three close-ups of food in a row feel the same. Keep the first, then go to the wide of the stalls to show where we are, and hold that wide until a baker looks up; the cut to the bread table can wait for the next phrase of the music.', { kind: 'critic', name: 'cut0 critic' }, '2026-12-17T09:41:00Z', pinOf(618.9, { clip: false })),
    note('t19', 455.0, 'The ridge walk drags in the middle; cut the second climb so the view lands on the chorus.', { kind: 'agent', lane: 'film-v4', role: 'film lead' }, '2026-12-17T18:22:00Z', pinOf(455.0, { clip: false })),
  ];
  if (list[2]) Object.assign(list[2], { status: 'answered', latest_answer: { id: 'b88', kind: 'branch', label: 'v4', scene: 'sc3', by: { kind: 'agent', lane: 'film-v4', role: 'film lead' }, at: '2026-12-17T21:10:00Z' } });

  // The film's parts as the story read gives them, each with what it plays first: the first minute
  // of its stretch of the film with the seconds as exact strings, or (the second part) its ranges.
  const side = (p) => (p.id === 'sc2' ? { ranges: [`cut0://range/${asset(PART_CLIPS.sc2)}/0-3`, `cut0://range/${asset(PART_CLIPS.sc2 + 8)}/2-7`] } : { asset: FILM, in: String(p.from), out: String(p.from + 60) });
  const children = PARTS.map((p) => ({ id: p.id, key: p.id, name: p.name, parent: 'film', depth: 1, film_in_s: p.from, film_out_s: p.to, duration_s: p.to - p.from,
    plays: { from: 'cut' }, cut: { pieces: [{ kind: 'final-cut', sequence: FILM, run: 'r1', in_s: p.from, out_s: p.to, in: { item: `i${p.from}`, offset_s: 0 }, out: { item: `i${p.to}`, offset_s: 0 } }], duration_s: p.to - p.from, made: 'split' },
    choices: [], threads: [], working: [], suggested: [], children: [], notes: [], preview: { request: { project: PROJECT, recipe: 'range', of: side(p) }, id: `pv-${p.id}`, status: 'not made', url: null } }));
  const story = { project: PROJECT, film: { id: 'film', key: 'film', name: 'Film', parent: null, depth: 0, film_in_s: 0, film_out_s: 1080, duration_s: 1080, plays: { from: 'scenes' }, cut: null, choices: [], threads: [], working: [], suggested: [], notes: [], preview: null, children },
    threads: [], proposals: [], earlier: [], working: [], unplaced: [], line: null };
  // Each part's ask, word for word, and the clip whose picture answers it (none for the last part).
  const partStills = new Map(children.map((c) => [JSON.stringify(c.preview.request.of), c.id === PART_NONE ? null : asset(PART_CLIPS[c.id])]));
  // What the film shows at a time in it: nothing inside a gap; the clip of the finding or note there
  // when it names one; else the clip of that second.
  const filmAt = (t) => (gaps.some((g) => t >= g.film_in_s && t < g.film_out_s) ? null : [...findings, ...list].find((x) => x.pin.film_s === t && x.pin.clip)?.pin.clip.asset ?? asset(Math.floor(t)));
  // The clip an ask of the film shows, or null: the film at a time in it, or the second part's ranges
  // as far as they go.
  const shows = (of) => {
    if (typeof of.in !== 'number' || typeof of.out !== 'number' || !(of.out > of.in) || of.in < 0 || of.in >= (of.ranges ? 8 : 1080)) return null;
    const at = of.ranges ? asset(PART_CLIPS.sc2 + (of.in < 3 ? 0 : 8)) : filmAt(of.in);
    return noStill.has(at) || refuseStill.has(at) ? null : at;
  };
  return { continuity, notes: list, story, partStills, noStill, refuseStill, filmAt, shows };
}

// The reads about the cut and its footage that Review asks for beside the checks: the film's 150
// shots, the taste warnings by rule, the findings of the export checks with no measured export file,
// and the flag proposals. One warning is said more strongly than the rest (the read says them all
// alike), to hold the rule that only an uncommon severity is shown. The flag proposals come 200 a
// read and `total` says how many in all: 460 here, on 230 clips, with one kind (260) longer than a
// read gives at once. A third of those clips carry no label but their file name, one a label of 56
// characters. The media read is the one the Library reads every clip from.
// `cut: 'one'`: the readback's five lists are empty and the edit table's checks hold one fault.
// 'differs' (Final Cut stored
// some shots otherwise: 1 missing, 1 only in Final Cut, 3 frame drifts, 2 levels, 1 speed, and 3
// faults, one of them on a gap piece of the cut list that is no shot), 'matches'
// (nothing differs, no fault) and 'table' (no readback at all, no fault).
// The shapes are those src/shots.mjs, src/taste-rules.mjs, src/export-checks.mjs,
// src/flag-proposals.mjs, src/fcp/readback.mjs and src/edit-table.mjs build. Given to serveReview as the
// film's `morning`; a film without it is a daemon from before these reads.
export const MORNING = {
  shots: 150,
  taste: { long_hold_no_payoff: 40, person_streak: 25, action_missing_setup_or_payoff: 14, posed_smile_on_drop: 7, duplicate_scenery_reveal: 3, missing_group_introduction: 1 },
  exported: { off_beat_cut: 60, loudness_jump: 24, fade_in_speech: 9, black_frames: 5, music_stops_early: 4, silent_stretch: 3 },
  flags: { number_plate: 14, readable_sign: 60, private_talk: 6, food: 120, strangers: 260 },
  flagClips: 230,
};
const LABELS = ['Harbour from the upper deck', 'Fish stall, early', 'Ridge path above the lake', 'Night market lanterns', 'Bus window, rain', 'Ferry ramp going down', 'Shore road at dusk'];
export const LONG_LABEL = 'The whole group at the long table by the water, toasting';
// A flagged clip by its number among them, and its label as the media read gives it.
export const flagClip = (j) => asset(4000 + j);
export const labelOf = (id) => { const j = numberOf(id) - 4000; return j % 3 === 0 ? null : j === 14 ? LONG_LABEL : LABELS[j % LABELS.length]; };
const clock = (t) => { const x = Math.max(0, Math.round(t)); return `${Math.floor(x / 60)}:${String(x % 60).padStart(2, '0')}`; };
export function madeMorning({ cut = 'one' } = {}) {
  const r = rng(11);
  // The shots in film order, end to end over the film's 1080 s; each from its own clip. Every
  // tenth plays at half speed: it uses half as much of its clip as it lasts in the film.
  const edges = Array.from({ length: MORNING.shots + 1 }, (_, i) => (i === 0 ? 0 : i === MORNING.shots ? 1080 : r6((i * 1080) / MORNING.shots + (r() - 0.5) * 0.3)));
  const shots = Array.from({ length: MORNING.shots }, (_, i) => {
    const clip = asset(3000 + i);
    const [a, b] = [edges[i], edges[i + 1]];
    const d = r6(b - a);
    const used = i % 10 === 5 ? r6(d / 2) : d;
    const from = r6(Math.min((i % 4) * 1.5, lengthOf(clip) - d - 0.1));
    const p = partAt(a);
    return { index: i + 1, row: String(i + 1), kind: 'clip', scene: p.id, scene_name: p.name, version: null, clip, source_in_s: from, source_out_s: r6(from + used), duration_s: used,
      film_in_frame: Math.round(a * 30), film_out_frame: Math.round(b * 30), film_frames: Math.round(b * 30) - Math.round(a * 30), film_in_s: a, film_out_s: b, fps: 30, action_frame_s: r6(from + used / 2), action_film_frame: Math.round((a + d / 2) * 30),
      sample_still: { project: PROJECT, recipe: 'stills', of: { asset: clip, in: r6(from + used / 2), out: r6(from + used / 2) }, count: 1 }, crop: { portrait: shapeOf(clip) === 'upright' } };
  });
  const shotsRead = { project: PROJECT, version: 'film', scene: null, fps: 30, duration_s: 1080, total_frames: 32400, total_shots: shots.length, portrait_shots: shots.filter((x) => x.crop.portrait).length, shots, line: 'made up' };

  // Taste warnings, as the read lists them: each rule's own in film order, one rule after another,
  // the missing introduction last and on the first shot.
  const SAY = {
    person_streak: (x) => `At ${clock(x.film_in_s)}, the same person appears in 5 or more shots in a row.`,
    posed_smile_on_drop: (x) => `At ${clock(x.film_in_s)}, a posed smiling shot lands during a high-energy section.`,
    long_hold_no_payoff: (x) => `At ${clock(x.film_in_s)}, a shot holds for ${x.duration_s} seconds without a clear payoff or spoken line.`,
    action_missing_setup_or_payoff: (x, k) => `At ${clock(x.film_in_s)}, a shot ${k % 3 ? 'cuts out just before the clip\'s action peak' : 'starts right on the peak with almost no set-up'}.`,
    // Three warnings in two sentences: one more shape than half of three, so rows.
    duplicate_scenery_reveal: (x, k) => (k ? `At ${clock(x.film_in_s)}, a landscape reveal repeats a view already shown earlier in the cut.` : `At ${clock(x.film_in_s)}, the same wide view of the water opens two parts.`),
  };
  const warnings = [];
  for (const rule of ['person_streak', 'posed_smile_on_drop', 'long_hold_no_payoff', 'action_missing_setup_or_payoff', 'duplicate_scenery_reveal']) {
    const picked = new Set();
    while (picked.size < MORNING.taste[rule]) picked.add(Math.floor(r() * shots.length));
    [...picked].sort((a, b) => a - b).forEach((i, k) => {
      const x = shots[i];
      warnings.push({ rule, severity: rule === 'posed_smile_on_drop' && k === 2 ? 'strong' : 'advisory', blocking: false, shot_index: x.index, at_s: x.film_in_s, time: clock(x.film_in_s), sentence: SAY[rule](x, k), detail: { shot: x.index } });
    });
  }
  warnings.push({ rule: 'missing_group_introduction', severity: 'advisory', blocking: false, shot_index: 1, at_s: 0, time: '0:00', sentence: '2 recurring group members do not appear yet in this cut.', detail: { missing_person_keys: ['p3', 'p5'], introduced_count: 4, total_group: 6 } });
  const taste = { project: PROJECT, version: 'film', advisory_only: true, blocking: false, warning_count: warnings.length, counts: { ...MORNING.taste }, warnings, line: `Taste check for film: ${warnings.length} advisory warnings (never blocking).` };
  // The export checks' findings, one list in film order, each with one plain sentence; a gap in
  // the picture and a silence carry where they end.
  const TELL = {
    off_beat_cut: (t) => ({ sentence: `At ${clock(t)}, a cut misses the beat by ${40 + Math.floor(r() * 300)} milliseconds.`, detail: { delta_ms: 100 } }),
    loudness_jump: (t) => ({ sentence: `At ${clock(t)}, the sound level jumps by ${8 + Math.floor(r() * 7)} dB across the cut.`, detail: { delta_db: 9 } }),
    fade_in_speech: (t, k) => ({ sentence: `At ${clock(t)}, a ${k % 2 ? 'cut or fade' : 'fade-out'} lands inside a spoken line.`, detail: {} }),
    black_frames: (t, k) => ({ to_s: r6(t + 0.4 + k * 1.3), sentence: `At ${clock(t)}, there is a ${Math.round((0.4 + k * 1.3) * 10) / 10}-second gap in the picture.`, detail: { from_s: t, duration_s: r6(0.4 + k * 1.3) } }),
    // Four findings in two sentences: exactly half, so pictures.
    music_stops_early: (t, k) => ({ sentence: k ? `At ${clock(t)}, the song fades or cuts abruptly instead of finishing its phrase.` : `At ${clock(t)}, the music stops early leaving 12 seconds of silence before the next song.`, detail: {} }),
    // Three findings, each its own sentence: rows.
    silent_stretch: (t, k) => ({ to_s: r6(t + 2 + k), sentence: [`At ${clock(t)}, the sound drops out completely for ${2 + k} seconds.`, `At ${clock(t)}, nothing can be heard under the boat shots until the engine starts.`, `At ${clock(t)}, the room tone stops while the speaker is still in frame.`][k], detail: {} }),
  };
  const findings = [];
  // Those the checks of the film say too name their check (export-checks.mjs).
  const OF = { off_beat_cut: 'off_beat_cuts', loudness_jump: 'join_level_jump' };
  for (const [kind, count] of Object.entries(MORNING.exported)) {
    // A fade is some way into its shot (one of them a shot at half speed), the rest at a cut.
    const fade = kind === 'fade_in_speech';
    const picked = new Set(fade ? [3, 25] : []);
    while (picked.size < count) picked.add(1 + Math.floor(r() * (shots.length - 1)));
    [...picked].sort((a, b) => a - b).forEach((i, k) => { const t = fade ? r6(shots[i].film_in_s + 2.4) : shots[i].film_in_s; findings.push({ kind, at_s: t, time: clock(t), ...TELL[kind](t, k), ...(OF[kind] ? { of: OF[kind] } : {}) }); });
  }
  findings.sort((a, b) => a.at_s - b.at_s || a.kind.localeCompare(b.kind));
  const exported = { project: PROJECT, export: null, version: 'film', measured_file: false, duration_s: 1080, loudness: { integrated_lufs: null, true_peak_dbtp: null, lra_lu: null, windows: [], per_part: [], per_section: [] }, silent_stretches: [], black_frames: [], total: findings.length, findings, line: `${findings.length} export check findings on film.` };
  // The proposals as the read keeps them: by clip, then kind, then where they start. A clip has at
  // most two stretches of one kind, well apart; two are held already.
  const WHY = {
    number_plate: () => 'possible vehicle number plate visible in frame',
    readable_sign: (k) => `${1 + (k % 3)} readable sign${k % 3 ? 's' : ''} detected in frame`,
    private_talk: () => 'possible private topic in speech (review before use)',
    food: (k) => (k % 2 ? 'food label detected' : 'food or meal setting detected'),
    strangers: (k) => (k % 2 ? 'people in frame with no known group person key' : 'staff or non-group bystanders detected in frame'),
  };
  const proposals = [];
  Object.entries(MORNING.flags).forEach(([kind, count], ki) => {
    for (let k = 0; k < count; k++) {
      const from = Math.floor(k / MORNING.flagClips) * 4 + (k % 3) * 0.5;
      proposals.push({ asset: flagClip((k * 7 + ki * 13) % MORNING.flagClips), in_s: from, out_s: from + 1.5, kind, proposal: true, held: (kind === 'number_plate' && k === 1) || (kind === 'private_talk' && k === 2), source: 'made up', reason: WHY[kind](k), confidence: 0.75 });
    }
  });
  proposals.sort((a, b) => a.asset.localeCompare(b.asset) || a.kind.localeCompare(b.kind) || a.in_s - b.in_s);
  // The read: one kind or one clip of them when asked, the count of each kind among those, how
  // many in all, and the first `limit` (200 when none is given, 1 to 1000).
  const flags = (q) => {
    const [kind, one, lim] = [q.get('kind'), q.get('asset'), q.get('limit')];
    if (kind && !(kind in MORNING.flags)) return { refused: true, field: 'kind', fix: 'made up: not a kind of flag.' };
    if (lim != null && (!/^\d{1,4}$/.test(lim) || Number(lim) < 1)) return { refused: true, field: 'limit', fix: 'limit is 1 to 1000.' };
    const list = proposals.filter((x) => (!kind || x.kind === kind) && (!one || x.asset === one));
    return { project: PROJECT, proposals_only: true, note: 'Proposals only. Holds remain strictly an owner decision.', total: list.length, counts: Object.fromEntries(Object.keys(MORNING.flags).map((k) => [k, list.filter((x) => x.kind === k).length])), flags: list.slice(0, Math.min(1000, Number(lim ?? 200))), line: 'made up' };
  };
  // Every flagged clip as the media read lists the footage.
  const clips = Array.from({ length: MORNING.flagClips }, (_, j) => { const id = flagClip(j); const label = labelOf(id); return { id, kind: 'video', file_name: `IMG_${4000 + j}.MOV`, label: label ?? `IMG_${4000 + j}.MOV`, label_source: label == null ? 'filename' : j % 3 === 1 ? 'analysis' : 'owner', duration: lengthOf(id) }; });
  const media = (q) => {
    const [limit, offset] = [Math.min(1000, Number(q.get('limit') ?? 200)), Number(q.get('offset') ?? 0)];
    return { project: PROJECT, total: clips.length, matching: clips.length, assets: clips.slice(offset, offset + limit), facets: {} };
  };
  // What Final Cut stored against the cut, and the edit table (a row a shot) with its own checks.
  const differs = cut === 'differs';
  const lists = {
    frame_drifts: differs ? [[12, 1, 0], [58, -2, 0], [101, 0, 3]].map(([index, din, dlen]) => ({ index, row: String(index), intended_in_frame: 400, stored_in_frame: 400 + din, delta_in_frames: din, intended_frames: 90, stored_frames: 90 + dlen, delta_frames: dlen, sentence: `Shot ${index} landed ${din > 0 ? `${din} frame(s) late` : din < 0 ? `${-din} frame(s) early` : `with ${dlen} frame length difference`} in Final Cut.` })) : [],
    speed_mismatches: differs ? [{ index: 77, row: '77', intended_speed: 100, stored_speed: 50, sentence: 'Shot 77 speed stored as 50% instead of 100%.' }] : [],
    level_mismatches: differs ? [[30, -6, -3], [131, 0, -12.5]].map(([index, a, b]) => ({ index, row: String(index), intended_db: a, stored_db: b, delta_db: b - a, sentence: `Shot ${index} volume stored at ${b} dB instead of ${a} dB.` })) : [],
    missing_in_fcp: differs ? [{ index: 150, row: '150', clip: shots[149].clip }] : [],
    extra_in_fcp: differs ? [{ index: 151, row: '151', clip: asset(5000) }] : [],
  };
  const off = Object.values(lists).reduce((a, l) => a + l.length, 0);
  const readback = cut === 'table' ? null : { project: PROJECT, version: 'film', stored_sequence: null, fps: 30, ok: off === 0, copies_only: true, total_intended: shots.length, total_stored: shots.length - lists.missing_in_fcp.length, total_compared: shots.length, match_pct: Math.round(((shots.length - off) / shots.length) * 1000) / 10, discrepancy_count: off, ...lists, line: 'made up' };
  const fault = (row, check, message) => ({ part: 'film', row: String(row), check, message });
  const faults = cut === 'one' ? [fault(45, 'gap', 'storyline gap: 3 unstated frames between row 44 (f9500) and row 45 (f9503).')]
    : differs ? [fault(45, 'gap', 'storyline gap: 3 unstated frames between row 44 (f9500) and row 45 (f9503).'), ...['12', '40', '60'].map((r) => fault(90, 'clip_used_twice', `clip used twice: film row 90 and film row ${r} overlap by 1.2 s.`)), fault('g1', 'overlap', 'lane 0 overlap: row g1 (f15000) overlaps row 70 (ends f15012).')] : [];
  const rows = shots.map((x) => ({ part: x.scene_name, kind: 'pic', row: x.row, media: x.clip, asset: x.clip, file: null, src_in: x.source_in_s, src_out: x.source_out_s, rec_in: x.film_in_frame, rec_out: x.film_out_frame, lane: 0, level_db: null, keys: null, role: 'video', note: null }));
  // A gap piece of the cut list at 8:20, no shot of the film, under the shots as a second lane.
  if (differs) rows.push({ part: 'The ridge walk over the lake', kind: 'gap', row: 'g1', media: null, asset: null, file: null, src_in: null, src_out: null, rec_in: 15000, rec_out: 15030, lane: 1, level_db: null, keys: null, role: 'video', note: null });
  const table = { project: PROJECT, version: 'film', fps: 30, columns: Object.keys(rows[0]), row_count: rows.length, rows, checks: { ok: !faults.length, fault_count: faults.length, warning_count: 0, note_count: 0, faults, warnings: [], notes: [] }, line: 'made up' };
  return { shots: shotsRead, taste, exported, flags, proposals, media, readback, table };
}

function notesRead(m) {
  const n = m.notes;
  const open = n.filter((x) => x.status === 'open').length;
  const answered = n.filter((x) => x.status === 'answered').length;
  return { project: PROJECT, scene: null, status_filter: 'all', counts: { open, answered, verified: n.filter((x) => x.verified).length, total: n.length }, parts: [], notes: n, line: 'made up' };
}

// Made-up pictures: six calm looks (a sky over a ground), each drawn at a clip's shape; an upright
// one has a plain dark disc in its upper third (a head), to judge the crop.
const LOOKS = [[92, 156, 230], [230, 196, 150], [246, 156, 96], [70, 140, 160], [214, 216, 210], [120, 150, 110]];
function png(W, H, px) {
  const crcT = Array.from({ length: 256 }, (_, k) => { let c = k; for (let j = 0; j < 8; j++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const t = Buffer.from(type); const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const c = Buffer.alloc(4); c.writeUInt32BE(crc(Buffer.concat([t, data]))); return Buffer.concat([len, t, data, c]); };
  const raw = Buffer.alloc((W * 3 + 1) * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const o = y * (W * 3 + 1) + 1 + x * 3; const d = px(x, y); raw[o] = d[0]; raw[o + 1] = d[1]; raw[o + 2] = d[2]; }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
function madePicture(shape, look) {
  const [W, H, iw, ih] = SHAPES[shape];
  const c = LOOKS[look];
  const mix = (a, b, t) => a.map((v, k) => Math.round(v + (b[k] - v) * t));
  const ground = mix(c, [30, 50, 40], 0.6);
  const sky = mix(c, [250, 250, 250], 0.5);
  const x0 = Math.round((W - iw) / 2);
  const disc = ih > iw ? { x: x0 + iw / 2, y: ih / 4, r: iw / 6 } : null;
  return png(W, H, (x, y) => (x < x0 || x >= x0 + iw ? [0, 0, 0] : disc && Math.hypot(x - disc.x, y - disc.y) < disc.r ? [44, 38, 48] : y < ih * 0.58 ? mix(sky, c, y / (ih * 0.58)) : mix(c, ground, (y - ih * 0.58) / (ih * 0.42))));
}

// A port of its own from the Mac: a page another test left open goes on asking the port it was opened
// on, and must never ask here.
async function listen(server) {
  await new Promise((up, no) => { server.once('error', no).listen(0, '127.0.0.1', up); });
  return server.address().port;
}

// The test page: the board's sheet, the row of views as the app sets it (app.js), then Review
// opened on this daemon.
const PAGE = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>cut0</title>
<link rel="stylesheet" href="/board.css"><main id="board"></main>
<script type="module">
import { createApi } from '/api.js';
import { setCorner, setViews } from '/frame.js';
// The one button at the end of every top line (one-place.js), so that the row of views stands where it does in cut0.
setCorner(() => { const b = document.createElement('button'); b.className = 'place-button'; b.textContent = 'Ask'; return b; });
import { openReview } from '/review.js';
window.gotos = [];
window.views = [];
setViews(['Story', 'Film', 'Footage', 'Settings'].map((label) => ({ id: label.toLowerCase(), label })), (id) => window.views.push(id));
openReview({ api: createApi(), project: 'film', title: 'A made-up trip', at: new URLSearchParams(location.search).get('at'), onGoto: (x) => window.gotos.push(x), closed: () => { window.reviewClosed = true; } });
</script></html>`;

// A stand-in daemon: the page's files from src/board, the test page, the three reads, the stills
// and the owner acts (each kept in `acts`, applied to the notes as the daemon would). Every answer
// of 400 or more is kept in `refused`; an act the daemon would refuse is refused here too.
// A still is answered as the daemon answers it: a part's own ask word for word as the story read
// gave it; the film at a time in it (what it shows there, none inside a gap or for a clip that cannot
// be shown); the second part's ranges up to their end; else a clip from `in` to `out`, seconds as
// numbers, `out` after `in`, `in` before the clip's end and `out` not past it (anything else is
// refused, and kept in `refusedStills`). Each ask the daemon answers is kept in `stillAsks`, how many each call held in `stillCalls`, and the most
// calls ever open at once in `most()` (each takes a moment, so two sent together would show).
// `late`: each still is answered pending for its first `late` asks. A call that asks for a clip in
// the film's `refuseStill` is refused whole (400), whatever else it holds. A film with its `story`
// taken away answers the story read 404. The reads about the cut and the footage are answered from the film's
// `morning`, each refusing a parameter its own code does not know (400, kept in `refused`) and
// kept in `reads` as it was asked; a film without one is a daemon from before that read: it
// answers 404, kept in `missing`.
// What he says is fine as it is leaves the checks and stands under "fine", as the daemon has it. Each
// preview asked for is kept in `plays`, and answered with the file `movie` the second time.
export async function serveReview(m, { late = 0, movie = null } = {}) {
  const acts = [];
  const refused = [];
  const missing = [];
  const reads = [];
  const stillAsks = [];
  const stillCalls = [];
  const refusedStills = [];
  let open = 0;
  let most = 0;
  const asked = new Map();
  const pictures = new Map();
  const board = path.join(ROOT, 'src', 'board');
  const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2' };
  const plays = [];
  const ALLOWED = ['op', 'project', 'note', 'status', 'version', 'verified', 'reason'];
  const ready = (id) => ({ status: 'ready', url: fileOf(id) });
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    const p = url.pathname;
    let body = '';
    for await (const c of req) body += c;
    const json = (o, status = 200) => { if (status >= 400) refused.push(`${status} ${p}`); res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
    if (p === '/favicon.ico') { res.writeHead(204); return res.end(); }
    if (p === '/review-test.html') { res.writeHead(200, { 'content-type': 'text/html', 'cache-control': 'no-store' }); return res.end(PAGE); }
    if (p === '/api/board/findings' || p === '/api/board/notes') await m.held;
    if (p === '/api/board/findings') return url.searchParams.get('project') === PROJECT ? json(m.continuity ? findingsPart(url.searchParams, m.continuity) : m.continuity) : json({ error: 'no project' }, 404);
    if (p === '/api/board/notes') return url.searchParams.get('project') === PROJECT ? json(notesRead(m)) : json({ error: 'no project' }, 404);
    if (p === '/api/board/story') return url.searchParams.get('project') === PROJECT && m.story ? json(m.story) : json({ error: 'no story' }, 404);
    // One of those reads: `of` is its answer in the film, `known` the parameters its code takes.
    const morning = (of, known) => {
      if (!of) { missing.push(p); res.writeHead(404, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ error: 'not here' })); }
      // What the daemon takes out of every read before the read itself sees it (src/board-slim.mjs).
      for (const k of ['fields', 'without']) url.searchParams.delete(k);
      const odd = [...url.searchParams.keys()].find((k) => !known.includes(k));
      if (odd || url.searchParams.get('project') !== PROJECT) return json({ error: 'refused', field: odd ?? 'project', fix: 'made up: not a parameter of this read.' }, 400);
      const rest = [...url.searchParams].filter(([k]) => k !== 'project').map(([k, v]) => `${k}=${v}`).join('&');
      reads.push(`${p.slice('/api/board/'.length)}${rest ? `?${rest}` : ''}`);
      const out = typeof of === 'function' ? of(url.searchParams) : of;
      return json(out, out.refused ? 400 : 200);
    };
    if (p === '/api/board/export-checks') return morning(m.morning?.exported, ['project', 'export', 'version', 'scene']);
    if (p === '/api/board/flags') return morning(m.morning?.flags, ['project', 'kind', 'asset', 'limit']);
    if (p === '/api/board/media') return morning(m.morning && ((q) => mediaPart(q, PROJECT, m.morning.media(new URLSearchParams({ limit: '1000' })).assets) ?? m.morning.media(q)), ['project', 'kind', 'limit', 'offset', 'ids']);
    if (p === '/api/board/shots') return morning(m.morning?.shots, ['project', 'version', 'part', 'limit']);
    if (p === '/api/board/readback') return morning(m.morning?.readback, ['project', 'version', 'sequence']);
    if (p === '/api/board/edit-table') return morning(m.morning?.table, ['project', 'version', 'part']);
    if (p === '/api/board/taste') return morning(m.morning?.taste, ['project', 'version', 'part']);
    if (p === '/api/board/stills') {
      const { stills = [] } = JSON.parse(body || '{}');
      most = Math.max(most, ++open);
      await new Promise((r) => setTimeout(r, 15));
      open--;
      stillCalls.push(stills.length);
      if (stills.length > 24) return json({ error: 'too many' }, 400);
      if (stills.some((x) => m.refuseStill.has(x?.of?.asset))) return json({ error: 'refused', line: 'made up: this clip cannot be shown.' }, 400);
      return json({ stills: stills.map((x) => {
        const of = x?.of ?? {};
        const k = JSON.stringify(of);
        stillAsks.push(of);
        asked.set(k, (asked.get(k) ?? 0) + 1);
        if (x?.project !== PROJECT || x?.recipe !== 'range') { refusedStills.push(k); return { id: null, status: 'refused', field: 'recipe', fix: 'made up: a range of this film.' }; }
        if (asked.get(k) <= late) return { status: 'pending' };
        if (m.partStills.has(k)) return m.partStills.get(k) ? ready(m.partStills.get(k)) : { status: 'none', why: 'no picture' };
        if (of.asset === FILM || of.ranges) return m.shows(of) ? ready(m.shows(of)) : { status: 'none', why: 'no picture' };
        if (numberOf(of.asset) == null) return { status: 'none', why: 'not in cut0' };
        if (typeof of.in !== 'number' || typeof of.out !== 'number' || !(of.in >= 0) || !(of.out > of.in) || of.in >= lengthOf(of.asset) || of.out > lengthOf(of.asset) + 2 / 30 + 0.001) {
          refusedStills.push(k);
          return { id: null, status: 'refused', field: 'of', fix: 'in and out are seconds from the start, as numbers (3.5) or exactly ("7007/2000"), with out after in.' };
        }
        return m.noStill.has(of.asset) ? { status: 'none', why: 'no picture' } : ready(of.asset);
      }) });
    }
    const pic = /^\/media\/still\/([a-z]+)-(\d)\.png$/.exec(p);
    if (pic && SHAPES[pic[1]] && LOOKS[pic[2]]) {
      if (!pictures.has(p)) pictures.set(p, madePicture(pic[1], Number(pic[2])));
      res.writeHead(200, { 'content-type': 'image/png' });
      return res.end(pictures.get(p));
    }
    if (p === '/api/board/preview' && req.method === 'POST') {
      const ask = JSON.parse(body || '{}');
      plays.push(ask.of);
      // The first time it is asked for it is being made.
      const again = plays.filter((x) => JSON.stringify(x) === JSON.stringify(ask.of)).length > 1;
      return json(!movie ? { status: 'failed' } : again ? { id: `pv${plays.length}`, status: 'ready', url: `/media/fixture/movie.mp4?n=${plays.length}` } : { id: `pv${plays.length}`, status: 'pending' }, 201);
    }
    if (p === '/media/fixture/movie.mp4' && movie) {
      const size = fs.statSync(movie).size;
      const r = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
      const [a, b] = r ? [Number(r[1] || 0), r[2] ? Math.min(size - 1, Number(r[2])) : size - 1] : [0, size - 1];
      res.writeHead(r ? 206 : 200, { 'content-type': 'video/mp4', 'accept-ranges': 'bytes', 'content-length': b - a + 1, ...(r ? { 'content-range': `bytes ${a}-${b}/${size}` } : {}) });
      return fs.createReadStream(movie, { start: a, end: b }).pipe(res);
    }
    if (p === '/api/owner/begin') {
      const { ops } = JSON.parse(body || '{}');
      if (ops?.length && ops.every((op) => op.op === 'finding_fine')) {
        const c = m.continuity;
        for (const { project, check, mark, fine = true } of ops) {
          const lists = { gaps: c.gaps, off_beat_cuts: c.beat_sync.off_beat_cuts };
          const x = fine ? (lists[check] ?? c.findings).find((f) => f.mark === mark && (lists[check] || f.check === check)) : (c.fine ?? []).find((f) => f.mark === mark);
          if (!x || project !== PROJECT || m.deaf) return json({ error: 'refused', line: 'This finding is not there any more: the film changed since.' }, 409);
          const without = (list) => list.filter((f) => f !== x);
          const step = fine ? -1 : 1;
          // A read of its own, as the daemon makes one after every change.
          m.continuity = fine
            ? { ...c, findings: without(c.findings), gaps: without(c.gaps), beat_sync: { ...c.beat_sync, off_beat_cuts: without(c.beat_sync.off_beat_cuts) }, fine: [...c.fine ?? [], { ...x, check }], counts: { ...c.counts, [check]: c.counts[check] + step } }
            : { ...c, findings: lists[check] ? c.findings : [...c.findings, x], gaps: check === 'gaps' ? [...c.gaps, x] : c.gaps, beat_sync: check === 'off_beat_cuts' ? { ...c.beat_sync, off_beat_cuts: [...c.beat_sync.off_beat_cuts, x] } : c.beat_sync, fine: without(c.fine), counts: { ...c.counts, [check]: c.counts[check] + step } };
        }
        acts.push(...ops);
        return json({ challenge: 'made-up', events: [] });
      }
      for (const op of ops ?? []) {
        const n = m.notes.find((x) => x.id === op.note);
        if (!['note_status', 'note_verify', 'note_reopen'].includes(op.op) || op.project !== PROJECT || !n || Object.keys(op).some((k) => !ALLOWED.includes(k))) return json({ error: 'refused', line: 'made up: not an op the daemon takes.' }, 400);
        if (op.op === 'note_status' && op.status !== 'open' && op.status !== 'answered') return json({ error: 'refused' }, 400);
      }
      acts.push(...ops);
      for (const op of ops) {
        const n = m.notes.find((x) => x.id === op.note);
        if (op.op === 'note_verify') Object.assign(n, { status: 'answered', verified: true });
        else if (op.op === 'note_reopen') Object.assign(n, { status: 'open', verified: false });
        else Object.assign(n, { status: op.status, verified: op.status === 'answered' ? (op.verified ?? true) : false });
      }
      return json({ challenge: 'made-up', events: [] });
    }
    if (p === '/api/owner/finish') return json({ ok: true, events: [] });
    if (req.method === 'GET') {
      const f = path.join(board, path.normalize(p).replace(/^\/+/, ''));
      if (f.startsWith(board) && fs.existsSync(f) && fs.statSync(f).isFile()) {
        res.writeHead(200, { 'content-type': TYPES[path.extname(f)] ?? 'application/octet-stream', 'cache-control': 'no-store' });
        return res.end(fs.readFileSync(f));
      }
    }
    json({ error: 'not here' }, 404);
  });
  const port = await listen(server);
  return { url: `http://localhost:${port}/`, acts, refused, missing, reads, stillAsks, stillCalls, most: () => most, refusedStills, plays, close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(r); }) };
}
