// Made-up marks for the page of them (src/board/marks.js), as /api/board/marks gives them: 20 whole films, 12 moments
// he liked and 5 he turned down, on the clips of techniques-made.mjs. He said what he liked once the tenth film was
// made. v7 lost four of those and v7b brought them back; v8 showed two again he had turned down and v8b dropped them.
import { madeTechniques, shapeOf } from './techniques-made.mjs';

const at = (n) => new Date(Date.UTC(2026, 0, 1, 10) + n * 3600e3 * 7).toISOString();
export const FILMS = Array.from({ length: 10 }, (_, i) => [`v${i + 1}`, `v${i + 1}b`]).flat();
const SAID = FILMS.indexOf('v6');
const LIKED = ['The light on the water, that is the whole morning', 'Keep her laugh', 'He looks back before the door shuts', 'This one, for the opening', 'I like how the boat comes in late',
  'The quiet before they all start talking at once is better than anything we wrote for it', 'The hands on the rope', 'Love this', 'The dog, obviously', 'Her face when the wind comes', 'Long, let it run', 'The empty road'];
const TURNED = ['Too shaky', 'Not this one, we have seen the harbour twice', 'He is looking at the camera', 'Too dark to see who it is', 'This says nothing'];

// `instead`: what stood in the place of some of them in the next film: one shot, two, nothing, and one whose place is
// not told.
export function madeMarks({ whole = true, instead = false } = {}) {
  const clips = madeTechniques().clips.filter((c) => c.type === 'video' && c.duration > 6);
  const some = [...clips.filter((c) => shapeOf(c) === 'wide').slice(0, 14), ...clips.filter((c) => shapeOf(c) === 'upright').slice(0, 3)];
  const id = (l) => `f${FILMS.indexOf(l) + 1}`;
  const moment = (way, words, i, clip) => ({ id: `${way[0]}${i + 1}`, clip: clip.id, media: `clip-${i + 1}.mov`, from_s: 1, to_s: 4, words, quoted: true, seen: at(SAID - 1 + (i % 3) / 10), kept: false, now: null, saw: null });
  const liked = LIKED.map((w, i) => ({ ...moment('liked', w, i, some[i]), now: { version: 'b90', part: 'Opening', at_s: i * 4, shot: i + 1 } }));
  const turned = TURNED.map((w, i) => { const saw = FILMS[SAID - 1 - (i % 3)]; return { ...moment('turned-down', w, i, some[12 + i]), quoted: i !== 4, saw: { version: id(saw), label: saw } }; });
  const ids = (all, ...at_) => at_.map((i) => all[i].id);
  const lost = ids(liked, 1, 4, 7, 9);
  const back = ids(turned, 1, 3);
  if (instead) {
    const film = (l) => ({ id: id(l), label: l });
    const is = (i, from_s, to_s) => ({ clip: some[i].id, from_s, to_s });
    const gone = (m, had, next, films, more) => Object.assign(m, { instead: { had: film(had), next: film(next), films: films.map(film), left: [{ clip: m.clip, from_s: m.from_s, to_s: m.to_s }], right: null, join: null, untold: null, ...more } });
    gone(turned[0], 'v5b', 'v6', ['v4', 'v4b', 'v5', 'v5b'], { right: [is(2, 2, 3.5)] });
    gone(turned[1], 'v8', 'v8b', ['v5', 'v8'], { right: [is(5, 1, 2), is(6, 3, 4.2)] });
    gone(turned[2], 'v4b', 'v5', ['v1', 'v3', 'v3b', 'v4', 'v4b'], { untold: 'anew' });
    gone(turned[3], 'v8', 'v8b', ['v8'], { right: [], join: { before: is(8, 2.5, 4), after: is(10, 1, 2.5) } });
    gone(liked[1], 'v6b', 'v7', ['v6', 'v6b', 'v7b'], { right: [is(11, 2, 4)] });
  }
  const line = (put) => FILMS.map((l, i) => ({ id: id(l), label: whole ? l : `The harbour ${l}`, at: at(i), film: whole, broke: [], still: [], early: [], before: i < SAID, line: null, ...put(l, i) }));
  return {
    project: 'film', lost, back,
    lists: [
      { way: 'liked', line: 'All 12 in every film since v7b', kept: 0, held: 12, held_since: id('v7b'), pending: 0, moments: liked,
        versions: line((l) => (l === 'v7' ? { broke: lost, still: lost, line: 'v7 lost 4, back in v7b' } : l === 'v2' ? { early: ids(liked, 2, 3, 5), line: 'v2 does not have 3 of them' } : l === 'v4' ? { early: ids(liked, 8, 9), line: 'v4 does not have 2 of them' } : {})) },
      { way: 'turned-down', line: 'None of the 5 in any film since v8b', kept: 0, held: 5, held_since: id('v8b'), pending: 0, moments: turned,
        versions: line((l, i) => (l === 'v8' ? { broke: back, still: back, line: 'v8 shows 2 of them, gone again in v8b' } : i < SAID ? { early: ids(turned, 0, 1, 2, ...(i > 4 ? [3, 4] : [])) } : {})) },
    ],
  };
}
