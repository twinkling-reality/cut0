import { stripLayout, laneLayout, graphLayout, recordWords, clock, SHOWN } from './model.js';

const SVG = 'http://www.w3.org/2000/svg';
const MARGIN = 20;
const BESIDE = 12;
const SPACE = 8;
const TILE = { film: 80, scene: 28 };
const LANE = { film: 28, scene: 24 };
const LABELS = 16;
const ROWS = SPACE + 28 + SPACE + 16;
const HEAD = 40;
const CAPTION = 4 + 36;
const ABOUT = 360;
const NOTES = 160;

function h(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === 'text') e.textContent = v;
    else if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'style') Object.assign(e.style, v);
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat()) if (k != null && k !== false) e.append(k);
  return e;
}
function s(tag, attrs = {}, ...kids) {
  const e = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) e.setAttribute(k, String(v));
  for (const k of kids) if (k) e.append(k);
  return e;
}

const letters = new Intl.Segmenter('en', { granularity: 'grapheme' });
function mark(by, busy = false) {
  const two = [...letters.segment(by.monogram)].length > 1;
  return h('span', { class: `mark${busy ? ' busy' : ''}${two ? ' two' : ''}`, 'aria-hidden': 'true', text: by.monogram });
}
const maker = (by) => (by.owner ? 'You' : by.name);

function frame(W, H, level, lanes, takes = 1) {
  const inner = W - 2 * MARGIN;
  const strip = (tile) => LABELS + tile + SPACE + LANE[level] * lanes + 2;
  const at = (w) => ({ w, h: Math.round((w * 9) / 16) });
  if (level === 'film') {
    const fixed = 3 * MARGIN + ROWS + strip(0);
    const pic = at(Math.max(0, Math.floor(Math.min(inner - MARGIN - ABOUT, ((H - fixed - TILE.film) * 16) / 9))));
    return { inner, pic, about: inner - pic.w - MARGIN, tile: Math.max(TILE.film, H - fixed - pic.h) };
  }
  const room = H - 3 * MARGIN - strip(TILE.scene) - HEAD - SPACE - ROWS;
  const cols = takes;
  const fit = (width, height) => Math.max(0, Math.floor(Math.min((width - (cols - 1) * BESIDE) / cols, ((height - CAPTION) * 16) / 9)));
  const under = fit(inner, room - SPACE - NOTES);
  const beside = takes > 1 ? 0 : fit(inner - MARGIN - ABOUT, room);
  return { inner, pic: at(Math.max(beside, under)), cols, beside: beside > under, tile: TILE.scene };
}

function stillImage(cache, key, still, size, cls) {
  const path = still.split('?')[0];
  let img = cache.get(`still:${key}`);
  if (!img || img.dataset.path !== path) {
    img = h('img', { class: cls, alt: '', 'aria-hidden': 'true', decoding: 'async' });
    img.dataset.path = path;
    img.src = still;
    cache.set(`still:${key}`, img);
  }
  Object.assign(img.style, { width: `${size.w}px`, height: `${size.h}px` });
  return img;
}
function picture(cache, key, url, status, size, label, still = null) {
  if (!url && still) return stillImage(cache, key, still, size, 'picture still');
  if (!url) {
    const why = { pending: '', waiting: '', 'not made': 'No preview yet', failed: 'The preview could not be made', none: 'This cannot be shown' }[status] ?? (status === 'held' ? 'Held back' : 'Plays nothing yet');
    return h('div', { class: 'picture empty', style: { width: `${size.w}px`, height: `${size.h}px` } }, why ? h('span', { text: why }) : null);
  }
  const path = url.split('?')[0];
  let v = cache.get(key);
  if (v && v.dataset.path === path && v.dataset.url !== url) {
    const at = v.currentTime;
    const playing = !v.paused;
    v.dataset.url = url;
    v.src = url;
    v.addEventListener('loadedmetadata', () => { v.currentTime = Math.min(at, v.duration || at); if (playing) v.play().catch(() => {}); }, { once: true });
  }
  if (!v || v.dataset.path !== path) {
    v = h('video', { class: 'picture', preload: 'auto', playsinline: true, 'aria-label': label });
    v.dataset.url = url;
    v.dataset.path = path;
    v.src = url;
    cache.set(key, v);
  }
  if (still && !v.getAttribute('poster')) v.poster = still;
  Object.assign(v.style, { width: `${size.w}px`, height: `${size.h}px` });
  return v;
}

