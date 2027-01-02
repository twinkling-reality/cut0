// The rules a new film starts with, on the screen of a film that holds nothing yet (first.js): what he
// taught the films before it, each with the moment it came from. Those he gave an earlier film alone wait
// for his answer, the first of them open: kept for this film, kept for all his work, put in other words or
// dropped. Those that hold here already stand under them. One is open at a time; the others are a line.
// A film begins free: on its first screen they are one closed line, and no rule given to another film holds
// here before he opened it and said so.
//
// Reads /api/board/learned (src/over-time.mjs): `offered` waits, and an entry whose rule came from another
// film stands. It writes with the one owner action `rule` (src/owner-rules.mjs), only on his press; all of
// those that wait are kept in one press, each as it is. An answer stands in the rule's place, and a drop is
// taken back there.
import { h } from './view.js';
import { commandButton } from './frame.js';
import { stillsKeeper, clipAsk } from './grid.js';
import { setPicture, shapeOf } from './picture.js';
import { Refused } from './api.js';
import { sends } from './answered.js';

// The moment's two pictures side by side over the width, as high as the rows and the words leave room for.
const PICTURE = { most: 160, least: 72, gap: 12 };
const ROW = 41;
const WORDS = 200;
const MOST = 500;
const QUIET_MS = 500;
// More than this many stand as the first few and a line that opens the rest.
const WHOLE = 7;
const SHOWN = 6;
// Older versions are still being measured: read again after this.
const AGAIN_MS = 1200;
const plain = (t) => String(t ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const tidy = (t) => String(t ?? '').replace(/\s+/g, ' ').trim();
const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const versionOf = (v) => (v.part && !plain(v.label).includes(plain(v.part)) ? `${v.part}, ${v.label ?? ''}` : v.label ?? '');
const REACH = { work: 'This Film', person: 'All Films' };

// The rows, in order: what waits, then what stands; one dropped here keeps its place. { key, kind, e }.
export function rowsOf({ entries = [], offered = [], project }, dropped = new Map()) {
  const from = (e) => e?.from_film?.id && e.from_film.id !== project;
  const rows = [...offered.map((e) => ({ key: e.offer, kind: 'offer', e })), ...entries.filter(from).map((e) => ({ key: e.id, kind: 'stands', e }))];
  for (const [key, d] of dropped) if (!rows.some((r) => r.key === key)) rows.splice(Math.min(d.at, rows.length), 0, { key, kind: 'dropped', e: d.e });
  return rows;
}
// What can be answered of a row, each on its number.
export function answersFor({ kind, key, e }, project) {
  const op = { op: 'rule', project };
  const level = e.agents?.rule?.level ?? 'work';
  if (kind === 'offer') {
    return [{ id: 'work', label: 'Keep for This Film', send: { ...op, suggestion: key, level: 'work' } }, { id: 'person', label: 'Keep for All Films', send: { ...op, suggestion: key, level: 'person' } },
      { id: 'change', label: 'Change' }, { id: 'drop', label: 'Drop', send: { ...op, suggestion: key, drop: true } }];
  }
  if (kind === 'dropped') return [{ id: 'back', label: 'Take Back', send: { ...op, take_back: key } }];
  // One passed on from a chat is checked once he has pressed it himself.
  return [...(e.agents?.can_check ? [{ id: 'check', label: 'Add Check', send: { ...op, rule: key, level } }] : []),
    ...(level === 'work' ? [{ id: 'person', label: 'Keep for All Films', send: { ...op, rule: key, level: 'person' } }] : []), { id: 'change', label: 'Change' },
    { id: 'drop', label: level === 'work' ? 'Drop' : 'Drop for All Films', send: { ...op, rule: key, drop: true } }];
}
// What became of it in the film it came from, as counted there; nothing of one that nothing checks.
export function becameOf(a) {
  if (!a) return null;
  const out = [];
  if (a.said > 1) out.push(`You said it at least ${a.said} times.`);
  if (a.broke?.length) out.push(`${count(a.broke.length, 'version')} broke it.`);
  const read = a.versions?.find((v) => v.id === a.held_since?.id)?.read;
  if (a.held_since) out.push(`It holds since ${versionOf(a.held_since)}${read ? `, in ${read}` : ''}.`);
  if (!a.check) out.push(a.can_check ? `Nothing checks it yet. It can be measured: ${a.can_check.charAt(0).toLowerCase()}${a.can_check.slice(1)}.` : 'Agents are told it. Nothing checks it.');
  return out.join(' ') || null;
}

// `draw` draws the screen again; `there` whether the keys are this list's now.
export function createFirstRules({ api, draw, there }) {
  const R = { project: null, data: null, shut: true, all: false, on: null, dropped: new Map(), text: null, line: null, at: -Infinity };
  const stills = stillsKeeper(api, draw);
  let turn = 0;
  let later = 0;
  // Another film is open, or none: nothing of this one's is drawn or sent any more.
  function forget() {
    turn += 1;
    clearTimeout(later);
    Object.assign(R, { project: null, data: null, shut: true, all: false, on: null, dropped: new Map(), text: null, line: null });
  }
  async function read(project) {
    if (R.project !== project) Object.assign(R, { project, data: null, shut: true, all: false, on: null, dropped: new Map(), text: null, line: null });
    const mine = ++turn;
    const r = await api.read(`/api/board/learned?${new URLSearchParams({ project })}`).catch(() => null);
    if (mine !== turn || !Array.isArray(r?.entries)) return;
    R.data = { project, entries: r.entries, offered: Array.isArray(r.offered) ? r.offered : [] };
    clearTimeout(later);
    if (rows().some((x) => x.e.agents?.measuring)) later = setTimeout(() => { if (R.project === project && there(true)) read(project).then(draw); }, AGAIN_MS);
  }
  const rows = () => (R.data ? rowsOf(R.data, R.dropped) : []);
  const shown = (list) => (R.all || list.length <= WHOLE ? list : list.slice(0, SHOWN));
  // The one open: where he is, else the first that waits; with none waiting all are a line until he opens one.
  const openOf = (list) => list.find((x) => x.key === R.on) ?? (R.on === '' ? null : list.find((x) => x.kind === 'offer')) ?? null;

  async function send(list, after) {
    if (performance.now() - R.at < QUIET_MS) return;
    const { project } = R;
    // One after another: what is pressed while another goes is sent after it.
    const before = R.sends ?? Promise.resolve();
    let over;
    R.sends = new Promise((r) => { over = r; });
    R.line = null;
    draw();
    let refused = null;
    const mine = before.then(() => api.act(list));
    sends(mine);
    try { await mine; } catch (e) { refused = e instanceof Refused ? e.line : 'cut0 could not be reached. Nothing was changed.'; }
    if (R.project !== project) return over();
    if (refused) R.line = refused; else { after?.(); Object.assign(R, { text: null, on: null }); }
    over();
    await read(R.project);
    R.at = performance.now();
    draw();
  }
  function press(row, a) {
    if (a.id === 'change') { Object.assign(R, { on: row.key, text: row.e.name, line: null }); draw(); const f = document.querySelector('.first-rules-field'); f?.focus(); f?.select(); return; }
    const at = rows().findIndex((x) => x.key === row.key);
    send([a.send], () => { if (a.id === 'drop') R.dropped.set(row.key, { at, e: row.e }); if (a.id === 'back') R.dropped.delete(row.key); });
  }
  function save(row) {
    const text = tidy(R.text);
    if (!text) return;
    const on = { op: 'rule', project: R.project };
    send([row.kind === 'offer' ? { ...on, suggestion: row.key, level: 'work', text } : { ...on, rule: row.key, text }]);
  }
  const waits = () => rows().filter((x) => x.kind === 'offer');
  const keepAll = () => { const list = waits(); if (list.length) send(list.map((x) => answersFor(x, R.project)[0].send)); };
  const go = (key) => { Object.assign(R, { on: key, text: null, line: null }); draw(); };

  addEventListener('keydown', (ev) => {
    if (ev.metaKey || ev.ctrlKey || ev.altKey || ev.shiftKey || ev.target instanceof HTMLInputElement || ev.target instanceof HTMLTextAreaElement || !there()) return;
    const list = rows();
    if (!list.length || R.shut) return;
    const open = openOf(list);
    const done = (fn) => { ev.preventDefault(); ev.stopImmediatePropagation(); fn(); };
    if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
      const i = list.indexOf(open) + (ev.key === 'ArrowDown' ? 1 : -1);
      if (list[i]) done(() => { if (!shown(list).includes(list[i])) R.all = true; go(list[i].key); document.querySelector('.first-rule.open')?.scrollIntoView({ block: 'nearest' }); });
    } else if (/^[1-9]$/.test(ev.key) && open) {
      const a = answersFor(open, R.project)[Number(ev.key) - 1];
      if (a) done(() => press(open, a));
    } else if (ev.key.toLowerCase() === 'k' && waits().length > 1) done(keepAll);
  }, true);

  // ---------- drawn ----------

  const key = (k) => h('span', { class: 'frame-key', text: k });
  // A moment with the name of its version alone: which of the two is the better one is asked of him in
  // Techniques (learned.js), so nothing here says it before.
  function moment(x, word, place) {
    if (!x?.frame) return null;
    const got = stills.pick([clipAsk(place.film, x.frame.clip, x.frame.at_s)], `rule:${place.key}:${word}`);
    const el = h('div', { class: 'reading-picture' });
    setPicture(el, place.high * (got?.img ? shapeOf(got.img) : 16 / 9), place.high, got?.img ?? null);
    return h('figure', { class: 'first-rules-moment' }, el, h('figcaption', { text: versionOf(x.version) }));
  }
  function openRow(row, high) {
    const { e } = row;
    const place = { film: e.from_film.id, key: row.key, high };
    // A cut inside a word stands at one second of the clip in both: a still of it is the same twice, so once.
    const same = e.wrong?.frame && e.right?.frame && e.wrong.frame.clip === e.right.frame.clip && Math.abs(e.wrong.frame.at_s - e.right.frame.at_s) < 0.1;
    const pictures = [moment(e.wrong, 'one', place), same ? null : moment(e.right, 'other', place)].filter(Boolean);
    const said = e.note?.words && plain(e.note.words) !== plain(e.name) ? e.note.words : null;
    const became = becameOf(e.agents);
    const typing = R.text !== null;
    return [
      pictures.length ? h('div', { class: 'reading-pictures' }, ...pictures) : null,
      said ? h('p', { class: 'reading-his', text: `\u201c${tidy(said)}\u201d` }) : null,
      became ? h('p', { class: 'reading-noted', text: became }) : null,
      R.line ? h('p', { class: 'first-said fault', text: R.line }) : null,
      typing ? h('div', { class: 'first-rules-change' },
        h('input', { class: 'first-rules-field', type: 'text', maxlength: String(MOST), value: R.text, 'aria-label': 'The rule in your words', oninput: (ev) => { R.text = ev.target.value; },
          onkeydown: (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); save(row); } else if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); go(row.key); } } }),
        h('div', { class: 'first-rules-answers' }, commandButton({ id: 'save', keys: ['Return'], label: 'Save' }, () => save(row)), commandButton({ id: 'cancel', keys: ['Esc'], label: 'Cancel' }, () => go(row.key))))
        : h('ol', { class: 'reading-answers first-rules-answers' }, ...answersFor(row, R.project).map((a, i) => h('li', {}, h('button', { class: 'reading-choice', type: 'button', 'data-answer': a.id, onmousedown: (ev) => ev.preventDefault(), onclick: () => press(row, a) }, key(String(i + 1)), h('span', { class: 'reading-answer', text: a.label }))))),
    ].filter(Boolean);
  }
  const quiet = (ev) => ev.preventDefault();
  const turnTo = (shut) => () => { R.shut = shut; draw(); };
  const stand = (el, box) => Object.assign(el.style, { left: `${box.x}px`, top: `${box.y}px`, width: `${box.w}px`, maxHeight: `${box.high}px` });
  // The list in `box` { x, y, w, high }, or null when this film starts with none. `open`: it was opened where it stands.
  function node(box, { open: whole = false } = {}) {
    const list = rows();
    if (!list.length) return null;
    if (whole) R.shut = false;
    if (R.shut) {
      const line = h('section', { class: 'first-rules shut', 'aria-label': 'Rules' }, h('button', { class: 'first-rules-row', type: 'button', 'aria-expanded': 'false', onmousedown: quiet, onclick: turnTo(false) },
        h('span', { class: 'first-rules-name', text: name() }), h('span', { class: 'first-rules-state', text: String(list.length) })));
      stand(line, box);
      return line;
    }
    const open = openOf(list);
    const high = Math.round(Math.max(PICTURE.least, Math.min(PICTURE.most, (((box.w - PICTURE.gap) / 2) * 9) / 16, box.high - ROW * (shown(list).length + 1) - WORDS)));
    const several = new Set(list.map((x) => x.e.from_film.id)).size > 1;
    const el = h('section', { class: 'first-rules question', 'aria-label': 'Rules' },
      h('header', {}, h('h2', { class: 'first-rules-name' }, whole ? name() : h('button', { class: 'first-rules-shut', type: 'button', 'aria-expanded': 'true', onmousedown: quiet, onclick: turnTo(true), text: name() })),
        waits().length > 1 ? commandButton({ id: 'keep-all', keys: ['K'], label: 'Keep all for this film' }, keepAll) : null),
      h('ol', { class: 'first-rules-list' }, ...shown(list).map((row) => h('li', { class: `first-rule${row === open ? ' open' : ''}${row.kind === 'dropped' ? ' dropped' : ''}`, 'data-rule': row.key },
        h('button', { class: 'first-rules-row', type: 'button', 'aria-expanded': String(row === open), onmousedown: (ev) => ev.preventDefault(), onclick: () => go(row === open ? '' : row.key) },
          h('span', { class: 'first-rules-text', text: row.e.name }),
          h('span', { class: 'first-rules-state', text: row.kind === 'dropped' ? 'Dropped' : row.kind === 'stands' ? REACH[row.e.agents?.rule?.level] ?? '' : several ? row.e.from_film.title : '' })),
        ...(row === open ? openRow(row, high) : []))),
      shown(list).length < list.length ? h('li', { class: 'first-rule more' }, h('button', { class: 'first-rules-row', type: 'button', onmousedown: (ev) => ev.preventDefault(), onclick: () => { R.all = true; draw(); } }, h('span', { class: 'first-rules-state', text: `and ${list.length - SHOWN} more` }))) : null));
    stand(el, box);
    stills.askSoon();
    return el;
  }
  // What the list is called.
  const name = () => { const films = [...new Map(rows().map((x) => [x.e.from_film.id, x.e.from_film.title])).values()]; return films.length === 1 ? `Rules from ${films[0]}` : 'Rules from your films'; };
  return { read, node, rows, name, forget };
}
