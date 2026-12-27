// Commands and answers as cut0 kit writes them for whoever runs the next one: what is given back can be run as it stands.
import { listKey } from '../work-folders/version-file.mjs';

// A word of a command as a shell takes it to the letter, whatever quotes and signs are in it.
export const arg = (text) => { const t = String(text); return /["$`\\!]/.test(t) ? `'${t.replace(/'/g, "'\\''")}'` : `"${t}"`; };
// The same where a plain name needs no signs around it: . or film/v1.
export const word = (text) => (/^[\w./~@%+,:-]+$/.test(String(text)) ? String(text) : arg(text));
// Something somebody said, inside a sentence.
export const saying = (text) => `"${String(text).replace(/"/g, "'")}"`;
// "Ending=The song steps back." as ['Ending', 'The song steps back.'], where it begins with one of these parts, whose names
// may have a = in them; else null.
export function partAndRest(text, parts) {
  const t = String(text);
  const whole = parts.filter((p) => t.startsWith(`${p}=`)).sort((a, b) => b.length - a.length)[0];
  if (whole !== undefined) return [whole, t.slice(whole.length + 1)];
  for (let i = t.indexOf('='); i > 0; i = t.indexOf('=', i + 1)) { const p = parts.find((x) => listKey(x) === listKey(t.slice(0, i))); if (p !== undefined) return [p, t.slice(i + 1)]; }
  return null;
}
// The parts a cut changes, for --declared; nothing where a name would be read there as something else.
export const declaredArg = (parts) => (parts.length && !parts.some((p) => /,|\d-\d|^credits[-_]?photos?$/i.test(p)) ? ` --declared ${arg(parts.join(','))}` : '');
