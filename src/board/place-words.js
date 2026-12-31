// The words of the one button and the panel it opens (one-place.js). Nothing here draws.
import { roughly } from './version-words.js';
import { NOT_CONNECTED, UNTITLED } from './chat-words.js';

const n = (many, one) => `${many.toLocaleString('en-US')} ${one}${many === 1 ? '' : 's'}`;

// To whom something goes: a chat with no name yet is his agent.
export const whom = (chat) => (chat === UNTITLED ? 'your agent' : chat);

export const BUTTON = { connect: 'Connect Chat', reconnect: 'Reconnect Chat', needs: (k) => (k === 1 ? '1 question' : `${k} questions`), working: (k) => `${k} working`, rest: 'Ask' };
export const HEADINGS = { needs: 'A question', ask: 'Ask', chats: 'Your Chats', done: 'Done today' };
export const CONNECTION = {
  question: (program, film) => `Connect ${program ?? 'your chat'} to ${film}?`, footageOnly: (film) => `Add this footage to ${film}?`,
  from: (folder, ago, isNew) => `${isNew ? 'New film from' : 'From'} ${folder}, ${ago}`,
  // What a yes always means: a sentence, not a choice. Each can be ended in Settings.
  does: (hear, follow) => (hear && follow ? 'It sees your comments and choices, and its versions show up here.' : hear ? 'It sees your comments and choices.' : follow ? 'Its versions show up here.' : null),
  // Both kinds by their number: a yes to a folder of photos is one to the clips in it too.
  footage: ({ clips = 0, stills = 0 }) => [clips && n(clips, 'new clip'), stills && n(stills, 'new photo')].filter(Boolean).join(' and ') || 'Your Footage',
  footageHow: (s, out = 0) => `${s >= 60 ? `Read on this Mac only, in about ${roughly(s)}` : 'Read on this Mac only'}${out ? `. ${n(out, 'file')} there ${out === 1 ? 'is' : 'are'} left out` : ''}`,
  speech: 'Spoken Words', speechHow: 'Agents can search what is said in your footage. The words leave this Mac.',
  writes: (files) => `Writes ${files.join(' and ')}.`,
  yes: 'Connect', add: 'Add', notNow: 'Not Now', busy: 'Connecting',
  // What he turned off is named with the yes, since a chat that is connected has no footage by that alone.
  without: ({ clips = 0, stills = 0 }) => `Connected without ${[clips && n(clips, 'clip'), stills && n(stills, 'photo')].filter(Boolean).join(' and ') || 'your footage'}. To add ${clips + stills > 1 ? 'them' : 'it'} later, ask your chat.`,
  done: 'Connected. Keep talking to your chat.', failed: (why) => `Connected, but ${why.charAt(0).toLowerCase()}${why.slice(1)}`, declined: 'Not connected. You can still connect it in Settings.', changed: 'Your chat changed what it asks for.', gone: 'This question is gone.', sayAgain: 'Say this in your chat:',
};
// Changes to the films themselves, asked by a chat as one question (src/setup/film-changes.mjs).
export const FILMS = {
  from: (folder, ago) => `From ${folder} · ${ago}`, facts: (list) => list.join(' · '),
  yes: 'Make Changes', busy: 'Making Changes', notNow: 'Not Now', undo: 'Undo', undoing: 'Undoing', close: 'Close', row: 'Films Changed', none: 'No Films Changed',
  wrong: (value, why) => `${value}. ${why}`, declined: 'Nothing was changed.', changed: 'Something changed since this was asked. This is how it is now.',
};
export const QUESTION = { at: (i, k) => `${i} of ${k}`, later: 'Later', show: 'Show it in the film', sent: (chat) => `Sent to ${whom(chat)}.` };
export const CHAT = {
  working: 'Working', waits: 'Waits for your answer', notConnected: NOT_CONNECTED, since: (t) => `${NOT_CONNECTED} since ${t}`, connect: 'Connect', reconnect: 'Reconnect', connecting: 'Connecting',
  again: 'Connected again. It hears you from its next step.', say: 'Say this in that chat:', line: 'Use cut0 for this film.', copy: 'Copy', copied: 'Copied',
  none: 'Nothing made today.', more: (k) => `${k} more today`, show: 'Show it in the film', ask: 'Ask', stop: 'Stop', stopping: 'Stopping',
  chats: (k) => `${k} more chat${k === 1 ? '' : 's'}`, settings: 'Chat Settings',
};
export const NOBODY = { line: 'No chat is connected to this film.', how: 'Say this in your chat:', then: 'Its question then stands here.' };
export const FIELD = {
  ask: 'Ask or say what to change', askOf: (what) => `Ask or say what to change in ${what}`, answer: 'Answer in your own words', to: (chat) => `to ${whom(chat)}`, next: 'to the next chat that connects', own: "to cut0's own agent",
  waits: (chat) => (chat ? `Waits for ${whom(chat)}` : 'Waits for the next chat'), ended: 'Ended without an answer', notSent: 'cut0 could not be reached. Nothing was sent.',
};
export const AWAY = (ago) => `cut0 is not answering. This is from ${ago}.`;

// What was made today, counted by its kind.
const KINDS = [['version', 'version'], ['question', 'question'], ['rule', 'rule'], ['change', 'change'], ['post', 'note'], ['file', 'file']];
export const countsOf = (chats) => KINDS.map(([k, word]) => [chats.reduce((s, c) => s + (c.counts?.[k] ?? 0), 0), word]).filter(([k]) => k).map(([k, word]) => n(k, word)).join(', ');
