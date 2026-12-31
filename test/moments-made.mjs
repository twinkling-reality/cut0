// Clips that are only measured, not filmed, for the tests of what is read of them together: what is said with the time of each word, what
// moves, how many people are there, what is heard, and what somebody who looked wrote. Nothing in it is of anybody.
//
//   madeClip(store, project, { n, at, long, said, bursts, people, heard, seen, wrong_zone })
//     path    where its file is, for a clip that has one, and size its width and height
//     said    [[from_s, 'speaker-1', 'bend on two, jump on three', { alike, over_db }]] (how clearly it was heard, where that was measured), a word every 0.32 s, or 'two@4.1' for a word at its own second
//     bursts  [[peak_s, height, half its length]] of what moves, over a hand that is never quite still
//     heard   [[from_s, to_s, 'laughter', 0.8]]
//     seen    [what, at_s]: a line of an agent who looked
import { agentActor, extractorActor } from '../src/store.mjs';

export const clipId = (n) => `a${(0xd00000 + n).toString(16).padStart(16, '0')}`;
const r3 = (x) => Math.round(x * 1000) / 1000;
const EACH = 0.32;
export function wordsOf(from, text) {
  let t = from; const out = [];
  for (const raw of text.split(/\s+/)) { const [w, own] = raw.split('@'); if (own) t = Number(own); out.push([r3(t), r3(t + EACH - 0.04), w]); t += EACH; }
  return out;
}
const run = (store, project, id, what, items, tool = 'made') => store.observe(store.startRun(extractorActor(what, tool, '1'), project, { asset: id }), items);
export function madeClip(store, project, { n, at = null, long = 12, said = [], bursts = [], people = 2, heard = [], seen = null, read = true, name = `C${String(n).padStart(4, '0')}`, noise = 0.35, camera = 'A', light = 120, size = [1920, 1080], path = `/made/${project}/${name}.MP4` }) {
  const id = clipId(n); const about = { asset: id };
  store.recordAsset(extractorActor('probe', 'ffprobe', 'test'), project, { id, path, type: 'video', probe: { type: 'video', duration: long, duration_exact: String(long), rate: '30', width: size[0], height: size[1], sound: { rate: 48000, channels: 2 } } });
  run(store, project, id, 'meta', [...(at ? [{ name: 'meta.taken', about, value: { time: at } }] : []), { name: 'meta.camera', about, value: { make: 'Made', model: camera } }]);
  const many = Math.round(long * 30); const times = Array.from({ length: many }, (_, i) => r3(i / 30));
  const moves = (t) => noise + 0.1 * Math.sin(t * 5 + n) + bursts.reduce((s, [peak, high, half = 0.4]) => s + (Math.abs(t - peak) < half ? high * Math.cos(((t - peak) / half) * (Math.PI / 2)) ** 2 : 0), 0);
  run(store, project, id, 'motion', [{ name: 'motion.ydif', about, value: { times, values: times.map((t, i) => (i ? r3(moves(t)) : null)) } }]);
  run(store, project, id, 'vision', [{ name: 'vision.frames', about, value: { frames: Array.from({ length: Math.ceil(long) }, (_, i) => ({ t: r3(i + 0.4), moves: [0, 0], grow: 0, people, faces: 0, human_boxes: Array.from({ length: people }, (_x, k) => [r3(0.02 + k * 0.11), 0.3, 0.09, 0.6]), face_boxes: [], labels: [['outdoor', 0.8]], aesthetics: 0.3, quality: { luma_mean: light, sharpness: 900 } })) } }]);
  const talks = said.map(([from, , text]) => { const w = wordsOf(from, text); return [w[0][0], w.at(-1)[1]]; });
  run(store, project, id, 'sound', [{ name: 'sound.windows', about, value: { windows: Array.from({ length: Math.max(1, Math.floor(long * 2) - 1) }, (_, i) => { const t = i / 2; const mid = t + 0.5; const top = heard.filter(([a, b]) => mid >= a && mid <= b).map(([, , l, sure]) => [l, sure ?? 0.8]); return { t, d: 1, speech: talks.some(([a, b]) => mid >= a && mid <= b) ? 0.9 : 0.02, top: top.length ? top : [['wind', 0.2]] }; }) } },
    { name: 'sound.speech', about, value: { spans: talks, seconds: r3(talks.reduce((s, [a, b]) => s + b - a, 0)), gate: 0.5 } }]);
  if (read) {
    const lines = said.map(([from, speaker, text, clear = null]) => { const words = wordsOf(from, text); return { name: 'speech.text', about: { asset: id, in: String(words[0][0]), out: String(words.at(-1)[1]), in_s: words[0][0], out_s: words.at(-1)[1] }, value: { text: words.map((w) => w[2]).join(' '), words, times: 'sound', locale: 'en-GB', speaker, ...(clear ? { clear } : {}) }, class: 'P' }; });
    run(store, project, id, 'speech', lines, 'SpeechTranscriber');
  }
  if (seen) store.addRangeFact(agentActor('looker', { tool: 'test' }), project, { asset: id, from_s: 0, to_s: long, kind: 'shot_description', label: seen[0], value: { happening: 'hp0123456789', ...(seen[1] === undefined ? {} : { at_s: seen[1] }) } });
  return id;
}
