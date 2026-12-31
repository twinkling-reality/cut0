// What everyday words have to do with each other, so that a puppy on the couch is found where macOS says dog
// and sofa. Ordinary English for ordinary footage, in this one list, looked up on this Mac: no model and no
// network. A name of macOS is written as macOS has it (macos-names.mjs), with its underscores.
import { LABEL_WORDS } from '../board/label-words.js';
import { stem, wordsIn } from './common.mjs';
import { SEEN_NAMES, HEARD_NAMES } from './macos-names.mjs';
import { MISHAPS } from './mishaps.mjs';

// Words that say the same, a line each.
const SAME = `
child kid toddler youngster schoolchild
baby infant newborn
man guy gentleman bloke dude fellow
woman lady
boy lad
girl lass
grandmother grandma granny nana
grandfather grandpa grandad
mother mum mom mama
father dad papa
old elderly aged
crowd audience
dog puppy pup canine hound doggy
cat kitten kitty feline adult_cat
horse pony foal stallion mare
cow cattle calf bull
sheep lamb
chicken hen rooster
pig piglet hog
gull seagull
rabbit bunny
butterfly moth
insect bug
sofa couch settee chaise
armchair recliner
carpet rug
television tv telly
refrigerator fridge
phone telephone smartphone mobile cellphone
laptop notebook macbook
stove cooker hob
oven kitchen_oven
pot saucepan pot_cooking
cup mug
backpack rucksack knapsack
luggage suitcase baggage
automobile car auto
bicycle bike cycling cyclist cycle
motorcycle motorbike moped scooter
truck lorry semi_truck pickup
van minivan
motorhome camper campervan caravan rv
train train_real railway railroad locomotive
airplane plane aeroplane jet aircraft airliner
helicopter chopper
ocean sea
creek stream brook
river
forest woods woodland
tree
ridge crest
summit peak mountaintop
beach seaside
shore shoreline coast coastline seashore
sunset sunset_sunrise sundown dusk nightfall
sunrise sunset_sunrise dawn daybreak
cloudy cloud overcast
haze fog mist foggy misty hazy
snow snowy
storm thunderstorm tempest
rain raindrop raining rainy drizzle downpour shower_rain
thunder thunderstorm
lightning
waterfall cascade
flower blossom bloom
field meadow pasture
grass lawn
trail path footpath track
wooden wood_processed planks plank timber
road road_other highway motorway lane
street alley
cliff bluff
sand
sand_dune dune
night_sky stars starry stargazing
moon moonlight
run jog sprint dash person_running
race dash
walk stroll wander amble person_walking
hike hiking trek ramble
swim swimming bathe
jump leap hop
dive diving plunge
dance dancing
sing singing singer vocal
laugh laughter giggle chuckle giggling chuckle_chortle belly_laugh snicker
cry weep sob crying_sobbing
eat dine feast munch chew chewing
drink sip gulp
cook prepare
sleep asleep nap doze snooze snoring
hug embrace cuddle
kiss
climb scramble
ride riding
drive driving
row paddle
sail sailing
clap applause clapping applaud
cheer cheering hooray
smile grin beam
shout yell scream screaming shouting shriek shrieking
read reading
write writing
fishing angler
gaze stare
throw toss
carry
cut chop slice chopping_food
chase pursue
harbour harbor port marina dock quay shipyard
pier jetty wharf boardwalk
city town downtown urban cityscape skyline
village hamlet
house house_single home domicile cottage cabin
church chapel cathedral
shop store storefront interior_shop boutique
market bazaar stall
restaurant cafe diner bistro brasserie eatery
bar pub tavern
hotel hostel motel
kitchen kitchen_room
bathroom bathroom_room restroom
bedroom
garden yard backyard
farm barn ranch
playground
airport
train_station platform
belltower steeple
castle fortress
museum gallery
theater theatre
stadium arena
tent camp camping campsite campground
food meal dish cuisine
breakfast brunch
lunch
dinner supper
cake cake_regular
dessert sweets pudding
bread loaf
bakery baked_goods pastry
fruit
vegetable veggie
ice_cream gelato frozen_dessert
coffee espresso cappuccino latte
tea tea_drink
wine red_wine white_wine
beer lager ale
party celebration celebrate festivity
wedding bride groom
birthday birthday_cake
concert gig performance
fireworks firework pyrotechnics
fairground fair funfair carnival amusement_park
music song tune melody
guitar guitar_strum acoustic_guitar electric_guitar
bell church_bell chime
siren police_siren ambulance_siren
bark dog_bark dog_bow_wow
meow cat_meow
wave sea_waves surf
wind breeze windy gust
engine motor
splash liquid_splashing
umbrella parasol
hat cap
glasses eyeglasses spectacles
coat jacket raincoat anorak parka
clothing clothes outfit garment
picture painting artwork art
kite
balloon
hot_air_balloon balloon_hotair
fire flame campfire bonfire blaze
candle
fire_crackle crackle
toast glass_clink clink
graffiti mural
ruins ruin
statue sculpture
stairs staircase steps stairway
window
door
sign street_sign signpost
map
rope cord
boot shoe footwear shoes sneaker
bridge footbridge
tunnel underpass
trash rubbish garbage litter
menu
soap bubbles bubble
meet greet
group gang bunch
conversation chat dialogue
sheepdog collie
doll
surfing surfer surfboard
skiing ski skier
snowboarding snowboarder snowboard
skateboarding skateboard skateboarder
ice_skating skater ice_skates
football soccer
`;
// What lies within a wider word: asked for the wider one, these are found too, and not the other way round.
const WITHIN = {
  water: 'water_body lake ocean sea river creek stream pond pool waterfall harbour shore beach coast bay canal waterways wetland underwater wave stream_burbling',
  food: 'cake dessert bread baked_goods fruit vegetable ice_cream pizza pasta soup cheese meat seafood fish sandwich salad burger hamburger rice noodles egg pancake cookie chocolate candy snack picnic barbecue breakfast lunch dinner eat',
  eat: 'food meal restaurant picnic dessert cake fruit bread ice_cream snack breakfast lunch dinner',
  drink: 'coffee tea wine beer cocktail juice drinking_glass bottle liquor smoothie soda',
  fruit: 'apple banana berry cherry grape strawberry blueberry peach pear plum melon watermelon lemon pineapple mango',
  cook: 'stove boiling frying_food chopping_food kitchen grill',
  animal: 'dog cat horse cow sheep goat pig bird chicken duck gull fish rabbit deer donkey monkey elephant lion bear fox squirrel insect butterfly snake lizard frog turtle zoo',
  pet: 'dog cat rabbit hamster',
  bird: 'gull duck goose swan eagle owl pigeon parrot chicken crow heron pelican penguin stork sparrow bird_vocalization bird_chirp_tweet bird_squawk bird_flapping crow_caw owl_hoot',
  boat: 'ferry ship vessel sailboat rowboat kayak canoe yacht cruise_ship speedboat watercraft boat_water_vehicle motorboat_speedboat rowboat_canoe_kayak dinghy',
  ship: 'ferry cruise_ship vessel warship',
  vehicle: 'automobile car truck bus motorcycle train tractor van bicycle tram jeep suv sportscar',
  automobile: 'suv jeep sportscar convertible limousine car_passing_by',
  traffic: 'car truck bus traffic_noise car_passing_by streetcar crosswalk',
  child: 'boy girl baby teen children_shouting baby_laughter',
  adult: 'man woman',
  family: 'mother father child baby grandmother grandfather',
  mountain: 'ridge summit peak hill alps cliff glacier volcano',
  hill: 'slope',
  building: 'house church tower castle skyscraper museum hotel barn apartment belltower',
  tower: 'belltower lighthouse clock_tower skyscraper',
  nature: 'forest mountain lake river tree flower meadow waterfall wildlife',
  plant: 'flower tree grass bush shrub fern cactus',
  forest: 'tree trees jungle',
  instrument: 'guitar piano drum violin flute trumpet accordion saxophone cello musical_instrument',
  music: 'guitar piano drum violin singing concert musical_instrument orchestra dj',
  concert: 'singer orchestra stage musician',
  weather: 'rain snow storm fog wind thunder cloud lightning hail',
  storm: 'thunder lightning',
  sport: 'football tennis basketball volleyball golf hockey surfing skiing cycling swimming running rugby baseball badminton gymnastics',
  play: 'game games playground toy recreation chase playing_tennis playing_badminton playing_volleyball',
  party: 'toast balloon dancing confetti fireworks birthday',
  laugh: 'baby_laughter laughter',
  shout: 'children_shouting battle_cry',
  street: 'sidewalk crosswalk alley',
  road: 'dirt_road driveway street',
  furniture: 'sofa chair table bed armchair desk bench',
  clothing: 'coat hat dress shirt shoes jeans sweater',
  camp: 'tent campfire',
  winter: 'snow ice frozen frost',
  ice: 'iceberg glacier frozen icicle',
  travel: 'luggage airport train_station airplane passport',
  sky: 'blue_sky cloudy night_sky',
  tree: 'palm_tree oak_tree evergreen maple_tree willow',
  room: 'interior_room bedroom living_room kitchen bathroom dining_room',
  indoors: 'interior_room interior_shop kitchen bedroom bathroom living_room museum restaurant',
  outdoors: 'outdoor',
  // A mood that cut0 does not measure is looked for by what one hears and sees of it.
  happy: 'laughter laugh giggle giggling cheer cheering smile celebration baby_laughter belly_laugh joyful content',
  sad: 'crying_sobbing cry tear sob weep',
};
const ALSO = { indoor: 'indoors', inside: 'indoors', outside: 'outdoors', outdoor: 'outdoors', joyful: 'happy', cheerful: 'happy', joy: 'happy', fun: 'happy', happiest: 'happy', saddest: 'sad', merry: 'happy', unhappy: 'sad' };
// Where the one is recognised, the other may be there and nothing says so.
const PERHAPS = {
  man: 'adult', woman: 'adult', boy: 'child', girl: 'child', father: 'adult', mother: 'adult', grandmother: 'adult', grandfather: 'adult',
  ridge: 'mountain', summit: 'mountain', valley: 'mountain', ferry: 'boat', campfire: 'fire', village: 'building', church: 'building', hotel: 'building',
  friend: 'people', family: 'people', couple: 'people', group: 'people', hiker: 'people', tourist: 'people', worker: 'people',
  // What stands near it as a rule, for a picture of which only the surest names are kept.
  tree: 'grass land hill', forest: 'land hill grass', trail: 'road grass land', field: 'grass agriculture farm land', vineyard: 'agriculture farm', garden: 'grass flower', plant: 'grass',
  fog: 'cloudy', mountain: 'land', cliff: 'rocks', island: 'water rocks', boat: 'water', swim: 'water', fishing: 'water', sunset: 'cloudy sky', sunrise: 'cloudy sky',
  wave: 'ocean', puppy: 'dog', kitten: 'cat', raincoat: 'clothing', dress: 'clothing', stall: 'market',
};
// Two or three words that mean one thing: what they are looked for as.
const PHRASES = [
  [/\bbirds? (?:are )?(?:sing(?:ing)?|call(?:ing|s)?|chirp(?:ing|s)?|tweet(?:ing)?)\b|\bbird ?songs?\b|\bdawn chorus\b/g, 'birdsong'],
  [/\b(?:the )?sun (?:is )?(?:going down|goes down|setting|sets)\b/g, 'sunset'],
  [/\b(?:the )?sun (?:is )?(?:coming up|comes up|rising|rises)\b/g, 'sunrise'],
  [/\b(rain|snow) (?:is )?(?:falling|falls|pouring|pours|coming down)\b/g, '$1'],
  [/\b(waves?|surf) (?:are |is )?(?:crash(?:ing|es)?|break(?:ing|s)?|roll(?:ing|s)?(?: in)?|hit(?:ting)?)\b/g, 'wave'],
  [/\b(wind) (?:is )?(?:blow(?:ing|s)?|howl(?:ing|s)?)\b/g, 'wind'],
  [/\b(bells?) (?:are |is )?(?:ring(?:ing|s)?|chim(?:ing|e|es)|toll(?:ing|s)?)\b/g, 'bell'],
  [/\b(fire) (?:is )?(?:burn(?:ing|s)?|crackl(?:ing|es?))\b/g, 'fire'],
  [/\b(music|song) (?:is )?play(?:ing|s)?\b/g, 'music'],
  [/\b(?:ring(?:ing)?|chiming) (?:church )?bells?\b/g, 'bell'],
  [/\bhot[- ]air balloons?\b/g, 'hot_air_balloon'],
  [/\bice[- ]creams?\b/g, 'ice_cream'],
  [/\b(?:(?:it|everything|something|things?|what|that)(?: all)? )?(?:go(?:es|ing)?|went|gone) (?:(?:so|very|all|badly|terribly|horribly) )*wrong\b/g, 'wrong'],
];
const BIRDSONG = 'bird_chirp_tweet bird_vocalization';

