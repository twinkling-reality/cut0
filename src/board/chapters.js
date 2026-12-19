//
//
import { h, modelName } from './view.js';
import { frameOf, frameBar, frameLine, viewsRow } from './frame.js';
import { still, previewOf } from './canvas.js';
import { currentOf, inFilm, makersOf } from './model.js';
import { nextOf, nextLabel, partOf } from './next.js';
import { wordsOf, canChange, CHANGE } from './asking.js';
import { agoOf } from './chapters-agents.js';
import { renderAskPanel, askedBlock, askTarget, verdictTarget, newVersionTarget, exchangesOf, OWN, ASK_WIDE, ASK_LEAST } from './chapters-ask.js';
import { MOVE, SPRING, OUT, calmNow, carried, drawOn, over } from './motion.js';
import { pictureCorner } from './picture.js';
import { hearerOf } from './kept.js';
import { movieCell, movieWords } from './movie.js';

const PICK = { w: 492 / 1920, gap: 1 / 3 };
const PAGE = { tall: 0.16, most: 12 };
const NAME = { under: 12, line: 14, lines: 2, count: 18, slot: 72, stub: 62, apart: 14 };
// A length as the Breakdown says it: seconds, minutes and seconds, hours and minutes.
const lengthWords = (t) => { const x = Math.max(0, Number(t) || 0); if (x > 0 && x < 0.5) return 'under 1 s'; const s = Math.round(x); if (s < 60) return `${s} s`; if (s < 3600) return `${Math.floor(s / 60)} min${s % 60 ? ` ${s % 60} s` : ''}`; const m = Math.round(s / 60); return `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`; };
const STUB = { at: 0.3, most: 40, corner: 12 };
const LOWER = { fork: 20, top: 40, pad: 14, slot: 96, most: 0.25, under: 8, labels: 32, words: 160, least: 72, smallest: 48, clear: 24, keysGap: 16 };
const WORDS = { column: 440, beside: 48, asked: 440, least: 320 };
const MARK = { out: 6 };
const EMPTY = { node: null, preview: null };

const shapes = new Map();
let told = null;
// Told too once the face has loaded: the names are measured in it.
export const onShape = (f) => { told = f; if (typeof document !== 'undefined') document.fonts?.ready.then(() => told?.()); };
// A picture's shape when known, else null (not loaded yet, or no picture).
export function shapeKnown(st, it) {
  const p = previewOf(it);
  const url = p?.id ? st.stills.get(p.id)?.url : null;
  return url ? shapes.get(url.split('?')[0]) ?? null : null;
}

