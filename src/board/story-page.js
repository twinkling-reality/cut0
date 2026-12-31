// Story: where the person and their agent work out how the film is told, before and after there is a cut. It is there to
// see what another order does, to change it, and to learn from it in passing.
//
//   the stories     side by side on top, each its name and what it does; what the person changes is one of its own beside
//                   the one it was changed from, and at their end one can be begun from nothing
//   the line        the one in hand, as a line through its pictures (story-path.js), and over it what it costs, and what
//                   it does with a shot they keep or turned down
//   all of it       below at the left, everything that happened, a row a day (story-days.js): what is in the story full,
//                   the rest pale; or the clips of one happening; or, while the story plays, the picture (story-play.js)
//   the one in hand below at the right: it plays; why it stands here, the technique, what could stand here instead, and
//                   the field that tells the agent about this place
//   the commands    bottom right
//
// A picture is taken into the story, out of it and to another place by dragging, by a button or by a key; higher or lower
// it says how well things go there. What is done stands there at once and is sent after; what cut0 refuses is taken back
// and said. Two things play one after the other so that a person hears what an order does: a place as they changed it and
// as the agent had it, and a technique with what sets it up and without. What happens and who is in it is put right where
// it stands. The phone has the same, one under another. What happened is kept by /api/board/story/happenings, the stories
// by /api/board/story/stories, what they have met of a technique by /api/board/craft/before.
import { h, fill, sawBy, toLines } from './view.js';
import { frameOf, frameBar, frameLine, filmTitle, viewsRow } from './frame.js';
import { sheet, lost } from './live.js';
import { waiting } from './waiting.js';
import { stillsKeeper, clipAsk } from './grid.js';
import { icon } from './icons.js';
import { calmNow } from './motion.js';
import { createPath, doesAt, feelsOf, placeAt, wideOf } from './story-path.js';
import { createDays, byDay, dayWords } from './story-days.js';
import { createPlayer } from './story-play.js';
import { against, bothAt, changed, cutOtherwise, otherwise, feltIn, happeningOf, keyed, laterOf, partnerOf, finder, inShort, madeOf, saidOfOrder, takeOf, takeOfClip, withAndWithout } from './story-moves.js';
import { cutName } from './cut-versions.js';
import { createLinkRows, linkRows } from './link-rows.js';

let P = null;
export const storyOpen = () => !!P;
export function closeStory() {
  const me = P;
  if (!me) return;
  P = null;
  me.wait.done();
  me.path.stop();
  me.player.end();
  me.pictures.stop();
  me.links.end();
  clearTimeout(me.rest);
  clearTimeout(me.soon);
  clearTimeout(me.met);
  clearTimeout(me.expireTimer);
  for (const t of me.fresh.values()) clearTimeout(t);
  removeEventListener('resize', draw);
  removeEventListener('keydown', onKey, true);
  me.el.remove();
  me.closed();
}
// Something changed in cut0 (app.js, from the live stream): read again, once it is quiet.
export function storyChanged() {
  const me = P;
  if (!me) return;
  clearTimeout(me.soon);
  me.soon = setTimeout(() => { if (P === me) { me.links.forget(); read(); } }, 250);
}

const PHONE = 720;
const small = () => innerWidth <= PHONE;
const REST_MS = 220;
// So long a title that has just been written stands on its picture; and a technique was met when it has been in hand so long.
const FRESH_MS = 7000;
const MET_MS = 2500;
const arr = (x) => (Array.isArray(x) ? x : []);
const quiet = (ev) => ev.preventDefault();

// `connect` opens where a chat is connected, `film` the Film page, `front` says whether nothing lies over the page.
export async function openStory({ api, project, title, connect = () => {}, film = () => {}, front = () => true, closed = () => {} }) {
  closeStory();
  const me = P = {
    api, project, title, connect, film, front, closed,
    happenings: [], byId: new Map(), stories: [], working: null, there: null, ready: false, wrong: null,
    kept: new Map(), down: new Map(), // the shots they keep and turned down, by their happening
    looks: new Set(), fresh: new Map(), // what an agent looks at now, and what has just got its title
    techniques: new Map(), // what is remembered of each
    story: null, // the one in hand, by its id
    hand: null, // the happening in hand
    place: null, // which place of the story it is taken at (keyed), where it stands there more than once
    last: null, // the one last in hand that is in the story: what is put in comes after it
    find: '', fits: null,
    clips: null, clip: null, // whose clips are open, and which of them is in hand
    begins: false, // each happening pressed goes to the end of a story of their own; with no story in hand yet, of a new one
    naming: null, // the person who gets a name
    over: null, // the one under the pointer among all of them
    plays: null, // { kind: 'story' | 'one' | 'sides', list, sides } while the picture is there
    drag: null, waits: 0, did: 0, refused: null, line: Promise.resolve(), drafts: new Map(), sending: false, asked: null,
    rest: 0, soon: 0, met: 0,
    reads: null, // the answer of an agent that is read whole
  };
  me.links = createLinkRows({ api, project, changed: () => { if (P === me) drawSide(); } });
  me.pictures = stillsKeeper(api, () => drawSoon());
  me.posters = new Map();
  me.top = h('div', {});
  me.names = h('div', { class: 'sp-stories', role: 'group', 'aria-label': 'Stories' });
  me.own = h('button', { class: 'sp-act sp-own', type: 'button', 'data-act': 'begin', text: 'Start Story', onmousedown: quiet, onclick: () => startOwn() });
  me.head = h('div', { class: 'sp-head' });
  me.path = createPath({ picture: (id, el, w, hh) => put(el, me.byId.get(happeningOf(id)), `line:${id}`, takeHere(id)), press: (id) => pressed(id), grab, from: comesFrom, mark: markOf, write: (id, job) => changeAt(id, { do: 'set', job }), word: (id) => doesHere(id)?.word ?? null });
  me.card = h('section', { class: 'sp-card', 'aria-label': 'Story' }, me.head, me.path.el, h('div', { class: 'sp-empty' }));
  me.days = createDays({ picture: (key, el, w, hh, x) => put(el, x.clips ? x : { best: takeOfClip(x), clips: [x] }, x.clips ? `day:${key}` : `clip:${key}`), press: (id) => pressed(id, true), grab, over: (id) => { if (me.over === id) return; me.over = id; drawPoolHead(); } });
  me.poolHead = h('div', { class: 'sp-pool-head' });
  me.search = h('input', { class: 'field in-row sp-find', type: 'text', placeholder: 'Search', 'aria-label': 'Search what happened', spellcheck: 'false', autocomplete: 'off', enterkeyhint: 'search', oninput: () => { me.find = me.search.value; look(); } });
  me.pool = h('section', { class: 'sp-pool', 'aria-label': 'Everything that happened' }, me.poolHead, me.days.el);
  me.player = createPlayer({ at: playedTo, turned: playTurned, ended: () => { if (P === me && me.plays) stopPlay(); } });
  me.video = h('video', { class: 'sp-video front', playsinline: '', muted: '', loop: false, preload: 'auto', 'aria-hidden': 'true', tabindex: '-1' });
  me.video.muted = true;
  me.shows = h('button', { class: 'sp-shows', type: 'button', onclick: () => play() }, h('span', { class: 'sp-pic' }), me.video, h('span', { class: 'cut-glass picture-play', 'aria-hidden': 'true' }, icon('play')));
  // These stay the same elements through every drawing: a clip that plays goes on, and so does a press.
  me.others = new Map();
  me.instead = h('div', { class: 'sp-instead' });
  me.left = h('div', { class: 'sp-left' });
  me.right = h('div', { class: 'sp-text' });
  me.body = h('div', { class: 'sp-body' }, me.left, me.right);
  me.side = h('aside', { class: 'sp-side', 'aria-label': 'The one in hand' });
  me.keys = h('div', {});
  me.said = h('p', { class: 'sp-said', role: 'status' });
  me.el = h('section', { class: 'cut sp', 'aria-label': 'Story' }, me.top, h('div', { class: 'sp-page' }, me.names, me.own, me.card, me.pool, me.side), me.said, me.keys);
  me.wait = waiting(me.el, waitPlaces);
  // Asked for while the page's looks are still on their way.
  const asked = askAll(me);
  await Promise.all([sheet('cut'), sheet('story-page')]);
  if (P !== me) return;
  document.body.append(me.el);
  me.video.addEventListener('timeupdate', () => { const x = me.video.piece; if (x && me.video.currentTime >= x.out_s) me.video.currentTime = x.in_s; });
  me.path.el.addEventListener('pointerdown', along);
  addEventListener('resize', draw);
  addEventListener('keydown', onKey, true);
  draw();
  await read(asked);
}

// ---------- read ----------

