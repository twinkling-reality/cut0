// What cut0 says for the names macOS gives to what it sees in a picture and hears in a sound. Most of
// them read as English once a space stands for each underscore. The ones below do not: two things in one
// name, a code, a word few people use. What is stored keeps macOS's own name, and a search finds a clip
// by that name and by the word here. A name that is not in the list, also one macOS adds later, is said
// as it stands, with spaces. The daemon reads this file too (src/footage/common.mjs).
const SEEN = {
  adult_cat: 'cat', alligator_crocodile: 'alligator or crocodile', arachnid: 'spider or scorpion',
  arthropods: 'insect, spider or crab', atm: 'ATM', atv: 'quad bike',
  australian_shepherd: 'Australian shepherd', ballgames: 'ball games', balloon_hotair: 'hot-air balloon',
  basket_container: 'basket', bathroom_room: 'bathroom', belltower: 'bell tower', bellydance: 'belly dance',
  bernese_mountain: 'Bernese mountain dog', brass_music: 'brass instrument', cableway: 'cable car',
  cake_regular: 'cake', candy_other: 'candy', cd: 'CD', celestial_body_other: 'celestial body',
  cephalopod: 'octopus or squid', cetacean: 'whale or dolphin', chair_other: 'chair', chihuahua: 'Chihuahua',
  christmas_decoration: 'Christmas decoration', christmas_tree: 'Christmas tree',
  consumer_electronics: 'electronics', conveyance: 'transport', cosmetic_tool: 'make-up tool',
  coyote_wolf: 'coyote or wolf', crane_construction: 'construction crane', cricket_sport: 'playing cricket',
  deejay: 'DJ', diskette: 'floppy disk', doberman: 'Doberman', domicile: 'home', drone_machine: 'drone',
  easter_egg: 'Easter egg', engine_vehicle: 'motor vehicle', equestrian: 'horse riding',
  extinguisher: 'fire extinguisher', fencing_sport: 'fencing', ferris_wheel: 'Ferris wheel',
  firetruck: 'fire truck', fishtank: 'fish tank', flipchart: 'flip chart', formula_one_car: 'Formula One car',
  gastropod: 'snail or slug', german_shepherd: 'German shepherd', glove_other: 'glove', go_kart: 'go-kart',
  grand_prix: 'Grand Prix', hangglider: 'hang glider', hardhat: 'hard hat', hotdog: 'hot dog',
  house_single: 'house', interior_room: 'room', interior_shop: 'inside a shop',
  irish_wolfhound: 'Irish wolfhound', iron_clothing: 'clothes iron', jack_o_lantern: "jack-o'-lantern",
  jack_russell_terrier: 'Jack Russell terrier', jetski: 'jet ski', jockey_horse: 'horse and jockey',
  kitchen_room: 'kitchen', laundry_machine: 'washing machine', lifejacket: 'life jacket',
  mandarine: 'mandarin', megalith: 'standing stone', nascar: 'NASCAR', newfoundland: 'Newfoundland dog',
  organ_instrument: 'organ', pepper_veggie: 'peppers', peregrine: 'peregrine falcon', piggybank: 'piggy bank',
  ping_pong: 'ping-pong', play_card: 'playing cards', pomeranian: 'Pomeranian', pot_cooking: 'cooking pot',
  raptor: 'bird of prey', raw_glass: 'glass', road_other: 'road', roe: 'fish roe',
  rollercoaster: 'roller coaster', rollerskates: 'roller skates', rollerskating: 'roller skating',
  rottweiler: 'Rottweiler', saint_bernard: 'Saint Bernard', santa_claus: 'Santa Claus', seabass: 'sea bass',
  sealion: 'sea lion', shellfish_prepared: 'shellfish dish', slide_toy: 'playground slide',
  smoking_item: 'cigarette or pipe', snake_other: 'snake', spareribs: 'spare ribs',
  speakers_music: 'loudspeakers', spiderweb: 'spider web', sportscar: 'sports car', springroll: 'spring roll',
  squash_sport: 'playing squash', steamer_cookware: 'steamer', stir_fry: 'stir-fry',
  straw_drinking: 'drinking straw', straw_hay: 'straw or hay', submarine_water: 'submarine',
  sunhat: 'sun hat', sunset_sunrise: 'sunset or sunrise', suv: 'SUV', swing_playground: 'playground swing',
  tea_drink: 'tea', timepiece: 'clock or watch', track_rail: 'train track', train_real: 'train',
  train_toy: 'toy train', ungulates: 'hoofed animal', vacuum: 'vacuum cleaner', vehicle_toy: 'toy vehicle',
  videogame: 'video game', water_body: 'water', waterpolo: 'water polo', watersport: 'water sport',
  waterways: 'waterway', weight_scale: 'scales', wood_natural: 'natural wood', wood_processed: 'sawn wood',
  woodwind: 'woodwind instrument', yolk: 'egg yolk',
};
const HEARD = {
  bathtub_filling_washing: 'water in a bath', bird_chirp_tweet: 'bird chirp', bird_vocalization: 'bird call',
  boat_water_vehicle: 'boat', chuckle_chortle: 'chuckle', crumpling_crinkling: 'crumpling',
  crying_sobbing: 'crying', cutlery_silverware: 'cutlery', disc_scratching: 'record scratching',
  dishes_pots_pans: 'dishes and pans', dog_bow_wow: 'dog bark', door_sliding: 'sliding door',
  drawer_open_close: 'drawer', engine_accelerating_revving: 'engine revving', french_horn: 'French horn',
  gunshot_gunfire: 'gunshot', hammond_organ: 'Hammond organ', hi_hat: 'hi-hat',
  horse_clip_clop: 'horse hooves', keyboard_musical: 'musical keyboard',
  liquid_filling_container: 'filling a container', liquid_trickle_dribble: 'liquid trickling',
  marimba_xylophone: 'marimba or xylophone', mechanical_fan: 'fan', motorboat_speedboat: 'motorboat',
  pigeon_dove_coo: 'pigeon coo', power_windows: 'car window', ratchet_and_pawl: 'ratchet',
  rattle_instrument: 'rattle', reverse_beeps: 'reversing beeps', rowboat_canoe_kayak: 'rowboat or canoe',
  sink_filling_washing: 'water in a sink', slap_smack: 'slap', steel_guitar_slide_guitar: 'slide guitar',
  subway_metro: 'subway', telephone_bell_ringing: 'telephone ringing', thump_thud: 'thud',
  tick_tock: 'clock ticking', typing_computer_keyboard: 'typing on a keyboard', violin_fiddle: 'violin',
  water_tap_faucet: 'running tap', whale_vocalization: 'whale call', whoosh_swoosh_swish: 'whoosh',
  wind_noise_microphone: 'wind on the microphone', wind_rustling_leaves: 'leaves in the wind',
};
export const LABEL_WORDS = new Map(Object.entries({ ...SEEN, ...HEARD }));

