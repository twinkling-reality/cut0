// What two moments mean to each other where their words do not say it: "not a single puncture" and, weeks later, somebody in a ditch with
// a wheel off. The model on this Mac that describes clips is asked, words alone and one pair at a time, about the pairs that have a little
// in common and are far apart (story-links.mjs `maybe`), two for each clip at the most. It is only asked where the owner lets it describe
// clips (look.here), it is told no more than an agent may know, and no pair is asked twice as long as its words are the same.
//
//   judgeSome(store, project, reader, { ask, stop })   asks about what was not asked yet; ask({ prompt }) -> its words. anew: false where who calls has the links put together anew
import { outdate } from './links-kept.mjs';
import { linksOf } from './story-links.mjs';
import { VERDICTS, judgedIn, wroteVerdict } from './link-verdicts.mjs';

const WHAT = {
  cause: 'the first leads to the second: a plan, a vow, a warning or a boast, and what came of it',
  joke: 'the second calls back to the first: the same joke, or somebody plays it again',
  answer: 'the first asks something, and the second answers it, in words or by what is seen',
  back: 'the very same thing, not only a thing of the same sort, turns up again',
  none: 'none of these, or not sure',
};
export const askOf = ({ a, b, days }) => `Two moments of the same people's footage. The second was filmed ${days} days after the first.
FIRST: ${a}
SECOND: ${b}
What is the second to the first? ${VERDICTS.map((k) => `"${k}": ${WHAT[k]}.`).join(' ')}
Most pairs are "none". Answer as JSON: {"kind": "...", "why": "one plain sentence of at most 20 words"}`;
export function verdictFrom(text) {
  let v = null; try { v = JSON.parse(/\{[^]*\}/.exec(String(text))?.[0] ?? ''); } catch { return null; }
  const kind = String(v?.kind ?? '').toLowerCase(); if (!VERDICTS.includes(kind)) return null; const why = typeof v.why === 'string' ? v.why.replace(/\s+/g, ' ').replace(/\s*\u2014\s*/g, ', ').trim().slice(0, 200) : null; return { kind, ...(why ? { why } : {}) };
}
// maybe: the pairs, where they were put together before (links-kept.mjs).
export const leftToJudge = (store, project, reader, maybe = linksOf(store, project, reader).maybe) => { const had = judgedIn(store, project); return maybe.filter((x) => !had.has(x.key)); };
export async function judgeSome(store, project, reader, { ask, stop = () => false, most = Infinity, onOne = () => {}, maybe = undefined, anew = true } = {}) {
  const left = leftToJudge(store, project, reader, maybe); const done = { asked: 0, yes: 0, silent: 0, left: left.length };
  for (const x of left) {
    if (done.asked >= most || stop()) break; const v = verdictFrom(await ask({ prompt: askOf(x) })); wroteVerdict(store, project, x.key, v ?? { kind: 'none', silent: true });
    done.asked += 1; done.left -= 1; if (!v) done.silent += 1; else if (v.kind !== 'none') done.yes += 1; onOne(done);
  }
  if (done.asked && anew) outdate(store, project); return done;
}
