//
import { h, fill } from './view.js';
import { frameBar, frameLine, commandButton, viewsRow, message } from './frame.js';
import { PAGES } from './page-words.js';
import { layoutOf } from './grid.js';
import { sheet } from './live.js';
import { roughly } from './version-words.js';

const AGAIN_MS = 3000;
let S = null;
export const setupOpen = () => !!S;

export async function openSetup({ api, id, made = () => {}, closed = () => {} }) {
  if (!api) return;
  if (S) closeSetup();
  S = { api, id, made, closed, read: null, line: null, off: new Set(), seen: null, at: 0, busy: false, timer: 0 };
  const me = S;
  await sheet('settings');
  if (S !== me) return;
  const P = { top: h('header', { class: 'st-top' }), ask: h('div', { class: 'st-rows', 'aria-label': 'What cut0 would do' }), detail: h('div', { class: 'st-detail' }), commands: h('div', { class: 'st-commands' }) };
  S.el = h('section', { class: 'settings', 'data-view': 'setup', 'aria-label': 'Use cut0 in a folder' }, P.top, P.ask, P.detail, P.commands);
  S.parts = P;
  document.body.append(S.el);
  document.getElementById('board')?.setAttribute('aria-hidden', 'true');
  addEventListener('keydown', onKey, true);
  addEventListener('resize', draw);
  draw();
  await load();
}
export function closeSetup() {
  if (!S) return;
  const was = S;
  S = null;
  clearTimeout(was.timer);
  removeEventListener('keydown', onKey, true);
  removeEventListener('resize', draw);
  was.el?.remove();
  document.getElementById('board')?.removeAttribute('aria-hidden');
  was.closed();
}

async function load() {
  const me = S;
  try { me.read = await me.api.read(`/api/board/setup?${new URLSearchParams({ id: me.id })}`); } catch (e) { me.line = e?.line ?? 'cut0 could not be reached.'; }
  if (S !== me) return;
  if (me.read && me.read.seen !== me.seen) { me.seen = me.read.seen; me.off = new Set(items().filter((x) => x.off).map((x) => x.key)); }
  if (me.read?.state === 'yes') me.timer = setTimeout(() => { if (S === me) load(); }, AGAIN_MS);
  draw();
}

const items = () => S.read?.items ?? [];
const asks = () => ['waiting', 'no'].includes(S.read?.state);
const taken = () => items().filter((x) => !S.off.has(x.key)).map((x) => x.key);
function tick(i) {
  const x = items()[i];
  if (!x || !asks() || S.busy) return;
  S.at = i;
  if (!S.off.delete(x.key)) S.off.add(x.key);
  draw();
}
async function answer(take) {
  if (!asks() || S.busy || (take && !take.length)) return;
  const me = S;
  me.busy = true;
  me.line = null;
  draw();
  try {
    const r = await me.api.act([{ op: 'turn_on', offer: me.id, seen: me.read.seen, take: take ?? [] }]);
    if (S !== me) return;
    me.busy = false;
    if (!take) return closeSetup();
    me.read = r.setup;
    draw();
    me.made(r.setup.project);
    me.timer = setTimeout(() => { if (S === me) load(); }, AGAIN_MS);
  } catch (e) {
    if (S !== me) return;
    me.busy = false;
    me.line = e?.line ?? 'cut0 could not be reached, so nothing is on.';
    if (e?.status === 409) await load(); else draw();
  }
}

