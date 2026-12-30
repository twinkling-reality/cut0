// A rule cut0 asked the person about (learned.mjs) and they said yes to in the chat is kept as what it is: their own words, and what
// they were asked. To whoever reads the rules it reads as the rule: { text, kind, yes }. One they took in cut0 as it stood says so
// (AS_ASKED), and has no yes. What they said once they were asked about in their own words (learned.mjs, `saidOnce`), and as those it
// stands. null for every other precedent, also for one they took in words of their own.
export const ORIGIN = 'suggestion:';
const ONCE = `${ORIGIN}said:`;
export const AS_ASKED = 'Taken as cut0 worded it.';
// What cut0 worded names a part, whose name the person keeps to themselves, by its id: to them it is told by its name.
export const partNamed = (text, origin, nameOf) => {
  const id = typeof origin === 'string' && origin.startsWith(ORIGIN) ? /:in-([^:]+)(?::not)?$/.exec(origin)?.[1] : null;
  return id && text ? text.split(' ').map((w) => (w === id ? nameOf(id) ?? w : w)).join(' ') : text;
};
export const ruleAsked = (p) => {
  if (p?.kind !== 'rule' || !p.text || typeof p.origin !== 'string' || !p.origin.startsWith(ORIGIN)) return null;
  return p.question ? { text: p.question, kind: p.origin.startsWith(ONCE) ? 'verbatim' : 'paraphrase', yes: p.text } : p.context === AS_ASKED ? { text: p.text, kind: 'paraphrase' } : null;
};