function button(text, key, onclick, extra = {}) {
  return h('button', { type: 'button', class: 'push', 'data-key': key, text, onclick, ...extra });
}

function clockRow(st, on, length, ticks, faint, buttons) {
  const ruler = h('div', {
    class: 'ruler', role: 'slider', tabindex: 0, 'data-key': 'ruler', 'aria-label': 'Playhead',
    'aria-valuemin': 0, 'aria-valuemax': length.toFixed(1), 'aria-valuenow': st.t.toFixed(1), 'aria-valuetext': clock(st.t),
    onpointerdown: (ev) => { const r = ev.currentTarget.getBoundingClientRect(); on.seek(((ev.clientX - r.left) / r.width) * length); },
    onkeydown: (ev) => {
      const step = ev.shiftKey ? 1 : 0.1;
      if (ev.key === 'ArrowLeft' || ev.key === 'ArrowRight') { ev.preventDefault(); ev.stopPropagation(); on.seek(st.t + (ev.key === 'ArrowLeft' ? -step : step)); }
    },
  },
  h('div', { class: 'rule' }),
  ...ticks.map((t) => h('div', { class: 'tick', style: { left: `${(t / length) * 100}%` } })),
  ...faint.map((t) => h('div', { class: 'tick faint', style: { left: `${(t / length) * 100}%` } })),
  h('div', { class: 'playhead', style: { left: `${length > 0 ? Math.min(1, st.t / length) * 100 : 0}%` } }));
  return h('div', { class: 'clock' }, h('span', { class: 'time', text: clock(st.at + st.t) }), ruler, h('div', { class: 'buttons' }, ...buttons));
}

function agents(st, on, working) {
  return working.map((w) => {
    const now = st.live.running(w.lane)[0];
    const calls = st.live.calls(w.lane);
    return h('div', { class: 'agent' },
      h('p', { class: 'who' }, mark(w, !!now), h('span', { text: w.name }), now ? h('span', { class: 'quiet', text: now.line }) : null),
      ...calls.map((c) => {
        const words = c.records.map((r) => recordWords(r, st.film));
        if (!words.length) return h('p', { class: 'call', text: c.line });
        return h('details', { class: 'call' }, h('summary', { text: c.line }),
          ...words.map((x) => (x.target
            ? h('button', { type: 'button', class: 'link', text: x.text, onclick: () => on.go(x.target) })
            : h('p', { class: 'quiet', text: x.text }))));
      }));
  });
}

function proposals(on, list) {
  return list.map((p) => h('div', { class: 'proposal' },
    h('p', { class: 'who' }, p.by.owner ? null : mark(p.by), h('span', { text: p.line })),
    h('div', { class: 'buttons' }, button('Accept', `accept:${p.id}`, () => on.answer(p.id, 'accept')), button('Decline', `decline:${p.id}`, () => on.answer(p.id, 'decline')))));
}

function notes(st, on, list, target) {
  return [
    ...list.map((n) => h('div', { class: `note${n.pending ? ' pending' : ''}` }, h('p', { text: n.text }), h('p', { class: 'by', text: n.by }))),
    h('input', {
      class: 'field', type: 'text', 'data-key': `note:${target.kind}:${target.id}`, placeholder: 'Add a note', 'aria-label': 'Add a note', value: st.draft,
      oninput: (ev) => { st.draft = ev.target.value; },
      onkeydown: (ev) => {
        if (ev.key === 'Enter') { ev.preventDefault(); on.note(target, ev.target.value); }
        if (ev.key === 'Escape') { ev.stopPropagation(); ev.target.blur(); }
      },
    }),
  ];
}

