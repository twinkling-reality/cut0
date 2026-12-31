// A made-up film of 44 scenes to measure a search with, and searches with their right answers. Many scenes have a word of a search in another
// sense, or say in passing what another scene is about, and there are posts, plans and labels that have the words. Written before the search was
// changed for it: SEARCHES is what it was changed by, OTHERS was only measured. Right is every scene somebody who typed that would be glad of.
import { writeForm, sheetsOf } from '../src/happenings/write.mjs';
import { OWNER_READER } from '../src/footage/common.mjs';
import { agentActor } from '../src/store.mjs';
import { madeTrip } from './happenings-made.mjs';

// name: [title, what happens, what each clip shows]
export const SCENES = {
  cards: ['The table full of cards', 'Four of them sit round it all evening', ['they lay down their cards one after the other', 'she shuffles the deck', 'he wins the round and throws his cards on the table', 'a hand of cards from close up']],
  health: ['Two under the tree, and a private card', 'They rest in the shade', ['she holds a health card up to the camera', 'they lie in the grass and talk', 'he ties his shoe']],
  stairs: ['Stairs that play', 'Each step sounds another note', ['people hop from step to step to make a tune', 'a child runs up and down', 'the stairs from below']],
  postcards: ['The postcard stand', 'They look for one with a lighthouse', ['she turns the stand', 'he pays for three postcards']],
  desk: ['Papers at the desk', 'He sorts what is in his bag', ['he is playing with his bank card', 'a pile of papers', 'he yawns']],
  birthday: ['The candles come in', 'Somebody turns the lights off and carries the cake in', ['the cake comes through the dark room with its candles lit', 'she blows out the candles and everybody claps', 'faces in the light of the candles', 'the first slice is cut']],
  midnight: ['Cake at midnight', 'They eat it on the balcony with one torch', ['a cake on a chair, lit by a torch in the dark', 'he eats with his fingers', 'the lights of the town behind them']],
  bakery: ['The bakery window', 'Rows of tarts in the morning sun', ['cakes behind the glass', 'she points at the biggest cake', 'the baker waves']],
  tunnel: ['Through the dark tunnel', 'They feel their way along the wall', ['it is dark and somebody laughs', 'a light at the end', 'they come out and squint']],
  ducks: ['Bread for the ducks', 'They stand at the edge of the pond', ['she throws crumbs and the ducks come', 'a duck takes bread from his hand', 'the ducks swim off']],
  roast: ['Roast duck at the stall', 'It is chopped on a board', ['the cook chops a duck', 'steam over the stall', 'they share a plate']],
  baby: ['The baby eats by itself', 'Porridge everywhere', ['the baby feeds itself with both hands', 'porridge on the wall']],
  harbour: ['Boats in the harbour', 'The fishing fleet lies in for the day', ['a row of fishing boats, nets on deck', 'a man mends a net on his boat', 'gulls over the masts', 'a boat goes out']],
  keys: ['The keys are gone', 'She empties the whole bag', ['she is fishing for her keys in the bag', 'everything lies on the pavement', 'they were in her pocket']],
  paper: ['Boats made of paper', 'The children set them on the fountain', ['a paper boat tips over', 'two paper boats race', 'a wet sheet of paper']],
  rocks: ['Off the rocks', 'One after the other they leap into the sea', ['he jumps into the water with a shout', 'she counts to three and jumps in', 'they climb out again', 'a big splash']],
  puddle: ['After the rain', 'The street is full of puddles', ['a dog jumps over a puddle', 'water runs down the gutter', 'she shakes her umbrella']],
  plants: ['The plants get water', 'He does it every evening', ['he waters the tomatoes', 'the can is empty', 'drops on a leaf']],
  rope: ['Jumping rope in the yard', 'Two turn it and one is in the middle', ['she jumps rope and counts aloud', 'the rope gets caught']],
  train: ['Out of the train window', 'Fields and small stations go by', ['the view from the train, hills and a river', 'her face in the glass of the window', 'a station flies past']],
  beachrun: ['Training on the beach', 'They do sprints until they fall over', ['they train in the sand', 'he lies on his back', 'the coach blows a whistle']],
  dress: ['The dress in the shop window', 'She stands before it for a long time', ['a white dress with a long train in the window', 'she goes in']],
  raindance: ['Nobody goes in', 'It pours, and they dance in the street all the same', ['they dance in the pouring rain', 'he spins her round, both wet through', 'shoes in the water']],
  class: ['The dance class', 'They learn the steps in front of a mirror', ['they dance in two rows', 'the teacher claps the beat', 'he steps on her foot']],
  tent: ['Rain on the tent', 'They wait for it to stop', ['rain drums on the canvas', 'they play a game with stones', 'she reads aloud']],
  snow: ['Snowballs behind the hut', 'It starts with one and ends with all of them', ['a snowball hits him in the neck', 'she hides behind a wall of snow and throws', 'they fall down laughing']],
  dumpling: ['The fight for the last dumpling', 'Four chopsticks, one dumpling', ['two of them fight for it', 'he has it, and drops it']],
  ball: ['A ball in the snow', 'The children kick it down the slope', ['the ball rolls away', 'a boy runs after it']],
  hats: ['Wind on the bridge', 'It blows the hats off', ['a hat is blown into the river', 'they hold on to the rail']],
  candleshop: ['The candle maker', 'She dips them one by one', ['candles hang in rows', 'hot wax in a pot', 'he buys two candles']],
  bikes: ['On two wheels along the canal', 'They cycle to the next village', ['they ride their bikes in a long line', 'she rings her bell', 'he rides with no hands', 'the bikes lie in the grass']],
  carousel: ['A ride on the carousel', 'The horses go up and down', ['she rides a white horse', 'the lights turn', 'he feels sick']],
  repair: ['The bike shop', 'A tube is patched', ['a bike hangs from the ceiling', 'hands black with oil']],
  lasers: ['Lasers over the square', 'The show begins at ten', ['green beams of light move over the crowd', 'lights dance on the old walls', 'all of them look up']],
  breakfast: ['A light breakfast', 'Fruit and tea on the steps', ['she peels an orange', 'he shows her a map']],
  hands: ['A show of hands', 'They vote on where to go', ['six hands go up', 'he counts them twice', 'she loses']],
  band: ['The band on the square', 'Brass and a big drum', ['the band plays and people stop', 'the trumpet player goes red in the face', 'a child claps along', 'they bow']],
  watch: ['The watch band breaks', 'It falls on the tiles', ['he looks for the pin', 'a rubber band has to do']],
  playground: ['The playground', 'The children do not want to leave', ['children play on the slide', 'a girl hangs upside down', 'a shoe in the sand']],
  market: ['The market opens', 'Crates are carried in', ['a crate of lemons', 'she tastes a cheese', 'a dog under the table']],
  sunrise: ['First light on the ridge', 'Nobody speaks', ['the sun comes up behind the hill', 'fog in the valley']],
  goodbye: ['Goodbye at the station', 'They hold on until the doors close', ['they hug on the platform', 'she waves until the train is gone', 'he stands there alone']],
  climb: ['The last steps to the top', 'They pull one another up', ['they climb over the edge', 'they shout into the valley', 'he plants a small flag']],
  soup: ['Soup for everyone', 'The big pot goes round', ['she fills the bowls', 'steam on his glasses', 'he burns his tongue']],
};
export const SEARCHES = [
  ['playing cards', ['cards']], ['cake in the dark', ['birthday', 'midnight']], ['feeding the ducks', ['ducks']], ['fishing boats', ['harbour']], ['jumping into the water', ['rocks']], ['train window', ['train']],
  ['dancing in the rain', ['raindance']], ['snowball fight', ['snow']], ['blowing out candles', ['birthday']], ['riding bikes', ['bikes']], ['light show', ['lasers']], ['band playing', ['band']],
];
export const OTHERS = [
  ['card game', ['cards']], ['paper boats', ['paper']], ['cutting the cake', ['birthday']], ['dance lesson', ['class']], ['waving goodbye at the train', ['goodbye']], ['horses on the carousel', ['carousel']], ['children playing', ['playground', 'paper', 'ball']], ['watering plants', ['plants']],
];
// What has the words and is no footage: posts and a plan. And a label somebody put on a clip.
export const POSTS = ['Plan: open with cake in the dark, then the band playing', 'cake in the dark could be the ending', 'playing cards: do we have that?', 'We still need a train window and a snowball fight', 'Riding bikes goes under the second song'];
export const LABEL = ['sunrise', 'light show'];

