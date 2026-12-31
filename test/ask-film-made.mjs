// A made-up long weekend for asking the footage: 72 clips and photos of three days, each written down here first
// (what is in it, from which second to which), then put in the store as cut0's own programs write what they
// measure, with macOS's own names for what is seen and heard, and with the mistakes these make: a street lamp
// taken for a fire, a rucksack for a dog. So every question about it has an answer that is known beforehand
// (ask-questions-made.mjs). Only a third of the clips is described in words, as in a film nobody has had
// described. Nothing in it is anyone's, and there is no file behind any clip.
//
//   see     what macOS names in the pictures: name.confidence, @from-to in seconds where not all through
//   hear    the same of the sound                   people  how many are in the picture
//   who     whose face, by p1 to p4                 cam     how the camera moves, locked where not said
//   move    how much the picture changes (YDIF)     loud    how loud it is (LUFS)
//   said    [from, to, words]                       text    [description, and more a model writes of it]
//   used    it is in the film                       day, at when it was filmed: day 1 to 3 and the hour there
import { DAEMON, agentActor, extractorActor } from '../src/store.mjs';

export const DAYS = ['2031-06-13', '2031-06-14', '2031-06-15'];
export const NAMES = { p1: 'Mia', p2: 'Jon', p4: 'Aldo' };
export const PLACES = { lake: ['Alder Lake', 46.51, 11.32], town: ['Port Venn', 45.41, 12.92], fair: ['Hollow Farm', 46.11, 11.81] };