const building = (node) => node.versions.some((v) => v.state === 'building');
const RANK = { building: 1, 'not built': 2, superseded: 4 };
function versionsOf(node) {
  const row = currentOf(node);
  const others = node.versions.filter((v) => v !== row && !v.now);
  const rank = (v) => RANK[v.state] ?? 3;
  const sorted = others.map((v, i) => ({ v, i })).sort((a, b) => rank(a.v) - rank(b.v) || (rank(a.v) === 4 ? b.i - a.i : a.i - b.i)).map((x) => x.v);
  return { row, others: sorted, list: row ? [row, ...sorted] : sorted };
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
const brokeRoom = (r) => measure(r.v.broke[0], '400 11px Inter, system-ui, sans-serif', '-0.13px') <= r.slot;
function fitLine(text, room, weight = 400) {
  const w = (t) => measure(t, `${weight} 13px Inter, system-ui, sans-serif`, '-0.13px');
  if (w(text) <= room) return text;
  let t = text;
  while (t && w(`${t.trimEnd()}…`) > room) t = t.slice(0, -1);
  return `${t.trimEnd()}…`;
}
const countWidth = (text) => measure(text, '400 11px Inter, system-ui, sans-serif', '0px') + 12;
const nameWidth = (text, weight) => measure(text.toUpperCase(), `${weight} 11px Inter, system-ui, sans-serif`, '0.66px');
function nameLines(text, room, weight = 400) {
  const words = String(text ?? '').split(/\s+/).filter(Boolean);
  const lines = [];
  let line = '';
  let k = 0;
  for (; k < words.length; k++) {
    const next = line ? `${line} ${words[k]}` : words[k];
    if (nameWidth(next, weight) <= room) { line = next; continue; }
    if (!line) break;
    if (lines.length === NAME.lines - 1) break;
    lines.push(line);
    line = '';
    k--;
  }
  if (k >= words.length) { if (line) lines.push(line); return lines; }
  let last = line || words[k];
  while (last && nameWidth(`${last}…`, weight) > room) last = last.includes(' ') ? last.slice(0, last.lastIndexOf(' ')) : last.slice(0, -1);
  if (last || !lines.length) lines.push(`${last}…`);
  else lines[lines.length - 1] = `${lines.at(-1)}…`;
  return lines;
}

export function bandOf(W, H) {
  const fr = frameOf(W, H);
  const lowEnd = fr.barTop - LOWER.keysGap;
  return { fr, line: fr.line, left: fr.left, right: fr.right, top: fr.top, keysTop: fr.barTop, lowEnd, wordsBottom: lowEnd };
}

export function filmMap(parts, W, H, shape = () => null) {
  const band = bandOf(W, H);
  const room = band.right - band.left;
  const known = parts.map((p) => (inFilm(p.node) && p.pic ? shape(p.pic) : null)).filter((a) => a > 0);
  const tally = new Map();
  for (const a of known) tally.set(Math.round(a * 100), (tally.get(Math.round(a * 100)) ?? 0) + 1);
  const commonest = [...tally].sort((x, y) => y[1] - x[1] || x[0] - y[0])[0];
  const usual = commonest ? known.find((a) => Math.round(a * 100) === commonest[0]) : 16 / 9;
  const aOf = (p) => { const pic = inFilm(p.node) ? p.pic : null; return { pic, a: (pic ? shape(pic) : null) ?? usual }; };
  const shaped = parts.map((p) => ({ p, ...aOf(p) }));
  const g = PICK.gap;
  const tail = parts.length && building(parts.at(-1).node) ? STUB.at * g : 0;
  const fitP = (as) => {
    let P = room / Math.max(1e-6, as.reduce((n, a) => n + a, 0) + Math.max(0, as.length - 1) * g + tail);
    for (let i = 0; i < 12; i++) {
      const narrow = as.filter((a) => (a + g) * P < NAME.slot);
      const wide = as.filter((a) => (a + g) * P >= NAME.slot);
      P = (room - narrow.length * NAME.slot - (tail ? STUB.corner : 0)) / Math.max(1e-6, wide.reduce((n, a) => n + a, 0) - narrow.length * g + Math.max(0, as.length - 1) * g + tail);
    }
    return P;
  };
  const most = Math.min(PAGE.tall * H, (PICK.w * W * 9) / 16);
  const P = Math.max(4, Math.min(most, parts.length <= PAGE.most ? fitP(shaped.map((x) => x.a)) : fitP(Array(PAGE.most).fill(16 / 9))));
  const slots = shaped.map(({ a }) => Math.max(P * a, NAME.slot - g * P));
  const n = parts.length;
  const spread = n > 1 && n <= PAGE.most ? (room - slots.reduce((m, w) => m + w, 0) - (tail ? STUB.most + STUB.corner : 0)) / (n - 1) : 0;
  const gap = Math.max(g * P, spread);
  let x = band.left;
  const items = shaped.map(({ p, pic, a }, i) => {
    const r = { key: `part:${p.id}`, it: pic ?? EMPTY, empty: !pic, part: i, x, y: band.top, w: P * a, h: P, slot: slots[i], others: versionsOf(p.node).others.length };
    x += r.slot + gap;
    return r;
  });
  const bottom = band.top + P + NAME.under + NAME.lines * NAME.line + NAME.count + NAME.line;
  const x1 = items.length ? items.at(-1).x + items.at(-1).slot + (tail ? stubOff(gap) + STUB.corner : 0) : band.left;
  const box = { x0: band.left, y0: band.top, x1: Math.max(x1, band.left), y1: bottom };
  const vt = bottom + LOWER.top;
  return { items, parts, P, gap, band: { ...band, bottom }, box, fork: bottom + LOWER.fork, vt, byKey: new Map(items.map((r) => [r.key, r])) };
}

export function versionsRow(st, ch, W) {
  if (!ch?.list.length) return [];
  const row = st.row;
  const band = row.band;
  const node = ch.part?.node ?? null;
  const part = row.items[ch.index];
  const list = ch.list.map((v) => {
    let it = EMPTY;
    if (v === ch.row && inFilm(node) && part && !part.empty) it = part.it;
    else if (v !== ch.row && v.preview?.id && v.state !== 'not built') it = { node, preview: v.preview };
    return { v, it, empty: it === EMPTY, key: `vrow:${v.id}`, a: it === EMPTY ? null : shapeKnown(st, it) };
  });
  const tally = new Map();
  for (const o of list) if (o.a > 0) tally.set(Math.round(o.a * 100), [(tally.get(Math.round(o.a * 100))?.[0] ?? 0) + 1, o.a]);
  const commonest = [...tally.values()].sort((x, y) => y[0] - x[0])[0]?.[1];
  const usual = commonest ?? (part && !part.empty ? shapeKnown(st, part.it) : null) ?? 16 / 9;
  for (const o of list) if (!(o.a > 0)) o.a = usual;
  const need = st.wordsNeed ?? LOWER.words;
  const tall = Math.min(LOWER.most * innerHeight, Math.max(LOWER.smallest / 2, band.lowEnd - need - LOWER.clear - LOWER.under - LOWER.labels - row.vt));
  const room = band.right - band.left;
  let V = (room - LOWER.pad * (list.length - 1)) / list.reduce((n, x) => n + x.a, 0);
  for (let i = 0; i < 12; i++) {
    const narrow = list.filter((o) => o.a * V < LOWER.slot).length;
    V = (room - LOWER.pad * (list.length - 1) - narrow * LOWER.slot) / Math.max(1e-6, list.filter((o) => o.a * V >= LOWER.slot).reduce((n, x) => n + x.a, 0));
  }
  V = Math.max(LOWER.smallest / 2, Math.min(tall, V));
  const slots = list.map((o) => Math.max(o.a * V, LOWER.slot));
  const wide = slots.reduce((n, w) => n + w, 0) + LOWER.pad * (list.length - 1) - slots.at(-1) + list.at(-1).a * V;
  const p = row.items[ch.index];
  const drop = p ? stubX(p, p.slot, row.gap) : band.left;
  let x = clamp(drop - wide / 2, band.left, Math.max(band.left, band.right - wide));
  return list.map((o, i) => { const r = { ...o, x, y: row.vt, w: o.a * V, h: V, slot: slots[i] }; x += r.slot + LOWER.pad; return r; });
}

// A still's shape, read once it is decoded: its inside after any black bars are trimmed (canvas.js
// sets --fw and --fh, the inside's share of a 16 by 9 box, on a trimmed still), else the file's.
export function shapeOf(img) {
  if (!img || img._shapeAsked) return;
  img._shapeAsked = true;
  const mark = () => {
    const fw = parseFloat(img.style.getPropertyValue('--fw'));
    const fh = parseFloat(img.style.getPropertyValue('--fh'));
    const a = img.classList.contains('shaped') && fw && fh ? (fw / fh) * (16 / 9) : img.naturalWidth / Math.max(1, img.naturalHeight);
    if (!(a > 0)) return;
    img.dataset.shape = a.toFixed(4);
    shapes.set(img.dataset.path, a);
    // Told for every still decoded: another part may show the same still and wait on its shape.
    told?.();
  };
  img.decode().then(mark, () => {});
}
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const plural = (n, one) => `${n} ${n === 1 ? one : `${one}s`}`;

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
  const thing = done ? null : heldPlays.length ? held : down ? (pictures.length ? asked : holdThing(st, version, p)) : asked;
  // What plays: the part as it plays in the film, else a version's own preview once built.
  // On the part itself, over the answers of a question, still the part.
  const partPlays = inFilm(node) ? node.preview ?? own.row?.preview ?? null : null;
  const preview = inRow || (!down && version?.asked) ? partPlays : version && version.state !== 'not built' ? version.preview ?? null : null;
  const playable = canPlay(preview);
  const versionsChoice = node.choices.find((c2) => c2.kind === 'versions');
  const canUse = down && !inRow && !version.post && versionsChoice?.status === 'open' && version.state !== 'superseded' && version.state !== 'not built' && version.state !== 'building' && !version.waits && version.id !== node.playing;
  // What Down leads to from a version that waits: what its question plays.
  const below = down && !pictures.length && thing ? picturesOf(thing) : [];
  return { part: p, index: c.chosen, row, others, list, down, pick, version, inRow, thing, done, preview, playable, canUse, key, below, ofHeld: heldPlays.length > 0 };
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
function picturesOf(x) {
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
const clockWords = (t) => { const s = Math.round(t); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
function playsWords(v, want) {
  if (want && want === v.preview?.id && v.preview.status !== 'ready') return 'Plays once it is made';
  if (v.preview?.status === 'failed') return 'Could not be made';
  if (v.song?.silent) return v.song.silent === 'on hold' ? 'Its song is on hold, not heard' : 'Its song has no file, not heard';
  if (v.song) return v.song.at === null ? 'The song alone' : v.song.at > 0 ? `Song comes in at ${clockWords(v.song.at)}` : 'Song from the start';
  return typeof v.duration === 'number' ? lengthWords(v.duration) : '';
}
const rowName = (list) => (!list[0].asked ? 'Pictures' : list.length === 1 && list[0].shot ? list[0].label : 'Answers');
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

const ORDER = ['parts', 'versions', 'words', 'reasons', 'why', 'down', 'up', 'shots', 'play', 'use', 'verdict', 'ask', 'new', 'agents', 'send', 'cancel', 'escape'];
const SEND = { ask: 'Send', verdict: 'Save', version: 'Plan it', answer: 'Send', comment: 'Send' };
function commandsOf(st, ch, long) {
  if (!ch) return [];
  if (st.ask?.on) {
    const agents = (st.ask.mode ?? 'ask') === 'ask';
    return [{ id: 'send', keys: ['Return'], label: SEND[st.ask.mode] ?? 'Send' }, panelOf(st, ch).exchanges.length > 1 && { id: 'earlier', keys: ['↑', '↓'], label: 'Earlier' },
      agents && { id: 'to', keys: ['Tab'], label: otherOf(st, ch) }, { id: 'cancel', keys: ['Esc'], label: 'Close' }].filter(Boolean);
  }
  const playing = !!st.chap.play && !st.chap.play.paused;
  const play = ch.playable && { id: 'play', keys: ['Space'], label: playing ? 'Pause' : 'Play' };
  const ask = askTarget(st, ch) && { id: 'ask', keys: ['/'], label: 'Ask' };
  const shots = (ch.down ? shotsAsk(st, ch) : st.project && ch.part && inFilm(ch.part.node)) && { id: 'shots', keys: ['Return'], label: 'Shots' };
  const x = nextOf(st.waiting ?? [], { inHand: ch.thing?.key ?? null, passed: st.chap.passed });
  const next = x && { id: 'next', keys: ['J'], label: nextLabel(x) };
  const most = next ? 3 : 4;
  const parts = { id: 'parts', keys: ['←', '→'], label: 'Parts' };
  const down = !ch.down && ch.list.length > 0 && { id: 'down', keys: ['↓'], label: ch.list[0].post ? rowName(ch.list) : 'Versions' };
  const below = ch.below?.length > 0 && { id: 'down', keys: ['↓'], label: rowName(ch.below) };
  const use = ch.canUse && { id: 'use', keys: ['U'], label: 'Use this version' };
  let want;
  if (ch.thing && (ch.thing.kind === 'kept' || ch.thing.kind === 'lock')) {
    want = [shots, use, play, long && { id: 'why', keys: ['W'], label: st.chap.why ? 'Close' : 'Why' }, { id: 'versions', keys: ['←', '→'], label: 'Versions' }, verdictTarget(ch) && { id: 'verdict', keys: ['V'], label: 'Verdict' }, newVersionTarget(ch) && { id: 'new', keys: ['N'], label: 'New version' }, ask];
  } else if (ch.thing) {
    const w = wordsHere(st, ch.thing);
    const heard = ch.down && ch.version.asked;
    const ways = !ch.down ? parts : ch.list.length > 1 || !heard ? { id: 'versions', keys: ['←', '→'], label: ch.version.post ? rowName(ch.list) : 'Versions' } : null;
    want = [
      ch.thing.act === 'again' && { id: 'escape', keys: ['Esc'], label: 'Back' },
      ...(heard ? [play, ways] : ch.down ? [below] : ch.list[0]?.asked ? [down] : []),
      w.words && { id: 'words', keys: ['/'], label: w.words === 'comment' ? 'Comment' : w.answers.length ? 'In your words' : 'Answer' },
      w.other.reasons && { id: 'reasons', keys: ['R'], label: 'Reasons' },
      long && { id: 'why', keys: ['W'], label: st.chap.why ? 'Close' : ch.thing.act === 'read' ? 'More' : 'Why' },
      ways,
      ch.down ? play : down, shots, play, !w.words && ask,
    ];
  } else if (ch.down) {
    const verdict = verdictTarget(ch) && { id: 'verdict', keys: ['V'], label: 'Verdict' };
    const nv = newVersionTarget(ch) && { id: 'new', keys: ['N'], label: 'New version' };
    const all = [shots, play, use || nv, verdict].filter(Boolean);
    const out = [...all.slice(0, most), next].filter(Boolean);
    const shown = new Set(out.map((c) => c.id));
    out.hidden = ['up', 'versions', ...[nv, ask, verdict].filter((c) => c && !shown.has(c.id)).map((c) => c.id)];
    return out;
  } else {
    const nv = newVersionTarget(ch) && { id: 'new', keys: ['N'], label: 'New version' };
    want = [parts, ...(next ? [shots, play, nv, ask, down] : [down, shots, play, nv, ask])];
  }
  const all = [...new Map(want.filter(Boolean).map((c) => [c.id, c])).values()];
  const out = [...all.slice(0, most).sort((a, b) => ORDER.indexOf(a.id) - ORDER.indexOf(b.id)), next].filter(Boolean);
  out.hidden = [...(ch.down ? ['up', 'versions'] : ['parts']), ...all.slice(most).map((c) => c.id)];
  return out;
}
// The thing in hand as it reads, with what each answer sends.
export const wordsHere = (st, x) => wordsOf(x, { project: st.project, film: st.film, plans: st.plans });

const stubOff = (gap) => Math.min(STUB.at * gap, STUB.most);
const stubX = (b, slot, gap) => b.x + Math.min(slot + gap - 10, Math.max(slot + stubOff(gap), NAME.stub));
const onScreen = (cam, r) => ({ x: (r.x - cam.x) * cam.k, y: (r.y - cam.y) * cam.k, w: r.w * cam.k, h: r.h * cam.k });
const f2 = (v) => Math.round(v * 100) / 100;
const NS = 'http://www.w3.org/2000/svg';
function svgIn(parent, cls, before = null) {
  let svg = parent.querySelector(`:scope > svg.${cls}`);
  if (!svg) {
    svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('class', `chapter-lines ${cls}`);
    parent.insertBefore(svg, before);
  }
  return svg;
}
function pathOf(paths, d, cls, data) {
  const p = document.createElementNS(NS, 'path');
  p.setAttribute('d', d);
  p.setAttribute('class', cls);
  for (const [a, v] of Object.entries(data)) p.setAttribute(`data-${a}`, String(v));
  if (/\bbuilding\b/.test(cls)) p.setAttribute('pathLength', '1');
  paths.push(p);
  return p;
}
const drop = (x0, y0, s, y, c) => `M ${f2(x0)} ${f2(y0)} H ${f2(s - c)} Q ${f2(s)} ${f2(y0)} ${f2(s)} ${f2(y0 + c)} V ${f2(y)}`;

function drawMap(map, st, ch) {
  const { cam } = st;
  const row = st.row;
  const W = innerWidth;
  const k = cam.k;
  const layer = map.querySelector(':scope > .items') ?? map.appendChild(h('div', { class: 'items' }));
  const labels = map.querySelector(':scope > .labels') ?? map.appendChild(h('div', { class: 'labels' }));
  const svg = svgIn(map, 'chapter-film-lines', layer);
  const keep = new Set();
  const seen = (b) => b.x + b.w > -W * 0.25 && b.x < W * 1.25;
  const boxes = new Map();
  for (const r of row.items) {
    const b = onScreen(cam, r);
    boxes.set(r.key, b);
    const key = `pic:${r.key}`;
    keep.add(key);
    let el = st.media.get(key);
    if (!el) { el = h('div', { class: 'item', 'data-key': r.key }); st.media.set(key, el); }
    if (!seen(b)) { el.style.display = 'none'; continue; }
    el.classList.toggle('empty', r.empty);
    Object.assign(el.style, { display: '', left: `${b.x}px`, top: `${b.y}px`, width: `${b.w}px`, height: `${b.h}px` });
    el.style.setProperty('--r', `${pictureCorner(b.w, b.h)}px`);
    const img = r.empty ? null : still(st, r);
    if (!r.empty) shapeOf(st.media.get(`still:${r.key}`));
    if (img ? el.firstChild !== img || el.children.length !== 1 : el.firstChild) el.replaceChildren(...(img ? [img] : []));
    if (el.parentNode !== layer) layer.append(el);
  }
  for (const [kk, el] of st.media) if (kk.startsWith('pic:') && !keep.has(kk)) { el.remove(); st.media.delete(kk); }
  const paths = [];
  const gap = row.gap * k;
  row.items.forEach((r, i) => {
    const a = boxes.get(r.key);
    const y = a.y + a.h / 2;
    const z = row.items[i + 1] ? boxes.get(row.items[i + 1].key) : null;
    if (z) {
      const film = inFilm(row.parts[i].node) && inFilm(row.parts[i + 1].node);
      pathOf(paths, `M ${f2(a.x + a.w)} ${f2(y)} H ${f2(z.x)}`, film ? 'join film' : 'join', { from: i, x0: f2(a.x + a.w), y0: f2(y), x1: f2(z.x), y1: f2(y) });
    }
    if (!building(row.parts[i].node) || (ch && ch.index === i)) return;
    const s = stubX(a, r.slot * k, gap);
    const stubEnd = a.y + a.h;
    const c = Math.min(STUB.corner, STUB.at * gap, (stubEnd - y) / 3);
    const built = !calmNow();
    pathOf(paths, drop(a.x + a.w, y, s, stubEnd, c), `stub${built ? ' building' : ''}`, { part: i, x0: f2(a.x + a.w), y0: f2(y), x1: f2(s), y1: f2(stubEnd) });
  });
  svg.replaceChildren(...paths);
  st.motion ??= {};
  if (st.motion.lineAt == null && row.items.length) st.motion.lineAt = performance.now();
  const joins = paths.filter((p) => p.classList.contains('join'));
  if (joins.length && performance.now() - st.motion.lineAt < MOVE.line) {
    const x0 = Math.min(...joins.map((p) => +p.dataset.x0));
    const span = Math.max(1, Math.max(...joins.map((p) => +p.dataset.x1)) - x0);
    for (const p of joins) {
      const a = +p.dataset.x0;
      const b = +p.dataset.x1;
      drawOn(p, { duration: Math.max(1, ((b - a) / span) * MOVE.line), delay: ((a - x0) / span) * MOVE.line, easing: 'linear' }, st.motion.lineAt);
    }
  }
  let mark = map.querySelector(':scope > .chapter-mark');
  if (!mark) { mark = h('div', { class: 'chapter-mark' }, ...['tl', 'tr', 'bl', 'br'].map((x) => h('i', { class: x }))); map.append(mark); }
  const held = ch?.part && !ch.down ? boxes.get(ch.key) : null;
  placeMark(mark, held, ch?.key);
  const words = [];
  const next = nextOf(st.waiting ?? [], { inHand: ch?.thing?.key ?? null, passed: st.chap.passed });
  const some = row.parts.some((x) => inFilm(x.node));
  row.items.forEach((r, i) => {
    const b = boxes.get(r.key);
    if (!seen(b)) return;
    const node = row.parts[i].node;
    const chosen = !!ch && ch.index === i;
    const n = versionsOf(node).list.length;
    const trunk = chosen && r.others > 0;
    const edge = row.band.right - b.x;
    const whole = Math.max(0, Math.min(edge, trunk ? stubX(b, r.slot * k, gap) - b.x - 6 : r.slot * k + gap - 8));
    const room = Math.max(0, whole - (trunk || i === row.items.length - 1 ? 0 : NAME.apart));
    const lines = nameLines(node.name, room, chosen ? 600 : 400);
    const name = h('div', { class: `chapter-name${inFilm(node) ? '' : ' out'}${chosen ? ' chosen' : ''}`, 'data-part': String(i) },
      h('span', { class: 'chapter-name-text' }, ...lines.map((t) => h('span', { class: 'chapter-name-line', text: t }))));
    Object.assign(name.style, { left: `${b.x}px`, top: `${b.y + b.h + NAME.under}px`, width: `${room}px` });
    words.push(name);
    const here = next?.part === node.id ? next : chosen ? (st.waiting ?? []).find((x) => x.part === node.id && !x.stale) ?? null : null;
    const waits = here && !stillPlays(here) ? here : null;
    const said = countLines(node, waits, some, whole, 2);
    if (said.length) {
      const count = h('div', { class: 'chapter-count', 'data-part': String(i) }, ...said.flatMap((t, j) => [j ? ' ' : null, h('span', { class: 'chapter-count-line' }, ...waitingInk(t, said.waits))]));
      Object.assign(count.style, { left: `${b.x}px`, top: `${b.y + b.h + NAME.under + NAME.lines * NAME.line + 4}px`, width: `${whole}px` });
      words.push(count);
    }
  });
  labels.replaceChildren(...words);
  map.style.clipPath = `inset(${f2(row.band.top - 2 * MARK.out)}px 0px ${f2(innerHeight - row.box.y1 - 4)}px 0px)`;
  map.dataset.k = cam.k.toFixed(4);
  map.dataset.box = [row.box.x0, row.box.y0, row.box.x1, row.box.y1].map((v, j) => f2((v - (j % 2 ? cam.y : cam.x)) * k)).join(' ');
  return boxes;
}
function placeMark(mark, b, key) {
  if (!b) { mark.style.display = 'none'; return; }
  mark.style.display = '';
  mark.style.transform = `translate(${b.x - MARK.out}px, ${b.y - MARK.out}px)`;
  Object.assign(mark.style, { width: `${b.w + 2 * MARK.out}px`, height: `${b.h + 2 * MARK.out}px` });
  mark.dataset.key = key ?? '';
}

function drawFork(top, st, ch, boxes, vrow) {
  const svg = svgIn(top, 'chapter-fork');
  const paths = [];
  const part = ch?.part && vrow.length ? boxes.get(`part:${ch.part.id}`) : null;
  if (part) {
    const row = st.row;
    const band = row.band;
    const y = part.y + part.h / 2;
    const slot = row.items[ch.index].slot * st.cam.k;
    const s = stubX(part, slot, row.gap * st.cam.k);
    const fy = row.fork;
    const c = Math.max(1, Math.min(STUB.corner, s - part.x - part.w, (fy - y) / 3));
    const order = [...vrow].sort((a, b) => (a.v === ch.row) - (b.v === ch.row));
    for (const v of order) {
      const cx = v.x + v.w / 2;
      const turn = Math.min(c, Math.abs(cx - s) / 2, (v.y - fy) / 2);
      const dir = cx >= s ? 1 : -1;
      const d = `${drop(part.x + part.w, y, s, fy - c, c)} Q ${f2(s)} ${f2(fy)} ${f2(s + dir * c)} ${f2(fy)} H ${f2(cx - dir * turn)} Q ${f2(cx)} ${f2(fy)} ${f2(cx)} ${f2(fy + turn)} V ${f2(v.y)}`;
      const film = v.v === ch.row && inFilm(ch.part.node);
      const building = v.v.state === 'building' && !calmNow();
      pathOf(paths, Math.abs(cx - s) < 2 * c ? `${drop(part.x + part.w, y, s, v.y, c)} H ${f2(cx)} V ${f2(v.y)}` : d,
        `route${film ? ' film' : ''}${building ? ' building' : ''}`, { to: v.key, s: f2(s), x0: f2(part.x + part.w), y0: f2(y), x1: f2(cx), y1: f2(v.y) });
    }
  }
  svg.replaceChildren(...paths);
  for (const p of paths) if (!p.classList.contains('building')) drawOn(p, { duration: MOVE.fork, easing: OUT }, st.motion?.forkAt);
}

export function moveMap(root, st) {
  const map = root.querySelector(':scope > .plane > .world');
  if (!map) return;
  const ch = chosenOf(st);
  const boxes = drawMap(map, st, ch);
  const top = root.querySelector(':scope > .plane');
  drawFork(top, st, ch, boxes, versionsRow(st, ch, innerWidth));
  hoverOn(top, st, null);
}

export function hoverOn(top, st, ev) {
  if (!top) return;
  let hv = top.querySelector(':scope > .chapter-hover');
  const it = ev && !ev.buttons ? ev.target?.closest?.('.item[data-key]') : null;
  const key = it?.dataset.key;
  if (!key || key === chosenOf(st)?.key || st.chap.play || it.closest('.chapter-versions')?.style.visibility === 'hidden') { if (hv) hv.style.display = 'none'; return; }
  if (!hv) hv = top.appendChild(h('div', { class: 'chapter-hover' }, ...['tl', 'tr', 'bl', 'br'].map((x) => h('i', { class: x }))));
  const b = it.getBoundingClientRect();
  const t = top.getBoundingClientRect();
  placeMark(hv, { x: b.left - t.left, y: b.top - t.top, w: b.width, h: b.height }, key);
}

export function renderChapters(root, st, on) {
  const W = innerWidth;
  const H = innerHeight;
  const calm = calmNow();
  root.classList.add('chapters');
  root.dataset.parts = (st.row.parts ?? []).map((x) => x.id).join(' ');
  root.dataset.chosen = String(st.chap.chosen);
  root.dataset.agents = String(st.agentsToday ?? 0);
  let top = root.querySelector(':scope > .plane');
  if (!top) {
    top = h('div', { class: 'plane', onpointerdown: (ev) => { hoverOn(top, st, null); on.panStart?.(ev); }, onwheel: (ev) => on.wheel?.(ev),
      onpointermove: (ev) => hoverOn(top, st, ev), onpointerleave: () => hoverOn(top, st, null) });
    root.replaceChildren(top);
  }
  const world = top.querySelector(':scope > .world') ?? top.appendChild(h('div', { class: 'world' }));
  const ch = chosenOf(st);
  root.dataset.focus = ch?.down ? 'versions' : 'film';
  root.toggleAttribute('data-asking', !!ch?.thing && ch.thing.act !== 'read');
  const boxes = drawMap(world, st, ch);
  const band = st.row.band;
  const room = band.right - band.left;
  const colW = Math.min(WORDS.column, (room - WORDS.beside) / 2);
  const askedW = Math.min(WORDS.asked, room - colW - WORDS.beside);
  let column = top.querySelector(':scope > .chapter-chosen');
  let asked = top.querySelector(':scope > .chapter-asked-place');
  if (ch) {
    const block = readingOf(st, ch, on);
    if (!column) column = top.appendChild(h('div', { class: 'chapter-chosen' }));
    column.replaceChildren(...(block ? [block] : []));
    column.dataset.part = String(ch.index);
    Object.assign(column.style, { left: `${band.left}px`, width: `${colW}px`, maxHeight: 'none' });
    const block2 = !ch.part ? null : askedBlock(st, ch.part.node.id, { titleOf: (lane) => st.agents?.titleOf(lane) ?? null, agoOf, waitsFor: hearsOf(st) });
    if (block2) {
      if (!asked) asked = top.appendChild(h('div', { class: 'chapter-asked-place' }));
      asked.replaceChildren(block2);
      Object.assign(asked.style, { left: `${band.left + colW + WORDS.beside}px`, width: `${askedW}px`, maxHeight: 'none' });
    } else if (asked) { asked.remove(); asked = null; }
  } else {
    column?.remove(); column = null;
    asked?.remove(); asked = null;
  }
  const tallest = () => Math.max(LOWER.least, ASK_LEAST, ...[column, asked].filter(Boolean).map((x) => x.scrollHeight));
  const teaser = column?.querySelector('.reading-context:not(.open, .whole)') ?? null;
  const tooTall = !!teaser && !!ch.list.length && tallest() > band.lowEnd - st.row.vt - LOWER.smallest - LOWER.under - LOWER.labels - LOWER.clear;
  if (tooTall) { teaser.style.display = 'none'; if (teaser.previousElementSibling) teaser.previousElementSibling.style.marginBottom = '0'; }
  const measured = () => { st.wordsNeed = (st.chap.why || ch?.done) && st.wordsNeed != null ? st.wordsNeed : tallest(); return st.wordsNeed; };
  let need = measured();
  let vrow = versionsRow(st, ch, W);
  const spots = wordsAt(st, ch, boxes, vrow, { x: band.left, w: colW, asked: askedW, words: () => wordsWide(column) });
  if (column) Object.assign(column.style, { left: `${spots.x}px`, width: `${spots.w}px` });
  if (asked) {
    Object.assign(asked.style, { left: `${spots.beside}px`, width: `${spots.wide}px` });
    if (spots.wide !== askedW) { need = measured(); vrow = versionsRow(st, ch, W); }
  }
  const lower = top.querySelector(':scope > .chapter-versions') ?? top.appendChild(h('div', { class: 'chapter-versions' }));
  const kids = [];
  const keep = new Set();
  for (const r of vrow) {
    const key = `pic:${r.key}`;
    keep.add(key);
    let el = st.media.get(key);
    if (!el) { el = h('div', { class: 'item vrow', 'data-key': r.key }); st.media.set(key, el); }
    el.classList.toggle('empty', r.empty);
    el.classList.toggle('replaced', r.v.state === 'superseded');
    el.classList.toggle('chosen', !!ch && ch.key === r.key);
    Object.assign(el.style, { left: `${r.x}px`, top: `${r.y}px`, width: `${r.w}px`, height: `${r.h}px` });
    el.style.setProperty('--r', `${pictureCorner(r.w, r.h)}px`);
    const img = r.empty ? null : still(st, r);
    if (!r.empty) shapeOf(st.media.get(`still:${r.key}`));
    if (img ? el.firstChild !== img || el.children.length !== 1 : el.firstChild) el.replaceChildren(...(img ? [img] : []));
    kids.push(el);
    const chosen = !!ch && ch.key === r.key;
    const ticked = r.v === ch.row && inFilm(ch.part?.node ?? null);
    const label = h('div', { class: `version-label${r.v.state === 'superseded' ? ' replaced' : ''}${chosen ? ' chosen' : ''}`, 'data-ver': r.key },
      h('span', { class: 'version-label-text' }, h('span', { text: fitLine(r.v.label ?? '', r.slot - (ticked ? 14 : 0), chosen ? 600 : 400) }), ...(ticked ? [h('span', { class: 'chapter-tick', text: ' ✓' })] : [])),
      h('span', { class: `version-state${r.v.broke ? ' broke' : r.v.waits && !r.v.post ? ' waits' : ''}`, text: r.v.broke ? r.v.broke[brokeRoom(r) ? 0 : 1] : r.v.asked ? playsWords(r.v, st.chap.want) : r.v.post ? '' : r.v.waits ? 'Question waiting' : stateOf(r.v, ch.part.node) }));
    Object.assign(label.style, { left: `${r.x}px`, top: `${r.y + r.h + LOWER.under}px`, width: `${r.slot}px` });
    kids.push(label);
  }
  for (const [kk, el] of st.media) if (kk.startsWith('pic:vrow:') && !keep.has(kk)) { el.remove(); st.media.delete(kk); }
  let vmark = lower.querySelector(':scope > .chapter-mark');
  if (!vmark) vmark = h('div', { class: 'chapter-mark' }, ...['tl', 'tr', 'bl', 'br'].map((x) => h('i', { class: x })));
  placeMark(vmark, ch?.down ? vrow.find((r) => r.key === ch.key) ?? null : null, ch?.key);
  lower.replaceChildren(...kids, vmark);
  carried(lower, [{ opacity: 0, transform: `translateY(${MOVE.rising}px)` }, { opacity: 1, transform: 'none' }], { id: 'rise', duration: MOVE.rise, easing: OUT }, st.motion?.forkAt);
  drawFork(top, st, ch, boxes, vrow);
  let large = top.querySelector(':scope > .chapter-large');
  const playing = ch && st.chap.play?.key === ch.key ? st.chap.play.el : null;
  const beside = {};
  const sourceOf = (key) => { const el = st.media.get(`pic:${key}`); return el?.isConnected && el.style.display !== 'none' ? el.getBoundingClientRect() : null; };
  if (playing) {
    const r = ch.down ? vrow.find((x) => x.key === ch.key) : st.row.byKey.get(ch.key);
    const a = r && !r.empty ? shapeKnown(st, r.it) ?? 16 / 9 : 16 / 9;
    const words = ch.version?.asked && column ? Math.min(colW, wordsWide(column)) + WORDS.beside : 0;
    const hh = Math.max(0, Math.min(band.lowEnd - st.row.vt, (band.right - band.left - words) / a));
    if (words) Object.assign(beside, { left: `${band.left + hh * a + WORDS.beside}px`, width: `${words - WORDS.beside}px` });
    const grows = !large;
    if (!large) large = top.appendChild(h('div', { class: 'chapter-large' }));
    large.dataset.key = ch.key;
    Object.assign(large.style, { left: `${band.left}px`, top: `${st.row.vt}px`, width: `${hh * a}px`, height: `${hh}px` });
    large.style.setProperty('--r', `${pictureCorner(hh, hh)}px`);
    const img = r && !r.empty ? st.media.get(`still:${r.key}`) : null;
    if (img?.dataset.trim) playing.style.setProperty('object-view-box', img.dataset.trim);
    if (large.lastChild !== playing) large.replaceChildren(...(img ? [img.cloneNode()] : []), playing);
    const from = grows && !calm ? sourceOf(ch.key) : null;
    if (from) large.animate([{ transform: over(large.getBoundingClientRect(), from) }, { transform: 'none' }], { duration: MOVE.grow, easing: SPRING });
  } else if (large) {
    const to = calm ? null : sourceOf(large.dataset.key);
    if (!to) large.remove();
    else {
      const now = large.getBoundingClientRect();
      for (const x of large.getAnimations()) x.cancel();
      const base = large.getBoundingClientRect();
      large.className = 'chapter-leaving';
      large.querySelector('video')?.pause();
      const back = large.animate([{ transform: over(base, now), opacity: 1 }, { transform: over(base, to), opacity: 1, offset: 0.8 }, { transform: over(base, to), opacity: 0 }], { duration: MOVE.grow, easing: SPRING, fill: 'forwards' });
      const gone = large;
      back.finished.then(() => gone.remove(), () => gone.remove());
    }
    large = null;
  }
  lower.style.visibility = playing ? 'hidden' : '';
  const vBottom = vrow.length ? Math.max(...vrow.map((r) => r.y + r.h)) + LOWER.under + LOWER.labels : 0;
  const wordsTop = vrow.length ? Math.min(band.lowEnd - need, vBottom + LOWER.clear) : ch && !ch.part ? band.lowEnd - need : st.row.vt;
  const wordsH = Math.max(0, band.wordsBottom - wordsTop);
  for (const x of [column, asked]) if (x) Object.assign(x.style, { top: `${wordsTop}px`, maxHeight: `${wordsH}px` });
  const swapped = !!ch && st.chap.shownKey !== ch.key && st.chap.shownKey != null && !calm && !!st.motion?.pointer;
  st.chap.shownKey = ch ? ch.key : null;
  if (swapped) for (const x of [column, asked]) x?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: MOVE.words, easing: 'ease-out' });
  const fixed = top.querySelector(':scope > .chapter-fixed') ?? top.appendChild(h('div', { class: 'chapter-fixed' }));
  const context = column?.querySelector('.reading-context') ?? null;
  if (context && st.chap.why) {
    context.style.maxHeight = `${Math.max(3 * 20, band.wordsBottom - context.getBoundingClientRect().top)}px`;
    let t = 0;
    context.addEventListener('scroll', () => { context.classList.add('scrolling'); clearTimeout(t); t = setTimeout(() => context.classList.remove('scrolling'), 700); }, { passive: true });
  }
  const long = !!context && (st.chap.why || tooTall || context.scrollHeight > context.clientHeight + 1);
  const view = st.agents?.view() ?? null;
  st.agentsToday = view?.today ?? 0;
  const cmds = commandsOf(st, ch, long);
  st.chap.shown = new Set([...cmds.map((c) => c.id), ...(cmds.hidden ?? [])]);
  const bar = frameBar(h('div', {}), band.fr, cmds, (id) => on.chapter?.(id));
  for (const x of [column, asked]) if (x) x.style.visibility = playing && !(beside.left && x === column) ? 'hidden' : '';
  if (beside.left) Object.assign(column.style, beside, { top: `${st.row.vt}px`, maxHeight: `${Math.max(0, band.wordsBottom - st.row.vt)}px` });
  const length = st.film ? st.film.root.out - st.film.root.in : 0;
  const topLine = frameLine(h('div', {}), band.fr, [h('p', { class: 'frame-title', text: st.title ?? '' }), ...(length > 0 ? [h('span', { class: 'frame-count', text: lengthWords(length) })] : [])], viewsRow('film'));
  fixed.replaceChildren(topLine, bar);
  const askBottom = band.keysTop - LOWER.keysGap;
  const askTop = Math.min(wordsTop, namesBottom(top) ?? wordsTop);
  const spot = ch ? { x: spots.left ? spots.beside + spots.wide - Math.min(ASK_WIDE, spots.wide) : spots.beside, y: askTop, w: Math.min(ASK_WIDE, spots.wide), most: askBottom - askTop } : null;
  const ask = renderAskPanel(top, st, on, wordsFor(st, ch) ?? askTarget(st, ch), askPlace(st, ch, spot, calm));
  if (asked && st.ask.on) asked.style.visibility = 'hidden';
  const fork = top.querySelector(':scope > svg.chapter-fork');
  if (fork) fork.style.visibility = playing ? 'hidden' : '';
  for (const el of [...top.children]) if (![world, fixed, lower, fork, ask, column, asked, large].includes(el) && !el.classList.contains('chapter-leaving')) el.remove();
}

function wordsWide(column) {
  if (!column) return 0;
  const { left } = column.getBoundingClientRect();
  const range = document.createRange();
  const walk = document.createTreeWalker(column, NodeFilter.SHOW_TEXT, (n) => (n.parentElement.closest('.reading-said') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT));
  let wide = 0;
  while (walk.nextNode()) { range.selectNodeContents(walk.currentNode); for (const r of range.getClientRects()) wide = Math.max(wide, r.right - left); }
  return Math.ceil(wide) + 1;
}

function wordsAt(st, ch, boxes, vrow, rest) {
  const { left, right } = st.row.band;
  const still = { x: rest.x, w: rest.w, beside: rest.x + rest.w + WORDS.beside, wide: rest.asked, left: false };
  if (ch?.done) return st.wordsAt?.W === innerWidth ? st.wordsAt.spots : still;
  st.wordsAt = null;
  if (!ch?.thing || ch.thing.act === 'read') return still;
  const about = ch.thing.of?.about;
  const pic = vrow.length ? vrow.find((r) => (ch.down ? r.key === ch.key : !!about && r.v.branch === about)) ?? vrow[0] : boxes.get(ch.key);
  if (!pic) return still;
  const x = Math.max(left, Math.min(pic.x, right - Math.min(rest.w, rest.words())));
  const w = Math.min(rest.w, right - x);
  const after = Math.min(rest.asked, right - x - w - WORDS.beside);
  const before = Math.min(rest.asked, x - WORDS.beside - left);
  const spots = after >= WORDS.least || after >= before ? { x, w, beside: x + w + WORDS.beside, wide: after, left: false } : { x, w, beside: x - WORDS.beside - before, wide: before, left: true };
  st.wordsAt = { W: innerWidth, spots };
  return spots;
}

export function receiversOf(st, ch) {
  const node = ch?.part?.node;
  const all = st.agents?.view()?.working ?? [];
  const here = all.filter((x) => node && x.part && x.part === node.name)[0] ?? null;
  const models = [...new Set(all.map((x) => modelName(x.model)))];
  const film = !all.length ? 'none connected' : models.length === 1 && models[0] ? models[0] : `${all.length} working`;
  const agent = here ? { kind: 'agent', name: here.title, model: modelName(here.model) ?? 'no model named' } : { kind: 'agent', name: FILMS, model: film };
  return [agent, { kind: 'cut0', name: OWN, model: routeWords(st) }];
}
const FILMS = "the film's agents";
// Who an ask already sent waits for, as the version page says it of one (kept.js), from the lanes as
// last read: its name is the one its versions carry, else its task's. null before they are read.
function hearsOf(st) {
  const lanes = st.agents?.lanes() ?? null;
  const names = makersOf(st.film);
  return (ask) => lanes && hearerOf(ask, { root: st.film.root.id, lanes, project: st.project, nameOf: (lane) => names.get(lane) ?? st.agents.titleOf(lane) });
}
function otherOf(st, ch) {
  const other = receiversOf(st, ch)[st.ask.to ? 0 : 1].name;
  return other.length > 28 ? `${other.slice(0, 27).trimEnd()}…` : other;
}
function routeWords(st) {
  const fireworks = st.route === 'fireworks';
  const to = fireworks ? 'Fireworks' : 'Anthropic';
  const served = (st.runs ?? []).map((r) => r.served).find((s) => typeof s === 'string' && s.startsWith(to));
  return served ?? (fireworks ? 'Fireworks, Nexus Auto' : 'Anthropic');
}
// What the panel holds for the chosen thing: what it is about, who gets it, and its exchanges
// (the asks and runs about the part, or the version's last verdict).
function panelOf(st, ch) {
  const mode = st.ask.mode ?? 'ask';
  // His own words on a post: the place it is about, and nothing else.
  if (mode === 'answer' || mode === 'comment') return { about: ch.thing?.place ?? ch.part?.node.name ?? st.title ?? '', to: null, exchanges: [] };
  const node = ch.part.node;
  const v = ch.down ? ch.version : null;
  const to = receiversOf(st, ch)[mode === 'ask' ? st.ask.to ?? 0 : 0];
  let exchanges = [];
  // A verdict shows no exchange: the facts row Verdict beside it says the current one.
  if (mode === 'ask') exchanges = exchangesOf(st, node.id, { titleOf: (lane) => st.agents?.titleOf(lane) ?? null, agoOf, waitsFor: hearsOf(st) });
  return { about: v && mode !== 'version' ? v.label : node.name, to, exchanges, cost: mode === 'ask' && to.kind === 'cut0' ? costWords(st.cost) : null };
}
// Who answers, on whose account and up to how much, in the engine's one line (run-cost.mjs), or that none
// can: nothing while it is being read, and said when it could not be.
const costWords = (c) => (c === undefined ? null : !c ? 'What it may cost could not be read' : c.can_start ? c.paid?.short ?? null : 'cut0 cannot start its own agent here');
// What his own words go to while the panel is open on something that waits, else null.
const wordsFor = (st, ch) => (ch?.thing && ['answer', 'comment'].includes(st.ask.mode) ? { thing: ch.thing.key } : null);
function askPlace(st, ch, spot, calm) {
  if (!ch || !st.ask.on || !spot) return { calm };
  return { place: spot, calm, ...panelOf(st, ch) };
}
function namesBottom(top) {
  const base = top.getBoundingClientRect().top;
  const bottoms = [...top.querySelectorAll('.chapter-name, .chapter-count')].map((e) => e.getBoundingClientRect().bottom - base);
  return bottoms.length ? Math.max(...bottoms) + 12 : null;
}

// A day as "16 Dec" (a bare date is read as that day wherever he is), or null.
export function dayOf(s) {
  if (typeof s !== 'string' || !s) return null;
  const bare = /^\d{4}-\d{2}-\d{2}$/.test(s);
  const d = new Date(bare ? `${s}T00:00:00Z` : s);
  return Number.isFinite(d.getTime()) ? d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(bare ? { timeZone: 'UTC' } : {}) }) : null;
}
const VERDICT_WORDS = { keep: 'Keep', revise: 'Revise', maybe: 'Maybe', cut: 'Cut', pick: 'Picked', accept: 'Accepted', reject: 'Rejected', hold: 'On hold' };
export function verdictWords(v) {
  if (!v) return 'None yet';
  const head = VERDICT_WORDS[v.status] ?? v.status;
  return [head, v.text, v.by ? `From ${v.by}${v.at && dayOf(v.at) ? `, ${dayOf(v.at)}` : ''}` : null].filter(Boolean).join('. ');
}

