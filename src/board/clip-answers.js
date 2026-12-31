// What the person answered about the clip in hand on Footage (library.js), under its name: the question, their words and when, and the
// ways to change them and to take them back. What was answered in another film about the same file stands here too.
import { h } from './view.js';
import { byYou } from './kept.js';

// `it`: what is typed for it now, { text }, or null; `on`: what its buttons do.
export function answerBox(a, it, on) {
  const button = (text, run) => h('button', { class: 'lib-part', type: 'button', 'data-act': text, onmousedown: (ev) => ev.preventDefault(), onclick: run, text });
  return h('div', { class: 'lib-wrote lib-answer', 'data-by': 'person', 'data-answer': a.key },
    h('p', { class: 'lib-wrote-by', text: a.question }),
    a.quote && a.quote !== a.said ? h('p', { class: 'lib-wrote-by', text: `\u201c${a.quote}\u201d` }) : null,
    it ? h('input', { class: 'field in-row lib-answer-field', type: 'text', value: it.text ?? a.said, maxlength: '400', 'aria-label': 'Your Answer', oninput: (ev) => { it.text = ev.target.value; } })
      : h('p', { class: 'lib-wrote-text', text: a.said }),
    h('p', { class: 'lib-wrote-by lib-answer-acts' }, h('span', { text: byYou(a.at) }), ...(it ? [button('Save', on.save), button('Cancel', on.cancel)] : [button('Change', on.change), button('Take Back', on.takeBack)])));
}
