// Whose wording a sentence is that stands for what the person said: theirs, letter for letter, or that of the agent which passed it on
// (`words_kind` of a precedent: verbatim or paraphrase, graph/precedents.mjs). Only what they said or wrote themselves is told in
// quotation marks, counted as a word that comes back, or taken for praise. What an agent worded is told where there is nothing of theirs.
//
//   wording(precedent)   { by: 'agent' } where an agent worded it, and nothing where they did: it stands beside the text wherever that is told.
//                        Of a verdict as it is handed in (words_kind) the same
//   MARK                 what an agent is told who passes words on without saying whose they are
//   andSo(word, quoted)     the words at the end of a sentence that tells what they did: : "theirs", or: . An agent put it so: "its own"
//   theirs(word)         whether a word as it is told ({ text, by? }) is in their own wording
//   bothOf(words)        { own, put }: those of theirs; put: an agent's, only where none is theirs
//   saidOr(words, line)  the same in a line of text: line(own) where there is one of theirs, else what an agent made of it
//   saidSo(precedent, told)  who said it, before the sentence in a line: told where they did, "an agent put it so" where an agent worded it
export const MARK = '"verbatim" where the text is what they said or wrote, letter for letter; "paraphrase" where you put it into words, in whole or in part. cut0 call relay marks by itself what they typed in this chat';
export const wording = (p) => ((p?.words?.kind ?? p?.words_kind) === 'paraphrase' ? { by: 'agent' } : {});
export const saidSo = (p, told = 'they said') => (p?.words?.kind === 'paraphrase' || p?.by === 'agent' ? 'an agent put it so:' : told);
export const andSo = (w, quoted) => (w?.text ? `${theirs(w) ? '' : '. An agent put it so'}: ${quoted(w.text)}` : '');
export const theirs = (w) => w.by !== 'agent';
export const bothOf = (words) => { const own = words.filter(theirs); return { own, put: own.length ? [] : words }; };
export const saidOr = (words, line, cut = String) => { const { own, put } = bothOf(words); return own.length ? line(own) : put.length ? `An agent put it so: ${cut(put[0].text)}` : null; };
