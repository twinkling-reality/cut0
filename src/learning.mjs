// How cut0 learns from the owner over time: a correction climbs from words to enforcement.
//
//   checks       a rule the owner stated that a detector can measure, kept as a condition over
//                observations. Checks run on every proposal that touches a range and on every
//                export, and the reply lists what failed in plain words with the range. Only the
//                owner creates, widens or retires one (begin and finish).
//   counters     how often each precedent was pushed to a lane, followed (the owner accepted what
//                came back) and overridden (the owner chose against it), counted from the event log
//                and the activity log, never from text.
//   suggestions  three or more standing precedents of the same kind and topic: the owner is offered
//                a rule, or a check when they name a measurable condition, citing them. Nothing
//                changes until the owner writes it.
//   replay       the owner's decisions in time order, each asked whether the precedents there
//                before it would have found it (recall) and agreed with it.
import { Refusal, isStr } from './refusal.mjs';
import { seconds, readRangeUri } from './time.mjs';
import { overlaps } from './holds.mjs';
import { terms } from './graph.mjs';
import { FILM } from './scenes.mjs';
import { LEVELS, LOCKS, placementOf, reaches } from './levels.mjs';
import { flushActivityDb } from './activity.mjs';
import { heard, hears } from './own-film.mjs';
import { checkHeardQuote } from './claude-code/heard.mjs';
import { FEWEST_ACTS, MOST_ACTS, actIn, lengthsOf, restsOn } from './act-records.mjs';
import { eventClass, recordClass } from './private-source.mjs';
import { scoreSearchHit } from './taste-rank.mjs';

export const CHECK_VIEWS = `
CREATE TABLE IF NOT EXISTS checks (id TEXT PRIMARY KEY, event INTEGER NOT NULL, time TEXT NOT NULL, project TEXT NOT NULL, measure TEXT NOT NULL,
  scope TEXT NOT NULL, precedent TEXT, status TEXT NOT NULL, superseded_by TEXT, proof TEXT NOT NULL, level TEXT NOT NULL DEFAULT 'work',
  identity TEXT, outlet TEXT, lock TEXT, data TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS checks_project ON checks (project, status);
`;
export const CHECK_TABLES = ['checks'];
export const CHECK_SCOPES = ['video'];
const r2 = (x) => Math.round(x * 100) / 100;
const secs = (x) => (typeof x === 'number' ? x : seconds(x).toNumber());
const num = (v) => typeof v === 'number' && Number.isFinite(v);

