// What the shots of a film teach about which seconds are taken in it (clip-learnt.mjs), read from the film as whoever asks may have it: the
// parts it plays, or the newest cut that was sent where that has more shots cut0 knows the clips of. A clip that is held back
// teaches nothing, nor does a part of one, and what is heard only teaches who may have it.
import { copyIndexOf } from './copies.mjs';
import { OWNER_READER } from './footage/common.mjs';
import { playedIn } from './moments.mjs';
import { readSentFilmTimeline, sentMark } from './sent-films.mjs';
import { createProjectContext } from './timeline-expand.mjs';
import { lessonOf, learnFrom } from './clip-learnt.mjs';
import { readClip } from './clip-seconds.mjs';

// As many shots as teach nearly all there is to learn (scripts/seconds-eval/persons.mjs), taken evenly from the whole film.
const MOST = 100; const KEPT = 2000; const LISTS = 40;
const kept = new WeakMap(); // of a store: the lesson of each shot, the shots of each film, and what was learned from a list of shots
const keptOf = (store) => { if (!kept.has(store)) kept.set(store, { lessons: new Map(), films: new Map(), learned: new Map() }); return kept.get(store); };
const rightsOf = (project, reader) => (reader.owner ? 'owner' : `agent ${reader.seen?.(project, 'P') ? 'P' : ''}`);

function shotsOf(store, project, reader) {
  const parts = playedIn(store, project, null, reader).shots.map((s) => [s.asset, s.in_s, s.out_s]);
  // Lists that lie in the film's folder and were never sent are nobody's cut yet.
  let sent = []; try { const film = readSentFilmTimeline(store, project, {}); if (film.sent) sent = film.shots.filter((s) => s.kind === 'pic' && s.asset && s.src_out_s > s.src_in_s).map((s) => [s.asset, s.src_in_s, s.src_out_s]); } catch { /* none was sent, or its lists are gone */ }
  return sent.length > parts.length ? sent : parts;
}

// { shots, weights, even, tells } of a film, without the shots of the clip that is asked about; null where nothing was taken yet.
export function learnedIn(store, project, reader = OWNER_READER, { without = null } = {}) {
  const own = keptOf(store); const who = `${project}\0${rightsOf(project, reader)}`; const at = `${store.head?.()?.hash ?? ''} ${sentMark(store, project)}`; let film = own.films.get(who);
  if (!film || film.at !== at || film.shown !== reader.shown) { film = { at, shown: reader.shown, shots: shotsOf(store, project, reader) }; own.films.set(who, film); }
  return learnedFrom(store, project, reader, film.shots, { without });
}

// The same of a list of shots, [clip, from, to] each, as whoever asks may have them: the one place where seconds are learned from. A fourth
// one, beside(from, to), says of any stretch of that clip how it stands beside the shots around that one (clip-seconds.mjs). without: the clip that is
// asked about, whose own shots, by whichever of its files, teach nothing of it. read: the clip of an id, where whoever asks has it read already.
const names = new WeakMap(); let named = 0; const nameOf = (f) => { if (!f) return 0; if (!names.has(f)) names.set(f, named += 1); return names.get(f); };
export function learnedFrom(store, project, reader, shots, { without = null, read: given = null } = {}) {
  const own = keptOf(store); const who = `${project}\0${rightsOf(project, reader)}`; const { siblingsOf } = copyIndexOf(store, project);
  const gone = new Set(without ? [without, ...(siblingsOf.get(without) ?? [])] : []); const list = shots.filter(([id]) => !gone.has(id));
  const at = `${who}\0${store.head?.()?.hash ?? ''}\0${JSON.stringify(list.map(([id, from, to, beside]) => [id, from, to, nameOf(beside)]))}`; if (own.learned.has(at)) return own.learned.get(at);
  const step = Math.max(1, list.length / MOST); const some = Array.from({ length: Math.min(MOST, list.length) }, (_, i) => list[Math.floor(i * step)]);
  const holds = createProjectContext(store, project, reader); const newest = store.db.prepare('SELECT MAX(event) AS e FROM observations WHERE project = ? AND asset = ?'); const read = new Map();
  const lessons = some.map(([id, from, to, beside = null]) => {
    if (!read.has(id)) { const hold = holds.mergedHoldOf(id); read.set(id, { hold, is: `${newest.get(project, id)?.e ?? 0} ${JSON.stringify(hold ?? null)}` }); }
    const c = read.get(id); if (c.hold === true) return null;
    const k = `${who}\0${id}\0${from}\0${to}\0${c.is}\0${nameOf(beside)}`; if (own.lessons.has(k)) return own.lessons.get(k);
    c.clip ??= (given ? given(id) : readClip(store, project, id, { reader, hold: c.hold })) ?? false;
    const lesson = c.clip && !c.clip.closed.some(([a, b]) => a < to && b > from) ? lessonOf(c.clip, from, Math.min(to, c.clip.dur), { beside }) : null;
    if (own.lessons.size >= KEPT) own.lessons.clear();
    own.lessons.set(k, lesson); return lesson;
  });
  const out = learnFrom(lessons); if (own.learned.size >= LISTS) own.learned.delete(own.learned.keys().next().value);
  own.learned.set(at, out); return out;
}

