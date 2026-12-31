// When the clip in hand on Footage was filmed, where the clock of its camera was put right (library.js): what was moved and by how much, what
// that rests on, what the camera wrote, and the way to set it, to keep the camera's own time and to take that back (src/clock-hand.mjs).
import { h } from './view.js';

export const readClockLine = (api, project, clip, filmed) => api.read(`/api/board/clocks?${new URLSearchParams({ project, clip, filmed })}`).then((r) => r.line);
export const sayClock = (api, project, clip, what) => api.act([{ op: 'camera_clock', project, clip, ...what }]);

// k: the record's clock; now: the time that stands, for the field; it: what is typed for it now, { text, line }, or null; on: what its buttons do;
// said: a day and a time in the page's words.
export function clockBox(k, { now, it, on, said }) {
  const button = (text, run) => h('button', { class: 'lib-part', type: 'button', 'data-act': text, onmousedown: (ev) => ev.preventDefault(), onclick: run, text });
  if (it) {
    return h('div', { class: 'lib-wrote lib-clock' },
      h('p', { class: 'lib-wrote-by', text: `The day and time it was filmed, in local time. The other clips of ${k.camera} move with it.` }),
      h('input', { class: 'field in-row lib-answer-field', type: 'datetime-local', step: '1', value: it.text ?? now, 'aria-label': 'Time Filmed', oninput: (ev) => on.typed(ev.target.value) }),
      it.line ? h('p', { class: 'lib-wrote-by', role: 'status', text: it.line }) : null,
      h('p', { class: 'lib-wrote-by lib-answer-acts' }, button('Save', on.save), button('Cancel', on.cancel)));
  }
  if (!k.by) return h('p', { class: 'lib-wrote-by lib-answer-acts lib-clock' }, button('Set Time', on.change));
  return h('div', { class: 'lib-wrote lib-clock', 'data-by': k.by },
    k.by === 'kept' ? h('p', { class: 'lib-wrote-text', text: `You kept the time ${k.camera} wrote.` }) : k.line ? h('p', { class: 'lib-wrote-text', text: k.line }) : null,
    k.rests ? h('p', { class: 'lib-wrote-by', text: k.rests }) : null,
    k.wrote ? h('p', { class: 'lib-wrote-by', text: `The camera wrote ${said(k.wrote)}.` }) : null,
    h('p', { class: 'lib-wrote-by lib-answer-acts' }, button('Set Time', on.change), k.by === 'cut0' ? button('Keep Camera Time', on.keep) : button('Take Back', on.takeBack)));
}
