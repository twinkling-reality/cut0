// Taste: what the person liked and what they turned down, over all their films, as a page of All Films (page.js, tabs.js).
//
//   left     LIKED and TURNED DOWN, each by what kind of place of a film it is
//   middle   one way of telling a story after the other: what makes it work, or why it did not, and under that the places it was seen
//            in, the first at the left and what was built like it beside it, each with its name and its film
//   right    the place in hand, playing, without its sound until it is pressed; what happens in it as small pictures, the one that plays
//            lit; what they said of it; and what they can do with it
//
// What makes a place work, and why one did not, is an agent's reading until they say it in their own words, and is told as that. They say how
// far it goes, all their films or this one alone, and what they drop is taken back from both; it goes a few seconds later, so that it can be
// undone. Why something was turned down is a rule only where they press that it is one.
//
// Reads /api/board/places (place-pages.mjs) and the small copy of each place at /api/board/place. Their presses are `keep_for_all`,
// `reference` with `retire`, `precedent` (a note at `works:<id>` is what makes a place work, in their words) and `rule`.
import { h, fill } from './view.js';
import { sheet } from './live.js';
import { openPage } from './page.js';
import { clipsById } from './clips.js';
import { clipAsk, stillsKeeper } from './grid.js';
import { notRead, waiting } from './waiting.js';
import { fadeHead } from './fade.js';
import { playSign } from './icons.js';
import { calmNow } from './motion.js';

const KINDS = [['opening', 'Openings', 'Opening'], ['change', 'Changes', 'Change'], ['ending', 'Endings', 'Ending'], ['moment', 'Moments', 'Moment']];
const ONE = Object.fromEntries(KINDS.map(([k, , one]) => [k, one]));
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
// So long a drop waits before it is sent, and so many of their words stand under a place.
const UNDO_MS = 8000;
const SAID = 3;
const QUOTES = 3;
// So many of them with one reason before it is asked whether that is a rule of theirs.
const RULE_FROM = 3;
// The large picture takes at most this share of the height, what is told of it the rest.
const LARGE = 0.5;
const GAP = 12;

const list = (x) => (Array.isArray(x) ? x : []);
const dayOf = (at) => { const d = new Date(at ?? NaN); return Number.isNaN(d.getTime()) ? '' : `${d.getDate()} ${MONTHS[d.getMonth()]}`; };
export const clockOf = (s) => { const n = Math.max(0, Math.floor(s + 1e-6)); return `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`; };
const quoted = (t) => `\u201c${t.trim()}\u201d`;
// What they said, in quotation marks, and what an agent wrote of it, as that.
const asSaid = (x) => (x.by === 'agent' ? [x.text.trim(), h('span', { class: 'ts-by', text: 'Worded by an agent' })] : [quoted(x.text)]);
const headOf = (x) => (x.by === 'agent' ? x.text.trim() : quoted(x.text));
const quiet = (ev) => ev.preventDefault();
export const placeFile = (copy, what) => `/api/board/place?${new URLSearchParams({ key: copy.key, what })}`;
// One of the small pictures of a place, by its second: where it stands on the sheet that has all of them.
export function frameStyle(copy, t) {
  const { every_s, across, count } = copy.sheet;
  const [i, rows] = [Math.min(count - 1, Math.max(0, Math.round(t / every_s))), Math.ceil(count / across)];
  const of = (n, all) => (all > 1 ? `${(100 * n) / (all - 1)}%` : '0%');
  return { backgroundImage: `url("${placeFile(copy, 'sheet')}")`, backgroundSize: `${100 * across}% ${100 * rows}%`, backgroundPosition: `${of(i % across, across)} ${of(Math.floor(i / across), rows)}`, aspectRatio: `${copy.width} / ${copy.height}` };
}
// What happens in a place, by its own seconds: as an agent wrote it down, else what cut0 measured there, without how many times or dB.
const HOW_MUCH = /, (?:\d+ dB (?:louder|quieter)(?: at the end)?|(?:half again|twice|more than 10 times|[\d.]+ times) as (?:near|far) at the end)/g;
export const stepsOf = (p) => (list(p.steps).length ? p.steps : list(p.copy?.marks).map((m) => ({ ...m, what: m.what.replace(HOW_MUCH, '') })));

