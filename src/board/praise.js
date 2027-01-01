// Whether what somebody says of a place of a film is praise, by plain words and with no model: for the Film page, which asks them once
// whether it is for all their films, and for what an agent passes on (places.mjs, place-said.mjs).
//
//   praises(text)       it says more than "yes, take it"
//   onlyPraises(text)   and nothing else: a note of that is a yes to the place it is on. "I love it, but the song is too loud" is a
//                       note to work on
const PRAISE = /\b(?:lov(?:e|ed|es|ing|ely)|lvoe|amazing|awesome|perfect(?:ly|ion)?|beautiful(?:ly)?|gorgeous|brilliant|genius|incredible|insane|stunning|fantastic|excellent|favou?rites?|best|goosebumps|chills|obsessed|masterpiece|smart|clever|nailed|unreal|magical|wow|so (?:good|cool|nice|sick|well)|really (?:good|cool|nice|well)|10\/10|this is it|exactly what i|(?:so|really|pretty|super|very|is|looks?) (?:solid|sick(?! of))|(?:a|an|such|very|super|really|pretty) (?:cool|great|nice|lovely|funny|sweet|sick|pretty) (?:clip|shot|scene|moment|idea|concept|part|title|opening|intro|ending|transition|tranisiton))\b/i;
// "That is the feeling I need", and not "that is the clip I need".
const NEEDED = /\bthat(?:['\u2019]?s| is| was) (?:exactly |just )?(?:what|the (?!one|clip|song|shot|version|part|file|photo|picture|video)\p{L}+(?: \p{L}+)?) (?:i|we) (?:need|needed|love|loved|was looking for|were looking for)\b/iu;
const MORE = /\?|\b(?:but|except|though|although|however|not|no|never|nor|without|unless|only|just|too|less|more|if|wish|should|could|would|can|maybe|almost|why|instead|remove|delete|drop|lose|change|make|add|put|move|keep|fix|try|use|replace|shorter|longer|louder|quieter|faster|slower|hate|ugly|wrong|bad|used to|supposed)\b|n['\u2019]?t\b/i;
export const praises = (text) => PRAISE.test(String(text ?? '')) || NEEDED.test(String(text ?? ''));
export const onlyPraises = (text) => praises(text) && !MORE.test(String(text));