// Words whose other forms no ending tells.
const FORMS = new Map(Object.entries({
  women: 'woman', men: 'man', children: 'child', kids: 'kid', geese: 'goose', mice: 'mouse', feet: 'foot', teeth: 'tooth', leaves: 'leaf', wolves: 'wolf', knives: 'knife', lives: 'life', wives: 'wife', people: 'people',
  ran: 'run', swam: 'swim', swum: 'swim', sang: 'sing', sung: 'sing', ate: 'eat', eaten: 'eat', slept: 'sleep', sat: 'sit', stood: 'stand', fell: 'fall', fallen: 'fall', flew: 'fly', flown: 'fly', drove: 'drive', driven: 'drive', rode: 'ride', ridden: 'ride', threw: 'throw', thrown: 'throw',
  held: 'hold', caught: 'catch', drank: 'drink', drunk: 'drink', wrote: 'write', written: 'write', shook: 'shake', wept: 'weep', leapt: 'leap', lit: 'light', lay: 'lie', lying: 'lie', dying: 'die', tying: 'tie', broke: 'break', broken: 'break', blew: 'blow', blown: 'blow', wore: 'wear', worn: 'wear', built: 'build', met: 'meet', hung: 'hang', dug: 'dig', fed: 'feed', slid: 'slide', swung: 'swing',
}));
// A word without its ending, whichever kind of ending it is.
// Fishing is no fish.
const WHOLE = new Set(['fishing', 'building', 'clothing', 'wedding', 'swing', 'spring', 'evening', 'morning']);
// Without its last e each of these would be another word: care is no car, to stare no star, huge no hug and wine no win.
const WITH_E = new Set('bare care dare fare hare pare scare spare stare ware fire wire hire cure pure cute cube tube huge wine dine fine line mine pine shine spine twine vine pipe wipe ripe swipe stripe snipe gripe cape tape scrape cane pane plane mane vane sane hope rope cope slope mope robe globe note tone bone cone hate fate rate mate gate late date plate skate paste taste waste page cage rage sage wage stage lace pace race made fade wade blade shade shame lime dime slime grime tile pile file mile smile site kite spite prime use'.split(' '));
const itself = (w) => { if (WITH_E.has(w)) return w; const m = /^(.{2,})(?:es|ed|ing)$/.exec(w); return m && WITH_E.has(`${m[1]}e`) ? `${m[1]}e` : null; };
export const rootOf = (w) => itself(w) ?? (WHOLE.has(w) ? w : WHOLE.has(w.replace(/s$/, '')) ? w.replace(/s$/, '') : stem(FORMS.get(w) ?? w));
const forms = (name) => ({ name, stems: wordsIn(name.replace(/_/g, ' ')).map(rootOf) });
const key = (word) => wordsIn(String(word).replace(/_/g, ' ')).map(rootOf).join(' ');
const same = new Map();
for (const line of SAME.trim().split('\n')) { const all = line.trim().split(/\s+/); for (const w of all) same.set(key(w), [...(same.get(key(w)) ?? []), ...all]); }
const within = new Map(Object.entries(WITHIN).map(([w, list]) => [key(w), list.split(' ')]));
const perhaps = new Map(Object.entries(PERHAPS).map(([w, list]) => [key(w), list.split(' ')]));
// The wider word of a narrower one: a lake that is only known to be water may be a lake. A mood is no kind of thing.
const wider = new Map();
for (const [w, list] of Object.entries(WITHIN)) if (!['happy', 'sad', 'play', 'travel', 'party', 'family', 'eat', 'winter', 'weather'].includes(w)) for (const x of list.split(' ')) for (const y of new Set([key(x), ...(same.get(key(x)) ?? []).map(key)])) if (!(wider.get(y) ?? []).includes(w)) wider.set(y, [...(wider.get(y) ?? []), w]);
const also = new Map(Object.entries(ALSO).map(([w, to]) => [key(w), to]));
const mishap = new Map(Object.entries(MISHAPS).flatMap(([name, x]) => x.said.map((w) => [key(w), name])));
// Which of the two that nothing measures a word asks for, funny or a blooper (mishaps.mjs), or null.
export const mishapOf = (word) => mishap.get(key(word)) ?? null;
const looksFor = (names) => new Set(names.flatMap((n) => [n, ...(LABEL_WORDS.get(n) ?? '').split(/, | or /)]).filter(Boolean).map(key));
const [seen, heard] = [looksFor(SEEN_NAMES), looksFor(HEARD_NAMES)];

