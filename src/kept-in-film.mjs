// Whether a film made from lists (cut0 kit) still plays every shot the owner keeps. keeps.mjs asks that of
// the versions of a part; a film sent as a whole is no version, so it is asked here, of all its shots.
// It says what is missing and refuses nothing: the owner lets go of a shot, or asks for it back. A shot they liked in a
// version of a part that no cut has had is not missing: it is said to be liked, and not in the cut yet.
//
// Two ways to keep a shot count here alike: pressing Keep in cut0 (a check, keeps.mjs), and saying so in the
// chat (a pick their agent passed on). Said is enough: nothing waits to be confirmed. What was said in the
// chat is let go in the chat; what they pressed themselves an agent cannot undo.
import path from 'node:path';
import { KEPT } from './learning.mjs';
import { holdingOf, keepsOf } from './keeps.mjs';
import { formatClock } from './clock.mjs';
import { shotOfNote } from './film-notes.mjs';
import { partsIn } from './made-pieces.mjs';
import { readSentFilmTimeline, readSentLedger } from './sent-films.mjs';
import { versionShotsOf } from './version-shots.mjs';

const round2 = (x) => Math.round(x * 100) / 100;
// Its shots, and of a made piece among them the clips known to be in it.
function played(store, project, tl) {
  const made = versionShotsOf(store).madeNamed(project);
  return tl.shots.flatMap((s) => {
    const is = !s.asset && s.src_in_s !== null && s.src_out_s > s.src_in_s ? made.of(s.file ?? s.media) : null; const speed = s.film_out_s > s.film_in_s ? (s.src_out_s - s.src_in_s) / (s.film_out_s - s.film_in_s) : 1;
    const inside = is?.kind !== 'picture' ? [] : partsIn({ in_s: s.src_in_s, from_s: s.film_in_s, to_s: s.film_out_s, speed }, is.parts.filter((p) => p.sure !== false)).map((p) => ({ asset: p.asset ?? clipNamed(store, project, p.media), in: p.in, out: p.out, index: s.index }));
    return [{ asset: s.asset, in: s.src_in_s, out: s.src_out_s, index: s.index }, ...inside.filter((p) => p.asset)];
  });
}

// The clip a range names: by its id, else by its file name, with or without the ending, where one clip has it.
function clipNamed(store, project, name) {
  const want = name.toLowerCase();
  const found = new Set(store.db.prepare('SELECT asset, path FROM asset_paths WHERE project = ?').all(project)
    .filter((r) => r.asset === name || [path.basename(r.path).toLowerCase(), path.parse(r.path).name.toLowerCase()].includes(want)).map((r) => r.asset));
  return found.size === 1 ? [...found][0] : null;
}
const NAMED = /^keep:([^:]+):(\d+(?:\.\d+)?)-(\d+(?:\.\d+)?)$/;

// What they said to keep in the chat, as kept shots: by the clock of a film they were sent (film-notes.mjs),
// or by a clip and its range ("keep:<clip>:2-5"). One whose shot cannot be found is left out.
function saidKeeps(store, project) {
  const films = new Map();
  const read = (q) => { if (!films.has(q.name)) films.set(q.name, readSentFilmTimeline(store, project, q)); return films.get(q.name); };
  return store.listPrecedents({ project, classes: ['D', 'P'] })
    .filter((p) => p.voice === 'relayed' && p.kind === 'pick' && p.status === 'standing' && !p.superseded_by && p.origin)
    .flatMap((p) => {
      const m = NAMED.exec(p.origin);
      const asset = m && clipNamed(store, project, m[1]);
      const at = m ? null : shotOfNote(store, project, p.origin, { read });
      const ranges = m ? (asset ? [{ asset, in_s: Number(m[2]), out_s: Number(m[3]) }] : []) : (at?.shots ?? [at]).map((x) => x?.range).filter(Boolean);
      return ranges.map((range) => ({ id: p.id, measure: KEPT, ...range, time: p.time, text: p.words?.text ?? null, private: p.class === 'P', said: [p.id], ...(p.as_is ? { as_is: true } : {}), ...(ranges.length > 1 ? { of: ranges.length } : {}) }));
    });
}

// Every shot the owner keeps, once each: { id, asset, in_s, out_s, text, private, said? }. said: the ids of all
// they said of it in the chat, so that letting go takes them all back.
export function keptShots(store, project) {
  const canon = keepsOf(store).canonOf(project);
  const out = [];
  for (const c of [...keepsOf(store).standing(project).filter((x) => x.measure === KEPT && x.asset), ...saidKeeps(store, project)]) {
    const same = c.said && out.find((x) => canon(x.asset) === canon(c.asset) && Math.abs(x.in_s - c.in_s) < 0.005 && Math.abs(x.out_s - c.out_s) < 0.005);
    if (same) same.said = [...(same.said ?? []), ...c.said]; else out.push(c);
  }
  return out;
}

// Those they only said, as brief lists the shots they pressed Keep on (keeps.mjs), as far as this reader may have them.
// A stretch they said not to touch is not told shot by shot (stretches.mjs).
export function saidOnly(store, project, reader) {
  const said = keptShots(store, project).filter((c) => c.said?.includes(c.id) && !c.as_is && reader.seen(project, c.private ? 'P' : 'D') && reader.shown(c));
  if (!said.length) return [];
  const { say } = keepsOf(store).viewFor(project, reader);
  return said.map((c) => {
    const what = say.whatIs(c);
    return {
      id: c.id, scene: null, scene_name: null, time: c.time, clip: c.asset, in_s: c.in_s, out_s: c.out_s, what, text: c.text, from: null, said: c.said,
      line: `Keep: ${what ? `${what}, ` : ''}${round2(c.in_s)} to ${round2(c.out_s)} s of ${c.asset}, whole, anywhere in the film. They said so in the chat.`,
    };
  });
}

