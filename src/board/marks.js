// What he told his agent he liked and what he turned down, read from the lists the agent keeps beside the film: at
// most two cards at the head of Learned (learned.js), never one for each moment. Open, one has its moments in a row,
// each a picture that plays with his own words under it and, where cut0 knows a technique there already, its name: a
// press on that leads to the technique and where else it stands. Under them one line through the films his agents made.
// It is broken, in red, where a film lost a moment he had said he liked, or showed one again he had turned down; in
// grey where the film was made before he had said so, which is nobody's fault. A press on a break leaves its moments
// alone in the row. One press makes them his for this film, and his agents are told from then on.
// One that a whole film had and the next has not opens in their place: what stood there and what stands there now
// (instead.js). Any other plays where its picture stands.
// Under a moment's picture stands its name, never his words: as the Shots page names a shot, what the shot it stands
// in now shows (the what of /api/board/shots, read once a version after the cards stand), else its clip's name.
//
// A third card holds what he keeps for all his films (src/loved.mjs), from whichever film each is: named by how it was made where
// that is written down, with the film it is from under it and the press that takes it back. What agents are told of the one in hand,
// his own words and the file it was made in, stands under the row.
//
// Reads /api/board/marks and /api/board/loved; his presses are `marks_keep` and, for one kept for all films, `reference` with
// `retire`. Nothing is counted but what happened: no share, no praise.
import { h, toLines } from './view.js';
import { MOVE, SPRING, calmNow } from './motion.js';
import { clipsById } from './clips.js';
import { nameOf } from './clip-name.js';
import { said } from './shot-at.js';
import { clipAsk, stillsKeeper } from './grid.js';
import { createInstead } from './instead.js';

const list = (x) => (Array.isArray(x) ? x : []);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dayWords = (at) => { const d = new Date(at ?? NaN); return Number.isNaN(d.getTime()) ? '' : `${d.getDate()} ${MONTHS[d.getMonth()]}`; };

const WORDS = {
  liked: { name: 'Moments you liked', lost: 'lost', not: 'missing', keep: 'Keep these for this film', one: 'Keep', kept: 'Kept for this film' },
  'turned-down': { name: 'Moments you turned down', lost: 'back', not: 'still there', keep: 'Keep these out of this film', one: 'Keep Out', kept: 'Kept out of this film' },
  'all-films': { name: 'Kept for All Films', one: 'Take Back', line: 'They can offer something like it in your other films.' },
};
const ALL_FILMS = 'all-films';
// What he keeps for all his films as one of the lists: each with the film it is from.
const keptForAll = (items) => ({ way: ALL_FILMS, line: WORDS[ALL_FILMS].line, versions: [], moments: items.filter((x) => x.clip).map((x) => ({ id: x.id, clip: x.clip, film: x.film, from_s: x.from_s, to_s: x.to_s, name: x.how, principle: x.principle, said: list(x.said), put: list(x.an_agent_put_it), tries: list(x.tries), file: x.file, seen: x.time, kept: false })) });
// The card in Learned's row: four of its moments, so that it is seen to hold several.
const CARD_W = 216;
const STRIP = 30;
const IN = 6;
const GAP = 12;
const BREAK = 5;
// The row's box is wider than the row for the shadows (marks.css).
const ROW_OUT = -8;
const svg = (tag, props) => { const x = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const [k, v] of Object.entries(props)) x.setAttribute(k, v); return x; };

// The names of the versions by their id: "The film v3" is v3, where all of the line are called so and each once.
function namesOf(versions) {
  const short = versions.map((v) => /^(.*?\s)?(v\d[\p{L}\p{N}.]*)$/iu.exec(v.label ?? ''));
  const alone = short.every(Boolean) && new Set(short.map((m) => m[2])).size === short.length && new Set(short.map((m) => m[1])).size === 1;
  return new Map(versions.map((v, i) => [v.id, alone ? short[i][2] : v.label ?? '']));
}

// What breaks the line at a version: what went wrong there after he had said it, else what it has or lacks that he
// spoke of only later, where the film before it was another. { v, i, ids, red, not }, or null; not: it was so before
// he had said it, and the first film made after that did not put it right.
function breakAt(all, i) {
  const v = all[i];
  const was = new Set(list(all[i - 1]?.early));
  if (list(v?.broke).length) return { v, i, ids: v.broke, red: true, not: v.broke.every((id) => was.has(id)) };
  return list(v?.early).some((id) => !was.has(id)) ? { v, i, ids: v.early, red: false, not: false } : null;
}