// The measures a check can hold, each with the detector that measures it. params: each number's
// range; shot_length: they are the length of one shot; need: the numbers a check must give; dflt: those it may leave out; whole: those that are
// whole numbers; lists: each list of words with its most items and longest item. A measure with
// taste (the name the taste read gives what it finds) reads a version shot by shot, in the taste
// read (taste-rules.mjs), with find(film, condition, add); it never runs on proposed ranges or
// exports. No rule lives here: every number and word of one is the owner's, in the check.
export const MEASURES = {
  'loudness.integrated': {
    params: { target: [-70, 0], tolerance: [0, 20] }, need: ['target'], dflt: { tolerance: 1 },
    says: (c) => `integrated loudness ${c.target} LUFS, give or take ${c.tolerance} LU`,
  },
  'shot.length': {
    params: { min: [0.01, 3600], max: [0.01, 3600] }, need: [], dflt: {}, shot_length: true,
    says: (c) => [c.min !== undefined ? `shots ${c.min} s or longer` : null, c.max !== undefined ? `shots ${c.max} s or shorter` : null].filter(Boolean).join(' and '),
  },
  'motion.held': {
    params: { max: [0, 1000] }, need: [], dflt: { max: 0 },
    says: (c) => (c.max === 0 ? 'no held frames' : `at most ${c.max} held frames a shot`),
  },
  // Measured on exports only (ofVersions): the length of the whole programme.
  'export.duration': {
    params: { min: [0, 86400], max: [0, 86400] }, need: [], dflt: {},
    says: (c) => [c.min !== undefined ? `exports ${c.min} s or longer` : null, c.max !== undefined ? `exports ${c.max} s or shorter` : null].filter(Boolean).join(' and '),
  },
  // One person (a face group, by its key, never a name) in more than max shots in a row.
  'person.run': {
    params: { max: [1, 100] }, need: ['max'], dflt: {}, whole: ['max'], taste: 'person_streak', cuts: true, faces: true,
    says: (c) => `no one person in more than ${c.max} shot${c.max === 1 ? '' : 's'} in a row`,
    find(film, c, add) {
      const runs = new Map();
      let last = 0;
      for (const s of film.shots) {
        // Who is in a shot that could not be read is not known: what comes after it starts anew.
        if (s.index !== last + 1) runs.clear();
        last = s.index;
        for (const k of [...runs.keys()]) if (!s.people.has(k)) runs.delete(k);
        for (const k of s.people) {
          const r = runs.get(k) ?? { count: 0, start: s.index };
          r.count++;
          runs.set(k, r);
          if (r.count === c.max + 1) add(s, `At ${film.clock(s.film_in_s)}, the same person is in ${r.count} shots in a row.`, { person_key: k, start_shot: r.start, shot: s.index });
        }
      }
    },
    // A version of no more than max shots holds nobody longer, whoever is in them.
    unread: (film, c) => (film.shots.length + missingIn(film).length > c.max ? unseenIn(film) : []),
  },
  // A posed look (a shot described with one of words) inside a high-energy stretch of a song: a
  // full or chorus section, or window_s seconds from a drop or lift.
  'look.posed': {
    params: { window_s: [0, 120] }, need: ['window_s', 'words'], dflt: {}, lists: { words: [40, 80] }, taste: 'posed_smile_on_drop',
    says: (c) => `no posed look (${c.words.join(', ')}) in a chorus or within ${c.window_s} s of a drop`,
    find(film, c, add) {
      const esc = (w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const posed = new RegExp(`\\b(?:${c.words.map(esc).join('|')})\\b`, 'i');
      const loud = [...film.song.full, ...film.song.hits.map((t) => [t, t + c.window_s])];
      for (const s of film.shots) {
        if (!posed.test(s.described) || !loud.some(([a, b]) => s.film_in_s >= a && s.film_in_s <= b)) continue;
        add(s, `At ${film.clock(s.film_in_s)}, a posed shot lands in a high-energy stretch of the song.`, { shot: s.index });
      }
    },
  },
  // A shot held longer than max seconds with no payoff: no spoken line, and no moment in it that
  // scores payoff_score or more or that the moment read marks as a payoff, laughter, high motion or
  // a line said.
  'hold.payoff': {
    params: { max: [0.1, 3600], payoff_score: [0, 100] }, need: ['max', 'payoff_score'], dflt: {}, taste: 'long_hold_no_payoff',
    says: (c) => `no shot held over ${c.max} s without a payoff`,
    find(film, c, add) {
      for (const s of film.shots) {
        if (s.duration_s <= c.max) continue;
        const best = s.best;
        const paid = s.spoken || (best && (best.score >= c.payoff_score || best.why?.some((w) => /laughter|payoff|high motion|line said/i.test(w))));
        if (!paid) add(s, `At ${film.clock(s.film_in_s)}, a shot holds for ${r2(s.duration_s)} seconds without a payoff or a spoken line.`, { duration_s: s.duration_s });
      }
    },
    // One within max is fine whatever is in it.
    unread: (film, c) => missingIn(film).filter((s) => !num(s.duration_s) || s.duration_s > c.max).map((s) => s.index),
  },
  // An action (a moment scoring min_score or more) cut out less than payoff_margin_s before its
  // peak, or a shot that starts less than setup_margin_s before the peak when the clip has set-up
  // before it.
  'action.cut': {
    params: { payoff_margin_s: [0, 30], setup_margin_s: [0, 30], min_score: [0, 100] }, need: ['payoff_margin_s', 'setup_margin_s', 'min_score'], dflt: {}, taste: 'action_missing_setup_or_payoff',
    says: (c) => `every action from its set-up (${c.setup_margin_s} s before the peak) through its payoff (${c.payoff_margin_s} s after the cut)`,
    find(film, c, add) {
      for (const s of film.shots) {
        const early = s.moments.find((m) => m.score >= c.min_score && m.peak_s > s.source_out_s && m.peak_s <= s.source_out_s + c.payoff_margin_s && m.setup_s < s.source_out_s);
        if (early) { add(s, `At ${film.clock(s.film_in_s)}, a shot cuts out just before the action peaks.`, { source_out_s: s.source_out_s, peak_s: early.peak_s }); continue; }
        const b = s.best;
        if (b && b.score >= c.min_score && b.peak_s - s.source_in_s < c.setup_margin_s && b.peak_s > c.setup_margin_s) {
          add(s, `At ${film.clock(s.film_in_s)}, a shot starts right on the peak with almost no set-up.`, { source_in_s: s.source_in_s, peak_s: b.peak_s });
        }
      }
    },
  },
  // More than max empty scenery reveals (no one in the shot) of one place.
  'scenery.reveal': {
    params: { max: [1, 100] }, need: ['max'], dflt: {}, whole: ['max'], taste: 'duplicate_scenery_reveal',
    says: (c) => `at most ${c.max} empty scenery reveal${c.max === 1 ? '' : 's'} of one place`,
    find(film, c, add) {
      const seen = new Map();
      for (const s of film.shots) {
        if (!s.empty || !s.place) continue;
        const list = seen.get(s.place) ?? [];
        list.push(s.index);
        seen.set(s.place, list);
        if (list.length > c.max) add(s, `At ${film.clock(s.film_in_s)}, another empty view of the same place as shot ${list[0]}.`, { first_shot: list[0], shot: s.index });
      }
    },
  },
  // A recurring person (not the owner) who is in none of the shots, once the version has
  // min_shots shots.
  'person.introduced': {
    params: { min_shots: [1, 10000] }, need: ['min_shots'], dflt: {}, whole: ['min_shots'], taste: 'missing_group_introduction', faces: true,
    says: (c) => `every recurring person is in the film, once it has ${c.min_shots} shots`,
    find(film, c, add) {
      const missing = notMet(film, c);
      if (!missing.length || unseenIn(film).length) return;
      add(film.shots[0], `${missing.length} recurring ${missing.length === 1 ? 'person is' : 'people are'} not in this cut yet.`, {
        missing_person_keys: missing, introduced_count: film.recurring.length - missing.length, total_group: film.recurring.length,
      });
    },
    // Who is in no shot that was read may be in one that was not, and where cut0 looked for nobody it knows of nobody
    // who comes back: then nothing can be said of the version, once it has min_shots.
    unread(film, c) {
      const all = [...film.shots, ...missingIn(film)].map((s) => s.index);
      return all.length >= c.min_shots && (film.recurring === null || (unseenIn(film).length && notMet(film, c).length)) ? all : [];
    },
  },
  // A cut inside a spoken word (word-cuts.mjs): where a shot begins or ends while a word is being said.
  // `words`: it rests on what people say, so a reader that is not shared with is told nothing of it.
  'word.cut': {
    params: {}, need: [], dflt: {}, taste: 'cut_in_word', words: true, cuts: true,
    says: () => 'no cut inside a spoken word',
    find(film, c, add) {
      for (const x of film.words?.cuts ?? []) add(x.shot, `At ${film.clock(x.at_s)}, a shot ${x.edge === 'in' ? 'begins' : 'ends'} ${x.voice ? 'while a voice is heard' : 'in the middle of a spoken word'}.`, { edge: x.edge, at_s: x.at_s, source_at_s: x.source_at_s, clip: x.clip, word_in_s: x.word_in_s, word_out_s: x.word_out_s, ...(x.voice ? { voice: true } : {}) });
    },
    unread: (film) => [...(film.words?.unread ?? []), ...missingIn(film).map((s) => s.index)],
    looked: (film) => film.words?.looked ?? 0,
  },
  // Continuity, export, table, and reference rule shapes: each detector measures neutrally and
  // fails ONLY when a standing owner check of its measure reaches the work (continuity/rules.mjs).
  'footage.repeat': {
    params: { min_overlap_s: [0, 60] },
    booleans: ['cross_part', 'include_credits', 'include_outtakes', 'exempt_marked_intent', 'blocking'],
    lists: { parts: [50, 80], exclude_parts: [50, 80] },
    need: [], dflt: { min_overlap_s: 4 / 24, cross_part: true, include_credits: true, include_outtakes: true, exempt_marked_intent: true, blocking: true },
    continuity: true,
    says: (c) => `no moment twice${c.cross_part === false ? ' in the same part' : ' across the film'}${c.include_credits === false ? ' (outside credits)' : ''}${c.include_outtakes === false ? ' (outside outtakes)' : ''}`,
  },
  'clip.adjacent': {
    params: { min_shots_between: [0, 50] }, whole: ['min_shots_between'],
    booleans: ['same_clip_only', 'exempt_marked_intent', 'blocking'],
    lists: { parts: [50, 80], exclude_parts: [50, 80] },
    need: [], dflt: { min_shots_between: 2, same_clip_only: true, exempt_marked_intent: true, blocking: true },
    continuity: true,
    says: (c) => (c.min_shots_between ? `at least ${c.min_shots_between} shots between uses of one clip` : 'never the same clip twice in a row'),
  },
  'cut.beat': {
    params: { tolerance_frames: [0, 12], min_aligned_share: [0, 1] }, whole: ['tolerance_frames'],
    booleans: ['exempt_marked_intent', 'blocking'],
    lists: { parts: [50, 80], exclude_parts: [50, 80] },
    need: [], dflt: { tolerance_frames: 2, exempt_marked_intent: true, blocking: true },
    continuity: true,
    says: (c) => `cuts on the beat (within ${c.tolerance_frames} frames)`,
  },
  'sound.level_jump': {
    params: { max_delta_lu: [1, 60] },
    enums: { boundary: ['any', 'cut', 'scene', 'song'] },
    booleans: ['exempt_marked_intent', 'blocking'],
    lists: { parts: [50, 80], exclude_parts: [50, 80] },
    need: [], dflt: { max_delta_lu: 8, boundary: 'any', exempt_marked_intent: true, blocking: true },
    continuity: true,
    says: (c) => `no ${c.boundary === 'any' ? '' : `${c.boundary} `}level jump over ${c.max_delta_lu} LU`,
  },
  'sound.duck': {
    params: { min_overlap_s: [0.1, 30], max_music_db: [-60, 0] },
    booleans: ['exempt_marked_intent', 'blocking'],
    lists: { parts: [50, 80], exclude_parts: [50, 80] },
    need: [], dflt: { min_overlap_s: 0.5, max_music_db: -4, exempt_marked_intent: true, blocking: true },
    continuity: true,
    says: (c) => `duck music to ${c.max_music_db} dB or lower over dialogue`,
  },
  'music.phrase_cut': {
    params: { tolerance_s: [0.05, 5] },
    enums: { edge: ['any', 'entry', 'exit'] },
    booleans: ['exempt_marked_intent', 'blocking'],
    lists: { parts: [50, 80], exclude_parts: [50, 80] },
    need: [], dflt: { edge: 'any', tolerance_s: 0.35, exempt_marked_intent: true, blocking: true },
    continuity: true,
    says: (c) => `songs ${c.edge === 'exit' ? 'leave at a phrase end' : c.edge === 'entry' ? 'enter at a phrase start' : 'enter and leave at phrase boundaries'}`,
  },
  'music.fade_cut': {
    params: { max_fade_s: [0.1, 20] },
    booleans: ['exempt_marked_intent', 'blocking'],
    lists: { parts: [50, 80], exclude_parts: [50, 80] },
    need: [], dflt: { max_fade_s: 3.5, exempt_marked_intent: true, blocking: true },
    continuity: true,
    says: () => 'no quick fade-out / fade-in between songs',
  },
  'music.real_start': {
    params: { tolerance_s: [0.05, 5] },
    booleans: ['exempt_marked_intent', 'blocking'],
    lists: { parts: [50, 80], exclude_parts: [50, 80] },
    need: [], dflt: { tolerance_s: 0.5, exempt_marked_intent: true, blocking: true },
    continuity: true,
    says: () => 'songs play as recorded from a real start',
  },
  'music.drop_energy': {
    params: { min_motion: [0, 20], min_loudness: [-70, 0] },
    booleans: ['exempt_marked_intent', 'blocking'],
    lists: { parts: [50, 80], exclude_parts: [50, 80] },
    need: [], dflt: { min_motion: 0.8, min_loudness: -24, exempt_marked_intent: true, blocking: true },
    continuity: true,
    says: () => 'musical drops land on moving shots',
  },
  'export.black': {
    params: { min_s: [0.04, 60], allow_head_s: [0, 60], allow_tail_s: [0, 60] },
    booleans: ['exempt_marked_intent', 'blocking'],
    lists: { parts: [50, 80], exclude_parts: [50, 80] },
    need: [], dflt: { min_s: 0.25, allow_head_s: 0, allow_tail_s: 0, exempt_marked_intent: true, blocking: true },
    continuity: true,
    says: (c) => `no black passages over ${c.min_s} s${c.allow_head_s || c.allow_tail_s ? ' (outside allowed head/tail)' : ''}`,
  },
  'export.silence': {
    params: { min_s: [0.1, 60], threshold_db: [-80, -10], allow_head_s: [0, 60], allow_tail_s: [0, 60] },
    booleans: ['exempt_marked_intent', 'blocking'],
    lists: { parts: [50, 80], exclude_parts: [50, 80] },
    need: [], dflt: { min_s: 1.5, threshold_db: -48, allow_head_s: 0, allow_tail_s: 0, exempt_marked_intent: true, blocking: true },
    continuity: true,
    says: (c) => `no silence over ${c.min_s} s`,
  },
  'shot.flash': {
    params: { min_frames: [1, 30] }, whole: ['min_frames'],
    booleans: ['exempt_marked_intent', 'blocking'],
    lists: { parts: [50, 80], exclude_parts: [50, 80] },
    need: [], dflt: { min_frames: 4, exempt_marked_intent: true, blocking: true },
    continuity: true,
    says: (c) => `no accidental flash frames under ${c.min_frames} frames`,
  },
  'camera.clash': {
    params: { require_bridge_s: [0.05, 5] },
    booleans: ['exempt_marked_intent', 'blocking'],
    lists: { parts: [50, 80], exclude_parts: [50, 80] },
    need: [], dflt: { require_bridge_s: 0.25, exempt_marked_intent: true, blocking: true },
    continuity: true,
    says: () => 'bridge cuts between different cameras with sound or transition',
  },
  'face.outside_group': {
    params: { min_box_h: [0, 1] },
    booleans: ['featured_only', 'exempt_marked_intent', 'blocking'],
    lists: { parts: [50, 80], exclude_parts: [50, 80] },
    need: [], dflt: { min_box_h: 0.08, featured_only: true, exempt_marked_intent: true, blocking: true },
    continuity: true,
    says: () => 'no featured person outside the group',
  },
  'payoff.clipped': {
    params: { margin_s: [0.04, 10] },
    booleans: ['exempt_marked_intent', 'blocking'],
    lists: { parts: [50, 80], exclude_parts: [50, 80] },
    need: [], dflt: { margin_s: 0.08, exempt_marked_intent: true, blocking: true },
    continuity: true,
    says: () => 'do not cut before a recorded payoff finishes',
  },
  'placeholder.done': {
    params: {},
    booleans: ['check_gaps', 'check_titles', 'check_markers', 'check_held', 'blocking'],
    lists: { parts: [50, 80], exclude_parts: [50, 80] },
    need: [], dflt: { check_gaps: true, check_titles: false, check_markers: true, check_held: true, blocking: true },
    continuity: true,
    says: () => 'no placeholders left in finished parts',
  },
  'speech.fade': {
    params: { min_frames: [0, 60], max_frames: [1, 120] }, whole: ['min_frames', 'max_frames'],
    booleans: ['blocking'],
    lists: { parts: [50, 80], exclude_parts: [50, 80] },
    need: [], dflt: { min_frames: 2, max_frames: 16, blocking: false },
    continuity: true,
    says: (c) => `dialogue fades between ${c.min_frames} and ${c.max_frames} frames`,
  },
  'reference.pacing': {
    params: { max_ratio: [1.1, 10], min_ratio: [0.1, 0.9] },
    booleans: ['blocking'],
    need: [], dflt: { max_ratio: 2.5, min_ratio: 0.4, blocking: true },
    continuity: true,
    says: (c) => `shot pacing within ${c.min_ratio}x to ${c.max_ratio}x of reference`,
  },
  'reference.beat_sync': {
    params: { max_drop_share: [0.05, 1] },
    booleans: ['blocking'],
    need: [], dflt: { max_drop_share: 0.35, blocking: true },
    continuity: true,
    says: (c) => `beat-cut alignment within ${Math.round(c.max_drop_share * 100)} pp of reference`,
  },
  'reference.song_change': {
    params: {},
    booleans: ['blocking'],
    need: [], dflt: { blocking: true },
    continuity: true,
    says: () => 'song transitions match reference style',
  },
};
// The shots of a version (taste-rules.mjs filmOf) that could not be read; the numbers of those of which it is not
// known who is in them, as they were not read or nobody looked for faces in their clip; and the recurring people who
// are in none of the others, once it has as many shots as the rule asks for.
const missingIn = (film) => film.missing ?? [];
const unseenIn = (film) => [...missingIn(film).map((s) => s.index), ...(film.faceless ?? [])];
const notMet = (film, c) => {
  if (film.shots.length + missingIn(film).length < c.min_shots) return [];
  const met = new Set(film.shots.flatMap((s) => [...s.people]));
  return (film.recurring ?? []).filter((k) => !met.has(k));
};

// How much of a version a taste measure had to go by: { of, unmeasured }, its shots and how many of them could not be
// read (`unread`, where a measure says which it needs), or with `cuts` the same of its cuts, for a measure that looks
// at the meeting of two shots: a cut with a side that was not read is not read. A version with no shot is not read.
export function readIn(measure, film, condition) {
  const m = MEASURES[measure];
  const all = [...film.shots, ...missingIn(film)].map((s) => s.index).sort((a, b) => a - b);
  const not = new Set(m.unread ? m.unread(film, condition) : missingIn(film).map((s) => s.index));
  if (!m.cuts || all.length < 2) return { of: all.length, unmeasured: all.length ? not.size : 1 };
  const cuts = all.slice(1).map((n, i) => [all[i], n]).filter(([a, b]) => b === a + 1);
  return { of: cuts.length, unmeasured: cuts.filter(([a, b]) => not.has(a) || not.has(b)).length, cuts: true };
}
// How a rule of his stands in a version, by those numbers and its `breaks`. A break is a break however much was read;
// with none it is kept in what was read, and it is not measured only where nothing was. One with no `of` was written
// down while a single shot that could not be read left all of it unmeasured.
export const notMeasured = (r) => !r.breaks && !!r.unmeasured && !(r.of > r.unmeasured);
export const inPart = (r) => !r.breaks && !!r.unmeasured && r.of > r.unmeasured;
// "9 of 10 shots, 1 not read", and a rule nothing breaks told with it, the same to him and to an agent.
export const readWords = (r) => `${r.of - r.unmeasured} of ${r.of} ${r.cuts ? 'cuts' : 'shots'}, ${r.unmeasured} not read`;
export const keptWords = (r) => (notMeasured(r) ? 'could not be measured' : inPart(r) ? `kept in ${readWords(r)}` : 'kept');
// Of the checks of one rule the one the least of was read of; and the numbers of many versions together.
export const leastRead = (list) => list.reduce((a, b) => ((b.unmeasured ?? 0) / (b.of || 1) > (a.unmeasured ?? 0) / (a.of || 1) ? b : a));
export function readTogether(list) {
  const out = { breaks: 0, of: 0, unmeasured: 0, ...(list.some((r) => r.cuts) ? { cuts: true } : {}) };
  for (const { unmeasured = 0, of = unmeasured } of list) { out.of += of; out.unmeasured += Math.min(of, unmeasured); }
  return out;
}
// Whether a rule is told of versions: how long an export is, is measured on exports alone, and
// continuity/export/reference measures are evaluated by continuity/rules.mjs rather than range checks.
export const ofVersions = (c) => c.measure !== 'export.duration' && !MEASURES[c.measure]?.continuity;
export const TASTE_MEASURES = Object.keys(MEASURES).filter((k) => MEASURES[k].taste);

// What the owner keeps, in the same records as his checks: a shot (the owner action keep) and a part
// of the film as it stands in one version (the action lock). Each is his alone, made and let go by
// him: no lane proposes one, none runs on proposed ranges or exports, and none counts as a rule. What
// a version breaks of them is worked out in keeps.mjs.
export const KEPT = 'shot.kept';
export const LOCKED = 'part.locked';
export const KEEP_MEASURES = {
  [KEPT]: { says: (c) => `a shot the owner keeps: ${c.in_s} to ${c.out_s} s of the clip${c.scene ? `, in ${c.scene}` : ''}` },
  [LOCKED]: { says: (c) => `${c.scene} is locked as it stands in ${c.version}` },
};
const NOT_KEEPS = Object.keys(KEEP_MEASURES).map((k) => `'${k}'`).join(', ');
// The SQL that leaves them out of a read of the rules a detector measures.
export const RULES_ONLY = `measure NOT IN (${NOT_KEEPS})`;

// The condition of a measure from an input's fields, or a refusal through fail(field, fix).
export function conditionOf(measure, input, fail) {
  if (Object.hasOwn(KEEP_MEASURES, measure)) return fail('measure', `${measure} is the owner's own record: he makes one with the action ${measure === KEPT ? 'keep' : 'lock'} and lets it go the same way.`);
  const m = MEASURES[measure];
  if (!m) return fail('measure', `measure is one of ${Object.keys(MEASURES).join(', ')}: a condition a detector here can measure. Other rules stay precedents for now.`);
  const condition = { ...m.dflt };
  for (const [k, [lo, hi]] of Object.entries(m.params)) {
    if (input[k] === undefined) continue;
    if (!num(input[k]) || input[k] < lo || input[k] > hi) fail(k, `${k} is a number from ${lo} to ${hi}.`);
    else if ((m.whole ?? []).includes(k) && !Number.isInteger(input[k])) fail(k, `${k} is a whole number from ${lo} to ${hi}.`);
    else condition[k] = input[k];
  }
  for (const k of m.booleans ?? []) {
    if (input[k] === undefined) continue;
    if (typeof input[k] !== 'boolean') fail(k, `${k} is true or false.`);
    else condition[k] = input[k];
  }
  for (const [k, allowed] of Object.entries(m.enums ?? {})) {
    if (input[k] === undefined) continue;
    if (!isStr(input[k]) || !allowed.includes(input[k])) fail(k, `${k} is one of ${allowed.join(', ')}.`);
    else condition[k] = input[k];
  }
  if (input.scene !== undefined && m.continuity) {
    if (!isStr(input.scene) || input.scene.length > 80) fail('scene', 'scene is a part id or name.');
    else condition.scene = input.scene.trim();
  }
  if (input.person !== undefined && m.continuity) {
    if (!isStr(input.person) || input.person.length > 80) fail('person', 'person is a person key or letter.');
    else condition.person = input.person.trim();
  }
  for (const [k, [most, longest]] of Object.entries(m.lists ?? {})) {
    if (input[k] === undefined) continue;
    const ok = Array.isArray(input[k]) && input[k].length >= 1 && input[k].length <= most && input[k].every((w) => isStr(w) && w.trim() && w.length <= longest);
    if (!ok) fail(k, `${k} is a list of 1 to ${most} words or short phrases, each up to ${longest} characters.`);
    else condition[k] = [...new Set(input[k].map((w) => w.trim()))];
  }
  for (const k of m.need) if (condition[k] === undefined) fail(k, `a ${measure} check needs ${k}.`);
  return condition;
}
const sameCondition = (a, b) => JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(b).sort());