export const CLIPS = {
  // ---------- the first day: a train, a ferry, a harbour town ----------
  luggage: { s: 6, day: 1, at: '07:50', see: 'suitcase.8 luggage.8 container.4', hear: 'chatter.4', people: '0', move: 0.7, loud: -31 },
  platform_wait: { s: 15, day: 1, at: '07:55', used: true, see: 'train_station.8 people.7 adult.6 luggage.4 structure.5', hear: 'chatter.4', people: '1', move: 1.4, loud: -30 },
  train_in: { s: 12, day: 1, at: '08:05', see: 'train_real.85@3-12 train_station.8 railroad.7 people.6 vehicle.7@3-12', hear: 'train.8@3-12 train_horn.8@4-6', people: '4', cam: 'handheld', move: '4 9@3-9', loud: '-24 -12@3-9' },
  ferry_deck: { s: 14, day: 1, at: '10:20', used: true, see: 'boat.6 watercraft.6 ocean.7 water.8 sky.6 people.7 beach.35@6-7', hear: 'boat_water_vehicle.6 wind_noise_microphone.7', people: '3', cam: 'handheld', move: 5, loud: -20, said: [[2, 5, 'we made it finally on the water']] },
  harbour_wide: { s: 10, day: 1, at: '11:05', place: 'town', see: 'harbour.8 boat.8 watercraft.7 water.8 sky.7', hear: 'water.5', people: '0', move: 0.8, loud: -38, text: ['Fishing boats lie still in a small harbour under a pale sky, no people are visible.', { place_setting: 'small fishing harbour', camera_motion: 'locked', lighting: 'soft morning light' }] },
  gulls: { s: 8, day: 1, at: '11:12', place: 'town', see: 'gull.7@1-6 bird.8@1-6 animal.6@1-6 sky.8 ocean.5', hear: 'bird_squawk.8@1-5 ocean.4', people: '0', cam: 'locked tilt_up@2-5', move: '0.9 5@2-5', loud: -22 },
  rope_hands: { s: 6, day: 1, at: '11:20', place: 'town', used: true, see: 'rope.8 cord.5 wood_processed.4', hear: 'water.4', people: '1', move: 3, loud: -29, text: ['Hands tie a thick rope around an iron post on a pier.', { framing: 'closeup', place_setting: 'wooden pier', action: 'tying a knot' }] },
  street_walk: { s: 18, day: 1, at: '12:10', place: 'town', see: 'street.8 building.8 structure.6 people.8 storefront.5 dog.33@11-12', hear: 'crowd.6 person_walking.5', people: '4', cam: 'handheld', move: 7, loud: -21, said: [[6, 9, 'which way is the hotel']] },
  cafe_two: { s: 22, day: 1, at: '13:30', place: 'town', used: true, see: 'restaurant.6 table.7 cup.7 coffee.7 tableware.6 people.8 adult.7', hear: 'cutlery_silverware.5 laughter.8@15-17', people: '2', who: 'p1 p2', move: 1.6, loud: -24, said: [[3, 6, 'this is the best coffee of the whole trip'], [10, 14, 'my grandmother would have loved this place']] },
  photo_menu: { image: true, day: 1, at: '13:35', place: 'town', see: 'printed_page.8 document.7 handwriting.5', people: '0', text: ['A handwritten menu on a wooden board.', { ocr_signs: ['Fish soup 9', 'Lemon cake 4'], framing: 'closeup' }] },
  cake: { s: 5, day: 1, at: '13:40', place: 'town', see: 'cake_regular.85 dessert.8 food.9 plate.6 fruit.3', hear: 'cutlery_silverware.4', people: '0', cam: 'push_in', move: 2, loud: -30 },
  museum: { s: 16, day: 1, at: '14:50', place: 'town', see: 'museum.7 painting.8 art.7 interior_room.6 people.6@3-16', hear: 'person_walking.4', people: '0 1@3-16', cam: 'locked pan_right@2-12', move: 1.8, loud: -48 },
  church_bell: { s: 12, day: 1, at: '15:00', place: 'town', see: 'belltower.8 tower.8 building.8 sky.7', hear: 'church_bell.9@2-9 bell.8@2-9', people: '0', cam: 'locked tilt_up@0-4', move: '0.8 4@0-4', loud: '-34 -17@2-9' },
  alley_cat: { s: 9, day: 1, at: '16:20', place: 'town', see: 'cat.9 adult_cat.8 feline.8 animal.8 alley.5 brick.4', people: '0', cam: 'push_in', move: 2.2, loud: -43, text: ['A grey cat sits on stone steps in a narrow alley and licks its paw.', { place_setting: 'narrow stone alley', camera_motion: 'push_in' }] },
  boy_in_boat: { s: 11, day: 1, at: '16:50', see: 'boat.7 watercraft.6 water.6 child.5 people.6', hear: 'water.5 engine.4', people: '1', move: 1.9, loud: -37, text: ['A boy sleeps on the bench of a moving boat.', { action: 'sleeping', place_setting: 'open boat' }] },
  bus_window: { s: 16, day: 1, at: '17:40', used: true, see: 'window.7 vehicle.6 road.6 tree.7 land.5 ocean.31@2-3', hear: 'bus.7 engine.6', people: '0', cam: 'pan_left', move: 9, loud: -23 },
  sunset_pier: { s: 20, day: 1, at: '20:50', place: 'town', see: 'sunset_sunrise.9 ocean.8 water.8 sky.9 pier.6 people.5@8-20', hear: 'sea_waves.7 ocean.6', people: '0 2@8-20', move: 0.9, loud: -36, light: 70, text: ['The sun goes down behind the sea while a couple walks out along a wooden pier.', { place_setting: 'wooden pier by the sea', lighting: 'orange dusk light', camera_motion: 'locked' }] },
  sunset_plain: { s: 9, day: 1, at: '20:58', place: 'town', used: true, see: 'sunset_sunrise.9 ocean.7 water.7 sky.9', hear: 'sea_waves.7', people: '0', move: 0.6, loud: -35, light: 75 },
  night_street: { s: 11, day: 1, at: '22:30', place: 'town', see: 'street.7 night_sky.5 lamppost.7 light.6 building.6 people.5 fire.36@3-5', hear: 'music.45', people: '1', move: 1.7, loud: -27, light: 26 },
  hotel_room: { s: 10, day: 1, at: '23:10', place: 'town', see: 'bedroom.8 bed.8 interior_room.7 furniture.6 people.7 adult.6', people: '1', who: 'p2', move: 1.5, loud: -33, light: 60, said: [[2, 6, 'I cannot feel my feet any more']] },

  // ---------- the second day: a lake, a trail, a ridge, a beach, a fire ----------
  tent_dawn: { s: 13, day: 2, at: '06:20', place: 'lake', see: 'tent.9 camping.8 grass.7 tree.5 land.6', hear: 'bird_chirp_tweet.8 bird.7', people: '0', move: 0.6, loud: -41, light: 80, text: ['Dew on an orange tent at first light, a pair of boots stands outside.', { place_setting: 'grassy campsite', lighting: 'cool dawn light' }] },
  lake_mist: { s: 15, day: 2, at: '06:45', place: 'lake', used: 'whole', see: 'lake.8 water_body.8 water.8 haze.6 tree.5 ocean.34', hear: 'bird_chirp_tweet.5@8-12', people: '0', move: 0.5, loud: -44, light: 95 },
  stove: { s: 12, day: 2, at: '07:10', place: 'lake', used: true, see: 'camping.6 stove.7 pot_cooking.6 flame.5 people.6 adult.6', hear: 'boiling.6@5-12', people: '1', move: 2, loud: -34, text: ['A woman boils water on a small gas stove and warms her hands.', { action: 'boiling water', place_setting: 'campsite', expression: 'content' }] },
  photo_lake: { image: true, day: 2, at: '08:00', place: 'lake', see: 'lake.8 water_body.8 water.8 mountain.8 sky.7', people: '0' },
  lake_pair: { s: 24, day: 2, at: '08:15', place: 'lake', see: 'lake.7 water_body.7 water.8 rocks.6 people.7 adult.7 ocean.36', hear: 'water.5', people: '2', who: 'p1 p2', move: 0.9, loud: -42 },
  lake_pair_film: { s: 18, day: 2, at: '08:30', place: 'lake', used: true, see: 'lake.7 water_body.7 water.8 rocks.5 people.7 adult.7', hear: 'water.5', people: '2', who: 'p1 p2', move: 1, loud: -41 },
  lake_pair_held: { s: 16, day: 2, at: '08:40', place: 'lake', held: true, see: 'lake.8 water_body.8 water.9 people.8', hear: 'water.5', people: '2', who: 'p1 p2', move: 0.7, loud: -43 },
  map_talk: { s: 14, day: 2, at: '09:00', place: 'lake', see: 'map.8 table.6 people.7 adult.7', people: '2', who: 'p2 p3', move: 2.4, loud: -26, said: [[1, 4, 'if we leave now we reach the lake before noon']] },
  rowing: { s: 14, day: 2, at: '09:15', place: 'lake', see: 'rowboat.8 boat.8 watercraft.7 lake.7 water_body.7 water.8 people.6', hear: 'rowboat_canoe_kayak.7', people: '1', move: 1.1, loud: -39 },
  car_inside: { s: 19, day: 2, at: '09:40', see: 'automobile.7 vehicle.8 car_seat.5 people.7 adult.7', hear: 'music.8@9-19 engine_idling.4', people: '2', who: 'p2 p3', cam: 'handheld', move: 6, loud: '-22 -17@9-19', said: [[5, 9, 'turn the music up']] },
  car_road: { s: 15, day: 2, at: '10:05', used: true, see: 'automobile.8@4-11 vehicle.8@4-11 road.9 land.6 tree.5', hear: 'car_passing_by.8@6-9', people: '0', cam: 'locked pan_right@5-9', move: '1 8@5-9', loud: '-33 -19@6-9' },
  lake_swim: { s: 17, day: 2, at: '11:20', place: 'lake', see: 'lake.6 water_body.6 water.9 swimming.7 people.8 recreation.5', hear: 'liquid_splashing.8 children_shouting.7@2-9 laughter.8@9-12', people: '4', cam: 'handheld', move: 11, loud: -14, said: [[4, 6, 'it is freezing']] },
  lake_jump: { s: 6, day: 2, at: '11:25', place: 'lake', used: true, see: 'diving.6@1-4 lake.6 water.8 rocks.6 people.6@0-3', hear: 'liquid_splashing.9@3-5', people: '0 1@0-3', cam: 'handheld', move: 14, loud: '-28 -12@3-5', text: ['A boy jumps off a rock into the lake.', { action: 'jumping into the water', place_setting: 'rocky lake shore' }] },
  shaky_run: { s: 8, day: 2, at: '11:40', place: 'lake', see: 'trail.5 grass.6 land.5', hear: 'breathing.6 person_running.6', people: '0', cam: 'whip_pan@2-4 handheld', move: 19, loud: -22, dull: true },
  flower_bee: { s: 7, day: 2, at: '12:40', see: 'flower.9 blossom.8 plant.8 insect.6@2-6 bee.6@2-6', hear: 'bee_buzz.7@2-6', people: '0', cam: 'push_in', move: 1.9, loud: -40 },
  trail_walk: { s: 26, day: 2, at: '13:00', see: 'trail.8 hiking.8 forest.7 tree.8 backpack.7 people.8 dog.41@2-4', hear: 'person_walking.7', people: '2', who: 'p2@8-20', cam: 'handheld', move: 6, loud: -29, said: [[8, 12, 'how far is it to the top']] },
  ridge_pan: { s: 14, day: 2, at: '14:10', see: 'mountain.9 hill.7 sky.8 land.7 cloudy.6', hear: 'wind.8', people: '0', cam: 'locked pan_right@3-12', move: 1.9, loud: -26, text: ['A long ridge under broken cloud, the valley far below.', { place_setting: 'mountain ridge', camera_motion: 'pan', framing: 'extreme_wide' }] },
  ridge_drone: { s: 20, day: 2, at: '14:30', used: true, drone: true, see: 'mountain.9 hill.6 sky.7 land.8 cloudy.5', hear: '', people: '0', cam: 'push_in', move: 3, loud: -60 },
  ridge_group: { s: 9, day: 2, at: '14:45', see: 'mountain.7 sky.8 people.9 adult.8 backpack.5', hear: 'cheering.7@4-7 wind.6', people: '3', who: 'p1 p2 p3', cam: 'handheld', move: 5, loud: -16, said: [[1, 4, 'everybody look here']] },
  waterfall: { s: 13, day: 2, at: '15:50', see: 'waterfall.9 water.9 rocks.8 creek.4', hear: 'waterfall.9 water.7', people: '0', cam: 'locked tilt_down@2-8', move: 9, loud: -11 },
  bridge_coat: { s: 10, day: 2, at: '16:20', see: 'bridge.8 river.6 creek.5 water.6 tree.7 people.6@4-10', hear: 'stream_burbling.7', people: '0 1@4-10', move: 1.6, loud: -31, text: ['A man in a yellow raincoat crosses a wooden bridge over a stream.', { wardrobe: 'yellow raincoat', place_setting: 'forest stream', action: 'walking across a bridge' }] },
  dog_beach: { s: 12, day: 2, at: '17:20', see: 'dog.9 canine.9 animal.8 beach.8 sand.8 ocean.6 water.6', hear: 'dog_bark.8@7-9 dog.7@7-9 ocean.5', people: '0', cam: 'pan_left@2-8 handheld', move: 9, loud: -20, text: ['A brown dog races along the sand after a stick.', { action: 'running', place_setting: 'sandy beach' }] },
  dog_sofa: { s: 8, day: 2, at: '21:40', see: 'dog.9 canine.8 animal.8 sofa.8 furniture.7 interior_room.6', people: '0', move: 0.3, loud: -50, light: 60 },
  fire_guitar: { s: 28, day: 2, at: '22:15', place: 'lake', see: 'fire.9 flame.8 night_sky.6 people.7 guitar.6@5-28 musical_instrument.6@5-28', hear: 'fire_crackle.6 guitar.8@5-28 music.8@5-28 singing.8@12-25', people: '4', move: 3, loud: -22, light: 28, text: ['Friends sit round a campfire, one of them plays guitar.', { action: 'playing guitar and singing', place_setting: 'campsite at night', lighting: 'warm firelight in the dark' }] },
  stars: { s: 10, day: 2, at: '23:30', place: 'lake', see: 'night_sky.9 sky.8 tree.5', hear: 'cricket_chirp.8 insect.7', people: '0', move: 0.2, loud: -45, light: 12, text: ['Stars over black trees.', { lighting: 'night' }] },

  // ---------- the third day: rain, a farm, a fair, a party ----------
  rain_tent: { s: 11, day: 3, at: '02:10', place: 'lake', see: 'tent.6 textile.5', hear: 'rain.9 raindrop.8', people: '0', move: 0.7, loud: -25, light: 9 },
  fisherman: { s: 17, day: 3, at: '05:40', see: 'fishing.8 river.7 water.8 people.6 adult.6 tree.5', hear: 'stream_burbling.5', people: '1', move: 0.9, loud: -45, light: 85, text: ['An old man stands knee deep in the river and casts a line.', { action: 'casting a fishing line', place_setting: 'shallow river' }] },
  bakery: { s: 12, day: 3, at: '08:50', used: true, see: 'bread.9 baked_goods.8 food.8 interior_shop.7 people.6', hear: 'chatter.5', people: '1', move: 2.2, loud: -28 },
  bike_road: { s: 13, day: 3, at: '09:30', see: 'bicycle.8 cycling.8 road.7 people.7 vehicle.4 tree.5', hear: 'bicycle.6 wind.4', people: '1', cam: 'pan_left@2-10 locked', move: 7, loud: -25 },
  market: { s: 21, day: 3, at: '10:30', see: 'fruit.8 vegetable.7 food.7 crowd.7 people.8 storefront.5 dog.33@4-5', hear: 'crowd.8 chatter.7', people: '4', cam: 'handheld', move: 6, loud: -19, said: [[12, 15, 'two kilos of cherries please']], text: ['Stalls with fruit and cheese, a crowd moves between them.', { place_setting: 'open air market', action: 'people shopping' }] },
  cherries: { s: 5, day: 3, at: '10:34', used: true, see: 'cherry.9 fruit.9 berry.6 food.8', people: '0', cam: 'push_in', move: 1.8, loud: -24 },
  sheep: { s: 14, day: 3, at: '11:15', place: 'fair', see: 'sheep.9 animal.9 mammal.7 farm.7 grass.8 land.6', hear: 'sheep_bleat.8@3-11', people: '0', move: 2.6, loud: -28 },
  tractor: { s: 9, day: 3, at: '11:30', place: 'fair', see: 'tractor.9 vehicle.8 machine.7 farm.6 people.5', hear: 'engine_idling.8 engine.8', people: '1', move: 3.5, loud: -15 },
  horse_girl: { s: 16, day: 3, at: '12:00', place: 'fair', see: 'horse.9 animal.8 equestrian.8 child.6 people.7 fence.5', hear: 'horse_clip_clop.8', people: '1', cam: 'pan_right', move: 6, loud: -27, text: ['A girl rides a white horse around a ring.', { action: 'riding', place_setting: 'riding ring' }] },
  old_man: { s: 30, day: 3, at: '13:10', place: 'fair', see: 'people.9 adult.9 eyeglasses.4', people: '1', who: 'p4', close: true, move: 1.3, loud: -23, said: [[2, 9, 'I was born in the house behind the church'], [12, 20, 'in the winter of sixty three the whole bay was frozen']] },
  baby: { s: 9, day: 3, at: '14:00', place: 'fair', see: 'baby.9 child.8 people.8', hear: 'baby_laughter.8@2-6 laughter.7@2-6', people: '1', close: true, move: 2.4, loud: -30 },
  photo_group: { image: true, day: 3, at: '14:20', place: 'fair', see: 'people.9 adult.8 tree.5 outdoor.7', people: '6' },
  kite: { s: 10, day: 3, at: '15:10', place: 'fair', see: 'kite.8 sky.9 blue_sky.8 people.4@0-4', hear: 'wind.7', people: '0 1@0-4', cam: 'handheld', move: 3, loud: -27 },
  ice_cream: { s: 7, day: 3, at: '15:30', place: 'fair', see: 'ice_cream.9 frozen_dessert.8 dessert.8 food.8 people.6', people: '1', move: 2.8, loud: -26, said: [[1, 3, 'it is melting']] },
  bubbles: { s: 11, day: 3, at: '16:40', place: 'fair', see: 'child.8 people.9 grass.7 park.6 recreation.5', hear: 'children_shouting.8 giggling.8@3-8 laughter.7@3-8', people: '5', cam: 'handheld', move: 8, loud: -18, text: ['Children chase soap bubbles across a lawn.', { action: 'chasing bubbles', place_setting: 'green lawn' }] },
  umbrella: { s: 13, day: 3, at: '18:10', see: 'umbrella.9 street.7 people.7 building.5', hear: 'rain.8 raindrop.6', people: '2', move: 2.7, loud: -24, light: 70, text: ['Two people share a red umbrella on a wet street.', { place_setting: 'wet city street', lighting: 'grey overcast light' }] },
  rain_window: { s: 10, day: 3, at: '18:20', used: true, see: 'window.8 liquid.4', hear: 'raindrop.7 rain.6', people: '0', move: 1.2, loud: -38, light: 60, text: ['Rain runs down a window, the garden outside is a blur.', { place_setting: 'indoors by a window', lighting: 'grey light' }] },
  thunder: { s: 9, day: 3, at: '18:30', see: 'cloudy.9 storm.7 sky.8 lightning.5@3-4', hear: 'thunder.9@3-6 thunderstorm.8@3-6', people: '0', move: 0.9, loud: '-35 -18@3-6', light: 45 },
  ferris: { s: 15, day: 3, at: '19:30', place: 'fair', see: 'ferris_wheel.9 amusement_park.8 fairground.8 people.7 crowd.6 sky.6', hear: 'music.7 crowd.7 screaming.7@8-10', people: '5', cam: 'tilt_up@0-6 handheld', move: 10, loud: -13 },
  toast: { s: 10, day: 3, at: '20:10', place: 'fair', see: 'wine.7 drinking_glass.8 table.7 people.9 adult.8 celebration.6', hear: 'glass_clink.8@4-5 cheering.7@5-7', people: '6', move: 4, loud: -17, said: [[2, 4, 'to the long way home']], text: ['Six friends raise their glasses over a long table.', { action: 'toasting', expression: 'laughing' }] },
  singer: { s: 25, day: 3, at: '20:40', place: 'fair', see: 'singer.8 performance.8 microphone.7 spotlight.6 people.8 music.5', hear: 'singing.9 music.9', people: '1', move: 2.5, loud: -12, light: 40 },
  dance_film: { s: 23, day: 3, at: '21:20', place: 'fair', used: true, see: 'dancing.9 people.9 crowd.7 concert.5 fire.4@2-6', hear: 'music.9 cheering.6@10-15', people: '5', cam: 'handheld', move: 13, loud: -9, light: 35 },
  dance_wild: { s: 19, day: 3, at: '21:35', place: 'fair', see: 'dancing.9 people.9 crowd.7 nightclub.5', hear: 'music.9 laughter.7@11-14', people: '5', cam: 'handheld whip_pan@5-7', move: 16, loud: -10, light: 33 },
  fireworks: { s: 12, day: 3, at: '23:00', place: 'fair', used: true, see: 'fireworks.95 pyrotechnics.9 night_sky.8 light.5', hear: 'fireworks.9 boom.7', people: '0', move: 8, loud: -10, light: 22, text: ['Fireworks burst over the roofs.', { lighting: 'night' }] },
  fireworks_faces: { s: 8, day: 3, at: '23:05', place: 'fair', see: 'people.9 adult.8 light.5', hear: 'fireworks.8', people: '2', who: 'p1 p3', close: true, move: 3, loud: -14, light: 30 },
  pocket: { s: 4, day: 3, at: '23:20', see: '', hear: '', people: '0', move: 0.1, loud: -52, light: 2, dull: true },
  // Nobody has looked at this one yet.
  unread: { s: 20, day: 3, at: '23:40', unread: true },
};
export const clipId = (name) => `a${String(Object.keys(CLIPS).indexOf(name) + 1).padStart(16, '0')}`;
export const clipName = (id) => Object.keys(CLIPS)[Number(id.slice(1)) - 1] ?? null;

