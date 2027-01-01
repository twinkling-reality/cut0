// What was measured at a place of a cut, said as a person hears it: "for a second", where the measure itself says
// "for 24 frames" (techniques.mjs), which is for who counts them and to tell two versions apart.
import { wordsIn } from './stretch-facts.mjs';

const NAMED = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
export const named = (n) => NAMED[n] ?? String(n);
export const cap = (text) => text.charAt(0).toUpperCase() + text.slice(1);

// To the nearest half of a second, and under one to the nearest quarter.
export function lasting(s) {
  if (s < 1.75) return s < 0.2 ? 'an instant' : s < 0.38 ? 'a quarter of a second' : s < 0.63 ? 'half a second' : s < 0.88 ? 'three quarters of a second' : s < 1.25 ? 'a second' : 'a second and a half';
  if (s >= 90) return `${named(Math.round(s / 60))} minutes`;
  const half = Math.round(s * 2) / 2;
  return s < 10 && half % 1 ? `${named(Math.floor(half))} and a half seconds` : `${named(Math.round(s))} seconds`;
}
export function asHeard(line, fps) {
  if (!line) return null;
  let one = false;
  const said = line.replace(/\b(\d+(?:\.\d+)?) (frames?|s)\b/g, (_, n, of) => { const s = of === 's' ? Number(n) : fps ? Number(n) / fps : 1; one = s < 1.75; return lasting(s); })
    .replace(/\bof the (\d+) (shots|cuts)\b/g, (_, n, what) => `of the ${named(Number(n))} ${what}`);
  return cap(one ? said.replace(/ of the same shot are left out/, ' of the same shot is left out') : said);
}

// What is being said between two times of a clip, as the sentence it belongs to: from where that began to where it ends,
// no longer than a line, and cut at the words that are further from the two times. '' where nobody speaks there.
const SENTENCE_S = 5;
const LINE = 70;
export function sentenceAt(store, project, asset, a, b) {
  const words = (from, to) => wordsIn(store, project, asset, from, to).map((w) => w.text.replace(/^\.\.\. | \.\.\.$/g, '')).join(' ').split(/\s+/).filter(Boolean);
  const inside = words(a, b);
  if (!inside.length) return '';
  const ends = (w) => /[.!?\u2026]["\u201d']?$/.test(w);
  const before = words(Math.max(0, a - SENTENCE_S), a);
  const after = ends(inside.at(-1)) ? [] : words(b, b + SENTENCE_S);
  const from = before.slice(before.findLastIndex(ends) + 1);
  const end = after.findIndex(ends);
  const till = end < 0 ? after : after.slice(0, end + 1);
  const long = () => [...from, ...inside, ...till].join(' ').length > LINE;
  let [cutFrom, cutTill] = [false, false];
  while (long() && till.length) { till.pop(); cutTill = true; }
  while (long() && from.length) { from.shift(); cutFrom = true; }
  while (long() && inside.length > 1) { inside.pop(); cutTill = true; }
  return `${cutFrom ? '\u2026' : ''}${[...from, ...inside, ...till].join(' ')}${cutTill ? '\u2026' : ''}`;
}

// What is heard in a clip between two times, where the sound measured there has a name everybody uses: "the water".
const NAMES = { water: 'the water', waterfall: 'the water', ocean: 'the water', sea_waves: 'the waves', stream_burbling: 'the water', rain: 'the rain', wind: 'the wind', bird: 'the birds', bird_vocalization: 'the birds', bird_chirp_tweet: 'the birds', laughter: 'the laughing', giggling: 'the laughing', belly_laugh: 'the laughing', singing: 'the singing', applause: 'the clapping', cheering: 'the cheering', crowd: 'the crowd', dog_bark: 'the dog', dog: 'the dog', fire: 'the fire', fire_crackle: 'the fire', thunder: 'the thunder', church_bell: 'the bell', car_passing_by: 'the cars', traffic_noise: 'the traffic', train: 'the train', engine: 'the engine', boat_water_vehicle: 'the boat', footsteps: 'the steps', person_walking: 'the steps', door: 'the door', door_slam: 'the door', door_sliding: 'the door' };
const SURE = 0.4;
// sure: from how sure the model that listened has to be of it. All of them, the surest first.
export function soundsAt(store, project, asset, a, b, { sure = SURE } = {}) {
  if (store.heldOf(asset)) return [];
  const row = store.db.prepare("SELECT value FROM observations WHERE project = ? AND asset = ? AND name = 'sound.windows' ORDER BY event DESC LIMIT 1").get(project, asset);
  let list = [];
  try { list = JSON.parse(row?.value ?? '{}').windows ?? []; } catch { return []; }
  const sum = {};
  const in_ = list.filter((w) => w.t < b && w.t + (w.d ?? 1) > a);
  for (const w of in_) for (const [id, p] of w.top ?? []) if (NAMES[id]) sum[NAMES[id]] = Math.max(sum[NAMES[id]] ?? 0, p);
  return Object.entries(sum).filter(([, p]) => p >= sure).sort((x, y) => y[1] - x[1]).map(([name]) => name);
}
export const soundAt = (store, project, asset, a, b) => soundsAt(store, project, asset, a, b)[0] ?? null;
