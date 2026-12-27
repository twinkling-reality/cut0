// What happens in each part of a cut, in a sentence, said with the command that sends it (--happens "<part>=<sentence>"). The person
// reads it under the name of the part before the film plays. Before, the answer to the send asked for it, a call for each part.
import { arg, partAndRest } from './command-words.mjs';
import { asChat, hasChat } from './as-chat.mjs';
import { checkSceneLine } from '../records.mjs';
import { unbracket } from '../says-why.mjs';

const nap = (ms) => new Promise((r) => setTimeout(r, ms));
export const happensAs = (part) => `--happens ${arg(`${part}=<what happens in it, in a sentence>`)}`;

// "The door opens=The first people come in." of the parts of this film, as { "The door opens": "The first people come in." }.
export function happensIn(raw, parts) {
  return Object.fromEntries([raw ?? []].flat().filter((x) => typeof x === 'string').map((text) => {
    const [part, rest] = partAndRest(text, parts) ?? [];
    if (!part) throw new Error(`--happens ${JSON.stringify(text.slice(0, 80))} names no part of this film. Say it as ${happensAs(parts[0] ?? 'Opening')}. Its parts: ${parts.join(', ')}. Nothing was sent.`);
    const said = unbracket(rest).trim(); if (!said || /^<.*>$/.test(rest.trim())) throw new Error(`--happens does not say what happens in ${part}. Nothing was sent. Say it as ${happensAs(part)}`);
    return [part, checkSceneLine(said, '--happens')];
  }));
}

// Has cut0 keep them, as said by the chat of this folder. A part is known there once cut0 has read the cut, which takes it a few
// seconds. Gives the line for the answer.
export async function sayHappens(at, project, said, { waitMs = 15000 } = {}) {
  let left = Object.entries(said); let why = 'cut0 did not answer for the chat of this folder'; if (!left.length) return null;
  for (const end = Date.now() + (hasChat(at) ? waitMs : 0); ;) {
    const not = [];
    for (const [scene, value] of left) {
      const r = await asChat(at, 'propose', { project, claims: [{ subject: { scene }, predicate: 'scene.line', value, confidence: 0.9, basis: 'judged', how: 'said with the cut that was sent' }] });
      if (r && r.status < 300) continue;
      not.push([scene, value]); if (r) why = String(r.out?.line ?? 'cut0 did not take it').split('\n')[0];
    }
    left = not; if (!left.length || Date.now() >= end) break;
    await nap(1000);
  }
  const names = left.map(([p]) => p);
  return left.length ? `What happens in ${names.join(', ')} is NOT kept: ${why.replace(/\.$/, '')}. Say it again with propose, a claim for each: {"subject": {"scene": ${JSON.stringify(names[0])}}, "predicate": "scene.line", "value": "...", "confidence": 0.9}.` : null;
}