// ---------- the owner's check records ----------

// The payload of a check event from the owner's input: { measure, condition, scope, asset,
// precedent, cites, supersedes, text }, or { retire }. asset: the check holds for that one asset's
// shots only, as when the owner said no about one clip.
export function checkDraft(db, project, input = {}) {
  const fail = (field, fix) => { throw new Refusal({ field, fix }); };
  const live = (id, field) => {
    const row = typeof id === 'string' ? db.prepare('SELECT * FROM checks WHERE id = ?').get(id) : null;
    if (!row || row.project !== project) fail(field, `check ${JSON.stringify(id)} does not exist in project ${project}.`);
    if (row.status !== 'standing') fail(field, `check ${id} is ${row.status}${row.superseded_by ? ` (by ${row.superseded_by})` : ''}: give a standing one.`);
    return row;
  };
  if (input.retire !== undefined) {
    live(input.retire, 'retire');
    return { retire: input.retire };
  }
  // A lane's proposal of a check: the owner declines it, or accepts it (below), changing its
  // numbers on the way when he gives them.
  const offered = (id, field) => {
    const row = typeof id === 'string' ? db.prepare("SELECT * FROM level_records WHERE id = ? AND kind = 'check_proposal'").get(id) : null;
    if (!row || row.project !== project) fail(field, `${JSON.stringify(id)} is not a check proposal of project ${project}.`);
    if (row.status !== 'open') fail(field, `${id} is ${row.status} already${row.by ? ` (${row.by})` : ''}.`);
    return { id: row.id, ...JSON.parse(row.data) };
  };
  if (input.decline !== undefined) {
    const p = offered(input.decline, 'decline');
    if (input.reason !== undefined && (!isStr(input.reason) || input.reason.length > 2000)) fail('reason', 'reason is the owner\'s own words, up to 2000 characters.');
    return { decline: p.id, ...(input.reason ? { reason: input.reason } : {}) };
  }
  const proposal = input.proposal !== undefined ? offered(input.proposal, 'proposal') : null;
  if (proposal && input.measure !== undefined && input.measure !== proposal.measure) fail('measure', `${proposal.id} proposes ${proposal.measure}: leave measure out, or decline it and make your own check.`);
  const measure = proposal ? proposal.measure : input.measure;
  const condition = conditionOf(measure, proposal ? { ...proposal.condition, ...input } : input, fail);
  input = { ...input, measure };
  if (['shot.length', 'export.duration'].includes(input.measure)) {
    if (condition.min === undefined && condition.max === undefined) fail('min', `a ${input.measure} check gives min, max or both, in seconds.`);
    if (condition.min !== undefined && condition.max !== undefined && condition.min > condition.max) fail('max', 'max is not under min.');
  }
  if (input.measure === 'motion.held' && !Number.isInteger(condition.max)) fail('max', 'max is a whole number of held frames.');
  const scope = input.scope ?? 'video';
  if (!CHECK_SCOPES.includes(scope)) fail('scope', `scope is ${CHECK_SCOPES.join(' or ')}: this film.`);
  if (input.asset !== undefined) {
    if (input.measure === 'export.duration') fail('asset', 'export.duration measures the whole export: leave asset out.');
    if (MEASURES[input.measure].taste) fail('asset', `${input.measure} reads a whole version shot by shot: leave asset out.`);
    if (typeof input.asset !== 'string' || !db.prepare('SELECT 1 FROM asset_paths WHERE project = ? AND asset = ?').get(project, input.asset)) fail('asset', `asset is the id of an asset of project ${project}, e.g. "a0123456789abcdef".`);
  }
  const precedentIn = (id, field) => {
    const row = typeof id === 'string' ? db.prepare('SELECT id, project FROM precedents WHERE id = ?').get(id) : null;
    if (!row || row.project !== project) fail(field, `precedent ${JSON.stringify(id)} does not exist in project ${project}.`);
    return id;
  };
  // A check rests on the owner's words: a precedent, the words a proposal quoted and where he said
  // them, his own words written with it (text), or what the check it replaces rests on.
  if (input.precedent === undefined && !proposal && input.text === undefined && input.supersedes === undefined) fail('precedent', 'precedent is the precedent this check came from: the owner\'s words it enforces.');
  const precedent = input.precedent !== undefined ? precedentIn(input.precedent, 'precedent') : proposal?.precedent ?? null;
  if (input.cites !== undefined && (!Array.isArray(input.cites) || input.cites.length > 50)) fail('cites', 'cites lists up to 50 precedents the check also rests on.');
  const cites = [...new Set((input.cites ?? []).map((id, i) => precedentIn(id, `cites[${i}]`)))];
  let supersedes;
  if (input.supersedes !== undefined) {
    const old = live(input.supersedes, 'supersedes');
    if (old.measure !== input.measure) fail('supersedes', `${old.id} measures ${old.measure}; a check widens one of its own measure.`);
    supersedes = old.id;
  }
  if (input.text !== undefined && (!isStr(input.text) || input.text.length > 500)) fail('text', 'text is the owner\'s own wording of the check, up to 500 characters.');
  // A check is for this work unless the owner puts it at the work's outlet or identity, or on
  // everything the person makes.
  const level = input.level ?? 'work';
  if (!LEVELS.includes(level)) fail('level', `level is one of ${LEVELS.join(', ')}.`);
  const at = placementOf(db, project);
  const where = {};
  if (level === 'identity') { if (!at) fail('level', `work ${project} is in no identity yet: place it first.`); where.identity = at.identity; }
  if (level === 'outlet') { if (!at?.outlet) fail('level', `work ${project} has no outlet yet: place it on one first.`); where.outlet = at.outlet; }
  if (input.lock !== undefined && (!LOCKS.includes(input.lock) || level === 'work')) fail('lock', `lock is ${LOCKS.join(' or ')}, for a check above one work.`);
  const from = proposal ? { proposal: proposal.id, ...(proposal.quote ? { quote: proposal.quote, said: proposal.said } : {}), ...(proposal.acts ? { acts: proposal.acts } : {}), ...(proposal.heard ? { heard: proposal.heard, quote_verified: proposal.quote_verified === true } : {}) } : {};
  return { measure: input.measure, condition, scope, ...(input.asset ? { asset: input.asset } : {}), ...(level !== 'work' ? { level, ...where } : {}), ...(input.lock ? { lock: input.lock } : {}), ...(precedent ? { precedent } : {}), ...from, ...(cites.length ? { cites } : {}), ...(supersedes ? { supersedes } : {}), ...(input.text ? { text: input.text } : {}) };
}

