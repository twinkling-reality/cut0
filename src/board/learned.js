// Learned: the first part of Techniques. What came out of his own notes, each a thing that plays from his own
// film. One note gives two lessons, and both stand with it: the craft behind it, for him, and the rule his
// agents are held to since.
//
//   the row    an entry each, its picture with its name on the card; one is open
//   before     the two cuts, with no word that says which is which: he plays them and keeps one. Until then
//              the entry has his note's version for a name, and the rest of the page waits
//   at his pick, once: the one his note is about plays from a second before the moment to a second after it,
//              its line moving through the picture of its sound, then the other one; any press ends it
//   after      its name and what it is; the two again, each with the version it is from and, where the thing
//              can be heard, the picture of its sound with the word the cut goes through; at the right what he
//              did with it and when, and the versions his agents made, where they broke the rule and since when
//              they keep it
//   find       a place in the film as it is now where the same may be true or not (learned-find.mjs): he says
//              which, then it is shown
//
// Where he has said nothing yet, what cut0 found by itself is an entry of the same kind (`found`): the two, the
// question, and once he has picked, one press that makes it a rule for his agents.
//
// A rule of an earlier film comes as the two of that film, asked only where he never told them apart. A word a
// chat explained to him and kept is an entry with one thing that plays and no rule; it goes with one press.
//
// Before them stand what he told his agent he liked and what he turned down (marks.js).
//
// Nothing is counted up, no share, no praise: what happened and when. Reads /api/board/learned (learned.mjs), and for
// what plays /api/board/shots, /api/board/preview and /api/board/sound-picture. His acts: `learned_did` (learned-did.mjs)
// and `learned_drop` (learned-kept.mjs), and for a note cut0 had to guess the version of `heard`.
import { h, fill } from './view.js';
import { sheet } from './live.js';
import { MOVE, SPRING, calmNow } from './motion.js';
import { clipsById } from './clips.js';
import { clipAsk } from './grid.js';
import { drawSound } from './sound-view.js';
import { createMarks } from './marks.js';

const list = (x) => (Array.isArray(x) ? x : []);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const sec3 = (t) => Math.round(Math.max(0, Number(t) || 0) * 1000) / 1000;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const whenWords = (at) => { const d = new Date(at ?? NaN); return Number.isNaN(d.getTime()) ? '' : `${d.getDate()} ${MONTHS[d.getMonth()]}, ${d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`; };
const versionWords = (v) => v?.label ?? '';
const bare = (s) => String(s ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const and = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);

// The row's cards, the cards of the pair and what stands between, in px.
const CARD = { w: 192, strip: 30, in: 6 };
const PAIR = { strip: 34, in: 8, gap: 16, words: 22, soundMost: 168, soundLeast: 96 };
const LESSONS = 320;
// Narrower than two of those, a phone, the lessons stand under the pair and the whole of it scrolls.
const narrow = (w) => w < 2 * LESSONS;
const PLACE = 500;
const BLOCK = 24;
const PIECE_MS = 1200;
const AGAIN_MS = 1000;
// Once he has picked, what plays by itself: this much before the moment and after it.
const ROUND_S = 1;
// What is heard is in the words around it: this much of them, so that the one in question is wide in the picture.
const HEARD = { before: 2.6, after: 1.5 };
const FAILED = new Set(['failed', 'refused', 'none', 'gone']);