export function stateOf(v, node) {
  if (!v) return '';
  return v.state === 'superseded' ? 'Replaced' : v.state === 'not built' ? 'Not built yet' : v.state === 'building' ? 'Being built' : v === currentOf(node) && inFilm(node) ? 'In the film' : 'Not in the film';
}

const WAITS = { kept: 'kept shot gone', short: 'kept shot shorter', lock: 'not as locked', plan: 'plan waiting', pick: 'choice waiting', change: 'change waiting', question: 'question waiting', confirm: 'answer to confirm' };
const waitsAs = (x) => (x.act === 'confirm' ? 'confirm' : x.kind === 'hold' || x.kind === 'post' ? 'question' : x.kind === 'kept' && x.of.items.every((k) => k.state === 'shortened') ? 'short' : x.kind);
const stillPlays = (x) => (x.kind === 'kept' || x.kind === 'lock') && x.of.items.every((k) => k.film === true);
const sentence = (list) => { const t = list.filter(Boolean).join(', '); return t ? t[0].toUpperCase() + t.slice(1) : ''; };
function countLines(node, waits, some, room, most) {
  const v = versionsOf(node);
  const pale = [v.others.length ? plural(v.list.length, 'version') : null, some && !inFilm(node) ? 'not in the film' : null].filter(Boolean);
  const ink = waits ? [WAITS[waitsAs(waits)]] : [];
  const wrap = (t) => {
    const out = [];
    for (const w of t.split(' ').filter(Boolean)) { const next = out.length ? `${out.at(-1)} ${w}` : w; if (out.length && countWidth(next) <= room) out[out.length - 1] = next; else out.push(w); }
    return out;
  };
  let lines = wrap(sentence([...pale, ...ink]));
  while (lines.length > most && pale.length + ink.length > 1) { pale.shift(); lines = wrap(sentence([...pale, ...ink])); }
  const out = lines.length > most ? [...lines.slice(0, most - 1), lines.slice(most - 1).join(' ')] : lines;
  out.waits = ink.length ? { left: pale.join(' ').split(' ').filter(Boolean).length } : null;
  return out;
}
function waitingInk(line, waits) {
  if (!waits) return [line];
  const words = line.split(' ');
  const pale = words.slice(0, waits.left).join(' ');
  const ink = words.slice(waits.left).join(' ');
  waits.left = Math.max(0, waits.left - words.length);
  return [pale && `${pale}${ink ? ' ' : ''}`, ink && h('span', { class: 'waits', text: ink })].filter(Boolean);
}