// A lane's proposal of a check, for the owner: { measure, ...condition, quote, said, acts, precedent?,
// why? }. It rests on the owner's own words (quote, and where he said them, said), on what he did
// (acts, the ids of at least three acts of his on this film that still stand, act-records.mjs), or on
// both. A length that none of the shots it cites has is his to judge, so why says where it comes from. Whether the acts point where the lane says is for the owner to see, not for cut0. It changes
// nothing: the owner accepts it (op check with proposal), with other numbers if he likes, or declines
// it. One the owner declined is not offered again, with the same condition, in other words or numbers
// from the same words of his (droppedOn), or from the same acts whatever it says (sameActs); nor is
// one that is open or already stands for the work.
// mayCite(act): whether this lane may have that act; one it may not is answered as one there is not.
// holds(act): whether a kept shot is still in the film or a version (keeps.mjs holdsAct).
export function checkProposalDraft(db, project, input, fail, { mayCite = () => true, holds = () => true } = {}) {
  const measure = input.measure;
  const condition = conditionOf(measure, input, fail);
  const text = (k, max, fix) => {
    const v = input[k];
    if (v === undefined || v === null || v === '') return fail(k, fix);
    if (!isStr(v) || v.length > max) return fail(k, `${k} is text, up to ${max} characters.`);
    return v;
  };
  const acts = input.acts === undefined ? null : actsCited(db, project, input.acts, fail, (a) => holds(a) && mayCite(a));
  const bare = input.acts !== undefined && input.quote === undefined;
  const quote = bare ? undefined : text('quote', 2000, 'add quote: the owner\'s own words this rule rests on, as he said or wrote them; or acts: the ids of at least three things he did that point the same way, as cut0://acts/<project> lists them.');
  // A quote from a heard record (claude-code/heard.mjs) is checked against its text: matched, said
  // is the record's; not matched, it is kept as unverified, never refused.
  if (input.heard !== undefined && (!isStr(input.heard) || input.heard.length > 64)) fail('heard', 'heard is the id of a heard record ("hd12"), as cut0://heard/<project> lists them.');
  const heard = isStr(input.heard) && input.heard.length <= 64 && isStr(quote) ? checkHeardQuote(db, project, input.heard, quote) : null;
  if (bare) for (const k of ['said', 'heard']) if (input[k] !== undefined) fail(k, `${k} goes with a quote: give quote, the owner's own words, or leave ${k} out.`);
  const said = bare ? undefined : heard?.quote_verified ? heard.said : text('said', 500, 'add said: where the owner said them, e.g. a precedent, a post, or "from the owner\'s notes on this film"; or heard, the heard record the quote is from.');
  const why = input.why === undefined ? undefined : (isStr(input.why) && input.why.length <= 2000 ? input.why : fail('why', 'why is text, up to 2000 characters.'));
  let precedent;
  if (input.precedent !== undefined) {
    const row = typeof input.precedent === 'string' ? db.prepare('SELECT project FROM precedents WHERE id = ?').get(input.precedent) : null;
    if (row?.project !== project) fail('precedent', `precedent ${JSON.stringify(input.precedent)} does not exist in project ${project}.`);
    else precedent = input.precedent;
  }
  if (MEASURES[measure]) {
    const same = (rows) => rows.find((r) => sameCondition(JSON.parse(r.data).condition ?? {}, condition));
    // One made from acts he has taken back since waits for no answer, so it stands in no one's way.
    const before = same(db.prepare("SELECT id, status, by, data FROM level_records WHERE kind = 'check_proposal' AND project = ? AND json_extract(data, '$.measure') = ? AND status IN ('open', 'declined')").all(project, measure)
      .filter((r) => r.status === 'declined' || restsOn(db, project, JSON.parse(r.data), holds).enough));
    if (before?.status === 'declined') {
      const at = Number(String(before.by).slice(1));
      const reason = eventClass(db, at) === 'D' ? db.prepare("SELECT json_extract(payload, '$.reason') AS r FROM events WHERE id = ?").get(at)?.r : null;
      fail('measure', `the owner declined this as ${before.id}${reason ? ` ("${reason}")` : ''}: it is not offered again. Leave it, or propose a rule from new words of his.`);
    } else if (before) fail('measure', `${before.id} proposes the same and is open: wait for the owner.`);
    const stands = db.prepare("SELECT id, level, project, identity, outlet, data FROM checks WHERE status = 'standing' AND measure = ?").all(measure)
      .find((q) => reaches(db, project, q) && sameCondition(JSON.parse(q.data).condition ?? {}, condition));
    if (stands) fail('measure', `the owner's check ${stands.id} at level ${stands.level} already holds this for the work.`);
    const gone = before ? null : droppedOn(db, project, { measure, quote, heard: heard?.heard, precedent });
    if (gone) fail('quote', `the owner dropped a suggestion that rests on the same words (${gone}): it is not offered again in other words or numbers. Leave it, or propose a rule from new words of his.`);
    const twin = before || gone || !acts ? null : sameActs(db, project, { measure, acts }, holds);
    if (twin) {
      fail('acts', `${{ open: `${twin.id} rests on the same acts and is open: wait for the owner.`, accepted: `the owner took ${twin.id}, which rests on the same acts.`, declined: `the owner dropped ${twin.id}, which rests on the same acts: it is not offered again in other words or numbers.` }[twin.status]}`
        + ` Leave it until ${FEWEST_ACTS} more things he did point that way, or rest a rule on new words of his alone.`);
    }
  }
  const span = acts && MEASURES[measure]?.shot_length ? lengthsOf(acts.map((x) => actIn(db, project, x)).filter(Boolean)) : null;
  const beyond = span ? ['min', 'max'].filter((k) => condition[k] < span.shortest_s - 0.05 || condition[k] > span.longest_s + 0.05) : [];
  if (beyond.length && !why?.trim()) {
    const run = span.shortest_s === span.longest_s ? `are ${span.shortest_s} s long` : `run ${span.shortest_s} to ${span.longest_s} s`;
    fail('why', `${beyond.map((k) => `${k} ${condition[k]}`).join(' and ')} ${beyond.length === 1 ? 'is' : 'are'} outside what he did: the shots this cites ${run}. Say in why where the number comes from, or give one from those shots.`);
  }
  return { measure, condition, ...(quote ? { quote, said } : {}), ...(acts ? { acts } : {}), ...(heard ? { heard: heard.heard, quote_verified: heard.quote_verified } : {}), ...(precedent ? { precedent } : {}), ...(why ? { why } : {}) };
}