function filmStage(st, on, size) {
  const n = st.film.byId.get(st.scene);
  const len = n ? n.out - n.in : 0;
  const thread = st.sel.kind === 'thread' ? st.film.threadById.get(st.sel.id) : null;
  const watch = h('div', { class: 'watch', style: { width: `${size.pic.w}px` } },
    n ? picture(st.media, `scene:${n.id}`, n.preview?.url, n.plays === 'nothing' ? null : n.preview?.status, size.pic, n.name, st.stills.get(n.preview?.id)?.url) : h('div', { class: 'picture empty', style: { width: `${size.pic.w}px`, height: `${size.pic.h}px` } }),
    n ? clockRow(st, on, len, n.children.slice(1).map((c) => c.in - n.in), n.suggested.map((x) => x.at), thread ? [] : [
      button('Split', 'split', on.split, { title: 'Split at the playhead (⌘B)' }),
      button('Merge', 'merge', on.merge, { title: 'Merge with the scene before it', disabled: n.index === 0 }),
      n.versions.length > 1 ? button('Compare', 'compare', on.open, { title: 'Show its versions side by side (Return)' }) : null,
    ]) : null,
    h('p', { class: 'said', role: 'status', text: st.said }));
  const about = h('div', { class: 'about', style: { width: `${size.about}px` } });
  if (thread) {
    about.append(h('h2', { text: thread.name }), thread.purpose ? h('p', { class: 'quiet', text: thread.purpose }) : null,
      ...thread.spans.map((x) => h('p', { class: 'span' }, h('button', { type: 'button', class: 'link', text: x.name, onclick: () => on.go({ kind: 'scene', id: x.scene }) }), x.line ? h('span', { class: 'quiet', text: x.line }) : null)),
      ...agents(st, on, thread.working), ...notes(st, on, thread.notes, { kind: 'thread', id: thread.id }));
  } else if (n) {
    about.append(h('h2', { class: n.pending ? 'pending' : null, text: n.name }), h('p', { class: 'small quiet', text: `${clock(n.in)} to ${clock(n.out)}` }),
      ...agents(st, on, n.working), ...proposals(on, n.proposals), ...notes(st, on, n.notes, { kind: 'scene', id: n.id }));
  }
  return h('div', { class: 'stage' }, watch, about);
}

function graph(st, on, n) {
  const g = graphLayout(n.versions, { playing: n.playing, all: st.every });
  const X = 20;
  const Y = 14;
  const svg = s('svg', { class: 'graph', width: g.cols * X, height: g.rows * Y, viewBox: `0 0 ${g.cols * X} ${g.rows * Y}`, role: 'group', 'aria-label': 'Versions' });
  const at = new Map(g.nodes.map((x) => [x.id, x]));
  for (const e of g.edges) {
    const a = at.get(e.from);
    const b = at.get(e.to);
    const d = a.row === b.row ? `M${a.col * X + 6} ${a.row * Y + 7} H${b.col * X + 6}` : `M${a.col * X + 6} ${a.row * Y + 7} V${b.row * Y + 7} H${b.col * X + 6}`;
    svg.append(s('path', { class: 'edge', d }));
  }
  for (const x of g.nodes) {
    const shown = st.shown.includes(x.id);
    const node = s('g', { class: `node${x.id === n.playing ? ' playing' : ''}${shown ? ' shown' : ''}`, tabindex: 0, role: 'button', 'data-key': `node:${x.id}`, 'aria-pressed': String(shown), 'aria-label': `${maker(x.version.by)}, ${clock(x.version.duration)}` },
      shown ? s('circle', { class: 'ring', cx: x.col * X + 6, cy: x.row * Y + 7, r: 6 }) : null,
      s('circle', { class: 'dot', cx: x.col * X + 6, cy: x.row * Y + 7, r: 3.5 }));
    node.addEventListener('click', () => on.show(x.id));
    node.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); ev.stopPropagation(); on.show(x.id); } });
    svg.append(node);
  }
  return h('div', { class: 'graphbox' }, svg, g.hidden ? button('Show All', 'every', on.every) : null);
}

