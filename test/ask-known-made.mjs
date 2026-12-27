// A made-up film as large as a long trip and described as fully: 800 clips of five or six shots, each described in words by a
// model, with few words that come again and again (rocks and a jacket stand in most clips) and many that stand in a few. And
// how well a clip is found that is known to be there: four words of one shot's description, in any order, asked of
// all of it (`node test/ask-known-made.mjs [seed ...] [--film seed] [--each]`).
//
// What the descriptions say of the camera, the light and the pace is what the model thought it saw: in every
// second clip the measures say otherwise, as they do in real films. Nothing in it is anyone's.
import { pathToFileURL } from 'node:url';
import { DAEMON, extractorActor } from '../src/store.mjs';
import { vlmSearchText } from '../src/vlm.mjs';
import { boardGet, startTestDaemon } from './helpers.mjs';

export const chance = (seed) => { let s = seed >>> 0; return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };
const list = (text) => text.trim().split(/\s*[,\n]\s*/);
// The first of a list come far oftener than the last.
const PEOPLE = list('person, man, woman, group of people, couple, hiker, young man, tourist, child, old man, driver, crowd, cyclist, fisherman, shopkeeper, girl, boy, waiter, musician');
const COLOURS = list('black, green, dark, blue, grey, white, red, brown, yellow, orange, beige, purple, pink, turquoise');
const WEARS = list('jacket, backpack, hoodie, beanie, coat, shorts, raincoat, sunglasses, scarf, cap, sweater, gloves, vest, dress, sandals, apron');
const DOES = list('walking, standing, looking, sitting, moving, holding, talking, smiling, climbing, leaning, driving, eating, pointing, waving, running, jumping, laughing, drinking, dancing, kneeling, stretching, swimming, crouching, photographing, whispering, juggling');
const HOW = list('slowly, together, away, forward, carefully, briefly, quickly, casually, calmly, silently, awkwardly');
const WHERE = list('along, near, behind, across, towards, beside, above, through, under, past, inside, around');
const KIND = list('rocky, grassy, large, small, narrow, steep, wet, quiet, sandy, wooden, busy, open, bright, crowded, distant, empty, winding, dramatic, misty, muddy, rusty, cobbled, frozen, tiled, flooded');
const PLACE = list('path, hillside, cliff, beach, road, field, street, coastline, valley, village, shore, car, trail, harbour, restaurant, room, bridge, shop, waterfall, station, garden, market, forest, castle, church, lighthouse, tunnel, courtyard, ferry deck, cave, museum, airport, kitchen, playground, quarry, vineyard');
const THINGS = list('rocks, ocean, sky, clouds, grass, water, mountains, sheep, waves, trees, buildings, sign, fence, table, camera, window, cars, flowers, phone, boat, stairs, birds, chairs, stone wall, bottle, flag, umbrella, lamp, bench, plates, candles, bicycle, map, horse, balloon, suitcase, statue, piano, kite, telescope, barrels, anchor, ladder, mirror, tractor, lantern, fountain, drum, windmill, typewriter, accordion, chessboard, wheelbarrow, scarecrow, hammock, teapot, compass, puppet, canoe, globe, violin, cactus, trophy, snowman, sundial, parrot');
const LIGHT = list('overcast daylight, bright daylight, soft light, warm evening light, dim interior, golden light, harsh sunlight, dark night with street lamps, fluorescent light');
const CAMERA = list('The camera pans left, The camera is steady, The camera moves forward, The shot is handheld, The camera tilts up, The camera pans right, The camera follows closely, The frame shakes slightly, The camera pulls back');
const FRAMING = list('wide, medium, medium_wide, closeup, extreme_wide, medium_closeup, pov');
const MOTION = list('handheld, locked, pan, tilt, push_in');
const LOOKS = [[0, 0], [0.2, 0], [0, -0.15], [0.05, 0.04]];

