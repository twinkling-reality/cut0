// The moments the person liked and those they turned down, held against every version: which seconds of which
// clip each version shows, so that one that went away, or came back after a no, is seen without anybody
// remembering it. The words come from lists an agent keeps beside the versions (work-folders/moment-lists.mjs).
//
//   GET /api/board/marks?project=<id>    the owner's read (docs/reference/http-api.md)
//   POST /api/owner/begin  {"op": "marks_keep", "project", "way": "liked"|"turned-down", "moments"?: [ids], "keep"?: bool}
//
// Until the owner makes them theirs with that press they are words an agent wrote down: no agent reads them, no
// rule is made of them. From then on a liked moment is a shot the owner keeps (keeps.mjs shot.kept, with how
// much of it has to stand), and one turned down is a record of their own here, an event of the kind "connector"
// with the source "marks", which a cut0 from before this one reads past. What a version does to them is told to
// the agent that saved it, in one line for each way (agent-loop/faults.mjs).
//
// A moment stands in a version that shows at least half of it, or half a second, whichever is less, in one
// shot or in shots that go on without a break; a rendered piece counts by the shots inside it, a slowed shot
// by the seconds of its clip.
//
// The line the versions stand on is the whole film, time after time: each whole film a followed folder holds,
// then the film as it stood when each later version of a part was saved; the same from the first version on
// where the folder holds no whole film (version-shots.mjs filmsOf, filmAt). A moment counts against a version
// only when it was said before that version was made, by the minute: for one made before, and for films that
// were saved in one go, whose time is that of a copy and not of the cut, it is only said.
//
// What a film that had one put in its place in the next one is told from the two versions of the part it stood in
// (instead.mjs).
import crypto from 'node:crypto';
import { Refusal, checkProjectId, requestMeta, unknownFields } from './refusal.mjs';
import { copyIndexOf } from './copies.mjs';
import { insteadOf, keptShots } from './instead.mjs';
import { keepsOf } from './keeps.mjs';
import { keptEvents } from './newest.mjs';
import { round6 } from './records.mjs';
import { saidWhen, versionShotsOf } from './version-shots.mjs';
import { saysVersion } from './work-folders/edit-names.mjs';
import { WAYS, wordsOfBoth } from './work-folders/moment-lists.mjs';

export const OUT = 'marks';
const HALF_S = 0.5;
// Two shots of a clip that are no further apart than this go on from one another.
const ON_S = 0.05;
const MOST_AT_ONCE = 500;
// How much of a file's name is enough to tell it by its start.
const START = 6;
const MINUTE = 60000;
// How many moments one line to an agent names.
const MOST_SAID = 12;
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const r2 = (x) => Math.round(x * 100) / 100;
const round3 = (x) => Math.round(x * 1000) / 1000;
// How much of a moment has to stand in a version, in seconds of its clip.
export const enoughOf = (m) => round6(Math.min((m.to_s - m.from_s) / 2, HALF_S));
const momentId = (clip, m) => `mo${crypto.createHash('sha256').update(`${clip ?? m.media}\0${round3(m.in)}\0${round3(m.out)}`).digest('hex').slice(0, 12)}`;
const baseOf = (media) => String(media ?? '').split('/').at(-1).toLowerCase().normalize('NFC').replace(/\.[^.]+$/, '');
const outs = keptEvents('the moments the owner turned down', `SELECT id, time, json_extract(payload, '$.out') AS out, json_extract(payload, '$.keep') AS keep FROM events
  WHERE id > ? AND project = ? AND kind = 'connector' AND json_extract(payload, '$.source') = '${OUT}' ORDER BY id`);

