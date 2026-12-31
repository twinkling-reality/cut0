// What the person answered about the clips, as it stands now and for who asks: beside the clip, to an agent, in a search and in
// how well a clip is known.
//
//   standing(store)                            all that holds, of every film
//   answersOf(store, project, asset, reader)   what they said of one clip, in whichever film they said it
//   answeredClips(store)                       the files of which they said what happens
//   answerLine(answer)                         one answer in a line that says by itself what it is about
import { copyIndexOf } from '../copies.mjs';
import { OWNER_READER, canSeeSpeech } from '../footage/common.mjs';
import { overlaps } from '../holds.mjs';

// Kinds that are about somebody or something, or about a clock, and not about what happens in the clip: those say nothing of the clip itself.
export const ABOUT_OTHERS = new Set(['person', 'thing', 'clock']);

const kept = new WeakMap();
// All that holds now, of every film: { acts: [the newest of each question in each film], of: Map(clip -> [answer or skip]) }.
export function standing(store) {
  const { db } = store; const head = db.prepare('SELECT MAX(event) AS m, COUNT(*) AS c FROM clip_answers').get(); const key = `${head.m}/${head.c}`;
  const was = kept.get(store); if (was?.key === key) return was;
  const newest = new Map();
  for (const r of head.c ? db.prepare('SELECT * FROM clip_answers ORDER BY event').all() : []) {
    const a = { event: r.event, project: r.project, time: r.time, act: r.act, key: r.key, class: r.class, ...JSON.parse(r.data) };
    if (a.act === 'take_back') { for (const [k, x] of newest) if (a.events.includes(x.event)) newest.delete(k); } else newest.set(`${a.project} ${a.key}`, a);
  }
  const acts = [...newest.values()];
  const of = new Map(); for (const a of acts) for (const c of a.clips ?? []) of.set(c.asset, [...(of.get(c.asset) ?? []), a]);
  const value = { key, acts, of }; kept.set(store, value); return value;
}

// What the person said of a clip, in whichever film they said it, the newest first, as this reader may have it: [{ question, quote, said,
// in_s, out_s, at, kind, key }]. words_kept stands for what was told of spoken words, or of a name, that they do not share.
export function answersOf(store, project, asset, reader = OWNER_READER) {
  const { of } = standing(store); if (!of.size) return [];
  const files = filesOf(store, project, asset); const hold = store.heldOf(asset); if (hold === true) return [];
  const all = [...new Set(files.flatMap((f) => of.get(f) ?? []))].filter((a) => a.act === 'answer').sort((a, b) => b.event - a.event); const seen = new Set(); const out = [];
  for (const a of all) {
    if (seen.has(a.key)) continue; seen.add(a.key);
    const { in_s, out_s } = a.clips.find((c) => files.includes(c.asset)); if (Array.isArray(hold) && overlaps(in_s, out_s, hold)) continue;
    if (!reader.owner && reader.shown && !reader.shown({ asset, in_s, out_s })) continue;
    const may = reader.owner || [project, a.project].every((p) => (!a.heard || canSeeSpeech(reader, p, 'P')) && ((a.kind !== 'person' && !a.private) || reader.seen(p, 'P')));
    const heard = [project, a.project].every((p) => canSeeSpeech(reader, p, 'P'));
    out.push({ question: a.kind === 'agent' && a.quote && !heard ? 'An agent asked about words that are not shared.' : a.question, ...(may ? { ...(a.quote && heard ? { quote: a.quote } : {}), said: a.text } : { words_kept: true }), kind: a.kind, in_s, out_s, at: a.time, ...(reader.owner ? { key: a.key, project: a.project, event: a.event } : {}) });
  }
  return out;
}
// Every file of one clip in a film, that one first.
export function filesOf(store, project, asset) {
  const { canonicalOf } = project ? copyIndexOf(store, project) : {}; const one = canonicalOf?.get(asset) ?? asset;
  return canonicalOf ? [...new Set([asset, one, ...[...canonicalOf].filter(([, c]) => c === one).map(([f]) => f)])] : [asset];
}
// The files of which the person answered what happens in them, for the mark "confirmed by a person" (known.mjs).
export function answeredClips(store) {
  const s = standing(store); return (s.confirmed ??= new Set(s.acts.filter((a) => a.act === 'answer' && !ABOUT_OTHERS.has(a.kind)).flatMap((a) => a.clips.map((c) => c.asset))));
}
// An answer in one line that says by itself what it is about, for a search and a list.
export const answerLine = (a) => (a.kind === 'words' ? `What is said: ${a.said ?? a.text}` : /\S\s+\S/.test(a.said ?? a.text) ? a.said ?? a.text : `${a.question} ${a.said ?? a.text}`);