function draw() {
  if (!S?.el) return;
  const lay = layoutOf(innerWidth, innerHeight);
  const { top, ask, detail, commands } = S.parts;
  const r = S.read;
  const gone = r?.state === 'gone';
  frameLine(top, lay.fr, gone ? [] : [h('p', { class: 'frame-title', text: r?.film ?? 'cut0' })], r?.made ? viewsRow('film') : null);
  const rw = lay.left.r - lay.left.x - 14;
  ask.style.setProperty('--w', `${rw + 16}px`);
  Object.assign(ask.style, { left: `${lay.left.x - 8}px`, top: `${lay.top}px`, width: `${rw + 30}px`, maxHeight: `${lay.end - lay.top}px` });
  if (gone && !S.el.querySelector('.only')) S.el.append(message(PAGES.questionGone));
  const list = items();
  S.at = Math.min(S.at, Math.max(0, list.length - 1));
  const n = taken().length;
  const busy = asks() ? list.reduce((s, x) => s + (S.off.has(x.key) ? 0 : x.busy ?? 0), 0) : 0;
  const said = r?.state === 'yes' ? (list.some((x) => x.done?.wrong) ? 'Not all of it is on.' : 'cut0 is on for this film. Go back to your chat.') : null;
  fill(ask, [
    r && !gone ? h('p', { class: 'st-d-name', style: { marginTop: '3px' }, text: r.state === 'yes' ? said : r.question }) : null,
    !r ? h('p', { class: 'st-none', text: S.line ?? '' }) : null,
    ...list.map((x, i) => {
      const on = r.state === 'yes' ? !x.done?.off : !S.off.has(x.key);
      return h('button', {
        class: `st-row hover-band${i === S.at ? ' chosen chosen-band' : ''}`, type: 'button', role: 'checkbox', 'aria-checked': String(on), 'data-item': x.key, style: { marginTop: i ? '' : 'var(--gap)' },
        onclick: () => (asks() ? tick(i) : look(i)), onpointerenter: () => look(i),
      },
      h('span', { class: `st-choice${on ? ' on' : ''}` }, h('span', { class: 'frame-key', text: on ? '\u2713' : '' })),
      h('span', { class: `st-name${on ? '' : ' absent'}`, text: x.name }),
      h('span', { class: `st-value${on ? '' : ' absent'}${x.done?.wrong ? ' fault' : ''}`, text: x.done?.value ?? (on || x.off ? x.value : 'Left out') }));
    }),
    asks() ? h('div', { class: 'st-choices st-answers', style: { marginTop: 'var(--block)' } },
      ...(n ? [commandButton({ id: 'yes', keys: ['Return'], label: n === list.length ? (n > 1 ? `Yes to all ${n}` : 'Yes') : `Yes to ${n} of ${list.length}` }, () => answer(taken()))] : []),
      commandButton({ id: 'no', keys: ['N'], label: 'No' }, () => answer(null))) : null,
    S.line && r && !gone ? h('p', { class: 'st-d-said refused', text: S.line }) : null,
    !S.line && asks() && (r.line || busy) ? h('p', { class: 'st-d-said', text: r.line ?? `Reading it in keeps cut0 busy for about ${roughly(busy)}. You can go on working.` }) : null,
  ], `${S.id} ${r?.seen}`);
  const x = list[S.at];
  fill(detail, x ? [
    h('p', { class: 'st-d-name', text: x.name }),
    h('p', { class: 'st-d-sentence', text: x.sentence }),
    ...(x.done?.wrong ? [h('p', { class: 'st-d-said refused', text: x.done.wrong })] : x.done?.waits ? [h('p', { class: 'st-d-said', text: x.done.waits })] : []),
    h('dl', { class: 'st-facts' }, ...x.facts.flatMap(([k, v]) => [h('dt', { text: k }), h('dd', { text: v })])),
  ] : []);
  Object.assign(detail.style, { left: `${lay.right.x}px`, top: `${lay.top}px`, width: `${lay.right.r - lay.right.x}px` });
  frameBar(commands, lay.fr, [
    list.length > 1 && { id: 'items', keys: ['\u2191', '\u2193'], label: 'Look' },
    asks() && list.length && { id: 'tick', keys: ['Space'], label: !S.off.has(x?.key) ? 'Leave out' : x.off ? 'Tick it' : 'Put back' },
    r?.state === 'yes' && { id: 'film', keys: ['Return'], label: 'See the film' },
    r?.state !== 'yes' && { id: 'later', keys: ['Esc'], label: gone ? 'Close' : 'Later' },
  ].filter(Boolean), (id) => (id === 'items' ? step(1) : id === 'tick' ? tick(S.at) : closeSetup()));
  S.el.classList.toggle('busy', S.busy);
}
function look(i) { if (S && S.at !== i) { S.at = i; draw(); } }
function step(d) { const n = items().length; if (n) { S.at = (S.at + d + n) % n; draw(); } }

function onKey(ev) {
  if (!S || ev.metaKey || ev.ctrlKey || ev.altKey) return;
  ev.stopPropagation();
  const run = { ArrowUp: () => step(-1), ArrowDown: () => step(1), ' ': () => tick(S.at), Enter: () => (asks() ? answer(taken()) : closeSetup()), n: () => answer(null), N: () => answer(null), Escape: closeSetup }[ev.key];
  if (!run) return;
  ev.preventDefault();
  if (!ev.repeat) run();
}