// Where a moment ({ clip, from_s, to_s }) stands in what a version shows (version-shots.mjs shownBy): { shot,
// at_s } at its first frame there, or null. same(asset): whether a shot's clip is the moment's.
export function standsIn(shown, m, same = (a) => a === m.clip) {
  const enough = enoughOf(m) - 1e-6;
  for (const list of [shown.shots, ...shown.pieces.map((p) => p.shots ?? [])]) {
    let run = null;
    for (const s of [...list, null]) {
      const of = s && same(s.asset) && typeof s.in === 'number' && typeof s.out === 'number';
      if (of && run && Math.abs(s.in - run.out) <= ON_S) { run.out = s.out; run.of.push(s); continue; }
      if (run && Math.min(run.out, m.to_s) - Math.max(run.in, m.from_s) >= enough) {
        const first = run.of.find((x) => x.out > m.from_s) ?? run.of[0];
        const part = (Math.max(m.from_s, first.in) - first.in) / Math.max(first.out - first.in, 1e-9);
        const at = typeof first.at === 'number' && typeof first.end === 'number' ? Math.max(0, first.at + part * (first.end - first.at)) : null;
        const over = list === shown.shots ? first : at === null ? null : shown.shots.findLast((x) => typeof x.at === 'number' && x.at <= at + 1e-6);
        return { shot: over?.shot ?? null, at_s: at === null ? null : round3(at) };
      }
      run = of ? { in: s.in, out: s.out, of: [s] } : null;
    }
  }
  return null;
}

// Whole films in the order they were made: [{ name, made }] as given, each with `copied` when another one was saved
// within a minute of it. Those stand by their names, as the copy has no time of its own for each.
export function inOrder(films) {
  const runs = [];
  for (const f of [...films].sort((a, b) => a.made - b.made)) { const run = runs.at(-1); if (run && f.made - run.at(-1).made < MINUTE) run.push(f); else runs.push([f]); }
  return runs.flatMap((run) => run.sort((a, b) => String(a.name).localeCompare(String(b.name), 'en', { numeric: true, sensitivity: 'base' })).map((f) => ({ ...f, copied: run.length > 1 })));
}

// Said in the same minute a film was saved, a moment may have been said of that very film.
const after = (p, m) => Math.floor(p.at / MINUTE) > Math.floor(m.seen / MINUTE);

// The two whole films a moment is shown in and gone from: { had, next, films }, or null. Of one that was turned down
// the last that had it and the one after it; of one that was liked the last time a film made after that lost it.
// films: all that had it. points: as for alongTheLine.
export function lastGone(way, m, points) {
  const whole = points.filter((p) => p.film);
  const has = (p) => p.has.has(m.id);
  const lost = (p, i) => i > 0 && has(whole[i - 1]) && !has(p) && (way !== 'liked' || (!p.copied && after(p, m)));
  const at = whole.findLastIndex(lost);
  if (at < 0 || (way !== 'liked' && whole.slice(at).some(has))) return null;
  return { had: whole[at - 1], next: whole[at], films: whole.filter(has) };
}

// What became of the moments of one way along the line. points: [{ id, label, at (ms), film, copied, has: Map(moment
// id -> where), unsure: Set of those nobody can tell there }], in the order made. moments: [{ id, seen (ms) }].
// Gives { versions, held_since, held, said }.
export function alongTheLine(way, moments, points) {
  const liked = way === 'liked';
  const had = new Set();
  let was = new Set();
  const versions = points.map((p) => {
    const wrong = moments.filter((m) => !p.unsure?.has(m.id) && (liked ? had.has(m.id) && !p.has.has(m.id) : p.has.has(m.id)));
    const counts = p.copied ? [] : wrong.filter((m) => after(p, m)).map((m) => m.id);
    const out = {
      id: p.id, label: p.label, at: new Date(p.at).toISOString(), film: p.film,
      broke: counts.filter((id) => !was.has(id)), still: counts, early: wrong.filter((m) => !counts.includes(m.id)).map((m) => m.id), before: moments.every((m) => !after(p, m)),
    };
    for (const m of moments) if (p.has.has(m.id)) had.add(m.id);
    was = new Set(counts);
    return out;
  });
  const last = versions.findLastIndex((v) => v.still.length || v.early.length);
  const since = versions.slice(last + 1);
  const run = points.slice(last + 1);
  const right = (m, some) => some.every((p) => p.unsure?.has(m.id) || p.has.has(m.id) === liked);
  // said: how many are right in every version made after the list had them.
  return { versions, held_since: since[0]?.id ?? null, held: since.length ? moments.filter((m) => right(m, run)).length : 0, said: moments.filter((m) => right(m, points.filter((p) => after(p, m)))).length };
}

