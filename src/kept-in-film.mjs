// Whether a film made from lists (cut0 kit) still plays every shot the owner keeps. keeps.mjs asks that of
// the versions of a part; a film sent as a whole is no version, so it is asked here, of all its shots.
// It says what is missing and refuses nothing: the owner lets go of a shot, or asks for it back. A shot they liked in a
// version of a part that no cut has had is not missing: it is said to be liked, and not in the cut yet.
//
// Two ways to keep a shot count here alike: pressing Keep in cut0 (a check, keeps.mjs), and saying so in the
// chat (a pick their agent passed on). Said is enough: nothing waits to be confirmed. What was said in the
// chat is let go in the chat; what they pressed themselves an agent cannot undo.
//
// A yes to a single moment, a clip and seconds of it before any cut had it, is kept here too, and may be trimmed; and so are
// a no to one and one they are not sure about (moments-said.mjs says what a cut does to them). The newest word on a moment holds.
import path from 'node:path';
import { KEPT } from './learning.mjs';
import { enoughOf, holdingOf, keepsOf } from './keeps.mjs';
import { formatClock } from './clock.mjs';
import { subtractSpanList } from './footage/common.mjs';
import { shotOfNote } from './film-notes.mjs';
import { momentWords, parseMoment } from './note-origin.mjs';
import { partsIn } from './made-pieces.mjs';
import { readSentFilmTimeline, readSentLedger } from './sent-films.mjs';
import { versionShotsOf } from './version-shots.mjs';
import { wording } from './whose-words.mjs';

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

// What they said to keep in the chat, as kept shots: by the clock of a film they were sent (film-notes.mjs),
// or by a clip and its range (note-origin.mjs ofMoment). One whose shot cannot be found is left out. ever: those they took
// back since are among them.
function saidKeeps(store, project, { ever = false } = {}) {
  const films = new Map();
  const read = (q) => { if (!films.has(q.name)) films.set(q.name, readSentFilmTimeline(store, project, q)); return films.get(q.name); };
  return store.listPrecedents({ project, classes: ['D', 'P'], kind: 'pick', ...(ever ? {} : { status: 'standing' }) })
    .filter((p) => p.voice === 'relayed' && (ever || !p.superseded_by) && p.origin)
    .flatMap((p) => {
      const m = parseMoment(p.origin); if (m?.unsure) return [];
      const asset = m && clipNamed(store, project, m.clip);
      const at = m ? null : shotOfNote(store, project, p.origin, { read });
      const ranges = m ? (asset ? [{ asset, in_s: m.in_s, out_s: m.out_s, least_s: enoughOf({ from_s: m.in_s, to_s: m.out_s }) }] : []) : (at?.shots ?? [at]).map((x) => x?.range).filter(Boolean);
      return ranges.map((range) => ({ id: p.id, measure: KEPT, ...range, time: p.time, text: p.words?.text ?? null, ...wording(p), private: p.class === 'P', said: [p.id], ...(p.as_is ? { as_is: true } : {}), ...(ranges.length > 1 ? { of: ranges.length } : {}) }));
    });
}
// What else they said of single moments, in the chat or by a press in cut0 (pressed), the oldest first: { id, asset, in_s, out_s, time, text,
// by?, private, pressed }. what: 'no'; 'unsure', where they are not sure about it; or 'note', words with neither. ever: those they took back
// since are among them.
const SAID = { no: ['rejection', 'keep'], unsure: ['note', 'unsure'], note: ['note', 'keep'] };
export function saidOfMoments(store, project, what, { ever = false } = {}) {
  const [kind, origin] = SAID[what];
  return store.db.prepare(`SELECT id FROM precedents WHERE project = ? AND kind = ? AND author IN ('owner', 'relayed') AND class IN ('D', 'P') AND json_extract(data, '$.origin') LIKE ?
    ${ever ? '' : "AND status IN ('standing', 'open') AND superseded_by IS NULL"} ORDER BY event`).all(project, kind, `${origin}:%`).flatMap(({ id }) => {
    const p = store.getPrecedent(id);
    const m = parseMoment(p.origin);
    const asset = m && clipNamed(store, project, m.clip);
    return asset ? [{ id, asset, in_s: m.in_s, out_s: m.out_s, time: p.time, text: p.words?.text ?? null, ...wording(p), private: p.class === 'P', pressed: p.voice === 'owner' }] : [];
  });
}

