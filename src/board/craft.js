// One technique at its place in the cut, in the panel beside the film (cut-story.js): their own shot plays, with it and
// without it on one switch, and beside it one sentence: what it is and what it is for, and while it plays without it, what
// is lost there. Under it what was measured at the place and why its agent put it there. How it is done, and where else in
// their film it could work, each open on a press, one at a time. What they have met is not explained again: what was
// measured there stands in the sentence's place.
//
// The two clips are made while the film plays the place (/api/board/craft/pair), and lie over the player's picture, one
// seen and heard and the other silent under it, so that the switch changes nothing but the one thing. The film's own
// video stands still under them; as soon as it is played again it is the film's.
import { h } from './view.js';
import { icon, sign } from './icons.js';
import { receiverOf } from './kept.js';
import { sheet } from './live.js';
import { nameNow } from './one-place.js';
import { FIELD } from './place-words.js';
import { UNTITLED } from './chat-words.js';

// So many places of it as pictures beside the one in hand; the strip has them all.
const PLACES = 6;
// It was met when its sentence has stood there this long, and compared when it was heard without this long.
const MET_MS = 2500;
// The one that is not seen is kept this near to the other, in seconds.
const NEAR_S = 0.08;
// So much of a reason stands there; the rest of it on a press.
const REASON = 160;
const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

// Where in one of the two a moment of the other is: the same before what differs and after it; inside it, no further than
// its end.
export function sameMoment(t, to, { from, with_to: a, without_to: b }) {
  const [mine, other] = to === 'without' ? [a, b] : [b, a];
  if (t <= from) return t;
  return t >= mine ? t + other - mine : Math.min(t, Math.max(from, other));
}

