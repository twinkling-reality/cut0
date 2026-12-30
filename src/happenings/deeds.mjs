// Everyday words for what people and things do, by what they come to: somebody who looks for a crash finds what fell. Ordinary
// English, a line each, the nearer words first; it stands beside meanings.mjs, whose words are mostly things.
import { rootOf } from '../footage/meanings.mjs';
import { DONE_WORDS } from '../footage/mishaps.mjs';

// Words that say about the same, a line each.
const SAME = `
fall drop tumble topple collapse crash slip dive
exit leave
exit arrive
rise climb fly lift soar
crash smash slam break wreck
fail failure flop fail unsuccessful
break snap crack shatter tear rip broken torn
collapse cave fold fall
repair fix mend patch
build make assemble construct craft
give hand present gift offer pass
gift present
get receive take
arrive come reach pull
leave depart go drive away
goodbye farewell bye leave part
stop halt park pull
start begin set
open unwrap unpack
close shut
fly soar float glide rise airborne aloft
lift raise hoist hold
throw toss fling hurl skip skim
catch grab snatch hook
push shove
pull tug drag haul tow
carry lug haul bring hold
hold grip clutch grasp
point show gesture indicate
wave greet hello beckon
hug embrace cuddle squeeze
kiss peck
toast clink raise cheer
celebrate cheer rejoice triumph victory triumphant win
win victory beat
cheer celebrate applaud
laugh giggle chuckle
smile grin beam
cry weep sob tear
argue quarrel fight disagree
talk speak chat tell say explain
listen hear
sing song
dance twirl spin sway
play
jump leap hop dive plunge
dive plunge jump fall drop crash
splash plunge
swim float paddle
row paddle oar
sail
run jog sprint race rush hurry dash
race compete competition contest run
walk stroll wander hike march stride
climb scramble ascend hike
sit rest relax lounge
lie rest lounge nap
sleep nap doze
wake
stand
wait
look watch gaze stare admire
search look seek
lost wander confused
find discover
hide
chase pursue follow
follow trail
turn spin rotate twist
spin twirl whirl rotate turn
flip overturn tip somersault turn
roll tumble
cartwheel somersault handstand flip
juggle toss throw
balance
swing sway
shake wobble tremble rattle
blow puff
light ignite
burn
cook fry grill bake roast prepare
stir mix
pour fill serve
eat bite chew munch snack
drink sip gulp swallow
cut slice chop
wash rinse clean
dry
wipe clean
clean tidy sweep
draw paint sketch
write
read
pack load
unpack unload
load pack
buy shop pay
sell
pose photograph photo
photograph photo picture selfie camera
film record
knock hit bump
hit strike bump knock
kick
bounce
stumble trip slip
slide slip skid
dig
plant
pick gather collect
fish angle catch
pet stroke pat
feed
bark
shiver cold freeze
scare frighten startle
surprise astonish startle unexpected
dress wear
undress
soak wet drench
wet soak drench drip soggy
flood
rain pour shower
storm
shine glow
disappear vanish
appear emerge
return come
try attempt
attempt try
help assist
practise rehearse
meet greet gather
gather assemble together
together everybody group
empty deserted nobody alone
alone lonely
happy cheerful joyful glad delighted
excited thrilled
sad upset unhappy disappointed gloomy
tired exhausted sleepy yawn
scared afraid frightened
angry cross furious annoyed
nervous anxious
calm quiet peaceful still
beautiful pretty
dark night dim
early dawn morning
late evening night
old elderly
top summit peak
edge brink cliff
cliff edge ledge bluff headland brink
bottom
upside
backwards
`;
const near = new Map(); const put = (a, b, weight) => { if (a === b) return; let m = near.get(a); if (!m) near.set(a, m = new Map()); if (!((m.get(b) ?? 0) >= weight)) m.set(b, weight); };
for (const line of SAME.trim().split('\n')) { const [head, ...more] = [...new Set(line.trim().split(/\s+/).map(rootOf))]; more.forEach((w, i) => { put(head, w, i < 3 ? 0.75 : 0.62); put(w, head, i < 3 ? 0.72 : 0.58); }); for (const a of more) for (const b of more) put(a, b, 0.42); }
// Two words or more that say one thing done, with the plain word for it: a kite that comes down falls. The third is the name it is found under where
// the word names a thing as well (footage/mishaps.mjs): what tips over falls, and what comes down may be somebody on the stairs.
export const COMES_DOWN = '~fall';
const TOGETHER = [
  [/\b(?:com(?:es?|ing)|came|go(?:es|ing)?|went) (?:right |all the way |back )?down\b/g, 'fall', COMES_DOWN], [/\btip(?:s|ped|ping)? over\b/g, 'fall', '*fall'], [/\b(?:fall(?:s|ing)?|fell|topples?|toppl(?:ed|ing)|knock(?:s|ed)?) over\b/g, 'fall'], [/\b(?:tip(?:s|ped|ping)?|turn(?:s|ed|ing)?|flip(?:s|ped|ping)?|roll(?:s|ed|ing)?) (?:over|upside down)\b|\binside out\b|\bupside down\b/g, 'overturn'],
  [/\b(?:go(?:es|ing)?|went|climb(?:s|ed|ing)?|shoots?|shot) (?:high |right )?up\b/g, 'rise'], [/\b(?:take|took|lift)(?:s|ing|ed)? off\b|\bin the air\b|\bstays? up\b|\bup high\b/g, 'fly'], [/\b(?:g[eo]t(?:s|ting)?|climb(?:s|ed|ing)?|step(?:s|ped|ping)?|jump(?:s|ed|ing)?) (?:out|off)\b/g, 'exit'],
  [/\b(?:driv(?:es?|ing)|drove|rid(?:es?|ing)|rode|go(?:es|ing)?|went|set(?:s|ting)?|head(?:s|ed|ing)?|run(?:s|ning)?|walk(?:s|ed|ing)?) (?:off|away)\b/g, 'leave'], [/\b(?:pull(?:s|ed|ing)?|roll(?:s|ed|ing)?|driv(?:es?|ing)|drove) (?:up|in)\b/g, 'arrive'],
  [/\b(?:giv(?:es?|ing)|gave) way\b|\bcav(?:es?|ing) in\b|\bfall(?:s|ing)? (?:apart|in)\b|\bfell (?:apart|in)\b/g, 'collapse'], [/\b(?:put(?:s|ting)?|set(?:s|ting)?) (?:up|together)\b/g, 'build'], [/\b(?:hold(?:s|ing)?|held) out\b|\bhand(?:s|ed|ing)? over\b|\bpass(?:es|ed|ing)? on\b/g, 'give'],
  [/\bput(?:s|ting)? on\b/g, 'wear'], [/\blook(?:s|ed|ing)? for\b/g, 'search'], [/\b(?:arms?|hands?|fists?) (?:in the air|up|raised)\b|\b(?:throw(?:s|ing)?|threw|rais(?:es?|ed|ing)|lift(?:s|ed|ing)?) (?:up )?(?:both |his |her |their |the )?(?:arms|hands|fists)\b/g, 'cheer'],
  [/\bin(?:to)? (?:each other's|each others|his|her|their) arms\b|\barms? (?:a)?round\b/g, 'hug'], [/\bside by side\b/g, 'together'], [/\b(?:giv(?:es?|ing)|gave) up\b/g, 'fail'], [/\bdoes(?: not|n't) work\b|\bwill not\b|\bwon't\b/g, 'fail'], [/\bblow(?:s|ing)? (?:up|away)\b|\bblew (?:up|away)\b/g, 'fly'],
];
// The plain words of a text, by the place they stand at: [{ at, to, root, name, said }].
export const deedsIn = (text) => TOGETHER.flatMap(([re, word, name = null]) => [...text.matchAll(re)].map((m) => ({ at: m.index, to: m.index + m[0].length, root: rootOf(word), name, said: m[0] })));
// [{ root, weight }] for the root of a word. Each is something done, so a word that names a thing too stands there by the name of the deed: who asks for a crash is not given the falls.
const DONE_ROOTS = new Map(DONE_WORDS.map((w) => [rootOf(w), `*${w}`]));
export const deedsNear = (root) => [...(near.get(root) ?? [])].map(([r, weight]) => ({ root: DONE_ROOTS.get(r) ?? r, weight }));
