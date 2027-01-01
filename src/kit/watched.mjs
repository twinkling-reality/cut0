// `cut0 kit watched <dir> <list>...`: takes in, once, what agents wrote who watched the clips one after the other: that a clip was watched and
// how, what happens in it from which second to which, and in which clips nothing does. From then on those clips count as watched by an agent,
// and what it wrote is found (src/watched.mjs).
//
// How such a list looks says src/work-folders/watched-list.mjs.
//
// The list is what counts, also when it is handed over again (src/kit/facts-from-lists.mjs).
import path from 'node:path';
import { Said } from '../cli-said.mjs';
import { copyIndexOf } from '../copies.mjs';
import { looksLikeFile } from '../door-filter.mjs';
import { cutAt } from '../happenings/write.mjs';
import { overlaps } from '../holds.mjs';
import { MOMENT, SAID_OF_IT, WATCHED, howSaid, watchedByClip } from '../watched.mjs';
import { WATCHED_IS, readWatched } from '../work-folders/watched-list.mjs';
import { beforeLine, clipsOf, count, keepFacts, listsIn, needChat, num, refuseFaults, some } from './facts-from-lists.mjs';

const LABEL = 200; const HOW = 120; const LATE_S = 0.1;

// ---------- what is written ----------

// The facts of the lists, each with the list and the line it comes from: { facts, faults, unknown: [clip as it is written], twice, files }. A clip that
// was watched in several files is one: what happens in it stands at the file it was written of, and where that is none nothing happens in it. Of what
// the person holds back nothing is written down, and how much was watched of such a clip without it is not said.
function factsOf(lists, clips, how) {
  const facts = []; const faults = []; const unknown = []; const seen = new Map(); const of = new Map(); let twice = 0; let held = 0; const bad = (l, row, why) => faults.push({ list: l.name, line: row.line, why });
  for (const l of lists) for (const row of l.rows) {
    const id = clips.find(row); if (!id) { unknown.push(row.file ?? row.id); continue; } const a = clips.all.get(id); if (a.type !== 'video' && a.type !== 'image') { bad(l, row, 'it is no clip and no photo'); continue; }
    const long = a.type === 'video' ? Number(a.duration) || null : 0; const moment = row.start !== null; if (moment && a.type === 'image') { bad(l, row, 'it gives seconds of a photo'); continue; } if (moment && long && row.end > long + LATE_S) { bad(l, row, `it ends at ${row.end} s, and the clip is ${Math.round(long * 100) / 100} s long`); continue; }
    const hold = clips.holdOf(id); if (hold === true) { held += 1; continue; }
    const text = {}; const named = new Set(); let shape = null; for (const k of ['what', ...SAID_OF_IT]) if (row[k]) { const x = clips.linked(row[k]); text[k] = x.text; for (const i of x.ids) if (i !== id) named.add(i); if (looksLikeFile(x.text)) shape ??= k; } if (shape) { bad(l, row, `${shape} has a folder or a file in its words: name the clip by its id`); continue; }
    const clip = of.get(clips.one(id)) ?? { moments: [], nothing: [], held: [] }; of.set(clips.one(id), clip); if (moment && Array.isArray(hold) && overlaps(row.start, row.end, hold)) { held += 1; clip.held.push({ id, long, l, row, text, named: [] }); continue; } const key = moment ? `${id} ${row.start} ${row.end}` : `${id} nothing`; const was = seen.get(key);
    if (was) { if (JSON.stringify(was.text) === JSON.stringify(text)) twice += 1; else bad(l, row, `${moment ? 'the same seconds of this clip stand' : 'this clip stands'} in ${was.list === l.name ? '' : `${was.list}, `}line ${was.line} already, in other words`); continue; } seen.set(key, { list: l.name, line: row.line, text });
    const other = (moment ? clip.nothing : clip.moments).find((x) => x.id === id); if (other) { bad(l, row, `${moment ? 'something happens here' : 'nothing happens here'}, and in ${other.l.name}, line ${other.row.line}, ${moment ? 'nothing does' : 'something does'}`); continue; }
    (moment ? clip.moments : clip.nothing).push({ id, long, l, row, text, named: [...named] });
  }
  for (const { moments, nothing, held: shut } of of.values()) {
    const from = moments[0] ?? nothing[0] ?? shut[0]; if (!from) continue; const end = from.long ?? Math.max(...[...moments, ...shut].filter((m) => m.id === from.id).map((m) => m.row.end));
    facts.push({ l: from.l, line: from.row.line, fact: { asset: from.id, from_s: 0, to_s: end, kind: WATCHED, ...(!moments.length && !shut.length && from.text.what ? { label: cutAt(from.text.what, LABEL) } : {}), value: { ...(how ? { how } : {}), ...(shut.length ? {} : { moments: moments.length }) } } });
    for (const { id, long, l, row, text, named } of moments) facts.push({ l, line: row.line, fact: { asset: id, from_s: row.start, to_s: Math.min(row.end, long ?? row.end), kind: MOMENT, label: cutAt(text.what, LABEL), value: { ...(row.peak === null ? {} : { peak_s: row.peak }), ...(text.what.length > LABEL ? { what: text.what } : {}), ...(row.score === null ? {} : { score: row.score }), ...Object.fromEntries(SAID_OF_IT.filter((k) => text[k]).map((k) => [k, text[k]])), ...(named.length ? { with: named } : {}) } } });
  }
  return { facts, faults, unknown: [...new Set(unknown)], twice, held, files: new Set([...of.values()].flatMap((c) => [...c.moments, ...c.nothing].map((x) => x.id))).size };
}