// Those of them that hold some of a range of a clip. all: them, for one who asks about many ranges at once.
export function keptOver(store, project, { asset, in_s, out_s }, { all = keptShots(store, project) } = {}) {
  const canon = keepsOf(store).canonOf(project);
  return all.filter((c) => canon(c.asset) === canon(asset) && Math.min(c.out_s, out_s) - Math.max(c.in_s, in_s) > 0.04);
}

// How well shots hold a kept one (keeps.mjs holdingOf). A photo has no range to lose: it is there or it is not.
function holder(store, project) {
  const canon = keepsOf(store).canonOf(project);
  return (c, shots) => {
    const r = holdingOf(c, shots, { canon, least: c.least_s ?? null });
    return r.state === 'shortened' && store.getAsset(c.asset)?.type === 'image' ? { ...r, state: 'kept' } : r;
  };
}
const keptOut = (c, shot) => ({ id: c.id, shot, ...(c.said ? { said: c.said } : {}) });
// Which of the shots they keep a list of shots ({ asset, in, out, index }) has: [{ id, shot, said? }].
export function keptAmong(store, project, shots) {
  const holds = holder(store, project);
  return keptShots(store, project).flatMap((c) => { const r = holds(c, shots); return r.state === 'kept' ? [keptOut(c, r.shot)] : []; });
}

// What a cut that was sent plays, read once: its lists stay as they are, and only a clip taken in since can make another
// shot of it known, and a newer cut (`cuts`: how many there are) say where its parts start. A shot no cut has had is
// looked for in all of them each time.
const sent = new WeakMap();
function playedIn(store, project, film, root, cuts) {
  if (!sent.has(store)) sent.set(store, new Map());
  const { n } = store.db.prepare('SELECT COUNT(*) AS n FROM asset_paths WHERE project = ?').get(project);
  let of = sent.get(store).get(project);
  const made = versionShotsOf(store).madeNamed(project).size;
  if (of?.clips !== n || of.cuts !== cuts || of.made !== made) sent.get(store).set(project, of = { clips: n, cuts, made, films: new Map() });
  const key = [root, film.name, film.date].join('\u0000');
  if (!of.films.has(key)) of.films.set(key, played(store, project, readSentFilmTimeline(store, project, { name: film.name, root })));
  return of.films.get(key);
}

// What an agent that sends a cut may read of a version: nothing marked private.
const AGENT = { owner: false, seen: (_, cls) => cls === 'D' };
// { kept: [{ id, shot }], lost: [{ id, state, lost_s, was, text, line }], not_yet: [{ id, state, lost_s, liked_in, text,
// line }] } of the shots of a film (readSentFilmTimeline). not_yet: liked in a version, and no cut had it so far.
// agent: the answer goes to an agent, so words marked private stay out.
export function keptInFilm(store, project, tl, { agent = false, root = null } = {}) {
  if (!tl?.shots?.length) return { kept: [], lost: [], not_yet: [] };
  // An agent hears of a stretch they said not to touch as a whole (stretches.mjs), and not of each shot in it.
  const standing = keptShots(store, project).filter((c) => !agent || !c.as_is);
  if (!standing.length) return { kept: [], lost: [], not_yet: [] };
  const holds = holder(store, project);
  const now = played(store, project, tl);
  // The other films, the newest first.
  let before = null;
  const was = (c) => {
    before ??= readSentLedger(store, project, { root, reader: { owner: true } }).films.filter((f) => f.name !== tl.name).reverse();
    for (const f of before) {
      const r = holds(c, playedIn(store, project, f, root, before.length));
      if (r.state !== 'kept') continue;
      const film = readSentFilmTimeline(store, project, { name: f.name, root });
      const shot = film.shots.find((s) => s.index === r.shot);
      if (shot) return { film: film.name, clock: formatClock(shot.film_in_s, { hours: true, floor: true }), part: shot.part, shot: shot.index };
    }
    return null;
  };
  const out = { kept: [], lost: [], not_yet: [] };
  let say = null;
  for (const c of standing) {
    const r = holds(c, now);
    if (r.state === 'kept') { out.kept.push(keptOut(c, r.shot)); continue; }
    const place = was(c);
    if (!place && (c.liked_in?.version || c.from?.version)) {
      say ??= keepsOf(store).viewFor(project, agent ? AGENT : undefined).say;
      const { line, ...liked } = say.likedIn(c);
      out.not_yet.push({
        id: c.id, state: r.state, ...(r.state === 'shortened' ? { shot: r.shot, lost_s: r.lost_s } : {}), liked_in: liked, text: agent && c.private ? null : c.text,
        line: `Liked, and ${r.state === 'gone' ? 'not in this cut' : `${r.lost_s.toFixed(1)} s shorter in this cut`}: ${line}.`,
      });
      continue;
    }
    const where = place ? `shot ${place.shot} in ${place.part}, from ${place.clock} in ${place.film}` : 'a shot';
    out.lost.push({
      id: c.id, state: r.state, ...(c.said ? { said: c.said } : {}), ...(r.state === 'shortened' ? { shot: r.shot, lost_s: r.lost_s } : {}), was: place,
      text: agent && c.private ? null : c.text,
      line: r.state === 'gone' ? `Gone, and they keep it: ${where}.` : `Cut ${r.lost_s.toFixed(1)} s shorter than they keep it: ${where}.`,
    });
  }
  return out;
}
