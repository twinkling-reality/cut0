// The lines of one call of `cut0 kit lay` that says something of a cut they have seen (lay-wishes.mjs): first what is said of single shots,
// then what is said of the whole film, on what that left: certain words last, cuts on the beat, at most so long.
import { layAgain, saidBefore } from './lay-change.mjs';
import { readList } from './lay-lists.mjs';
import { filmWide } from './lay-wishes.mjs';
import { refuse } from './lay.mjs';
import { withRemark } from './new-in-cut.mjs';

const ORDER = ['last', 'beat', 'most'];
// Many shots in the order of the film, those that stand side by side as one: "Monday V1 to V3, V5; Friday V2".
function runsOf(some, shots) {
  const by = Map.groupBy(some, (s) => s.part); const more = by.size > 1 || new Set(shots.map((s) => s.part)).size > 1;
  return [...by].map(([part, of]) => { const runs = []; for (const s of of) { const l = runs.at(-1); if (l && shots.indexOf(s) === shots.indexOf(l.at(-1)) + 1) l.push(s); else runs.push([s]); } return `${more ? `${part} ` : ''}${runs.map((r) => (r.length > 2 ? `${r[0].id} to ${r.at(-1).id}` : r.map((s) => s.id).join(', '))).join(', ')}`; }).join('; ');
}
const MANY = 12;
const after = (lists, made) => ({ ...lists, parts: made.parts.map((p) => { const was = lists.parts.find((x) => x.name === p.name) ?? { name: p.name, file: null }; const text = p.text ?? was.text; return { ...was, text, list: readList(text) }; }) });
const keyOf = (s) => `${s.part}\n${s.id}`;

export async function layWide({ wide, story, lists, know, note }) {
  let made = await layAgain({ story, lists, know, note, still: true }); if (!made) return null; const sum = { names: new Map(), left: [...made.left ?? []], went: [...made.went ?? []], longer: made.longer ?? 0, long_only: new Set() }; const add = (m) => { for (const s of m.laid[0].shots) if (s.changed) sum.names.set(keyOf(s), s); }; add(made);
  for (const w of ORDER.flatMap((kind) => wide.film.filter((x) => x.kind === kind).sort((a, b) => (b.part ? 1 : 0) - (a.part ? 1 : 0)))) {
    const now = after(lists, made); const all = ['could_not', 'chose', 'open', 'read']; const had = all.map((k) => (note[k] ??= []).length); let next = null;
    // At most is at most: where two songs meet, or a cut waits for a beat, a little of what was taken comes back. Then it is taken anew, with that much more.
    for (let [more, turn] = [0, 0]; turn < 5; turn++) {
      const { problem, lines } = filmWide(w, { lists: now, know, note, held: wide.held, changed: new Set(sum.names.keys()), more }); if (problem) refuse([{ ...problem, change: true }]); if (!lines.length) break;
      next = await layAgain({ story: { lines, parts: [], problems: [] }, lists: now, know, note }); const over = w.kind === 'most' ? (w.part ? next.parts.find((p) => p.name === w.part).frames : next.frames) - Math.floor(w.s * lists.fps + 0.001) : 0; if (over <= 0) break; if (turn < 4) { more += over + Math.round(turn * 0.3 * lists.fps); all.forEach((k, i) => { note[k].length = had[i]; }); } else note.not({ n: w.n, text: `${w.part ?? 'film'} at most` }, `${w.part ?? 'the film'} is still ${Math.round((over / lists.fps) * 100) / 100} s longer than that`);
    }
    if (!next) continue; if (w.kind !== 'last') for (const s of next.laid[0].shots) if (s.changed && !sum.names.has(keyOf(s))) sum.long_only.add(keyOf(s)); add(next); sum.left.push(...next.left); sum.went.push(...next.went); sum.longer += next.longer;
    made = { ...next, parts: next.parts.map((p) => ({ ...p, text: p.text ?? made.parts.find((x) => x.name === p.name)?.text ?? null })), by_hand: new Set([...made.by_hand ?? [], ...next.by_hand ?? []]) };
  }
  // It stands in the first list from now on, so that the next change is held against it too (new-in-cut.mjs).
  for (const w of wide.film.filter((x) => x.kind !== 'beat' && !x.part && !x.once)) made.parts = made.parts.map((p, i) => (i ? p : { ...p, text: withRemark(p.text ?? lists.parts.find((x) => x.name === p.name).text, w) }));
  const shots = made.laid[0].shots; for (const s of shots) if (sum.names.has(keyOf(s))) s.changed = true; const count = new Map(); for (const s of shots) count.set(s.id, (count.get(s.id) ?? 0) + 1); const names = shots.filter((s) => s.changed).map((s) => (count.get(s.id) > 1 ? `${s.part} ${s.id}` : s.id));
  made.long_only = sum.long_only;
  // Of many only those are told one by one that a line spoke of; of the rest the lists say it.
  const mine = shots.filter((s) => s.changed); if (mine.length > MANY && sum.long_only.size) { const only = mine.filter((s) => !sum.long_only.has(keyOf(s))); const rest = mine.length - only.length; return { ...made, only: (s) => only.includes(s), more: `${rest} more have another length and nothing else, as their lists say.`, before: [saidBefore({ names: [`${only.length ? `${runsOf(only, shots)}; and of another length: ` : 'of another length: '}${runsOf(mine.filter((s) => !only.includes(s)), shots)}`], left: sum.left, went: sum.went, stays: shots.length - names.length, longer: sum.longer, fps: lists.fps, mixed: story.lines.some((l) => l.kind === 'song') && made.parts.some((p) => p.text !== null) })] }; }
  return { ...made, before: [saidBefore({ names: mine.length > MANY ? [runsOf(mine, shots)] : names, left: sum.left, went: sum.went, stays: shots.length - names.length, longer: sum.longer, fps: lists.fps, mixed: story.lines.some((l) => l.kind === 'song') && made.parts.some((p) => p.text !== null) })] };
}
