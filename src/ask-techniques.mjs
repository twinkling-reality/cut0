// An ask of the owner's that names a technique ("J-cut here") or a place ("at 0:14"), read for the agent
// that gets it: what the technique is called and means, the shot the ask points at, and what cut0 finds
// there now, or what the version's file would have to say for it. Worked out when the ask is read, from
// its words, the version it is about and, for one asked while that version stood still on the screen, the
// place it stood at. Nothing is guessed: an ask that names a technique and no place says so.
import { Refusal } from './refusal.mjs';
import { FILM } from './scenes.mjs';
import { shotsOfVersion, settledIn } from './shots.mjs';
import { placeNamed, techniquesNamed } from './technique-names.mjs';
import { movieAhead, soundLeftOut } from './version-techniques.mjs';

// Techniques that are made where two shots meet: a time given for one means the cut nearest to it.
const AT_A_CUT = new Set(['j-cut', 'l-cut', 'jump-cut', 'match-cut', 'cut-on-beat', 'hit-point', 'dissolve', 'dip-to-color', 'smash-cut', 'hard-cut', 'invisible-cut', 'sound-bridge', 'whip-pan', 'cutting-on-action', 'punch-in']);
const clock = (s) => `${Math.floor(Math.max(0, s) / 60)}:${String(Math.floor(Math.max(0, s) % 60)).padStart(2, '0')}`;
const first = (text) => /^[^.!?]+[.!?]/.exec(text ?? '')?.[0] ?? text ?? '';

// ask: a row of agent_asks, or { text, scene, branch, at } for one that is not kept as such. reader: who
// reads it (door-graph.mjs); a shot it may not see is named by its number and times alone. Null when the
// ask names neither a technique nor a place.
export function askPoints(store, project, ask, reader) {
  if (ask.shot_back) return null;
  const techniques = techniquesNamed(ask.text, { store });
  let stood = ask.at ?? null;
  if (ask.event) try { stood = JSON.parse(store.db.prepare('SELECT payload FROM events WHERE id = ?').get(ask.event)?.payload ?? 'null')?.at ?? null; } catch { /* none kept */ }
  const named = placeNamed(ask.text);
  if (!techniques.length && !named && !stood) return null;
  const place = named ?? (stood ? { at_s: stood.s } : null);
  const version = (named ? ask.branch : stood?.version ?? ask.branch) ?? ask.scene ?? FILM;
  let read = null;
  let shot = null;
  if (place) {
    try { read = shotsOfVersion(store, project, version, { limit: 2000, techniques: true }, reader); } catch (e) { if (!(e instanceof Refusal)) throw e; }
    // A part plays its pick: a time in it is one in that version's movie.
    const playing = version === FILM ? version : read?.shots[0]?.version ?? version;
    if (read?.shots.length) shot = place.shot ? read.shots.find((s) => s.index === place.shot) ?? null : shotAt(read, place.at_s - (named ? 0 : movieAhead(store, playing, stood.preview) ?? NaN), techniques.some((t) => AT_A_CUT.has(t.concept)));
  }
  const now = shot && !shot.withheld ? techniques.flatMap((t) => { const x = shot.techniques?.find((y) => y.concept === t.concept) ?? settledIn(store, project, version, shot.index, t.concept, reader); return x ? [{ concept: t.concept, there: !!x.measured, line: x.line }] : []; }) : [];
  const silent = shot && !shot.withheld ? techniques.flatMap((t) => (now.some((x) => x.concept === t.concept) ? [] : soundLeftOut(store, version, shot.index, t.concept) ?? [])) : [];
  const where = version === FILM ? 'the film' : version;
  const points = shot ? {
    version, shot: shot.index, film_in_s: shot.film_in_s, film_out_s: shot.film_out_s,
    ...(shot.withheld ? { withheld: shot.withheld } : { clip: shot.clip, source_in_s: shot.source_in_s, source_out_s: shot.source_out_s }),
    from: named ? 'its words' : 'where the version stood as it was asked',
  } : null;
  const line = [
    ...techniques.slice(0, 3).map((t) => (t.added ? `${t.label} is a technique somebody added: cut0://concept/${t.concept} says what it is.` : `${t.label}: ${first(t.meaning)}`)),
    points ? `It points at shot ${points.shot} of ${where} (${clock(points.film_in_s)} to ${clock(points.film_out_s)})${points.clip && points.source_in_s !== null ? `, ${points.source_in_s} to ${points.source_out_s} s of ${points.clip}` : ''}.`
      : named?.shot && read ? `There is no shot ${named.shot} in ${where}.`
        : place ? `No shot of ${where} is known at that place.`
          : 'It names no shot and no time: say which place you took it for.',
    ...now.map((x) => `There now: ${x.line}`),
    ...silent.map((x) => `cut0 does not know where the sound of shot ${x.shot} ${x.field === 'sound_in' ? 'starts' : 'ends'}: "${x.field}" on it in the version's file says it.`),
  ].join(' ');
  return { techniques, points_at: points, now, line };
}

// The shot that plays at a time, or with cut the one whose start is nearest to it.
function shotAt(read, t, cut) {
  if (!Number.isFinite(t)) return null;
  const placed = read.shots.filter((s) => typeof s.film_in_s === 'number' && typeof s.film_out_s === 'number');
  const on = placed.find((s) => s.film_in_s <= t && s.film_out_s > t) ?? null;
  if (!cut || placed.length < 2) return on;
  if (t > placed.at(-1).film_out_s + 1) return null;
  return placed.slice(1).reduce((m, s) => (Math.abs(s.film_in_s - t) < Math.abs(m.film_in_s - t) ? s : m));
}