// The acts a proposal names, each of them the owner's, on this film and standing: one answer for any
// that is not, so nothing is told of another film or of what he keeps to himself.
function actsCited(db, project, list, fail, mayCite) {
  if (!Array.isArray(list) || list.some((id) => typeof id !== 'string')) return fail('acts', `acts is a list of the ids of things the owner did, as cut0://acts/${project} lists them, e.g. ["q12", "k30", "t8"].`);
  const ids = [...new Set(list)];
  if (ids.length < FEWEST_ACTS || ids.length > MOST_ACTS) return fail('acts', `acts names ${FEWEST_ACTS} to ${MOST_ACTS} different things the owner did that point the same way; this names ${ids.length}.`);
  const bad = ids.filter((id) => { const a = actIn(db, project, id); return !a || !mayCite(a); });
  if (bad.length) return fail('acts', `${bad.slice(0, 5).map((x) => JSON.stringify(x.slice(0, 40))).join(', ')} ${bad.length === 1 ? 'is no act' : 'are no acts'} of the owner's that ${bad.length === 1 ? 'stands' : 'stand'} on this film: read cut0://acts/${project} for the ones that do.`);
  return ids;
}
// The earlier suggestion a new one says over again, or null: one of the same measure, whatever its
// words and numbers, when fewer than three of the acts it names are new against all the suggestions of
// that measure before it. A suggestion the owner took counts, and one that waits for him.
function sameActs(db, project, { measure, acts }, holds) {
  const before = db.prepare("SELECT id, status, data FROM level_records WHERE kind = 'check_proposal' AND project = ? AND json_extract(data, '$.measure') = ? AND status IN ('open', 'accepted', 'declined') AND json_extract(data, '$.acts') IS NOT NULL ORDER BY event DESC")
    .all(project, measure).map((r) => ({ id: r.id, status: r.status, p: JSON.parse(r.data) })).filter((x) => x.status !== 'open' || restsOn(db, project, x.p, holds).enough);
  const used = new Set(before.flatMap((x) => x.p.acts));
  if (acts.filter((id) => !used.has(id)).length >= FEWEST_ACTS) return null;
  const shared = (x) => acts.filter((id) => x.p.acts.includes(id)).length;
  return before.sort((a, b) => shared(b) - shared(a) || Number(b.status === 'declined') - Number(a.status === 'declined'))[0] ?? null;
}

export function applyCheck(db, ev, p) {
  if (p.retire) {
    db.prepare("UPDATE checks SET status = 'retired' WHERE id = ?").run(p.retire);
    return;
  }
  if (p.decline) {
    db.prepare("UPDATE level_records SET status = 'declined', by = ? WHERE id = ? AND kind = 'check_proposal'").run(`e${ev.id}`, p.decline);
    return;
  }
  // The owner took back his drop (owner-rules.mjs): the check stands again, or the proposal waits
  // again. One made of his own precedents is no record: droppedOf leaves it out.
  if (p.take_back) {
    db.prepare("UPDATE checks SET status = 'standing' WHERE id = ? AND status = 'retired'").run(p.take_back);
    db.prepare("UPDATE level_records SET status = 'open', by = NULL WHERE id = ? AND kind = 'check_proposal' AND status = 'declined'").run(p.take_back);
    return;
  }
  if (p.proposal) db.prepare("UPDATE level_records SET status = 'accepted', by = ? WHERE id = ? AND kind = 'check_proposal'").run(ev.ref, p.proposal);
  db.prepare(`INSERT INTO checks (id, event, time, project, measure, scope, precedent, status, superseded_by, proof, level, identity, outlet, lock, data)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?)`).run(ev.ref, ev.id, ev.time, ev.project, p.measure, p.scope, p.precedent ?? null, 'standing',
    p.owner?.proof?.type ?? 'none', p.level ?? 'work', p.identity ?? null, p.outlet ?? null, p.lock ?? null, JSON.stringify(p));
  if (p.supersedes) db.prepare("UPDATE checks SET status = 'widened', superseded_by = ? WHERE id = ?").run(ev.ref, p.supersedes);
}

// The checks of one text follow the rule written with them in one press, with at most a reversal between:
// how many events before a check that rule may stand.
export const ONE_PRESS = 8;
// The class of the words a check carries (his own, and those a suggestion quoted), for who may read them:
// private when it says so, and when what it rests on is (private-source.mjs).
export function checkWordsClass(db, row) {
  const p = JSON.parse(row.data);
  if (!p.text && !p.quote) return 'D';
  return p.words_class === 'P' ? 'P' : eventClass(db, row.event);
}
// A check as a reader has it that may not have those words: what it measures alone.
export const wordless = ({ text: _t, quote: _q, said: _s, ...c }) => c;

export function checkOut(row) {
  if (!row) return null;
  const p = JSON.parse(row.data);
  return {
    id: row.id, uri: `cut0://check/${row.id}`, project: row.project, time: row.time, measure: row.measure, condition: p.condition, scope: row.scope, ...(p.asset ? { asset: p.asset } : {}),
    level: row.level ?? 'work', ...(row.identity ? { identity: row.identity } : {}), ...(row.outlet ? { outlet: row.outlet } : {}), ...(row.lock ? { lock: row.lock } : {}),
    precedent: row.precedent, ...(p.proposal ? { proposal: p.proposal, ...(p.quote ? { quote: p.quote, said: p.said } : {}), ...(p.acts ? { acts: p.acts } : {}), ...(p.heard ? { heard: p.heard, quote_verified: p.quote_verified === true } : {}) } : {}), cites: p.cites ?? [], status: row.status, superseded_by: row.superseded_by, ...(p.text ? { text: p.text } : {}),
    says: `${(MEASURES[row.measure] ?? KEEP_MEASURES[row.measure])?.says(p.condition) ?? row.measure}${p.asset ? ` (asset ${p.asset})` : ''}`, confirmed: { event: row.event, proof: row.proof },
  };
}

// ---------- running checks ----------

// Integrated loudness (BS.1770 gating, absolute -70 LUFS, relative -10 LU) from momentary
// loudness values: 400 ms windows every `step` s, value k ending at t0 + k * step.
export function integrated(pieces) {
  const kept = [];
  for (const { m, a, b } of pieces) {
    m.values.forEach((v, k) => {
      const end = m.t0 + k * m.step;
      if (end - 0.4 >= a - 1e-6 && end <= b + 1e-6 && v > -70) kept.push(10 ** (v / 10));
    });
  }
  if (!kept.length) return null;
  const rel = 10 * Math.log10(kept.reduce((x, y) => x + y, 0) / kept.length) - 10;
  const loud = kept.filter((p) => 10 * Math.log10(p) > rel);
  return loud.length ? r2(10 * Math.log10(loud.reduce((x, y) => x + y, 0) / loud.length)) : null;
}

