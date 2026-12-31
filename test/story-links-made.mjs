// A made-up half year of footage in which a few moments belong together and most do not: what the links (src/story-links.mjs) are measured
// on. Nothing in it is of anybody. The sets of story-links-others.mjs were written without sight of the rules.
//
//   madeYear(store, project)      the planted links among 52 clips of everyday things, with people, pictures and what moves
//   madeSaid(store, project, set) a set of words and lines alone
//   heldAgainst(plants, links)    at which rank each planted link stands, and which of the first ten were not planted
import { DAEMON, extractorActor } from '../src/store.mjs';
import { upsertVisualEmbeddings } from '../src/visual-search.mjs';
import { clipId, madeClip } from './moments-made.mjs';

export const dayAt = (day, hour = 12, min = 0) => new Date(Date.UTC(2024, 0, 1 + day, hour, min)).toISOString().replace('.000', '');
const say = (from, text, who = 'speaker-1') => [from, who, text]; const laugh = (a, b = a + 2) => [a, b, 'laughter', 0.85];

// ---------- what a followed clip has: a camera that is led, and where people stand ----------
const r3 = (x) => Math.round(x * 1000) / 1000;
export function follow(store, project, asset, { long = 12, cam = () => [0, 0, 0], boxes = [], burst = null }) {
  const moves = Array.from({ length: long * 10 }, (_, k) => { const t = (k + 1) / 10; const [x, y, g] = cam(t); const own = burst && Math.abs(t - burst) < 0.5 ? 6 * Math.cos((t - burst) * Math.PI) ** 2 : 0.05; return [r3(t), r3(x), r3(y), r3(g), 0, 0.9, r3(own), 0.1, 0.5, 0.5]; });
  const people = Array.from({ length: long * 5 }, (_, k) => ({ t: r3(k / 5), p: boxes.map((b) => [...b, 0.1]), f: [], j: [] }));
  store.observe(store.startRun(extractorActor('follow', 'made', '1'), project, { asset }), [{ name: 'clip.follow', about: { asset }, value: { step: 0.1, moves, people, upright: false } }]);
}
const pan = (from, to, x, y = 0, g = 0) => (t) => (t >= from && t < to ? [x, y, g] : [0, 0, 0]);
// To the right, up over it and back down to the left: no usual turn of a camera.
const swoop = (from) => (t) => (t >= from && t < from + 1 ? [0.5, 0, 0] : t >= from + 1 && t < from + 2 ? [0.1, -0.8, 0] : t >= from + 2 && t < from + 3 ? [-0.6, 0.5, 0] : [0, 0, 0]);

// ---------- faces and pictures as numbers ----------
const unit = (v) => { const n = Math.hypot(...v); return v.map((x) => x / n); };
const face = (k) => unit(Array.from({ length: 16 }, (_, i) => (i === k ? 1 : 0.02 * ((i * 7 + k) % 5))));
export function faces(store, project, asset, who, long = 12) {
  const frames = Array.from({ length: long }, (_, i) => ({ t: i + 0.5, faces: who.map((k, j) => ({ box: [0.1 + j * 0.2, 0.2, 0.12, 0.2], print: face(k), capture_quality: 0.8 })) }));
  store.observe(store.startRun(extractorActor('faces', 'made', '1'), project, { asset, params: { every_s: 1 } }), [{ name: 'vision.faces', about: { asset }, value: { frames } }]);
}
const wave = (seed) => { let a = seed * 7919 + 13; return Float32Array.from(unit(Array.from({ length: 1152 }, () => { a = (a * 1103515245 + 12345) % 2147483648; return a / 2147483648 - 0.5; }))); };
const beside = (v, seed) => { const w = wave(seed); return Float32Array.from(unit([...v].map((x, i) => x + 0.2 * w[i]))); };
export const picture = (store, project, asset, seed, like = null) => upsertVisualEmbeddings(store, project, asset, [1, 6, 11].map((t, i) => ({ t, vec: beside(wave(like ?? seed), seed * 10 + i) })));