// Gives { of(asset): the scene of a clip, clips, looks: what each scene looks like }.
export function scenesFilm(store, project) {
  const made = madeTrip(store, project, Object.entries(SCENES).map(([name, [, , rows]], i) => ({ name, at: new Date(Date.UTC(2024, 5, 1 + Math.floor(i / 4), 7 + (i % 4) * 4)).toISOString().replace('.000Z', '+00:00'), clips: rows.length })));
  const nameOf = new Map(made.clips.map((c) => [c.id, c.thing])); const sheets = sheetsOf(store, project, OWNER_READER);
  for (const s of sheets) { const [title, what, rows] = SCENES[nameOf.get(s.h.clips[0].asset)]; writeForm(store, agentActor('looker', { tool: 'test' }), project, [`A ${s.h.id}.${s.code} | ${title} | ${what}`, ...rows.map((r, i) => `A${i + 1} | ${r}`)].join('\n'), OWNER_READER); }
  if (sheets.length !== Object.keys(SCENES).length) throw new Error(`${sheets.length} scenes were made`);
  return { of: (a) => nameOf.get(a) ?? null, clips: made.clips, looks: made.looks };
}
// The scenes of an answer in its order, each once, with null for what is no clip; and the share of searches with a right one first, and among three.
export const scenesIn = (items, of) => [...new Set(items.map((x) => (x.asset ? of(x.asset) : null)))];
export function share(list) { const n = (k) => list.filter((x) => x.found.slice(0, k).some((s) => x.right.includes(s))).length; return { first: n(1), three: n(3), of: list.length }; }
