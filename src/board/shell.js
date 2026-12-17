//

import { icon, liquidEdge } from './ui.js';

const KEY = 'cut0.shell';
const CARD = new Set(['ask', 'branch']);
const BOTH = 1400;
const ONE = 1040;
const KINDS = ['agents', 'stats', 'ask', 'branch'];
const KEPT = new Set(['agents', 'stats']);
const ROOM = 8;

function h(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === 'text') e.textContent = v;
    else if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat()) if (k != null && k !== false) e.append(k);
  return e;
}

export function mountShell({ board, store = globalThis.localStorage, on = {} }) {
  const kept = (() => { try { return JSON.parse(store?.getItem(KEY) ?? 'null'); } catch { return null; } })();
  const st = { left: !!kept?.left, right: KEPT.has(kept?.right) ? kept.right : null, wide: false, sel: null, mode: 'ask', hits: [], waiting: 0, fresh: !kept };

  const pill = (kind, text) => h('button', { class: 'shell-pill', type: 'button', 'data-kind': kind, 'aria-pressed': 'false', onclick: () => (kind === 'media' ? drawer(!st.left) : st.right === kind ? close() : open(kind)) }, h('span', { text }));
  const count = h('span', { class: 'shell-count' });
  const pills = h('nav', { class: 'shell-pills', 'aria-label': 'Panels' }, pill('media', 'Media'), pill('agents', 'Agents'), pill('stats', 'Stats'));
  pills.querySelector('[data-kind=agents]').append(count);

  const hosts = Object.fromEntries(KINDS.map((k) => [k, h('div', { class: 'shell-host', 'data-kind': k })]));
  hosts.media = h('div', { class: 'shell-host', 'data-kind': 'media' });
  hosts.acts = h('div', { class: 'shell-acts' });
  const left = h('aside', { class: 'shell-drawer', 'aria-label': 'Media', tabindex: '-1' }, hosts.media);
  const right = h('aside', { class: 'shell-side', tabindex: '-1' }, KINDS.map((k) => hosts[k]));

  const field = h('input', { class: 'shell-field', type: 'text', 'aria-label': 'Ask', placeholder: 'Ask', autocomplete: 'off', spellcheck: 'false' });
  const what = h('span', { class: 'shell-what' });
  const menu = h('div', { class: 'glass-menu shell-mode-menu', role: 'radiogroup', 'aria-label': 'Mode', hidden: true },
    ['ask', 'version'].map((m) => { const b = h('button', { class: 'shell-mode', type: 'button', role: 'radio', 'data-mode': m, onclick: () => { mode(m); menuOpen(false); field.focus(); } }); b.append(icon('check'), h('span', { text: m === 'ask' ? 'Ask' : 'New version' })); return b; }));
  const chipWord = h('span', { text: 'Ask' });
  const chip = h('button', { class: 'glass-chip shell-mode-chip', type: 'button', 'aria-haspopup': 'true', 'aria-expanded': 'false', onclick: (ev) => { ev.stopPropagation(); menuOpen(menu.hidden); } }, chipWord);
  chip.append(icon('chevron'));
  const modes = h('div', { class: 'shell-modes' }, chip);
  function menuOpen(open) {
    menu.hidden = !open;
    chip.setAttribute('aria-expanded', String(open));
    if (!open) return;
    const r = chip.getBoundingClientRect();
    Object.assign(menu.style, { right: `${Math.max(12, innerWidth - r.right)}px`, bottom: `${innerHeight - r.top + 12}px` });
  }
  addEventListener('pointerdown', (ev) => { if (!menu.hidden && !menu.contains(ev.target) && !chip.contains(ev.target)) menuOpen(false); }, true);
  const sendEl = h('button', { class: 'glass-send', type: 'button', 'aria-label': 'Send', onclick: () => send() });
  sendEl.append(icon('up'));
  const cardClose = h('button', { class: 'glass-chip shell-card-close', type: 'button', 'aria-label': 'Close', onclick: () => close() });
  cardClose.append(icon('close'));
  const hitsEl = h('ol', { class: 'shell-hits' });
  const line = h('p', { class: 'shell-line', role: 'status' });
  const bar = h('div', { class: 'shell-bar' }, what, field, modes, sendEl);
  const nowWords = h('span', { class: 'shell-now-words' });
  const now = h('button', { class: 'shell-now', type: 'button', role: 'status', hidden: true, onclick: () => st.nowOpen?.() }, h('i', { class: 'live', 'aria-hidden': 'true' }), nowWords);
  const playEl = h('button', { class: 'push shell-play', type: 'button', hidden: true, onclick: () => on.play?.() });
  const said = h('span', { class: 'shell-said', hidden: true });
  const row = h('div', { class: 'shell-row' }, playEl, said, hosts.acts);
  const askedEl = h('button', { class: 'glass-text shell-asked', type: 'button', hidden: true, onclick: () => { if (st.right === 'ask') close(); else { open('ask'); field.focus(); } } });
  const above = h('div', { class: 'shell-above' }, askedEl, row);
  const bottom = h('div', { class: 'shell-bottom' }, hitsEl, line, above, bar);
  const paneName = h('span', { class: 'glass-section' });
  const paneClose = h('button', { class: 'glass-icon-button', type: 'button', 'aria-label': 'Close', onclick: () => close() });
  paneClose.append(icon('close'));
  const paneHead = h('div', { class: 'glass-head' }, paneName, paneClose);
  right.prepend(paneHead);
  const cardAbout = h('span', { class: 'shell-card-about' });
  const cardHead = h('div', { class: 'shell-card-head', hidden: true }, cardAbout, cardClose);
  right.prepend(cardHead);
  document.body.append(pills, now, left, right, bottom, menu);

  const span = () => (innerWidth >= BOTH ? 'both' : innerWidth >= ONE ? 'one' : 'over');
  function save() { try { store?.setItem(KEY, JSON.stringify({ left: st.left, right: KEPT.has(st.right) ? st.right : null })); } catch { /* kept for this page only */ } }
  function lay() {
    const s = span();
    if (st.left && st.right && !CARD.has(st.right)) st.right = null;
    document.documentElement.dataset.span = s;
    left.hidden = !st.left;
    right.hidden = !st.right;
    left.classList.toggle('shell-wide', st.wide);
    for (const k of KINDS) hosts[k].hidden = st.right !== k;
    right.dataset.kind = st.right ?? '';
    const card = CARD.has(st.right);
    right.classList.toggle('shell-card', card);
    cardHead.hidden = !card;
    cardAbout.textContent = st.sel?.name ?? st.film ?? '';
    cardAbout.hidden = !cardAbout.textContent;
    paneHead.hidden = card || !st.right;
    paneName.textContent = st.right === 'agents' ? 'Agents' : st.right === 'stats' ? 'Stats' : '';
    askedEl.setAttribute('aria-pressed', String(st.right === 'ask' && !st.sel?.version));
    for (const b of pills.querySelectorAll('.shell-pill')) {
      const on_ = b.dataset.kind === 'media' ? st.left : st.right === b.dataset.kind;
      b.setAttribute('aria-pressed', String(on_));
    }
    const ow = 0;
    const or = st.left ? 0 : st.right && !card ? right.getBoundingClientRect().width + 12 : 0;
    const lw = s !== 'over' ? ow : 0;
    const rw = s !== 'over' ? or : 0;
    document.documentElement.style.setProperty('--shell-l', `${ow}px`);
    document.documentElement.style.setProperty('--shell-r', `${or}px`);
    board.style.left = `${lw}px`;
    board.style.top = `${pills.getBoundingClientRect().bottom}px`;
    board.style.setProperty('--panel-w', `${lw + rw}px`);
    mode(st.mode);
    place();
    save();
    on.layout?.({ left: st.left, right: st.right, over: s === 'over' });
  }
  function open(kind) {
    if (!KINDS.includes(kind)) return;
    st.right = kind;
    if (!CARD.has(kind)) st.left = false;
    lay();
  }
  function close() { st.right = null; lay(); }
  function drawer(want) {
    st.left = !!want;
    if (st.left && !CARD.has(st.right)) st.right = null;
    if (!st.left) st.wide = false;
    lay();
    on.drawer?.(st.left);
    if (st.left) hosts.media.querySelector('input')?.focus();
  }

  function place() {
    const top = (above.getBoundingClientRect().height ? above : bar).getBoundingClientRect().top;
    document.documentElement.style.setProperty('--card-bottom', `${Math.round(innerHeight - top + 12)}px`);
    document.documentElement.style.setProperty('--pill-w', `${Math.round(bar.getBoundingClientRect().width)}px`);
    document.documentElement.style.setProperty('--now-right', `${Math.round(innerWidth - pills.getBoundingClientRect().left + 8)}px`);
  }
  function paint() {
    const word = st.armed ? [st.armed.word, st.sel?.name].filter(Boolean).join(' ') : st.sel?.name ?? '';
    what.textContent = word;
    what.hidden = !word;
    modes.hidden = !st.sel?.part || !!st.armed;
    row.hidden = !st.sel?.part;
    bar.classList.toggle('armed', !!st.armed);
    mode(st.mode);
    if (CARD.has(st.right)) { cardAbout.textContent = st.sel?.name ?? st.film ?? ''; cardAbout.hidden = !cardAbout.textContent; }
    place();
  }
  function mode(m) {
    st.mode = st.sel?.part && m === 'version' ? 'version' : 'ask';
    for (const b of menu.children) b.setAttribute('aria-checked', String(b.dataset.mode === st.mode));
    chipWord.textContent = st.mode === 'version' ? 'New version' : 'Ask';
    field.placeholder = st.armed ? st.armed.word : st.mode === 'version' ? 'New version' : st.right === 'ask' && !st.sel?.version ? 'Ask a follow-up' : 'Ask';
    field.setAttribute('aria-label', field.placeholder);
    hosts.acts.querySelector('[data-do=version]')?.classList.toggle('on', st.mode === 'version');
    drawHits();
  }
  function drawHits() {
    const q = field.value.trim();
    st.hits = st.mode === 'ask' && !st.armed && q ? (on.hits?.(q) ?? []) : [];
    hitsEl.replaceChildren(...st.hits.slice(0, ROOM).map((x) => h('li', {}, h('button', { class: 'shell-hit', type: 'button', onclick: () => { on.show?.(x); field.value = ''; drawHits(); } },
      h('span', { class: 'shell-hit-text' }, x.text.slice(0, x.mark[0]), h('mark', { text: x.text.slice(x.mark[0], x.mark[1]) }), x.text.slice(x.mark[1])),
      x.kind ? h('span', { class: 'shell-kind', text: x.kind }) : null,
      x.where ? h('span', { class: 'shell-quiet', text: x.where }) : null))),
    ...(st.hits.length > ROOM ? [h('li', { class: 'shell-quiet', text: `${st.hits.length - ROOM} more` })] : []));
    hitsEl.hidden = !st.hits.length;
  }
  async function send() {
    const text = field.value.trim();
    if (!text) return;
    if (st.armed) { const a = st.armed; st.armed = null; field.value = ''; paint(); await a.send(text); return; }
    line.textContent = '';
    field.disabled = true;
    const went = st.mode === 'version' ? await on.version?.(text) : await on.ask?.(text);
    field.disabled = false;
    if (went) { field.value = ''; drawHits(); open(st.mode === 'version' ? 'branch' : 'ask'); }
    field.focus();
  }
  field.addEventListener('input', drawHits);
  field.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter' && !ev.isComposing) { ev.preventDefault(); send(); }
    else if (ev.key === 'Tab' && st.sel?.part && !st.armed && !ev.metaKey && !ev.ctrlKey) { ev.preventDefault(); mode(st.mode === 'ask' ? 'version' : 'ask'); }
    else if (ev.key === 'Escape') { ev.preventDefault(); ev.stopImmediatePropagation(); if (st.armed) { const a = st.armed; api.arm(null); a.cancel?.(); } else if (field.value) { field.value = ''; drawHits(); } else if (CARD.has(st.right)) close(); else field.blur(); }
  });

  addEventListener('keydown', (ev) => {
    const t = ev.target;
    const typing = t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement;
    if (ev.key === '/' && !typing && !ev.metaKey && !ev.ctrlKey) { ev.preventDefault(); field.focus(); return; }
    if (ev.key !== 'Escape' || t === field) return;
    if (left.contains(t) && typing && t.value) return;
    if (st.left && on.drawerBack?.()) { ev.preventDefault(); ev.stopImmediatePropagation(); return; }
    const inLeft = left.contains(document.activeElement);
    const inRight = right.contains(document.activeElement);
    if (inLeft && st.left) drawer(false);
    else if (inRight && st.right) close();
    else if (CARD.has(st.right)) close();
    else if (on.opened?.()) return;
    else if (st.right) close();
    else if (st.left) drawer(false);
    else return;
    ev.preventDefault();
    ev.stopImmediatePropagation();
    document.activeElement?.blur?.();
  }, true);
  addEventListener('pointerdown', (ev) => {
    if (CARD.has(st.right) && board.contains(ev.target) && !right.contains(ev.target)) { close(); return; }
    if (st.left && !left.contains(ev.target) && !pills.contains(ev.target) && !bottom.contains(ev.target) && !ev.target.closest?.('.glass-menu, .shell-now')) { drawer(false); return; }
    if (span() !== 'over') return;
    const t = ev.target;
    if (pills.contains(t) || bottom.contains(t)) return;
    if (st.right && !right.contains(t)) close();
    if (st.left && !left.contains(t)) drawer(false);
  }, true);
  addEventListener('resize', () => lay());

  const api = {
    hosts, field,
    get right() { return st.right; }, get left() { return st.left; }, get mode() { return st.mode; },
    open, close, drawer,
    setMode(m) { mode(m); field.focus(); },
    wide(on_) { st.wide = !!on_; lay(); },
    say(text) { line.textContent = text ?? ''; },
    filmName(n) { st.film = n ?? null; },
    asked(n) { askedEl.hidden = !(n > 0); askedEl.textContent = n > 0 ? `Asked ${n}` : ''; place(); },
    running(words, open) { st.nowOpen = open ?? null; now.hidden = !words; nowWords.textContent = words ?? ''; nowWords.title = words ?? ''; place(); },
    play(x) {
      playEl.hidden = !x?.label; playEl.replaceChildren(icon(x?.label === 'Pause' ? 'pause' : 'play'), x?.label ?? ''); playEl.disabled = !!x?.busy;
      if (x?.busy) playEl.setAttribute('aria-busy', 'true'); else playEl.removeAttribute('aria-busy');
      said.hidden = !x?.said; said.textContent = x?.said ?? '';
    },
    arm(x) {
      st.armed = x ?? null;
      if (x) { field.value = x.value ?? ''; field.focus(); field.select(); }
      else if (document.activeElement === field) field.value = '';
      paint();
    },
    select(sel) {
      st.sel = sel && (sel.part || sel.version) ? sel : null;
      if (st.armed) st.armed = null;
      paint();
    },
    waiting(n) { st.waiting = n; count.textContent = n > 0 ? String(n) : ''; count.hidden = !(n > 0); },
    first() { st.fresh = false; },
  };
  api.select(null);
  api.waiting(0);
  lay();
  liquidEdge(bar, 'glass-edge-pill');
  liquidEdge(pills, 'glass-edge-capsule');
  return api;
}