// A name with spaces for its underscores, and nothing else changed.
export const spaced = (s) => String(s ?? '').replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
const named = (s) => spaced(s).toLowerCase().replace(/ /g, '_');
// The words here by themselves, so that one that is asked for again stays as it is, capitals too.
const WORDS = new Map([...LABEL_WORDS.values()].map((w) => [named(w), w]));
// The names of one film are few and are asked for once for every picture they are seen in, so what was said of one is kept.
const keptBy = (say, most = 5000) => { const had = new Map(); return (label) => { let word = had.get(label); if (word === undefined) { word = say(label); if (had.size >= most) had.clear(); had.set(label, word); } return word; }; };
export const plainLabel = keptBy((label) => LABEL_WORDS.get(named(label)) ?? WORDS.get(named(label)) ?? spaced(label));
// Several at once, each word once: two names can have the same word.
export const plainLabels = (labels) => [...new Set(labels.map(plainLabel))].filter(Boolean);
// The ways somebody says it aloud: a double word by each of its halves.
const DOUBLE = new Set([...LABEL_WORDS.values()].filter((w) => w.includes(' or ')));
export const sayings = (label) => (DOUBLE.has(label) ? label.split(/, | or /) : [label]);
// What somebody in the footage is called: the name given to them, else "Person 3", by the number they have
// (src/people.mjs). The views and what an agent reads say the same one.
export const whoIs = (row) => row.name ?? (/^person-\d+$/.test(row.id) ? `Person ${row.id.slice(7)}` : row.label);
// What tells one thing from another: the names with the same word are one thing.
export const labelKey = keptBy((label) => named(plainLabel(label)));