// ---------- the year ----------
const NOISE_SEEN = ['a crowd stands around a table and eats', 'two people walk along a street', 'a dog runs over the grass', 'cars drive past a building', 'people sit at a table in a restaurant', 'a woman points at the water', 'children play on the beach', 'a man drinks coffee by the window', 'the sun goes down behind the hills', 'a bus stops and people get off', 'they walk up the stairs', 'a boat goes by on the lake', 'friends sing around the fire', 'a man takes a photo of the mountains', 'rain falls on the road', 'people dance in a hall', 'she puts her bag on the chair', 'a crowd waits at the door', 'he cooks something in a kitchen', 'two women laugh at a phone', 'a man slips on the steps and laughs', 'birds fly over the trees', 'they look at a map on the table', 'a train arrives at the station'];
const NOISE_SAID = ['Where are we going now?', 'Look at that view.', 'I think we should eat something.', 'What time is it?', 'It is so cold today.', 'Can you take a picture of us?', 'This is really good.', 'Okay let us go.', 'How far is it to the hotel?', 'I am so tired.', 'That was a long drive.', 'Do you want some water?', 'We need to find the car.', 'It is over there by the trees.', 'I love this song.', 'Who has the tickets?', 'Wait for me.', 'You have to see this.'];
const PLANTS = [
  { name: 'the frying pan', kind: 'joke', from: { day: 10, said: [say(3, 'If we lose the paddle again I will row with a frying pan.')] }, to: { day: 41, seen: ['he rows the canoe with a frying pan', 5], heard: [laugh(6)] } },
  { name: 'the same words', kind: 'joke', from: { day: 22, said: [say(2, 'Nobody told me the goat was coming too.')] }, to: { day: 73, said: [say(4, 'Nobody told me the goat was coming too.', 'speaker-2')], heard: [laugh(7)] } },
  { name: 'the padlock', kind: 'answer', from: { day: 5, said: [say(2, 'What is the number of the padlock?')] }, again: [{ day: 12, said: [say(3, 'Does anybody know the padlock number?')] }, { day: 19, said: [say(1, 'So what is the padlock number?')] }], to: { day: 55, said: [say(5, 'The padlock number is written under the saddle.', 'speaker-3')] } },
  { name: 'never on the trapeze', kind: 'cause', from: { day: 30, said: [say(2, 'I will never climb on that trapeze.')] }, to: { day: 62, seen: ['she climbs on the trapeze and swings', 4] } },
  { name: 'the splash', kind: 'cause', one: { day: 47, said: [say(3, 'Give him a little push.')], heard: [[5, 6.5, 'liquid_splashing', 0.8]], follow: { burst: 5.4 } }, at: [3, 5.4] },
  { name: 'the gnome', kind: 'back', from: { day: 8, seen: ['a man gives them a garden gnome with one ear', 3] }, to: { day: 96, seen: ['the gnome they were given sits on the dashboard', 6] } },
  { name: 'the same swoop', kind: 'movement', from: { day: 15, seen: ['a tower by the road', 3], follow: { cam: swoop(3) } }, to: { day: 88, seen: ['a tall building', 3], follow: { cam: swoop(5) } } },
  { name: 'the same shape', kind: 'shape', from: { day: 26, seen: ['three of them on a wall', 3], follow: { boxes: [[0.05, 0.5, 0.15, 0.4], [0.42, 0.1, 0.18, 0.5], [0.78, 0.55, 0.15, 0.4]] } }, to: { day: 101, seen: ['three people on the steps', 3], follow: { boxes: [[0.06, 0.49, 0.15, 0.41], [0.43, 0.11, 0.18, 0.5], [0.77, 0.55, 0.15, 0.4]] } } },
  { name: 'the same place', kind: 'place', from: { day: 3, seen: ['a small harbour', 3], looks: 901 }, to: { day: 118, seen: ['boats and a house', 3], looks: 901, people: 5 } },
  { name: 'missing for a while', kind: 'missing', from: { day: 33, seen: ['they stand by the door', 2], who: [0, 1, 2, 5] }, again: [[20, true], [27, true], [44], [58], [69], [80]].map(([day, there]) => ({ day, seen: ['they eat together', 2], who: there ? [0, 1, 2, 5] : [0, 1, 2] })), to: { day: 140, seen: ['all of them by the door', 2], who: [0, 1, 2, 5], heard: [laugh(3)] } },
];
const CAMS = [pan(2, 5, 0.2), pan(3, 6, 0.2), pan(1, 4, -0.2), pan(4, 7, -0.2), pan(2, 5, 0, 0, 0.3), () => [0, 0, 0]]; const STANDS = [[[0.4, 0.2, 0.2, 0.7]], [[0.3, 0.3, 0.15, 0.6], [0.55, 0.3, 0.15, 0.6]], []];
function put(store, project, n, c) {
  const id = madeClip(store, project, { n, at: dayAt(c.day, 12, c.min ?? 0), said: c.said ?? [], heard: c.heard ?? [], seen: c.seen ?? null, people: c.people ?? 0, bursts: c.bursts ?? [] });
  if (c.follow) follow(store, project, id, c.follow); if (c.who) faces(store, project, id, c.who); picture(store, project, id, n, c.looks ?? null); return id;
}
export function madeYear(store, project, { noise = 52, first = 1 } = {}) {
  store.createProject(DAEMON, { id: project, title: 'Made up' }); let n = first; const plants = [];
  for (const p of PLANTS) {
    if (p.one) { const id = put(store, project, n++, p.one); plants.push({ name: p.name, kind: p.kind, from: [id], to: id, at: p.at }); continue; }
    const from = [p.from, ...(p.again ?? [])].map((c) => put(store, project, n++, c)); plants.push({ name: p.name, kind: p.kind, from, to: put(store, project, n++, p.to) });
  }
  // Everyday things, each word of them in several clips, on days of their own, with the usual turns of a camera.
  for (let i = 0; i < noise; i++) put(store, project, n++, { day: 1 + ((i * 37) % 145), min: 40 + (i % 15), seen: i % 3 === 2 ? null : [NOISE_SEEN[(i * 7) % NOISE_SEEN.length], 3 + (i % 5)], said: i % 2 ? [say(2 + (i % 4), NOISE_SAID[(i * 5) % NOISE_SAID.length])] : [], heard: i % 6 === 0 ? [laugh(6)] : [], follow: { cam: CAMS[i % CAMS.length], boxes: STANDS[i % STANDS.length] }, ...(i % 9 === 0 ? { who: [i % 2 ? 0 : 1] } : {}) });
  return { plants, next: n };
}
export function madeSaid(store, project, set, { first = 5000 } = {}) {
  store.createProject(DAEMON, { id: project, title: 'Made up' });
  const ids = set.clips.map((c, i) => madeClip(store, project, { n: first + i, at: dayAt(c.day, 8 + Math.floor((i % 60) / 5), (i * 7) % 60), said: c.said ?? [], heard: c.heard ?? [], seen: c.seen ?? null, people: 0 }));
  return set.plants.map((p) => ({ name: p.what, kind: p.kind, from: [ids[p.from]], to: ids[p.to] }));
}
export { clipId };

const isIt = (p, l) => l.from.asset !== undefined && l.to.asset === p.to && (p.from.includes(l.from.asset) || (l.also_from ?? []).some((x) => p.from.includes(x.asset))) && (!p.at || (l.from.in_s <= p.at[0] + 0.5 && l.to.in_s <= p.at[1] && l.to.out_s >= p.at[1]));
const either = (p, l) => isIt(p, l) || isIt(p, { ...l, from: l.to, to: l.from });
export function heldAgainst(plants, links) {
  const ranks = plants.map((p) => { const any = links.findIndex((l) => either(p, l)); const right = links.findIndex((l) => [l.kind, ...(l.also ?? []).map((x) => x.kind)].includes(p.kind) && either(p, l)); return { name: p.name, kind: p.kind, rank: right < 0 ? null : right + 1, any: any < 0 ? null : any + 1, as: any < 0 ? null : links[any].kind }; });
  const wrong = links.slice(0, 10).filter((l) => !plants.some((p) => either(p, l))); return { ranks, found: ranks.filter((r) => r.rank).length, joined: ranks.filter((r) => r.any).length, wrong };
}
