// Which version of a part the person chose for the next cut. The Film page writes a choice as a comment of theirs, "Use
// Ending from cut-1 (version 2)." or "Use Ending: quieter.", with where it is from: a moment of a cut, or the version an
// agent made. It holds until they take it back or choose another, and is done once a later cut has it.
import { parseNoteOrigin } from './note-origin.mjs';

const wordsOf = (p) => p.words?.text ?? p.text ?? '';
const MADE = /^made:b\d+$/;
// Which of these parts a choice is of, by its whole name, or null: "Use The lake house from cut-1." is none of "The lake".
// What follows the name is the cut it is from, or a colon and the version; of two names that both fit, the longer.
export function partChosen(p, parts) {
  const text = wordsOf(p);
  const at = parseNoteOrigin(p.origin);
  if (p.voice !== 'owner' || p.kind !== 'note' || !text.startsWith('Use ') || !(at || MADE.test(p.origin ?? ''))) return null;
  const after = at ? [` from ${at.film}.`, ` from ${at.film} (`] : [': ', ' version '];
  return parts.filter((n) => after.some((x) => text.startsWith(x, 4 + n.length) && text.startsWith(n, 4))).sort((a, b) => b.length - a.length)[0] ?? null;
}
// Whether something the owner said is such a choice, where no part is at hand.
export const isChoice = (p) => {
  if (p.voice !== 'owner' || p.kind !== 'note' || !/^Use \S/.test(wordsOf(p))) return false;
  const at = parseNoteOrigin(p.origin);
  return at ? wordsOf(p).includes(` from ${at.film}`) : MADE.test(p.origin ?? '');
};
// The version it is of, by its id, where an agent made it and no cut has had it.
export const versionChosen = (p) => (MADE.test(p.origin ?? '') ? p.origin.slice(5) : null);
// The standing choices for these parts, the newest of each alone: [{ part, note, time, text, version | cut, t }].
export function choicesOf(store, project, parts) {
  const all = store.listPrecedents({ project, status: 'standing' }).filter((p) => !p.superseded_by);
  return parts.flatMap((part) => {
    const p = all.filter((x) => partChosen(x, parts) === part).at(-1);
    if (!p) return [];
    const at = parseNoteOrigin(p.origin);
    return [{ part, note: p.id, time: p.time ?? null, text: wordsOf(p), ...(at ? { cut: at.film, t: at.t } : { version: versionChosen(p) }) }];
  });
}
