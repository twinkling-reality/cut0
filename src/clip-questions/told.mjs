// What an agent is told of the person's answers and of what still waits for one, beside whatever else it asked for.
//
//   answersTold(store, project, asset, reader, [from, to])   { person_says?, waits_for_person? } of a clip, or of some seconds of it
//   waitsTold(store, project, reader, asset?)                the same of a film: { waits_for_person: { line, open, questions } }
import { overlaps } from '../holds.mjs';
import { answersOf } from './answers.mjs';
import { openFor } from './open.mjs';

const FEW = 12;
export const DO_NOT_GUESS = 'cut0 asks the person this: do not guess at it. Work without it, or say that it is open.';
const near = (x, within) => !within || overlaps(x.in_s, Math.max(x.out_s, x.in_s + 0.01), [within]);
// Their words as they gave them, with what they were asked and when.
const said = ({ question, quote, said: words, words_kept, in_s, out_s, at }) => ({ question, ...(quote ? { quote } : {}), ...(words_kept ? { words_kept } : { said: words }), in_s, out_s, at });

export function answersTold(store, project, asset, reader, within = null) {
  if (!project) return {}; const mine = answersOf(store, project, asset, reader).filter((a) => near(a, within)); const open = openFor(store, project, reader, asset).filter((q) => q.clips.some((c) => near(c, within)));
  return { ...(mine.length ? { person_says: mine.map(said) } : {}), ...(open.length ? { waits_for_person: open.map(({ clips, ...q }) => ({ ...q, in_s: clips[0].in_s, out_s: clips[0].out_s, line: DO_NOT_GUESS })) } : {}) };
}
export function waitsTold(store, project, reader, asset = null) {
  const open = openFor(store, project, reader, asset); if (!open.length) return {}; const n = open.length;
  return { waits_for_person: { open: n, line: `${n} ${n === 1 ? 'question waits' : 'questions wait'} for the person. ${n === 1 ? DO_NOT_GUESS : 'Do not guess at what one asks: work without it, or say that it is open.'}`, questions: open.slice(0, FEW), ...(n > FEW ? { left_out: n - FEW } : {}) } };
}
