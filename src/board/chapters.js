// The Film page: the whole film as cards of one size, in order; press a part and its other versions open
// under it (film-layout.js says where everything stands).
//
//   the top line              the film's name and its length
//   the film                  every part a card: its name on the strip on top, its length at the strip's
//                             end or what waits there for him, its picture under that. The film's line
//                             joins them at mid height, in the film's colour between parts that both play;
//                             at the end of a row it goes on as a line of text does, in at the left
//   a part open               from the middle of its card's foot a line to each of its OTHER versions, the
//                             newest first; the one in the film is the card on top, and stands nowhere else
//   the card beside them      what is known of the version in hand: why, what changed, its technique, its
//                             shots, and what can be done with it
//   the brackets              four corner marks round the card he is on
//   the commands              bottom right, two at most; the corner names the next thing that waits for him
import { h, fill, modelName } from './view.js';
import { inMovie, techniquesOf, told as toldOf, keptBack, KEPT_BACK, stamp, plain, said } from './shot-at.js';
import { frameBar, frameLine, viewsRow } from './frame.js';
import { still, stillUrl, previewOf } from './canvas.js';
import { currentOf, filmLength, inFilm, makersOf } from './model.js';
import { nextOf, nextLabel, partOf } from './next.js';
import { wordsOf, canChange, CHANGE } from './asking.js';
import { questionBlock, answeredBlock } from './question.js';
import { saidOfPart } from './said.js';
import { drawPlayer } from './film-player.js';
import { aboutRows, filmName, filmsOver, drawBehind, fileName } from './film-about.js';
import { agoOf } from './chapters-agents.js';
import { renderAskPanel, askTarget, verdictTarget, newVersionTarget, exchangesOf, cut, OWN, VERDICTS } from './chapters-ask.js';
import { MOVE, OUT, calmNow, carried, drawOn } from './motion.js';
import { hearerOf } from './kept.js';
import { calledBy } from './chat-words.js';
import { clipAsk } from './grid.js';
import { filmMap, openRow, lowAt, olderAt, firstOf, cornerOf } from './film-layout.js';
import { newCard, drawCard, cardWords, brackets, colourOf, MARK_OUT } from './film-card.js';
import { lengthWords, calledOf, numberOf, isNumber, measuredWords } from './version-words.js';

// At most this many versions under a part, and then how many older ones there are.
// How wide what is asked stands beside what plays of it.
const ASIDE = 400;
// How wide the shot on screen stands beside what plays: narrower in a window under 1200, so the player keeps its size.
const nowWide = () => (innerWidth >= 1200 ? ASIDE : 320);
const PAD = 10;
// One line of a version's words under its picture, with the room over and under it.
const WORDS = 32;
const EMPTY = { node: null, preview: null };

// The shape (width over height) of each still once decoded, by its path: of what is in it, without its
// black bars, and of its file, which is the film's frame; and who to tell.
const shapes = new Map();
const frames = new Map();
// The colours each gives its card.
const tints = new Map();
let told = null;
// Told too once the face has loaded: the names are measured in it.
export const onShape = (f) => { told = f; if (typeof document !== 'undefined') document.fonts?.ready.then(() => told?.()); };
const known = (of, st, it) => { const url = stillUrl(st, previewOf(it)); return url ? of.get(url.split('?')[0]) ?? null : null; };
// A picture's shape when known, else null (not loaded yet, or no picture).
export const shapeKnown = (st, it) => known(shapes, st, it);

// A part's versions: the one in the film, and the others, the newest first.
const madeAt = (v) => String(v.time ?? v.saved ?? v.date ?? '');
function versionsOf(node) {
  const row = currentOf(node);
  const others = node.versions.filter((v) => v !== row && !v.now).map((v, i) => ({ v, i })).sort((a, b) => madeAt(b.v).localeCompare(madeAt(a.v)) || b.i - a.i).map((x) => x.v);
  return { row, others, list: row ? [row, ...others] : others };
}
// Text widths in the faces drawn.
let ctx = null;
function measure(text, font, spacing = '0px') {
  if (typeof document === 'undefined') return text.length * 8;
  ctx ??= document.createElement('canvas').getContext('2d');
  ctx.font = font;
  ctx.letterSpacing = spacing;
  return ctx.measureText(text).width;
}
const textWidth = (text, weight = 400) => measure(String(text ?? ''), `${weight} 13px Inter, system-ui, sans-serif`, '-0.13px');
const smallWidth = (text) => measure(String(text ?? ''), '400 11px Inter, system-ui, sans-serif');

// The film laid out at a window's size.
export const layFilm = (st, parts, W, H) => filmMap(parts, W, H, (it) => known(frames, st, it), (w) => parts.some((p) => textWidth(p.node.name, 500) > w - 2 * PAD));

// What cut0 reads of a version against the one in the film (src/against.mjs): its row, or null.
const againstOf = (st, ch, v) => st.against?.get(ch?.part?.id)?.rows?.get(v?.branch) ?? null;
// The picture of a version: the first shot where it differs from the one in the film, as the read says;
// its preview's own while that says none, or when that shot's still cannot be made. Nothing is shown
// while it is read for the first time, so that no picture is put in the place of another; one that is
// there already stays until that shot's still is made.
const NONE = new Set(['none', 'failed', 'refused']);
function lookOf(st, ch, v) {
  if (v.state === 'not built' || v.held) return null;
  const at = st.against?.get(ch.part?.id);
  if (v.branch && !v.post && at?.asking && !at.rows) return null;
  const p = againstOf(st, ch, v)?.picture;
  if (typeof p?.clip === 'string') {
    const t = typeof p.at_s === 'number' ? p.at_s : 0;
    const id = `shot:${p.clip}@${t}`;
    if (!NONE.has(st.stills.get(id)?.status)) return { id, status: 'ready', url: null, exp: null, until: v.preview?.id, ask: clipAsk(st.project, p.clip, t, typeof p.out_s === 'number' ? p.out_s : 0) };
  }
  return v.preview?.id ? v.preview : null;
}
// The versions that stand under the open part, each with its place (`row: null` for the card that says how
// many older there are); and where the card of what is known stands.
export function versionsRow(st, ch) {
  if (!ch?.part || !st.row.low) return [];
  return lowOf(st, ch).list;
}
// What stands at the end of a line takes half of it at most, so that what a version does keeps its first line. Past
// that a name made of words goes under it, in the whole row where one has to, and then what is news of it too, with
// the name beside it where some of it can be read. A name with which what it does begins is not said twice.
const endsWidth = (c) => (c.news ? smallWidth(c.news) + 14 : 0) + (c.number ? smallWidth(c.number) + 8 : 0);
function makeRoom(called, w) {
  const half = (w - 2 * PAD) / 2;
  for (const c of called) if (c.number && !isNumber(c.number) && c.does?.toLowerCase().startsWith(c.number.toLowerCase())) c.number = null;
  const byWords = called.filter((c) => c.number && !isNumber(c.number));
  if (byWords.some((c) => endsWidth(c) > half)) for (const c of byWords) Object.assign(c, { since: c.number, number: null });
  for (const c of called) if (c.news && endsWidth(c) > half) Object.assign(c, { below: c.news, news: null });
  for (const c of called) if (c.below && c.since && 2 * half - smallWidth(c.below) - 14 < Math.min(40, smallWidth(c.since))) c.since = null;
}
function lowOf(st, ch) {
  const map = st.row;
  const others = ch.list.filter((v) => v !== ch.row);
  const SHOWN = firstOf(map);
  // Opened, the older ones stand under the first.
  const all = st.chap.older && others.length > SHOWN + 1;
  const some = others.length > SHOWN + 1 && !all ? others.slice(0, SHOWN) : others;
  const older = others.length - some.length;
  const a = map.card.pw / map.card.ph;
  const n = all ? SHOWN + (SHOWN < 4 ? 1 : 0) : some.length + (older ? 1 : 0);
  // What each is called; the words under the pictures take one line where all of them fit in one. Where two that
  // follow one another are called the same, the later one says what changed against the one before it.
  const called = some.map((v) => { if (v.post) return { does: v.label, number: playsWords(v, st.chap.want), news: null }; return { ...calledOf(v, ch.part.node.name, againstOf(st, ch, v)), news: newsOf(st, ch, v) }; });
  const same = (a, b) => !!a && !!b && a.toLowerCase().trim() === b.toLowerCase().trim();
  const words = (v) => v && !v.post && calledOf(v, ch.part.node.name, againstOf(st, ch, v)).does;
  some.forEach((v, i) => { const before = others[i + 1]; if (!v.post && same(words(v), words(before))) called[i].since = sinceWords(v, before, againstOf(st, ch, v), againstOf(st, ch, before)); });
  const one = lowAt(map, n, a, WORDS, { more: all });
  if (n) makeRoom(called, one.places[0].w);
  const wide = (w) => called.some((c) => c.since || c.below || textWidth(c.does) > w - 2 * PAD - endsWidth(c));
  const at = n && wide(one.places[0].w) ? lowAt(map, n, a, WORDS + 18, { more: all }) : one;
  if (at !== one) makeRoom(called, at.places[0].w);
  const grid = all ? olderAt(map, at, some.length) : null;
  const list = some.map((v, i) => {
    const preview = lookOf(st, ch, v);
    return { v, called: called[i], it: preview ? { node: ch.part.node, preview } : EMPTY, empty: !preview, key: `vrow:${v.id}`, ...(grid ?? at).places[i] };
  });
  return { ...at, list, grid, older: older ? { n: older, ...at.places[n - 1] } : null };
}