// A part and its version in one name: "Day A v3". A version called in words is set off from its part, so that the
// two do not run into one another: "Day A, Slower crossing".
const nameOf = (part, version) => `${part}${saysVersion(version) || /^(?:\d\S*|\p{L})$/u.test(version) ? '' : ','} ${version}`;

// The names the line gives its versions: "The film v3" is v3, where all of them are called so and each once.
function namesOf(versions) {
  const short = versions.map((v) => /^(.*?\s)?(v\d[\p{L}\p{N}.]*)$/iu.exec(v.label ?? ''));
  const alone = short.every(Boolean) && new Set(short.map((m) => m[2])).size === short.length && new Set(short.map((m) => m[1])).size === 1;
  return new Map(versions.map((v, i) => [v, alone ? short[i][2] : v.label]));
}

// What the line says in words: at rest, and while one of its versions is asked about. list: what alongTheLine
// gives, with way and moments. A loss is named with the version it came back in, and never hidden behind "since":
// that word needs two versions after the one it names.
export function lineAt({ way, versions }, i) {
  const liked = way === 'liked';
  const v = versions[i];
  const was = versions[i - 1];
  const names = namesOf(versions);
  const name = names.get(v);
  const fresh = v.early.filter((id) => !was?.early.includes(id));
  const ids = v.broke.length ? v.broke : fresh;
  if (!ids.length) return null;
  if (!v.broke.length) return liked ? `${name} does not have ${v.early.length} of them` : `${name} shows ${v.early.length} of them`;
  // One that was gone before the list said it, and that this version did not bring back.
  const not = v.broke.every((id) => was?.early.includes(id));
  const back = versions.slice(i + 1).find((x) => !x.still.some((id) => ids.includes(id)));
  const last = versions.at(-1);
  const open = ids.filter((id) => last.still.includes(id)).length;
  const end = back ? `, ${liked ? 'back' : 'gone again'} in ${names.get(back)}` : last !== v ? `, ${open < ids.length ? `${open} ` : ''}still ${liked ? 'gone' : 'there'} in ${names.get(last)}` : '';
  return `${name} ${not ? `${liked ? 'is still without' : 'still shows'} ${ids.length} of them` : liked ? `lost ${ids.length}` : `shows ${ids.length} of them`}${end}`;
}
export function lineOver(list) {
  const { way, versions, held_since, held, said } = list;
  // One whose clip nobody can tell is left out of what is counted.
  const moments = list.moments.filter((m) => m.known !== false);
  if (!versions.length || !moments.length) return null;
  const liked = way === 'liked';
  const n = moments.length;
  const last = versions.at(-1);
  const names = namesOf(versions);
  const newest = names.get(last);
  // What is still wrong comes before what was put right.
  const lost = versions.findLastIndex((v) => (last.still.length ? v.broke.some((id) => last.still.includes(id)) : v.broke.length));
  const since = versions.findIndex((v) => v.id === held_since);
  if (lost >= 0 && (since < 0 || versions.length - 1 - since < 2)) return lineAt(list, lost);
  // The newest has something else than was said later, which is nobody's loss.
  if (last.early.length) return liked ? `${newest} does not have ${last.early.length} of them` : `${newest} shows ${last.early.length} of them`;
  const what = versions.some((v) => v.film) ? 'film' : 'version';
  // Before any version was made after the list, only of the newest.
  const where = lost >= 0 ? ` ${what} since ${names.get(versions[since])}` : last.before ? null : ` ${what} since you said it`;
  const k = lost >= 0 ? held : last.before ? moments.filter((m) => !!m.now === liked).length : said;
  if (liked) return `${k < n ? `${k} of ${n}` : n === 1 ? 'It is' : `All ${n}`} in ${where ? `every${where}` : newest}`;
  return `${n === 1 ? (where ? 'In no' : 'Not in') : where ? `None of the ${n} in any` : `None of the ${n} in`}${where ?? ` ${newest}`}`;
}

const memo = new WeakMap();
// The one reader of a store: the owner's page, the owner's press and the agents' line share it.
export function marksOf(store) {
  let m = memo.get(store);
  if (!m) { m = createMarks({ store }); memo.set(store, m); }
  return m;
}