function askAll(me) {
  const q = new URLSearchParams({ project: me.project });
  const ask = (p) => me.api.read(`${p}?${q}`).catch((e) => ({ wrong: e?.line ?? 'cut0 could not be reached.' }));
  return Promise.all([ask('/api/board/story/happenings'), ask('/api/board/story/stories'), ask('/api/board/film-cut/agent')]);
}
async function read(asked = askAll(P)) {
  const me = P;
  const { did } = me;
  const [hs, ss, there] = await asked;
  if (P !== me) return;
  me.wrong = hs.wrong ?? ss.wrong ?? null;
  // What is on its way to cut0 stands as it was done until the last of it is there, and an answer from before something was
  // done is read once more.
  const now = !me.waits && did === me.did;
  if (!now) storyChanged();
  if (!hs.wrong && now) {
    const had = me.byId;
    me.happenings = arr(hs.happenings);
    me.byId = new Map(me.happenings.map((x) => [x.id, x]));
    me.looks = new Set(me.happenings.filter((x) => x.working).map((x) => x.id));
    for (const x of me.happenings) if (x.title && had.has(x.id) && !had.get(x.id).title) freshen(x.id);
  }
  if (!ss.wrong && now) { me.stories = arr(ss.stories); me.brand = ss.brand ?? null; me.kept = byHappening(ss.kept); me.down = byHappening(arr(ss.down).filter((x) => !x.out)); }
  const who = me.happenings.find((x) => x.working)?.working;
  me.working = ss.working ?? hs.working ?? (who ? { name: who.name, what: null } : null);
  clearTimeout(me.expireTimer);
  me.expireTimer = 0;
  const untils = me.happenings.map((x) => Date.parse(x.working?.until ?? '')).filter(Number.isFinite);
  if (me.looks.size && untils.length) {
    me.expireTimer = setTimeout(() => { if (P === me) read(); }, Math.min(30000, Math.max(500, Math.min(...untils) - Date.now() + 250)));
  }
  me.there = there.wrong ? null : !!there.there;
  const first = !me.ready;
  me.ready = true;
  me.wait.done();
  settle(first);
  look(false);
  draw();
  if (first) arrive();
}
const byHappening = (list) => { const out = new Map(); for (const x of arr(list)) out.set(x.happening, [...(out.get(x.happening) ?? []), x]); return out; };
function freshen(id) { const me = P; clearTimeout(me.fresh.get(id)); me.fresh.set(id, setTimeout(() => { if (P !== me) return; me.fresh.delete(id); draw(); }, FRESH_MS)); }
// What is in hand is still there; else the first there is.
function settle(first = false) {
  const me = P;
  const made = madeOf(me.stories);
  if (made?.same && me.story === made.cut.id) me.story = made.story.id;
  if (!storyNow() && !(me.begins && !me.story)) me.story = (first ? me.stories.find((s) => isChosen(s)) : null)?.id ?? me.stories[0]?.id ?? null;
  const s = storyNow();
  if (!me.byId.has(me.hand)) hold(momentsOf(s)[0]?.key ?? me.happenings[0]?.id ?? null);
  if (momentNow()) me.last = keyNow();
}
const isChosen = (s) => s?.state === 'chosen' || s?.chosen === true;
// The cut a story became, as long as it is what was made.
const cutOf = (s) => { const made = madeOf(P.stories); return made?.stays && made.story === s ? made.cut : null; };
// What a place of a story of theirs does for it by where it stands. An agent says of its own why it is there.
const doesHere = (key) => { const s = storyNow(); const list = momentsNow(); const i = list.findIndex((m) => m.key === key); return s?.state === 'yours' && i >= 0 && !list[i].why ? doesAt(list, i) : null; };
const storyNow = () => P.stories.find((s) => s.id === P.story) ?? null;
const momentsOf = (s) => { const felt = feltIn(P.stories); return keyed(s?.moments).filter((m) => P.byId.has(m.happening)).map((m) => (Number.isFinite(m.feel) ? m : { ...m, feel: felt.get(m.happening) ?? null })); };
const momentsNow = () => momentsOf(storyNow());
const momentNow = () => { const list = momentsNow().filter((m) => m.happening === P.hand); return list.find((m) => m.key === P.place) ?? list[0] ?? null; };
const keyNow = () => momentNow()?.key ?? P.hand;
// A place, or a happening, is taken in hand.
const hold = (key) => { P.place = key; P.hand = key === null ? null : happeningOf(key); };
const takeHere = (key) => takeOf(P.byId.get(happeningOf(key)), momentsNow().find((m) => m.key === key));

// ---------- words ----------

const timeOf = (x) => (/T(\d\d:\d\d)/.exec(x?.from ?? '')?.[1]) ?? null;
const several = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const yearsOf = () => new Set(P.happenings.map((x) => (x.day ?? '').slice(0, 4)).filter(Boolean)).size > 1;
const whenOf = (x) => [x.day ? dayWords(x.day, yearsOf()) : null, timeOf(x)].filter(Boolean).join(', ');
// What a happening is called: until somebody looked at it, when it was and how much of it there is.
const titleOf = (id) => { const x = P.byId.get(id); return x?.title ?? ([x && whenOf(x), x && several(x.clips.length, 'clip')].filter(Boolean).join(', ') || 'Not there any more'); };
// Theirs have no name; the second one is told from the first by its number.
const nameOf = (s) => {
  if (s.state === 'in the film') return cutName(s.name);
  if (s.state !== 'yours' || (!s.from && s.name && s.name !== 'Yours')) return s.name || 'Yours';
  const i = P.stories.filter((x) => x.state === 'yours').findIndex((x) => x.id === s.id);
  return i > 0 ? `Yours ${i + 1}` : 'Yours';
};
function doesOf(s) {
  const what = inShort(s.changed?.what);
  const from = P.stories.find((x) => x.id === (s.state === 'in the film' ? s.laid_from : s.from));
  const made = s.state === 'in the film' && from ? madeOf(P.stories) : null;
  if (made?.since) return `${nameOf(from)}, as it was before you changed it.`;
  if (made?.stays) {
    const other = cutOtherwise(made);
    return `${nameOf(from)}, ${[other.out.length ? `without ${several3(other.out)}` : null, other.in.length ? `with ${several3(other.in)} in it` : null].filter(Boolean).join(' and ') || 'as it was cut'}.`;
  }
  // Of a cut nobody said it: its parts, in their order.
  if (s.state === 'in the film' && !s.does) { const parts = [...new Set(arr(s.moments).map((m) => m.part).filter(Boolean))]; return parts.length ? `${parts.join(', ')}.` : ''; }
  if (s.state !== 'yours') return s.does ?? '';
  // One of their own from nothing says what is in it, one after another.
  if (!s.from) return arr(s.moments).map((m) => titleOf(m.happening)).join(', ');
  if (!what.length) return s.does ?? '';
  // What is another in it than in the one it was made from; else what they said and chose at its places.
  const other = from && otherwise(from, s);
  if (other && (other.out.length || other.in.length)) return `${nameOf(from)}, ${[other.in.length ? `with ${several3(other.in)}` : null, other.out.length ? `without ${several3(other.out)}` : null, other.moved ? 'in another order' : null].filter(Boolean).join(', ')}.`;
  return `${from ? `${nameOf(from)}. ` : ''}${[...what].reverse().map((t) => t.replace(/\.$/, '')).join('. ')}.`;
}

