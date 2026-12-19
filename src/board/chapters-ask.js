// bottom, each only when it exists: the heading (what it is about; "3 of 3" at its right end), his
// line right aligned, who answered with the model and when, the answer (the only ink block),
// a verdict's choices, what an answer may cost when cut0's own agent is asked, and the field, lowest, the Library's search field, its placeholder saying
// who gets it and the model that will answer at its right end. One exchange at a time; Up and Down
// step. The same places for an ask (the owner's op ask_agent, or a run of cut0's own agent,
// POST /api/owner/run), a verdict, a new version, and his own words on a post. Asks come from /api/board/asks
// (owner-views.mjs), runs from /api/board/runs (runner.mjs).
import { h, modelName } from './view.js';
import { commandButton } from './frame.js';
import { waitsWords } from './kept.js';

// The ask op's own limit on its text (agent-asks.mjs TEXT_MAX).
const ASK_MOST = 4000;
// The panel's padding and the room between the field's text and the model at its right end.
const PAD = 12;
const MODEL_GAP = 8;

let ctx = null;
function textWidth(text) {
  if (typeof document === 'undefined') return text.length * 7;
  ctx ??= document.createElement('canvas').getContext('2d');
  ctx.font = '400 13px Inter, system-ui, sans-serif';
  ctx.letterSpacing = '-0.13px';
  return ctx.measureText(text).width;
}

// What the line reaches: the chosen part, or the version in hand when the daemon keeps it as a
// branch ("b12"); any other version asks about its part.
export function askTarget(st, ch) {
  if (!ch?.part) return null;
  const part = ch.part.node;
  const branch = ch.down && ch.version ? verdictTarget(ch) : null;
  return { part: part.id, ...(branch ? { branch } : { scene: part.id }) };
}
// A verdict goes on a version the daemon keeps as a branch ("b12"); a new version is planned on a
// part with no parts inside it, from the part or from its versions row.
export function verdictTarget(ch) {
  if (!ch?.down || !ch.version) return null;
  return [ch.version.branch, ch.version.id].find((x) => typeof x === 'string' && /^b\d+$/.test(x)) ?? null;
}
export function newVersionTarget(ch) {
  if (!ch?.part) return null;
  return (ch.part.node.children ?? []).length ? null : ch.part.node.id;
}
// The verdicts, numbered as the daemon's words (records.mjs VERSION_VERDICT_STATUSES). Its `cut` is his no
// to a version, which an editor would read as an edit.
export const VERDICTS = [['keep', 'Keep'], ['revise', 'Revise'], ['maybe', 'Maybe'], ['cut', 'Drop']];
// Said when his words are sent with no verdict chosen: the number pressed next is the verdict.
export const CHOOSE = 'Choose 1 to 4 first.';

