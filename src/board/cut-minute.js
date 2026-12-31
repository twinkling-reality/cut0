// First Minute, beside the name of the newest cut (src/first-minute.mjs): whether they say yes to it. Until they do, whoever wants to send them a
// whole film hears that its first minute goes first. A press on its name plays it; the answer that is on is taken back with a press on it.
import { h } from './view.js';
import { clock } from './film-shape.js';

const ANSWERS = [{ says: 'yes', label: 'Yes' }, { says: 'no', label: 'No' }];
// named: whether its name stands there, which it does not where the cut itself is called so.
export function minutePress(is, { named, busy, say, play }) {
  if (!is) return [];
  return [h('div', { class: 'cut-minute', role: 'group', 'aria-label': 'First Minute' },
    named ? h('button', { class: 'cut-minute-name', type: 'button', 'data-act': 'minute', title: `Play to ${clock(is.end_s)}`, text: 'First Minute', onclick: play }) : null,
    ...ANSWERS.map((a) => h('button', { class: `cut-minute-says${is.says === a.says ? ' on' : ''}`, type: 'button', 'data-minute': a.says, 'aria-pressed': String(is.says === a.says), disabled: busy ? '' : null, text: a.label, onclick: () => say(is.says === a.says && is.id ? null : a.says) })))];
}
// What is written down for it. A new answer takes the place of the one before.
export function minuteSays(project, is, says) {
  const of = { op: 'precedent', project, scope: 'item', ...(is.id ? { supersedes: [is.id] } : {}) };
  if (!says) return [{ ...of, kind: 'reversal', text: 'No answer to the first minute any more.' }];
  return [says === 'yes' ? { ...of, kind: 'pick', origin: is.origin, pick: 'The first minute', text: 'Yes to the first minute.' } : { ...of, kind: 'rejection', origin: is.origin, rejected: [{ option: 'The first minute' }], text: 'No to the first minute.' }];
}