function sceneStage(st, on, size) {
  const n = st.film.byId.get(st.scene);
  const versions = st.shown.map((id) => n.versions.find((v) => v.id === id)).filter(Boolean);
  const choice = n.choices.find((c) => c.kind === 'versions');
  const length = Math.max(n.out - n.in, ...versions.map((v) => v.duration));
  const takes = h('div', { class: 'takes', role: 'listbox', 'aria-label': 'Versions side by side', 'aria-orientation': 'horizontal' },
    ...versions.map((v) => {
      const heard = v.id === st.heard;
      return h('figure', { class: `take${heard ? ' heard' : ''}`, role: 'option', 'aria-selected': String(heard), tabindex: heard ? 0 : -1, 'data-key': `take:${v.id}`, onclick: () => on.hear(v.id) },
        picture(st.media, `take:${v.id}`, v.url, v.held ? 'held' : v.previewStatus, size.pic, `${maker(v.by)}'s version`, st.stills.get(v.preview?.id)?.url),
        h('figcaption', {},
          h('p', { class: 'who' }, v.by.owner ? null : mark(v.by), h('span', { text: maker(v.by) }), h('span', { class: 'small quiet', text: clock(v.duration) })),
          v.status === 'picked' ? h('p', { class: 'quiet', text: 'Chosen' })
            : choice?.status === 'open' && !v.now ? button('Choose', `choose:${v.id}`, (ev) => { ev.stopPropagation(); on.choose(v.id); }) : null));
    }));
  takes.style.gridTemplateColumns = `repeat(${size.cols}, ${size.pic.w}px)`;
  const pictures = [takes, clockRow(st, on, length, n.children.slice(1).map((c) => c.in - n.in), [], []), h('p', { class: 'said', role: 'status', text: st.said })];
  return h('div', { class: 'stage' },
    h('div', { class: 'head' },
      h('div', {}, h('h2', { text: n.name }), h('p', { class: 'small quiet', text: `${clock(n.in)} to ${clock(n.out)}` })),
      graph(st, on, n),
      button('Done', 'done', on.close, { title: 'Back to the film (Escape)' })),
    size.beside
      ? h('div', { class: 'one' }, h('div', { class: 'pictures' }, ...pictures), h('div', { class: 'beside' }, ...notes(st, on, n.notes, { kind: 'scene', id: n.id }), ...agents(st, on, n.working), ...proposals(on, n.proposals)))
      : [...pictures, h('div', { class: 'below' },
        h('div', { class: 'col' }, ...notes(st, on, n.notes, { kind: 'scene', id: n.id })),
        h('div', { class: 'col' }, ...agents(st, on, n.working), ...proposals(on, n.proposals)))]);
}