// Only how they stand beside the rest of their own clip was measured, so nothing is said of them by itself: a face that is larger there can still be a small one.
const MORE = {
  people: ['people larger in the picture', 'fewer people, or smaller ones'], near: ['a larger face', 'a smaller face, or none'], looks: ['more of a look at the camera', 'less of a look at the camera, or none'], act: ['more of a movement that is whole in them', 'less of a movement that is whole in them, or none'],
  sound: ['a sound that stands out', 'no sound that stands out'], said: ['more of a line that is whole in them', 'less of a line that is whole in them, or none'], laugh: ['a laugh', 'no laugh'], comes: ['somebody who comes in', 'nobody who comes in'], goes: ['somebody who goes out', 'nobody who goes out'],
  settled: ['a camera that has just settled', 'a camera that has not just settled'], turn: ['a whole turn of the camera', 'no whole turn of the camera'], steady: ['a camera that stands stiller', 'a camera that moves more'], pretty: ['a better picture', 'a less good picture'],
  shakes: ['a camera that shakes more', 'a camera that shakes less'], soft: ['a softer picture', 'a sharper picture'], dark: ['light that is further off', 'light nearer to that of the rest of the clip'], cut_word: ['words that are cut into', 'no words that are cut into'], cut_turn: ['a cut into a turn of the camera', 'no cut into a turn of the camera'],
  runs_on: ['a movement that runs on over the cut', 'a movement that does not run on over the cut'], same_spot: ['what one looks at where one looks already', 'what one looks at elsewhere than in the shot beside them'],
  other_size: ['another size than the shot beside them', 'the size of the shot beside them'], same_light: ['the light of the shots beside them', 'another light than the shots beside them'], same_person: ['somebody who is in the shot beside them', 'nobody who is in the shot beside them'],
  with_song: ['as much movement as the song has there', 'more or less movement than the song has there'], follows: ['what comes soon after the seconds of the clip that were seen last', 'what is far from the seconds of the clip that were seen last'],
  idle: ['nothing that begins or is at its strongest in them', 'something that begins or is at its strongest in them'], rim: ['the ends of the clip', 'the inside of the clip'],
};
// In words, for an answer: from how many shots, and what those have more of than the rest of their clip, where anything stands apart.
export function toldLearned(learned) {
  if (!learned?.shots) return null;
  const says = learned.tells.slice(0, 2).map((t) => `${MORE[t.sign]?.[t.more ? 0 : 1] ?? t.sign} in ${t.in} of ${t.of}`);
  return `from ${learned.shots} ${learned.shots === 1 ? 'shot' : 'shots'} of this film: ${says.length ? `against the rest of their clips the seconds that were taken have ${says.join(', and ')}` : 'nothing that is measured tells the seconds that were taken from the rest of their clips'}`;
}