export function createChecks({ store }) {
  const db = store.db;
  const q = {
    eventHash: db.prepare('SELECT hash FROM events WHERE id = ?'),
    changedAfter: db.prepare("SELECT 1 FROM events WHERE id > ? AND kind IN ('check', 'override', 'placement') LIMIT 1"),
    overrides: db.prepare("SELECT target FROM level_records WHERE kind = 'override' AND status = 'standing' AND (project = ? OR (outlet = ? AND project IS NULL))"),
    standingChecks: db.prepare(`SELECT * FROM checks WHERE status = 'standing' AND ${RULES_ONLY} AND (level = 'person' OR (level = 'work' AND project = ?) OR (level = 'identity' AND identity = ?) OR (level = 'outlet' AND outlet = ?)) ORDER BY event`),
    outletPlatform: db.prepare('SELECT platform FROM outlets WHERE id = ?'),
    facts: db.prepare("SELECT * FROM level_records WHERE kind = 'fact' AND platform = ? AND status = 'standing' ORDER BY event"),
    decisionData: db.prepare('SELECT data FROM decisions WHERE id = ?'),
    ownChecks: db.prepare(`SELECT * FROM checks WHERE project = ? AND ${RULES_ONLY} ORDER BY event`),
    precedentStatus: db.prepare('SELECT status FROM precedents WHERE id = ?'),
  };
  const standingCache = new Map();
  // The standing checks that reach a work (its own, and those of its outlet, its identity and the
  // person), less those an override in the work or its outlet sets aside.
  const standing = (project) => {
    const head = store.head();
    const hit = standingCache.get(project);
    if (hit) {
      if (hit.id === head.id && hit.hash === head.hash) return hit.list;
      if (head.id > hit.id && (hit.id === 0 || q.eventHash.get(hit.id)?.hash === hit.hash) && !q.changedAfter.get(hit.id)) {
        hit.id = head.id;
        hit.hash = head.hash;
        return hit.list;
      }
    }
    const at = placementOf(db, project);
    const identity = at?.identity ?? '';
    const outlet = at?.outlet ?? '';
    const over = new Set(q.overrides.all(project, outlet).map((r) => r.target));
    const list = q.standingChecks.all(project, identity, outlet)
      .filter((r) => !over.has(r.id) && (r.level === 'person' || (r.level === 'work' && r.project === project) || (r.level === 'identity' && !!at && r.identity === at.identity) || (r.level === 'outlet' && !!at?.outlet && r.outlet === at.outlet)))
      .map(checkOut);
    standingCache.set(project, { id: head.id, hash: head.hash, list });
    return list;
  };
  // The measurable platform facts of the work's outlet: run like checks, never overridden.
  const facts = (project) => {
    const outlet = placementOf(db, project)?.outlet;
    const platform = outlet ? q.outletPlatform.get(outlet)?.platform : null;
    if (!platform) return [];
    return q.facts.all(platform).map((r) => ({ ...JSON.parse(r.data), id: r.id })).filter((f) => f.measure && MEASURES[f.measure]);
  };
  const latest = (project, asset, name, memo = null) => {
    if (memo) {
      const k = `${asset}\u0000${name}`;
      if (!memo.has(k)) memo.set(k, store.listObservations({ project, asset, name, full: true })[0] ?? null);
      return memo.get(k);
    }
    return store.listObservations({ project, asset, name, full: true })[0] ?? null;
  };

  // The ranges of what a proposal wrote: claims about a range, versions of a scene, and the media
  // ranges of a decision's options.
  function rangesOf(claimIds = [], records = {}) {
    const out = [];
    for (const id of claimIds) {
      const c = store.getClaim(id);
      if (c?.about?.in !== undefined && c.about.in !== null) out.push({ asset: c.about.asset, in_s: c.about.in_s, out_s: c.about.out_s, ref: id });
    }
    for (const id of records.decisions ?? []) {
      const d = q.decisionData.get(id);
      for (const o of d ? JSON.parse(d.data).options ?? [] : []) {
        for (const uri of o.media ?? []) {
          const r = readRangeUri(uri);
          if (r) out.push({ asset: r.asset, in_s: secs(r.in), out_s: secs(r.out), ref: `${id}/${o.id}` });
        }
      }
    }
    for (const id of records.branches ?? []) {
      const b = store.getBranch(id);
      for (const r of b?.ranges ?? []) {
        // A whole file (no in or out) is measured from its start to its end, when it has a length.
        const end = r.out ?? store.getAsset(r.asset)?.duration ?? null;
        if (end !== null) out.push({ asset: r.asset, in_s: secs(r.in ?? 0), out_s: secs(end), ref: id });
      }
    }
    return out;
  }

  // Run a project's standing checks over ranges ({ asset, in_s, out_s, ref }), or only the one
  // given, or the list given. A range with `missing` has no clip cut0 could read: its length_s counts, and
  // nothing else of it is measured. whole: the ranges are one programme (an export), so loudness is
  // measured over all of them together. Ranges in held media are left out and not named. A check
  // about one asset measures that asset's ranges alone. For an export over the owner's timeline,
  // which plays more than ranges: length (seconds, all it plays) and shots ({ where, length_s }, every
  // item of its storyline) are what the length checks count, and unread ([{ what, count }], what
  // plays that cut0 cannot read) is listed in unchecked for each check that needs content.
  function run(project, ranges, { whole = false, only = null, length = null, shots = null, unread = null } = {}) {
    // Taste measures read a whole version in the taste read, not ranges; the length of an export is one of exports.
    const checks = (only ? [].concat(only) : [...standing(project), ...facts(project).map((f) => ({ id: f.id, measure: f.measure, condition: f.condition, fact: f }))])
      .filter((c) => !MEASURES[c.measure]?.taste && (whole || ofVersions(c)));
    const out = { checks: checks.length, ranges: 0, failed: [], unmeasured: [], passed: 0 };
    if (!checks.length) return out;
    const shown = ranges.filter((r) => {
      if (r.missing) return true;
      const h = store.heldOf(r.asset);
      return h !== true && !(Array.isArray(h) && overlaps(r.in_s, r.out_s, h));
    });
    out.ranges = shown.length;
    const shownByAsset = new Map();
    for (const r of shown) {
      let arr = shownByAsset.get(r.asset);
      if (!arr) { arr = []; shownByAsset.set(r.asset, arr); }
      arr.push(r);
    }
    const obsMemo = new Map();
    const totalDur = whole && (ranges.length || length !== null) ? r2(length ?? ranges.reduce((s, r) => s + (r.out_s - r.in_s), 0)) : null;
    const at = (r) => ({ asset: r.asset, in_s: r2(r.in_s), out_s: r2(r.out_s), ...(r.ref ? { ref: r.ref } : {}) });
    const where = (r) => (r.missing ? r.ref : `${r.asset} ${r2(r.in_s)}-${r2(r.out_s)} s`);
    for (const c of checks) {
      const mine = c.asset ? (shownByAsset.get(c.asset) ?? []) : shown;
      const from = () => (c.fact ? `it breaks the platform fact ${c.id}: "${c.fact.text}", ${c.fact.source.url ?? c.fact.source.title}, as of ${c.fact.as_of}`
        : `check ${c.id}${c.level && c.level !== 'work' ? ` at level ${c.level}` : ''}${hears(c.project) ? `, from ${c.precedent ? `precedent ${c.precedent}` : `proposal ${c.proposal}`}` : ''}`);
      const failed = (r, value, words) => out.failed.push({ check: c.id, measure: c.measure, ...(c.fact ? { fact: true } : {}), range: r ? at(r) : null, value, words: `${words} (${from()})` });
      const unmeasured = (r, words) => out.unmeasured.push({ check: c.id, measure: c.measure, range: r ? at(r) : null, words });
      if (c.measure === 'shot.length' && shots && !c.asset) {
        for (const s of shots) {
          const d = r2(s.length_s);
          if (c.condition.min !== undefined && d < c.condition.min - 1e-6) failed(null, d, `the shot ${s.where} is ${d} s; the shortest allowed is ${c.condition.min} s`);
          else if (c.condition.max !== undefined && d > c.condition.max + 1e-6) failed(null, d, `the shot ${s.where} is ${d} s; the longest allowed is ${c.condition.max} s`);
          else out.passed++;
        }
      }
      if (unread?.length && ['motion.held', 'loudness.integrated'].includes(c.measure)) {
        (out.unchecked ??= []).push({ check: c.id, measure: c.measure, items: unread, words: `not measured, as cut0 cannot read them: ${unread.map((u) => `${u.count} ${u.what}`).join(', ')}` });
      }
      if (c.measure === 'shot.length' && (!shots || c.asset)) {
        for (const r of mine) {
          const d = r.missing ? r.length_s : r.length_s ?? r.out_s - r.in_s;
          if (!num(d)) { unmeasured(r, `nothing says how long ${where(r)} is`); continue; }
          if (c.condition.min !== undefined && d < c.condition.min - 1e-6) failed(r, r2(d), `the shot at ${where(r)} is ${r2(d)} s; the shortest allowed is ${c.condition.min} s`);
          else if (c.condition.max !== undefined && d > c.condition.max + 1e-6) failed(r, r2(d), `the shot at ${where(r)} is ${r2(d)} s; the longest allowed is ${c.condition.max} s`);
          else out.passed++;
        }
      }
      if (c.measure === 'motion.held') {
        for (const r of mine) {
          if (r.missing) { unmeasured(r, `cut0 does not have the clip of ${where(r)}`); continue; }
          const o = latest(project, r.asset, 'motion.held', obsMemo);
          if (!o) { unmeasured(r, `held frames are not measured yet for ${r.asset}`); continue; }
          const inside = (o.value.frames ?? []).filter((f) => num(f.t) && f.t >= r.in_s && f.t < r.out_s);
          if (inside.length > c.condition.max) failed(r, inside.length, `${inside.length} held frame${inside.length === 1 ? '' : 's'} in ${where(r)} (at ${inside.slice(0, 3).map((f) => `${r2(f.t)} s`).join(', ')}); ${c.condition.max === 0 ? 'none are' : `at most ${c.condition.max} are`} allowed`);
          else out.passed++;
        }
      }
      if (c.measure === 'export.duration' && whole && totalDur !== null) {
        // Held ranges count toward the length; nothing of what they hold is read.
        const d = totalDur;
        if (c.condition.min !== undefined && d < c.condition.min - 1e-6) failed(null, d, `the export is ${d} s; the shortest allowed is ${c.condition.min} s`);
        else if (c.condition.max !== undefined && d > c.condition.max + 1e-6) failed(null, d, `the export is ${d} s; the longest allowed is ${c.condition.max} s`);
        else out.passed++;
      }
      if (c.measure === 'loudness.integrated') {
        const groups = whole ? [mine] : mine.map((r) => [r]);
        for (const g of groups) {
          if (!g.length) continue;
          if (g.some((r) => r.missing)) { unmeasured(whole ? null : g[0], `cut0 does not have the clip of ${g.filter((r) => r.missing).map(where).join(', ')}`); continue; }
          const pieces = g.map((r) => ({ r, m: latest(project, r.asset, 'loudness.momentary', obsMemo)?.value })).filter((x) => x.m?.values);
          if (pieces.length < g.length) { unmeasured(whole ? null : g[0], `loudness is not measured yet for ${g.filter((r) => !pieces.some((x) => x.r === r)).map((r) => r.asset).join(', ')}`); continue; }
          const value = integrated(pieces.map(({ r, m }) => ({ m, a: r.in_s, b: r.out_s })));
          const what = whole ? 'the export' : where(g[0]);
          if (value === null) { unmeasured(whole ? null : g[0], `${what} is silent: no loudness to measure`); continue; }
          if (Math.abs(value - c.condition.target) > c.condition.tolerance + 1e-6) failed(whole ? null : g[0], value, `${what} measures ${value} LUFS integrated; the target is ${c.condition.target} LUFS, give or take ${c.condition.tolerance} LU`);
          else out.passed++;
        }
      }
    }
    return out;
  }

  // A sentence for a door reply, or ''.
  const line = (r) => (r.failed.length ? ` ${r.failed.length} check${r.failed.length === 1 ? '' : 's'} failed: ${r.failed.slice(0, 3).map((f) => f.words).join('; ')}${r.failed.length > 3 ? '; and more in checks.failed' : ''}.` : '');

  // Every check made in a work, then the standing ones that reach it from its outlet, identity and
  // the person, each with the status of the precedent it came from: a check stands until the owner
  // retires it, even when its precedent was replaced.
  const list = (project) => {
    const own = q.ownChecks.all(project).map(checkOut);
    const ids = new Set(own.map((c) => c.id));
    return [...own, ...standing(project).filter((c) => !ids.has(c.id))]
      .map((c) => ({ ...c, precedent_status: q.precedentStatus.get(c.precedent)?.status ?? null }));
  };
  return { standing, facts, rangesOf, run, line, list };
}