function strip(st, on, inner, tileH) {
  const level = st.level;
  const lay = stripLayout(st.film, inner, level === 'scene' ? { focus: st.scene, share: 0.4 } : {});
  const busy = new Set(st.film.working.filter((w) => st.live.running(w.lane).length).map((w) => w.lane));
  const tiles = lay.tiles.map((t) => {
    const n = t.node;
    const selected = st.sel.kind === 'scene' && st.scene === n.id;
    const still = level === 'film' ? st.stills.get(n.preview?.id)?.url : null;
    const poster = still ? stillImage(st.media, `tile:${n.id}`, still, { w: t.w, h: tileH - 24 }, 'poster') : level === 'film' && n.preview?.url ? picture(st.media, `tile:${n.id}`, `${n.preview.url}#t=0.5`, 'ready', { w: t.w, h: tileH - 24 }, '') : null;
    if (poster && !still) { poster.preload = 'metadata'; poster.muted = true; poster.tabIndex = -1; poster.setAttribute('aria-hidden', 'true'); }
    const shown = n.versions.slice(0, SHOWN);
    return h('div', {
      class: `tile${selected ? ' selected' : ''}${n.pending ? ' pending' : ''}`, role: 'option', id: `tile-${n.id}`, 'data-key': `tile:${n.id}`, 'data-id': n.id,
      'aria-selected': String(selected), tabindex: selected || (st.sel.kind !== 'scene' && t === lay.tiles[0]) ? 0 : -1, 'aria-label': `${n.name}, ${clock(n.in)} to ${clock(n.out)}`,
      style: { left: `${t.x}px`, width: `${t.w}px`, ...(selected && level === 'film' ? { viewTransitionName: 'focus' } : {}) },
      onclick: () => on.select(n.id), ondblclick: () => on.open(), onpointerdown: (ev) => on.drag(ev, n.id),
    },
    poster ?? (level === 'film' ? h('div', { class: 'poster empty', style: { height: `${tileH - 24}px` } }) : null),
    level === 'scene' && selected && t.moments.length
      ? h('div', { class: 'moments' }, ...t.moments.map((m) => h('span', { class: 'moment', style: { left: `${m.x}px`, width: `${m.w}px` }, text: m.name })))
      : h('div', { class: 'label' },
        ...n.working.map((w) => mark(w, busy.has(w.lane))),
        h('span', { class: 'name', text: n.name }),
        level === 'film' && shown.length > 1 && t.w >= 96 ? h('span', { class: 'dots', 'aria-hidden': 'true' }, ...shown.map((v) => h('i', { class: v.id === n.playing ? 'on' : '' }))) : null),
    ...t.ticks.map((x) => h('div', { class: 'tick', style: { left: `${x}px`, top: `${level === 'film' ? tileH - 24 : 20}px` } })));
  });
  const sections = lay.sections.map((x) => h('div', { class: 'section', style: { left: `${x.x}px`, width: `${x.w}px` }, text: x.name }));
  const lanes = laneLayout(st.film, lay);
  return h('div', { class: 'film' },
    h('div', { class: 'track', style: { width: `${lay.width}px` } },
      h('div', { class: 'sections', 'aria-hidden': 'true' }, ...sections),
      h('div', { class: 'tiles', role: 'listbox', 'aria-label': 'Scenes', 'aria-orientation': 'horizontal', style: { height: `${tileH}px` }, onkeydown: on.tileKeys }, ...tiles),
      h('div', { class: 'threads', role: 'listbox', 'aria-label': 'Threads', onkeydown: on.laneKeys },
      ...lanes.map((l, i) => {
        const t = st.film.threadById.get(l.id);
        const selected = st.sel.kind === 'thread' && st.sel.id === l.id;
        return h('div', {
          class: `lane${selected ? ' selected' : ''}`, role: 'option', 'aria-selected': String(selected), 'data-key': `lane:${l.id}`, 'data-id': l.id,
          tabindex: selected || (st.sel.kind !== 'thread' && i === 0) ? 0 : -1, style: { height: `${LANE[level]}px` }, onclick: () => on.selectThread(l.id),
        },
        ...(l.segments.length ? l.segments : [{ x0: 0, x1: null }]).flatMap((g, k) => [
          h('div', { class: 'label', style: { left: `${g.x0}px`, maxWidth: g.x1 == null ? null : `${Math.max(1, g.x1 - g.x0)}px` } },
            ...(k === 0 ? t.working.map((w) => mark(w, busy.has(w.lane))) : []), h('span', { text: l.name })),
          g.x1 == null ? null : h('div', { class: 'line', style: { left: `${g.x0}px`, width: `${Math.max(1, g.x1 - g.x0)}px` } }),
        ]));
      }))));
}

export function render(root, st, on) {
  const W = root.clientWidth || window.innerWidth;
  const H = window.innerHeight;
  const n = st.film.byId.get(st.scene);
  const size = frame(W, H, st.level, st.film.threads.length, Math.max(1, st.shown.length));
  const active = document.activeElement?.closest?.('[data-key]')?.dataset.key ?? null;
  const scroll = root.querySelector('.film')?.scrollLeft ?? 0;
  const body = st.level === 'scene' && n ? sceneStage(st, on, size) : filmStage(st, on, size);
  if (st.level === 'scene') body.querySelector('.takes')?.style.setProperty('view-transition-name', 'focus');
  root.className = `canvas at-${st.level}`;
  root.replaceChildren(body, strip(st, on, size.inner, size.tile));
  const film = root.querySelector('.film');
  film.scrollLeft = scroll;
  const sel = root.querySelector('.tile.selected');
  if (sel && (sel.offsetLeft < film.scrollLeft || sel.offsetLeft + sel.offsetWidth > film.scrollLeft + film.clientWidth)) film.scrollLeft = sel.offsetLeft - MARGIN;
  if (active) root.querySelector(`[data-key="${CSS.escape(active)}"]`)?.focus({ preventScroll: true });
}

export function only(root, line) {
  root.className = 'canvas';
  root.replaceChildren(h('p', { class: 'only', role: 'status', text: line }));
}
