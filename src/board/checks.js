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
const NOT_CHECKS = new Set(['song_joins', 'findings', 'total_issues', 'clip_used_twice', 'meant_twice', 'pieces_not_known', 'plain_findings', 'fine']);
// { by: every finding by its check, ran: the checks that ran }. The findings list, and the checks the
// daemon keeps beside it (beats, gaps, flash frames); ran are those it counts.
export function checksIn(c) {
  const by = new Map();
  const add = (kind, x) => { if (!by.has(kind)) by.set(kind, []); by.get(kind).push(x); };
  for (const f of c?.findings ?? []) add(ALIAS[f.check] ?? f.check, f);
  for (const x of c?.beat_sync?.off_beat_cuts ?? []) add('off_beat_cuts', x);
  if (!by.has('gaps')) for (const x of c?.gaps ?? []) add('gaps', x);
  if (!by.has('flash_frames')) for (const x of c?.flash_frames ?? []) add('flash_frames', x);
  if (c?.counts && !('join_level_jump' in c.counts) && !by.has('loudness_jumps')) for (const x of c?.loudness_jumps ?? []) add('loudness_jumps', x);
  for (const list of by.values()) list.sort((a, b) => (placeOf(a) ?? 1e12) - (placeOf(b) ?? 1e12));
  const ran = new Set(Object.keys(c?.counts ?? {}).map((k) => ALIAS[k] ?? k).filter((k) => !NOT_CHECKS.has(k)));
  if ('join_level_jump' in (c?.counts ?? {})) ran.delete('loudness_jumps');
  for (const k of by.keys()) ran.add(k);
  return { by, ran: [...ran] };
}