// ---------- counters ----------

// For each precedent of a project: { pushed, followed, edited, overridden }. Pushed: calls whose
// answer carried it among the standing precedents (the activity log). Followed, edited and
// overridden: the owner's verdicts and answers on what a lane made in a call that carried it: accept
// or pick follows, edit is counted on its own (a small change is not a no), reject overrides; an
// answer follows when it takes the option the lane recommended or says yes,
// and a ruling on a decision when it picks the recommended option. The credit goes to the
// precedents the record names (t12 in its text), or else to those carried that share a topic or
// the scene with the call or the record. The owner's precedents that replace one override it too.
export function countersOf(db, project) {
  flushActivityDb(db);
  const out = new Map();
  const rows = db.prepare('SELECT id, topics, scene FROM precedents WHERE project = ?').all(project);
  const mine = new Map(rows.map((r) => [r.id, { topics: JSON.parse(r.topics ?? '[]'), scene: r.scene }]));
  const sceneOfRecord = db.prepare('SELECT scene FROM decisions WHERE id = ? UNION ALL SELECT scene FROM branches WHERE id = ? UNION ALL SELECT scene FROM precedents WHERE id = ?');
  const sceneNamed = db.prepare("SELECT id FROM scenes WHERE project = ? AND (id = ? OR key = ?) AND status = 'live'");
  for (const id of mine.keys()) out.set(id, { pushed: 0, followed: 0, edited: 0, overridden: 0 });
  // A rule lifted above its film is told in others too: one that hears of some films alone is told how often it was in those.
  const films = heard();
  const told = films ? db.prepare(`SELECT r.record, count(DISTINCT r.call) AS n FROM call_records r JOIN calls c ON c.id = r.call WHERE r.change = 'pushed' AND c.project IN (${films.map(() => '?').join(', ')}) GROUP BY r.record`).all(...films)
    : db.prepare("SELECT record, count(DISTINCT call) AS n FROM call_records WHERE change = 'pushed' GROUP BY record").all();
  for (const r of told) {
    if (mine.has(r.record)) out.get(r.record).pushed = r.n;
  }
  const madeIn = db.prepare("SELECT c.id, c.args FROM call_records r JOIN calls c ON c.id = r.call WHERE r.record = ? AND r.change = 'created'");
  const pushedIn = db.prepare("SELECT record FROM call_records WHERE call = ? AND change = 'pushed'");
  // A record is named after the event that made it, and nothing before that event speaks of it.
  const made = db.prepare('SELECT payload FROM events WHERE ref = ? AND id >= ? ORDER BY id LIMIT 1');
  const credit = (record, how) => {
    const calls = madeIn.all(record);
    if (!calls.length) return;
    const body = made.get(record, Number(/^[a-z]+(\d+)/.exec(record)?.[1] ?? 0))?.payload ?? '{}';
    const p = JSON.parse(body);
    const named = new Set([...body.matchAll(/\bt\d+\b/g)].map((m) => m[0]).filter((id) => mine.has(id)));
    const got = new Set();
    for (const c of calls) {
      let args = {};
      try { args = JSON.parse(c.args) ?? {}; } catch { args = {}; }
      const topics = new Set([...(Array.isArray(args.topics) ? args.topics : []), ...(Array.isArray(p.topics) ? p.topics : [])]);
      const said = typeof args.scene === 'string' ? sceneNamed.get(project, args.scene, args.scene)?.id : null;
      const scenes = new Set([sceneOfRecord.get(record, record, record)?.scene, said].filter((x) => x && x !== FILM));
      for (const { record: id } of pushedIn.all(c.id)) {
        const t = mine.get(id);
        if (!t) continue;
        if (named.size ? named.has(id) : t.topics.some((x) => topics.has(x)) || (t.scene && scenes.has(t.scene))) got.add(id);
      }
    }
    for (const id of got) out.get(id)[how]++;
  };
  const owners = "actor_type = 'owner' OR actor = 'relayed'";
  for (const e of db.prepare(`SELECT kind, ref, payload FROM events WHERE project = ? AND (${owners}) AND kind IN ('verdict', 'answer', 'precedent') ORDER BY id`).iterate(project)) {
    const p = JSON.parse(e.payload);
    if (e.kind === 'verdict') {
      if (['accept', 'pick'].includes(p.verdict)) credit(p.target, 'followed');
      else if (p.verdict === 'edit') credit(p.target, 'edited');
      else if (p.verdict === 'reject') credit(p.target, 'overridden');
    } else if (e.kind === 'answer') {
      const post = db.prepare('SELECT data FROM posts WHERE id = ?').get(e.ref);
      const detail = post ? JSON.parse(post.data).detail ?? {} : {};
      const as = (ok) => (ok ? 'followed' : 'overridden');
      if (typeof p.yes === 'boolean') credit(e.ref, as(p.yes));
      else if (detail.recommend && p.option) credit(e.ref, as(p.option === detail.recommend));
    } else {
      for (const id of p.supersedes ?? []) if (mine.has(id)) out.get(id).overridden++;
      if (p.decision && p.pick) {
        const d = db.prepare('SELECT data FROM decisions WHERE id = ?').get(p.decision);
        const rec = d ? JSON.parse(d.data).options?.find((o) => o.recommended)?.id : null;
        if (rec) credit(p.decision, p.pick === rec ? 'followed' : 'overridden');
      }
    }
  }
  return out;
}

// ---------- what the owner dropped ----------