export const clipOf = (i) => `a${String(i + 1).padStart(16, 'c')}`;
// The film: { shots: [{ clip, from, to, text }] }, every shot with what its description says.
export function makeKnownFilm(store, { project = 'known', clips = 800, seed = 11 } = {}) {
  const rnd = chance(seed);
  // steep: how much oftener the first ones come.
  const some = (from, steep = 2.2) => from[Math.floor(from.length * rnd() ** steep)];
  const E = Object.fromEntries(['probe', 'vision', 'vlm', 'motion', 'loudness', 'sound'].map((n) => [n, extractorActor(n, n, '1')]));
  store.createProject(DAEMON, { id: project, title: 'A long trip' });
  const shots = [];
  store.atomic(() => {
    for (let i = 0; i < clips; i++) {
      const id = clipOf(i);
      const n = 5 + Math.floor(rnd() * 2);
      const long = 3 + Math.floor(rnd() * 4);
      const s = n * long;
      store.recordAsset(E.probe, project, { id, path: `/made-up/trip/CLIP_${i}.mov`, type: 'video', probe: { type: 'video', bytes: 1000 + i, width: 1920, height: 1080, duration: s, duration_exact: String(s), fps: 25, rate: '25', frames: s * 25, codec: 'h264' } });
      const run = (env, items) => store.observe(store.startRun(env, project, { asset: id, params: {} }), items);
      // One place and the same people all through a clip; what they do and what lies about changes.
      const [who, wears, colour, place, kind, light] = [some(PEOPLE), some(WEARS), some(COLOURS), some(PLACE, 1.6), some(KIND, 1.7), some(LIGHT)];
      run(E.vlm, Array.from({ length: n }, (_, k) => {
        const [a, b] = [some(THINGS), some(THINGS)];
        const does = some(DOES, 2);
        const value = {
          shot_description: `A ${who} in a ${colour} ${wears} is ${does} ${some(HOW)} ${some(WHERE, 1.5)} a ${rnd() < 0.7 ? kind : some(KIND, 1.7)} ${place}, with ${some(COLOURS)} ${a} and ${some(KIND, 1.7)} ${b} in the ${rnd() < 0.6 ? 'background' : 'foreground'}. ${some(CAMERA, 1.6)}.`,
          action: `${does} ${some(WHERE, 1.5)} the ${place}`, framing: some(FRAMING), camera_motion: some(MOTION), place_setting: `${kind} ${place}`, lighting: light, wardrobe: `${colour} ${wears}`, quality_notes: rnd() < 0.8 ? 'sharp and clear' : 'slightly blurry', backend: 'local',
        };
        const text = vlmSearchText(value);
        shots.push({ clip: id, from: k * long, to: (k + 1) * long, text: value.shot_description });
        return { name: 'vlm.shot', about: { asset: id, in: k * long, out: (k + 1) * long }, value, text };
      }));
      const seconds = Array.from({ length: s }, (_, t) => t);
      const [dx, dy] = LOOKS[Math.floor(rnd() * LOOKS.length)];
      const people = /group|crowd|people/.test(who) ? 3 : who === 'couple' ? 2 : 1;
      const names = [['outdoor', 0.8], [['ocean', 'sky', 'grass', 'road', 'rocks', 'tree'][Math.floor(rnd() * 6)], 0.4 + rnd() * 0.5]];
      run(E.vision, [{ name: 'vision.frames', value: { frames: seconds.map((t) => ({ t, labels: names, people: rnd() < 0.8 ? people : 0, faces: 0, aesthetics: rnd(), utility: false, moves: [dx, dy], grow: 0, quality: { sharpness: 20, luma_mean: 60 + rnd() * 120, warmth: rnd() * 0.3, saturation: 0.3 } })) } }, { name: 'vision.people', value: { max: people, frames_with_people: s } }]);
      const [move, loud] = [0.5 + rnd() * 9, -45 + rnd() * 30];
      run(E.motion, [{ name: 'motion.ydif', value: { times: Array.from({ length: s * 5 }, (_, k) => k / 5), values: Array.from({ length: s * 5 }, (_, k) => Math.round((move + Math.sin(k)) * 100) / 100) } }]);
      run(E.loudness, [{ name: 'loudness.momentary', value: { t0: 0.4, step: 0.5, values: Array.from({ length: s * 2 }, (_, k) => Math.round((loud + 2 * Math.sin(k)) * 10) / 10) } }, { name: 'loudness.summary', value: { integrated: Math.round(loud * 10) / 10 } }]);
      run(E.sound, [{ name: 'sound.windows', value: { windows: seconds.map((t) => ({ t, d: 1, speech: 0.02, top: [[['wind', 'music', 'chatter'][i % 3], 0.6]] })) } }]);
    }
  });
  return { project, shots };
}

