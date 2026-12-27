// Questions about the made-up weekend (ask-film-made.mjs) as somebody would type them, with the answer to each,
// written from the list of clips there before any of them was asked. ask-questions-kept.mjs has twelve more,
// by somebody else, that nobody looked at while the search was being changed.
//
//   right  the clips that are right, with the seconds in them. None: the right answer is that there is nothing.
//   fine   clips about which two people could disagree. They count neither for nor against.
//   kind   what the question needs, for the table
export const QUESTIONS = [
  { ask: 'quiet moments by the water with two people, not used yet', kind: 'sound, seen, people, used', right: { lake_pair: [0, 24], sunset_pier: [8, 20] }, fine: [] },
  { ask: 'a dog running on the beach', kind: 'seen', right: { dog_beach: [0, 12] }, fine: [] },
  { ask: 'somebody laughing at a table', kind: 'heard, seen', right: { cafe_two: [15, 17] }, fine: ['toast'] },
  { ask: 'birds singing early in the morning', kind: 'heard, time', right: { tent_dawn: [0, 13], lake_mist: [8, 12] }, fine: [] },
  { ask: 'where do they talk about the coffee', kind: 'said', right: { cafe_two: [3, 6] }, fine: [] },
  { ask: 'a fire at night with music', kind: 'seen, time, heard', right: { fire_guitar: [5, 28] }, fine: [] },
  { ask: 'fireworks we have not used', kind: 'seen or heard, used', right: { fireworks_faces: [0, 8] }, fine: [] },
  { ask: 'mountains with nobody in the picture', kind: 'seen, no people', right: { ridge_pan: [0, 14], ridge_drone: [0, 20] }, fine: ['photo_lake'] },
  { ask: 'the camera pans across the ridge', kind: 'camera, seen', right: { ridge_pan: [3, 12] }, fine: [] },
  { ask: 'something wild and loud with lots of people dancing', kind: 'mood, sound, people, seen', right: { dance_film: [0, 23], dance_wild: [0, 19] }, fine: [] },
  { ask: 'rain on the second day', kind: 'heard, time, nothing', right: {}, fine: [] },
  { ask: 'an elephant', kind: 'seen, nothing', right: {}, fine: [] },
  { ask: 'what we filmed on the last evening and did not use', kind: 'time, used', right: { umbrella: [0, 13], thunder: [0, 9], ferris: [0, 15], toast: [0, 10], singer: [0, 25] }, fine: ['dance_wild', 'fireworks_faces', 'pocket', 'unread'] },
  { ask: 'a calm lake without people', kind: 'mood, seen, no people', right: { lake_mist: [0, 15], photo_lake: [0, 1] }, fine: [] },
  { ask: 'an old man telling a story about his past', kind: 'who, said', right: { old_man: [2, 20] }, fine: [] },
  { ask: 'close up of hands', kind: 'framing, seen', right: { rope_hands: [0, 6] }, fine: ['stove'] },
  { ask: 'watrfall', kind: 'typing mistake', right: { waterfall: [0, 13] }, fine: [] },
  { ask: 'a puppy on the couch', kind: 'other words', right: { dog_sofa: [0, 8] }, fine: [] },
  { ask: 'kids playing', kind: 'other words', right: { bubbles: [0, 11], lake_swim: [0, 17] }, fine: ['lake_jump', 'horse_girl', 'boy_in_boat', 'baby'] },
  { ask: 'somebody says cherries', kind: 'said', right: { market: [12, 15] }, fine: [] },
  { ask: 'Mia and Jon at the lake', kind: 'who, where', right: { lake_pair: [0, 24], lake_pair_film: [0, 18] }, fine: [] },
  { ask: 'golden light over the sea', kind: 'light, other words', right: { sunset_pier: [0, 20], sunset_plain: [0, 9] }, fine: [] },
  { ask: 'a car going by, nobody talking', kind: 'seen, no speech', right: { car_road: [4, 11] }, fine: ['street_walk', 'bus_window'] },
  { ask: 'the loudest moment of all', kind: 'most', right: { dance_film: [0, 23] }, fine: ['dance_wild', 'fireworks', 'waterfall', 'singer', 'lake_jump', 'train_in', 'ferris'] },
  { ask: 'something to eat that is not in the film', kind: 'other words, used', right: { cake: [0, 5], ice_cream: [0, 7], market: [0, 21] }, fine: ['photo_menu'] },
  { ask: 'shaky, somebody running', kind: 'camera, heard', right: { shaky_run: [0, 8] }, fine: ['dog_beach'] },
  { ask: 'thunder but no rain', kind: 'heard, not heard', right: { thunder: [3, 6] }, fine: [] },
  { ask: 'three friends on top of the mountain', kind: 'people, where', right: { ridge_group: [0, 9] }, fine: [] },
];