export function createMarks({ api, project, changed, button, techniqueAt, openTechnique }) {
  // `at`: for each of the two, the version whose break is pressed and the moment last in hand.
  const M = { lists: [], at: new Map(), parts: null, play: null, urls: new Map(), names: new Map(), whats: new Map(), keeper: stillsKeeper(api, () => changed()), busy: false, line: null, way: null, from: null, ended: false };
  const of = (way) => M.lists.find((l) => l.way === way) ?? null;
  const filmOf = (m) => m.film?.id ?? project;
  const own = (way) => { if (!M.at.has(way)) M.at.set(way, { broke: null, m: null, open: null }); return M.at.get(way); };
  // The moment that is open, and those that can be: of the break pressed, else all.
  const openIn = (l) => l?.moments.find((m) => m.id === own(l.way).open && m.instead) ?? null;
  const canOpen = (l) => { const b = pressedOf(l); return l.moments.filter((m) => m.instead && (!b || b.ids.includes(m.id))); };
  const pair = createInstead({
    changed, button, techniqueAt, openTechnique, urlOf: (clip) => M.urls.get(clip),
    stillOf: (r, at, key) => M.keeper.pick([clipAsk(project, r.clip, at, r.to_s)], key)?.img ?? null, keep: (m) => keep(M.way, [m.id], !m.kept),
  });
  const pressedOf = (l) => { const i = list(l.versions).findIndex((v) => v.id === own(l.way).broke); return i < 0 ? null : breakAt(l.versions, i); };

  async function load() {
    const [r, all] = await Promise.all([api.read(`/api/board/marks?${new URLSearchParams({ project })}`).catch(() => null), api.read('/api/board/loved').catch(() => null)]);
    if (M.ended || !Array.isArray(r?.lists)) return;
    M.lists = [...r.lists, keptForAll(list(all?.items))].filter((l) => WORDS[l.way] && list(l.moments).length);
    const moments = M.lists.flatMap((l) => l.moments);
    for (const film of new Set(moments.map(filmOf))) need(moments.filter((m) => filmOf(m) === film).map((m) => m.clip), film);
    whats(M.lists.flatMap((l) => l.moments.map((m) => m.now?.version)));
  }
  // Where the files of clips are and what the clips are called, asked once for each, in the film they are of.
  function need(ids, film = project) {
    const clips = ids.filter((id) => id && !M.urls.has(id));
    if (!clips.length) return;
    for (const id of clips) M.urls.set(id, undefined);
    clipsById(api, film, clips, 'url,label,label_source,file_name,name').then((found) => {
      for (const id of clips) { M.urls.set(id, found.get(id)?.url ?? null); if (found.has(id)) M.names.set(id, nameOf(found.get(id))); }
      if (!M.ended) changed();
    }, () => {});
  }
  // What each shot of the versions the moments stand in now shows, by its number: a read for each version, once.
  function whats(versions) {
    for (const v of new Set(versions)) {
      if (typeof v !== 'string' || !v || M.whats.has(v)) continue;
      M.whats.set(v, null);
      api.read(`/api/board/shots?${new URLSearchParams({ project, version: v, limit: '2000' })}`).then((r) => {
        M.whats.set(v, new Map(list(r?.shots).filter((s) => typeof s?.index === 'number').map((s) => [s.index, said(s.what)])));
        if (!M.ended) changed();
      }, () => {});
    }
  }
  const nameOfMoment = (m) => m.name ?? M.whats.get(m.now?.version)?.get(m.now?.shot) ?? (m.clip ? M.names.get(m.clip) : null) ?? '';

  // ---------- pictures ----------

  const stillOf = (m, where) => (m.clip ? M.keeper.pick([clipAsk(filmOf(m), m.clip, (m.from_s + m.to_s) / 2, m.to_s)], `${where}:${m.id}`)?.img ?? null : null);
  const show = (box, img) => { if (img && box.firstChild !== img) box.prepend(img); };

  function stop() {
    if (!M.play) return;
    cancelAnimationFrame(M.play.frame);
    M.play.video.pause();
    M.play.video.remove();
    M.play = null;
  }
  // Plays a moment where its picture stands, from its first second to its last.
  function play(l, m) {
    if (m.instead) { open(l, m); return; }
    const part = M.parts?.moments.get(m.id);
    const url = M.urls.get(m.clip);
    const same = M.play?.id === m.id;
    stop();
    own(l.way).m = m.id;
    if (same || !part || !url) { changed(); return; }
    const video = h('video', { class: 'ln-video', playsinline: true });
    const me = { id: m.id, video, frame: 0 };
    M.play = me;
    part.pic.style.setProperty('--now', '0');
    video.addEventListener('loadedmetadata', () => { video.currentTime = m.from_s; }, { once: true });
    // Over its still only once it stands on its first picture.
    video.addEventListener('seeked', () => {
      if (M.play !== me) return;
      part.pic.append(video);
      video.play().catch(() => { video.muted = true; video.play().catch(() => {}); });
    }, { once: true });
    video.addEventListener('error', () => { if (M.play === me) { stop(); changed(); } }, { once: true });
    video.src = url;
    const on = () => {
      if (M.play !== me) return;
      if (video.isConnected) {
        if (video.ended || video.currentTime >= m.to_s) { stop(); changed(); return; }
        part.pic.style.setProperty('--now', String(clamp((video.currentTime - m.from_s) / Math.max(0.01, m.to_s - m.from_s), 0, 1)));
      }
      me.frame = requestAnimationFrame(on);
    };
    me.frame = requestAnimationFrame(on);
    changed();
  }

  // ---------- one of them open ----------

  function open(l, m) {
    const row = M.parts && !M.parts.open.hidden ? M.parts.moments.get(m.id)?.el : null;
    stop();
    pair.stop();
    const keys = !!row?.contains(document.activeElement);
    M.from = row?.offsetWidth ? row.getBoundingClientRect() : null;
    Object.assign(own(l.way), { open: m.id, m: m.id });
    need(pair.clipsOf(m));
    changed();
    redraw();
    if (keys) pair.focus();
  }
  function back() {
    const me = own(M.way);
    const id = me.open;
    const keys = pair.holds();
    me.open = null;
    pair.hide();
    changed();
    redraw();
    const el = M.parts?.moments.get(id)?.el;
    if (el && (el.offsetLeft < M.parts.row.scrollLeft || el.offsetLeft + el.offsetWidth > M.parts.row.scrollLeft + M.parts.row.clientWidth)) M.parts.row.scrollLeft = el.offsetLeft - 8;
    if (keys) el?.querySelector('.mk-play').focus({ preventScroll: true });
  }
  function step(d) {
    const l = of(M.way);
    const all = canOpen(l);
    const to = all[all.findIndex((m) => m.id === own(l.way).open) + d];
    if (to) open(l, to);
  }

  // ---------- what he does ----------

  async function keep(way, moments, on) {
    M.line = null;
    const act = way === ALL_FILMS ? { op: 'reference', retire: moments[0] } : { op: 'marks_keep', project, way, ...(moments ? { moments } : {}), keep: on };
    try { await api.act([act]); } catch (err) { M.line = err?.line ?? err?.message ?? 'That could not be kept.'; }
    if (M.ended) return;
    await load();
    if (!M.ended) changed();
  }
  // A break pressed: its moments alone stand in the row; pressed again, all of them are back.
  function press(way, id) {
    const me = own(way);
    const was = new Map([...(M.parts?.moments ?? [])].filter(([, p]) => !p.el.hidden).map(([k, p]) => [k, p.el.getBoundingClientRect().x]));
    stop();
    Object.assign(me, { broke: me.broke === id ? null : id, m: null });
    redraw();
    if (!M.parts) return;
    M.parts.row.scrollLeft = 0;
    if (calmNow()) return;
    for (const [k, p] of M.parts.moments) {
      if (p.el.hidden) continue;
      if (!was.has(k)) { p.el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: MOVE.words, easing: 'ease-out' }); continue; }
      const by = was.get(k) - p.el.getBoundingClientRect().x;
      if (by) p.el.animate([{ transform: `translateX(${by}px)` }, { transform: 'none' }], { duration: MOVE.travel, easing: SPRING });
    }
  }

  // ---------- words ----------

  // Where a moment stands now; one of the break pressed, where it stood there.
  function standsOf(l, m, names, b) {
    if (m.film) return { text: m.film.id === project ? 'This Film' : m.film.title, title: `${m.film.title} \u00b7 Kept ${dayWords(m.seen)}` };
    const last = list(l.versions).at(-1);
    if (m.known === false) return { text: 'cut0 does not have this clip' };
    if (!last) return null;
    if (b?.ids.includes(m.id)) { const there = names.get(b.v.id); return { text: l.way === 'liked' ? `${b.red ? 'Gone in' : 'Not in'} ${there}` : `${b.red && !b.not ? 'Back in' : 'In'} ${there}`, fault: b.red }; }
    const name = names.get(last.id);
    const fault = list(last.still).includes(m.id);
    const early = list(last.early).includes(m.id);
    if (l.way === 'liked') return fault ? { text: `Gone in ${name}`, fault } : { text: early ? `Not in ${name}` : m.now ? `In ${name}` : 'In none yet' };
    if (fault || early) return { text: `In ${name}`, fault };
    const saw = m.saw && (names.get(m.saw.version) ?? m.saw.label);
    return { text: saw ? `You saw it in ${saw}` : `Not in ${name}` };
  }

  // ---------- drawn ----------

  // Its cards in Learned's row.
  function cards(at, open, high) {
    return M.lists.map((l) => {
      const four = l.moments.filter((m) => m.clip).slice(0, 4);
      return button({ class: `ln-card mk-card${l.way === at ? ' on' : ''}`, 'data-id': l.way, 'aria-pressed': String(l.way === at), style: { width: `${CARD_W}px`, height: `${high}px` }, onclick: () => open(l.way) },
        h('span', { class: 'ln-strip' }, h('span', { text: WORDS[l.way].name }), h('span', { class: 'ln-end', text: String(l.moments.length) })),
        h('span', { class: `ln-pic mk-four n${four.length}`, style: { height: `${high - STRIP - IN}px` } }, ...four.map((m) => h('span', { class: 'mk-one', 'data-of': m.id }, stillOf(m, `card:${l.way}`)))));
    });
  }
  function momentEl(way, m) {
    const pic = h('span', { class: 'ln-pic' });
    const now = () => of(way)?.moments.find((x) => x.id === m.id) ?? m;
    const what = h('span', { class: 'mk-what' });
    const go = button({ class: 'ln-play mk-play', onclick: () => play(of(way), now()) }, pic, m.clip ? null : h('span', { class: 'mk-none', text: m.media ?? '' }), what);
    const stands = h('span', { class: 'mk-stands' });
    const term = button({ class: 'mk-term', hidden: true, onclick: () => { const t = m.clip && techniqueAt(m.clip, m.from_s, m.to_s); if (t) openTechnique(t); } });
    const one = m.clip ? button({ class: 'mk-keep', onclick: () => keep(way, [m.id], !now().kept) }) : null;
    return { el: h('div', { class: 'mk-moment', 'data-id': m.id }, go, term, h('span', { class: 'mk-foot' }, stands, h('i', { class: 'ln-tick' }), h('span', { class: 'mk-when', text: m.film ? '' : dayWords(m.seen) }), one)), pic, what, stands, one, term };
  }
  const builtOf = (l) => `${l.way} ${l.moments.map((m) => m.id).join(' ')}`;
  function build(box, l) {
    hide();
    const moments = new Map(l.moments.map((m) => [m.id, momentEl(l.way, m)]));
    const row = h('div', { class: 'mk-row' }, ...[...moments.values()].map((p) => p.el));
    const line = h('section', { class: 'ln-lesson mk-agents', 'data-who': 'agents' });
    M.parts = { of: builtOf(l), open: box.appendChild(h('div', { class: 'mk-open', 'data-way': l.way }, row, line)), row, line, moments };
  }

  let last = null;
  const redraw = () => { if (last) draw(...last); };
  function draw(box, way, top, w, high) {
    last = [box, way, top, w, high];
    const l = of(way);
    if (!l) return;
    M.way = way;
    const one = openIn(l);
    if (one) {
      if (M.parts) M.parts.open.hidden = true;
      need(pair.clipsOf(one));
      pair.draw(box, { m: one, names: namesOf(list(l.versions)), versions: list(l.versions), top, w, high, words: { keep: WORDS[way].one, back: 'Take Back' }, from: M.from });
      M.from = null;
      M.keeper.askSoon();
      return;
    }
    pair.hide();
    if (M.parts) M.parts.open.hidden = false;
    if (M.parts?.of !== builtOf(l) || !box.contains(M.parts.open)) build(box, l);
    const { open, row, line, moments } = M.parts;
    Object.assign(open.style, { left: '0px', top: `${top}px`, width: `${w}px`, maxHeight: `${high}px` });
    const names = namesOf(list(l.versions));
    const b = pressedOf(l);
    const front = new Set(b?.ids ?? []);
    // Four of them and a part of the fifth, so that the row is seen to go on.
    const cw = Math.round(clamp((w - 4 * GAP) / 4.35, 208, 300));
    l.moments.forEach((m) => {
      const p = moments.get(m.id);
      p.el.hidden = false;
      p.el.style.width = `${cw}px`;
      p.pic.style.height = `${Math.round(((cw - 2 * IN) * 9) / 16)}px`;
      show(p.pic, stillOf(m, 'row'));
      // Two lines at most, cut after a whole word; measured again only when the name or the width changes.
      const name = nameOfMoment(m);
      if (p.what.dataset.name !== name || p.what.dataset.w !== String(cw)) {
        p.what.dataset.name = name;
        p.what.textContent = name;
        toLines(p.what, 2);
        p.what.dataset.w = p.what.clientWidth ? String(cw) : '';
      }
      const t = m.clip ? techniqueAt(m.clip, m.from_s, m.to_s) : null;
      p.term.hidden = !t;
      p.term.textContent = t?.name ?? '';
      const s = standsOf(l, m, names, b);
      p.stands.textContent = s?.text ?? '';
      if (s?.title) p.stands.title = s.title;
      p.stands.classList.toggle('broke', !!s?.fault);
      p.el.classList.toggle('plays', M.play?.id === m.id);
      p.el.classList.toggle('kept', !!m.kept);
      if (p.one) p.one.textContent = m.kept ? 'Take Back' : WORDS[way].one;
    });
    // The cards are as tall as the tallest of those that stand there needs; what the row gives up is left under it, so
    // that the line stays where it was pressed.
    const whole = row.offsetHeight;
    if (b) for (const m of l.moments) moments.get(m.id).el.hidden = !front.has(m.id);
    row.style.marginBottom = `${ROW_OUT + whole - row.offsetHeight}px`;
    // What cut0 does not have the clip of cannot be kept.
    const can = l.moments.filter((m) => m.clip);
    const all = can.length > 0 && can.every((m) => m.kept);
    // Only what is new: a picture that comes in while he presses must not take the mark from under his press.
    const told = way === ALL_FILMS ? l.moments.find((m) => m.id === own(way).m) ?? l.moments[0] : null;
    const says = JSON.stringify([w, b?.i ?? null, all, can.length, M.line, l.line, l.versions, told, document.fonts?.status]);
    if (M.parts.says === says) { M.keeper.askSoon(); return; }
    M.parts.says = says;
    line.replaceChildren(
      h('div', { class: 'mk-head' }, h('h3', { text: 'Your Agents' }), h('p', { class: 'mk-words', role: 'status', text: (b ? b.v.line : l.line) ?? '' }),
        h('span', { class: M.line ? 'mk-kept ln-fault' : 'mk-kept', text: M.line ?? (all ? WORDS[way].kept : '') }),
        can.length && WORDS[way].keep ? button({ class: 'ln-set', 'data-act': 'keep', onclick: () => keep(way, null, !all) }, all ? 'Take Back' : WORDS[way].keep) : null),
      ...(told ? [toldOf(told)] : []), ...(list(l.versions).length ? [versionLine(l, names, w - 32, b)] : []));
    M.keeper.askSoon();
  }
  // What agents of other films are told of one that is kept for all of them.
  const toldOf = (m) => {
    const row = (dt, words, none) => h('div', {}, h('dt', { text: dt }), h('dd', {}, ...(words.length ? words.map((text) => h('span', { text })) : [h('span', { class: 'ln-pale', text: none })])));
    const quoted = (l) => l.map((t) => `\u201c${t}\u201d`);
    // What makes it work is how an agent read it, and stands there as that.
    const works = m.name ? row('Principle', m.principle ? [m.principle] : [], 'Not written yet') : null;
    if (works && m.principle) works.lastChild.append(h('span', { class: 'ln-pale', text: 'By an agent' }));
    return h('dl', { class: 'mk-told', 'data-of': m.id }, works, row('Said', m.said.length ? quoted(m.said) : m.put.map((t) => `Worded by an agent: ${t}`), 'Nothing yet'), m.tries.length ? row('Earlier Tries', quoted(m.tries)) : null, row('Guide', m.name ? [m.name] : [], 'Not written yet'), m.file ? row('Files', [m.file]) : null);
  };
  // One line through the films in the order they were made.
  let pen = null;
  function versionLine(l, names, w, b) {
    const all = l.versions;
    const at = (i) => Math.round(all.length < 2 ? w / 2 : 8 + (i * (w - 16)) / (all.length - 1));
    const breaks = all.map((_, i) => breakAt(all, i));
    const el = h('div', { class: 'mk-line', style: { width: `${w}px` } });
    const lines = svg('svg', { class: 'ln-versions', width: w, height: 24, viewBox: `0 0 ${w} 24`, 'aria-hidden': 'true' });
    all.forEach((v, i) => {
      const was = all[i - 1];
      if (was) lines.append(svg('path', { d: `M${at(i - 1) + (breaks[i - 1] ? BREAK : 0)} 12H${at(i) - (breaks[i] ? BREAK : 0)}`, class: list(was.still).length ? 'broke' : was.before || list(was.early).length ? 'before' : 'since' }));
      if (breaks[i]) lines.append(svg('path', { d: `M${at(i) - 3} 18L${at(i) + 3} 6`, class: breaks[i].red ? 'broke' : 'early' }));
    });
    el.append(lines);
    pen ??= document.createElement('canvas').getContext('2d');
    pen.font = `600 11px ${getComputedStyle(M.parts.open).fontFamily}`;
    // Names at the ends and at the breaks, none on another: the one pressed first, then the red, then the ends.
    const rank = (i) => (b?.i === i ? 0 : breaks[i]?.red ? 1 : i === all.length - 1 ? 2 : i === 0 ? 3 : 4);
    const taken = [];
    const placed = (text, i) => {
      const wide = Math.ceil(pen.measureText(text).width) + 2;
      const left = Math.round(clamp(at(i) - wide / 2, 0, w - wide));
      if (taken.some(([from, to]) => left < to + 6 && left + wide > from - 6)) return null;
      taken.push([left, left + wide]);
      return left;
    };
    const named = all.map((_, i) => i).filter((i) => i === 0 || i === all.length - 1 || breaks[i]).sort((x, y) => rank(x) - rank(y) || (breaks[y]?.ids.length ?? 0) - (breaks[x]?.ids.length ?? 0) || x - y);
    for (const i of named) {
      const name = names.get(all[i].id);
      const own = breaks[i];
      const full = own?.red ? `${name}, ${own.ids.length} ${own.not ? WORDS[l.way].not : WORDS[l.way].lost}` : name;
      let text = full;
      let left = placed(full, i);
      if (left === null && full !== name) { text = name; left = placed(name, i); }
      const words = left === null ? null : h('span', { class: `mk-name${own?.red ? ' broke' : ''}${b?.i === i ? ' on' : ''}`, style: { left: `${left}px` }, text });
      if (own) {
        const go = () => press(l.way, all[i].id);
        el.append(button({ class: 'mk-break', 'data-version': all[i].id, 'aria-pressed': String(b?.i === i), 'aria-label': full, style: { left: `${at(i) - 14}px` }, onclick: go }));
        if (words) { words.classList.add('go'); words.addEventListener('click', go); }
      }
      if (words) el.append(words);
    }
    return el;
  }
  function hide() {
    stop();
    pair.hide();
    M.parts?.open.remove();
    M.parts = null;
  }

  return {
    load, cards, draw, hide, stop,
    ids: () => M.lists.map((l) => l.way),
    plays: () => !!M.play || pair.playing(),
    opened: () => !!openIn(of(M.way)),
    steps: () => canOpen(of(M.way)).length > 1,
    step, back,
    // Space plays the moment last in hand, else the first of the row as it stands.
    space(way) {
      const l = of(way);
      if (!l) return;
      if (openIn(l)) { pair.again(); return; }
      const b = pressedOf(l);
      const m = l.moments.find((x) => x.id === (M.play?.id ?? own(way).m)) ?? l.moments.find((x) => x.clip && (!b || b.ids.includes(x.id)));
      if (m) play(l, m);
    },
    end() { hide(); M.ended = true; M.keeper.stop(); },
  };
}