function createMarks({ store }) {
  const plays = versionShotsOf(store);
  const keeps = keepsOf(store);
  let followed = null;
  const canonOf = (project) => { const of = copyIndexOf(store, project).canonicalOf; return (a) => of.get(a) ?? a; };
  const standing = new Map();

  // ---------- what the lists say ----------

  function momentsOf(project) {
    const canon = canonOf(project);
    const out = new Map();
    for (const r of followed?.story.moments(project) ?? []) {
      const of = plays.clipMatch(project, r.media);
      // A name cut short that fits several clips: as the shots of a version file are told (version-shots.mjs).
      const clip = of.asset ?? (of.more ? plays.clipInLists({ project, folder: r.folder, shots: [r] }, 0) : null);
      const id = momentId(clip && canon(clip), r);
      const had = out.get(id);
      if (!had || (had.way !== r.way && r.seen > had.seen)) out.set(id, { id, way: r.way, clip, media: r.media, from_s: r.in, to_s: r.out, words: r.words, quoted: r.quoted, seen: r.seen });
      else if (had.way === r.way) Object.assign(had, { seen: Math.min(had.seen, r.seen) }, wordsOfBoth(had, r));
    }
    return [...out.values()];
  }
  const same = (canon, a, b) => !!a && !!b && canon(a.asset ?? a.clip) === canon(b.clip) && Math.abs((a.in_s ?? a.from_s) - b.from_s) < 0.005 && Math.abs((a.out_s ?? a.to_s) - b.to_s) < 0.005;
  // The moments the owner made theirs as turned down, as they stand now: [{ event, time, asset, in_s, out_s }].
  function outOf(project) {
    const of = new Map();
    for (const e of outs(store, project)) {
      for (const x of JSON.parse(e.out ?? '[]')) {
        const k = `${x.asset}\0${x.in_s}\0${x.out_s}`;
        if (e.keep) of.set(k, { event: e.id, time: e.time, ...x }); else of.delete(k);
      }
    }
    return [...of.values()];
  }

  // ---------- which versions show them ----------

  // Two names of one piece: the same without folder and ending, or one the start of the other.
  const alike = (a, b) => a === b || [[a, b], [b, a]].some(([x, y]) => x.length >= START && y.startsWith(x));
  // A version's moments: Map(id -> { shot, at_s }), kept while it plays the same and the moments are the same. One
  // whose clip cut0 cannot tell has the names it was found under as well: { by: [[name, clip or null]] }.
  function foundIn(project, branch, moments, key, v) {
    const shown = plays.shownBy(branch);
    if (!shown) return new Map();
    const hit = standing.get(branch);
    if (hit && hit.shown === shown && hit.key === key) return hit.found;
    const canon = canonOf(project);
    // The shots by the name the file gives them.
    const called = (v ? plays.matched(v) : []).filter((s) => s.media && typeof s.in === 'number').map((s) => ({ shot: null, asset: baseOf(s.media), clip: s.asset ?? null, in: s.in, out: s.out, at: null, end: null }));
    const open = called.filter((s) => !s.clip);
    const found = new Map();
    for (const m of moments) {
      const clip = m.clip && canon(m.clip);
      const name = baseOf(m.media);
      const at = clip ? standsIn(shown, m, (a) => !!a && canon(a) === clip) ?? standsIn({ shots: open, pieces: [] }, m, (a) => alike(a, name)) : null;
      if (at) found.set(m.id, at);
      if (clip) continue;
      const exact = called.filter((s) => s.asset === name);
      const by = [...new Map((exact.length ? exact : called.filter((s) => alike(s.asset, name))).map((s) => [s.asset, s.clip]))];
      const one = by.length === 1 ? standsIn({ shots: called, pieces: [] }, m, (a) => a === by[0][0]) : null;
      if (by.length) found.set(m.id, { ...one, by, found: !!one });
    }
    standing.set(branch, { shown, key, found });
    return found;
  }

  // The line the versions stand on: [{ id, label, at, film, parts: Map(part -> version) }], in the order made.
  function lineOf(project) {
    const { films } = plays.filmsOf(project);
    const most = Math.max(0, ...films.map((f) => f.parts.size));
    const files = plays.versions;
    const whole = inOrder(films.filter((f) => f.parts.size * 2 >= most));
    const out = whole.map((f) => ({ id: f.id, label: f.name, at: f.made, film: true, copied: f.copied, parts: new Map([...f.parts].map(([part, id]) => [part, files.get(id)?.branch]).filter(([, branch]) => branch)) }));
    const since = Math.max(-Infinity, ...whole.map((f) => f.made));
    const after = [...files.values()].filter((v) => v.project === project && v.branch).map((v) => ({ v, at: plays.savedOf(v.branch) })).filter((x) => x.at !== null && x.at > since).sort((a, b) => a.at - b.at);
    for (const { v, at } of after) {
      const { parts } = plays.filmAt(project, { at });
      // One that is in no film (a try, one that was replaced) changes nothing on the line.
      if (parts.get(v.scene)?.branch !== v.branch) continue;
      out.push({ id: v.branch, label: nameOf(v.scene_name ?? v.part, v.version), at, film: false, parts: new Map([...parts].map(([part, x]) => [part, x.branch])) });
    }
    return out;
  }

  // ---------- what stands there instead ----------

  // A version's shots in their order, as far as they are seen, each by the clip cut0 tells or the name the file gives.
  function shotsOf(branch, v, canon) {
    const seen = new Map(plays.shownBy(branch)?.shots.map((s) => [s.shot, s]));
    return plays.matched(v).map((s, i) => ({ clip: s.asset ? canon(s.asset) : null, media: s.media, what: s.what, in: seen.get(i + 1)?.in ?? s.in, out: seen.get(i + 1)?.out ?? s.out }));
  }
  // For each moment of a list that a film had and the next one has not: { had, next, films, left, right, join,
  // untold } (instead.mjs), the films by their names. shows(branch): what foundIn gives.
  function insteads(way, moments, points, { files, canon, shows }) {
    const shots = new Map();
    const pairs = new Map();
    const once = (map, key, make) => { if (!map.has(key)) map.set(key, make()); return map.get(key); };
    const shotsIn = (branch) => once(shots, branch, () => shotsOf(branch, files.get(branch), canon));
    const said = (p) => ({ id: p.id, label: p.label });
    const out = new Map();
    for (const m of moments) {
      const gone = m.known && m.clip ? lastGone(way, m, points) : null;
      if (!gone) continue;
      const { had, next, films } = gone;
      const at = { clip: canon(m.clip), from_s: m.from_s, to_s: m.to_s };
      const all = [...had.parts].filter(([, branch]) => { const x = shows(branch).get(m.id); return x && x.found !== false; });
      const [part, was] = all[0] ?? [];
      const is = next.parts.get(part);
      const alone = { left: [{ clip: at.clip, from_s: at.from_s, to_s: at.to_s }], right: null, join: null };
      const others = moments.filter((x) => x !== m && x.clip && had.has.has(x.id) && !next.has.has(x.id)).map((x) => ({ clip: canon(x.clip), from_s: x.from_s, to_s: x.to_s }));
      const told = next.unsure?.has(m.id) ? { ...alone, untold: 'clip' } : all.length > 1 ? { ...alone, untold: 'twice' } : !is || !was ? { ...alone, untold: 'anew' }
        : insteadOf(shotsIn(was), shotsIn(is), at, { enough: enoughOf(m), others, kept: once(pairs, `${was} ${is}`, () => keptShots(shotsIn(was), shotsIn(is))) });
      out.set(m.id, { had: said(had), next: said(next), films: films.map(said), ...told, ...(told.left.length ? {} : { left: alone.left }) });
    }
    return out;
  }

  // ---------- the owner's read ----------

  let last = new Map();
  const turnOf = (project) => `${store.head().hash}\0${followed?.story.version() ?? 0}\0${project}`;
  function read(project) {
    const turn = turnOf(project);
    if (last.get(project)?.turn !== turn) last.set(project, { turn, says: readNow(project) });
    return last.get(project).says;
  }
  function readNow(project) {
    const all = momentsOf(project);
    if (!all.length) return { project, lists: [] };
    const key = JSON.stringify(all.map((m) => m.id));
    const files = new Map([...plays.versions.values()].filter((v) => v.project === project && v.branch).map((v) => [v.branch, v]));
    const pieces = new Map();
    const points = lineOf(project).map((p) => {
      const has = new Map();
      const names = new Map();
      for (const [part, branch] of p.parts) {
        for (const [id, { by, found = true, ...at }] of foundIn(project, branch, all, key, files.get(branch))) {
          if (found && !has.has(id)) has.set(id, { version: branch, scene: part, ...at });
          if (by) names.set(id, new Map([...(names.get(id) ?? []), ...by]));
        }
      }
      // A short name that several pieces of one film begin with says nothing there.
      const unsure = new Set([...names].filter(([, of]) => of.size > 1).map(([id]) => id));
      for (const id of unsure) has.delete(id);
      for (const [id, of] of names) if (has.has(id)) pieces.set(id, new Set([...(pieces.get(id) ?? []), ...of.values()]));
      return { ...p, has, unsure };
    });
    // The clip of one that was only told by its name in the films, where it is one clip; known: whether cut0 can tell it.
    for (const m of all) {
      const of = pieces.get(m.id);
      m.known = !!m.clip || !!of;
      m.clip ??= of?.size === 1 ? [...of][0] : null;
    }
    const canon = canonOf(project);
    const kept = keeps.standing(project).filter((c) => c.measure === 'shot.kept' && c.asset);
    const gone = outOf(project);
    const lists = WAYS.map((way) => {
      const of = all.filter((m) => m.way === way);
      if (!of.length) return null;
      const { versions, held_since, held, said } = alongTheLine(way, of.filter((m) => m.known), points);
      const newest = points.at(-1);
      const instead = insteads(way, of, points, { files, canon, shows: (branch) => foundIn(project, branch, all, key, files.get(branch)) });
      const moments = of.map((m) => {
        const now = newest?.has.get(m.id) ?? null;
        const saw = way === 'liked' ? null : points.findLast((p) => p.at <= m.seen && p.has.has(m.id)) ?? null;
        return {
          id: m.id, clip: m.clip, known: m.known, media: m.media, from_s: m.from_s, to_s: m.to_s, words: m.words, quoted: m.quoted, seen: new Date(m.seen).toISOString(),
          kept: (way === 'liked' ? kept : gone).some((c) => same(canon, c, m)),
          now: now ? { version: now.version, part: store.sceneRow(project, now.scene)?.name ?? null, at_s: now.at_s, shot: now.shot } : null,
          ...(way === 'liked' ? {} : { saw: saw ? { version: saw.id, label: saw.label } : null }),
          instead: instead.get(m.id) ?? null,
        };
      });
      const list = { way, kept: moments.filter((m) => m.kept).length, moments, versions, held_since, held, pending: 0 };
      return { ...list, line: lineOver({ ...list, said }), versions: versions.map((v, i) => ({ ...v, line: lineAt(list, i) })) };
    }).filter(Boolean);
    return { project, lists };
  }
  function route(p, query) {
    if (p !== '/api/board/marks') return undefined;
    const bad = [...query.keys()].find((k) => k !== 'project');
    if (bad) throw new Refusal({ field: bad, fix: `unknown query parameter ${JSON.stringify(bad)} on marks: give project.` });
    const project = query.get('project');
    checkProjectId(project, 'project');
    store.needProject(project);
    return read(project);
  }

  // ---------- the owner's press ----------

  store.ownerOp('marks_keep', (input, request) => {
    const bad = unknownFields(input ?? {}, ['op', 'project', 'way', 'moments', 'keep'], { what: 'marks_keep' });
    if (bad.length) throw new Refusal(bad);
    const { project, way, moments, keep = true } = input ?? {};
    checkProjectId(project, 'project');
    store.needProject(project);
    if (!WAYS.includes(way)) throw new Refusal({ field: 'way', fix: `way is ${WAYS.join(' or ')}.` });
    if (typeof keep !== 'boolean') throw new Refusal({ field: 'keep', fix: 'keep is true, or false to let go of them.' });
    const all = read(project).lists.find((l) => l.way === way)?.moments ?? [];
    if (moments !== undefined && (!Array.isArray(moments) || !moments.length || moments.length > MOST_AT_ONCE)) throw new Refusal({ field: 'moments', fix: `moments lists 1 to ${MOST_AT_ONCE} moments by their ids; leave it out for all of them.` });
    const asked = moments === undefined ? all : moments.map((id, i) => {
      const m = all.find((x) => x.id === id);
      if (!m) throw new Refusal({ field: `moments[${i}]`, fix: `${JSON.stringify(id)} is no moment of this list now: read it again.` });
      if (!m.clip && keep) throw new Refusal({ field: `moments[${i}]`, fix: 'cut0 does not have the clip of this moment, so it cannot watch over it: add the clip to the project first.' });
      return m;
    });
    const of = asked.filter((m) => m.clip && m.kept !== keep).slice(0, MOST_AT_ONCE);
    if (!of.length) throw new Refusal({ field: 'moments', fix: keep ? 'every one of them is kept already, or is of a clip cut0 does not have.' : 'none of them is kept.' }, 409);
    if (way === 'liked') {
      return keep ? keeps.keepMoments(project, of.map((m) => ({ asset: m.clip, in_s: m.from_s, out_s: m.to_s, least_s: enoughOf(m), text: m.quoted ? m.words : null })), request)
        : keeps.letGoMoments(project, (c) => of.some((m) => same(canonOf(project), c, m)), request);
    }
    const gone = keep ? of.map((m) => ({ asset: m.clip, in_s: m.from_s, out_s: m.to_s })) : outOf(project).filter((c) => of.some((m) => same(canonOf(project), c, m))).map(({ asset, in_s, out_s }) => ({ asset, in_s, out_s }));
    return { kind: 'connector', project, ref: null, about: null, class: 'N', payload: { source: OUT, out: gone, keep, request: requestMeta(request) } };
  });

  // ---------- for the agent that saved a version ----------

  // The moments the owner turned down that a version shows, though it was made or saved again after that:
  // [{ asset, in_s, out_s, shot, at_s }].
  function shownOf(project, branch) {
    const gone = outOf(project);
    const shown = gone.length ? plays.shownBy(branch) : null;
    if (!shown) return [];
    const canon = canonOf(project);
    return gone.filter((x) => Number(branch.slice(1)) > x.event || plays.changedSince(branch, saidWhen(x.event)) !== null).map((x) => {
      const at = standsIn(shown, { clip: x.asset, from_s: x.in_s, to_s: x.out_s }, (a) => !!a && canon(a) === canon(x.asset));
      return at ? { asset: x.asset, in_s: x.in_s, out_s: x.out_s, ...at } : null;
    }).filter(Boolean);
  }
  // Moments as a reader may hear of them: clips and seconds, never the owner's words.
  function where(of, reader) {
    const open = of.filter((x) => reader.owner || reader.shown({ asset: x.asset, in_s: x.in_s, out_s: x.out_s }));
    const said = open.slice(0, MOST_SAID).map((x) => `${r2(x.in_s)} to ${r2(x.out_s)} s of ${x.asset}${x.shot ? ` (shot ${x.shot})` : ''}`);
    const held = of.length - open.length;
    return [...said, ...(open.length > said.length ? [`${open.length - said.length} more`] : []), ...(held ? [`${held} of a clip they hold back from agents`] : [])].join(', ').replace(/, ([^,]*)$/, ' and $1');
  }
  // What a version does to what the owner kept of them, in one line for each way, or null. who: "It", or the
  // version by name. lost: what it lost of the kept ones, as its measures say (keeps.mjs brokenRaw).
  const lostLine = (lost, reader, who = 'It') => (lost.length ? `${who} lost ${plural(lost.length, 'moment')} the person keeps: ${where(lost.map((r) => ({ asset: r.clip, in_s: r.in_s, out_s: r.out_s })), reader)}.` : null);
  function outLine(project, branch, reader, who = 'It') {
    const of = shownOf(project, branch);
    return of.length ? `${who} shows ${plural(of.length, 'moment')} the person turned down: ${where(of, reader)}.` : null;
  }

  return { follow(workFolders) { followed = workFolders; last = new Map(); standing.clear(); }, route, read, shownOf, lostLine, outLine };
}