// A still's shape, read once it is decoded: its inside after any black bars are trimmed (canvas.js
// sets --fw and --fh, the inside's share of a 16 by 9 box, on a trimmed still), else the file's.
export function shapeOf(img) {
  if (!img || img._shapeAsked) return;
  img._shapeAsked = true;
  const mark = () => {
    const fw = parseFloat(img.style.getPropertyValue('--fw'));
    const fh = parseFloat(img.style.getPropertyValue('--fh'));
    const file = img.naturalWidth / Math.max(1, img.naturalHeight);
    const a = img.classList.contains('shaped') && fw && fh ? (fw / fh) * (16 / 9) : file;
    if (!(a > 0)) return;
    img.dataset.shape = a.toFixed(4);
    shapes.set(img.dataset.path, a);
    frames.set(img.dataset.path, file);
    tints.set(img.dataset.path, colourOf(img));
    // Told for every still decoded: another part may show the same still and wait on its shape.
    told?.();
  };
  img.decode().then(mark, () => {});
}
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

// Where he is: the chosen part and, in its versions row, the version chosen with Left and Right
// (versionsOf's order). On the film line the version is the one in the film.
//
// What waits for him there (next.js) is the thing in hand: the one he went to with J, else the first
// of the part's own in the same order; a held version's on the version itself. A thing about no part
// on the line is read with no part chosen (`part` null). Once he has answered, his answer stands in
// its place (`done`) until he goes elsewhere. A question in hand with pictures or answers to play has them in the row.
export function chosenOf(st) {
  const c = st.chap;
  const loose = c.loose ? (st.waiting ?? []).find((x) => x.key === c.loose) ?? postThing(st, c.loose) : null;
  if (loose || (c.loose && c.done)) {
    const key = `loose:${c.loose}`;
    const done = c.done ?? null;
    const thing = done ? null : loose;
    const list = picturesOf(loose);
    const down = c.focus === 'versions' && list.length > 0;
    const pick = down ? clamp(c.pick, 0, list.length - 1) : 0;
    const version = down ? list[pick] : null;
    const preview = version?.preview ?? null;
    return { part: null, index: -1, row: null, others: list, list, down, pick, version, inRow: false, thing, done, preview, playable: canPlay(preview), canUse: false, key: down ? `vrow:${version.id}` : key };
  }
  const p = st.row.parts?.[c.chosen];
  if (!p) return null;
  const node = p.node;
  // The versions an address compares (linked.js) stand alone beside the one in the film.
  const all = versionsOf(node);
  const own = c.only?.length ? { ...all, list: all.list.filter((v) => v === all.row || c.only.includes(v.branch)) } : all;
  const here = (st.waiting ?? []).filter((x) => x.part === p.id && !x.version);
  const asked = here.find((x) => x.key === c.thing) ?? (c.thing ? postThing(st, c.thing) : null) ?? here.find((x) => !x.stale) ?? here[0] ?? null;
  // His answer standing keeps the row it was given over. At a version that waits the row is the versions,
  // and, once he goes down from it, what its question plays.
  const atVersion = c.focus !== 'film' && ofVersion(c.done?.key ?? c.thing);
  const held = c.focus === 'answers' && own.list.length && !c.done ? holdThing(st, own.list[clamp(c.pick, 0, own.list.length - 1)], p) : null;
  const heldPlays = picturesOf(held);
  const pictures = heldPlays.length ? heldPlays : atVersion || c.only ? [] : picturesOf(c.done ? postThing(st, c.done.key) ?? answeredThing(node, c.done.key) : asked);
  const { row, others, list } = pictures.length ? { row: null, others: pictures, list: pictures } : own;
  const down = c.focus !== 'film' && list.length > 0;
  const pick = down ? clamp(heldPlays.length ? c.answer : c.pick, 0, list.length - 1) : 0;
  const version = down ? list[pick] : row ?? list[0] ?? null;
  const inRow = !!row && version === row;
  const key = down ? `vrow:${version.id}` : `part:${p.id}`;
  const done = c.done ?? null;
  // With no part open nothing is in hand: what waits on this one is gone to as the others are.
  const thing = done || !c.open ? null : heldPlays.length ? held : down ? (pictures.length ? asked : holdThing(st, version, p)) : asked ?? (inRow ? holdThing(st, version, p) : null);
  // What plays: the part as it plays in the film, else a version's own preview once built.
  // On the part itself, over the answers of a question, still the part.
  const preview = inRow || (!down && version?.asked) ? asItPlays(node, own.row) : builtPreview(version);
  const playable = canPlay(preview);
  const versionsChoice = node.choices.find((c2) => c2.kind === 'versions');
  // Any version but the one that is in the film; where none is, also the newest, which the part stands as.
  const there = inFilm(node) && (inRow || version?.id === node.playing);
  const canUse = !!version && !there && (down || !inFilm(node)) && !version.now && !version.post && !version.asked && (versionsChoice?.status === 'open' || (versionsChoice?.status === 'picked' && !!versionsChoice.ruling)) && version.state !== 'not built' && version.state !== 'building' && !version.waits && !(version.status === 'picked' && !inFilm(node)) && !(version.run && version.status !== 'open');
  // What Down leads to from a version that waits: what its question plays.
  const below = down && !pictures.length && thing ? picturesOf(thing) : [];
  return { part: p, index: c.chosen, row, others, list, down, pick, version, inRow, thing, done, preview, playable, canUse, key, below, ofHeld: heldPlays.length > 0 };
}
const asItPlays = (node, row) => (inFilm(node) || node.told ? node.preview ?? row?.preview ?? null : null);
const builtPreview = (v) => (v && v.state !== 'not built' ? v.preview ?? null : null);
// What a part's card plays: the part as it plays in the film, else its newest version's own preview; null for nothing.
export function partPlays(node) {
  const { row, list } = versionsOf(node);
  const p = row ? asItPlays(node, row) : builtPreview(list[0]);
  return canPlay(p) ? p : null;
}
// The film as Play film plays it: the parts in the film, in its order, each with what its card plays and where in the
// film it begins.
export function filmPlays(st) {
  let t = 0;
  return (st.row.parts ?? []).filter((p) => inFilm(p.node) || p.node.told).map((p) => { const at = t; t += p.length; return { id: p.id, name: p.node.name, preview: partPlays(p.node), at, length: p.length }; });
}
export const ready = (p) => p?.status === 'ready' && !!p.url;
// The version a part's card plays, the one in the film else its newest, and its shots read (shotsAsk) as the Shots page asks it.
export const playsOf = (st, part) => { const { row, list } = versionsOf(part.node); const version = row ?? list[0] ?? null; return { version, ask: shotsAsk(st, { version, part }) }; };
// While something plays: its shots read (app.js st.chap.play.shots, shot-at.js shotsRead), null while it is read,
// false where it could not be, undefined where nothing of it is asked.
const playRead = (st) => (st.chap.play?.shots ? st.chap.reads.get(st.chap.play.shots.ask) : undefined);
// Whether the place beside the player is the shot on screen's: while its read is on its way, and where it has shots.
const nowBeside = (st, ch) => !!st.chap.play && !(ch?.thing || ch?.done) && (playRead(st) === null || hasShots(st));
// Whether what plays has shots to show: a read that failed (false) or has none is as one with nothing in it.
export const hasShots = (st) => (playRead(st)?.list?.length ?? 0) > 0;
// The shot on screen in what plays, by its number in the read (app.js keeps it as the movie goes), with its place in
// the movie; null where none is.
export function shotNow(st) {
  const read = playRead(st);
  const i = st.chap.play?.shot ?? -1;
  const s = read && i >= 0 ? read.list[i] : null;
  return s ? { read, i, s, at: inMovie(s, { read, ...st.chap.play.shots }) } : null;
}
// Whether a thing in hand is of one version (next.js), by its key.
export const ofVersion = (key) => /^(hold|kept|lock):/.test(key ?? '');
// What waits at a version he is on: what it is held on, as it waits or as the version itself says; else
// what it broke of his. The one he came for, when several do.
function holdThing(st, version, p) {
  const own = version?.branch ? (st.waiting ?? []).filter((x) => x.version === version.branch) : [];
  const here = own.find((x) => x.key === st.chap.thing) ?? own[0] ?? null;
  if (here || !version?.waits) return here;
  const branch = verdictTarget({ down: true, version });
  if (!branch) return null;
  return { key: `hold:${branch}`, kind: 'hold', act: 'answer', part: p.id, scene: p.id, place: p.node.name, version: branch, who: version.waitsBy, time: version.waitsTime, stopped: true, stale: false, of: version };
}
// A post he opened that does not wait (next.js leaves it out): read at its part all the same.
export function postThing(st, key) {
  const post = /^post:/.test(key ?? '') ? st.posts?.get(key.slice(5)) ?? null : null;
  if (!post) return null;
  const part = partOf(st.film, st.row.parts ?? [], post.at);
  return { key, kind: 'post', act: st.chap.again === key && canChange(post) ? 'again' : 'read', part, scene: post.at ?? null, place: st.film.byId.get(part ?? post.at)?.name ?? st.title, version: null, who: post.by, time: post.time, stopped: false, stale: false, of: post };
}
// What a question shows in the versions' place: the pictures and films a post carries, each named for the
// answer it belongs to, else by its own label; or the answers of a decision that can be played.
export function picturesOf(x) {
  if (x?.kind === 'question') return answerPictures(x.of.id, x.of.shot, x.of.versions);
  if (x?.kind === 'hold') return answerPictures(x.version, x.of.waitsShot, x.of.waitsOptions);
  if (x?.kind !== 'post') return [];
  return x.of.media.filter((m) => m.poster && m.status !== 'held' && m.status !== 'gone').map((m) => {
    const id = `post:${x.of.id}:${m.n}`;
    const film = m.type !== 'image';
    return { id, post: x.of.id, n: m.n, label: x.of.options.find((o) => o.media.includes(m.n))?.label ?? m.label ?? x.of.title ?? '', branch: null, state: null, duration: m.duration, preview: { id, status: 'ready', url: film ? m.url : null, exp: null, ask: null } };
  });
}