// Whether a scene is the part or inside it, and the part's versions by id and branch.
function within(st, partId) {
  const film = st.film;
  const node = film.byId.get(partId);
  if (!node) return null;
  const inside = (id) => { for (let n = film.byId.get(id), i = 0; n && i < 50; n = film.byId.get(n.parent), i++) if (n.id === partId) return true; return false; };
  const versions = new Set(node.versions.flatMap((v) => [v.id, v.branch]).filter(Boolean));
  return { inside, versions };
}
// The asks about a part: on it or anything inside it, or on one of its versions; newest first.
export function asksOf(st, partId) {
  const w = within(st, partId);
  if (!w) return [];
  return (st.asks ?? []).filter((a) => (a.scene && w.inside(a.scene)) || (a.branch && w.versions.has(a.branch)));
}
// cut0's own runs about a part, newest first: those asked about it (mode ask), and those building a
// version of it after GO (mode agent) while they work, or once he stopped them here.
const building = (st, r) => r.mode === 'agent' && r.phase !== 'plan' && (r.status === 'running' || !!st.ask.stopped?.has(r.run));
// One that its money limit ended (run-cost.mjs), whatever it was for: its read says how to go on.
const spentOut = (r) => r.stopped_by === 'cost';
export function runsOf(st, partId) {
  const w = within(st, partId);
  if (!w) return [];
  return (st.runs ?? []).filter((r) => (r.mode === 'ask' || building(st, r) || spentOut(r)) && ((r.scene && w.inside(r.scene)) || [r.branch, r.version].some((x) => x && w.versions.has(x))));
}
// How long a run has worked, in the board's words: "2 min", "1 h 5 min".
export function workedFor(since, now = Date.now()) {
  const min = Math.max(1, Math.round((now - Date.parse(since)) / 60000));
  return Number.isFinite(min) ? (min < 60 ? `${min} min` : `${Math.floor(min / 60)} h${min % 60 ? ` ${min % 60} min` : ''}`) : null;
}
export const OWN = "cut0's own agent";
const ENDED = new Set(['failed', 'timeout', 'interrupted', 'incomplete', 'declined']);
// The exchanges about a part, newest first: the one refused or just sent, then the asks and cut0's
// own runs together by time. Each: his line, its state (answered, waiting, ended, refused), the
// answer, who answered, the model and route, when, and while it waits, who for ({ name }; `waitsFor`
// says it of an ask, null while that is not known).
export function exchangesOf(st, partId, { titleOf, agoOf, waitsFor }) {
  const asks = asksOf(st, partId).map((a) => ({
    key: a.id, time: a.time, text: a.text, state: a.status === 'answered' ? 'answered' : 'waiting', answer: a.answer_text ?? null,
    who: titleOf(a.answered_by) ?? 'An agent', model: modelName(a.model), when: a.answered_time ? agoOf(a.answered_time) : null, waits: a.status === 'answered' ? null : waitsFor(a),
  }));
  const runs = runsOf(st, partId).map((r) => {
    const stopped = st.ask.stopped?.get(r.run) ?? (r.status === 'stopped' ? r.ended ?? r.time : null);
    const state = spentOut(r) ? 'limit' : r.reply_line ? 'answered' : stopped ? 'stopped' : r.status === 'running' && r.phase !== 'plan' ? 'working' : ENDED.has(r.status) || r.status === 'done' ? 'ended' : 'waiting';
    return {
      key: r.run, run: r.run, time: r.time, text: r.request ?? r.title ?? '', state, answer: state === 'stopped' ? null : r.reply_line ?? null,
      who: OWN, model: r.served ?? modelName(r.model), when: agoOf(stopped ?? r.ended ?? r.time), waits: { name: OWN }, since: r.time,
      ...(spentOut(r) ? { limit: r.limit_usd, most: r.again?.op?.cost_max_usd ?? null } : {}),
    };
  });
  const list = [...asks, ...runs].sort((a, b) => String(b.time ?? '').localeCompare(String(a.time ?? '')));
  // One asked again has the words of the run it follows, so only its own run takes its place; one that
  // plans a change is no exchange here, and stands as sent until it waits or has ended.
  const s = st.ask.sent;
  const own = s?.run ? (st.runs ?? []).find((r) => r.run === s.run) : null;
  const there = s && (s.run ? list.some((x) => x.run === s.run) || (!!own && own.status !== 'running') : !s.again && list.some((x) => x.text === s.text));
  const sent = s?.part === partId && !there ? s : null;
  const refused = st.ask.refused?.part === partId ? st.ask.refused : null;
  return [
    ...(refused ? [{ key: 'refused', text: refused.held ? null : refused.text, state: 'refused', by: refused.by, answer: refused.line, who: 'cut0' }] : []),
    ...(sent ? [{ key: 'sent', text: sent.text, state: 'waiting', waits: sent.to === 'cut0' ? { name: OWN } : waitsFor({ scene: sent.part }) }] : []),
    ...list,
  ];
}
// The line under his: who answered, the model, when; who it waits for; who refused.
function byLine(x) {
  if (x.state === 'waiting') return !x.waits ? 'Waiting' : x.waits.name ? `Waiting for ${x.waits.name}` : waitsWords(x.waits);
  if (x.state === 'working') return [x.who, x.model, `working ${workedFor(x.since) ?? ''}`.trim()].filter(Boolean).join(', ');
  if (x.state === 'stopped') return ['Stopped', x.who, x.when].filter(Boolean).join(', ');
  if (x.state === 'refused') return x.by;
  if (x.state === 'limit') return [`${x.who} stopped at its limit of $${x.limit}`, x.when].filter(Boolean).join(', ');
  if (x.state === 'ended') return [x.who, x.model, 'ended without an answer', x.when].filter(Boolean).join(', ');
  return [x.who, x.model, x.when].filter(Boolean).join(', ');
}