// The words a thing asked for may be found under: [{ stems, weight, perhaps }], the word itself first. A name of two words
// (night sky) has two stems and is found where both are.
export function waysOf(word) {
  const own = key(word);
  const out = new Map();
  const put = (w, weight, maybe = false) => { const f = forms(w); const k = f.stems.join(' '); const now = out.get(k); if (!now || (now.perhaps && !maybe) || now.weight < weight) out.set(k, { name: w.replace(/_/g, ' '), stems: f.stems, weight, ...(maybe ? { perhaps: true } : {}) }); };
  put(word, 1);
  if (mishap.has(own)) { const { marks, names } = MISHAPS[mishap.get(own)]; for (const [mark, weight] of marks) out.set(mark, { name: mark, stems: [mark], weight }); for (const [w, weight] of names) put(w, weight); return [...out.values()]; }
  if (own === 'birdsong') { for (const w of BIRDSONG.split(' ')) put(w, 1); put('bird', 0.4, true); return [...out.values()]; }
  const to = also.get(own) ?? word;
  const sames = [to, ...(same.get(key(to)) ?? [])];
  for (const w of sames) put(w, 0.95);
  const wide = new Set(sames.map(key));
  // Two steps down: food holds fruit, and fruit holds cherries.
  for (const w of [...wide]) for (const x of within.get(w) ?? []) { for (const y of same.get(key(x)) ?? [x]) put(y, 0.85); if (within.has(key(x)) && key(x) !== 'eat') for (const y of within.get(key(x))) put(y, 0.8); }
  for (const w of [own, ...wide]) for (const x of [...(perhaps.get(w) ?? []), ...(wider.get(w) ?? [])]) for (const y of [x, ...(same.get(key(x)) ?? [])]) if (!out.has(key(y)) && y !== 'woods') put(y, 0.4, true);
  return [...out.values()];
}
// Whether macOS would have named it, or something that is it, had it been in the picture, or in the sound.
const looked = new Map();
export const looksForIt = (word) => { const had = looked.get(word); if (had) return had; if (looked.size > 2000) looked.clear(); const x = looksForOne(word); looked.set(word, x); return x; };
const looksForOne = (word) => { const all = waysOf(word).filter((w) => !w.perhaps).map((w) => w.stems.join(' ')); return { seen: all.some((w) => seen.has(w)), heard: all.some((w) => heard.has(w)) }; };
export const asOne = (text) => PHRASES.reduce((t, [re, to]) => t.replace(re, to), text);
// Names of more than one word that macOS gives, as somebody would type them: "night sky".
export const LONG_NAMES = new Set([...SEEN_NAMES, ...HEARD_NAMES].filter((n) => n.includes('_')).map((n) => n.replace(/_/g, ' ')).filter((n) => n.split(' ').length === 2));
// Every word of these lists, to tell a typing mistake from a word nobody has here.
export const MEANT_WORDS = new Set([...SAME.split(/\s+/), ...Object.keys(WITHIN), ...Object.values(WITHIN).join(' ').split(' '), ...Object.keys(ALSO), ...Object.keys(PERHAPS), ...Object.values(MISHAPS).flatMap((x) => x.said), ...SEEN_NAMES, ...HEARD_NAMES].flatMap((w) => w.split('_')).filter((w) => w.length > 2));