export function createLearned({ api, project, title = null, changed: drawn, techniqueAt = () => null, openTechnique = () => {} }) {
  const L = {
    entries: null, at: null, side: 0, el: null, parts: null, built: null, pieces: new Map(), sounds: new Map(), stills: new Map(),
    play: null, want: null, places: new Map(), finding: null, called: false, told: new Set(), kept: new Map(), busy: false, line: null, timer: 0, order: new Map(), show: null, ended: false,
  };
  const button = (props, ...kids) => h('button', { type: 'button', onmousedown: (ev) => ev.preventDefault(), ...props }, ...kids);
  // A press that takes its own button away leaves the keys on the card that is open.
  const changed = () => {
    const keys = L.el?.contains(document.activeElement);
    drawn();
    if (keys) requestAnimationFrame(() => { if (document.activeElement === document.body) L.el?.querySelector('.ln-card.on')?.focus({ preventScroll: true }); });
  };
  // The last one of a list can be taken back while it is open: the next that is there opens.
  const marks = createMarks({ api, project, changed: () => { if (L.entries && !ids().includes(L.at)) L.at = ids()[0] ?? null; changed(); }, button, techniqueAt, openTechnique });
  const entry = () => L.entries?.find((e) => e.id === L.at) ?? null;
  const ids = () => [...marks.ids(), ...(L.entries ?? []).map((e) => e.id)];
  const onMarks = () => marks.ids().includes(L.at);
  // The two of an entry in the order they stand in: the same each time, with nothing in it that tells.
  const flip = (e) => [...String(e.note?.id ?? e.id)].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7) % 2 === 1;
  const filmOf = (e) => e.from_film?.id ?? project;
  const earlier = (e) => filmOf(e) !== project;
  // A cut through a word, which has words and a picture of its own.
  const cutting = (e) => e.agents?.check?.measure === 'word.cut';
  const around = (s) => (typeof s.at_s === 'number' ? { ...s, from_s: Math.max(s.from_s, s.at_s - HEARD.before), to_s: Math.min(s.to_s, s.at_s + HEARD.after) } : s);
  const sidesOf = (e) => { const two = ['wrong', 'right'].filter((is) => e[is]).map((is) => ({ ...(cutting(e) ? around(e[is]) : e[is]), is, film: filmOf(e) })); return two.length === 2 && flip(e) ? two.reverse() : two; };
  // Told apart, in whichever film, or just now: never asked twice.
  const picked = (y) => y.did === 'told-apart' || y.did === 'used-later';
  const toldApart = (e) => L.told.has(e.id) || list(e.you).some(picked);
  const asking = (e) => !!(e?.wrong && e?.right) && !toldApart(e);
  // What is open: the two with no names, the two with theirs, or a place in the film and whether he has said.
  const phaseOf = (e) => (L.finding ? (L.finding.said === null ? 'find' : 'found') : asking(e) ? 'ask' : 'told');
  const shownOf = (e) => (L.finding ? [{ ...L.finding.place, film: project, is: 'place' }] : sidesOf(e));
  // A version's name beside others of its part: "The glacier v3" is v3.
  const shortWords = (e, v) => { const [name, part] = [versionWords(v), v?.part ?? (e.wrong ?? e.right)?.version?.part]; const own = part && name.startsWith(`${part} `) ? name.slice(part.length + 1) : ''; return /^v\d/i.test(own) ? own : name; };
  // Under the line they stand by their number alone: "Opening 3" of the part Opening is v3 there.
  const lineWords = (v) => { const own = v.part && versionWords(v).startsWith(`${v.part} `) ? versionWords(v).slice(v.part.length + 1) : versionWords(v); return /^\d+$/.test(own) ? `v${own}` : own; };
  const nameOf = (e) => (asking(e) ? (e.note?.version ? `Your note on ${shortWords(e, e.note.version)}` : e.found && e.wrong ? `Found in ${shortWords(e, e.wrong.version)}` : 'Your note') : e.name);

  // What cut0 heard decides it, not what it saw.
  const heardIn = (e) => e.see === 'sound';
  // Those he has not told apart first, then the newest. One that has its place keeps it while the page is open:
  // nothing moves from under him at his pick.
  const dateOf = (e) => Date.parse(e.note?.at ?? e.agents?.since ?? e.you?.[0]?.at ?? '') || 0;
  function ordered(entries) {
    const at = L.order;
    const fresh = entries.filter((e) => !at.has(e.id)).sort((a, b) => asking(b) - asking(a) || dateOf(b) - dateOf(a));
    const least = Math.min(0, ...at.values());
    fresh.forEach((e, i) => at.set(e.id, least - fresh.length + i));
    return [...entries].sort((a, b) => at.get(a.id) - at.get(b.id));
  }
  async function load() {
    const [r] = await Promise.all([api.read(`/api/board/learned?${new URLSearchParams({ project })}`).catch(() => null), marks.load()]);
    if (L.ended) return;
    if (Array.isArray(r?.entries)) L.entries = ordered([...list(r.offered), ...r.entries].filter((e) => e.wrong || e.right));
    L.entries ??= [];
    L.looking = r?.looking === true;
    if (!ids().includes(L.at)) Object.assign(L, { at: ids()[0] ?? null, finding: null });
    clearTimeout(L.timer);
    // Older versions are still being measured: their answer comes with a later read.
    if (L.looking || L.entries.some((e) => e.agents?.measuring > 0)) L.timer = setTimeout(() => load().then(() => { if (!L.ended) changed(); }), AGAIN_MS);
  }

  // ---------- what plays ----------

  // Where a side stands when it does not play: at the moment itself, so that the two show the same picture
  // where what differs is heard.
  const restOf = (e, s, p) => (typeof s.at_s === 'number' ? clamp(p.from + s.at_s - s.from_s + (cutting(e) || s.is === 'place' ? -0.08 : 0.2), p.from, p.to) : p.from);

  const keyOf = (s) => `${s.film} ${s.version?.id ?? s.clip}@${sec3(s.from_s)}-${sec3(s.to_s)}`;
  // The movie of a side and where it is in it: { url, id, from, to, still }. A followed version's own movie when
  // its shots are placed in it, else the piece cut0 makes of it.
  async function piece(s) {
    if (!s.version) {
      const url = (await clipsById(api, s.film, [s.clip], 'url')).get(s.clip)?.url;
      return url ? { url, id: null, from: s.from_s, to: s.to_s, still: { clip: s.clip, at: s.at_s ?? s.from_s, to: s.to_s } } : null;
    }
    const version = s.version.id;
    const read = await api.read(`/api/board/shots?${new URLSearchParams({ project: s.film, version, limit: '2000' })}`);
    const shots = list(read?.shots);
    const at = shots.find((x) => typeof x.film_in_s === 'number' && s.at_s < x.film_out_s) ?? shots.at(-1);
    if (!at) return null;
    const still = { clip: at.clip, at: sec3((at.source_in_s ?? 0) + Math.max(0, s.at_s - at.film_in_s - 0.5)), to: at.source_out_s };
    if (read.preview?.status === 'ready' && read.preview.url && typeof at.movie_in_s === 'number') {
      const off = at.movie_in_s - at.film_in_s;
      return { url: read.preview.url, id: read.preview.id, from: sec3(s.from_s + off), to: sec3(s.to_s + off), still };
    }
    // What cut0 makes of a version is its shots end to end, less those it has no clip of.
    const gone = shots.filter((x) => (x.missing || x.unusable) && typeof x.film_out_s === 'number' && x.film_out_s <= s.from_s).reduce((n, x) => n + x.film_out_s - x.film_in_s, 0);
    const ask = { project: s.film, recipe: 'range', of: { branch: version, in: sec3(s.from_s - gone), out: sec3(s.to_s - gone) } };
    let r = await api.post('/api/board/preview', ask);
    while (!L.ended) {
      if (r?.status === 'ready' && typeof r.url === 'string') return { url: r.url, id: r.id, from: 0, to: sec3(s.to_s - s.from_s), still };
      if (!r?.id || FAILED.has(r.status) || r.status === 'ready') return null;
      await new Promise((go) => { setTimeout(go, PIECE_MS); });
      r = r.status === 'not made' || r.status === 'waiting' ? await api.post('/api/board/preview', ask) : await api.read(`/api/board/preview/${encodeURIComponent(r.id)}`);
    }
    return null;
  }
  // Asked once a side; drawn again when it is there.
  function pieceFor(s) {
    const k = keyOf(s);
    if (!L.pieces.has(k)) {
      L.pieces.set(k, null);
      piece(s).catch(() => null).then((p) => {
        L.pieces.set(k, p ?? { gone: true });
        if (L.ended) return;
        if (p) { askStill(k, s, p); askSound(k, s, p); }
        changed();
      });
    }
    return L.pieces.get(k);
  }
  // The picture of its sound and how loud it is, read with the piece: the two play as loud as each other.
  function askSound(k, s, p) {
    const of = s.version ? { version: s.version.id, movie: p.id, movie_from_s: p.from } : { clip: s.clip };
    api.read(`/api/board/sound-picture?${new URLSearchParams({ project: s.film, from_s: sec3(s.from_s), to_s: sec3(s.to_s), ...of })}`)
      .catch(() => null).then((r) => { L.sounds.set(k, r ?? { picture: null }); if (!L.ended) changed(); });
  }
  const soundOf = (s) => L.sounds.get(keyOf(s)) ?? null;
  async function askStill(k, s, p) {
    if (!p.still?.clip) return;
    const ask = clipAsk(s.film, p.still.clip, p.still.at, p.still.to);
    for (let i = 0; i < 20 && !L.ended; i++) {
      const x = (await api.post('/api/board/stills', { stills: [ask] }).catch(() => null))?.stills?.[0];
      if (x?.status === 'ready' && typeof x.url === 'string' && x.url.startsWith('/media/still/')) { L.stills.set(k, x.url); changed(); return; }
      if (x?.status === 'none' || x?.status === 'refused') return;
      await new Promise((go) => { setTimeout(go, PIECE_MS); });
    }
  }
  // How loud a side plays: the louder of the two is brought down to the other.
  function volumeOf(e, s) {
    // Where how loud it is is what he is asked, it stays as it is.
    if (e.agents?.check?.measure === 'loudness.integrated') return 1;
    const all = shownOf(e).map((x) => soundOf(x)?.lufs).filter((x) => typeof x === 'number');
    const own = soundOf(s)?.lufs;
    return all.length < 2 || typeof own !== 'number' ? 1 : clamp(10 ** ((Math.min(...all) - own) / 20), 0.05, 1);
  }

  function stop() {
    L.want = null;
    if (!L.play) return;
    cancelAnimationFrame(L.play.frame);
    L.play.video.pause();
    L.play = null;
  }
  // Plays a side from its start. While he has not told the two apart the second follows the first by itself.
  function play(i, { then = false, round = false, after = null } = {}) {
    const e = entry();
    const s = e && shownOf(e)[i];
    if (!s) return;
    stop();
    L.side = i;
    const p = pieceFor(s);
    const video = L.built === builtOf(e) ? L.parts.sides[i]?.video : null;
    if (!p?.url || !video?.dataset.url) { if (!p?.gone) L.want = { i, then, round, after }; changed(); return; }
    const me = { i, video, frame: 0 };
    L.play = me;
    video.volume = volumeOf(e, s);
    const near = round && typeof s.at_s === 'number' ? s.at_s - s.from_s : null;
    const from = near === null ? p.from : p.from + Math.max(0, near - ROUND_S);
    const to = near === null ? p.to : Math.min(p.to, p.from + near + ROUND_S);
    video.currentTime = from;
    video.play().catch(() => { video.muted = true; video.play().catch(() => {}); });
    const on = () => {
      if (L.play !== me) return;
      const t = video.currentTime;
      if (video.ended || t >= to) {
        stop();
        video.currentTime = restOf(e, s, p);
        if (after) { after(); changed(); } else if (then && i === 0 && phaseOf(entry()) === 'ask') play(1); else changed();
        return;
      }
      L.parts?.sides[i]?.el.style.setProperty('--now', String(clamp((t - p.from) / (p.to - p.from), 0, 1)));
      me.frame = requestAnimationFrame(on);
    };
    me.frame = requestAnimationFrame(on);
    changed();
  }

  // ---------- what he does ----------

  // Keeps what he did. False where it was refused, with why on the page.
  async function act(op) {
    let why = null;
    try { await api.act([op]); } catch (err) { why = err?.line ?? err?.message ?? 'That could not be kept.'; }
    L.busy = false;
    if (L.ended) return false;
    L.line = why;
    if (why) changed();
    return !why;
  }
  const did = (e, what) => act({ op: 'learned_did', project, entry: e.id, ...(e.note?.id ? { note: e.note.id } : {}), ...what });
  async function keep(i) {
    const e = entry();
    if (phaseOf(e) !== 'ask' || L.busy) return;
    const s = sidesOf(e)[i];
    const before = L.parts.sides.map((x) => x.el.getBoundingClientRect());
    L.busy = true;
    L.line = null;
    stop();
    const done = await did(e, { did: earlier(e) ? 'used-later' : 'told-apart', right: s.is === 'right', ...(s.version ? { version: s.version.id } : {}) });
    if (!done) return;
    L.told.add(e.id);
    L.kept.set(e.id, i);
    await load();
    if (L.ended) return;
    changed();
    if (L.at !== e.id || !L.parts) return;
    showOnce(e, calmNow() ? 0 : MOVE.travel + MOVE.words);
    // The two go to their new places, the words come in after them.
    if (calmNow()) return;
    L.parts.sides.forEach((x, k) => {
      const [now, was] = [x.el.getBoundingClientRect(), before[k]];
      x.el.animate([{ transformOrigin: '0 0', transform: `translate(${was.x - now.x}px, ${was.y - now.y}px) scale(${was.width / now.width})` }, { transformOrigin: '0 0', transform: 'none' }], { duration: MOVE.travel, easing: SPRING });
    });
    for (const x of L.el.querySelectorAll('.ln-said, .ln-lessons')) x.animate([{ opacity: 0 }, { opacity: 1 }], { duration: MOVE.words, delay: MOVE.travel, fill: 'backwards' });
  }
  // The moment in both, one after the other, by itself and once. A press ends it and does nothing else; one on
  // something outside the two does what it does anywhere.
  function showOnce(e, wait) {
    const first = sidesOf(e).findIndex((s) => s.is === 'wrong');
    let timer = 0;
    const end = (ev) => {
      if (L.show !== end) return;
      L.show = null;
      clearTimeout(timer);
      removeEventListener('pointerdown', end, true);
      if (!ev) return;
      stop();
      // Drawn again at the press would take the side out from under its click.
      if (ev.target?.closest?.('.ln-play')) addEventListener('click', (c) => { c.preventDefault(); c.stopImmediatePropagation(); changed(); }, { capture: true, once: true });
      else changed();
    };
    L.show = end;
    addEventListener('pointerdown', end, true);
    timer = setTimeout(() => { if (L.show === end && L.at === e.id) play(first, { round: true, after: () => play(1 - first, { round: true, after: () => end() }) }); }, wait);
  }
  // The version he said it of, where cut0 had guessed it; and a word a chat kept for him, taken out again.
  const heard = async (e) => { if (await act({ op: 'heard', id: e.note.id, about: e.note.version.id })) { await load(); changed(); } };
  const drop = async (e) => { stop(); if (await act({ op: 'learned_drop', project, entry: e.id })) { await load(); changed(); } };
  // One he said in a chat, that an agent passed on: his press has it checked, as far as it reaches already.
  const check = async (e) => { if (L.busy) return; if (await act({ op: 'rule', project, rule: e.agents.rule.id, level: e.agents.rule.level })) { await load(); changed(); } };
  // What cut0 found, made a rule of his: the entry goes on as that rule's.
  const RULE = 'Never cut inside a word.';
  async function makeRule(e) {
    if (L.busy) return;
    L.busy = true;
    if (!await act({ op: 'rule', project, text: RULE, level: 'work' })) return;
    const known = new Set(L.entries.map((x) => x.id));
    await load();
    const now = L.entries.find((x) => !known.has(x.id) && cutting(x));
    if (now && !L.entries.some((x) => x.id === e.id)) {
      L.told.add(now.id);
      L.order.set(now.id, L.order.get(e.id) ?? 0);
      if (L.kept.has(e.id)) L.kept.set(now.id, L.kept.get(e.id));
      L.entries = ordered(L.entries);
      L.at = now.id;
    }
    changed();
  }
  // A place in the film where the same may be true, asked for once an entry when he has told its two apart.
  function placeFor(e) {
    if (!L.places.has(e.id)) {
      L.places.set(e.id, null);
      const about = e.agents?.check?.measure;
      if (about) api.read(`/api/board/learned-find?${new URLSearchParams({ project, entry: e.id, about })}`).catch(() => null).then((r) => { L.places.set(e.id, r?.place ?? null); if (!L.ended && r?.place) changed(); });
    }
    return L.places.get(e.id);
  }
  function find() {
    const e = entry();
    const place = e && placeFor(e);
    if (!place) return;
    stop();
    Object.assign(L, { finding: { place, said: null }, side: 0, line: null });
    changed();
    play(0);
  }
  async function say(so) {
    const f = L.finding;
    if (!f || f.said !== null || L.busy) return;
    L.busy = true;
    stop();
    if (!await did(entry(), { did: 'found', right: so === f.place.so, version: f.place.version.id, shot: f.place.shot })) return;
    f.said = so;
    L.places.delete(entry().id);
    await load();
    changed();
  }
  function back() {
    stop();
    L.finding = null;
    changed();
  }
  function open(id) {
    if (id === L.at || !ids().includes(id)) return;
    stop();
    marks.stop();
    Object.assign(L, { at: id, side: 0, line: null, finding: null, called: false });
    changed();
  }
  function step(d) {
    const all = ids();
    open(all[clamp(all.indexOf(L.at) + d, 0, all.length - 1)]);
  }

  // ---------- drawn ----------

  const place = (el, x, y, w, high) => { Object.assign(el.style, { left: `${Math.round(x)}px`, top: `${Math.round(y)}px`, width: `${Math.round(w)}px`, ...(high == null ? {} : { height: `${Math.round(high)}px` }) }); return el; };

  function drawRow(box, w) {
    const ph = Math.round(((CARD.w - 2 * CARD.in) * 9) / 16);
    const high = CARD.strip + ph + CARD.in;
    const cards = L.entries.map((e) => {
      const s = sidesOf(e).find((x) => x.is === (e.right ? 'right' : 'wrong'));
      pieceFor(s);
      const url = L.stills.get(keyOf(s));
      return button({ class: `ln-card${e.id === L.at ? ' on' : ''}`, 'data-id': e.id, 'aria-pressed': String(e.id === L.at), style: { width: `${CARD.w}px`, height: `${high}px` }, onclick: () => open(e.id) },
        h('span', { class: 'ln-strip', text: nameOf(e) }), h('span', { class: 'ln-pic', style: { height: `${ph}px` } }, url ? h('img', { src: url, alt: '', draggable: 'false' }) : null));
    });
    const row = box.querySelector(':scope > .ln-row') ?? box.appendChild(h('div', { class: 'ln-row' }));
    fill(row, [...marks.cards(L.at, open, high), ...cards]);
    place(row, 0, 0, w, high);
    const on = row.querySelector('.ln-card.on');
    if (on && (on.offsetLeft < row.scrollLeft || on.offsetLeft + on.offsetWidth > row.scrollLeft + row.clientWidth)) row.scrollLeft = on.offsetLeft - 8;
    return high + BLOCK;
  }

  // One side: its strip, what plays, and the picture of its sound.
  function sideEl(i) {
    const video = h('video', { class: 'ln-video', playsinline: true, preload: 'auto' });
    const strip = h('span', { class: 'ln-strip' });
    const pic = h('span', { class: 'ln-pic' }, video);
    const press = button({ class: 'ln-play', onclick: () => { if (L.play?.i === i) { stop(); changed(); } else play(i); } }, strip, pic);
    const called = button({ class: 'ln-called', onclick: () => { L.called = !L.called; changed(); } });
    const sound = h('div', { class: 'ln-sound' }, h('canvas'), h('i', { class: 'ln-now' }), called);
    return { el: h('div', { class: 'ln-side' }, press, sound), video, strip, pic, press, sound, called };
  }
  const builtOf = (e) => `${e.id} ${L.finding ? keyOf(shownOf(e)[0]) : ''}`;
  function build(box, e) {
    const sides = shownOf(e).map((_, i) => sideEl(i));
    box.querySelector(':scope > .ln-open')?.remove();
    L.parts = { box: box.appendChild(h('div', { class: 'ln-open' })), sides };
    L.built = builtOf(e);
  }
  function drawOpen(box, top, w, high) {
    const e = entry();
    if (!e) return;
    if (L.built !== builtOf(e) || !box.contains(L.parts.box)) build(box, e);
    const { box: opened, sides } = L.parts;
    const two = shownOf(e);
    const phase = phaseOf(e);
    place(opened, 0, top, w, high);
    if (L.finding) { drawPlace(opened, sides[0], e, two[0], phase, w, high); return; }
    const ask = phase === 'ask';
    const heardHere = heardIn(e) && !ask;
    opened.dataset.phase = phase;
    const wide = ask || narrow(w) ? w : w - LESSONS - BLOCK;
    const cw = Math.floor((wide - PAIR.gap) / 2);
    const pw = cw - 2 * PAIR.in;
    const ph = Math.round((pw * 9) / 16);
    // Over the pair: the question, or what it is called and what it is.
    const called = L.called && heardHere ? two.map(soundOf).find((x) => x?.called)?.called : null;
    const said = ask ? h('p', { class: 'ln-question' }, `${heardIn(e) ? 'Listen to' : 'Watch'} both. Which one would you keep?`, earlier(e) ? h('span', { class: 'ln-small', text: `From ${e.from_film.title}` }) : null)
      : h('div', { class: 'ln-said' }, h('h2', { class: 'ln-name', text: (called ?? e).name }), (called ?? e).line ? h('p', { class: 'ln-line', text: (called ?? e).line }) : null);
    const answers = ask ? sides.map((_, i) => button({ class: 'ln-keep', 'data-side': i, onclick: () => keep(i) }, 'Keep this one')) : [lessons(e)];
    fill(opened, [said, ...sides.map((x) => x.el), ...answers, L.line ? h('p', { class: 'ln-fault', text: L.line }) : null], `${e.id} ${ask}`);
    const over = place(opened.querySelector('.ln-question, .ln-said'), 0, 0, wide);
    const from = over.offsetHeight + 12;
    const soundH = heardHere ? clamp(high - from - PAIR.strip - ph - 2 * PAIR.in - PAIR.words, PAIR.soundLeast, PAIR.soundMost) : 0;
    const ch = PAIR.strip + ph + PAIR.in + (heardHere ? PAIR.in + soundH + PAIR.words : 0);
    const last = list(e.you).filter(picked).at(-1);
    sides.forEach((x, i) => {
      const s = two[i];
      place(x.el, i * (cw + PAIR.gap), from, cw, ch);
      x.el.classList.toggle('on', i === L.side);
      const mine = L.kept.has(e.id) ? L.kept.get(e.id) === i : !!last && last.right === (s.is === 'right');
      const strip = ask ? [h('b', { text: String(i + 1) })]
        : [s.version ? h('b', { text: versionWords(s.version) }) : null, s.is === 'right' && e.wrong ? h('i', { class: 'ln-tick' }) : null, mine && two.length > 1 ? h('span', { class: 'ln-end', text: 'Your pick' }) : null];
      drawSide(x, i, e, s, { cw, ph, strip, soundH, says: ask ? `Play ${i + 1}` : `Play ${versionWords(s.version)}`, word: heardHere ? cutWord(e) : null });
    });
    for (const b of opened.querySelectorAll('.ln-keep')) place(b, Number(b.dataset.side) * (cw + PAIR.gap), from + ch + 12, 132, 32);
    const aside = opened.querySelector('.ln-lessons');
    if (aside && narrow(w)) { place(aside, 0, from + ch + 20, w); aside.style.maxHeight = 'none'; } else if (aside) { place(aside, w - LESSONS, -top, LESSONS); aside.style.maxHeight = `${high + top}px`; }
    const fault = opened.querySelector('.ln-fault');
    if (fault) place(fault, 0, from + ch + (ask ? 56 : 12), wide);
  }
  // One side in its card, at its width: the strip, what plays and, with soundH, the picture of its sound.
  function drawSide(x, i, e, s, { cw, ph, strip, soundH, says, word, asked = false }) {
    const pw = cw - 2 * PAIR.in;
    x.el.classList.toggle('plays', L.play?.i === i);
    place(x.press, 0, 0, cw, PAIR.strip + ph + PAIR.in);
    place(x.pic, PAIR.in, PAIR.strip, pw, ph);
    fill(x.strip, [...strip, h('i', { class: 'ln-go' })]);
    x.press.setAttribute('aria-label', says);
    const p = pieceFor(s);
    if (p?.url && x.video.dataset.url !== p.url) {
      x.video.dataset.url = p.url;
      x.video.addEventListener('loadedmetadata', () => { if (L.play?.video !== x.video) x.video.currentTime = restOf(e, s, p); }, { once: true });
      x.video.src = p.url;
      if (L.want?.i === i) { const { i: _, ...how } = L.want; queueMicrotask(() => { if (L.want?.i === i) play(i, how); }); }
    }
    x.sound.hidden = !soundH;
    if (!soundH) return;
    place(x.sound, PAIR.in, PAIR.strip + ph + PAIR.in, pw, soundH + PAIR.words);
    // What such a picture is called; a press says what it is, where the entry's own words stand.
    x.called.hidden = i > 0 || !!L.finding || !soundOf(s)?.called;
    x.called.textContent = soundOf(s)?.called?.name ?? '';
    x.called.classList.toggle('on', L.called);
    drawSound(x.sound, soundOf(s), { w: pw, h: soundH, from: s.from_s, to: s.to_s, at: s.at_s, both: shownOf(e).map(soundOf), gain: volumeOf(e, s), word, asked });
  }
  const besideWords = (b) => (b?.text ? (b.after ? `\u201c${bare(b.text)}\u201d starts after the cut.` : `\u201c${bare(b.text)}\u201d is over before the cut.`) : 'The cut goes through no word.');
  // A place in the film: what plays at the left, the question beside it; once he has said, what is so, and its sound.
  function drawPlace(opened, x, e, s, phase, w, high) {
    opened.dataset.phase = phase;
    const cw = narrow(w) ? w : Math.min(PLACE, Math.floor((w - BLOCK) / 2));
    const ph = Math.round(((cw - 2 * PAIR.in) * 9) / 16);
    const soundH = phase === 'found' ? clamp(high - PAIR.strip - ph - 2 * PAIR.in - PAIR.words, PAIR.soundLeast, PAIR.soundMost) : 0;
    const where = `Shot ${s.shot} of ${shortWords(e, s.version)}`;
    const said = phase === 'find'
      ? [h('p', { class: 'ln-question', text: 'Does this cut go through a word?' }), h('div', { class: 'ln-answers' }, button({ class: 'ln-keep', 'data-say': 'yes', onclick: () => say(true) }, 'Yes'), button({ class: 'ln-keep', 'data-say': 'no', onclick: () => say(false) }, 'No'))]
      : [h('p', { class: 'ln-question', text: s.so ? 'It does' : 'It does not' }), h('p', { class: 'ln-line', text: s.so ? `The cut goes through \u201c${s.word}\u201d.` : besideWords(s.beside) }), h('div', { class: 'ln-answers' }, button({ class: 'ln-keep', 'data-say': 'back', onclick: back }, 'Back'))];
    fill(opened, [x.el, h('div', { class: 'ln-beside' }, ...said, L.line ? h('p', { class: 'ln-fault', text: L.line }) : null)], `${e.id} ${phase}`);
    const ch = PAIR.strip + ph + PAIR.in + (soundH ? PAIR.in + soundH + PAIR.words : 0);
    place(x.el, 0, 0, cw, ch);
    drawSide(x, 0, e, s, { cw, ph, strip: [h('b', { text: where })], soundH, says: `Play ${where}`, word: null, asked: true });
    place(opened.querySelector('.ln-beside'), ...(narrow(w) ? [0, ch + 20, w] : [cw + BLOCK, 0, w - cw - BLOCK]));
  }
  // The word the wrong one cuts through, so that it can be shown whole in the other.
  function cutWord(e) {
    const far = (c) => Math.abs(c.at_s - e.wrong.at_s);
    const wrong = sidesOf(e).find((x) => x.is === 'wrong');
    return wrong ? list(soundOf(wrong)?.cuts).filter((c) => c.word).sort((a, b) => far(a) - far(b))[0]?.word.text ?? null : null;
  }

  // ---------- the two lessons ----------

  const row = (dt, ...dd) => h('div', {}, h('dt', { text: dt }), h('dd', {}, ...dd));
  const small = (text) => h('span', { class: 'ln-small', text });
  const DID = { asked: 'Asked', 'told-apart': 'You picked', found: 'Found', used: 'Used', 'used-later': 'You picked' };
  const whereWords = (e, y) => [y.where?.shot ? `Shot ${y.where.shot}` : null, y.where?.version ? shortWords(e, y.where.version) : null].filter(Boolean).join(' of ');
  function lessons(e) {
    const n = e.note;
    const said = n && row('Said', h('span', { class: 'ln-quote', text: n.words }),
      small([n.version ? `${n.guess ? 'Probably about ' : ''}${shortWords(e, n.version)}` : null, whenWords(n.at)].filter(Boolean).join(', ')),
      n.guess && n.version ? button({ class: 'ln-set', onclick: () => heard(e) }, `Yes, ${shortWords(e, n.version)}`) : null);
    // Which of the two it was, in what can be heard or seen of it; never whether it was the right one.
    const which = (y) => (cutting(e) ? (y.right === false ? 'the one with the cut' : 'the one without the cut') : y.right === false ? 'the one your note is about' : 'the one made after it');
    const what = (y) => (['told-apart', 'used-later'].includes(y.did) ? [shortWords(e, y.where?.version ?? (y.right === false ? e.wrong : e.right)?.version), which(y)].filter(Boolean).join(', ') : whereWords(e, y));
    const done = (y) => row(y.did === 'found' && y.right === false ? 'Looked at' : DID[y.did] ?? '', what(y) ? h('span', { text: what(y) }) : null, small([y.where?.film?.title, whenWords(y.at)].filter(Boolean).join(', ')));
    const next = placeFor(e);
    const a = e.agents && { ...e.agents, versions: list(e.agents.versions).map((v) => ({ ...v, label: shortWords(e, v) })), held_since: e.agents.held_since && { ...e.agents.held_since, label: shortWords(e, e.agents.held_since) } };
    const past = earlier(e) ? e.from_film.title : null;
    const broke = list(a?.broke).map((id) => a.versions.find((v) => v.id === id)).filter(Boolean);
    return h('aside', { class: 'ln-lessons' },
      !said && !list(e.you).length && !next ? null : h('section', { class: 'ln-lesson', 'data-who': 'you' }, h('h3', { text: 'You' }), h('dl', {}, said, ...list(e.you).map(done)),
        next ? h('div', { class: 'ln-acts' }, button({ class: 'ln-set', 'data-act': 'find', onclick: find }, `Look for it in ${shortWords(e, next.version)}`)) : null,
        e.kept ? h('div', { class: 'ln-acts' }, button({ class: 'ln-set', 'data-act': 'drop', onclick: () => drop(e) }, 'Remove')) : null),
      a ? h('section', { class: 'ln-lesson', 'data-who': 'agents' }, h('h3', { text: 'Your agents' }),
        // Its words, where they are not the entry's name already.
        a.rule?.text && bare(a.rule.text) !== bare(e.name) ? h('p', { class: 'ln-rule', text: a.rule.text }) : null,
        list(a.versions).length > 1 ? [past ? h('p', { class: 'ln-film', text: past }) : null, versionLine(a.versions, a.held_since, LESSONS - 32)] : null,
        // Where the file of a version does not say what would have to be known: once, for all of them.
        a.unsaid ? h('p', { class: 'ln-film ln-unsaid', text: a.unsaid }) : null,
        h('dl', {}, a.said > 1 ? row('You said it', h('span', { text: `At least ${a.said === 2 ? 'twice' : `${a.said} times`}` })) : null,
          // Before it is a rule nothing is broken or kept: it is where cut0 found it.
          broke.length ? row(e.found ? 'Found in' : 'Broken in', h('span', { text: and(broke.map(versionWords)) })) : null,
          a.held_since && !e.found ? row('Kept since', h('span', { text: versionWords(a.held_since) })) : null,
          ...partRows(a.versions),
          a.check || !a.rule ? null : row('Checked', h('span', { class: 'ln-pale', text: a.can_check ? `Not yet \u00b7 ${a.can_check}` : 'Not by cut0: it cannot measure this one' }))),
        a.can_check && a.rule ? h('div', { class: 'ln-acts' }, button({ class: 'ln-set', 'data-act': 'check', onclick: () => check(e) }, 'Add Check')) : null,
        e.found && cutting(e) ? h('div', { class: 'ln-acts' }, button({ class: 'ln-set', 'data-act': 'rule', onclick: () => makeRule(e) }, 'Make it a rule')) : null,
        hereLine(e, a, past)) : null);
  }
  // Those that kept it in what was read of them, where that is not all: each with how much, the newest first, and
  // how many there are besides. On the line they stand among the kept.
  const PARTS = 3;
  function partRows(versions) {
    const all = list(versions).filter((v) => v.read).reverse();
    const shown = all.length > PARTS ? all.slice(0, PARTS - 1) : all;
    return [...shown.map((v) => row(versionWords(v), h('span', { text: `Kept in ${v.read}` }))), all.length > shown.length ? row(`${all.length - shown.length} more`, h('span', { text: 'Kept, not read in full' })) : null];
  }
  // A rule of an earlier film: what this film's versions did with it, under that film's.
  function hereLine(e, a, past) {
    const all = past ? list(a.here?.versions).map((v) => ({ ...v, label: shortWords(e, v) })) : [];
    if (!all.length) return null;
    const broke = all.filter((v) => v.broke);
    const n = a.here.kept ?? 0;
    const words = broke.length ? `Broken in ${and(broke.map(versionWords))}` : !n ? null : n === all.length ? (n === 1 ? `Kept in ${versionWords(all[0])}` : `Kept in all ${n} versions`) : `Kept in ${n} ${n === 1 ? 'version' : 'versions'}`;
    // Of those that kept it together.
    const read = words && !broke.length && a.here.read ? `: ${a.here.read}` : '';
    return h('div', { class: 'ln-here' }, h('p', { class: 'ln-film', text: title ?? 'This film' }), words ? h('p', { text: `${words}${read}` }) : null, versionLine(all.map((v) => ({ ...v, when: 'after' })), null, LESSONS - 32, { goes_on: true }));
  }
  // The versions his agents made, one line through them in the order they were made: pale until his note, then
  // the film's colour; broken where the version broke the rule.
  const svg = (tag, props, text) => { const x = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const [k, v] of Object.entries(props)) x.setAttribute(k, v); if (text != null) x.textContent = text; return x; };
  const GAP = 5;
  const MOST = 12;
  // Names that fit, each under its version and none on another: first those that broke it, then the one since
  // which it is kept, then the last, then the rest. The first and the last begin and end with the line.
  let pen = null;
  function namesOf(all, held, at, w) {
    pen ??= document.createElement('canvas').getContext('2d');
    pen.font = `11px ${getComputedStyle(L.el).fontFamily}`;
    const taken = [];
    const rank = (v, i) => (v.broke ? 0 : v.id === held ? 1 : i === all.length - 1 ? 2 : i === 0 ? 3 : 4);
    return all.map((v, i) => ({ v, i })).sort((a, b) => rank(a.v, a.i) - rank(b.v, b.i) || a.i - b.i).flatMap(({ v, i }) => {
      const wide = pen.measureText(lineWords(v)).width;
      const left = Math.min(w - wide, Math.max(0, at(i) - wide / 2));
      if (taken.some(([a, b]) => left < b + 4 && left + wide > a - 4)) return [];
      taken.push([left, left + wide]);
      return [{ v, x: left }];
    });
  }
  // goes_on: the rule was there before the first of them, so the line is too.
  function versionLine(versions, held, w, { goes_on = false } = {}) {
    const all = versions.slice(-MOST);
    const broke = versions.filter((v) => v.broke);
    const at = (i) => Math.round(8 + (goes_on ? ((i + 1) * (w - 16)) / all.length : (i * (w - 16)) / (all.length - 1)));
    const el = svg('svg', { class: 'ln-versions', width: w, height: 40, viewBox: `0 0 ${w} 40`, role: 'img', 'aria-label': `${broke.length ? `Broken in ${and(broke.map(versionWords))}` : 'Never broken'}${held ? `, kept since ${versionWords(held)}` : ''}` });
    all.forEach((v, i) => {
      const was = all[i - 1];
      if (was || goes_on) el.append(svg('path', { d: `M${was ? at(i - 1) + (was.broke ? GAP : 0) : 0} 12H${at(i) - (v.broke ? GAP : 0)}`, class: v.unsaid ? 'before' : `${v.when === 'after' ? 'since' : 'before'}${v.broke == null ? ' unknown' : ''}` }));
      if (v.broke) el.append(svg('path', { d: `M${at(i) - 3} 18L${at(i) + 3} 6`, class: 'broke' }));
      if (v.read) { const spot = svg('rect', { x: at(i) - 6, y: 2, width: 12, height: 20, fill: 'none', 'pointer-events': 'all' }); spot.append(svg('title', {}, `${versionWords(v)}: kept in ${v.read}`)); el.append(spot); }
    });
    for (const { v, x } of namesOf(all, held?.id, at, w)) el.append(svg('text', { x, y: 34, class: v.broke ? 'broke' : '' }, lineWords(v)));
    return el;
  }

  // ---------- the page's side ----------

  function draw(el, x, y, w, high) {
    if (!L.el) { sheet('learned'); sheet('marks'); }
    L.el = el;
    // Where it scrolls, room at its edges for the corner marks.
    const edge = narrow(w) ? 8 : 0;
    el.classList.toggle('narrow', !!edge);
    place(el, x - edge, y - edge, w + 2 * edge, high + edge);
    // Nothing yet, while the versions are still listened to: that, and no "nothing".
    const still = el.querySelector(':scope > .ln-looking');
    if (!ids().length) { if (!still) el.replaceChildren(h('p', { class: 'ln-looking', role: 'status', text: 'Listening for a cut inside a word' })); return; }
    still?.remove();
    if (onMarks()) {
      el.querySelector(':scope > .ln-open')?.remove();
      Object.assign(L, { built: null, parts: null });
      const top = drawRow(el, w);
      marks.draw(el, L.at, top, w, high - top);
      return;
    }
    marks.hide();
    // The two lessons stand from the top, the row beside them.
    const top = drawRow(el, entry() && phaseOf(entry()) === 'told' && !narrow(w) ? w - LESSONS - BLOCK : w);
    drawOpen(el, top, w, high - top);
  }
  // Another part of Techniques is open: nothing of this one plays or stands.
  function hide() {
    L.show?.();
    stop();
    marks.hide();
    Object.assign(L, { built: null, parts: null });
    if (L.el?.firstChild) L.el.replaceChildren();
  }
  function commands() {
    if (onMarks()) return [marks.opened() ? marks.steps() && { id: 'step', keys: ['←', '→'], label: 'Moments' } : ids().length > 1 && { id: 'step', keys: ['←', '→'], label: 'Learned' }, { id: 'play', keys: ['Space'], label: marks.plays() ? 'Stop' : 'Play' }];
    const e = entry();
    if (!e) return [];
    const [a, b] = sidesOf(e);
    const phase = phaseOf(e);
    if (phase === 'find') return [{ id: 'play', keys: ['Space'], label: L.play ? 'Stop' : 'Play' }, { id: 'one', keys: ['1'], label: 'Yes' }, { id: 'two', keys: ['2'], label: 'No' }, { id: 'out', keys: ['Esc'], label: 'Back' }];
    if (phase === 'found') return [{ id: 'play', keys: ['Space'], label: L.play ? 'Stop' : 'Play' }, { id: 'out', keys: ['Esc'], label: 'Back' }];
    if (phase === 'ask') return [{ id: 'one', keys: ['1'], label: 'Play' }, { id: 'two', keys: ['2'], label: 'Play' }, { id: 'keep', keys: ['Return'], label: `Keep ${L.side + 1}` }];
    const pair = b ? [{ id: 'one', keys: ['1'], label: shortWords(e, a.version) }, { id: 'two', keys: ['2'], label: shortWords(e, b.version) }] : [{ id: 'play', keys: ['Space'], label: L.play ? 'Stop' : 'Play' }];
    return [ids().length > 1 && { id: 'step', keys: ['←', '→'], label: 'Learned' }, ...pair];
  }
  function command(id) {
    if (onMarks()) { if (id === 'step') (marks.opened() ? marks : { step }).step(1); else if (id === 'play') marks.space(L.at); return; }
    const finding = L.finding?.said === null;
    if (id === 'out') back();
    else if (id === 'one' || id === 'two') { if (finding) say(id === 'one'); else play(id === 'one' ? 0 : 1); }
    else if (id === 'keep') keep(L.side);
    else if (id === 'step') step(1);
    else if (id === 'play' && L.play) { stop(); changed(); } else if (id === 'play') play(phaseOf(entry()) === 'ask' ? 0 : L.side, { then: true });
  }
  // True where the key was for this page.
  const KEYS = { 1: 'one', 2: 'two', ' ': 'play', Enter: 'keep', ArrowRight: 'step' };
  function key(k) {
    if (onMarks() && !['ArrowLeft', 'ArrowRight', ' '].includes(k)) return false;
    if (!onMarks() && !entry()) return false;
    if (k === 'Escape' && L.finding) back();
    else if (k === 'Escape' && L.play) command('play');
    else if (k === 'ArrowLeft') (onMarks() && marks.opened() ? marks : { step }).step(-1);
    else if (KEYS[k]) command(KEYS[k]);
    else return false;
    return true;
  }
  return {
    load, draw, hide, stop, commands, command, key, open,
    count: () => ids().length, there: () => !!ids().length || !!L.looking, gone: () => !!L.entries && !ids().length && !L.looking, plays: () => !!L.play || !!L.finding || marks.plays() || (onMarks() && marks.opened()), back: () => (L.finding ? back() : onMarks() && marks.opened() ? marks.back() : (marks.stop(), stop())),
    // A key while the moment plays by itself ends that and is used up (techniques.js).
    ends() { if (!L.show) return false; L.show({}); return true; },
    end() { L.show?.(); stop(); marks.end(); L.ended = true; clearTimeout(L.timer); },
  };
}
