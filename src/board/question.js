// The one question block: whatever waits for him reads and is answered the same way in every view that
// shows it. It draws the words asking.js gives of a waiting thing (wordsOf), top to bottom, each only
// when there is one:
//
//   who       who asks and when, one line in the label size
//   pictures  the shots it is about, each a squircle at its own shape, in one row
//   question  what is asked, whole, in the weight of a name
//   said      his own words, where the question rests on them
//   lines     a plan's own lines; notes, what else is true of it, small
//   answers   each on its key, 1 to 9, then the few that have a letter
//   more      the background, two lines until it is opened
//
// It knows no view, no film and no place: `press(id)` is told which answer was pressed, by the id
// answersOf gives it, and `still(ask, place)` gives the picture of a shot once there is one. Where the
// block stands and how wide it is are its view's.
import { h } from './view.js';
import { setPicture, shapeOf } from './picture.js';

// How high the pictures of a question stand, and how many at most.
export const PICTURE = 96;
const PICTURES = 3;
// The answers that have a letter for a key, after those on a number.
const LETTERS = [['G', 'lift'], ['X', 'decline'], ['C', 'change']];

// Every answer he can give, in order: { key, id, label, note, on, send, done }. `key` is what he presses,
// `id` what `press` is told, `send` what the answer sends (asking.js).
export const answersOf = (w) => [
  ...w.answers.map((a, i) => { const key = a.key ?? String(i + 1); return { ...a, key, id: `answer:${key}` }; }),
  ...LETTERS.filter(([, id]) => w.other?.[id]).map(([key, id]) => ({ ...w.other[id], label: w.other[id].done, key, id })),
];

// Answers on their keys, each a button; the one he gave before is marked, and the one whose song or
// picture is in hand (`inHand`, its words).
function answersList(answers, press, { inHand = null, busy = false, quiet = false } = {}) {
  return h('ol', { class: `reading-answers${quiet ? ' quiet' : ''}` }, ...answers.map((a) => h('li', {},
    h('button', { class: `reading-choice${a.on ? ' on' : ''}`, type: 'button', 'data-answer': a.key, disabled: busy, ...(a.on ? { 'aria-pressed': 'true' } : {}), onmousedown: (ev) => ev.preventDefault(), onclick: () => press?.(a.id) },
      h('span', { class: 'frame-key', text: a.key }), h('span', { class: `reading-answer${inHand !== null && a.label === inHand ? ' in-hand' : ''}` }, h('span', { text: a.label }), ...(a.note ? [h('span', { class: 'reading-note', text: a.note })] : []))))));
}
// A shot's place is kept from the start, empty until its picture is there, so nothing under it moves.
function picturesRow(asks, still, high) {
  return h('div', { class: 'reading-pictures' }, ...asks.slice(0, PICTURES).map((ask, i) => {
    const img = still(ask, `question:${i}`) ?? null;
    const el = h('div', { class: 'reading-picture' });
    setPicture(el, high * (img ? shapeOf(img) : 16 / 9), high, img);
    return el;
  }));
}

// `w`        the words of the thing (asking.js wordsOf)
// `press`    told the id of the answer he pressed
// `still`    (ask, place) => the decoded picture of that shot, or null while there is none
// `inHand`   the answer whose picture he is on, by its words
// `open`     whether the background is open; `read`, one he only reads: it stands whole, his words named
// `high`     how high its pictures may be, where its view has less room
// `own`      what a press on / opens, his own words, as the last row (its view's panel takes them)
// `busy`     while an answer is on its way none can be pressed; `quiet`, while he types the number keys
//            are the field's: their caps go pale, the words still take a press
export function questionBlock(w, { press = null, still = null, inHand = null, open = false, read = false, high = PICTURE, own = null, busy = false, quiet = false } = {}) {
  const answers = answersOf(w);
  return h('section', { class: 'question' },
    h('p', { class: 'reading-who', text: w.who }),
    w.pictures?.length && still ? picturesRow(w.pictures, still, high) : null,
    h('p', { class: 'reading-question', text: w.question }),
    w.said ? h('p', { class: 'reading-his', text: read ? `You: ${w.said}` : w.said }) : null,
    w.lines.length ? h('ol', { class: 'reading-plan' }, ...w.lines.map((t) => h('li', { text: t }))) : null,
    ...(w.notes ?? []).map((t) => h('p', { class: 'reading-noted', text: t })),
    answers.length || own ? answersList([...answers, ...(own ? [{ key: '/', id: 'words', label: own }] : [])], press, { inHand, busy, quiet }) : null,
    w.more ? h('p', { class: `reading-context${read ? ' whole' : ''}${open ? ' open' : ''}`, text: w.more }) : null);
}

// His answer, standing where the question was: the question small above it. `change`, the words of the
// one way on it still has, where it can be given again.
export function answeredBlock({ who, question, label, change = null }, { press = null } = {}) {
  return h('section', { class: 'question answered' },
    h('p', { class: 'reading-who', text: who }),
    h('p', { class: 'reading-asked', text: question }),
    h('p', { class: 'reading-question', text: label }),
    change ? answersList([{ key: 'C', id: 'change', label: change }], press) : null);
}