let L = null;
export const tasteOpen = () => !!L;
export function closeTaste() {
  const was = L;
  L = null;
  was?.page?.close();
}
// Something changed in cut0 (app.js, from the live stream).
export const tasteChanged = () => L?.room?.changed();

// `film(id, place)` goes to a film, at a place of it. `at`: the place it opens with.
export async function openTaste({ api, at = null, film = () => {}, closed = () => {} }) {
  if (L) return;
  const me = L = { page: null, room: null };
  await Promise.all(['page', 'taste'].map(sheet));
  if (L !== me) return;
  const page = me.page = openPage({ name: 'taste-page', label: 'Taste', here: 'taste', title: 'All Films', order: ['liked', 'turned_down'], field: false, closed: () => { L = null; closed(); } });
  me.room = page.add(waysRoom(page, { api, film }));
  page.show(me.room, 'liked', 'liked:all');
  await me.room.load(at);
}

function waysRoom(page, { api, film: goFilm }) {
  const R = { read: null, wrong: null, side: 'liked', where: 'all', way: null, place: null, edit: null, busy: null, line: null, gone: null, more: new Set(), rules: new Map(), ended: false, soon: 0 };
  const urls = new Map(); // a clip -> where its file is, where a place has no copy of its own
  const keeper = stillsKeeper(api, () => page.drawSoon());
  const V = { el: h('video', { class: 'ts-video', playsinline: true, preload: 'auto' }), of: null, sound: false, frame: 0 };
  const mid = h('div', { class: 'ts-mid pg-mid scroll-fade' });
  const large = h('div', { class: 'ts-large pg-one' });
  const detail = h('div', { class: 'ts-detail pg-one scroll-fade' });
  const el = h('div', { class: 'taste' }, mid, large, detail);
  const wait = waiting(page.el, (W, H) => { const { grid: g, right: r, top } = page.lay ?? { grid: { x: 240, y: 60, w: 440 }, right: { x: 740, r: W - 36 }, top: 60 }; const [pw, w] = [(g.w - GAP) / 2, Math.min(r.r - r.x, (LARGE * H * 16) / 9)]; return [0, 1, 2].flatMap((i) => [{ line: [g.x, g.y + i * 210, g.w * 0.7] }, { pic: [g.x, g.y + 28 + i * 210, pw, (pw * 9) / 16] }, { pic: [g.x + pw + GAP, g.y + 28 + i * 210, pw, (pw * 9) / 16] }]).concat(page.small ? [] : [{ pic: [r.x, top, w, (w * 9) / 16] }]); });

  // ---------- what there is ----------

  const filmOf = (id) => R.read?.films.find((f) => f.id === id)?.title ?? id;
  const without = (w) => (R.gone ? { ...w, places: w.places.filter((p) => p.id !== R.gone.id) } : w);
  const all = (side) => list(R.read?.[side]).map(without).filter((w) => w.places.length || w.words.length);
  const ways = (side = R.side, where = R.where) => all(side).filter((w) => where === 'all' || w.kinds.includes(where));
  const loose = (where = R.where) => list(R.read?.loose).filter((w) => where === 'all' || w.where === where);
  // Each place of each way in the order they stand; a way with no place is one too.
  const items = () => ways().flatMap((w) => (w.places.length ? w.places.map((p) => ({ w, p })) : [{ w, p: null }]));
  const inHand = () => items().find(({ w, p }) => w.id === R.way && (p?.id ?? null) === R.place) ?? items().find(({ w }) => w.id === R.way) ?? items()[0] ?? null;
  const times = (w) => w.words.length + w.places.reduce((n, p) => n + p.said.length, 0);

  async function load(at = null) {
    try {
      const r = await api.read('/api/board/places');
      if (R.ended) return;
      Object.assign(R, { read: r, wrong: null });
    } catch (e) { if (R.ended) return; R.wrong = e?.line ?? 'What you liked could not be read.'; }
    wait.done();
    if (at) for (const side of ['liked', 'turned_down']) { const w = all(side).find((x) => x.places.some((p) => p.id === at)); if (w) { Object.assign(R, { side, where: 'all', way: w.id, place: at }); page.stand(`${side}:all`, side, room); break; } }
    for (const film of new Set(clipped().map((p) => p.film))) need(film, clipped().filter((p) => p.film === film).map((p) => p.clip.asset));
    page.draw();
  }
  const clipped = () => [...all('liked'), ...all('turned_down')].flatMap((w) => w.places).filter((p) => !p.copy && p.clip);
  function need(film, ids) {
    const ask = [...new Set(ids)].filter((id) => !urls.has(id));
    for (const id of ask) urls.set(id, null);
    if (ask.length) clipsById(api, film, ask, 'url').then((found) => { for (const id of ask) urls.set(id, found.get(id)?.url ?? null); if (!R.ended) page.drawSoon(); }, () => {});
  }

  // ---------- pictures ----------

  const shapeOf = (p) => (p?.copy ? p.copy.width / p.copy.height : 16 / 9);
  function pictureOf(p, where) {
    if (p.copy) return h('img', { class: 'ts-img', src: placeFile(p.copy, 'picture'), alt: '', draggable: 'false' });
    return p.clip ? keeper.pick([clipAsk(p.film, p.clip.asset, (p.clip.from_s + p.clip.to_s) / 2, p.clip.to_s)], `${where}:${p.id}`)?.img ?? null : null;
  }
  const fileOf = (p) => (p?.copy ? { url: placeFile(p.copy, 'movie'), from: 0, to: p.copy.long_s } : p?.clip && urls.get(p.clip.asset) ? { url: urls.get(p.clip.asset), from: p.clip.from_s, to: p.clip.to_s } : null);

  // ---------- it plays ----------

  const keyOf = (p) => { const f = fileOf(p); return f ? `${f.url}#${f.from}` : null; };
  function stop() {
    cancelAnimationFrame(V.frame);
    V.el.pause();
    V.sound = false;
  }
  // From `at`, its own second. Without its sound it goes round until somebody presses it.
  function play(p, { sound, at = 0 }) {
    const f = fileOf(p);
    if (!f) return;
    const key = keyOf(p);
    if (V.of !== key) { V.of = key; V.el.src = f.url; V.el.classList.remove('there'); }
    Object.assign(V, { sound, from: f.from, to: f.to });
    V.el.muted = !sound;
    const go = () => { V.el.currentTime = f.from + at; };
    if (V.el.readyState >= 1) go(); else V.el.addEventListener('loadedmetadata', go, { once: true });
    V.el.play().catch(() => { /* this browser lets nothing play until it is pressed */ });
    follow();
  }
  V.el.addEventListener('seeked', () => V.el.classList.add('there'));
  V.el.addEventListener('playing', () => { V.el.classList.add('there'); page.drawSoon(); });
  V.el.addEventListener('pause', () => page.drawSoon());
  // How far it is: the line under it, and which of the small pictures plays.
  function follow() {
    cancelAnimationFrame(V.frame);
    const step = () => {
      const t = V.el.currentTime - V.from;
      if (V.el.currentTime >= V.to - 0.03 || V.el.ended) {
        if (V.sound) { V.el.pause(); V.el.currentTime = V.from; } else { V.el.currentTime = V.from; V.el.play().catch(() => {}); }
      }
      large.style.setProperty('--now', String(Math.min(1, Math.max(0, t / (V.to - V.from)))));
      const steps = [...detail.querySelectorAll('.ts-step')];
      const at = steps.findLastIndex((s) => Number(s.dataset.t) <= t + 0.05);
      steps.forEach((s, i) => s.classList.toggle('now', i === at));
      if (!V.el.paused) V.frame = requestAnimationFrame(step);
    };
    V.frame = requestAnimationFrame(step);
  }
  const plays = () => V.sound && !V.el.paused;
  function press() {
    const p = inHand()?.p;
    if (!p) return;
    if (plays()) V.el.pause();
    else if (V.sound && V.of === keyOf(p)) { V.el.play().catch(() => {}); follow(); } else play(p, { sound: true });
    page.draw();
  }

  // ---------- what they do ----------

  function take({ w, p }, pressed = false) {
    const same = R.way === w.id && R.place === (p?.id ?? null);
    Object.assign(R, { way: w.id, place: p?.id ?? null, edit: null, line: null });
    if (!same) stop();
    if (pressed) page.chose();
    page.draw();
    mid.querySelector('.ts-way.on')?.scrollIntoView({ block: 'nearest' });
  }
  function step(d) {
    const l = items();
    const i = l.findIndex(({ w, p }) => w.id === R.way && (p?.id ?? null) === R.place);
    if (l[i + d]) take(l[i + d]);
  }
  // A press is sent, and the page reads again what came of it.
  async function send(name, ops) {
    if (R.busy) return false;
    Object.assign(R, { busy: name, line: null });
    page.draw();
    let ok = true;
    try { await api.act(ops); } catch (e) { ok = false; R.line = e?.line ?? 'Nothing was changed.'; }
    if (R.ended) return ok;
    R.busy = null;
    if (ok) await load();
    page.draw();
    return ok;
  }
  // The word of theirs that an answer about a place is an answer to.
  const wordOf = (p) => (p.said.find((w) => w.kind === 'pick') ?? p.said[0])?.id ?? p.id;
  const keepAll = (p) => send('all', [{ op: 'keep_for_all', project: p.film, place: p.id }]);
  const notForAll = (p) => (p.kept ? [{ op: 'reference', retire: p.kept }] : []);
  // The answer that stands pressed once more is none any more.
  const unsaid = (p) => send(p.far, p.far === 'all' ? notForAll(p) : [{ op: 'precedent', project: p.film, kind: 'reversal', scope: 'item', supersedes: [p.far_by], text: 'Not decided yet.' }]);
  const keepHere = (p) => send('this', [...notForAll(p), { op: 'precedent', project: p.film, kind: 'note', scope: 'item', text: 'Only for this film.', question: `Is ${p.name ? quoted(p.name) : 'this'} for all your films, or only for this one?`, origin: `films:${wordOf(p)}`, for_films: 'this' }]);
  function drop(p) {
    undo(false);
    const by = new Map();
    for (const w of p.said) by.set(w.film ?? p.film, [...(by.get(w.film ?? p.film) ?? []), w.id]);
    const ops = [...notForAll(p), ...(p.id === p.kept ? [] : [...by].map(([project, ids]) => ({ op: 'precedent', project, kind: 'reversal', scope: 'item', supersedes: ids, text: p.liked ? 'Not liked any more.' : 'Not turned down any more.' })))];
    R.gone = { id: p.id, name: p.name ?? ONE[p.where], ops, timer: setTimeout(() => sent(), UNDO_MS) };
    Object.assign(R, { place: null, edit: null });
    stop();
    page.draw();
  }
  // What was dropped is sent now: its time is over, something else is dropped, or the page is left.
  function sent() {
    const g = R.gone;
    if (!g) return null;
    clearTimeout(g.timer);
    R.gone = null;
    for (const side of ['liked', 'turned_down']) for (const w of list(R.read?.[side])) w.places = w.places.filter((p) => p.id !== g.id);
    return api.act(g.ops).then(() => { if (!R.ended) load(); }, (e) => { if (!R.ended) { R.line = e?.line ?? `${g.name} could not be removed.`; load(); } });
  }
  function undo(back = true) {
    if (!back) { sent(); return; }
    clearTimeout(R.gone?.timer);
    R.place = R.gone?.id ?? R.place;
    R.gone = null;
    page.draw();
  }
  // The sentence beside a place: what makes it work, or why it did not. Of what several tries were turned down for it is that reason, and not the
  // one of the try in hand.
  const sentence = ({ w, p }) => (w.rule || !p ? { id: w.id, film: w.rule.film, liked: false, text: w.works?.text ?? null, theirs: w.works?.theirs ?? null }
    : { id: p.id, film: p.film, liked: p.liked, text: p.why ?? w.works?.text ?? null, theirs: p.theirs ?? (p.why ? null : w.works?.theirs ?? null), own: p.theirs });
  function edit(s) {
    R.edit = { of: s.id };
    page.draw();
    const box = detail.querySelector('.ts-write');
    box?.focus();
    box?.setSelectionRange(box.value.length, box.value.length);
  }
  async function save() {
    const text = detail.querySelector('.ts-write')?.value.trim() ?? '';
    const s = inHand() && sentence(inHand());
    const had = s?.own ?? (s?.liked ? null : s?.theirs) ?? null;
    R.edit = null;
    // What they wrote before is replaced, and an empty field takes it back. An agent's sentence that they save as it is, they said too.
    const now = !s || (had && text === s.text) ? null : text ? { kind: 'note', text, question: s.liked ? 'What makes it work?' : 'Why not?', origin: `works:${s.id}`, ...(had ? { supersedes: [had] } : {}) }
      : had ? { kind: 'reversal', text: 'Not said any more.', supersedes: [had] } : null;
    if (!now) { page.draw(); return; }
    if (!await send('works', [{ op: 'precedent', project: s.film, scope: 'item', ...now }])) { R.edit = { of: s.id, text }; page.draw(); }
  }
  const avoid = (w, level) => send(level, [{ op: 'rule', project: w.rule.film, ...(w.rule.id ? { rule: w.rule.id } : { text: w.rule.text }), ...(level === w.rule.level ? { drop: true } : { level }) }]);

  // ---------- drawn ----------

  function placeEl(w, p) {
    const on = R.way === w.id && R.place === p.id;
    const img = pictureOf(p, `mid:${w.id}`);
    return h('button', { class: `ts-place${on ? ' on' : ''}${p.state === 'no' ? ' no' : ''}`, type: 'button', 'data-place': `${w.id}:${p.id}`, 'aria-pressed': String(on), 'aria-label': `${p.name ?? ONE[p.where]}, ${filmOf(p.film)}`, onmousedown: quiet, onclick: () => take({ w, p }, true) },
      h('span', { class: `ts-pic${img ? '' : ' none'}` }, img), h('span', { class: 'ts-name', text: p.name ?? ONE[p.where] }), h('span', { class: 'ts-of', text: filmOf(p.film) }));
  }
  function wayEl(w) {
    const on = R.way === w.id;
    const n = times(w);
    const words = w.places.length ? [] : w.words.slice(0, 2);
    return h('section', { class: `ts-way${on ? ' on' : ''}`, 'data-way': w.id, ...(w.places.length ? {} : { onclick: () => take({ w, p: null }, true) }) },
      h('h3', { class: 'ts-works' }, w.works?.text ?? headOf(w.places[0]?.said[0] ?? w.words[0]), R.side === 'turned_down' && n > 1 ? h('span', { class: 'ts-times', text: `${n} times` }) : null),
      w.places.length ? h('div', { class: 'ts-pics' }, ...w.places.map((p) => placeEl(w, p))) : null, ...words.map((x) => h('p', { class: 'ts-quote', 'data-word': x.id }, ...asSaid(x))));
  }
  function looseEl() {
    const l = loose();
    if (R.side !== 'turned_down' || !l.length) return null;
    const open = R.more.has(R.where);
    return h('section', { class: 'ts-loose' }, h('h3', { class: 'ts-kind', text: 'No Reason Yet' }), ...l.slice(0, open ? l.length : QUOTES).map((x) => h('p', { class: 'ts-quote', 'data-word': x.id }, ...asSaid(x))),
      l.length > QUOTES ? h('button', { class: 'ts-more', type: 'button', text: open ? 'Show Less' : `Show ${l.length - QUOTES} More`, onclick: () => { if (open) R.more.delete(R.where); else R.more.add(R.where); page.draw(); } }) : null);
  }
  function middle(lay) {
    Object.assign(mid.style, lay.box);
    const l = ways();
    const kinds = R.where === 'all';
    let was = null;
    const kids = l.flatMap((w) => { const head = kinds && w.where !== was ? h('h2', { class: 'ts-kind', 'data-kind': w.where, text: KINDS.find(([k]) => k === w.where)[1] }) : null; was = w.where; return [head, wayEl(w)]; });
    const none = R.wrong && !R.read ? notRead(R.wrong, () => load()) : R.read && !l.length && !looseEl() ? h('p', { class: 'ts-none', text: R.side === 'liked' ? 'Nothing yet. Type what you like under a film, at the second it happens.' : 'You turned nothing down here.' }) : null;
    const at = mid.scrollTop;
    fill(mid, [...kids, looseEl(), none].filter(Boolean));
    mid.scrollTop = at;
    fadeHead(mid);
  }

  const two = (name, now, options) => h('div', { class: `ts-two${now ? '' : ' open'}`, role: 'group', 'aria-label': name }, ...options.map(([id, label, run]) => h('button', { class: `ts-opt${now === id ? ' on' : ''}`, type: 'button', 'data-opt': id, 'aria-pressed': String(now === id), disabled: R.busy ? true : null, 'aria-busy': R.busy === id ? 'true' : null, text: label, onmousedown: quiet, onclick: run })));
  const fact = (label, ...value) => [h('dt', { text: label }), h('dd', {}, ...value)];
  function told({ w, p }) {
    const film = p?.film ?? w.words[0]?.film;
    const s = sentence({ w, p });
    const steps = p ? stepsOf(p) : [];
    const words = [...(p?.said ?? []).map((x) => ({ ...x, film: x.film ?? p.film })), ...(p ? [] : w.words)];
    const editing = R.edit?.of === s.id;
    const short = (t) => (t.length > 18 ? 'Only This Film' : `Only ${t}`);
    const facts = [
      ...(p?.made?.with ? fact('Made With', p.made.with) : []),
      ...(p?.liked ? fact('Use In', two('Use In', p.far, [['all', 'All Films', () => (p.far === 'all' ? unsaid(p) : keepAll(p))], ['this', short(filmOf(film)), () => (p.far === 'this' ? unsaid(p) : keepHere(p))]])) : []),
      ...(w.rule && (w.rule.id || times(w) >= RULE_FROM) ? fact('Avoid In', two('Avoid In', w.rule.level, [['person', 'All Films', () => avoid(w, 'person')], ['work', short(filmOf(film)), () => avoid(w, 'work')]])) : []),
    ];
    return [
      steps.length && p.copy ? h('div', { class: 'ts-steps', style: { '--across': String(steps.length <= 5 ? Math.max(steps.length, 4) : Math.ceil(steps.length / 2)) } }, ...steps.map((s) => h('button', { class: 'ts-step', type: 'button', 'data-t': String(s.t), 'aria-label': `${clockOf(s.t)}, ${s.what}`, onmousedown: quiet, onclick: () => { play(p, { sound: true, at: s.t }); page.draw(); } },
        h('span', { class: 'ts-frame', style: frameStyle(p.copy, s.t) }), h('span', { class: 'ts-at', text: clockOf(s.t) }), h('span', { class: 'ts-what', text: s.what })))) : null,
      h('div', { class: 'ts-head' }, h('h2', { class: 'ts-title', text: p ? p.name ?? ONE[p.where] : ONE[w.where] }), h('button', { class: 'ts-film', type: 'button', text: [filmOf(film), p?.cut ? `${clockOf(p.from_s)} to ${clockOf(p.until_s)}` : null].filter(Boolean).join(' \u00b7 '), title: 'Open Film', onmousedown: quiet, onclick: () => goFilm(film, p) })),
      editing ? h('div', { class: 'ts-edit' }, h('textarea', { class: 'field ts-write', rows: '3', maxlength: '600', 'aria-label': s.liked ? 'What Makes It Work' : 'Why Not', placeholder: s.liked ? 'What makes it work' : 'Why it did not work', spellcheck: 'true' }, R.edit.text ?? s.text ?? ''), h('div', { class: 'ts-acts' }, h('button', { class: 'ts-act main', type: 'button', text: 'Save', onmousedown: quiet, onclick: () => save() }), h('button', { class: 'ts-act', type: 'button', text: 'Cancel', onmousedown: quiet, onclick: () => { R.edit = null; page.draw(); } })))
        : h('p', { class: 'ts-why' }, s.text, s.text ? h('span', { class: 'ts-by', text: s.theirs ? 'Your words' : 'Read by an agent' }) : null, h('button', { class: 'ts-link', type: 'button', text: s.text ? 'Correct' : 'Add Reason', onmousedown: quiet, onclick: () => edit(s) })),
      ...words.slice(-SAID).map((x) => h('blockquote', { class: 'ts-said', 'data-word': x.id }, ...asSaid(x), h('time', { text: dayOf(x.time) }))),
      facts.length ? h('dl', { class: 'ts-facts' }, ...facts) : null,
      p && !editing ? h('div', { class: 'ts-acts' }, h('button', { class: 'ts-act', type: 'button', text: 'Remove', onmousedown: quiet, onclick: () => drop(p) })) : null,
    ].filter(Boolean);
  }
  function right(lay) {
    const it = inHand();
    large.hidden = !it?.p;
    detail.hidden = !it;
    if (!it) { stop(); return; }
    const { x, r } = lay.right;
    const H = lay.bottom - lay.top;
    const shape = shapeOf(it.p);
    const w = Math.round(Math.min(r - x, (lay.small ? 0.44 : LARGE) * H * shape));
    const hh = it.p ? Math.round(w / shape) : 0;
    if (it.p) {
      Object.assign(large.style, { left: `${x}px`, top: `${lay.top}px`, width: `${w}px`, height: `${hh}px` });
      const img = pictureOf(it.p, 'large');
      const can = !!fileOf(it.p);
      large.classList.toggle('none', !img);
      large.classList.toggle('sound', V.sound);
      if (V.of !== keyOf(it.p)) V.el.classList.remove('there');
      large.onclick = can ? press : null;
      fill(large, [img, can ? V.el : null, can ? h('i', { class: 'ts-line' }) : null, can ? playSign(large.querySelector('.picture-play'), plays(), press) : null].filter(Boolean));
      // It moves as soon as it is in hand, as a picture that moves, and never by itself where that is asked for.
      if (can && V.of !== keyOf(it.p) && !calmNow() && !page.small) play(it.p, { sound: false });
    }
    const top = lay.top + (hh ? hh + GAP : 0);
    Object.assign(detail.style, { left: `${x - 8}px`, top: `${top}px`, width: `${r - x + 16}px`, maxHeight: `${lay.bottom - top}px` });
    const field = detail.querySelector('.ts-write');
    const typed = field && R.edit ? field.value : null;
    fill(detail, told(it));
    if (typed !== null) { const f = detail.querySelector('.ts-write'); if (f && f.value !== typed) f.value = typed; }
    fadeHead(detail);
    follow();
  }

  const section = (key, heading) => {
    const l = all(key);
    const count = l.length;
    return { key, heading, count: R.read ? count : null, rows: [{ key: `${key}:all`, text: 'All', count }, ...KINDS.map(([k, text]) => ({ key: `${key}:${k}`, text, count: l.filter((w) => w.kinds.includes(k)).length })).filter((r) => r.count)] };
  };
  const room = {
    el, shows: true, load,
    sections: () => [section('liked', 'Liked'), section('turned_down', 'Turned Down')],
    chosen: () => [`${R.side}:${R.where}`],
    take(row) {
      const [side, where] = row.split(':');
      Object.assign(R, { side, where, edit: null });
      const first = items()[0];
      if (!inHandIn()) { Object.assign(R, { way: first?.w.id ?? null, place: first?.p?.id ?? null }); stop(); }
      mid.scrollTop = 0;
    },
    draw(lay) {
      const it = inHand();
      if (it) Object.assign(R, { way: it.w.id, place: it.p?.id ?? null });
      wait.draw();
      middle(lay);
      right(lay);
      keeper.askSoon();
    },
    said: () => (R.line ? R.line : R.gone ? `Removed ${R.gone.name}.` : R.read ? R.wrong : null),
    again: () => (!R.line && !R.gone && R.wrong ? () => load() : null),
    // While they write, what ends it stands under the field.
    commands: () => (R.edit ? [] : [
      R.gone ? { id: 'undo', keys: ['U'], label: 'Undo' } : null, { id: 'groups', keys: ['\u2191', '\u2193'], label: 'Groups' }, items().length > 1 ? { id: 'step', keys: ['\u2190', '\u2192'], label: 'Moments' } : null,
      fileOf(inHand()?.p) ? { id: 'play', keys: ['Space'], label: plays() ? 'Pause' : 'Play' } : null,
    ].filter(Boolean)),
    command(id) {
      if (id === 'play') press(); else if (id === 'step') step(1); else if (id === 'undo') undo();
    },
    typing: () => !!R.edit && document.activeElement?.classList.contains('ts-write'),
    key(ev) {
      if (R.edit) {
        if (ev.key === 'Escape') { R.edit = null; page.draw(); return true; }
        if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing) { ev.preventDefault(); save(); return true; }
        return false;
      }
      if (ev.key === ' ') { press(); return true; }
      if (ev.key === 'ArrowLeft' || ev.key === 'ArrowRight') { step(ev.key === 'ArrowLeft' ? -1 : 1); return true; }
      if (ev.key.toLowerCase() === 'u' && R.gone) { undo(); return true; }
      return false;
    },
    back() { if (!R.edit) return false; R.edit = null; return true; },
    leave: stop,
    changed() { clearTimeout(R.soon); R.soon = setTimeout(() => { if (!R.ended && !R.edit && !R.busy) load(); }, 400); },
    end() {
      sent();
      R.ended = true;
      clearTimeout(R.soon);
      wait.done();
      stop();
      V.el.removeAttribute('src');
      keeper.stop();
    },
  };
  // Whether the one in hand is among those the open row shows.
  const inHandIn = () => items().some(({ w, p }) => w.id === R.way && (p?.id ?? null) === R.place);
  return room;
}
