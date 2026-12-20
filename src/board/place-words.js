// The words of the one button and the panel it opens (one-place.js). Nothing here draws.
import { roughly } from './version-words.js';
import { NOT_CONNECTED } from './chat-words.js';

const n = (many, one) => `${many.toLocaleString('en-US')} ${one}${many === 1 ? '' : 's'}`;

export const BUTTON = { connect: 'Connect your chat', reconnect: 'Reconnect your chat', needs: (k) => (k === 1 ? '1 needs you' : `${k} need you`), working: (k) => `${k} working`, rest: 'Ask', aloud: (t) => `Your chats. ${t}` };
export const HEADINGS = { needs: 'Needs you', chats: 'Your chats', done: 'Done today' };
export const CONNECTION = {
  who: (program, folder, ago) => `${program ?? 'A chat'} in ${folder}, ${ago}`,
  question: (film) => `Connect this chat to ${film}?`, footageOnly: (film) => `Add this footage to ${film}?`, newFilm: (film) => `Start ${film} with this chat?`,
  hear: 'It hears what you pick and say here.',
  follow: (k) => (k ? `Its versions appear here, ${k.toLocaleString('en-US')} so far.` : 'Its versions appear here.'),
  footage: (k, stills) => (k ? `${n(k, stills ? 'new picture' : 'new clip')} ${k === 1 ? 'is' : 'are'} read in, on this Mac only.` : 'The footage is read in, on this Mac only.'),
  takes: (s) => `It takes about ${roughly(s)}.`,
  leaveOut: 'Leave out', putBack: 'Put back', yes: 'Connect', add: 'Add', notNow: 'Not now', busy: 'Connecting',
  done: 'Connected. Keep talking to your chat.', read: (line) => `Connected. ${line}`, failed: (why) => `Connected, but ${why.charAt(0).toLowerCase()}${why.slice(1)}`, declined: 'Not connected. You can still connect it under Your chats.', changed: 'Your chat changed what it asks for.', gone: 'This question is gone.', sayAgain: 'Say this in your chat:',
};
export const QUESTION = { inWords: 'Answer in your own words', show: 'Show it in the film', sent: (chat) => `Sent to ${chat}.`, older: (k) => `${k} more`, rule: (t) => `A suggested rule: ${t}` };
export const CHAT = {
  working: 'Working', waits: 'Waits for your answer', notConnected: NOT_CONNECTED, since: (t) => `${NOT_CONNECTED} since ${t}`, connect: 'Connect', reconnect: 'Reconnect', connecting: 'Connecting',
  again: 'Connected again. It hears you from its next step.', say: 'Say this in that chat:', line: 'Use cut0 for this film.', copy: 'Copy', copied: 'Copied',
  none: 'Nothing made today.', more: (k) => `${k} more today`, show: 'Show it in the film', ask: 'Ask it', stop: 'Stop', stopping: 'Stopping',
  chats: (k) => `${k} more chat${k === 1 ? '' : 's'}`, settings: 'Settings for this chat',
};
export const NOBODY = { line: 'No chat is connected to this film.', how: 'Say this in your chat:', then: 'Its question then stands here.' };
export const FIELD = {
  ask: 'Ask or say what to change', askOf: (what) => `Ask or say what to change in ${what}`, answer: 'Your answer', to: (chat) => `to ${chat}`, next: 'to the next chat that connects', own: "to cut0's own agent",
  waits: (chat) => (chat ? `Waits for ${chat}` : 'Waits for the next chat'), ended: 'Ended without an answer', notSent: 'cut0 could not be reached. Nothing was sent.',
};
export const AWAY = (ago) => `cut0 is not answering. This is from ${ago}.`;

// What was made today, counted by its kind.
const KINDS = [['version', 'version'], ['question', 'question'], ['rule', 'rule'], ['change', 'change'], ['post', 'note'], ['file', 'file']];
export const countsOf = (chats) => KINDS.map(([k, word]) => [chats.reduce((s, c) => s + (c.counts?.[k] ?? 0), 0), word]).filter(([k]) => k).map(([k, word]) => n(k, word)).join(', ');
