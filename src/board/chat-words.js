// daemon reads the same words, so that no chat is given one of them as its title (src/roles.mjs).
export const REFUSED = 'Key refused, connect again';
// The same of the chats together, in the left list.
export const REFUSED_SHORT = 'Refused';
export const ENDED = 'The chat still calls, but its key no longer works.';
export const OLD_REFUSED = 'Old key refused';
export const NOT_YET = 'Not heard from yet';
export const DISCONNECTED = 'Disconnected';
export const UNTITLED = 'Untitled chat';
export const ADD = 'Connect a chat';
export const numbered = (n) => `Chat ${n}`;
// What the film's chats are called by their program, as the story read gives it ({ lane: name }).
let programs = new Map();
export const callChats = (called) => { programs = new Map(Object.entries(called ?? {})); };
// A chat as he knows it, the same wherever the screen names it: its work's title, else its program or the
// number cut0 gave it when he connected it, else its role.
export const chatName = ({ lane, title = null, role = null }) => title ?? calledBy(/^chat-\d+$/.test(lane ?? '') ? lane : role ?? UNTITLED);
export const calledBy = (name) => (/^chat-\d+$/.test(name ?? '') ? programs.get(name) ?? numbered(name.slice(5)) : name);
// Whether a name is only a number or a program's, so that a title the chat has says more.
export const onlyNumber = (name) => /^Chat \d+$/.test(name ?? '') || [...programs.values()].includes(name);
export const heardWhen = (when) => `Heard ${when}`;

export const SAID = [REFUSED, REFUSED_SHORT, ENDED, OLD_REFUSED, NOT_YET, DISCONNECTED, UNTITLED, ADD, 'Connected', 'Connect again', 'Disconnect'];
const key = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '');
const WHOLE = new Set(SAID.map(key));
// With anything after them these still read as the state of a chat.
const START = ['key-refused', 'old-key-refused', key(NOT_YET)];
const HEARD = /^heard-(?:(?:just-)?now|today|yesterday|\d+-(?:(?:min|minutes?|h|hours?|days?)-ago|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec))$/;
export function saidOfAChat(text) {
  const k = key(text);
  return WHOLE.has(k) || START.some((s) => k === s || k.startsWith(`${s}-`)) || /^chat-\d+$/.test(k) || HEARD.test(k);
}
