// A made-up folder of twelve whole films of three parts, with a list of nine moments the person liked and one
// of four they turned down: two losses and two returns of something turned down, each in a film made after the
// list, and one of each before it. Every name, clip and word is made up.
import { wide, saver } from './edit-lists-made.mjs';

export const CLIPS = { 'sea.mp4': ['a0000000000200001', 40], 'boat.mov': ['a0000000000200002', 20], 'town.mp4': ['a0000000000200003', 20] };
const INTRO = [['boat.mov', 1, 2, 'a horn before any picture'], ['town.mp4', 11, 12.5, 'the name of the town']];
const DAY = [['sea.mp4', 1, 3, 'opens on the water'], ['boat.mov', 4.5, 6, 'the boat leaves'], ['sea.mp4', 10, 12.25, 'back to the water'], ['town.mp4', 0.5, 2, 'it lands']];
const ENDING = [['town.mp4', 3, 5, 'the square fills'], ['sea.mp4', 20, 21.5, 'a look back'], ['town.mp4', 8, 10, 'the last light']];
// A little inside each shot, as a person points at something in it.
export const LIKED = [...INTRO, ...DAY, ...ENDING].map(([clip, a, b], i) => [clip, a + 0.1, b - 0.1, ['that horn', 'yes, the sign', 'the light on the water', 'keep the boat', 'again the water, lovely', 'this landing', 'all those people', 'my favourite', 'what an end'][i]]);
export const TURNED = [['sea.mp4', 30, 31, 'too shaky'], ['sea.mp4', 33, 34.5, 'we had this already'], ['town.mp4', 16, 17, 'not the car park'], ['boat.mov', 12, 13, 'no, never this one']];
const [SHAKY, TWICE, CARS] = TURNED.map(([clip, a, b]) => [clip, a, b, 'it fills the gap']);
const without = (cut, ...n) => cut.filter((_, i) => !n.includes(i));

// Film by film, what is not as in the first: the parts that differ.
export const FILMS = [
  { v: 'v1', ago: 1200, day: [...DAY, SHAKY, TWICE] },
  { v: 'v2', ago: 1100, day: [...without(DAY, 3), SHAKY, TWICE] },
  { v: 'v3', ago: 1000, day: [...DAY, SHAKY, TWICE] },
  { v: 'v4', ago: 900, day: [...DAY, SHAKY] },
  { v: 'v5', ago: 800, day: without(DAY, 1), ending: without(ENDING, 1) },
  { v: 'v6', ago: 700 },
  { v: 'v7', ago: 600, ending: [...ENDING, TWICE] },
  { v: 'v8', ago: 500 },
  { v: 'v9', ago: 400, intro: without(INTRO, 0) },
  { v: 'v10', ago: 300, intro: without(INTRO, 0), day: [...DAY, SHAKY, CARS] },
  { v: 'v11', ago: 200, day: [...DAY, CARS] },
  { v: 'v12', ago: 100 },
];
// The liked list was saved after the second film, the other after the fourth.
export const LIKED_AGO = 1050;
export const TURNED_AGO = 850;
export const listOf = (rows) => ['media\tin\tout\tsaid', ...rows.map((r) => r.join('\t'))].join('\n') + '\n';
export function writeFilms(work, { films = FILMS, liked = LIKED, turned = TURNED } = {}) {
  const save = saver(work);
  for (const f of films) {
    // No two are the same film: the last light stands a little longer each time.
    const ending = (f.ending ?? ENDING).map(([clip, a, b, why]) => [clip, a, clip === 'town.mp4' && a === 8 ? b + Number(f.v.slice(1)) / 4 : b, why]);
    for (const [name, cut] of [['INTRO', f.intro ?? INTRO], ['DAY-A', f.day ?? DAY], ['ENDING', ending]]) save(`cuts/film-${f.v}/${name}.tsv`, wide(cut), f.ago);
  }
  if (liked) save('notes/LIKED.tsv', listOf(liked), LIKED_AGO);
  if (turned) save('notes/TURNED-DOWN.tsv', listOf(turned), TURNED_AGO);
  return save;
}