export function askedBlock(st, partId, { titleOf, agoOf, waitsFor }) {
  const x = exchangesOf(st, partId, { titleOf, agoOf, waitsFor })[0];
  if (!x) return null;
  const rows = [['Asked', x.text, 'asked-question'], ...(x.answer ? [['Answer', x.answer, x.state === 'refused' ? 'asked-refused' : 'asked-answer']] : []), x.state === 'waiting' && x.waits ? ['Waits for', waitsWords(x.waits), 'asked-who'] : ['By', byLine(x), 'asked-who']];
  return h('dl', { class: 'reading-list chapter-asked' }, ...rows.flatMap(([k, t, c]) => [h('dt', { text: k }), h('dd', { class: c, text: t })]));
}

export const ASK_WIDE = 400;
export const ASK_LEAST = 230;

// The panel, kept across drawings so the field keeps its focus and its text. `about` is the name of
// its bottom edge at y + most, its top never above y. `commands`: those of the panel itself, under its field, where it stands far from
// the corner (first.js).
export function renderAskPanel(top, st, on, target, { about, to, place, calm, exchanges = [], verdict = null, placeholder = null, cost = null, commands = [] }) {
  let panel = top.querySelector(':scope > .chapter-ask');
  if (!panel) {
    const field = h('input', { class: 'field chapter-ask-field', type: 'text', maxlength: String(ASK_MOST), autocomplete: 'off', spellcheck: 'false', 'aria-label': 'Your words' });
    field.addEventListener('input', () => {
      st.ask.text = field.value;
      fitModel(panel);
      // A line said about what was missing goes once something is typed.
      if (st.ask.line) { st.ask.line = null; on.askRedraw(); }
    });
    field.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') { ev.preventDefault(); on.askSend(); }
      else if (ev.key === 'Escape') { ev.preventDefault(); on.askCancel(); }
      else if (ev.key === 'ArrowUp' || ev.key === 'ArrowDown') { ev.preventDefault(); on.askStep(ev.key === 'ArrowUp' ? 1 : -1); }
      else if (ev.key === 'Tab') { ev.preventDefault(); on.askTo(); }
      // A verdict's number, typed before any words or when it is all that is missing, chooses it.
      else if (st.ask.mode === 'verdict' && /^[1-4]$/.test(ev.key) && (!field.value || st.ask.line === CHOOSE)) { ev.preventDefault(); on.verdictPick(Number(ev.key)); }
      // While cut0's own run works, 1 before any words stops it.
      else if (ev.key === '1' && !field.value && panel.dataset.stop) { ev.preventDefault(); on.runStop(panel.dataset.stop); }
      // One that its money limit ended: 1 before any words asks the same again with more.
      else if (ev.key === '1' && !field.value && panel.dataset.again) { ev.preventDefault(); on.runAgain(panel.dataset.again); }
    });
    // Gone from the field, not from the page to another window: there his words wait for him.
    field.addEventListener('blur', () => { if (st.ask.on && document.hasFocus()) on.askCancel(); });
    panel = h('section', { class: 'chapter-ask', onmousedown: (ev) => { if (ev.target !== field) ev.preventDefault(); } },
      h('div', { class: 'ask-head' }, h('span', { class: 'ask-head-name' }), h('span', { class: 'ask-head-place' })),
      h('p', { class: 'ask-mine' }), h('p', { class: 'ask-by' }), h('div', { class: 'ask-answer' }), h('div', { class: 'ask-choices' }), h('p', { class: 'ask-cost' }),
      h('div', { class: 'ask-field-box' }, field, h('span', { class: 'ask-model' })), h('div', { class: 'ask-choices ask-commands' }));
    top.append(panel);
  }
  const [name, placeAt, mine, by, answer, choices, paid, field, model] = ['.ask-head-name', '.ask-head-place', '.ask-mine', '.ask-by', '.ask-answer', '.ask-choices', '.ask-cost', '.chapter-ask-field', '.ask-model'].map((x) => panel.querySelector(x));
  const open = !!(st.ask.on && target && place);
  if (!open) {
    // Closed, it holds no command: what is not seen is not there to be pressed or reached either.
    const shut = () => { panel.style.display = 'none'; panel.querySelector('.ask-commands').replaceChildren(); };
    if (panel.dataset.open === '1' && !calm && panel.style.display !== 'none') {
      // Back into its bottom left corner.
      panel.dataset.open = '0';
      panel.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'scale(0.96)' }], { duration: 140, easing: 'cubic-bezier(0.4, 0, 1, 1)' }).finished.then(() => { if (panel.dataset.open !== '1') shut(); }, () => {});
    } else if (panel.dataset.open !== '1' || calm) { panel.dataset.open = '0'; shut(); }
    if (field.value) field.value = '';
    return panel;
  }
  const mode = st.ask.mode ?? 'ask';
  panel.dataset.mode = mode;
  panel.setAttribute('aria-label', { verdict: 'Verdict on this version', version: 'A new version', answer: 'Your answer', comment: 'Your comment' }[mode] ?? 'Ask');
  // The exchange shown: newest first, Up for earlier ones.
  const n = exchanges.length;
  const at = Math.max(0, Math.min(n - 1, st.ask.at ?? 0));
  const x = n ? exchanges[at] : null;
  st.ask.at = at;
  const set = (el, text) => { el.textContent = text ?? ''; el.style.display = text ? '' : 'none'; };
  // 1. The heading, and the place among the exchanges.
  name.textContent = about;
  set(placeAt, n > 1 ? `${n - at} of ${n}` : null);
  // 2 to 4. His line, who answered (or a line said about what was missing or refused), the answer.
  set(mine, x?.text);
  set(by, st.ask.line ?? (x ? byLine(x) : null));
  // What cut0 refused, or what is missing, stands whole.
  by.classList.toggle('said', !!st.ask.line);
  // While cut0's own run works: in the answer's place its newest step, one pale line, replaced in
  // place as steps come (read while the panel is open, app.js); the answer takes it when it comes.
  const working = x?.state === 'working' && !!x.run;
  st.ask.watch = working ? x.run : null;
  set(answer, working ? (st.ask.step?.run === x.run ? st.ask.step.line : null) : x?.answer);
  answer.classList.toggle('refused', x?.state === 'refused');
  answer.classList.toggle('step', working);
  // 5. A verdict's four choices; or, while cut0's own run works, 1 STOP (cut0 cannot stop another's); or,
  // for one its money limit ended, 1 to ask the same again with more, unless something after it answers.
  const stop = working && x.who === OWN && mode === 'ask';
  if (stop) panel.dataset.stop = x.run; else delete panel.dataset.stop;
  const more = x?.state === 'limit' && x.most > 0 && mode === 'ask' && exchanges.slice(0, at).every((y) => ['refused', 'stopped', 'ended'].includes(y.state));
  if (more) panel.dataset.again = x.run; else delete panel.dataset.again;
  choices.replaceChildren(...(mode === 'verdict' ? VERDICTS.map(([, label], i) => h('button', { class: `ask-choice${st.ask.pick === i + 1 ? ' on' : ''}`, type: 'button', 'data-pick': String(i + 1), onclick: () => on.verdictPick(i + 1) },
    h('span', { class: 'frame-key', text: String(i + 1) }), h('span', { class: 'frame-label', text: label })))
    : stop ? [commandButton({ id: 'stop', keys: ['1'], label: 'Stop' }, () => on.runStop(x.run))]
      : more ? [commandButton({ id: 'again', keys: ['1'], label: `Ask again, at most $${x.most} more` }, () => on.runAgain(x.run))] : []));
  choices.style.display = mode === 'verdict' || stop || more ? '' : 'none';
  // Who answers, on whose account and up to how much, before he sends it (run-cost.mjs).
  set(paid, mode === 'ask' ? cost : null);
  // 6. The field: who gets it, a chat by the name it has in quotes, and the model that will answer at its right end.
  field.placeholder = placeholder ?? { verdict: 'Why (optional)', version: 'What should it do differently?', answer: 'Your answer', comment: 'Your comment' }[mode] ?? (to?.none ? 'No chat is connected to this film' : to?.next ? `Leave it for ${to.name}` : to?.name ? `Ask ${to.kind === 'cut0' ? to.name : `\u201c${to.name}\u201d`}` : 'Ask the agents');
  if (field.value !== st.ask.text) field.value = st.ask.text;
  model.textContent = mode === 'ask' ? to?.model ?? '' : mode === 'version' ? makesIt(to) : '';
  const own = panel.querySelector('.ask-commands');
  own.replaceChildren(...commands.map((c) => commandButton(c, (id) => on.chapter(id))));
  own.style.display = commands.length ? '' : 'none';
  const was = panel.dataset.open === '1' && panel.style.display !== 'none';
  panel.style.display = '';
  panel.dataset.open = '1';
  const bottom = place.y + place.most;
  Object.assign(panel.style, { left: `${place.x}px`, width: `${place.w}px`, maxHeight: `${place.most}px`, top: '0px' });
  fitModel(panel);
  // A long answer: the panel as tall as its room, the answer's box ending on a half line so the
  // cut line shows there is more, the rest reached with the wheel.
  answer.style.maxHeight = '';
  panel.style.maxHeight = 'none';
  // Laid out heights, not those on the screen: a drawing while it still grows open would count it too small.
  const full = panel.offsetHeight;
  if (full > place.most && x?.answer) {
    const line = parseFloat(getComputedStyle(answer).lineHeight) || 18;
    const room = place.most - (full - answer.offsetHeight);
    answer.style.maxHeight = `${Math.max(1.5, Math.floor(room / line - 0.5) + 0.5) * line}px`;
  }
  panel.style.maxHeight = `${place.most}px`;
  panel.style.top = `${bottom - panel.offsetHeight}px`;
  panel.dataset.at = String(at);
  if (!was && !calm) {
    panel.style.transformOrigin = '0 100%';
    panel.animate([{ opacity: 0, transform: 'scale(0.96)' }, { opacity: 1, transform: 'none' }], { duration: 180, easing: 'cubic-bezier(0.2, 0, 0, 1)' });
  }
  return panel;
}
// A long name cut to fit a command or the field's end.
export const cut = (name) => (name.length > 28 ? `${name.slice(0, 27).trimEnd()}…` : name);
// Who makes a new version, at the field's right end: the chat his words go to, or that none is there.
const makesIt = (to) => (to?.none ? 'none connected' : to?.lane ? cut(to.name) : '');
// The model at the field's right end gives way when the typed line would reach it.
function fitModel(panel) {
  const field = panel.querySelector('.chapter-ask-field');
  const model = panel.querySelector('.ask-model');
  const mw = model.textContent ? model.getBoundingClientRect().width || textWidth(model.textContent) : 0;
  const free = field.clientWidth - 2 * PAD - (mw ? mw + MODEL_GAP : 0);
  const shown = !!mw && textWidth(field.value || field.placeholder) <= free;
  model.style.visibility = shown ? '' : 'hidden';
  field.style.paddingRight = `${PAD + (shown ? mw + MODEL_GAP : 0)}px`;
}
