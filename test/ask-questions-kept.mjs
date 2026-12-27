// Twelve more questions about the made-up weekend (ask-film-made.mjs), kept apart and not looked at while the
// search was being changed. The answers are written as in ask-questions-made.mjs: right, fine and kind.
// Asked once at the end, on every way there is: a right clip first 9 of 10 (4 or 5 before), 16 of 21 right ones among the
// first five (7 to 10), 8 wrong ones (22 or 23). What they showed was mended after that, so they are apart no more.
export const KEPT = [
  { ask: 'where Jon says his feet are killing him', kind: 'said, who', right: { hotel_room: [2, 6] }, fine: [] },
  { ask: 'the camera going up the church tower while the bell rings', kind: 'camera, seen, heard', right: { church_bell: [2, 4] }, fine: [] },
  { ask: 'shots with at least five people that are not in the film yet', kind: 'people, used', right: { photo_group: [0, 1], bubbles: [0, 11], ferris: [0, 15], toast: [0, 10], dance_wild: [0, 19] }, fine: ['market'] },
  { ask: 'a peaceful evening by the sea', kind: 'mood, time, seen', right: { sunset_pier: [0, 20], sunset_plain: [0, 9] }, fine: [] },
  { ask: 'any animals except dogs', kind: 'seen, negation', right: { gulls: [1, 6], alley_cat: [0, 9], sheep: [0, 14], horse_girl: [0, 16] }, fine: ['flower_bee'] },
  { ask: 'people shrieking on the big wheel', kind: 'heard, seen, synonym', right: { ferris: [8, 10] }, fine: [] },
  { ask: 'someone in a raincoat crossing a brigde', kind: 'seen, typing mistake', right: { bridge_coat: [4, 10] }, fine: [] },
  { ask: 'somebody singing in Port Venn', kind: 'heard, place, nothing', right: {}, fine: [] },
  { ask: 'Aldo and Mia together', kind: 'who, nothing', right: {}, fine: [] },
  { ask: 'Saturday morning at Alder Lake with just one person in the picture', kind: 'time, place, people', right: { stove: [0, 12], rowing: [0, 14], lake_jump: [0, 3] }, fine: [] },
  { ask: 'somebody asking for directions', kind: 'said', right: { street_walk: [6, 9] }, fine: ['trail_walk'] },
  { ask: 'the camera slowly moving in on some food', kind: 'camera, seen', right: { cake: [0, 5], cherries: [0, 5] }, fine: [] },
];