// 'a.8 b.5@2-6' -> [{ name, x, from, to }], and 'word 2@3-9' the same with x where a number stands.
const parts = (list, s) => String(list ?? '').split(' ').filter(Boolean).map((w) => {
  const [, what, from, to] = /^([^@]+)(?:@(\d+)-(\d+))?$/.exec(w);
  return { what, from: from === undefined ? 0 : Number(from), to: to === undefined ? s : Number(to), all: from === undefined };
});
const names = (list, s) => parts(list, s).map((p) => { const [, name, x] = /^([a-z_]+)(\.\d+)$/.exec(p.what); return { ...p, name, x: Number(x) }; });
// What holds at a second: the last said of it wins over what holds all through.
const at = (list, t) => { let out = null; for (const p of list) if (t >= p.from && t < p.to && (out === null || !p.all)) out = p.what; return out; };
const CAM = { locked: [0, 0, 0], pan_right: [0.2, 0.01, 0], pan_left: [-0.2, 0.01, 0], tilt_up: [0.01, 0.16, 0], tilt_down: [0.01, -0.16, 0], push_in: [0, 0, -0.2], pull_out: [0, 0, 0.2], whip_pan: [0.9, 0.1, 0] };
const camera = (kind, t) => CAM[kind] ?? [t % 2 ? 0.05 : -0.05, t % 3 ? 0.04 : -0.04, 0];
// A face as a list of numbers, the same person's nearly the same each time.
const face = (who, t) => Array.from({ length: 8 }, (_, i) => Math.round(((i === Number(who.slice(1)) ? 1 : 0) + 0.02 * Math.sin(t * 7 + i)) * 1e4) / 1e4);

