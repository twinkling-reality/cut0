// `cut0 kit keep-out <dir> [<list>...]`: takes in, once, what is to stay out of the film: clips and seconds of clips that are never to be used, and
// those the person is to be asked about first, each with the reason. From then on no search, no page of stills and no look gives the first, and
// whatever names one of the others says so (src/keep-out.mjs). It also says which of them the newest cut has, and without a list what stands on it.
//
// How such a list looks says src/work-folders/keep-out-list.mjs. A name without its ending counts for every file that has it in its own, as a photo and
// the film beside it have the same: what is to stay out is better taken too wide than missed, and the answer names each file it was taken for.
//
// The list is what counts, also when it is handed over again (src/kit/facts-from-lists.mjs).
import fs from 'node:fs';
import path from 'node:path';
import { Said } from '../cli-said.mjs';
import { createGraphDoor } from '../door-graph.mjs';
import { looksLikeFile } from '../door-filter.mjs';
import { cutAt } from '../happenings/write.mjs';
import { ASK, KEEP_OUT, NEVER, atSeconds, keepOutLine, keptOut, keptOutInFilm, tallyOf } from '../keep-out.mjs';
import { readSentFilmTimeline } from '../sent-films.mjs';
import { KEEP_OUT_IS, readKeepOut } from '../work-folders/keep-out-list.mjs';
import { beforeLine, clipsOf, count, keepFacts, listsIn, needChat, num, refuseFaults, some } from './facts-from-lists.mjs';

const LABEL = 200; const LATE_S = 0.1; const ROWS = 60;

// The facts of the lists: { facts, faults, unknown: [name], several: Map(name -> [file]), stricter: [file], short, held }. A clip in several files is one. Of what the person
// holds back whole nothing is written: no agent is told of it in any case.
function factsOf(lists, clips, nameOf) {
  const faults = []; const unknown = new Set(); const several = new Map(); const stricter = new Set(); const by = new Map(); let held = 0; const bad = (l, row, why) => faults.push({ list: l.name, line: row.line, why });
  for (const l of lists) for (const row of l.rows) {
    const id = clips.find({ id: /^a[0-9a-f]{5,16}$/i.test(row.clip) ? row.clip.toLowerCase() : null }); const hits = id ? new Map([[id, null]]) : clips.having(row.clip); if (!hits.size) { unknown.add(row.clip); continue; }
    const mine = new Map(); for (const k of hits.keys()) { const one = clips.one(k); if (!mine.has(one)) mine.set(one, clips.all.has(one) ? one : k); } if (mine.size > 1) several.set(row.clip, [...mine.values()].map(nameOf));
    const why = row.why ? clips.linked(row.why).text : null; if (why && looksLikeFile(why)) { bad(l, row, 'why has a folder or a file in its words: name the clip by its id'); continue; }
    const long = (k) => { const a = clips.all.get(k); return a.type === 'image' ? null : Number(a.duration) || null; }; const fits = [...mine].filter(([, k]) => row.from === null || long(k) === null || row.from < long(k) - 1e-6);
    if (!fits.length) { bad(l, row, `it begins at ${row.from} s, and ${mine.size === 1 ? `the clip is ${Math.round(long([...mine.values()][0]) * 100) / 100} s long` : 'every clip of this name is shorter'}`); continue; }
    for (const [one, k] of fits) {
      if (clips.holdOf(k) === true) { held += 1; continue; } const end = long(k); const whole = end === null || (row.from === null) || (row.from <= 0 && (row.to === null || row.to >= end - LATE_S)); const from = whole ? 0 : row.from; const to = whole ? end ?? 0 : Math.min(row.to ?? end, end);
      const key = `${one} ${from} ${to}`; const was = by.get(key); const x = { l, line: row.line, limit: row.limit, fact: { asset: k, from_s: from, to_s: to, kind: KEEP_OUT, ...(why ? { label: cutAt(why, LABEL) } : {}), value: { limit: row.limit, ...(whole ? { whole: true } : {}), ...(why && why.length > LABEL ? { why } : {}) } } };
      if (was && was.limit !== x.limit) stricter.add(nameOf(k)); if (!was || (was.limit === ASK && x.limit === NEVER)) by.set(key, x);
    }
  }
  return { facts: [...by.values()], faults, unknown: [...unknown], several, stricter: [...stricter], held };
}

// What a clip is called in the folder of the film: the name of its first file there.
function namesIn(store, project, root) {
  const names = new Map(); for (const { asset, path: p } of store.db.prepare('SELECT asset, path FROM asset_paths WHERE project = ? ORDER BY path').all(project)) { const here = path.isAbsolute(p) && !path.relative(root, p).startsWith('..'); if (!names.has(asset) || (here && !names.get(asset).here)) names.set(asset, { here, name: path.basename(p) }); }
  return (id) => names.get(id)?.name ?? id;
}
const words = ({ clips: n, in_part: p }) => (n && p ? `${num(n)}, and some seconds of ${num(p)} more` : n ? num(n) : p ? `some seconds of ${num(p)}` : 'none');
const countLine = (list) => { const [never, ask] = [tallyOf(list, NEVER), tallyOf(list, ASK)]; return { never, ask_first: ask, line: `${count(list.length, 'clip')} ${list.length === 1 ? 'is' : 'are'} on the list of what stays out. Never to be used: ${words(never)}. Only once the person was asked: ${words(ask)}.` }; };

