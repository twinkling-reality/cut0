// What is said of the parts of a cut, and the parts of which nobody has said in a sentence what happens in them. The owner
// reads it under the name of each before the film plays (board/cut-story.js), so the agent that sends the cut is asked for
// what is not there: by name, in the answer to the send, and once for each part (kit/preview.mjs).
import { Refusal } from './refusal.mjs';
import { saidOfScene, sceneClaims } from './story.mjs';
import { listKey } from './work-folders/version-file.mjs';

const CREDITS = /^(end|closing|opening)?(credits?|titles?|outtakes)$/;
export const isCredits = (name) => CREDITS.test(listKey(name));

// { line, role } of the part of the film of that name, each as saidOfScene gives it; null where nobody said it.
// claims: sceneClaims.
export function saidOfPart(store, project, name, claims) {
  let id = null;
  try { id = store.sceneFor(project, name, 'part')?.id ?? null; } catch (e) { if (!(e instanceof Refusal)) throw e; }
  const row = id ? store.sceneRow(project, id) : null;
  const said = (col) => { const x = row ? saidOfScene(row, col, claims) : null; return x?.text ? x : null; };
  return { line: said('line'), role: said('role') };
}

// The parts among `names` that have no sentence and were not asked for before. A film has none for its credits.
export function unsaidParts(store, project, names, asked = []) {
  const claims = sceneClaims(store, project);
  const before = new Set(asked.map(listKey));
  return names.filter((name) => !isCredits(name) && !before.has(listKey(name)) && !saidOfPart(store, project, name, claims).line);
}
export function unsaidLine(names) {
  if (!names.length) return null;
  const all = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0];
  return `Nobody has said in a sentence what happens in ${all}, and the owner reads that under the name before the film plays. Say it with propose, ${names.length > 1 ? 'a claim for each' : 'as a claim'}: {"subject": {"scene": ${JSON.stringify(names[0])}}, "predicate": "scene.line", "value": "...", "confidence": 0.9}. One sentence, with the main thing before its first comma.`;
}
