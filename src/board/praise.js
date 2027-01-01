// Whether what somebody says of a place of a film is praise, by plain words and with no model: for the Film page, which asks them once
// whether it is for all their films, and for what an agent passes on (places.mjs, place-said.mjs).
//
//   praises(text)       it says more than "yes, take it"
//   onlyPraises(text)   and nothing else: a note of that is a yes to the place it is on. "I love it, but the song is too loud" is a
//                       note to work on
const PRAISE = /\b(?:lov(?:e|ed|es|ing|ely)|lvoe|amazing|awesome|perfect(?:ly|ion)?|beautiful(?:ly)?|gorgeous|brilliant|genius|incredible|insane|stunning|fantastic|excellent|favou?rites?|best|goosebumps|chills|obsessed|masterpiece|smart|clever|nailed|unreal|magical|wow|so (?:good|cool|nice|sick|well)|really (?:good|cool|nice|well)|10\/10|this is it|exactly what i)\b/i;
const MORE = /\?|\b(?:but|except|though|although|however|not|no|never|nor|without|unless|only|just|too|less|more|if|wish|should|could|would|can|maybe|almost|why|instead|remove|delete|drop|lose|change|make|add|put|move|keep|fix|try|use|replace|shorter|longer|louder|quieter|faster|slower|hate|ugly|wrong|bad|used to|supposed)\b|n['\u2019]?t\b/i;
export const praises = (text) => PRAISE.test(String(text ?? ''));
export const onlyPraises = (text) => praises(text) && !MORE.test(String(text));
