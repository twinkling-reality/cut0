// What tells one finding of a check from another, in two versions of a film or at two times: the same
// material in the same part, wherever it stands in the film. One rule for two things: a save tells an
// agent only what the version before did not have (agent-loop/faults.mjs), and what the owner said is
// fine as it is stays away until it changes (finding-fine.mjs).
import crypto from 'node:crypto';
import { sharedMoment, SAME_MOMENT_S } from './duplicates.mjs';

const spanOf = (r) => ({ from: r.source_in_s, to: r.source_out_s });
const meet = (a, b) => a.asset === b.asset && !!sharedMoment(spanOf(a), spanOf(b));
const alike = (...keys) => (a, b) => keys.every((k) => (a[k] ?? null) === (b[k] ?? null));
const near = (key, by) => (a, b) => a[key] === b[key] || Math.abs(a[key] - b[key]) <= by;
const all = (...rules) => (a, b) => rules.every((r) => r(a, b));
const pick = (o, keys) => Object.fromEntries(keys.filter((k) => o[k] !== undefined && o[k] !== null).map((k) => [k, o[k]]));
const clipOf = (r) => pick(r, ['asset', 'source_in_s', 'source_out_s']);
// Where in its song, or in its clip, something of the film starts.
const inSong = (x) => (x.track ? Math.round((x.track.source_in_s + x.film_in_s - x.track.film_in_s) * 1000) / 1000 : x.song_s ?? null);

// For each check: `facts`, what of a finding is kept to know it by; `same`, whether two are one; `more`, by
// how much it may grow and still be what was looked at: [what is measured, how much].
export const CHECKS = {
  duplicate_footage: {
    facts: (x) => ({ asset: x.asset, scenes: x.scenes, overlap: pick(x.overlap, ['in_s', 'out_s']) }),
    // In each part no more often than it was.
    same: (a, b) => a.asset === b.asset && a.scenes.every((s) => a.scenes.filter((x) => x === s).length <= b.scenes.filter((x) => x === s).length)
      && !!sharedMoment({ from: a.overlap.in_s, to: a.overlap.out_s }, { from: b.overlap.in_s, to: b.overlap.out_s }),
    more: (a, b) => Math.max(b.overlap.in_s - a.overlap.in_s, a.overlap.out_s - b.overlap.out_s) >= SAME_MOMENT_S,
  },
  adjacent_same_moment: { facts: (x) => ({ clips: x.clips.map(clipOf) }), same: (a, b) => [0, 1].every((i) => meet(a.clips[i], b.clips[i])) },
  mid_word_cut: { facts: (x) => pick(x, ['asset', 'edge', 'word_in_s']), same: alike('asset', 'edge', 'word_in_s') },
  join_level_jump: {
    facts: (x) => pick(x, ['from_asset', 'to_asset', 'delta_lu']),
    same: (a, b) => a.from_asset === b.from_asset && a.to_asset === b.to_asset && a.delta_lu * b.delta_lu > 0,
    more: (a, b) => Math.abs(a.delta_lu) >= Math.abs(b.delta_lu) + 1,
  },
  off_beat_cuts: {
    facts: (x) => pick(x, ['from_asset', 'to_asset', 'offset_frames']),
    same: alike('from_asset', 'to_asset'),
    more: (a, b) => Math.abs(a.offset_frames ?? 0) >= Math.abs(b.offset_frames ?? 0) + 1,
  },
  gaps: { facts: (x) => pick(x, ['from_asset', 'to_asset', 'duration_s']), same: alike('from_asset', 'to_asset'), more: (a, b) => a.duration_s >= b.duration_s + SAME_MOMENT_S },
  flash_frames: { facts: (x) => pick(x, ['asset', 'frames']), same: alike('asset'), more: (a, b) => a.frames < b.frames },
  // The same end of the same clip in the same shot of it, however long the piece is.
  shot_ends: {
    facts: (x) => ({ asset: x.asset, frames: x.frames, ends: x.detail.ends.map((e) => pick(e, ['edge', 'at_frame'])) }),
    same: (a, b) => a.asset === b.asset && a.ends.every((e) => b.ends.some((f) => e.edge === f.edge && e.at_frame === f.at_frame)),
    more: (a, b) => a.frames > b.frames,
  },
  camera_clash: { facts: (x) => ({ clips: x.clips.map((c) => pick(c, ['asset'])) }), same: (a, b) => [0, 1].every((i) => a.clips[i].asset === b.clips[i].asset) },
  weak_drop_pick: { facts: (x) => ({ ...pick(x, ['song', 'song_at_s']), shot: pick(x.shot, ['asset']) }), same: (a, b) => a.song === b.song && a.song_at_s === b.song_at_s && a.shot.asset === b.shot.asset },
  song_fade_cut: { facts: (x) => pick(x, ['from_song', 'to_song']), same: alike('from_song', 'to_song') },
  song_mid_phrase_cut: { facts: (x) => pick(x, ['song', 'edge', 'song_at_s']), same: all(alike('song', 'edge'), near('song_at_s', 0.25)) },
  clipped_before_payoff: { facts: (x) => pick(x, ['asset', 'fact_id', 'clipped_by_s']), same: alike('asset', 'fact_id'), more: (a, b) => a.clipped_by_s >= b.clipped_by_s + SAME_MOMENT_S },
  outside_group_face: { facts: (x) => pick(x, ['asset', 'source_at_s']), same: all(alike('asset'), near('source_at_s', 2)) },
  placeholder_done: { facts: (x) => pick(x, ['placeholder_kind', 'reason']), same: alike('placeholder_kind', 'reason') },
  unducked_music: {
    facts: (x) => ({ ...pick(x, ['song', 'overlap_s', 'music_db']), song_s: inSong(x) }),
    same: (a, b) => a.song === b.song && Math.abs(inSong(a) - inSong(b)) <= 0.5,
    more: (a, b) => a.overlap_s >= b.overlap_s + 0.5 || a.music_db >= b.music_db + 1,
  },
};

// What is kept of a finding to know it by later, and the name it goes by while it stands as it is.
export function factsOf(check, x) {
  if (!Object.hasOwn(CHECKS, check)) return null;
  return { scene: x.scene ?? x.scenes?.[0] ?? null, ...CHECKS[check].facts(x) };
}
export const markOf = (check, facts) => crypto.hash('sha256', JSON.stringify([check, facts]), 'hex').slice(0, 16);

// Whether a finding is still what was looked at when its facts were kept: the same one, in the same part, and
// not grown since. One that shrank is.
export function stillAs(check, x, facts) {
  const c = CHECKS[check];
  if (!c || (check !== 'duplicate_footage' && (x.scene ?? null) !== (facts.scene ?? null))) return false;
  return c.same(x, facts) && !c.more?.(x, facts);
}