// The suggestions the owner turned down, and what each rested on: a lane's proposal (its quote, its
// heard record, its precedent), or one made of several of his own precedents (suggestionsOf), which
// is no record, so its drop is a check event that declines it by its key and cites them. A drop he
// took back since is none of them.
export function droppedOf(db, project) {
  const out = db.prepare("SELECT id, data FROM level_records WHERE kind = 'check_proposal' AND project = ? AND status = 'declined'").all(project)
    .map((r) => { const p = JSON.parse(r.data); return { id: r.id, measure: p.measure, quote: p.quote, heard: p.heard, precedents: p.precedent ? [p.precedent] : [] }; });
  const said = new Map();
  for (const r of db.prepare(`SELECT payload FROM events WHERE project = ? AND kind = 'check' AND actor_type = 'owner'
    AND COALESCE(json_extract(payload, '$.decline'), json_extract(payload, '$.take_back')) LIKE '%:%' ORDER BY id`).all(project)) {
    const p = JSON.parse(r.payload);
    if (p.take_back) said.delete(p.take_back);
    else said.set(p.decline, { id: p.decline, precedents: p.cites ?? [] });
  }
  return [...out, ...said.values()];
}
const plainWords = (t) => String(t ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
// The same words: equal, or one inside the other when it is long enough to say something.
const sameWords = (a, b) => { const [x, y] = [plainWords(a), plainWords(b)].sort((p, q) => p.length - q.length); return !!x && (x === y || (x.length >= 12 && ` ${y} `.includes(` ${x} `))); };
const recordOf = (id) => /^y\d+$/.test(id);
// The dropped suggestion a new proposal rests on again, or null: the same words of his, or a rule of
// the same measure from the same record of them.
function droppedOn(db, project, { measure, quote, heard, precedent }) {
  for (const d of droppedOf(db, project)) {
    const texts = d.quote ? [d.quote] : d.precedents.map((id) => JSON.parse(db.prepare('SELECT data FROM precedents WHERE id = ?').get(id)?.data ?? '{}').text);
    // One made of private rulings of his goes by no name: it has their topic in it.
    const id = d.precedents.some((x) => recordClass(db, x) !== 'D') && !recordOf(d.id) ? 'one made of rulings he keeps private' : d.id;
    if (texts.some((t) => sameWords(t, quote))) return id;
    if (d.precedents.includes(precedent) && (d.measure ?? measure) === measure) return id;
    if (heard && d.heard === heard && d.measure === measure) return id;
  }
  return null;
}

// ---------- suggestions ----------

const SUGGEST_KINDS = ['pick', 'rejection', 'correction', 'delegation', 'note'];
// Words that say a cut falls inside a spoken word. Of a sentence or a line they say more than a detector
// here can hold, and words that allow it say the opposite: both are no such rule.
const IN_A_WORD = [
  /\bmid[- ]?words?\b/i, /\b(?:in|at|through)?\s*the (?:middle|midst) of (?:an?|the|his|her|their|my|your|every|each|any|some) (?:spoken )?words?\b/i, /\bhalf ?way through (?:an?|the|his|her|their|my|your) words?\b/i,
  /\b(?:cut|cuts|cutting|chop|chops|chopping|clip|clips|clipping|slice|slices|slicing)\s+(?:(?:off|into|through|inside)\s+)?(?:(?:an?|the|his|her|their|my|your|people's|any|every)\s+)?(?:spoken |last |first )?words?\b/i,
  /\bwords?\s+(?:(?:is|are|was|were|gets?|got|being|to be|be|that (?:is|are|gets?))\s+)+(?:cut|chopped|clipped|sliced)\b/i, /\b(?:inside|within) (?:an?|the|his|her|their|any) (?:spoken )?words?\b/i,
];
const ALLOWS = /(?<!\bnot\s|n't\s|n\u2019t\s|never\s)\b(?:fine|ok|okay|allowed|on purpose)\b|\b(?:may|can)\s+(?:also\s+|sometimes\s+)?(?:be\s+)?(?:cut|chop|clip|slice)/i;
export const cutsAWord = (text) => IN_A_WORD.some((re) => re.test(text)) && !ALLOWS.test(text);

// A measurable condition named in the owner's words, as the check it would be.
export function measurableIn(texts) {
  const all = texts.join('\n');
  const lufs = [...all.matchAll(/(-\d{1,2}(?:\.\d)?)\s*LUFS/gi)].map((m) => Number(m[1]));
  if (lufs.length) {
    const target = lufs.sort((a, b) => lufs.filter((x) => x === b).length - lufs.filter((x) => x === a).length)[0];
    return { measure: 'loudness.integrated', target, tolerance: 1 };
  }
  if (/held frames?|frame stutter|stutter/i.test(all)) return { measure: 'motion.held', max: 0 };
  if (texts.some((t) => cutsAWord(t))) return { measure: 'word.cut' };
  const short = /(?:no|never)\s+shots?\s+(?:shorter|under|less)\s+than\s+(\d+(?:\.\d+)?)\s*(?:s\b|sec)/i.exec(all);
  const long = /(?:no|never)\s+shots?\s+(?:longer|over|more)\s+than\s+(\d+(?:\.\d+)?)\s*(?:s\b|sec)/i.exec(all);
  if (short || long) return { measure: 'shot.length', ...(short ? { min: Number(short[1]) } : {}), ...(long ? { max: Number(long[1]) } : {}) };
  return null;
}

// Groups of three or more standing precedents of one kind sharing a topic, not yet all cited by a
// standing rule or check: each offered as a rule (and a check when measurable) for the owner to
// write in their own words. The suggestion is not a record. Precedents a suggestion he dropped rested
// on count toward none.
export function suggestionsOf(db, project) {
  const rows = db.prepare("SELECT * FROM precedents WHERE project = ? AND status IN ('standing', 'open') ORDER BY event").all(project);
  const cited = new Set();
  for (const r of rows) {
    const p = JSON.parse(r.data);
    if (p.kind === 'rule') for (const id of p.cites ?? []) cited.add(id);
  }
  for (const c of db.prepare("SELECT precedent, data FROM checks WHERE project = ? AND status = 'standing'").all(project)) {
    cited.add(c.precedent);
    for (const id of JSON.parse(c.data).cites ?? []) cited.add(id);
  }
  const gone = new Set(droppedOf(db, project).flatMap((d) => d.precedents));
  const groups = new Map();
  for (const r of rows) {
    const p = JSON.parse(r.data);
    if (!SUGGEST_KINDS.includes(p.kind) || gone.has(r.id)) continue;
    for (const topic of p.topics ?? []) {
      const k = `${p.kind}\u0000${topic}`;
      if (!groups.has(k)) groups.set(k, { kind: p.kind, topic, list: [] });
      groups.get(k).list.push({ id: r.id, text: p.text ?? null, scene: r.scene ?? null, decision: p.decision ?? null, kind_of: p.kind_of ?? null, pick: p.pick ?? null });
    }
  }
  const out = [];
  for (const g of groups.values()) {
    if (g.list.length < 3 || g.list.every((x) => cited.has(x.id))) continue;
    const ids = g.list.map((x) => x.id);
    const check = measurableIn(g.list.map((x) => x.text ?? ''));
    out.push({
      key: `${g.kind}:${g.topic}`, kind: g.kind, topic: g.topic, count: ids.length, precedents: g.list,
      scenes: [...new Set(g.list.map((x) => x.scene).filter(Boolean))],
      rule: { op: 'precedent', project, kind: 'rule', scope: 'rule', topics: [g.topic], cites: ids, text: null },
      ...(check ? { check: { op: 'check', project, ...check, precedent: ids[ids.length - 1], cites: ids } } : {}),
      line: `${ids.length} ${g.kind} precedents on ${g.topic} agree (${ids.join(', ')}): make them a rule${check ? ' or a check' : ''} in your words?`,
    });
  }
  return out.sort((a, b) => b.count - a.count || a.key.localeCompare(b.key));
}

// ---------- replay ----------

const DECIDING = ['pick', 'rejection', 'rule', 'correction', 'reversal', 'delegation'];

// The owner's decisions (their precedents) in time order. For each: the precedents there before it
// that were relevant (a shared topic, the same scene of the same work, the same decision, or one it
// replaces), whether the search
// agents use (precedent_search, bm25) put a relevant one in the top k when asked what was known
// before the owner answered (the question, kind, context, scene and topics, not the owner's words)
// (recall), and whether the decision kept to the best one found (agreement): it does not when it
// replaces it, reverses, picks another option of the same decision, or picks what that one turned
// down. kinds: the precedent kinds that count as decisions (notes, such as answers imported from an
// earlier board, are left out unless named). Reads only. Returns { rows, summary, curve }.
export function replay(db, { project, k = 3, window = 10, kinds = DECIDING } = {}) {
  const all = db.prepare(`SELECT p.*, l.level AS l_level, l.lock AS l_lock FROM precedents p LEFT JOIN precedent_levels l ON l.precedent = p.id ${project ? 'WHERE p.project = ?' : ''} ORDER BY p.event`).all(...(project ? [project] : []));
  const byEvent = new Map(all.map((r) => [r.event, r]));
  const supersededAt = new Map();
  for (const r of all) for (const id of JSON.parse(r.data).supersedes ?? []) if (!supersededAt.has(id)) supersededAt.set(id, r.event);
  const decisionOfEvent = new Map();
  const keyOf = db.prepare('SELECT key FROM scenes WHERE project = ? AND id = ?');
  const rows = [];
  for (const d of all) {
    const p = JSON.parse(d.data);
    decisionOfEvent.set(d.id, p);
    if (!['owner', 'relayed'].includes(d.author) || !kinds.includes(p.kind)) continue;
    const before = all.filter((x) => x.event < d.event && x.project === d.project && !(supersededAt.get(x.id) < d.event));
    const topics = new Set(p.topics ?? []);
    const replaces = new Set(p.supersedes ?? []);
    const relevant = new Set(before.filter((x) => {
      const q = JSON.parse(x.data);
      const sameScene = d.scene && d.scene !== FILM && x.scene === d.scene;
      return replaces.has(x.id) || sameScene || (p.decision && q.decision === p.decision) || (q.topics ?? []).some((t) => topics.has(t));
    }).map((x) => x.id));
    const sceneWords = d.scene && d.scene !== FILM ? keyOf.get(d.project, d.scene)?.key?.replace(/-/g, ' ') : null;
    const words = [...new Set(terms([p.question, p.kind_of, p.context, sceneWords, ...(p.topics ?? [])].filter(Boolean).join(' ')))].slice(0, 32);
    let found = [];
    if (words.length && before.length) {
      const ok = new Set(before.map((x) => x.id));
      found = db.prepare('SELECT rowid, bm25(precedent_search) AS score FROM precedent_search WHERE precedent_search MATCH ? AND rowid < ? ORDER BY score LIMIT 200')
        .all(words.map((t) => `"${t.replaceAll('"', '')}"`).join(' OR '), d.event)
        .map((r) => {
          const x = byEvent.get(r.rowid);
          if (!x || !ok.has(x.id)) return null;
          const q = JSON.parse(x.data);
          const sharedTopics = topics.size ? (q.topics ?? []).reduce((n, t) => n + (topics.has(t) ? 1 : 0), 0) : 0;
          const exactScene = Boolean(d.scene && d.scene !== FILM && x.scene === d.scene);
          const always = x.kind === 'rejection' || x.l_lock === 'locked';
          return {
            id: x.id,
            score: scoreSearchHit({ bm25: r.score, exactScene, sharedTopics, alwaysTold: always, level: x.l_level ?? 'work' }),
          };
        })
        .filter(Boolean)
        .sort((a, b) => a.score - b.score)
        .slice(0, k)
        .map((x) => x.id);
    }
    const best = found.find((id) => relevant.has(id)) ?? null;
    const b = best ? decisionOfEvent.get(best) : null;
    const against = b && (replaces.has(best) || p.kind === 'reversal'
      || (p.pick && b.decision && b.decision === p.decision && b.pick && b.pick !== p.pick)
      || (p.pick && (b.rejected ?? []).some((r) => r.option === p.pick)));
    rows.push({
      n: rows.length + 1, id: d.id, time: d.time, kind: p.kind, available: before.length, relevant: relevant.size, found,
      hit: relevant.size ? !!best : null,
      agree: best ? !against : null,
    });
  }
  const rate = (xs, f) => { const ys = xs.filter((x) => x[f] !== null); return ys.length ? r2(ys.filter((x) => x[f]).length / ys.length) : null; };
  const curve = rows.map((r, i) => {
    const upto = rows.slice(0, i + 1);
    const last = rows.slice(Math.max(0, i + 1 - window), i + 1);
    return { n: r.n, time: r.time, recall: rate(upto, 'hit'), agreement: rate(upto, 'agree'), recall_window: rate(last, 'hit'), agreement_window: rate(last, 'agree') };
  });
  return { k, window, kinds, summary: { decisions: rows.length, with_relevant: rows.filter((r) => r.hit !== null).length, recall: rate(rows, 'hit'), agreement: rate(rows, 'agree') }, rows, curve };
}