// Which of them the newest cut has, in words, or null where there is no cut of whose clips cut0 knows.
function inNewestCut(store, project, root, name) {
  let tl; try { tl = readSentFilmTimeline(store, project, { root, lists: true }); } catch { return null; } if (!tl?.shots?.some((s) => s.asset)) return null;
  const found = keptOutInFilm(store, project, tl, createGraphDoor({ store }).reader()); const cut = tl.name ?? 'the newest cut'; const unread = tl.shots.filter((s) => s.kind === 'pic' && !s.asset).length;
  return { cut, found, line: `${found.length ? `${cut} has of these: ${keepOutLine(found, { name: (x) => name(x.clip), most: ROWS })}` : `${cut} has none of them.`}${unread ? ` Of ${count(unread, 'shot')} in it cut0 knows no clip, so nothing is said of ${unread === 1 ? 'that one' : 'those'}.` : ''}` };
}

// lists: [the file of each]. write: what hands it to cut0, (tool, args) => { status, out } or null.
export async function keepOutIn(store, project, dir, { lists: files = [], keyDir = null, write = null } = {}) {
  const at = { keyDir, dir }; const root = fs.realpathSync(path.resolve(dir)); const name = namesIn(store, project, root); if (!files.length) return standing(store, project, dir, root, name);
  needChat(at, write); const lists = listsIn(dir, files, { what: 'keep-out', of: 'what is to stay out of the film', read: readKeepOut, is: KEEP_OUT_IS }); const clips = clipsOf(store, project); const { facts, faults, unknown, several, stricter, held } = factsOf(lists, clips, name);
  refuseFaults([...lists.flatMap((l) => l.faults.map((x) => ({ list: l.name, ...x }))), ...faults]); if (!facts.length) throw new Said(`${unknown.length ? `cut0 has none of these clips in ${project}: ${some(unknown)}.` : held ? 'The person holds back all of it already, and no agent is given any of it.' : 'There is no line in it.'} Nothing was written.`);
  const kept = await keepFacts(store, project, { at, write, lists, facts, whole: () => false, name: 'keep-out' }); const list = keptOut(store, project).clips; const { never, ask_first, line } = countLine(list); const cut = inNewestCut(store, project, root, name); const left = [...new Set(lists.flatMap((l) => l.left))]; const bare = list.filter((x) => x.limits.some((l) => !l.why)).length;
  return {
    project, lists: lists.length, clips: list.length, never, ask_first, written: kept.written, changed: kept.changed, taken_back: kept.taken_back, there_before: kept.same, ...(unknown.length ? { unknown } : {}), ...(several.size ? { several: Object.fromEntries(several) } : {}), ...(stricter.length ? { on_it_twice: stricter } : {}),
    ...(held ? { held_back: held } : {}), ...(left.length ? { columns_left_out: left } : {}), ...(cut ? { newest_cut: cut.cut, in_it: cut.found } : {}),
    line: [line, beforeLine(kept, lists.length),
      unknown.length ? `No clip of ${project} has ${unknown.length === 1 ? 'this name' : 'these names'}, so nothing keeps ${unknown.length === 1 ? 'it' : 'them'} out: ${some(unknown)}. Hand the list over again once the footage is there.` : null,
      several.size ? `More than one clip has ${several.size === 1 ? 'this name, and it counts' : 'these names, and they count'} for all of them: ${some([...several].map(([k, l]) => `${k} (${some(l, 4)})`))}. To mean one alone, give its whole name or its id.` : null,
      stricter.length ? `On it as never and as ask first, so never counts: ${some(stricter)}.` : null, bare ? `No reason is given for ${num(bare)} of them. Whoever meets ${bare === 1 ? 'it' : 'one of these'} is told the limit alone.` : null, held ? `${count(held, 'clip')} of it the person holds back already, and nothing was written of ${held === 1 ? 'that one' : 'those'}.` : null, left.length ? `Not read: the columns ${left.join(', ')}.` : null,
      cut?.line, `No search, page of stills or look gives an agent what is never to be used from now on, and no shot is laid of it. An answer that names one of the others says to ask first. What stands on the list: cut0 kit keep-out ${dir}`].filter(Boolean).join('\n'),
  };
}

// Without a list: what stands on it.
function standing(store, project, dir, root, name) {
  const list = keptOut(store, project).clips; if (!list.length) return { project, clips: 0, line: `Nothing is on the list of what stays out of ${project}. It is taken in with: cut0 kit keep-out ${dir} <list>\n${KEEP_OUT_IS}` }; const { never, ask_first, line } = countLine(list); const cut = inNewestCut(store, project, root, name);
  const rows = [NEVER, ASK].flatMap((limit) => list.flatMap((x) => x.limits.filter((l) => l.limit === limit).map((l) => ({ clip: x.clip, file: name(x.clip), limit, ...(l.whole ? {} : { in_s: l.in_s, out_s: l.out_s }), ...(l.why ? { why: l.why } : {}) })))).sort((a, b) => (a.limit === b.limit ? a.file.localeCompare(b.file, 'en', { numeric: true }) || (a.in_s ?? 0) - (b.in_s ?? 0) : a.limit === NEVER ? -1 : 1));
  return { project, clips: list.length, never, ask_first, list: rows, ...(cut ? { newest_cut: cut.cut, in_it: cut.found } : {}), line: [line, cut?.line, ...rows.slice(0, ROWS).map((r) => `${r.limit}\t${r.file}${r.in_s === undefined ? '' : atSeconds({ ...r, whole: false })}\t${r.why ?? ''}`.trimEnd()), rows.length > ROWS ? `and ${num(rows.length - ROWS)} more: --json has all of them` : null].filter(Boolean).join('\n') };
}