// player: the film's player, in which its picture and its controls are; moved: the film is at this moment now, and stays
// there; playFrom: plays the film from one time to another; picture: a shot's picture by its number; changed: what stands
// in the panel is another thing now. Footage has no player (techniques.js): it puts `stage` and `both` over its large
// picture itself, the clips are made once one of the two is pressed, and starts says that they are about to play.
export function createCraft({ api, player = null, moved = () => {}, playFrom = () => {}, picture, changed, starts = () => {} }) {
  sheet('craft');
  const video = player?.querySelector('video') ?? h('video');
  let at = null; // the place in hand
  let on = null; // the clips over the picture: { videos, side, marks }
  const same = (x) => at === x;

  // ---------- over the picture ----------

  const stage = h('div', { class: 'craft-stage', hidden: '', onclick: (ev) => { ev.stopPropagation(); toggle(); } });
  const playing = h('button', { class: 'cut-control craft-play', type: 'button', onclick: (ev) => { ev.stopPropagation(); toggle(); } });
  const side = (id, text) => h('button', { class: 'craft-side', type: 'button', 'data-side': id, 'data-name': text, text, onclick: (ev) => { ev.stopPropagation(); go(id); } });
  const both = h('div', { class: 'cut-glass craft-switch', role: 'group', hidden: '' }, side('with', 'With'), side('without', 'Without'));
  player?.querySelector('.cut-picture').append(stage);
  player?.querySelector('.cut-controls')?.append(both);
  const active = () => on?.videos[on.side] ?? null;
  const hidden = () => (on?.marks ? on.videos[on.side === 'with' ? 'without' : 'with'] : null);

  // Loud and fast as the film is set.
  function set() {
    if (!on) return;
    for (const v of Object.values(on.videos)) { v.volume = video.volume; v.playbackRate = v.defaultPlaybackRate = video.playbackRate; v.muted = video.muted || v !== active(); }
  }
  function draw() {
    both.hidden = !at?.facts?.without || at.page === 'next';
    for (const b of both.children) {
      b.setAttribute('aria-pressed', String(b.dataset.side === (on?.side ?? at?.wants ?? 'with')));
      b.setAttribute('aria-label', `${b.dataset.side === 'with' ? 'With' : 'Without'} the ${at?.t.label ?? ''}`);
      b.toggleAttribute('aria-busy', b.dataset.side === at?.wants);
    }
    player?.classList.toggle('crafting', !!on);
    // Their own play stands there while they do, in the place of the film's.
    if (!on) playing.remove(); else if (player && !playing.isConnected) player.querySelector('[data-control="play"]')?.after(playing);
    stage.hidden = !on;
    if (on) { const p = active().paused; sign(playing, p ? 'play' : 'pause', p ? 'Play' : 'Pause', 'Space'); }
  }
  function show(urls, { marks = null, side: first = 'with', t = 0 } = {}) {
    video.pause();
    const videos = Object.fromEntries(Object.entries(urls).map(([k, src]) => [k, h('video', { src, playsinline: '', preload: 'auto' })]));
    on = { videos, marks, side: first };
    for (const v of Object.values(videos)) {
      for (const e of ['play', 'pause', 'ended']) v.addEventListener(e, () => { if (on?.videos !== videos || v !== active()) return; draw(); changed(); if (e === 'play') run(videos); });
      v.addEventListener('loadedmetadata', () => { if (on?.videos === videos && v === active() && !player) changed(); });
      v.addEventListener('timeupdate', () => { if (on?.videos === videos && v === active()) { follow(); tell(); } });
    }
    stage.replaceChildren(...Object.values(videos));
    if (t) for (const [k, v] of Object.entries(videos)) v.currentTime = k === 'without' ? sameMoment(t, 'without', marks) : t;
    set();
    see();
    play();
  }
  const see = () => { for (const [k, v] of Object.entries(on.videos)) v.classList.toggle('seen', k === on.side); draw(); };
  function play() {
    if (active().ended || active().currentTime >= active().duration - 0.05) for (const v of Object.values(on.videos)) v.currentTime = 0;
    for (const v of Object.values(on.videos)) v.play().catch(() => {});
  }
  const pause = () => { for (const v of Object.values(on.videos)) v.pause(); };
  function toggle() { if (active().paused) play(); else pause(); }
  // The silent one goes along under the other, and waits where that one has more to show.
  function follow() {
    const other = hidden();
    if (!other || active().ended) return;
    const want = sameMoment(active().currentTime, on.side === 'with' ? 'without' : 'with', on.marks);
    if (Math.abs(other.currentTime - want) > NEAR_S) other.currentTime = want;
    if (active().paused !== other.paused) { if (active().paused) other.pause(); else other.play().catch(() => {}); }
  }
  // The moment of the film they are at, for the line on the strip and the clock.
  const moment = () => (on?.marks ? at.pair.start_s + (on.side === 'with' ? active().currentTime : sameMoment(active().currentTime, 'with', on.marks)) : null);
  function tell() { const t = moment(); if (t !== null) moved(t, false); }
  const run = (videos) => requestAnimationFrame(() => { if (on?.videos !== videos || active().paused) return; tell(); run(videos); });
  function drop() {
    if (!on) return;
    for (const v of Object.values(on.videos)) { v.pause(); v.removeAttribute('src'); v.load(); }
    on = null;
    stage.replaceChildren();
    draw();
  }
  // The film is played, or gone along in: it is the film again.
  video.addEventListener('play', () => { if (at) at.wants = null; if (on) { drop(); changed(); } else if (at) draw(); });
  video.addEventListener('volumechange', set);
  video.addEventListener('ratechange', set);

  // To the other side, at the same moment; from the film into the clips where it is, or from their start.
  async function go(to) {
    const mine = at;
    if (on?.marks) {
      const over = active().ended || active().currentTime >= active().duration - 0.05;
      if (to !== on.side) {
        if (over) for (const v of Object.values(on.videos)) v.currentTime = 0; else follow();
        on.side = to;
        set();
        see();
      }
      if (over) play();
    } else if (to === 'with' && player && !mine.pair) return;
    else {
      mine.wants = to;
      draw();
      const pair = await (mine.asked ??= made(mine));
      if (!same(mine) || mine.wants !== to || !pair?.id) { if (same(mine) && !pair?.id) mine.wants = null; return draw(); }
      mine.wants = null;
      starts();
      const t = video.currentTime - pair.start_s;
      show({ with: pair.with, without: pair.without }, { marks: pair.marks, side: to, t: !video.paused && t > 0 && t < pair.marks.with_to ? t : 0 });
    }
    if (to === 'without' && !mine.compared) {
      mine.compared = true;
      setTimeout(() => { if (same(mine)) note(mine, 'compared'); }, MET_MS);
    }
    changed();
  }

  // ---------- what is read ----------

  const about = (x) => ({ project: x.project, name: x.cut, technique: x.t.id, shot: x.p.shot });
  const note = (x, did) => { if (did === 'named') x.t.named = true; else x.t.known = true; if (did === 'compared') x.t.compared = true; api.post('/api/board/craft', { project: x.project, technique: x.t.id, did }).catch(() => {}); };

  // The two clips, made now where they are not there; what could not be made is not offered.
  const made = (x) => api.post('/api/board/craft/pair', about(x)).then((pair) => { if (same(x)) { x.pair = pair; if (pair?.none) { x.facts = { ...x.facts, without: null, none: pair.none }; changed(); } draw(); } return pair; }, () => { if (same(x)) { x.facts = { ...x.facts, without: null }; draw(); changed(); } return null; });
  const place = (x) => ({ facts: null, pair: null, wants: null, compared: false, next: null, movie: null, hand: 0, asked: null, tried: new Map(), page: null, ...x });
  // What was read of it, and where else it could be tried.
  function told(mine, facts, q) {
    mine.facts = facts;
    if (facts.without && player) mine.asked = made(mine);
    if (facts.next) api.read(`/api/board/craft/next?${q}`).then((r) => { if (same(mine)) { mine.next = r.next; mine.movie = r.movie; changed(); } }, () => {});
    draw();
    changed();
  }
  // Its sentence was read when it has stood there for a while.
  const reads = (mine) => { if (mine.first) setTimeout(() => { if (same(mine) && !document.hidden) note(mine, 'met'); }, MET_MS); };

  // One by its name and a stretch of a clip, as Footage has them; line: what was measured of it there. Nothing plays yet.
  async function stand({ key, project, id, label, line, clip, from_s, to_s }) {
    if (at?.key === key) return;
    drop();
    const mine = at = place({ key, project, k: 0, t: { id, label, places: [] } });
    draw();
    const q = new URLSearchParams({ project, technique: id });
    const facts = await api.read(`/api/board/craft?${q}${clip ? `&${new URLSearchParams({ clip, in: from_s, out: to_s })}` : ''}`).catch(() => null);
    if (!same(mine)) return;
    mine.none = !facts;
    if (!facts) return changed();
    if (!facts.here.measured.length && line) facts.here.measured = [line];
    Object.assign(mine, { cut: facts.cut, p: { shot: facts.shot }, first: !facts.known });
    Object.assign(mine.t, { what: facts.what, known: facts.known, compared: facts.compared });
    told(mine, facts, q);
    reads(mine);
  }

  // story: as it was read (film-story.mjs); t: the technique; k: which of its places.
  function open(story, t, k) {
    const p = t.places[k];
    if (at && at.t.id === t.id && at.k === k && at.cut === story.name) { drop(); return playFrom(p.from_s, p.to_s); }
    drop();
    const again = at?.t.id === t.id && at.cut === story.name;
    const page = again && at.page === 'how' ? 'how' : null;
    const mine = at = place({ project: story.project, cut: story.name, t, k, p, first: !t.known, page });
    playFrom(p.from_s, p.to_s);
    draw();
    const q = new URLSearchParams(about(mine));
    api.read(`/api/board/craft?${q}`).then((facts) => { if (same(mine)) told(mine, facts, q); }, () => {});
    reads(mine);
  }
  function close() { if (!at) return; const t = moment(); at = null; drop(); draw(); if (t !== null) moved(t, true); }

  // ---------- in the panel ----------

  const turn = (page) => { at.page = at.page === page ? null : page; draw(); if (at.page === 'next') hand(0); else { if (on && !on.marks) drop(); changed(); } };
  // One of the places it could be tried at plays: of the cut in the film itself, another clip over it.
  function hand(i) {
    at.hand = i;
    const x = at.next[i];
    if (x.clip) show({ with: `${x.url}#t=${x.in_s},${x.out_s}` }); else if (!player && at.movie) show({ with: `${at.movie}#t=${x.from_s},${x.to_s}` }); else { drop(); playFrom(x.from_s, x.to_s); }
    changed();
  }
  // Who hears it: the one chat there is by its name, any of them where there are more, the next that comes where none is.
  async function waits(project) {
    const lanes = (await api.read('/api/board/lanes').catch(() => null))?.lanes ?? [];
    const { kind, lane } = receiverOf({ lanes, project });
    return FIELD.waits(kind === 'none' ? null : (lane && nameNow(lane)) || UNTITLED);
  }
  async function tryIt(i) {
    const mine = at;
    const x = mine.next[i];
    if (mine.asks) return;
    mine.asks = true;
    mine.wrong = null;
    try {
      await api.act([{ op: 'precedent', project: mine.project, kind: 'note', scope: 'item', text: x.text, origin: x.origin }]);
      mine.tried.set(i, await waits(mine.project));
      mine.t.known = true;
    } catch (e) { mine.wrong = e?.line ?? 'Nothing was sent.'; }
    mine.asks = false;
    if (same(mine)) changed();
  }

  // One sentence, in one place: what it is, or what was measured there where they know that, and what is lost without it.
  const bare = () => !!on?.marks && on.side === 'without';
  function sentence() {
    const { t, facts, first } = at;
    const is = bare() ? 1 : 0;
    return h('div', { class: 'story-is' }, ...[first ? t.what : facts ? facts.here.measured.join(' ') || t.what : '\u00a0', facts?.without].map((text, i) => (text ? h('p', { class: i === is ? 'on' : null, 'aria-hidden': String(i !== is), text }) : null)));
  }
  // Why it works there: what was measured, where the sentence does not say it, and the reason of the agent that cut it, in
  // its own words. While it plays without it, none of that is true of what is heard and seen, and its place stays empty.
  function here() {
    const { facts, first } = at;
    if (!facts) return null;
    const measured = first ? facts.here.measured.join(' ') : null;
    const said = facts.here.said;
    return measured || said || facts.line || facts.none ? h('div', { class: `craft-here${bare() ? ' bare' : ''}` },
      facts.line ? h('p', { text: facts.line }) : null,
      measured ? h('p', { text: measured }) : null,
      said ? h('button', { class: 'craft-said', type: 'button', onclick: () => { at.whole = !at.whole; changed(); } }, `\u201c${at.whole || said.length <= REASON + 20 ? said : `${said.slice(0, REASON).replace(/[\s,;:.]+\S*$/, '')}\u2026`}\u201d `, h('span', { class: 'craft-by', text: 'your agent' }), said.length <= REASON + 20 ? null : h('span', { class: 'craft-all', text: at.whole ? 'Less' : 'More' })) : null,
      facts.none ? h('p', { class: 'craft-none', text: facts.none }) : null) : null;
  }
  const shotAt = (s) => at.t.shots?.find((x) => s >= x.in_s - 1e-3 && s < x.out_s)?.index ?? null;
  const still = (label, img, i, is, run) => h('button', { class: `story-place${is ? ' on' : ''}`, type: 'button', 'data-place': i, 'aria-label': label, onclick: run }, h('span', { class: 'cut-still' }, img));
  function next() {
    const x = at.next[at.hand];
    return h('div', { class: 'craft-next' },
      at.next.length > 1 ? h('div', { class: 'story-places' }, ...at.next.map((n, i) => still(n.clip ? n.why : clock(n.at_s), n.clip ? h('img', { src: n.picture, alt: '' }) : picture(n.shot ?? shotAt(n.at_s), `craft next ${i}`, n), i, i === at.hand, () => hand(i)))) : null,
      h('p', { class: 'craft-why', text: x.why }),
      at.tried.has(at.hand) ? h('p', { class: 'craft-asked', role: 'status', text: `${at.tried.get(at.hand)}. The new version comes under Versions, the film stays as it is.` }) : h('button', { class: 'craft-try', type: 'button', 'data-act': 'try', text: 'Make a version', onclick: () => tryIt(at.hand) }),
      at.wrong ? h('p', { class: 'cut-wrong', text: at.wrong }) : null);
  }
  const how = () => h('div', { class: 'craft-how' },
    at.first || !at.facts.here.measured.length ? null : h('p', { text: at.t.what }),
    h('ol', {}, ...at.facts.steps.map((s) => h('li', { text: s }))));
  function others() {
    const { places } = at.t;
    if (places.length < 2) return null;
    const from = Math.max(0, Math.min(at.k - 2, places.length - PLACES));
    return h('div', { class: 'story-places' }, ...places.slice(from, from + PLACES).map((p, i) => still(`${at.t.label} at ${clock(p.at_s)}`, picture(p.shot, `place ${p.shot}`), from + i, from + i === at.k, () => at.go(from + i))));
  }
  const act = (page, text) => h('button', { class: 'craft-more', type: 'button', 'data-act': page, 'aria-expanded': String(at.page === page), text, onclick: () => turn(page) });
  const acts = () => (at.facts ? h('div', { class: 'craft-acts' }, act('how', 'How to do it'), at.next?.length ? act('next', 'Where to try it') : null) : null);
  // back: leaves it; to(k): goes to another place of it.
  function body({ back, to }) {
    at.go = to;
    const { t, facts, page } = at;
    return h('div', { class: 'story-technique', 'data-technique': t.id },
      h('button', { class: 'cut-name story-back', type: 'button', 'data-act': 'story', onclick: back }, icon('back'), h('span', { text: t.label })),
      sentence(),
      acts(),
      page === 'how' && facts ? how() : page === 'next' ? next() : [here(), others()]);
  }
  // The same without a way back, for Footage: null where cut0 has no words of it.
  const words = () => (at?.facts ? [sentence(), acts(), at.page === 'how' ? how() : at.page === 'next' ? next() : here()].filter(Boolean) : null);

  return {
    open, close, body, stand, words, stage, both, stop: () => { if (at) at.wants = null; drop(); draw(); },
    get on() { return !!on; },
    // The shape of what plays, once it is known.
    get shape() { const v = active(); return v?.videoWidth > 0 ? v.videoWidth / v.videoHeight : null; },
    // One step back: what plays stops, then what is open closes. Whether there was one.
    back() { if (!on && !at?.page) return false; if (!on || at.page === 'next') at.page = null; drop(); at.wants = null; draw(); changed(); return true; },
    // It was asked for and is not there: the page says what it did before.
    get none() { return !at || at.none === true; },
    get page() { return at?.page ?? null; },
    // Its sentence stood before them somewhere else than here: it is met.
    met(story, t) { if (!t.known) note({ project: story.project, t }, 'met'); },
    // Its name alone came up on the picture: it does not come up on this film again.
    named(story, t) { if (!t.known && !t.named) note({ project: story.project, t }, 'named'); },
    // Space and a press on the picture are the clips' while they are there.
    plays() { if (!on) return false; toggle(); return true; },
    get runs() { return !!on && !active().paused; },
  };
}