// ---------- the command ----------

// lists: [the file of each]. how: how they were watched, in the words of who did. write: what hands it to cut0, (tool, args) => { status, out } or null.
export async function watchedIn(store, project, dir, { lists: files = [], how = null, keyDir = null, write = null } = {}) {
  const at = { keyDir, dir }; if (!files.length) return standing(store, project, dir);
  if (how !== null && (typeof how !== 'string' || !how.trim() || how.length > HOW || looksLikeFile(how))) throw new Said(`--how says in a few words how they were watched, like "stills, 1 to 10 a second, no sound": at most ${HOW} letters, and no file.`);
  needChat(at, write); const lists = listsIn(dir, files, { what: 'watched', of: 'what was watched', read: readWatched, is: WATCHED_IS });
  const clips = clipsOf(store, project); const { facts, faults: wrong, unknown, twice, held, files: seen } = factsOf(lists, clips, how?.trim() ?? null); const faults = [...lists.flatMap((l) => l.faults.map((x) => ({ list: l.name, ...x }))), ...wrong];
  refuseFaults(faults);
  if (!facts.length) throw new Said(`${unknown.length ? `cut0 has none of these clips in ${project}: ${some(unknown)}.` : held ? 'All of it is of what the person holds back.' : 'There is no line in it.'} Nothing was written.`);

  const kept = await keepFacts(store, project, { at, write, lists, facts, whole: (f) => f.kind === WATCHED, name: 'watched' });

  const watched = facts.filter((x) => x.fact.kind === WATCHED); const moments = facts.filter((x) => x.fact.kind === MOMENT); const nothing = watched.filter((x) => x.fact.value.moments === 0).length; const withOne = new Set(moments.map((x) => clips.one(x.fact.asset))).size; const left = [...new Set(lists.flatMap((l) => l.left))];
  const inLists = new Set(watched.map((x) => x.fact.asset)); const rest = unwatched(store, project, inLists); const tally = (k) => [...Map.groupBy(moments.filter((x) => x.fact.value[k] !== undefined), (x) => x.fact.value[k])].map(([v, l]) => [v, l.length]);
  const kinds = tally('kind').sort((a, b) => b[1] - a[1]); const scores = tally('score').sort((a, b) => b[0] - a[0]);
  return {
    project, lists: lists.length, watched: watched.length, moments: moments.length, nothing_happens: nothing, ...(how ? { how: how.trim() } : {}), ...(kinds.length ? { kinds: Object.fromEntries(kinds) } : {}), ...(scores.length ? { scores: Object.fromEntries(scores) } : {}), written: kept.written, changed: kept.changed, taken_back: kept.taken_back, there_before: kept.same,
    ...(unknown.length ? { unknown } : {}), ...(held ? { held_back: held } : {}), ...(left.length ? { columns_left_out: left } : {}), videos: rest.videos, not_watched: rest.left,
    line: [`${count(watched.length, 'clip')}${seen > watched.length ? `, in ${num(seen)} files,` : ''} ${watched.length === 1 ? 'counts' : 'count'} as watched by an agent${how ? ` (${how.trim()})` : ''}: ${count(moments.length, 'moment')}${moments.length ? ` in ${num(withOne)} of them` : ''}${nothing ? `, and in ${num(nothing)} nothing happens` : ''}.`,
      how ? null : 'How they were watched is not said. --how "stills, 4 a second, no sound" says it, and whoever reads the moments should know.',
      kinds.length || scores.length ? [kinds.length && `By kind: ${kinds.map(([k, n]) => `${k} ${num(n)}`).join(', ')}.`, scores.length && `By score: ${scores.map(([k, n]) => `${num(n)} with ${k}`).join(', ')}.`].filter(Boolean).join(' ') : null,
      beforeLine(kept, lists.length),
      unknown.length ? `cut0 has no such clip in ${project}, so ${count(unknown.length, 'name')} ${unknown.length === 1 ? 'was' : 'were'} left out: ${some(unknown)}.` : null, twice ? `${count(twice, 'line')} ${twice === 1 ? 'stands' : 'stand'} there twice and ${twice === 1 ? 'counts' : 'count'} once.` : null, held ? `${count(held, 'line')} ${held === 1 ? 'is' : 'are'} of what the person holds back, and ${held === 1 ? 'was' : 'were'} left out.` : null, left.length ? `Not read: the columns ${left.join(', ')}.` : null, leftLine(rest),
      `cut0 find looks in all of this from now on. The moments, the best first: cut0://turns/${project}?by=agent`].filter(Boolean).join('\n'),
  };
}