const saidAt = (x) => Number(x.id.slice(1));
// What is left of a moment once the seconds are out of which they said the other thing since: [[from, to]], or null where that
// was half of it or more. So the newest word on a moment holds, and one on a bit of it leaves the rest.
function leftOf(c, others, canon) {
  const since = others.filter((x) => saidAt(x) > saidAt(c) && canon(x.asset) === canon(c.asset)).map((x) => [x.in_s, x.out_s]);
  const left = subtractSpanList([[c.in_s, c.out_s]], since);
  return left.reduce((n, [a, b]) => n + b - a, 0) > (c.out_s - c.in_s) / 2 + 1e-6 ? left : null;
}
const pressedKeeps = (store, project) => keepsOf(store).standing(project).filter((x) => x.measure === KEPT && x.asset);
const sameRange = (canon, a, b) => canon(a.asset) === canon(b.asset) && Math.abs(a.in_s - b.in_s) < 0.005 && Math.abs(a.out_s - b.out_s) < 0.005;

// Every shot the owner keeps, once each: { id, asset, in_s, out_s, least_s?, text, by?, private, said? }. by: 'agent' where an agent
// worded it. said: the ids of all they said of it in the chat, so that letting go takes them all back. least_s: of a moment that may be
// trimmed, how much is enough.
export function keptShots(store, project) {
  const canon = keepsOf(store).canonOf(project);
  const since = ['no', 'unsure'].flatMap((what) => saidOfMoments(store, project, what));
  const out = [];
  for (const c of [...pressedKeeps(store, project), ...saidKeeps(store, project)]) {
    if (since.length && !c.as_is && !leftOf(c, since, canon)) continue;
    const same = c.said && out.find((x) => sameRange(canon, x, c));
    if (same) same.said = [...(same.said ?? []), ...c.said]; else out.push(c);
  }
  return out;
}

// Every moment they said no to, and every one they are not sure about, once each, as far as that still holds: { id, asset, in_s, out_s,
// left, text, private, said, pressed }. left: the seconds of it they said nothing else of since; another word that they took back again
// leaves nothing settled. said: the ids of all their words of the kind on it. pressed: that of one they pressed.
export const momentsTurnedDown = (store, project) => stillSaid(store, project, 'no', 'unsure');
export const momentsUnsure = (store, project) => stillSaid(store, project, 'unsure', 'no');
function stillSaid(store, project, what, other) {
  const words = saidOfMoments(store, project, what);
  if (!words.length) return [];
  const canon = keepsOf(store).canonOf(project);
  const since = [...pressedKeeps(store, project), ...saidKeeps(store, project, { ever: true }), ...saidOfMoments(store, project, other, { ever: true })];
  const out = [];
  for (const c of words.reverse()) {
    const left = leftOf(c, since, canon);
    if (!left) continue;
    const same = out.find((x) => sameRange(canon, x, c));
    if (same) { same.said.push(c.id); if (c.pressed) same.pressed ??= c.id; } else out.push({ ...c, left, said: [c.id], pressed: c.pressed ? c.id : null });
  }
  return out.reverse();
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
      id: c.id, scene: null, scene_name: null, time: c.time, clip: c.asset, in_s: c.in_s, out_s: c.out_s, what, text: c.text, from: null, said: c.said, ...(c.least_s ? { least_s: c.least_s } : {}),
      line: `Keep: ${what ? `${what}, ` : ''}${round2(c.in_s)} to ${round2(c.out_s)} s of ${c.asset}, ${c.least_s ? `at least ${round2(c.least_s)} s of it` : 'whole'}, anywhere in the film. They said so in the chat.`,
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
// line }], missed?: [{ id, clip, in_s, out_s, text }] } of the shots of a film (readSentFilmTimeline). not_yet: liked in a
// version, and no cut had it so far; missed, where there is one: the same of a moment they said yes to before a cut had it.
// agent: the answer goes to an agent, so words marked private stay out.
export function keptInFilm(store, project, tl, { agent = false, root = null } = {}) {
  const out = { kept: [], lost: [], not_yet: [] };
  if (!tl?.shots?.length) return out;
  // An agent hears of a stretch they said not to touch as a whole (stretches.mjs), and not of each shot in it.
  const standing = keptShots(store, project).filter((c) => !agent || !c.as_is);
  if (!standing.length) return out;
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
  let say = null;
  for (const c of standing) {
    const r = holds(c, now);
    if (r.state === 'kept') { out.kept.push(keptOut(c, r.shot)); continue; }
    const place = was(c);
    if (!place && c.least_s) { (out.missed ??= []).push({ id: c.id, clip: c.asset, in_s: c.in_s, out_s: c.out_s, text: agent && c.private ? null : c.text }); continue; }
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
    // What comes after the first minute is not lost where that is sent alone.
    if (tl.first_minute) continue;
    out.lost.push({
      id: c.id, state: r.state, ...(c.said ? { said: c.said } : {}), ...(r.state === 'shortened' ? { shot: r.shot, lost_s: r.lost_s } : {}), was: place,
      text: agent && c.private ? null : c.text,
      line: r.state === 'gone' ? `Gone, and they keep it: ${where}.` : `Cut ${r.lost_s.toFixed(1)} s shorter than they keep it: ${where}.`,
    });
  }
  return out;
}
