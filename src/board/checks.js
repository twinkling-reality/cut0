// What the checks' read (/api/board/continuity) says, as Review lists it: which checks ran, and every
// finding under its check, in the order of the film. Pure, and used on both sides: the daemon counts
// and gives out a check's findings by it (src/findings.mjs), and Review reads one by it.
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

// The part a finding is in, and its time in the film: null where its read says none.
export function partOf(x) {
  const p = x?.pin?.part;
  if (p) return { id: p.id ?? null, name: p.name ?? null };
  const r = x?.ranges?.[0] ?? x?.clips?.[0] ?? null;
  const id = x?.scene ?? x?.to_scene ?? r?.scene ?? null;
  const name = x?.scene_name ?? x?.to_scene_name ?? r?.scene_name ?? null;
  return id || name ? { id, name } : null;
}
export function placeOf(x) {
  return num(x?.pin?.film_s) ?? num(x?.at_s) ?? num(x?.film_at_s) ?? num(x?.film_in_s) ?? num(x?.ranges?.[0]?.film_in_s) ?? null;
}

// clip_used_twice is the same findings as duplicate_footage under another name, and so is
// loudness_jumps as join_level_jump when the daemon has that check; song_joins describes every music
// join and is not a check.
const ALIAS = { clip_used_twice: 'duplicate_footage' };
const MEASURE_TO_CHECK = {
  'footage.repeat': 'duplicate_footage',
  'clip.adjacent': 'adjacent_same_moment',
  'cut.beat': 'off_beat_cuts',
  'sound.level_jump': 'join_level_jump',
  'sound.duck': 'unducked_music',
  'music.phrase_cut': 'song_mid_phrase_cut',
  'music.fade_cut': 'song_fade_cut',
  'music.drop_energy': 'weak_drop_pick',
  'export.black': 'gaps',
  'shot.flash': 'flash_frames',
  'camera.clash': 'camera_clash',
  'word.cut': 'mid_word_cut',
  'payoff.clipped': 'clipped_before_payoff',
  'face.outside_group': 'outside_group_face',
  'placeholder.done': 'placeholder_done',
};
const NOT_CHECKS = new Set(['song_joins', 'findings', 'total_issues', 'clip_used_twice', 'meant_twice', 'pieces_not_known', 'plain_findings', 'fine']);
// { by: every finding by its check, ran: the checks that ran }. The findings list, and the checks the
// daemon keeps beside it (beats, gaps, flash frames); ran are those it counts.
export function checksIn(c) {
  const by = new Map();
  const measuredBy = new Map();
  const add = (map, kind, x) => { if (!map.has(kind)) map.set(kind, []); map.get(kind).push(x); };
  const ruleGated = Array.isArray(c?.measurements);
  for (const f of c?.findings ?? []) add(by, ALIAS[f.check] ?? f.check, f);
  if (ruleGated) {
    // Rule-gated continuity payload: only owner-rule findings go into `by`; neutral measurements go into `measuredBy`.
    for (const m of c.measurements) add(measuredBy, ALIAS[m.kind] ?? m.kind, m);
    if (!measuredBy.has('off_beat_cuts') && !by.has('off_beat_cuts')) {
      for (const x of c?.beat_sync?.off_beat_cuts ?? []) add(measuredBy, 'off_beat_cuts', x);
    }
  } else {
    // Legacy/pre-filtered payload with no separate `measurements` list.
    for (const x of c?.beat_sync?.off_beat_cuts ?? []) add(by, 'off_beat_cuts', x);
    if (!by.has('gaps')) for (const x of c?.gaps ?? []) add(by, 'gaps', x);
    if (!by.has('flash_frames')) for (const x of c?.flash_frames ?? []) add(by, 'flash_frames', x);
    if (c?.counts && !('join_level_jump' in c.counts) && !by.has('loudness_jumps')) for (const x of c?.loudness_jumps ?? []) add(by, 'loudness_jumps', x);
  }
  for (const list of by.values()) list.sort((a, b) => (placeOf(a) ?? 1e12) - (placeOf(b) ?? 1e12));
  for (const list of measuredBy.values()) list.sort((a, b) => (placeOf(a) ?? 1e12) - (placeOf(b) ?? 1e12));
  const ruledKinds = (c?.standing_rules ?? []).map((r) => MEASURE_TO_CHECK[r.measure]).filter(Boolean);
  const ran = ruleGated
    ? [...new Set([...by.keys(), ...ruledKinds, ...(c?.fine ?? []).map((f) => ALIAS[f.check] ?? f.check).filter(Boolean)])]
    : (() => {
        const set = new Set(Object.keys(c?.counts ?? {}).map((k) => ALIAS[k] ?? k).filter((k) => !NOT_CHECKS.has(k)));
        if ('join_level_jump' in (c?.counts ?? {})) set.delete('loudness_jumps');
        for (const k of by.keys()) set.add(k);
        return [...set];
      })();
  const measuredRan = [...measuredBy.keys()];
  return { by, ran, measuredBy, measuredRan };
}