// Answers on their keys, each a button; the one he gave before is marked, and the one whose song or
// picture is in hand (`inHand`, its words).
function answersList(answers, on, inHand = null) {
  return h('ol', { class: 'reading-answers' }, ...answers.map((a) => h('li', {},
    h('button', { class: `reading-choice${a.on ? ' on' : ''}`, type: 'button', 'data-answer': a.key, ...(a.on ? { 'aria-pressed': 'true' } : {}), onmousedown: (ev) => ev.preventDefault(), onclick: () => on?.chapter?.(a.id) },
      h('span', { class: 'frame-key', text: a.key }), h('span', { class: `reading-answer${inHand !== null && a.label === inHand ? ' in-hand' : ''}` }, h('span', { text: a.label }), ...(a.note ? [h('span', { class: 'reading-note', text: a.note })] : []))))));
}
function askingOf(st, x, on, inHand = null) {
  const w = wordsHere(st, x);
  const lines = [h('p', { class: 'reading-who', text: w.who }), h('p', { class: 'reading-question', text: w.question })];
  if (w.said) lines.push(h('p', { class: 'reading-his', text: x.act === 'read' ? `You: ${w.said}` : w.said }));
  if (w.lines.length) lines.push(h('ol', { class: 'reading-plan' }, ...w.lines.map((t) => h('li', { text: t }))));
  const answers = [...w.answers.map((a, i) => ({ ...a, key: String(i + 1), id: `answer:${i + 1}` })), ...[['G', 'lift'], ['X', 'decline'], ['C', 'change']].filter(([, id]) => w.other[id]).map(([key, id]) => ({ label: w.other[id].done, key, id }))];
  if (answers.length) lines.push(answersList(answers, on, inHand));
  if (w.more) lines.push(h('p', { class: `reading-context${x.act === 'read' ? ' whole' : ''}${st.chap.why ? ' open' : ''}`, text: w.more }));
  return lines;
}
export function postedAt(st, partId) {
  const all = [...(st.posts?.values() ?? [])].filter((p) => p.title && !p.replaced && (!p.asks || p.status === 'answered') && partOf(st.film, st.row.parts ?? [], p.at) === partId);
  return all.sort((a, b) => String(b.time ?? '').localeCompare(String(a.time ?? '')))[0] ?? null;
}
const fileCell = (f) => h('dd', { class: 'reading-export' }, f.url ? h('a', { class: 'reading-download', href: f.url, download: '', text: /\.[a-z]\w{1,5}$/i.test(f.name) ? f.name : `${f.name}.fcpxml` }) : h('span', { text: f.name }));
export function readingOf(st, ch, on = null) {
  const lines = [];
  if (st.said) lines.push(h('p', { class: 'reading-said', text: st.said }));
  if (st.chap.file) lines.push(h('dl', { class: 'reading-list' }, h('dt', { text: 'Export' }), fileCell(st.chap.file)));
  const want = st.chap.want;
  if (want && ch.preview?.id === want && ch.preview.status !== 'ready' && !ch.version?.asked) lines.push(h('p', { class: 'reading-status', text: ['failed', 'none'].includes(ch.preview.status) ? 'It could not be made' : 'Being made' }));
  if (ch.done) {
    lines.push(h('p', { class: 'reading-who', text: `You, ${agoOf(ch.done.time)}` }), h('p', { class: 'reading-question', text: ch.done.label }), h('p', { class: 'reading-asked', text: ch.done.question }));
    if (ch.done.change) lines.push(answersList([{ key: 'C', id: 'change', label: CHANGE }], on));
  } else if (ch.thing) {
    lines.push(...askingOf(st, ch.thing, on, ch.down && ch.version?.asked && !ch.version.shot ? ch.version.label : null));
  } else if (ch.version) {
    const v = ch.version;
    const state = stateOf(v, ch.part.node);
    const exPart = Array.isArray(st.explain?.film?.arc) ? st.explain.film.arc.find((p) => p?.id === ch.part.id) ?? null : null;
    const whyText = v.reason || (exPart?.reason_status === 'hidden' ? 'Hidden until picked' : 'No reason given');
    const methods = Array.isArray(exPart?.methods) ? exPart.methods.map((m) => m?.label || m?.concept).filter(Boolean) : [];
    const openNotes = Array.isArray(exPart?.open_notes) ? exPart.open_notes.length : 0;
    const premise = st.explain?.film?.premise;
    const premiseText = typeof premise === 'string' ? premise : typeof premise?.text === 'string' ? premise.text : null;
    const shots = st.shots?.get(shotsAsk(st, ch)) ?? 0;
    const posted = ch.down ? null : postedAt(st, ch.part.id);
    const rows = [
      ...(!ch.down ? [['Film', premiseText ?? 'No premise yet', premiseText ? 'premise' : 'none'], ...(movieWords(st.movie) ? [['Movie', '', 'movie']] : [])] : []),
      ['Version', v.label, 'version'],
      ['State', state, 'state'],
      ...(ch.down ? [['Made', dayOf(v.date) ?? 'Not given', v.date ? 'made' : 'none'], ['Verdict', verdictWords(v.verdict), v.verdict ? 'verdict' : 'none'], ['Export', v.file?.name ?? 'None yet', v.file ? 'export' : 'none']] : []),
      ...(shots > 0 ? [['Shots', String(shots), 'shots']] : []),
      ...(v.direction ? [['What it does', v.direction, 'direction']] : []),
      ...(methods.length ? [['Method', methods.join(', '), 'method']] : []),
      ['Why', whyText, v.reason ? 'reason' : 'none'],
      ...(openNotes ? [['Open notes', String(openNotes), 'notes']] : []),
      ...(v.writer ? [['Agent', v.writer, 'who']] : []),
      ...(!ch.down && posted ? [['Posted', posted.title, 'posted']] : []),
    ];
    for (const k of ['Shots', 'Open notes', 'Method']) if (!ch.down && rows.length > 8 && rows.some((r) => r[0] === k)) rows.splice(rows.findIndex((r) => r[0] === k), 1);
    const cell = (t, c) => (c === 'posted' ? h('dd', { class: 'reading-posted' }, h('button', { class: 'reading-download', type: 'button', onmousedown: (ev) => ev.preventDefault(), onclick: () => on?.chapter?.('post'), text: t }))
      : c === 'export' ? fileCell(v.file) : c === 'movie' ? movieCell(st.movie, on) : h('dd', { class: `reading-${c}`, text: t }));
    lines.push(h('dl', { class: 'reading-list' }, ...rows.flatMap(([k, t, c]) => [h('dt', { text: k }), cell(t, c)])));
  }
  return lines.length ? h('div', { class: 'chapter-reading' }, ...lines) : null;
}