const quoted = (id) => `\u201c${titleOf(id)}\u201d`;
const listed = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);
const several3 = (ids) => listed([...ids.slice(0, 2).map(quoted), ...(ids.length > 2 ? [`${ids.length - 2} more`] : [])]);
// Behind another word a sentence begins small, where its first word is no name.
const SMALL = new Set('the a an it its nothing nobody who what there this that these those you we they no not all one every some only when because until his her their more less'.split(' '));
const goesOn = (t) => (SMALL.has(t.split(/[\s\u2019']/)[0].toLowerCase()) ? t.charAt(0).toLowerCase() + t.slice(1) : t);
// What stands on the picture of a happening they said something of.
function markOf(id) {
  if (P.kept.has(id)) return { name: 'kept', words: 'You keep a shot of it', icon: () => icon('liked') };
  if (P.down.has(id)) return { name: 'down', words: 'You turned a shot of it down', icon: () => icon('remove') };
  return null;
}
const saidOf = (list) => arr(list).map((x) => x.words).filter(Boolean).at(-1) ?? null;

// ---------- pictures ----------

// The frame where what happens is seen; until it is there, the clip's own first picture.
function put(el, x, place, take = x?.best) {
  const me = P;
  if (!x || x.held === 'held' || !take?.asset) { el.classList.add('pic-empty'); el.replaceChildren(); el.dataset.of = ''; return; }
  const c = arr(x.clips).find((y) => y.asset === take.asset);
  const t = Number.isFinite(c?.at_s) && c.at_s >= take.in_s && c.at_s < take.out_s ? c.at_s : (take.in_s + take.out_s) / 2;
  const key = `${take.asset}@${t.toFixed(2)}`;
  if (el.dataset.of !== key) { el.dataset.of = key; el.replaceChildren(); }
  // None where none can be made, as of a clip on a drive that is not there now: the page stands without it.
  const img = me.pictures.pick([clipAsk(me.project, take.asset, t, c?.s)], place, true)?.img ?? null;
  if (img) {
    if (img.parentNode !== el) { el.append(img); img.animate?.([{ opacity: 0 }, { opacity: 1 }], { duration: calmNow() ? 0 : 140, easing: 'ease-out' }).finished?.then(() => { if (img.parentNode === el) el.replaceChildren(img); }, () => {}); }
    el.classList.remove('pic-empty');
    return;
  }
  if (!el.firstChild) {
    const poster = h('img', { alt: '', decoding: 'async', draggable: 'false', src: `/media/asset/${encodeURIComponent(take.asset)}/poster` });
    poster.addEventListener('load', () => el.classList.remove('pic-empty'));
    poster.addEventListener('error', () => poster.remove());
    el.classList.add('pic-empty');
    el.append(poster);
  }
}

// ---------- what is done ----------

function takeStory(id) {
  const me = P;
  if (!me.stories.some((s) => s.id === id)) return;
  if (me.plays) stopPlay(false);
  me.story = id;
  me.clips = me.naming = null;
  me.begins = false;
  const s = momentsNow();
  if (!s.some((m) => m.happening === me.hand)) hold(s[0]?.key ?? me.hand);
  me.last = keyNow();
  draw();
  arrive();
}
// One of their own beside the others: from here on what is pressed goes to its end.
function startOwn() {
  const me = P;
  if (me.plays) stopPlay(false);
  me.story = me.clips = me.naming = null;
  me.begins = true;
  draw();
}
function take(key, { bring = true } = {}) {
  const me = P;
  if (!me.byId.has(happeningOf(key))) return;
  hold(key);
  me.naming = null;
  if (me.clips && me.clips !== me.hand) me.clips = null;
  if (momentNow()) me.last = keyNow();
  draw();
  arrive(bring);
}
// The one in hand is seen among all of them.
const arrive = (bring = true) => { if (bring && !P.clips && !P.plays) P.days.bring(P.hand, calmNow()); };
function pressed(id, among = false) {
  const me = P;
  if (me.dragged) return;
  if (me.plays && !among) { const k = me.plays.list.findIndex((x) => x.key === id); if (k >= 0) return me.player.go(k); }
  if (among && me.begins && !momentsNow().some((m) => m.happening === id)) return begin(id);
  take(id, { bring: !among });
}
// One change to the story in hand, and what is in hand after it: a happening, or the place `at`. It stands there at once;
// cut0 is told in the order things were done.
function change(what, hand = null, at = null) {
  const me = P;
  const s = storyNow();
  if (!s) return;
  const { story, stories } = changed(me.stories, s.id, what, titleOf);
  if (!story) return;
  me.stories = stories;
  me.story = story.id;
  if (at !== null) hold(keyed(story.moments)[at]?.key ?? me.hand); else if (hand) hold(hand);
  if (momentNow()) me.last = keyNow();
  me.wrong = null;
  // Theirs has no id of cut0's yet: the agent's story it is made from says which.
  const of = story.id.startsWith('new:') ? story.from : story.id;
  send({ op: 'story_change', project: me.project, story: of, change: what }, story.id);
  draw();
}
// The same at one place: which of them is said only where its happening stands in the story twice.
const indexOf = (key) => keyed(storyNow()?.moments).findIndex((m) => m.key === key);
function changeAt(key, what, hand = null) {
  const i = indexOf(key);
  if (i < 0) return;
  const { moments } = storyNow();
  const { happening } = moments[i];
  const twice = moments.filter((m) => m.happening === happening).length > 1;
  change({ do: what.do, happening, ...what, ...(twice ? { place: i } : {}) }, hand, hand ? null : what.at ?? i);
}
function send(op, id = null) {
  const me = P;
  me.waits++;
  me.did++;
  me.line = me.line.then(async () => {
    let done = null;
    let wrong = null;
    try { done = await me.api.act([op], { shown: op.op === 'story_change' }); } catch (e) { wrong = e?.line ?? ((await lost()) ? 'cut0 is not there. Nothing was changed.' : 'That was not changed.'); }
    if (await arrived(me, wrong)) return;
    const now = arr(done?.stories);
    for (const s of now) {
      const k = me.stories.findIndex((x) => x.id === s.id || (x.id === id && s.state === 'yours'));
      const was = me.stories[k]?.id;
      if (k >= 0) me.stories[k] = s; else me.stories.push(s);
      if (me.story === was || op.op !== 'story_change') me.story = s.id;
    }
    settle();
    draw();
    if (!now.length || op.op === 'story_choose') await read();
  });
  return me.line;
}
// One of what is on its way to cut0 was answered. With the last of them, where any was refused, what cut0 holds is read again and
// that is said. true: there is nothing more to do for this one.
async function arrived(me, wrong) {
  if (P !== me) return true;
  me.waits--;
  me.did++;
  if (wrong) me.wrong = me.refused = wrong;
  if (me.waits) { drawSaid(); return true; }
  const { refused } = me;
  if (!refused) return false;
  me.refused = null;
  await read();
  if (P === me) { me.wrong = refused; drawSaid(); }
  return true;
}
const putIn = (id = P.hand, at = null) => {
  const me = P;
  if (!storyNow()) return begin(id);
  if (momentsNow().some((m) => m.happening === id)) return;
  const after = indexOf(me.last);
  change({ do: 'put', happening: id, at: at ?? (after < 0 ? storyNow().moments.length : after + 1) }, id);
};
const takeOut = (key = keyNow()) => {
  const m = keyed(storyNow()?.moments);
  const i = indexOf(key);
  if (i < 0) return;
  // It stays in hand, pale among the others, so that it can go back at once; the arrows go on from beside it.
  P.last = (m[i - 1] ?? m[i + 1])?.key ?? null;
  changeAt(key, { do: 'out' }, m[i].happening);
  arrive();
};
const swapFor = (other) => { if (momentNow()) changeAt(keyNow(), { do: 'swap', for: other }, other); };
const moveBy = (d) => { const i = indexOf(keyNow()); const at = i + d; if (i >= 0 && at >= 0 && at < storyNow().moments.length) changeAt(keyNow(), { do: 'move', at }); };
// How well things go there, from what stands there now.
const feelBy = (d) => { const m = momentsNow(); const i = m.findIndex((x) => x.key === keyNow()); if (i < 0) return; const was = feelsOf(m)[i]; const feel = Math.round(Math.min(1, Math.max(-1, was + d)) * 20) / 20; if (feel !== m[i].feel) changeAt(m[i].key, { do: 'set', feel }); };
const canUndo = () => storyNow()?.state === 'yours' && arr(storyNow().changed?.what).length > 0;
async function undo() {
  const me = P;
  if (!canUndo()) return;
  await me.line;
  if (P !== me || !canUndo()) return;
  const s = storyNow();
  me.waits++;
  me.did++;
  let done = null;
  let wrong = null;
  try { done = await me.api.act([{ op: 'story_change', project: me.project, story: s.id, change: { do: 'undo' } }]); } catch (e) { wrong = e?.line ?? 'That was not taken back.'; }
  if (await arrived(me, wrong)) return;
  const back = arr(done?.stories).find((x) => x.id === s.id);
  if (back) me.stories = me.stories.map((x) => (x.id === s.id ? back : x));
  else { me.stories = me.stories.filter((x) => x.id !== s.id); me.story = s.from ?? me.stories[0]?.id ?? null; }
  if (!momentNow() && momentsNow().some((m) => m.key === me.last)) hold(me.last);
  settle();
  draw();
  arrive();
}
// A story of their own, from nothing: what is pressed comes at its end.
async function begin(id) {
  const me = P;
  me.begins = true;
  // The first of it may still be on its way.
  if (!storyNow()) { await me.line; if (P !== me) return; }
  const own = storyNow();
  if (own?.state === 'yours' && !own.from) return change({ do: 'put', happening: id, at: own.moments.length }, id);
  await send({ op: 'story_begin', project: me.project, happenings: [id] });
  if (P !== me) return;
  hold(id);
  me.last = id;
  draw();
}
const choose = () => { const s = storyNow(); if (s) send({ op: 'story_choose', project: P.project, story: s.id }); };

// What happens and who is in it, put right where it stands: it is so at once, for the whole film.
function right(op, now) {
  const me = P;
  me.waits++;
  me.did++;
  me.wrong = null;
  now();
  me.fits = finder(me.happenings)(me.find);
  draw();
  me.line = me.line.then(async () => {
    let wrong = null;
    try { await me.api.act([op], { shown: true }); } catch (e) { wrong = e?.line ?? ((await lost()) ? 'cut0 is not there. Nothing was changed.' : 'That was not changed.'); }
    if (!await arrived(me, wrong)) await read();
  });
}
function correct(x, what, text) {
  const words = text.replace(/\s+/g, ' ').trim() || null;
  if (words === (x[what] ?? null)) return drawSide();
  right({ op: 'happening_say', project: P.project, happening: x.id, [what]: words }, () => { if (words) x[what] = words; });
}
// The line of one clip. Emptied, theirs is taken away and what was seen before stands again.
function correctClip(x, text) {
  const words = text.replace(/\s+/g, ' ').trim() || null;
  if (words === x.what || (!words && x.clip.by !== 'person')) return drawSide();
  right({ op: 'happening_say', project: P.project, happening: x.id, asset: x.clip.asset, what: words }, () => { if (words) for (const c of P.byId.get(x.id)?.clips ?? []) if (c.asset === x.clip.asset) c.what = words; });
}
function nameThem(key, text) {
  const me = P;
  const name = text.replace(/\s+/g, ' ').trim() || null;
  me.naming = null;
  const them = me.happenings.flatMap((x) => arr(x.who)).filter((w) => w.key === key);
  if (!them.length || (them[0].name ?? null) === name) return drawSide();
  right({ op: 'happening_who', project: me.project, person: key, name }, () => { for (const w of them) w.name = name; });
}

// What they type about one place stays with it while they look at another.
const draftNow = () => P.drafts.get(P.hand) ?? '';
// What they say to the agent, about the place in hand.
async function say(text = draftNow().trim(), about = true) {
  const me = P;
  if (!text || me.sending) return;
  const place = me.hand;
  me.sending = true;
  me.wrong = null;
  drawSide();
  const at = about ? { ...(me.story ? { story: me.story } : {}), ...(me.hand ? { happening: me.hand } : {}) } : {};
  let sent = false;
  try { await me.api.act([{ op: 'ask_agent', project: me.project, text, ...at }]); sent = true; me.asked = { text, time: new Date().toISOString(), happening: about ? me.hand : null }; if (about) me.drafts.delete(place); } catch (e) { me.wrong = e?.line ?? 'cut0 could not be reached. Nothing was sent.'; }
  if (P !== me) return;
  me.sending = false;
  draw();
  // What was refused changed nothing, and why stays there.
  if (sent) storyChanged();
}

// ---------- play ----------

// What plays for a place, or for a happening that is in no story.
const pieceOf = (m) => { const x = P.byId.get(m.happening); const t = takeOf(x, m); return t?.asset && x?.held !== 'held' ? { key: m.key ?? m.happening, asset: t.asset, in_s: t.in_s, out_s: t.out_s } : null; };
const piecesOf = (list) => arr(list).map(pieceOf).filter(Boolean);
// From the one in hand to the end of the story; one that is not in it alone.
function play() {
  const me = P;
  if (me.plays) return me.player.toggle();
  if (me.clips && me.clip) { const c = me.byId.get(me.clips)?.clips.find((x) => x.asset === me.clip); if (c) return startPlay('one', [{ key: me.clips, asset: c.asset, in_s: 0, out_s: c.s }]); }
  const list = piecesOf(momentNow() ? momentsNow() : [{ happening: me.hand }]);
  startPlay(momentNow() ? 'story' : 'one', list, Math.max(0, list.findIndex((x) => x.key === keyNow())));
}
// Two ways of one place, one after the other: `sides` [{ label, list, story }]. Which of them plays stands on the picture, and
// a press there goes to the other.
function playSides(sides) {
  const list = sides.flatMap((x, side) => x.list.map((p) => ({ ...p, side })));
  startPlay('sides', list, 0, { sides, home: P.story });
}
// A technique is two places, what is set up and what answers it: with both, and without the first. Where the newest cut
// has it, it is the cut itself that plays, made once with it and once without.
async function playTwo() {
  const me = P;
  const m = momentNow();
  if (!m?.technique) return;
  const { id } = m.technique;
  const at = me.hand;
  const cut = await cutTwo(m);
  if (P !== me || me.hand !== at || me.plays) return;
  if (cut) return playSides([{ label: 'With', list: [{ key: at, url: cut.with, in_s: 0, out_s: null }] }, { label: 'Without', without: id, list: [{ key: at, url: cut.without, in_s: 0, out_s: null }] }]);
  const list = momentsNow();
  const here = list.find((x) => x.key === m.key);
  const two = withAndWithout(list, here, partnerOf(list, m.key));
  playSides([{ label: 'With', list: piecesOf(two.with) }, { label: 'Without', without: id, list: piecesOf(two.without) }].filter((x) => x.list.length));
}
// The same technique here and in another film of theirs, one after the other.
function playBefore(m, had) {
  const list = momentsNow();
  const here = list.find((x) => x.key === m.key);
  const at = keyNow();
  playSides([{ label: 'Here', list: piecesOf(withAndWithout(list, here, partnerOf(list, m.key)).with) }, { label: had.film, there: had, list: arr(had.places).map((x) => ({ key: at, asset: x.asset, in_s: x.in_s, out_s: x.out_s, title: x.title })) }].filter((x) => x.list.length));
}
async function cutTwo(m) {
  const me = P;
  const t = takeHere(m.key);
  if (!t || !me.stories.some((s) => s.state === 'in the film')) return null;
  const facts = await me.api.read(`/api/board/craft?${new URLSearchParams({ project: me.project, technique: m.technique.id, clip: t.asset, in: t.in_s, out: t.out_s })}`).catch(() => null);
  if (!facts?.without || !facts.shot || P !== me) return null;
  const pair = await me.api.post('/api/board/craft/pair', { project: me.project, name: facts.cut, technique: m.technique.id, shot: facts.shot }).catch(() => null);
  if (P !== me) return null;
  return pair?.id ? pair : null;
}
// Where theirs differs from the one it was made from, at the place in hand.
function bothNow() {
  const s = storyNow();
  const from = s?.from ? P.stories.find((x) => x.id === s.from) : null;
  const two = s?.state === 'yours' && from && P.hand ? bothAt(momentsOf(s), momentsOf(from), keyNow()) : null;
  return two && { s, from, ...two };
}
function playBoth() {
  const b = bothNow();
  if (!b) return;
  playSides([{ label: 'Yours', story: b.s.id, list: piecesOf(b.mine) }, { label: nameOf(b.from), story: b.from.id, list: piecesOf(b.was) }].filter((x) => x.list.length));
}
function startPlay(kind, list, from = 0, more = {}) {
  const me = P;
  if (!list.length) return;
  me.naming = null;
  me.plays = { kind, list, back: keyNow(), ...more };
  me.video.pause();
  draw();
  me.player.play(list, from);
}
function stopPlay(draws = true) {
  const me = P;
  const was = me.plays;
  me.plays = null;
  me.player.clear();
  me.path.at(null);
  if (was?.kind === 'sides') { me.story = was.home; if (me.byId.has(happeningOf(was.back))) hold(was.back); me.last = momentNow() ? keyNow() : me.last; }
  if (draws) { draw(); arrive(); }
}
// Which of the two sides plays.
const sideNow = () => { const { plays, player } = P; return plays?.sides ? plays.sides[plays.list[player.i]?.side ?? 0] : null; };
const remember = (technique, did) => P.api.post('/api/board/craft', { project: P.project, technique, did }).catch(() => {});
const pathPlays = () => { const me = P; if (me.plays?.kind !== 'story' && !sideNow()?.story) return null; const i = momentsNow().findIndex((m) => m.key === me.player.key); return i < 0 ? null : { i, share: me.share ?? 0 }; };
function playedTo({ share }) { if (!P?.plays) return; P.share = share; P.path.at(pathPlays()); }
function playTurned() {
  const me = P;
  if (!me?.plays) return;
  const { key } = me.player;
  const side = sideNow();
  const other = side?.story && me.story !== side.story;
  if (other) me.story = side.story;
  if (side?.without && me.plays.met !== side) { me.plays.met = side; remember(side.without, 'compared'); }
  const there = side?.there ? me.player.i : null;
  if (key && (keyNow() !== key || other || me.there_i !== there)) { me.there_i = there; hold(key); if (momentNow()) me.last = keyNow(); me.share = 0; draw(); } else { drawKeys(); drawSwitch(); me.path.at(pathPlays()); }
}

// ---------- found ----------

function look(draws = true) {
  const me = P;
  me.fits = finder(me.happenings)(me.find);
  if (draws) draw();
}
const nextFound = (d = 1) => { const me = P; const list = byDay(me.happenings).flatMap((x) => x.list).filter((x) => me.fits?.has(x.id)); if (!list.length) return; const i = list.findIndex((x) => x.id === me.hand); take(list[(i + d + list.length) % list.length].id); };

// ---------- dragged ----------

// A press on a picture that moves becomes a drag; on a phone one that stays does. Over the line the others make room and
// the line goes through it; let go there it is put there. One of the story let go anywhere else is taken out of it.
function grab(ev, id) {
  const me = P;
  if (ev.button || me.plays || me.clips || !me.ready || me.begins) return;
  const touch = ev.pointerType === 'touch';
  const [x0, y0] = [ev.clientX, ev.clientY];
  const inIt = momentsNow().some((m) => m.key === id);
  const of = ev.currentTarget.querySelector('.sp-pic').getBoundingClientRect();
  let ghost = null;
  const lift = () => {
    me.drag = { id, inIt };
    me.dragged = true;
    ghost = h('div', { class: 'sp-ghost' });
    Object.assign(ghost.style, { width: `${Math.max(of.width, 64)}px`, height: `${Math.max(of.height, 36)}px` });
    put(ghost, me.byId.get(happeningOf(id)), `ghost:${id}`, takeHere(id));
    me.el.append(ghost);
    me.el.classList.add('dragging');
  };
  const holds = touch ? setTimeout(() => { lift(); go({ clientX: x0, clientY: y0 }); }, 320) : 0;
  const go = (e) => {
    if (!me.drag) { if (touch) { if (Math.hypot(e.clientX - x0, e.clientY - y0) > 8) end(); return; } if (Math.hypot(e.clientX - x0, e.clientY - y0) < 5) return; lift(); }
    const card = me.path.el.getBoundingClientRect();
    const [x, y] = [e.clientX - card.x, e.clientY - card.y];
    const over = x > -20 && x < card.width + 20 && y > -10 && y < card.height + 30;
    const at = over ? placeAt(x, me.path.places(id)) : null;
    if (Math.abs(e.clientY - y0) > 14) me.drag.up = true;
    Object.assign(me.drag, { at, feel: inIt && over ? me.path.feelAt(y) : null, x: over ? x : null, y: over ? Math.min(Math.max(y, me.path.heights()[0]), me.path.heights()[1]) : null });
    // Over the line it is the picture in the line that goes along; elsewhere the one under the pointer.
    ghost.style.visibility = over && storyNow() ? 'hidden' : '';
    ghost.style.transform = `translate(${e.clientX - ghost.offsetWidth / 2}px, ${e.clientY - ghost.offsetHeight / 2}px)`;
    ghost.classList.toggle('out', inIt && !over);
    drawPath();
  };
  const holdStill = (e) => { if (me.drag) e.preventDefault(); };
  const end = () => {
    clearTimeout(holds);
    removeEventListener('pointermove', go);
    removeEventListener('pointerup', drop);
    removeEventListener('pointercancel', cancel);
    removeEventListener('keydown', esc, true);
    removeEventListener('touchmove', holdStill);
    ghost?.remove();
    me.el.classList.remove('dragging');
    me.drag = null;
    setTimeout(() => { me.dragged = false; });
  };
  const cancel = () => { end(); if (P === me) { me.path.drop(); draw(); } };
  const esc = (e) => { if (e.key !== 'Escape' || !me.drag) return; e.preventDefault(); e.stopImmediatePropagation(); cancel(); };
  const drop = () => {
    const d = me.drag;
    if (!d) return end();
    end();
    if (P !== me) return;
    me.path.drop();
    const from = indexOf(id);
    if (d.at != null && !inIt) putIn(id, laterOf(storyNow()?.moments ?? [], momentsNow(), d.at));
    else if (d.at != null) {
      const others = (list) => list.filter((m) => m.key !== id);
      const at = laterOf(others(keyed(storyNow().moments)), others(momentsNow()), d.at);
      if (at !== from) return changeAt(id, { do: 'move', at });
      // Let go at its own place, higher or lower: that is how well things go there.
      const feel = d.up ? d.feel : null;
      if (feel === null || feel === storyNow().moments[from].feel) return take(id);
      changeAt(id, { do: 'set', feel });
    } else if (inIt) takeOut(id); else take(id, { bring: false });
  };
  addEventListener('pointermove', go);
  addEventListener('pointerup', drop);
  addEventListener('pointercancel', cancel);
  addEventListener('keydown', esc, true);
  addEventListener('touchmove', holdStill, { passive: false });
}
// A finger along the line goes along the story, and one that comes down beside a picture takes the nearest: on a phone they
// stand too close to be met one by one.
function along(ev) {
  const me = P;
  if (ev.pointerType !== 'touch' || me.plays || !momentsNow().length) return;
  const [x0, y0] = [ev.clientX, ev.clientY];
  const on = !!ev.target.closest('.sp-moment');
  let goes = false;
  const go = (e) => {
    if (me.drag) return;
    if (!goes && Math.abs(e.clientX - x0) < 10) return;
    goes = me.dragged = true;
    const id = me.path.nearest(e.clientX - me.path.el.getBoundingClientRect().x);
    if (id && id !== keyNow()) take(id);
  };
  const end = (e) => {
    removeEventListener('pointermove', go);
    removeEventListener('pointerup', end);
    removeEventListener('pointercancel', end);
    if (goes) setTimeout(() => { me.dragged = false; });
    else if (e.type === 'pointerup' && !on && !me.drag && Math.hypot(e.clientX - x0, e.clientY - y0) < 10) { const id = me.path.nearest(x0 - me.path.el.getBoundingClientRect().x); if (id) take(id); }
  };
  addEventListener('pointermove', go);
  addEventListener('pointerup', end);
  addEventListener('pointercancel', end);
}
// One that comes into the line comes from where it was pressed: from beside it, or from among all of them.
const comesFrom = (id) => { const me = P; if (me.plays || !me.ready) return null; const b = me.side.querySelector(`[data-instead="${CSS.escape(id)}"]`)?.getBoundingClientRect() ?? (keyNow() === id || me.drag?.id === id ? me.days.placeOf(happeningOf(id)) : null); return b?.width ? b : null; };

// ---------- commands ----------

const heldNow = () => P.byId.get(P.hand)?.held === 'held';
function commands() {
  const me = P;
  const back = (label = 'Back') => ({ id: 'back', keys: ['Esc'], label });
  if (me.plays) return [me.plays.list.length > 1 && !me.plays.list[0].url && { id: 'along', keys: ['\u2190', '\u2192'], label: 'Moments' }, { id: 'play', keys: ['Space'], label: me.player.going ? 'Pause' : 'Play' }, { id: 'full', keys: ['F'], label: 'Full Screen' }, back()].filter(Boolean);
  if (me.clips) return [{ id: 'along', keys: ['\u2190', '\u2192'], label: 'Clips' }, canUse() && { id: 'use', keys: ['\u21b5'], label: 'Use This One' }, { id: 'play', keys: ['Space'], label: 'Play' }, back()].filter(Boolean);
  const undoes = canUndo() && { id: 'undo', keys: ['Z'], label: 'Undo' };
  if (me.begins) return [undoes, back('Done')].filter(Boolean);
  const plays = me.hand && !heldNow() && { id: 'play', keys: ['Space'], label: 'Play' };
  if (momentNow()) return [!undoes && { id: 'along', keys: ['\u2190', '\u2192'], label: 'Moments' }, { id: 'move', keys: ['\u21e7', '\u2190', '\u2192'], label: 'Move' }, plays, { id: 'out', keys: ['\u232b'], label: 'Take Out' }, undoes].filter(Boolean);
  return [me.happenings.length > 1 && { id: 'time', keys: ['\u2191', '\u2193'], label: 'By Time' }, storyNow() && !heldNow() && { id: 'put', keys: ['\u21b5'], label: 'Put In' }, plays, undoes, me.find ? back() : null].filter(Boolean);
}
function run(id) {
  const me = P;
  if (id === 'play') return play();
  if (id === 'full') return me.player.controls.full();
  if (id === 'along') return step(1);
  if (id === 'move') return moveBy(1);
  if (id === 'time') return inTime(1);
  if (id === 'out') return takeOut();
  if (id === 'put') return putIn();
  if (id === 'undo') return undo();
  if (id === 'use') return useClip();
  if (id === 'back') return back();
}
function back() {
  const me = P;
  if (me.plays) return stopPlay();
  if (me.clips) { me.clips = me.clip = null; draw(); return arrive(); }
  if (me.find) { me.search.value = me.find = ''; me.search.blur(); return look(); }
  if (me.begins) { me.begins = false; settle(); return draw(); }
  if (!momentNow() && me.last) return take(me.last);
}
// Along the story; among the clips, once those are open.
function step(d) {
  const me = P;
  if (me.plays) { const k = me.player.i + d; if (me.plays.list[k]) me.player.go(k); return; }
  if (me.clips) { const list = me.byId.get(me.clips).clips; const c = list[list.findIndex((x) => x.asset === me.clip) + d]; if (c) { me.clip = c.asset; draw(); } return; }
  const list = momentsNow();
  const i = list.findIndex((m) => m.key === keyNow());
  const to = i >= 0 ? list[i + d] : list.find((m) => m.key === me.last) ?? list[0];
  if (to) take(to.key);
}
// Through everything, in the order it happened.
function inTime(d) {
  const me = P;
  const list = byDay(me.happenings).flatMap((x) => x.list);
  const to = list[list.findIndex((x) => x.id === me.hand) + d];
  if (to) take(to.id);
}
function openClips(id = P.hand) { const me = P; if (!me.byId.get(id)?.clips.length) return; if (me.plays) stopPlay(false); me.clips = id; if (id !== me.hand) hold(id); me.clip = takeHere(keyNow())?.asset ?? me.byId.get(id).clips[0].asset; draw(); }
const canUse = () => !!momentNow() && P.clips === P.hand && P.clip !== takeHere(keyNow())?.asset;
function useClip() { const me = P; if (!canUse()) return; const c = me.byId.get(me.clips).clips.find((x) => x.asset === me.clip); changeAt(keyNow(), { do: 'take', take: takeOfClip(c) }); }

const KEYS = { ' ': 'play', Escape: 'back', ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down', Backspace: 'out', Delete: 'out', Enter: 'on', z: 'undo', c: 'clips', t: 'two', b: 'both', m: 'sound', f: 'full', '/': 'find' };
function onKey(ev) {
  const me = P;
  if (!me || !me.front() || ev.defaultPrevented || ev.isComposing) return;
  const key = ev.key.length === 1 ? ev.key.toLowerCase() : ev.key;
  // Command and Z takes back here too.
  if (ev.ctrlKey || ev.altKey || (ev.metaKey && key !== 'z')) return;
  if (ev.target.matches?.('textarea, input:not([type="range"])')) {
    if (ev.metaKey || !ev.target.matches('.sp-find, .sp-tell > textarea')) return;
    const own = ev.target === me.search ? { Enter: () => nextFound(ev.shiftKey ? -1 : 1), Escape: () => back() } : { Enter: () => say(), Escape: () => ev.target.blur() };
    if (!own[key] || (key === 'Enter' && ev.shiftKey && ev.target !== me.search)) return;
    ev.preventDefault();
    ev.stopImmediatePropagation();
    return own[key]();
  }
  // Every other key is this page's while it is in front.
  const what = KEYS[key];
  const n = /^[1-9]$/.test(key) ? Number(key) : 0;
  if (!what && !n) return;
  // Return and Space on a button in hand are that button's; not on a picture, whose press took it in hand already.
  if (['Enter', ' '].includes(key) && ev.target.closest?.('button') && !ev.target.closest('.sp-moment, .sp-cell')) return;
  ev.preventDefault();
  ev.stopImmediatePropagation();
  if (n) { const s = shownStories()[n - 1]; if (s) takeStory(s.id); return; }
  if (what === 'left' || what === 'right') { const d = what === 'left' ? -1 : 1; if (ev.shiftKey && !me.plays && !me.clips) moveBy(d); else step(d); return follow(); }
  if (what === 'up' || what === 'down') { if (ev.shiftKey && !me.plays && !me.clips && momentNow()) feelBy(what === 'up' ? 0.25 : -0.25); else if (!me.plays && !me.clips) inTime(what === 'up' ? -1 : 1); return follow(); }
  // Return puts one in that is not in the story, and writes what the place of one that is there is for.
  if (what === 'on') { if (me.clips) useClip(); else if (me.plays) return; else if (momentNow()) me.path.name(keyNow()); else putIn(); return; }
  if (what === 'out') { if (!me.plays && !me.clips) takeOut(); return; }
  if (what === 'clips') return me.clips ? back() : openClips();
  if (what === 'two') return me.plays ? otherSide() : playTwo();
  if (what === 'both') return me.plays ? otherSide() : playBoth();
  if (what === 'find') { me.search.focus(); return me.search.select(); }
  if (what === 'sound' || what === 'full') { if (me.plays) me.player.controls[what](); return; }
  return run(what);
}
// The keys stand on the picture that is in hand, where they stood on one before: what is read aloud goes with them.
function follow() { const me = P; if (document.activeElement?.matches?.('.sp-moment, .sp-cell')) (me.path.button(keyNow()) ?? me.days.el.querySelector(`[data-happening="${CSS.escape(me.hand ?? '')}"]`))?.focus({ preventScroll: true }); }

// ---------- drawn ----------

let later = 0;
function drawSoon() { if (later) return; later = requestAnimationFrame(() => { later = 0; if (P) { drawPath(); drawPool(); drawShows(); P.pictures.askSoon(); } }); }

// Where everything stands in a window (on a phone one stands under another). `bare`: with no story there is one line in
// place of it, and what happened has the room. `plays`: the picture stands at the left as large as it can be, and the one in
// hand beside it.
const OWN = 148;
export function layStory(W, H, { bare = false, plays = false, own = false } = {}) {
  const fr = frameOf(W, H);
  const w = fr.right - fr.left;
  const end = fr.barTop - 18;
  const all = end - fr.top;
  // As many lines as a fourth story beside three needs: with the first change one comes, and nothing under them moves.
  const lines = w / 4 > 350 ? 2 : 3;
  const names = { x: fr.left, y: fr.top, w: own ? w - OWN - 28 : w, h: 20 + lines * 18, lines };
  const card = bare ? { x: fr.left, y: fr.top, w, h: 56 } : { x: fr.left, y: fr.top + names.h + 14, w, h: Math.round(Math.min(380, Math.max(212, all * 0.41))) };
  const y = card.y + card.h + 20;
  const sideW = Math.round(Math.min(620, Math.max(400, w * 0.42)));
  const h = end - y;
  const pw = Math.round(Math.min(w - 360 - 28 - 16, ((h - 16) * 16) / 9));
  const at = plays ? pw + 16 + 20 : w - sideW;
  return { fr, names, own: { x: fr.right - OWN, y: fr.top - 6, w: OWN, h: 32 }, card, picture: { w: pw, h: Math.round((pw * 9) / 16) }, pool: { x: fr.left, y, w: plays ? pw + 16 : w - sideW - 28, h }, side: { x: fr.left + at, y, w: w - at, h } };
}
const place = (el, b) => Object.assign(el.style, b ? { left: `${b.x}px`, top: `${b.y}px`, width: `${b.w}px`, height: `${b.h}px` } : { left: '', top: '', width: '', height: '' });
const phoneW = () => innerWidth - 20;
// In the order they stand: each agent's, and right beside it what was changed from it.
function shownStories() {
  const made = madeOf(P.stories);
  // A cut that is one of them as it stands is not there twice: that story says it. One that has less in it or more is.
  const stories = P.stories.filter((s) => !(made?.same && s === made.cut));
  const own = stories.filter((s) => s.state !== 'yours' || !stories.some((x) => x.id === s.from));
  return own.flatMap((s) => [s, ...stories.filter((x) => x.state === 'yours' && x.from === s.id)]);
}

// What stands in while it is read (waiting.js): the story's name and its card, what happened under it, and the one in hand.
function waitPlaces(W, H) {
  if (small()) return [{ line: [20, 58, W * 0.3] }, { line: [20, 78, W * 0.55] }, { pic: [10, 110, W - 20, 150] }, { line: [20, 282, W * 0.4] }, ...[0, 1, 2].map((k) => ({ pic: [10 + k * 118, 310, 110, 62] }))];
  const { names, card, pool, side } = layStory(W, H, { own: true });
  return [
    { line: [names.x, names.y, 90] }, { line: [names.x, names.y + 20, 220] }, { pic: [card.x, card.y, card.w, card.h] },
    { line: [pool.x, pool.y, 150] }, ...Array.from({ length: Math.max(0, Math.floor((pool.w + 8) / 134)) }, (_, k) => ({ pic: [pool.x + k * 134, pool.y + 30, 126, 71] })),
    { pic: [side.x, side.y, side.w, side.h] },
  ];
}
function draw() {
  const me = P;
  if (!me?.el.isConnected) return;
  const phone = small();
  // At the end of the stories one can be begun from nothing; without any, that is said where the story would be.
  const own = me.stories.length > 0 && !me.begins;
  const lay = me.lay = phone ? null : layStory(innerWidth, innerHeight, { bare: !storyNow() && !me.begins, plays: !!me.plays, own });
  me.own.hidden = !own;
  // Until it is known what there is, nothing stands there that would be another thing a moment later.
  me.el.classList.toggle('waits', !me.ready);
  me.wait.draw();
  me.el.classList.toggle('bare', !storyNow() && !me.begins);
  me.el.classList.toggle('small', phone);
  me.el.classList.toggle('playing', !!me.plays);
  me.el.classList.toggle('begins', me.begins);
  const brandText = me.brand?.identity ? [me.brand.identity.title, me.brand.outlet?.platform, me.brand.open_setups > 0 ? `${me.brand.open_setups} open ${me.brand.open_setups === 1 ? 'setup' : 'setups'}` : null].filter(Boolean).join(' \u00b7 ') : '';
  frameLine(me.top, lay?.fr ?? frameOf(), [filmTitle(me.title || me.project), ...(brandText ? [h('span', { class: 'frame-count sp-brand', text: brandText })] : [])], viewsRow('story'));
  place(me.names, lay?.names);
  place(me.own, lay?.own);
  place(me.card, lay?.card);
  place(me.pool, lay?.pool);
  place(me.side, lay?.side);
  drawNames();
  drawHead();
  drawPath();
  drawPool();
  drawSide();
  drawShows();
  drawSaid();
  drawKeys();
  me.pictures.askSoon();
}
function drawNames() {
  const me = P;
  // One that is only begun has its place already.
  const list = [...shownStories(), ...(me.begins && !storyNow() ? [{ id: null, name: 'Yours', state: 'yours', from: null, moments: [] }] : [])];
  me.names.hidden = !list.length;
  me.names.style.setProperty('--sp-lines', String(me.lay?.names.lines ?? 3));
  fill(me.names, list.map((s, i) => h('button', { class: `sp-story${s.id === me.story ? ' on' : ''}`, type: 'button', 'data-story': s.id ?? 'begun', 'aria-pressed': String(s.id === me.story), title: s.id ? `${doesOf(s)} (${i + 1})` : null, onmousedown: quiet, onclick: () => takeStory(s.id) },
    h('i', { class: 'grp-bar', 'aria-hidden': 'true' }),
    h('span', { class: 'sp-name' }, h('b', { text: nameOf(s) }), cutOf(s) ? h('span', { class: 'sp-state', text: `made: ${cutName(cutOf(s).name)}` }) : isChosen(s) ? h('span', { class: 'sp-state', text: 'to be made' }) : s.state === 'in the film' ? h('span', { class: 'sp-state', text: 'in the film' }) : s.changed?.heard ? h('span', { class: 'sp-state', text: 'your agent has seen it' }) : null),
    h('span', { class: 'sp-does', text: doesOf(s) }))));
  for (const el of me.names.querySelectorAll('.sp-does')) toLines(el, me.lay?.names.lines ?? 3);
  // More than fit beside each other go on at the right.
  const marks = () => { me.names.toggleAttribute('data-more', me.names.scrollWidth - me.names.clientWidth - me.names.scrollLeft > 4); me.names.toggleAttribute('data-scrolled', me.names.scrollLeft > 4); };
  me.names.onscroll = marks;
  const on = me.names.querySelector('.on');
  if (on && me.named !== me.story) { me.named = me.story; const [a, b] = [on.getBoundingClientRect(), me.names.getBoundingClientRect()]; if (a.left < b.left || a.right > b.right) me.names.scrollBy({ left: a.left < b.left ? a.left - b.left - 24 : a.right - b.right + 24, behavior: calmNow() ? 'auto' : 'smooth' }); }
  marks();
}
function drawHead() {
  const me = P;
  const s = storyNow();
  // What it does with what they keep or turned down, and what cut0 measured of its order, comes before what its agent says that
  // it costs.
  const goes = s && s.moments.length ? against(momentsNow(), me, (m) => takeHere(m.key)) : { out: [], in: [] };
  const costs = [
    goes.out.length ? `it leaves out ${several3(goes.out)}, which you keep.` : null,
    goes.in.length ? `it has ${several3(goes.in)} in it, which you turned down.` : null,
    ...(s ? saidOfOrder(s, titleOf) : []),
    s?.costs ? s.costs.replace(/^but\s+/i, '') : null,
  ].filter(Boolean);
  const cost = costs.map((t, i) => (i ? upper(t) : goesOn(t))).join(' ');
  const its = s ? cutOf(s) : null;
  const made = s && !its && s.state !== 'in the film' && s.moments.length > 0;
  fill(me.head, [
    h('p', { class: 'sp-cost', title: cost ? `But ${cost}` : null }, ...(cost ? [h('b', { text: 'But' }), ` ${cost}`] : [])),
    its ? h('button', { class: 'sp-act first', type: 'button', 'data-act': 'watch', onmousedown: quiet, onclick: () => me.film(), text: `Watch ${cutName(its.name)}` }) : null,
    made && isChosen(s) ? h('span', { class: 'sp-chosen', text: me.there === false ? 'To be made, once a chat is connected' : 'Your agent is to make this one' }) : null,
    made ? h('button', { class: `sp-act${isChosen(s) ? '' : ' first'}`, type: 'button', 'data-act': 'choose', onmousedown: quiet, onclick: () => choose() }, h('b', { text: isChosen(s) ? 'Not this one' : 'Make This One' }), isChosen(s) || small() || innerWidth < 1200 ? null : h('span', { text: 'your agent cuts it in this order' })) : null,
  ], me.story ?? '');
  me.head.hidden = !s;
  drawEmpty();
}
// Where there is no story there is one line, and the one or two things that can be done now.
function drawEmpty() {
  const me = P;
  const box = me.card.querySelector('.sp-empty');
  const s = storyNow();
  const bare = me.ready && !momentsNow().length && !me.drag;
  box.hidden = !bare;
  if (!bare) return;
  const told = me.happenings.some((x) => x.title);
  const act = (id, label, first, go) => h('button', { class: `sp-act${first ? ' first' : ''}`, type: 'button', 'data-act': id, text: label, onmousedown: quiet, onclick: go });
  const sent = me.asked && !me.asked.happening ? me.asked : null;
  const working = workingWords();
  let line;
  let acts = [];
  if (me.begins || s) line = small() ? 'Press what happened, in the order you want.' : 'Press what happened below, in the order you want.';
  else if (!me.happenings.length) { line = me.wrong ?? 'There is no footage yet.'; acts = [me.wrong ? act('again', 'Try Again', true, () => read()) : act('film', 'Add Footage', true, () => me.film())]; }
  else if (working) line = working;
  else if (sent) line = me.there === false ? 'Your agent hears it once a chat is connected.' : 'Your agent has been asked.';
  else if (!told) {
    line = 'Nobody has looked at what was filmed yet.';
    acts = [me.there === false ? act('connect', 'Connect Chat', true, () => me.connect()) : act('look', 'Request Review', true, () => say('Look through what was filmed, and write down what happens in each part of it.', false))];
  } else if (me.happenings.some((x) => !x.title)) {
    line = 'Not all of it has been looked at yet.';
    acts = [me.there === false ? act('connect', 'Connect Chat', true, () => me.connect()) : act('look', 'Review the Rest', true, () => say('Look through what is left of what was filmed, and write down what happens in each part of it.', false)), act('begin', 'Start Story', false, () => { me.begins = true; draw(); })];
  } else {
    line = 'Your agent has not offered a story.';
    acts = [me.there === false ? act('connect', 'Connect Chat', true, () => me.connect()) : act('offer', 'Request Stories', true, () => say('Offer me two or three ways to tell this film.', false)), act('begin', 'Start Story', false, () => { me.begins = true; draw(); })];
  }
  fill(box, [h('p', { text: line }), acts.length ? h('div', { class: 'sp-acts' }, ...acts) : null], line);
}
// What an agent does with it now, in its own words; one that only looks is said to look at what stands out.
const workingWords = () => {
  const w = P.working;
  if (!w) return null;
  if (w.what) return [w.name, w.what].filter(Boolean).join(': ');
  if (P.happenings.length) {
    const looked = P.happenings.filter((x) => x.by?.what === 'agent' || x.by?.what === 'person').length;
    const total = P.happenings.length;
    return `${w.name ?? 'Your agent'} looks through your footage, ${looked} of ${total} ${total === 1 ? 'scene' : 'scenes'}.`;
  }
  return `${w.name ?? 'Your agent'} looks at these now.`;
};
// How far well and wrong go in this film: one scale for all its stories, so that a flat one is seen to be flat.
const mostFelt = () => Math.max(0.5, ...P.stories.flatMap((s) => arr(s.moments)).map((m) => Math.abs(m.feel) || 0));
function drawPath() {
  const me = P;
  const w = me.lay?.card.w ?? phoneW();
  const hh = me.lay?.card.h ?? 280;
  const list = momentsNow();
  const quick = me.quick === `${w}x${hh}` ? false : !!me.quick;
  me.path.draw({ moments: list, w, hh, hand: me.drag?.id ?? keyNow(), titleOf, most: mostFelt(), phone: !me.lay, quick: quick || !me.ready, dragged: me.drag?.at !== undefined && me.drag ? me.drag : null, playing: pathPlays(), dark: sideNow() ? new Set(sideNow().list.map((x) => x.key)) : null });
  if (list.length) me.quick = `${w}x${hh}`;
}
const weightOf = () => {
  const said = new Map();
  for (const s of P.stories) for (const m of arr(s.moments)) { said.set(m.happening, 500); for (const x of arr(m.instead)) if (!said.has(x)) said.set(x, 200); }
  return (x) => (said.get(x.id) ?? 0) + (x.title ? 5 : 0) + 3 * arr(x.comes_back).length + x.clips.length;
};
function drawPool() {
  const me = P;
  const phone = small();
  const b = me.lay?.pool ?? { w: phoneW(), h: 0 };
  me.pool.hidden = me.ready && !me.happenings.length;
  drawPoolHead();
  const HEAD = 30;
  // While it plays the picture stands here, on a phone over the one in hand.
  if (me.plays) {
    const home = phone ? me.side : me.pool;
    if (me.player.el.parentNode !== home) home.prepend(me.player.el);
    const p = me.lay?.picture ?? { w: b.w - 28, h: Math.round(((b.w - 28) * 9) / 16) };
    Object.assign(me.player.el.querySelector('.cut-picture').style, { width: `${p.w}px`, height: `${p.h}px` });
  } else if (me.player.el.parentNode) me.player.el.remove();
  drawSwitch();
  if (me.plays) { const x = me.byId.get(happeningOf(me.player.key)); if (x) put(me.player.still, x, `plays:${x.id}`, me.plays.list[me.player.i]); }
  const away = !!me.plays && !phone;
  me.poolHead.hidden = away;
  me.days.el.hidden = away;
  if (away) return;
  if (me.clips) {
    const x = me.byId.get(me.clips);
    return me.days.drawClips({ clips: x.clips, w: b.w, hh: b.h - HEAD, now: takeHere(keyNow())?.asset, hand: me.clip, whole: phone, run: (asset) => { me.clip = asset; draw(); }, nameOf: (c) => [c.what ?? 'Clip', `${Math.round(c.s)} s`, c.wrong].filter(Boolean).join(', ') });
  }
  me.days.draw({ happenings: me.happenings, w: b.w, hh: b.h - HEAD, full: fullOf(), hand: me.hand, fits: me.fits, weight: weightOf(), titleOf, looks: me.looks, fresh: new Set(me.fresh.keys()), mark: markOf, whole: phone });
}
// Which of two ways plays, on the picture.
function drawSwitch() {
  const me = P;
  const screen = me.player.el.querySelector('.cut-picture');
  me.sides ??= h('div', { class: 'cut-glass sp-switch', role: 'group', onclick: (ev) => ev.stopPropagation() });
  if (me.sides.parentNode !== screen) screen.append(me.sides);
  const sides = me.plays?.sides ?? [];
  const now = sideNow();
  me.sides.hidden = sides.length < 2;
  fill(me.sides, sides.map((x, i) => h('button', { type: 'button', 'data-side': String(i), 'aria-pressed': String(x === now), text: x.label, onmousedown: quiet, onclick: () => toSide(i) })));
}
function toSide(i) { const me = P; const k = me.plays.list.findIndex((x) => x.side === i); if (k >= 0) { me.player.go(k); if (!me.player.going) me.player.toggle(); } }
function otherSide() { const { plays } = P; if (plays?.sides?.length > 1) toSide((plays.sides.indexOf(sideNow()) + 1) % plays.sides.length); }
// What is in the story is full. With no story in hand all of it is, or, as long as an agent goes through it, what was looked at.
function fullOf() {
  const me = P;
  if (momentsNow().length || (storyNow() && !me.begins)) return new Set(momentsNow().map((m) => m.happening));
  const told = me.happenings.filter((x) => x.title);
  return new Set((told.length || me.looks.size ? told : me.happenings).map((x) => x.id));
}
function drawPoolHead() {
  const me = P;
  const x = me.clips ? me.byId.get(me.clips) : null;
  const none = me.fits && !me.fits.size;
  const label = none ? `Nothing here fits \u201c${me.find.trim()}\u201d` : me.over && me.byId.has(me.over) ? titleOf(me.over) : 'Everything that happened';
  fill(me.poolHead, [
    x ? h('button', { class: 'cut-name sp-back', type: 'button', 'data-act': 'back', onmousedown: quiet, onclick: () => back() }, icon('back'), h('span', { text: titleOf(x.id) })) : h('span', { class: `sp-label${me.over || none ? ' of' : ''}`, text: label }),
    x || !me.happenings.length ? null : me.search], x ? 'clips' : 'days');
}

// The one in hand.
const upper = (t) => (t ? t.charAt(0).toUpperCase() + t.slice(1) : t);
function drawSide() {
  const me = P;
  const x = me.byId.get(me.hand);
  me.side.hidden = !x;
  if (!x) return;
  const m = momentNow();
  const s = storyNow();
  const phone = small();
  const clip = me.clips ? x.clips.find((c) => c.asset === me.clip) : null;
  const words = (cls, text) => (text ? h('p', { class: cls, text }) : null);
  const act = (id, label, first, go) => h('button', { class: `sp-act${first ? ' first' : ''}`, type: 'button', 'data-act': id, text: label, onmousedown: quiet, onclick: go });
  const instead = m && !clip && !me.plays ? arr(m.instead).filter((id) => me.byId.has(id) && !momentsNow().some((y) => y.happening === id)).slice(0, 3) : [];
  const heldWords = x.held === 'held' ? 'Held back. No agent sees it.' : x.held === 'in part' ? 'Some of its clips are held back. No agent sees those.' : null;
  const other = (id) => {
    if (!me.others.has(id)) me.others.set(id, h('button', { class: 'sp-other', type: 'button', 'data-instead': id, onmousedown: quiet, onclick: () => swapFor(id) }, h('span', { class: 'sp-pic' })));
    const b = me.others.get(id);
    b.setAttribute('aria-label', `${titleOf(id)} instead`);
    b.title = titleOf(id);
    return b;
  };
  fill(me.instead, [h('span', { class: 'sp-label', text: 'Instead' }), ...instead.map(other)]);
  fill(me.left, [me.plays ? null : me.shows, instead.length ? me.instead : null]);
  const now = clip ? takeHere(keyNow())?.asset === clip.asset : false;
  const both = !clip && !me.plays ? bothNow() : null;
  const tech = m?.technique ? techniqueOf(m.technique.id) : null;
  const had = arr(m?.technique?.before).find((y) => arr(y.places).length) ?? null;
  // What plays now is of another film of theirs: its own title, and what was said of it there.
  const there = me.plays ? sideNow()?.there : null;
  const mine = saidOf(me.kept.get(x.id)) ?? saidOf(me.down.get(x.id));
  // What an agent's story gains by going against that, in its own words.
  const gains = arr(s?.against).find((y) => arr(y.happenings).includes(x.id))?.why ?? null;
  const mark = markOf(x.id);
  // What such a place does for a story, in one of theirs: its word names it with one press.
  const place = m && !clip && !me.plays ? doesHere(keyNow()) : null;
  const stands = place ? h('p', { class: 'sp-what sp-place' }, m.job ? h('b', { text: place.word }) : h('button', { class: 'sp-had', type: 'button', 'data-act': 'word', title: 'Call this place so', onmousedown: quiet, onclick: () => changeAt(keyNow(), { do: 'set', job: place.word }) }, h('b', { text: place.word })), ` ${place.line}`) : null;
  const text = clip ? [clip.what ? line('what', { id: x.id, clip, what: upper(clip.what) }, 'What happens in this clip', 'sp-why') : words('sp-why', 'Nobody has looked at this clip yet.'), words('sp-what', upper([clip.how, `${Math.round(clip.s)} s`, ['local', 'cloud'].includes(clip.by) ? sawBy(clip) : null].filter(Boolean).join(' · '))), words('sp-wrong', clip.wrong),
    m && now ? words('sp-what', 'This one is in the story.') : null]
    : there ? [words('sp-why', there.why)]
    : [
      both ? h('p', { class: 'sp-both' }, act('both', `Play yours, then \u201c${nameOf(both.from)}\u201d`, false, () => playBoth())) : null,
      words('sp-why', heldWords), m?.why ? h('p', { class: 'sp-why' }, m.job ? h('b', { text: m.job }) : null, m.job ? ` ${m.why}` : m.why) : null, stands,
      m?.technique ? h('button', { class: 'sp-tech', type: 'button', 'data-act': 'technique', title: 'Play it with this and without (T)', onmousedown: quiet, onclick: () => playTwo() }, h('b', { text: m.technique.name }), ` ${m.technique.what ?? ''}`) : null,
      m?.technique && had ? h('p', { class: 'sp-what' }, h('button', { class: 'sp-had', type: 'button', 'data-act': 'before', title: 'Play this one, then that one', onmousedown: quiet, onclick: () => playBefore(m, had) }, `You had it in \u201c${had.film}\u201d too`)) : words('sp-what', tech?.line),
      mark && !me.plays ? words('sp-what', [`${mark.words}${mine ? `: \u201c${mine}\u201d` : '.'}`, gains && `Your agent: ${gains}`].filter(Boolean).join(' ')) : null,
      line('what', x, 'What Happens', 'sp-what'),
      m ? null : words('sp-why', upper(x.good_for)),
      whoRow(x), linksRow(x),
    ];
  // What can be done with it stands at one place whatever is in hand: beside the field.
  const does = me.plays ? null : clip ? (m && !now ? act('use', 'Use This One', true, () => useClip()) : null) : m ? act('out', 'Take Out', false, () => takeOut()) : (s || me.begins) && x.held !== 'held' ? act('put', me.begins ? 'Put it at the end' : 'Put In', true, () => (me.begins ? begin(x.id) : putIn())) : null;
  // Nothing typed for one stays for another.
  fill(me.right, [
    h('h2', { class: 'sp-title' }, there ? me.plays.list[me.player.i]?.title ?? there.film : line('title', x, 'Title', '') ?? (whenOf(x) || titleOf(x.id))),
    there ? h('p', { class: 'sp-when', text: there.film }) : h('p', { class: 'sp-when' }, x.title ? h('span', { text: whenOf(x) }) : null, x.clips.length > 1 && !clip ? h('button', { class: 'sp-clips-open', type: 'button', 'data-act': 'clips', title: 'All its clips (C)', onmousedown: quiet, onclick: () => openClips(), text: several(x.clips.length, 'clip') }) : null),
    h('div', { class: 'sp-words scroll-fade' }, ...text)], `${keyNow()}|${me.story}|${clip?.asset ?? ''}`);
  fill(me.side, [me.plays && phone ? me.player.el : null, me.body, ...tellRow(x, does)]);
  const field = me.side.querySelector('.sp-tell > .cut-field');
  if (field && field.value !== draftNow()) { field.value = draftNow(); field.style.height = ''; if (field.value) field.style.height = `${Math.min(108, field.scrollHeight)}px`; }
  for (const f of me.side.querySelectorAll('.sp-write')) { if (document.activeElement !== f) f.value = f.dataset.is; f.style.height = '0'; f.style.height = `${f.scrollHeight}px`; }
  if (me.naming) { const f = me.side.querySelector('.sp-naming'); if (f && document.activeElement !== f) { f.focus(); f.select(); } }
  for (const b of me.side.querySelectorAll('[data-instead]')) put(b.firstChild, me.byId.get(b.dataset.instead), `instead:${b.dataset.instead}`);
  // What an agent answered is two lines there, and all of it with a press where it is longer.
  const [said, whole] = ['.sp-asked', '.sp-whole'].map((q) => me.side.querySelector(q));
  if (whole) whole.hidden = !said.classList.contains('whole') && said.scrollHeight <= said.clientHeight + 2;
  me.side.classList.toggle('alone', !!me.plays && !phone);
  const box = me.side.querySelector('.sp-words');
  const marks = () => { box.toggleAttribute('data-more', box.scrollHeight - box.clientHeight - box.scrollTop > 2); box.toggleAttribute('data-scrolled', box.scrollTop > 2); };
  box.onscroll = marks;
  marks();
}
// A line somebody wrote about the footage: it is a field where it stands, and Return puts it right for the whole film.
function line(what, x, label, cls) {
  if (!x[what]) return null;
  if (P.plays) return h('span', { class: `sp-read ${cls}`, text: x[what] });
  const f = h('textarea', { class: `sp-write ${cls}`, 'data-line': `${what}:${x.clip?.asset ?? x.id}`, 'data-is': x[what], rows: '1', spellcheck: 'false', 'aria-label': label, maxlength: what === 'title' ? '90' : '600', enterkeyhint: 'done',
    onkeydown: (ev) => { const el = ev.currentTarget; if (ev.isComposing || !['Enter', 'Escape'].includes(ev.key)) return; ev.preventDefault(); ev.stopImmediatePropagation(); if (ev.key === 'Escape') el.value = el.dataset.is; el.blur(); },
    oninput: (ev) => { const el = ev.currentTarget; el.style.height = '0'; el.style.height = `${el.scrollHeight}px`; },
    onblur: (ev) => { const { value } = ev.currentTarget; if (P) { if (x.clip) correctClip(x, value); else correct(P.byId.get(x.id) ?? x, what, value); } } });
  f.value = x[what];
  return f;
}
// Who is in it, by how they look until somebody gives them a name: that is given once, for the whole film.
function whoRow(x) {
  const me = P;
  const who = arr(x.who).filter((w) => w.name || w.looks);
  if (!who.length || me.plays) return null;
  const field = (w) => h('input', { class: 'field in-row sp-naming', type: 'text', 'data-who': w.key, maxlength: '60', placeholder: 'Name', 'aria-label': `The name of ${w.looks ?? 'this one'}`, spellcheck: 'false', autocomplete: 'off', enterkeyhint: 'done',
    onkeydown: (ev) => { const el = ev.currentTarget; if (ev.isComposing || !['Enter', 'Escape'].includes(ev.key)) return; ev.preventDefault(); ev.stopImmediatePropagation(); if (ev.key === 'Escape') el.value = w.name ?? ''; el.blur(); },
    onblur: (ev) => { if (P?.naming === w.key) nameThem(w.key, ev.currentTarget.value); } });
  return h('p', { class: 'sp-who' }, 'In it: ', ...who.flatMap((w, i) => [i && me.naming !== who[i - 1].key ? ', ' : null,
    h('button', { class: 'sp-person', type: 'button', 'data-who': w.key, title: w.name ? w.looks : 'Name', text: w.name ?? w.looks, onmousedown: quiet, onclick: () => { me.naming = w.key; drawSide(); } }), me.naming === w.key ? field(w) : null]));
}
// What the seconds in hand go with in another happening: a press takes that one in hand.
function linksRow(x) {
  const me = P;
  const t = me.plays || x.held === 'held' ? null : takeHere(keyNow());
  if (!t?.asset) return null;
  const of = (asset) => me.happenings.find((y) => y.id !== x.id && y.held !== 'held' && y.clips.some((c) => c.asset === asset));
  return linkRows(me.links.of(t.asset, t.in_s ?? null), { nameOf: (l) => { const y = of(l.asset); return y ? titleOf(y.id) : null; }, go: (l) => { const y = of(l.asset); if (y) take(y.id); } });
}
// What is remembered of a technique: where they asked for it or met it before. One they looked at long enough was met.
function techniqueOf(id) {
  const me = P;
  if (!me.techniques.has(id)) {
    me.techniques.set(id, null);
    me.api.read(`/api/board/craft/before?${new URLSearchParams({ project: me.project, technique: id })}`).then((r) => { if (P === me) { me.techniques.set(id, r); drawSide(); } }, () => {});
  }
  const is = me.techniques.get(id);
  if (is && !is.known && me.meets !== id) {
    clearTimeout(me.met);
    me.meets = id;
    me.met = setTimeout(() => { me.meets = null; if (P === me && momentNow()?.technique?.id === id) { is.known = true; remember(id, 'met'); } }, MET_MS);
  }
  return is;
}
// What was last said about this place, what came of it, and the field.
function tellRow(x, does) {
  const me = P;
  const s = storyNow();
  // Of what is held back whole nothing is said to an agent: none of them sees it.
  if (x.held === 'held') return [];
  const all = [...arr(s?.asks), ...me.stories.filter((y) => y !== s).flatMap((y) => arr(y.asks))];
  const newest = (xs) => [...xs].sort((a, b) => String(b.time).localeCompare(String(a.time)))[0] ?? null;
  const here = newest([...all.filter((a) => a.happening === x.id), ...(me.asked?.happening === x.id ? [me.asked] : [])]);
  // With nothing said at this place it is what an agent answered to their changes.
  const answer = here ? newest(arr(here.answers))?.text ?? null : newest(arr(s?.answered))?.text ?? null;
  const hint = `Tell your agent about ${x.title ? `\u201c${x.title}\u201d` : 'this'}`;
  // On its one line: a long title is left out of it.
  const room = (me.lay?.side.w ?? 0) - 28 - 24 - (does ? 130 : 0);
  const shown = small() ? 'Tell your agent' : wideOf(hint, getComputedStyle(me.el).getPropertyValue('--sp-job-font')) > room ? 'Tell your agent about this' : hint;
  const field = h('textarea', { class: 'cut-field', rows: '1', enterkeyhint: 'send', placeholder: shown, 'aria-label': hint, oninput: (ev) => { const el = ev.currentTarget; me.drafts.set(me.hand, el.value); el.style.height = ''; el.style.height = `${Math.min(108, el.scrollHeight)}px`; el.parentNode.querySelector('.cut-send').hidden = !el.value.trim(); } });
  return [here || answer ? h('p', { class: `sp-asked${me.reads === answer && answer ? ' whole' : ''}` }, here ? h('span', { text: here.text }) : null, answer ? h('b', { text: answer }) : null) : null,
    answer ? h('button', { class: 'sp-had sp-whole', type: 'button', 'data-act': 'whole', onmousedown: quiet, onclick: () => { me.reads = me.reads === answer ? null : answer; drawSide(); }, text: me.reads === answer ? 'Less' : 'All of it' }) : null,
    h('div', { class: 'sp-foot' }, h('div', { class: 'cut-say sp-tell' }, field, h('button', { class: 'cut-send', type: 'button', 'data-act': 'say', 'aria-label': 'Send', title: 'Send (Return)', hidden: !draftNow().trim(), onclick: () => say() }, icon('send'))), does)];
}
// It plays its best seconds without a sound, over and over, once it has been in hand for a moment.
function drawShows() {
  const me = P;
  const x = me.byId.get(me.hand);
  if (!x || me.plays) { me.video.pause(); return; }
  const clip = me.clips ? x.clips.find((c) => c.asset === me.clip) : null;
  const t = clip ? takeOfClip(clip) : takeHere(keyNow());
  me.shows.disabled = x.held === 'held';
  me.shows.setAttribute('aria-label', `Play ${clip?.what ?? titleOf(x.id)}`);
  put(me.shows.firstChild, x, `side:${me.hand}`, t);
  const key = t && x.held !== 'held' ? `${t.asset}@${t.in_s}` : null;
  if (me.showing === key) { if (me.video.paused && me.video.piece && !calmNow()) me.video.play().catch(() => {}); return; }
  me.showing = key;
  clearTimeout(me.rest);
  me.video.classList.remove('front');
  me.video.pause();
  me.video.piece = null;
  if (!key || calmNow()) return;
  me.rest = setTimeout(() => {
    if (P !== me || me.showing !== key || me.plays) return;
    const v = me.video;
    v.piece = { in_s: t.in_s, out_s: t.out_s };
    v.src = `/media/asset/${encodeURIComponent(t.asset)}/file`;
    v.addEventListener('loadedmetadata', () => { if (me.showing === key) v.currentTime = t.in_s; }, { once: true });
    v.addEventListener('seeked', () => { if (me.showing === key) { v.classList.add('front'); v.play().catch(() => {}); } }, { once: true });
  }, REST_MS);
}
function drawSaid() {
  const me = P;
  const bare = !momentsNow().length;
  // Where nothing could be read, the page says why in its place, with the way to try again.
  const unread = me.ready && !!me.wrong && !me.happenings.length;
  const text = unread ? '' : me.wrong ?? (bare ? '' : workingWords() ?? '');
  me.said.textContent = text;
  me.said.classList.toggle('fault', !!me.wrong && !unread);
  if (me.lay) Object.assign(me.said.style, { left: `${me.lay.fr.left}px`, top: `${me.lay.fr.barTop + 2}px` }); else Object.assign(me.said.style, { left: '', top: '' });
}
function drawKeys() {
  const me = P;
  me.keys.hidden = !me.lay;
  if (me.lay) frameBar(me.keys, me.lay.fr, me.ready ? commands() : [], run);
}