// So many clips drawn at random, and of each four words of one shot of it, in any order: [{ clip, from, to, ask }].
export function drawn(shots, count = 60, seed = 1) {
  const rnd = chance(seed);
  const mixed = (xs) => { const a = [...xs]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const by = Map.groupBy(shots, (s) => s.clip);
  return mixed([...by.keys()]).slice(0, count).map((clip) => {
    const own = by.get(clip);
    const { from, to, text } = own[Math.floor(rnd() * own.length)];
    return { clip, from, to, ask: mixed(new Set(text.toLowerCase().match(/[a-z]{4,}/g))).slice(0, 4).join(' ') };
  });
}
// Asked as the page and an agent ask: where the clip stands, whether its seconds are right, and how many fit.
export async function askKnown(d, project, questions) {
  const out = [];
  for (const q of questions) {
    const t = performance.now();
    const r = await boardGet(d, `/api/board/footage?project=${project}&view=clips&short=true&limit=1000&q=${encodeURIComponent(q.ask)}`);
    if (r.status !== 200) throw new Error(`${r.status} ${r.text}`);
    const ms = performance.now() - t;
    const given = [...new Map([...r.json.matches, ...(r.json.near ?? [])].map((m) => [m.asset, m])).values()];
    // The seconds of the clip are right where any stretch given of it is half or more the shot's.
    const share = (m) => Math.max(0, Math.min(m.to_s, q.to) - Math.max(m.from_s, q.from)) / (Math.max(m.to_s, q.to) - Math.min(m.from_s, q.from));
    const own = [...r.json.matches, ...(r.json.near ?? [])].filter((m) => m.asset === q.clip);
    out.push({ ...q, ms, place: given.findIndex((m) => m.asset === q.clip) + 1, seconds: own.some((m) => share(m) >= 0.5), touches: own.some((m) => share(m) > 0), fit: new Set(r.json.matches.map((m) => m.asset)).size, fits: r.json.matches.some((m) => m.asset === q.clip), asked: r.json.asked });
  }
  return out;
}
export function knownTotals(list) {
  const n = (test) => list.filter(test).length;
  const fit = list.map((x) => x.fit).sort((a, b) => a - b);
  return { asked: list.length, first: n((x) => x.place === 1), five: n((x) => x.place > 0 && x.place <= 5), found: n((x) => x.place > 0), seconds: n((x) => x.seconds), touches: n((x) => x.touches), fit: fit[fit.length >> 1], ms: Math.round(list.map((x) => x.ms).sort((a, b) => a - b)[list.length >> 1]) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const d = await startTestDaemon('ask-known', { workFolders: false, claudeCode: false, fcpWatch: false });
  try {
    const at = process.argv.indexOf('--film');
    const [film] = at > 0 ? process.argv.splice(at, 2).slice(1).map(Number) : [];
    const { project, shots } = makeKnownFilm(d.store, { seed: film });
    const words = new Map();
    for (const [clip, own] of Map.groupBy(shots, (s) => s.clip)) for (const w of new Set(own.flatMap((s) => s.text.toLowerCase().match(/[a-z]{4,}/g)))) words.set(w, (words.get(w) ?? new Set()).add(clip));
    console.log(`${shots.length} shots, ${words.size} words; in how many clips: ${[...words].map(([w, c]) => [w, c.size]).sort((a, b) => b[1] - a[1]).filter((_, i) => i % 12 === 0).map((x) => x.join(' ')).join(', ')}`);
    const each = process.argv.includes('--each');
    for (const seed of process.argv.slice(2).filter((x) => /^\d+$/.test(x)).map(Number).concat(process.argv.some((x) => /^\d+$/.test(x)) ? [] : [1])) {
      const all = await askKnown(d, project, drawn(shots, 60, seed));
      console.log(`seed ${seed}`, JSON.stringify(knownTotals(all)));
      if (each) for (const x of all) if (x.place !== 1) console.log(`  ${x.place || 'no'} of ${x.fit}${x.fits ? '' : ' (does not fit)'} | ${x.ask} | ${JSON.stringify(x.asked?.pieces)} ${JSON.stringify(x.asked?.could_not_use ?? '')}`);
    }
  } finally { await d.stop(); }
}