// Which videos no agent watched, also where another file of the same clip was. more: clips that count as watched although that is written only now.
function unwatched(store, project, more = new Set()) {
  const { canonicalOf } = copyIndexOf(store, project); const one = (id) => canonicalOf.get(id) ?? id; const seen = new Set([...watchedByClip(store, project).keys(), ...more].map(one)); const names = new Map();
  for (const r of store.db.prepare('SELECT asset, path, reference FROM asset_paths WHERE project = ? ORDER BY path').all(project)) if (!r.reference && !names.has(one(r.asset))) names.set(one(r.asset), path.basename(r.path));
  const videos = [...new Set(store.listAssets(project).filter((a) => a.type === 'video' && names.has(one(a.id)) && store.heldOf(a.id) !== true).map((a) => one(a.id)))]; return { videos: videos.length, left: videos.filter((id) => !seen.has(id)).map((id) => ({ asset: id, file: names.get(id) })).sort((a, b) => a.file.localeCompare(b.file, 'en', { numeric: true })) };
}
const leftLine = ({ videos, left }) => (!videos ? null : left.length ? `Of ${count(videos, 'video')} ${num(left.length)} ${left.length === 1 ? 'was' : 'were'} not watched by an agent: ${some(left.map((x) => x.file))}.` : `That is every one of the ${count(videos, 'video')}.`);

// Without a list: how far the watching is.
function standing(store, project, dir) {
  const all = watchedByClip(store, project); const rest = unwatched(store, project); const seen = rest.videos - rest.left.length; const how = howSaid(all.values()); const nothing = [...all.values()].filter((w) => w.moments === 0).length;
  return { project, watched: seen, nothing_happens: nothing, ...(how ? { how } : {}), videos: rest.videos, not_watched: rest.left, line: !all.size ? `No agent is said to have watched a clip of ${project}. What one wrote who did is taken in with: cut0 kit watched ${dir} <list>\n${WATCHED_IS}` : [`An agent watched ${num(seen)} of ${count(rest.videos, 'video')}${how ? ` (${how})` : ''}${nothing ? `, and in ${num(nothing)} nothing happens` : ''}.`, leftLine(rest), `The moments, the best first: cut0://turns/${project}?by=agent`].filter(Boolean).join('\n') };
}