// What a question plays, as the versions row shows a post's pictures (question-media.mjs): the shot it is
// about, then each answer with something to play, under its own words. An answer with nothing to play
// stands only under the question.
const canPlay = (p) => !!p?.id && p.status !== 'failed' && p.status !== 'none' && (!!p.ask || p.status === 'ready');
// One that could not be made keeps its place and says so.
const shows = (p) => canPlay(p) || (!!p?.id && p.status === 'failed');
function answerPictures(of, shot, answers) {
  const picture = (id, label, x) => ({ id: `answer:${of}:${id}`, post: of, asked: true, label, branch: null, state: null, duration: x.duration, preview: x.preview, song: x.song ?? null });
  return [
    ...(shot && shows(shot.preview) ? [{ ...picture('', shot.several ? 'The shots' : 'The shot', shot), shot: true }] : []),
    ...answers.filter((v) => !v.held && shows(v.preview)).map((v) => picture(v.id, v.label, v)),
  ];
}
// At the end of the words of one of them: where its song comes in, else how long it plays; while it is being made
// because he pressed Space, that.
const clockWords = (t) => { const s = Math.round(t); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
function playsWords(v, want) {
  if (want && want === v.preview?.id && v.preview.status !== 'ready') return 'Plays once it is made';
  if (v.preview?.status === 'failed') return 'Could not be made';
  if (v.song?.silent) return v.song.silent === 'on hold' ? 'Its song is on hold, not heard' : 'Its song has no file, not heard';
  if (v.song) return v.song.at === null ? 'The song alone' : v.song.at > 0 ? `Song comes in at ${clockWords(v.song.at)}` : 'Song from the start';
  return typeof v.duration === 'number' ? lengthWords(v.duration) : '';
}
// A decision he has just answered, which no longer waits, so that its answers stay in the row.
const answeredThing = (node, key) => { const of = /^question:/.test(key ?? '') ? node.choices.find((x) => x.id === key.slice(9)) : null; return of ? { key, kind: 'question', of } : null; };

// The shots read's ask for the chosen version (shots.mjs): a version cut0 keeps by its branch, the
// part as it plays now by the part; null for a version the read cannot name.
export function shotsAsk(st, ch) {
  const v = ch?.version;
  if (!v || v.post || !st.project) return null;
  const q = v.now ? { part: ch.part.id } : typeof v.branch === 'string' && v.branch ? { version: v.branch } : null;
  return q && new URLSearchParams({ project: st.project, ...q }).toString();
}

// What can be done where he is, and the two of it the corner shows. Everything here keeps its key; what
// acts on the version in hand stands as buttons in its card (factsOf), and the corner has the next thing
// that waits for him (next.js), the ask, and the way out.
const SEND = { ask: 'Send', verdict: 'Save', version: 'Plan', answer: 'Send', comment: 'Send' };
export function actsOf(st, ch) {
  const making = !!ch?.preview?.id && st.chap.want === ch.preview.id;
  return [
    ch?.canUse && { id: 'use', label: 'Use This Version' },
    ch?.playable && { id: 'play', label: making ? 'Plays once it is made' : 'Play' },
    (ch?.part && inFilm(ch.part.node) && (!ch.down || ch.inRow) ? st.project : (ch?.down || ch?.version?.state !== 'not built') && shotsAsk(st, ch)) && { id: 'shots', label: 'Shots' },
  ].filter(Boolean);
}
// whole: there is something to say of the whole film (film-about.js).
function commandsOf(st, ch, long, whole = false) {
  const show = (list, can, most = 2) => { const out = list.filter(Boolean).slice(0, most); out.can = [...can.filter(Boolean), ...out.map((c) => c.id)]; return out; };
  // While the small panel has the keys: what sends his words, and what closes it.
  if (st.ask?.on) {
    const agents = (st.ask.mode ?? 'ask') === 'ask';
    return show([{ id: 'send', keys: ['Return'], label: st.ask.mode === 'version' && agentFor(st, ch).lane ? 'Send' : SEND[st.ask.mode] ?? 'Send' }, { id: 'cancel', keys: ['Esc'], label: 'Close' }],
      [panelOf(st, ch).exchanges.length > 1 && 'earlier', agents && otherOf(st, ch) && 'to']);
  }
  if (st.chap.about) return show([{ id: 'escape', keys: ['Esc'], label: 'Close' }], ['movie']);
  // While something plays: to stand still or go on, and to close it; / asks about the place it stands at. In the film
  // the arrows go to the part before and after; where it waits for a part to be made, they are what goes on.
  const film = st.chap.film ? ['left', 'right'] : [];
  if (st.chap.play?.waits) return show([{ id: 'right', keys: ['←', '→'], label: 'Parts' }, { id: 'escape', keys: ['Esc'], label: 'Close' }], film);
  if (st.chap.play) return show([{ id: 'play', keys: ['Space'], label: st.chap.play.paused ? 'Play' : 'Pause' }, { id: 'escape', keys: ['Esc'], label: 'Close' }], [ch?.part && askTarget(st, ch) && 'ask', ...film]);
  const x = nextOf(st.waiting ?? [], { inHand: ch?.thing?.key ?? null, passed: st.chap.passed });
  const next = x && { id: 'next', keys: ['J'], label: nextLabel(x) };
  // At rest nothing is listed but what waits for him; once he goes by the keys, what opens the part he is on.
  if (!st.chap.open && !ch?.thing && !ch?.done) return show([next, st.partsUp && { id: 'escape', keys: ['Esc'], label: 'Cut' }, st.held && !st.partsUp && { id: 'review', keys: ['R'], label: 'Review' }, st.chap.keys && { id: 'shots', keys: ['Return'], label: 'Open' }, whole && { id: 'movie', keys: ['M'], label: 'Movie File' }], ['down', 'shots', whole && 'movie'], 3);
  const w = ch?.thing ? wordsHere(st, ch.thing) : null;
  const ask = ch?.part && askTarget(st, ch) && { id: 'ask', keys: ['/'], label: 'Ask' };
  // From something opened in the open part first back to it, then the part closes.
  const { again, said, older, why } = st.chap;
  const out = { id: 'escape', keys: ['Esc'], label: again || said || older || why ? 'Back' : 'Close' };
  return show([next || (!w?.words && ask), out], [...actsOf(st, ch).map((c) => c.id), ask && 'ask', w?.words && 'words', next && 'next', w?.other.reasons && 'reasons', long && 'why', 'up',
    ch?.list.length > (ch?.row ? 1 : 0) && 'down', verdictTarget(ch) && 'verdict', newVersionTarget(ch) && 'new', whole && 'movie']);
}
// The thing in hand as it reads, with what each answer sends.
export const wordsHere = (st, x) => wordsOf(x, { project: st.project, film: st.film, plans: st.plans, projects: st.projects });

const f2 = (v) => Math.round(v * 100) / 100;
const NS = 'http://www.w3.org/2000/svg';
function svgOf(tag, attrs, ...kids) {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  e.append(...kids);
  return e;
}
function linesIn(top, cls, before) {
  let svg = top.querySelector(`:scope > svg.${cls}`);
  if (!svg) { svg = svgOf('svg', { class: `film-lines ${cls}` }); top.insertBefore(svg, before ?? null); }
  return svg;
}

// One card (film-card.js), the same element for as long as its part or version is there; its still comes by
// itself once it is decoded (canvas.js still).
function cardIn(st, r, size, words, { cls = '', press, about = null, over = null }) {
  const key = `card:${r.key}`;
  let el = st.media.get(key);
  if (!el) {
    el = newCard(r.key);
    st.media.set(`pic:${r.key}`, el.lastElementChild);
    st.media.set(key, el);
  }
  const img = r.empty ? null : still(st, r);
  if (!r.empty) shapeOf(st.media.get(`still:${r.key}`));
  return drawCard(el, { r, size, fold: st.row.fold, cls, words, img, over, tint: img && known(tints, st, r.it), under: cls.startsWith('version'), press, about, moves: !!st.motion?.opened });
}
// The Play on a whole part's picture, where it has something to play and is not the open one, whose card of what is
// known has it; none while anything plays. Inside the card, which is a button itself, it is no button of its own.
function playOn(st, on, i, r) {
  const pv = !r.folded && st.row.open !== i && !st.chap.play ? partPlays(st.row.parts[i].node) : null;
  if (!pv) return null;
  let el = st.media.get(`play:${r.key}`);
  if (!el) st.media.set(`play:${r.key}`, el = h('span', { class: 'play-button picture-play' }));
  el.textContent = st.chap.want === pv.id && !ready(pv) ? 'Plays once it is made' : 'Play';
  el.onclick = (ev) => { ev.stopPropagation(); on.playPart(i); };
  return el;
}

// What stands at the end of a part's strip: what waits there for him, in ink; else how long it plays, where
// the name leaves room for it.
const WAITS = { kept: 'Kept shot gone', short: 'Kept shot shorter', lock: 'Not as locked', plan: 'Plan', pick: 'Choice', change: 'Change', question: 'Question', confirm: 'Confirm' };
const waitsAs = (x) => (x.act === 'confirm' ? 'confirm' : x.kind === 'hold' || x.kind === 'post' ? 'question' : x.kind === 'kept' && x.of.items.every((k) => k.state === 'shortened') ? 'short' : x.kind);
// What only a version that is not in the film broke: said at that version, never of the part, which plays
// it as he keeps it.
const stillPlays = (x) => (x.kind === 'kept' || x.kind === 'lock') && x.of.items.every((k) => k.film === true);
// Not in the film while other parts are: where nothing is yet, it is true of all of them and said of none.
const outOf = (st, node) => !inFilm(node) && !node.told && st.row.parts.some((p) => inFilm(p.node));
function stripOf(st, part, w, open = false) {
  const { node } = part;
  const room = w - 2 * PAD;
  const name = textWidth(node.name, 500);
  const waits = (st.waiting ?? []).find((x) => x.part === node.id && !x.stale && !stillPlays(x));
  const end = waits ? WAITS[waitsAs(waits)] : outOf(st, node) ? 'Not in the Film' : part.length > 0 ? clockWords(part.length) : null;
  const word = waits || outOf(st, node);
  const fits = end && (word ? room - smallWidth(end) - 12 > 48 : name + 12 + smallWidth(end) <= room);
  // Open, which of its versions is the one in the film, whichever he looks at: as much of it as the name leaves room
  // for, a long name of words cut at its end.
  const row = open && inFilm(node) ? currentOf(node) : null;
  const number = row && !row.now ? numberOf(row, node.name) : null;
  const before = ['In the Film Now, ', 'In the Film, '];
  const is = number && (before.map((t) => t + number).concat(isNumber(number) ? number : []).find((t) => name + 12 + smallWidth(t) <= room)
    ?? before.filter((t) => !isNumber(number) && name + 12 + smallWidth(t) + 40 <= room).map((t) => t + number)[0]);
  return is ? cardWords(node.name, is, { film: true }) : cardWords(node.name, fits ? end : null, { waits: !!waits });
}

// The film: its cards, and its line through them.
function drawFilm(st, on, ch, layer, svg) {
  const row = st.row;
  const { card } = row;
  const cards = row.items.map((r, i) => cardIn(st, r, card, stripOf(st, row.parts[i], r.w - (r.folded ? row.fold.name : 0), row.open === i), {
    cls: `part${outOf(st, row.parts[i].node) ? ' out' : ''}${row.open === i ? ' open' : ''}${card.strip > 40 && !r.folded ? ' two' : ''}`, press: () => on.part(i), about: row.parts[i].node.name, over: playOn(st, on, i, r) }));
  // At the height of the pictures' middle.
  const mid = (r) => r.y + (r.folded ? r.h / 2 : card.strip + card.ph / 2);
  // Each row's pieces together, so that they go down with its cards.
  const groups = Array.from({ length: row.rows }, () => svgOf('g', {}));
  row.items.forEach((r, i) => {
    const z = row.items[i + 1];
    if (!z) return;
    const y = f2(mid(r));
    const cls = inFilm(row.parts[i].node) && inFilm(row.parts[i + 1].node) ? 'join film' : 'join';
    const put = (at, x0, x1, yy) => groups[at].append(svgOf('path', { class: cls, 'data-from': i, d: `M ${f2(x0)} ${yy} H ${f2(x1)}` }));
    if (z.row === r.row) put(r.row, r.x + r.w, z.x, y);
    else { put(r.row, r.x + r.w, r.x + r.w + TURN, y); put(z.row, z.x - TURN, z.x, f2(mid(z))); }
  });
  svg.replaceChildren(...groups);
  groups.forEach((g, k) => {
    const first = row.items.find((r) => r.row === k);
    const y = first && mid(first);
    const was = (st.rowsAt ??= [])[k];
    st.rowsAt[k] = y;
    if (was != null && Math.abs(was - y) > 1 && st.motion?.opened) g.animate([{ transform: `translateY(${was - y}px)` }, { transform: 'none' }], { duration: MOVE.open, easing: OUT });
  });
  return cards;
}
// How far the film's line goes on past the last card of a row, and comes in before the first of the next.
const TURN = 24;

const versionStrip = ({ called: { does, number, news, since, below } }) => [h('span', { class: 'card-does', text: does }), news && h('span', { class: 'card-end waits', text: news }), number && h('span', { class: 'card-end', text: number }), (since || below) && h('span', { class: 'card-low' }, below && h('span', { class: 'card-end waits', text: below }), since && h('span', { class: 'card-since', text: since }))];
// What changed from the version before to this one, in what cut0 measured of both; where that says nothing, when
// it was made.
function sinceWords(v, before, a, b) {
  if (a?.shots > 0 && b?.shots > 0) {
    const shots = a.shots - b.shots;
    const s = Math.round((a.duration_s ?? 0) - (b.duration_s ?? 0));
    const t = [shots && `${Math.abs(shots)} ${Math.abs(shots) === 1 ? 'shot' : 'shots'} ${shots < 0 ? 'fewer' : 'more'}`, s && `${lengthWords(Math.abs(s))} ${s < 0 ? 'shorter' : 'longer'}`].filter(Boolean).join(', ');
    if (t) return t;
  }
  const at = new Date(v.time ?? v.saved ?? '');
  return Number.isFinite(at.getTime()) ? `${dayOf(v.time ?? v.saved)}, ${at.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}` : dayOf(v.date);
}
// What is news about a version, else nothing: what waits there for him, what it broke of his, that the chat that made it is at work
// on this part now, or that it came since he last looked (app.js `seen`).
function newsOf(st, ch, v) {
  const waits = v.branch && (st.waiting ?? []).find((x) => x.part === ch.part.id && x.version === v.branch);
  if (waits) return WAITS[waitsAs(waits)];
  if (v.waits) return WAITS.question;
  if (v.broke) return v.broke[1];
  if (v.lane && (st.agents?.view()?.working ?? []).some((x) => x.lane === v.lane && x.part === ch.part.node.name)) return 'Working Now';
  return st.seen && Date.parse(v.time ?? v.saved ?? '') > st.seen ? 'New' : null;
}
// The lines of the open part, from a dot in the middle of its card's foot down, along, and onto the top of what
// hangs from it: grey to each version that is not in the film, and over them, in the film's blue, to the card
// of the one that is. While he looks at another that card is grey as the others are: the blue stays with the
// part above, and is drawn down again when he puts that version in the film.
const ROUTES = { grey: 24, blue: 12, round: 10 };
function drawLines(st, svg, ends, card) {
  const row = st.row;
  const p = row.items[row.open];
  if (!p || (!ends.length && !card)) { st.blueTo = null; return svg.replaceChildren(); }
  const x0 = p.x + p.w / 2;
  const { foot: y0, top: y2 } = row.low;
  const route = (x1, y) => {
    const side = Math.sign(x1 - x0);
    const c = Math.min(ROUTES.round, Math.abs(x1 - x0) / 2, y - y0, y2 - y);
    return Math.abs(x1 - x0) < 2 ? `M ${f2(x0)} ${f2(y0)} V ${f2(y2)}`
      : `M ${f2(x0)} ${f2(y0)} V ${f2(y - c)} Q ${f2(x0)} ${f2(y)} ${f2(x0 + side * c)} ${f2(y)} H ${f2(x1 - side * c)} Q ${f2(x1)} ${f2(y)} ${f2(x1)} ${f2(y + c)} V ${f2(y2)}`;
  };
  const greys = ends.map(({ x, key }) => svgOf('path', { class: 'route', 'data-to': key, d: route(x, y0 + ROUTES.grey) }));
  const known = card && svgOf('path', { class: `route${card.film ? ' film' : ''}`, 'data-to': 'known', d: route(card.x, y0 + ROUTES.blue) });
  // While the blue is drawn down to a version just put in the film, the grey it had stands under it.
  const moved = card?.film && st.blueTo && st.blueTo.part === card.part && st.blueTo.version !== card.film;
  const was = moved ? svgOf('path', { class: 'route', d: known.getAttribute('d') }) : null;
  svg.replaceChildren(...[...greys, was, known].filter(Boolean), svgOf('circle', { class: 'film', cx: f2(x0), cy: f2(y0), r: 3.5 }));
  for (const path of [...greys, known].filter(Boolean)) drawOn(path, { duration: MOVE.fork, easing: OUT }, st.motion?.forkAt);
  if (moved) known.animate([{ strokeDasharray: known.getTotalLength(), strokeDashoffset: known.getTotalLength() }, { strokeDasharray: known.getTotalLength(), strokeDashoffset: 0 }], { duration: MOVE.joins, easing: OUT });
  if (card?.film) st.blueTo = { part: card.part, version: card.film };
}

// The page at rest, or after a change.
export function renderChapters(root, st, on) {
  const { row } = st;
  root.classList.add('chapters');
  // The parts in the film's order, the one he is on and whether it is open, for a reader of the page.
  Object.assign(root.dataset, { parts: (row.parts ?? []).map((x) => x.id).join(' '), chosen: String(st.chap.chosen), agents: String(st.agentsToday ?? 0) });
  let top = root.querySelector(':scope > .plane');
  if (!top) {
    // A press on the ground closes what is open.
    top = h('div', { class: 'plane', onclick: (ev) => { if (ev.target.matches('.plane, .film-cards, .film-older, .older-high, .chapter-fixed, .films, .films-box, .films-high')) on.ground(); } });
    root.replaceChildren(top);
  }
  // First as deep as the window lets the open place be; what stands in it then says how deep it is.
  const none = !st.chap.open && !!st.chap.loose;
  openRow(row, st.chap.open ? st.chap.chosen : -1, { under: none });
  const ch = chosenOf(st);
  const { band, low } = row;
  root.dataset.focus = !low ? 'rest' : ch?.down && !ch.inRow ? 'versions' : 'film';
  root.toggleAttribute('data-asking', !!ch?.thing && ch.thing.act !== 'read');
  root.toggleAttribute('data-playing', !!st.chap.play);
  const under = low && ch?.part ? lowOf(st, ch) : null;

  // What is known of the version in hand; what waits for him there, or his answer, in its place.
  let facts = top.querySelector(':scope > .film-known');
  const place = under?.facts ?? (ch && !ch.part && low ? { x: band.left, y: low.top, w: 400, most: low.high } : null);
  const beside = !!st.chap.play && !!(ch?.thing || ch?.done);
  if (place && ch) {
    const about = [ch.key, ch.thing?.key, ch.done?.key, st.chap.said].join(' ');
    const at0 = facts?.querySelector('.fits')?.scrollTop ?? 0;
    if (!facts) facts = top.appendChild(h('section', { class: 'film-facts film-known' }));
    fill(facts, ch.thing || ch.done ? [readingOf(st, ch, on), ch.thing && ch.part ? actsRow(st, ch, on) : null] : factsOf(st, ch, on), about);
    // What is asked stays in view beside what plays of it.
    const at = beside ? { x: band.right - ASIDE, y: band.top, w: ASIDE, most: band.keysTop - 16 - band.top } : place;
    facts.classList.toggle('beside', beside);
    facts.classList.toggle('scrolls', !!st.chap.said);
    Object.assign(facts.style, { left: `${f2(at.x)}px`, top: `${f2(at.y)}px`, width: `${f2(at.w)}px`, maxHeight: `${f2(at.most)}px` });
    fitFacts(facts, at0);
    // As deep as the deepest since the part was opened, so that the rows after it stand still while he goes
    // from version to version.
    const of = `${ch.part?.id ?? ''} ${innerWidth} ${innerHeight}`;
    const deep = under?.under ? place.y - low.top + facts.offsetHeight : Math.max(facts.offsetHeight, under?.grid ? low.high : under?.card?.h ?? 0);
    if (!beside || !st.deep) st.deep = { of, px: st.deep?.of === of ? Math.max(st.deep.px, deep) : deep };
    openRow(row, row.open, { under: none, need: st.deep.px });
    carried(facts, [{ opacity: 0 }, { opacity: 1 }], { id: 'rise', duration: MOVE.rise, easing: OUT }, st.motion?.forkAt);
  } else { facts?.remove(); facts = null; st.deep = null; }
  // While a part plays and no question is in hand: the shot on screen, in the place beside the player.
  let now = top.querySelector(':scope > .film-now');
  const side = nowBeside(st, ch);
  if (side) {
    now ??= top.appendChild(h('section', { class: 'film-facts beside film-now', 'aria-live': 'polite' }));
    const n = shotNow(st);
    fill(now, n ? nowOf(st, n) : [], n ? `${st.chap.play.shots.ask} ${n.i}` : 'none');
    for (const el of now.querySelectorAll('[data-lines]')) toLines(el, Number(el.dataset.lines));
    Object.assign(now.style, { left: `${f2(band.right - nowWide())}px`, top: `${f2(band.top)}px`, width: `${nowWide()}px`, maxHeight: `${f2(band.keysTop - 16 - band.top)}px` });
  } else { now?.remove(); now = null; }

  const layer = top.querySelector(':scope > .film-cards') ?? top.insertBefore(h('div', { class: 'film-cards' }), top.firstChild);
  const cards = drawFilm(st, on, ch, layer, linesIn(top, 'film-joins', layer));
  const olders = [];
  if (under) {
    for (const r of under.list) (under.grid ? olders : cards).push(cardIn(st, r, under.card, versionStrip(r), { cls: 'version', press: () => on.version(r.v.id) }));
    if (under.older) {
      const { n, x, y, w, h: hh } = under.older;
      const el = h('button', { class: 'card older', type: 'button', onclick: () => on.older() }, h('span', { class: 'card-does', text: `${n} older` }));
      Object.assign(el.style, { left: `${f2(x)}px`, top: `${f2(y)}px`, width: `${f2(w)}px`, height: `${f2(hh)}px` });
      el.style.setProperty('--r', `${f2(cornerOf(w))}px`);
      cards.push(el);
    }
  }
  const box = olders.length ? olderBox(layer, under.grid, olders) : null;
  if (box) cards.push(box);
  fill(layer, cards);
  const kept = new Set([...cards, ...olders]);
  for (const [k, el] of st.media) if (k.startsWith('card:') && !kept.has(el)) { st.media.delete(k); st.media.delete(`pic:${k.slice(5)}`); st.media.delete(`play:${k.slice(5)}`); el.remove(); }
  if (under) for (const el of cards.slice(row.items.length)) carried(el, [{ opacity: 0, transform: `translateY(${-MOVE.rising}px)` }, { opacity: 1, transform: 'none' }], { id: 'rise', duration: MOVE.rise, easing: OUT }, st.motion?.forkAt);
  const tops = under?.grid ? under.list.slice(0, under.places.length).map((r) => ({ ...r, x: r.x + under.grid.box.x })) : under?.list ?? [];
  const inTheFilm = !!ch?.part && inFilm(ch.part.node) && ch.version === ch.row;
  drawLines(st, linesIn(top, 'film-routes', layer.nextSibling), [...tops, ...(under?.older ? [{ ...under.older, key: 'older' }] : [])].map((r) => ({ x: r.x + r.w / 2, key: r.key })),
    under && facts && !under.under ? { x: place.x + place.w / 2, part: ch.part.id, film: inTheFilm ? ch.version?.id ?? ch.part.id : null } : null);

  // The brackets: on the version in hand, else on the open part, or on the one the keys are on.
  const inHand = under?.list.find((r) => ch.down && r.v === ch.version) ?? null;
  if (box) brackets(box.firstChild, inHand && { ...inHand, x: inHand.x + MARK_OUT, y: inHand.y + MARK_OUT }, inHand?.key);
  const at = box && inHand ? null : inHand ?? ((low ? ch?.part : st.chap.keys) ? row.items[st.chap.chosen] : null);
  const mark = brackets(top, at ?? null, at?.key);
  // Where the brackets stand they say where the keys are too.
  st.media.get(`card:${(inHand ?? at)?.key}`)?.classList.add('held');

  // Outside the film: its name, with what is known of the whole of it behind it, and its length in the top
  // line; the commands bottom right.
  const fixed = top.querySelector(':scope > .chapter-fixed') ?? top.appendChild(h('div', { class: 'chapter-fixed' }, h('div', {}), h('div', {}), h('p', { class: 'film-says' })));
  const [lineAt, barAt, saysAt] = fixed.children;
  // What cut0 has to say with no card open to say it in: at the left of the commands.
  saysAt.textContent = facts ? '' : st.said ?? '';
  Object.assign(saysAt.style, { left: `${f2(band.left)}px`, top: `${f2(band.keysTop)}px` });
  const length = st.film ? filmLength(st.film) : 0;
  const about = aboutRows(st, placedIn(st), on);
  const all = st.chap.about === 'films';
  const whole = !all && filmPlays(st).some((x) => x.preview) ? h('button', { class: 'play-button', type: 'button', text: 'Play Film', onmousedown: (ev) => ev.preventDefault(), onclick: () => on.playFilm() }) : null;
  frameLine(lineAt, band.fr, [on.tabs.draw(filmName(st, about, on)), ...(length > 0 ? [h('span', { class: 'frame-count', text: lengthWords(length) })] : [])], viewsRow(all ? 'films' : on.over?.() ?? 'film'), whole);
  st.agentsToday = st.agents?.view()?.today ?? 0;
  const context = facts?.querySelector('.reading-context') ?? null;
  const cmds = on.films && filmsOver(st) ? on.films.commands() : commandsOf(st, ch, !!context && (st.chap.why || !context.offsetHeight || context.scrollHeight > context.clientHeight + 1), about.length > 0);
  st.chap.shown = new Set(cmds.can);
  frameBar(barAt, band.fr, cmds, (id) => on.chapter?.(id), [ch?.key, ch?.thing?.key, ch?.done?.key].join(' '));

  // The ask opens in the place of what is known; his own words on what is asked, under the question or, where
  // there is no room for that, beside it, so that it can be read while he answers.
  const low16 = band.keysTop - 16;
  const answers = !!wordsFor(st, ch);
  const after = place && facts ? place.y + facts.offsetHeight + 12 : 0;
  const spot = !place || !ch ? null : !answers ? { x: place.x, y: place.y, w: place.w, most: low16 - place.y }
    : low16 - after >= 120 ? { x: place.x, y: after, w: place.w, most: low16 - after } : besideOf(band, place, low16);
  const ask = renderAskPanel(top, st, on, wordsFor(st, ch) ?? askTarget(st, ch), askPlace(st, ch, spot, calmNow()));
  if (facts) facts.style.visibility = st.ask.on && !answers ? 'hidden' : '';
  const behind = drawBehind(top, st, about, on, band);
  const player = playerOf(top, st, ch, on, box && inHand ? { ...inHand, x: inHand.x + under.grid.box.x, y: inHand.y + under.grid.box.y - box.scrollTop } : at, side);
  const stay = new Set([layer, fixed, facts, now, ask, ...behind, player, mark, ...top.querySelectorAll(':scope > svg')]);
  for (const el of [...top.children]) if (!stay.has(el)) el.remove();
}
// Beside what is asked, on the side with more room.
function besideOf(band, place, end) {
  const [left, right] = [place.x - 14 - band.left, band.right - place.x - place.w - 14];
  const w = Math.min(ASIDE, Math.max(left, right));
  return { x: right >= w ? place.x + place.w + 14 : place.x - 14 - w, y: place.y, w, most: end - place.y };
}
// The older versions scroll in their own place, with the brackets' room around them.
function olderBox(layer, { box, high }, cards) {
  const el = layer.querySelector(':scope > .film-older') ?? h('div', { class: 'film-older' }, h('div', { class: 'older-high' }));
  Object.assign(el.style, { left: `${f2(box.x - MARK_OUT)}px`, top: `${f2(box.y - MARK_OUT)}px`, width: `${f2(box.w + 2 * MARK_OUT)}px`, height: `${f2(box.h + 2 * MARK_OUT)}px` });
  const inside = el.firstChild;
  inside.style.height = `${f2(high + 2 * MARK_OUT)}px`;
  fill(inside, [...cards, inside.querySelector(':scope > .chapter-mark')].filter(Boolean));
  for (const c of cards) { c.style.translate = `${MARK_OUT}px ${MARK_OUT}px`; }
  return el;
}
// How many lines each of the shot's words may take beside the player before it is cut (toLines): the heading three.
const LINES = { why: '4', technique: '2', also: '2', 'agent-technique': '2' };
// The shot on screen as the Shots page reads it (shots.js wordsOf): what it is as the heading, else its clip's name,
// else its number; which of how many and where it starts in what plays; then its rows, each only where the shot has
// it: its techniques, why it is there, each standing rule of his it breaks, in the rule's own words (app.js playsRules).
function nowOf(st, { read, i, s, at }) {
  const name = said(s.what) ?? (typeof s.clip === 'string' ? plain(st.labels?.get(s.clip)) : null) ?? `Shot ${i + 1}`;
  const why = toldOf(s.why) ?? (keptBack(s.why) ? [{ text: KEPT_BACK, pale: true }] : null);
  const broke = st.chap.reads.get(`rules ${st.chap.play.shots.ask}`)?.get(s.index) ?? [];
  const rows = [...techniquesOf(read, s), ['Why', why, 'why'], ...broke.map((text) => ['Breaks', [{ text, fault: true }], 'breaks'])].filter(([, v]) => v?.length);
  // Its time as the player's foot says it, in whole seconds gone: while the film plays the film's, from where the part
  // starts in it; else the part's own.
  const from = st.chap.film ? filmPlays(st).find((x) => x.id === st.chap.film.id)?.at ?? 0 : 0;
  const when = (t) => stamp(read.fine ? t : Math.floor(t + 1e-6), read.fine);
  const piece = (x) => (typeof x === 'string' ? x : h(x.name ? 'b' : 'span', { class: x.name ? 'named' : x.fault ? 'fault' : 'pale', text: x.text }));
  return [
    h('header', { class: 'facts-head' }, h('p', { class: 'facts-name', 'data-lines': '3', text: name }), h('p', { class: 'facts-small', text: [`Shot ${i + 1} of ${read.total}`, at ? when(from + at[0]) : null].filter(Boolean).join(', ') })),
    rows.length ? h('dl', { class: 'facts-rows whole' }, ...rows.map(([k, v, id]) => h('div', { 'data-row': id }, h('dt', { text: k }), h('dd', { 'data-lines': LINES[id] ?? null }, ...[v].flat().map(piece))))) : null,
  ].filter(Boolean);
}
// Words longer than `lines` lines, cut after the last whole word that leaves room for the three dots. The words it
// holds are the last of `el`; its whole words stand on the Shots page.
function toLines(el, lines) {
  const words = [...el.childNodes].findLast((x) => x.nodeType === 3 && x.data.trim());
  const most = lines * parseFloat(getComputedStyle(el).lineHeight) + 1;
  if (!words || el.scrollHeight <= most) return;
  const all = words.data.split(/(?<=\s)/);
  let [lo, hi] = [0, all.length - 1];
  const at = (k) => { words.data = `${all.slice(0, k).join('').replace(/[\s,;:.]+$/, '')}\u2026`; return el.scrollHeight <= most; };
  while (lo < hi) { const k = Math.ceil((lo + hi) / 2); if (at(k)) lo = k; else hi = k - 1; }
  at(lo);
}
// What plays, over the film. `r`: the card it grows out of; `aside`: the place beside it is taken.
function playerOf(top, st, ch, on, r, aside = false) {
  const { band, card } = st.row;
  const v = ch?.version;
  const own = !!ch?.part && (ch.inRow || v === ch.row);
  // In the film: where this part stands in it, and the film's own clock.
  const film = st.chap.film && ch?.part ? filmPlays(st) : null;
  const k = film ? film.findIndex((x) => x.id === ch.part.id) : -1;
  const end = k < 0 ? [own && inFilm(ch.part.node) ? 'In the Film Now' : null, v && ch.part && !v.post ? numberOf(v, ch.part.node.name) : null].filter(Boolean).join(', ')
    : st.chap.play?.waits ? 'Plays once it is made' : `${k + 1} of ${film.length}`;
  return drawPlayer(top, st.chap.play, { box: { x: band.left, y: band.top, w: band.right - band.left - (ch?.thing || ch?.done ? ASIDE + 24 : aside ? nowWide() + 24 : 0), h: band.keysTop - 16 - band.top }, shape: (r && shapeKnown(st, r.it)) ?? card.pw / card.ph,
    words: { part: ch?.part?.node.name ?? ch?.thing?.place ?? '', does: v && !v.post && ch.part ? calledOf(v, ch.part.node.name, own ? null : againstOf(st, ch, v)).does : v?.label, end },
    film: k < 0 ? null : { at: film[k].at, long: film.at(-1).at + film.at(-1).length },
    from: r, still: r ? st.media.get(`still:${r.key}`)?.src ?? null : null, press: (id) => on.chapter?.(id), scrub: on.scrub, shots: hasShots(st) });
}
// The part a saying falls in: 'film' for the whole of it.
const placedIn = (st) => (x) => (x.part === 'film' ? 'film' : x.post ? (st.posts?.has(x.post) ? partOf(st.film, st.row.parts ?? [], st.posts.get(x.post).at) ?? 'film' : null) : partOf(st.film, st.row.parts ?? [], x.part));

// The first picture of what the thing in hand plays, as a place of the row has one: the place's own where
// its picture is that, else one kept beside it. null when the preview carries no request (a finished movie).
export function ownStill(st, ch, vrow) {
  const p = ch?.preview;
  if (!p?.id || !p.ask) return null;
  const r = ch.down ? vrow.find((x) => x.key === ch.key) : st.row.byKey.get(ch.key);
  return r && !r.empty && previewOf(r.it)?.id === p.id ? r : { key: `own:${p.id}`, it: { node: null, preview: p } };
}

// The picture of a shot a question is about (question.js), asked as the film's own stills are, by the id
// a version's first differing shot has (lookOf).
const previewFor = (ask) => ({ id: `shot:${ask.of.asset}@${ask.of.in}`, status: 'ready', url: null, exp: null, ask });
function askedStill(st, ask, place) {
  const preview = previewFor(ask);
  const key = `${place}:${preview.id}`;
  const img = still(st, { key, it: { node: null, preview } });
  shapeOf(st.media.get(`still:${key}`));
  return img;
}
export const askedStills = (st, ch) => (ch?.thing ? (wordsHere(st, ch.thing).pictures ?? []).map(previewFor) : []);

// The chat his words go to by name, among those connected to this film (an ask that names nobody reaches
// no inbox): the one that made the version in hand, else the one that works on this part now, else the
// one that made what the part plays, else the one cut0 heard from last. null while none is connected.
export function chatOf(st, ch, working = st.agents?.view()?.working ?? []) {
  const on = new Map((st.read?.connected ?? []).map((c) => [c.lane, c]));
  if (!on.size) return null;
  const lanes = new Map((st.agents?.lanes() ?? []).map((l) => [l.lane, l]));
  const maker = on.get(ch?.version?.lane)?.lane;
  const here = working.find((x) => on.has(x.lane) && x.part && x.part === ch?.part?.node.name)?.lane;
  const heard = (c) => [lanes.get(c.lane)?.last_call, c.since].filter(Boolean).sort().at(-1) ?? '';
  const lane = (ch?.down ? maker ?? here : here ?? maker) ?? [...on.values()].sort((a, b) => heard(b).localeCompare(heard(a)))[0].lane;
  return { lane, name: st.agents?.titleOf(lane) ?? calledBy(on.get(lane).by?.name, lane) ?? 'the chat', model: modelName(lanes.get(lane)?.model) ?? null };
}
const UNSAID = 'no model named';
// The agent his words go to: the chat connected to this film by name, or the one at work on this part, by its
// task's name, or the only one that can ask cut0 next; each with the model it said it runs, if it said. Else they
// wait: for the next chat that asks cut0 (`next`, kept.js receiverOf), or for nobody yet (`none`, no name).
export function agentFor(st, ch) {
  const node = ch?.part?.node;
  const all = st.agents?.view()?.working ?? [];
  const here = all.find((x) => node && x.part && x.part === node.name) ?? null;
  const chat = chatOf(st, ch, all);
  // One that works here with no key of its own is reached by its part, not by name.
  if (chat && (!here || ch.down || chat.lane === here.lane)) return { kind: 'agent', ...chat, model: chat.model ?? UNSAID };
  if (here) return { kind: 'agent', name: here.title, model: modelName(here.model) ?? UNSAID };
  const next = hearsOf(st)({ scene: node?.id ?? null });
  const only = next?.lane ? st.agents.titleOf(next.lane) : null;
  if (only) return { kind: 'agent', lane: next.lane, name: only, model: modelName(st.agents.lanes().find((l) => l.lane === next.lane)?.model) ?? UNSAID };
  return { kind: 'agent', name: next?.name ?? null, model: next?.of ? `${next.of} chats` : null, next: !!next?.name, none: !next?.name };
}
// Who an ask can go to, two at most, Tab between them, the first unless he says otherwise: the agent, and a
// new run of cut0's own agent, which knows what cut0 holds about this film. Only who is there to answer:
// with no chat connected cut0's own alone, and that only where cut0 can start it.
export function receiversOf(st, ch) {
  const agent = agentFor(st, ch);
  const own = st.cost?.can_start === false ? null : { kind: 'cut0', name: OWN, model: ownModel(st) };
  return agent.none && own ? [own] : [agent, own].filter(Boolean);
}
export const receiverNow = (st, ch) => { const all = receiversOf(st, ch); return all[Math.min(st.ask.to ?? 0, all.length - 1)]; };
// Who an ask already sent waits for, as the version page says it of one (kept.js), from the lanes as
// last read: its name is the one its versions carry, else its task's. null before they are read.
function hearsOf(st) {
  const lanes = st.agents?.lanes() ?? null;
  const names = makersOf(st.film);
  return (ask) => lanes && hearerOf(ask, { root: st.film.root.id, lanes, project: st.project, nameOf: (lane) => names.get(lane) ?? st.agents.titleOf(lane) });
}
// The receiver Tab switches to, named for the command row (a long task name cut to fit), or null with one.
function otherOf(st, ch) {
  const all = receiversOf(st, ch);
  return all.length < 2 ? null : cut(all[st.ask.to ? 0 : 1].name);
}
// The model cut0's own agent runs, as its last run said it; before the first, whose it is.
function ownModel(st) {
  const last = (st.runs ?? []).find((r) => r.model);
  if (last) return modelName(last.model);
  const paid = st.cost?.paid;
  return paid?.free ? null : paid?.account ?? paid?.program ?? null;
}
// What the panel holds for the chosen thing: what it is about, who gets it, and its exchanges
// (the asks and runs about the part, or the version's last verdict).
function panelOf(st, ch) {
  const mode = st.ask.mode ?? 'ask';
  // His own words on a post: the place it is about, and nothing else.
  if (mode === 'answer' || mode === 'comment') return { about: ch.thing?.place ?? ch.part?.node.name ?? st.title ?? '', to: null, exchanges: [] };
  const node = ch.part.node;
  const v = ch.down ? ch.version : null;
  const to = mode === 'ask' ? receiverNow(st, ch) : agentFor(st, ch);
  let exchanges = [];
  // A verdict shows no exchange: the facts row Verdict beside it says the current one.
  if (mode === 'ask') exchanges = exchangesOf(st, node.id, askedBy(st));
  // An ask made at a place in what played says which, so that "here" is seen to be it.
  const at = mode === 'ask' && st.ask.stood ? ` at ${Math.floor(st.ask.stood.s / 60)}:${String(Math.floor(st.ask.stood.s % 60)).padStart(2, '0')}` : '';
  return { about: `${v && mode !== 'version' ? v.label : node.name}${at}`, to, exchanges, cost: mode === 'ask' && to.kind === 'cut0' ? costWords(st.cost) : null };
}
// Who answers, on whose account and up to how much, in the engine's one line (run-cost.mjs), or that none
// can: nothing while it is being read, and said when it could not be.
const costWords = (c) => (c === undefined ? null : !c ? 'What it may cost could not be read' : c.paid?.short ?? null);
// What his own words go to while the panel is open on something that waits, else null.
const wordsFor = (st, ch) => (ch?.thing && ['answer', 'comment'].includes(st.ask.mode) ? { thing: ch.thing.key } : null);
// Where the panel sits: in the place of what is known of the version in hand. The same for every use.
function askPlace(st, ch, spot, calm) {
  if (!ch || !st.ask.on || !spot) return { calm };
  return { place: { ...spot, hangs: true }, calm, ...panelOf(st, ch) };
}
// A day as "16 Dec" (a bare date is read as that day wherever he is), or null.
export function dayOf(s) {
  if (typeof s !== 'string' || !s) return null;
  const bare = /^\d{4}-\d{2}-\d{2}$/.test(s);
  const d = new Date(bare ? `${s}T00:00:00Z` : s);
  return Number.isFinite(d.getTime()) ? d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(bare ? { timeZone: 'UTC' } : {}) }) : null;
}
// What is known of the version in hand, in one card named as the version is, for what it does: why it was
// made, what it changes against the one in the film, the techniques in it; a row with nothing to say
// is not there. Then what can be done.
const WHY_HIDDEN = 'Hidden until picked';
// What he said of this version, his verdict on it among it, and at the one in the film what he said of
// the whole part, the newest first.
const saidHere = (st, ch, v, own) => {
  const at = { part: ch.part.id, placed: placedIn(st) };
  const all = st.sayings ?? [];
  const { status, text, by, at: time } = v.verdict ?? {};
  const called = by === 'you' ? VERDICTS.find(([k]) => k === status)?.[1] : null;
  return [...(called ? [{ id: `verdict:${v.id}`, time, text: text ? `${called}. ${text}` : called }] : []), ...(v.branch ? saidOfPart(all, { ...at, version: v.branch }) : []), ...(own ? saidOfPart(all, at).filter((x) => !x.version) : [])].sort((a, b) => String(b.time ?? '').localeCompare(String(a.time ?? '')));
};
// All of it, whole, each with its day, in the place of what is known.
const allSaid = (ch, said) => [
  h('header', { class: 'facts-head' }, h('p', { class: 'facts-name', text: `You said of ${ch.part.node.name}` })),
  h('dl', { class: 'facts-rows whole' }, ...said.map((x) => h('div', { 'data-said': x.id }, h('dt', { text: dayOf(x.time) ?? '' }), h('dd', {}, x.question ? h('p', { class: 'said-of', text: x.question }) : null, h('p', { text: x.text }))))),
];
// The newest of it: where it became something learned (the read of what he learned),
// a press opens that entry. A note whose version cut0 only guessed stands on none, and one from an earlier
// film not here.
function noteOn(st, ch, v, said, on) {
  const here = (x) => x.note?.words && x.note.guess !== true && x.note.version?.id && [v.branch, v.id].includes(x.note.version.id) && (!x.from_film?.id || x.from_film.id === st.project);
  const e = (st.learned?.entries ?? []).filter(here).sort((a, b) => String(b.note.at ?? '').localeCompare(String(a.note.at ?? '')))[0];
  if (!e && said.length < 2) return said[0]?.text ?? null;
  if (!e) return [h('p', { text: said[0].text }), h('button', { class: 'said-more', type: 'button', onclick: () => on.chapter?.('said'), text: `and ${said.length - 1} more` })];
  return h('button', { class: 'facts-note', type: 'button', 'data-learned': e.id, onclick: () => on.learned?.(e.id) }, h('span', { class: 'words', text: e.note.words }), h('span', { class: 'goes', text: 'Learned' }));
}
// What can be done with the version in hand, as buttons; `file`: its movie file to download.
function actsRow(st, ch, on, file = null) {
  const acts = actsOf(st, ch);
  return acts.length || file?.url ? h('footer', { class: 'facts-acts' }, ...acts.map((c) => h('button', { class: 'act', type: 'button', 'data-command': c.id, text: c.label, onmousedown: (ev) => ev.preventDefault(), onclick: () => on.chapter?.(c.id) })), file?.url ? h('a', { class: 'act', href: file.url, download: '', title: fileName(file), text: 'Download' }) : null) : null;
}
function factsOf(st, ch, on) {
  const v = ch.version;
  const { node } = ch.part ?? {};
  if (!node) return [];
  // A part that plays without any version of it: that, and what can be done.
  if (!v) return [h('header', { class: 'facts-head' }, h('p', { class: 'facts-name', text: 'No versions yet' }), inFilm(node) ? h('p', { class: 'facts-small', text: 'In the Film Now' }) : null), actsRow(st, ch, on)];
  const own = ch.inRow || v === ch.row;
  const said = saidHere(st, ch, v, own);
  if (st.chap.said && said.length) return allSaid(ch, said);
  const day = dayOf(v.date ?? v.saved ?? v.time);
  const arc = Array.isArray(st.explain?.film?.arc) ? st.explain.film.arc.find((p) => p?.id === ch.part.id) ?? null : null;
  // Its techniques: those cut0 found in what plays; one only an agent says is said to be its word.
  const held = arc?.version?.id ? [v.branch, v.id].includes(arc.version.id) : own;
  const methods = (Array.isArray(arc?.methods) ? arc.methods : []).filter((m) => held || m?.measured === undefined);
  const names = (said) => methods.filter((m) => (m?.measured === false) === said).map((m) => m?.label || m?.concept).filter(Boolean).slice(0, 4);
  const found = names(false);
  const claimed = names(true);
  const shots = st.shots?.get(shotsAsk(st, ch)) ?? 0;
  const { does, number } = calledOf(v, node.name, own ? null : againstOf(st, ch, v));
  // What is its name already is not said twice.
  const once = (t) => (t === does ? null : t);
  const rows = [
    ['Why', once(v.reason) || (arc?.reason_status === 'hidden' && own ? WHY_HIDDEN : null)],
    ['You Said', noteOn(st, ch, v, said, on)],
    // Of the one in the film, what it lost of his: where he picked it himself it waits nowhere, and is said here.
    ['Changed', own ? v.broke?.[1] : once(measuredWords(againstOf(st, ch, v)))],
    ['Warnings', v.stands?.length ? v.stands.map((t) => h('span', { class: 'facts-stands', text: t })) : null],
    ['Technique', found.join(', ') || (claimed.length ? `${claimed.join(', ').replace(/, ([^,]*)$/, ' and $1')}, its agent says` : null)],
  ].filter(([, t]) => t);
  return [
    st.said ? h('p', { class: 'facts-said', text: st.said }) : null,
    h('header', { class: 'facts-head' }, h('p', { class: 'facts-name', text: does }), h('p', { class: 'facts-small', text: [own ? (inFilm(node) ? 'In the Film Now' : node.told === 'newest' ? 'Newest' : null) : v.run && v.status === 'picked' ? 'Picked, for Final Cut Pro' : v.films?.length ? 'Was in the Film' : inFilm(node) ? 'Not in the Film' : null, number, day, shots > 0 ? `${shots} ${shots === 1 ? 'shot' : 'shots'}` : null].filter(Boolean).join(', ') })),
    rows.length ? h('dl', { class: 'facts-rows' }, ...rows.map(([k, t]) => h('div', { 'data-row': k }, h('dt', { text: k }), h('dd', typeof t === 'string' ? { text: t } : {}, ...(typeof t === 'string' ? [] : [t].flat()))))) : null,
    actsRow(st, ch, on, v.file),
  ];
}
// Where the card has less room than its rows need, they give way, the least needed first, so that what can be
// done with the version always stands whole; at the last the why is cut to one line.
// A question longer than its place scrolls in its longest piece, `at` where he had scrolled it to, so that its
// answers always stand in view.
const GIVES = ['Changed', 'Technique'];
const LONGEST = '.reading-question, .reading-his, .reading-plan, .reading-context.open';
function fitFacts(el, at = 0) {
  const over = () => el.scrollHeight - el.clientHeight;
  for (const k of GIVES) { if (over() <= 1) return; const row = el.querySelector(`[data-row="${k}"]`); if (row) row.style.display = 'none'; }
  if (over() <= 1) return;
  el.querySelector('[data-row="Why"] dd')?.style.setProperty('-webkit-line-clamp', '1');
  const q = el.querySelector('.question');
  if (!q) return;
  const more = q.querySelector('.reading-context:not(.open)');
  if (more) more.style.display = 'none';
  if (over() <= 1) return;
  const [long] = [...q.querySelectorAll(LONGEST)].sort((a, b) => b.offsetHeight - a.offsetHeight);
  const left = (long?.offsetHeight ?? 0) - over();
  // Three lines of it are the least that can be read as they scroll.
  if (left < 54) { el.classList.add('scrolls'); return; }
  long.classList.add('fits');
  long.style.maxHeight = `${left}px`;
  long.scrollTop = at;
}
// What waits for him with its answers, or the answer he has just given.
export function readingOf(st, ch, on = null) {
  const press = (id) => on?.chapter?.(id);
  const lines = st.said ? [h('p', { class: 'reading-said', text: st.said })] : [];
  const w = ch.thing && !ch.done ? wordsHere(st, ch.thing) : null;
  if (ch.done) lines.push(answeredBlock({ who: `You, ${agoOf(ch.done.time)}`, question: ch.done.question, label: ch.done.label, change: ch.done.change ? CHANGE : null }, { press }));
  // `inHand`: the answer whose picture he is on.
  else if (ch.thing) lines.push(questionBlock(w, { own: w.words ? (w.words === 'comment' ? 'Comment' : 'Your Own Words') : null, quiet: st.ask.on, press, still: (ask, place) => askedStill(st, ask, place), inHand: ch.down && ch.version?.asked && !ch.version.shot ? ch.version.label : null, open: st.chap.why, read: ch.thing.act === 'read' }));
  return lines.length ? h('div', { class: 'chapter-reading' }, ...lines) : null;
}
// Who answered an ask, when, and who one still waits for (chapters-ask.js).
const askedBy = (st) => ({ titleOf: (lane) => st.agents?.titleOf(lane) ?? null, agoOf, waitsFor: hearsOf(st) });