// Puts the film in the store of a cut0 that runs (startTestDaemon): { project, song, owner, version }.
// owner(op, input) does an act of the person.
export function makeAskFilm(store, project = 'film') {
  const E = Object.fromEntries(['probe', 'meta', 'vision', 'vlm', 'sound', 'speech', 'motion', 'loudness'].map((n) => [n, extractorActor(n, n, '1')]));
  const owner = (op, input = {}) => { const b = store.ownerBegin([{ op, project, ...input }], null); return store.ownerFinish({ challenge: b.challenge, events: b.events }); };
  store.createProject(DAEMON, { id: project, title: 'A long weekend' });
  owner('setting', { name: 'vision.faces', value: true });
  owner('setting', { name: 'share.speech', value: true });
  owner('setting', { name: 'share.private', value: true });
  for (const [name, c] of Object.entries(CLIPS)) {
    const id = clipId(name);
    const s = c.image ? 1 : c.s;
    store.recordAsset(E.probe, project, { id, path: `/made-up/day ${c.day}/CLIP_${id.slice(-4)}.${c.image ? 'jpg' : 'mov'}`, type: c.image ? 'image' : 'video', probe: { type: c.image ? 'image' : 'video', bytes: 1000, width: 1920, height: 1080, ...(c.image ? {} : { duration: s, duration_exact: String(s), fps: 25, rate: '25', frames: s * 25, codec: 'hevc', audio: 'aac' }) } });
    if (c.unread) continue;
    const run = (env, items, params = {}) => store.atomic(() => store.observe(store.startRun(env, project, { asset: id, params }), items));
    const place = PLACES[c.place];
    run(E.meta, [
      { name: 'meta.taken', value: { time: `${DAYS[c.day - 1]}T${c.at}:00+02:00`, day: DAYS[c.day - 1] } },
      { name: 'meta.camera', value: c.drone ? { make: 'MadeAir', model: 'Drone 3' } : { make: 'MadeCam', model: 'MC-1' } },
      ...(place ? [{ name: 'meta.place', class: 'N', value: { lat: place[1], lon: place[2] } }] : []),
    ]);
    const [see, hear, people, who, cam, move, loud] = [names(c.see, s), names(c.hear, s), parts(c.people, s), parts(c.who, s), parts(c.cam ?? 'locked', s), parts(c.move, s), parts(c.loud, s)];
    const seconds = Array.from({ length: s }, (_, t) => t);
    const looks = seconds.map((t) => ({
      t, labels: see.filter((x) => t >= x.from && t < x.to).map((x) => [x.name, x.x]).sort((a, b) => b[1] - a[1]), people: Number(at(people, t)),
      faces: who.filter((x) => t >= x.from && t < x.to).length, aesthetics: c.dull ? -0.4 : 0.2, utility: !!c.dull,
      ...(c.image ? {} : { moves: camera(at(cam, t), t).slice(0, 2), grow: camera(at(cam, t), t)[2] }),
      quality: { sharpness: c.dull ? 3 : 30, luma_mean: c.light ?? 125, warmth: /sunset|fire\./.test(c.see) ? 0.3 : 0.02, saturation: 0.3 },
    }));
    const faces = seconds.map((t) => ({ t, faces: who.filter((x) => t >= x.from && t < x.to).map((x, i) => ({ print: face(x.what, t), box: [0.1 + 0.3 * i, 0.2, c.close ? 0.2 : 0.07, c.close ? 0.3 : 0.1] })) })).filter((f) => f.faces.length);
    run(E.vision, [{ name: 'vision.frames', value: { frames: looks } }, { name: 'vision.people', value: { max: Math.max(...looks.map((f) => f.people)), frames_with_people: looks.filter((f) => f.people).length } }, ...(who.length ? [{ name: 'vision.faces', value: { frames: faces } }] : [])], { every_s: 1 });
    if (c.text) run(E.vlm, [{ name: 'vlm.shot', about: { asset: id, in: 0, out: s }, value: { shot_description: c.text[0], action: '', framing: 'wide', camera_motion: '', place_setting: '', backend: 'local', ...c.text[1] }, text: c.text[0] }], { backend: 'local', pass: 'clip' });
    if (c.image) continue;
    const talk = (t) => (c.said ?? []).some(([a, b]) => t >= a && t < b);
    run(E.sound, [
      { name: 'sound.windows', value: { windows: seconds.map((t) => ({ t, d: 1, speech: talk(t) ? 0.9 : 0.02, top: [...(talk(t) ? [['speech', 0.9]] : []), ...hear.filter((x) => t >= x.from && t < x.to).map((x) => [x.name, x.x])].sort((a, b) => b[1] - a[1]).slice(0, 5) })) } },
      { name: 'sound.speech', value: { spans: (c.said ?? []).map(([a, b]) => [a, b]), seconds: (c.said ?? []).reduce((n, [a, b]) => n + b - a, 0), gate: 0.5 } },
    ]);
    const steps = (list, step, wave) => Array.from({ length: Math.round(s / step) }, (_, k) => Math.round((Number(at(list, k * step)) + wave * Math.sin(k)) * 100) / 100);
    run(E.motion, [{ name: 'motion.ydif', value: { times: Array.from({ length: s * 5 }, (_, k) => k / 5), values: steps(move, 0.2, 0.05) } }, { name: 'motion.held', value: { count: 0, frames: [] } }]);
    const level = steps(loud, 0.5, 0.5);
    run(E.loudness, [{ name: 'loudness.momentary', value: { t0: 0.4, step: 0.5, values: level } }, { name: 'loudness.summary', value: { integrated: Math.round(10 * Math.log10(level.reduce((n, x) => n + 10 ** (x / 10), 0) / level.length) * 10) / 10, lra: 5, true_peak: -3, unit: 'LUFS' } }]);
    if (c.said) run(E.speech, c.said.map(([a, b, text]) => ({ name: 'speech.text', class: 'P', about: { asset: id, in: a, out: b }, value: { text, words: text.split(' ').map((w, i, all) => [a + ((b - a) * i) / all.length, a + ((b - a) * (i + 1)) / all.length, w]), locale: 'en-US', speaker: 'speaker-1' }, text })), { locale: 'en-US' });
  }
  const song = 'a00000000000000ff';
  store.recordAsset(E.probe, project, { id: song, path: '/made-up/songs/way-home.wav', type: 'audio', probe: { type: 'audio', bytes: 1000, duration: 120, duration_exact: '120', codec: 'pcm_s16le', audio: 'pcm_s16le' } });
  for (const [name, c] of Object.entries(CLIPS)) if (c.held) owner('hold', { asset: clipId(name), hold: true });
  // The film: one part whose version plays every clip that is used, from its first second to its fifth, and one of them whole.
  owner('scene', { action: 'add', name: 'The weekend' });
  const scene = store.sceneRows(project).find((r) => r.id !== 'film' && r.status === 'live').id;
  const version = store.addBranch(agentActor('editor', { tool: 'made', version: '1' }), project, { scene, label: 'The weekend v1', rationale: 'Made up: in the order it was filmed.', ranges: Object.entries(CLIPS).filter(([, c]) => c.used).map(([name, c]) => ({ asset: clipId(name), in: 0, out: c.used === 'whole' ? c.s : Math.min(5, c.s) })) });
  owner('story_pick', { choice: `versions:${scene}`, option: version.id });
  for (const [place, lat, lon] of Object.values(PLACES)) owner('name_place', { cell: `${lat.toFixed(1)},${lon.toFixed(1)}`, name: place });
  // Three of the four people have a name, each given to a face of theirs, as it is on the page.
  for (const [who, name] of Object.entries(NAMES)) {
    const [clip, c] = Object.entries(CLIPS).find(([, x]) => x.who?.split(' ').some((w) => w.startsWith(who)));
    const i = c.who.split(' ').findIndex((w) => w.startsWith(who));
    const face = { asset: clipId(clip), t: 0, box: [0.1 + 0.3 * i, 0.2, c.close ? 0.2 : 0.07, c.close ? 0.3 : 0.1] };
    owner('name_person', { person: 'person-1', face, name });
  }
  return { project, song, owner, version: version.id };
}
