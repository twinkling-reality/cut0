//
//
import { h, fill, modelName } from './view.js';
import { frameOf, frameBar, frameLine, viewsRow } from './frame.js';
import { still, stillUrl, previewOf } from './canvas.js';
import { currentOf, inFilm, makersOf } from './model.js';
import { nextOf, nextLabel, partOf } from './next.js';
import { wordsOf, canChange, CHANGE } from './asking.js';
import { questionBlock, answeredBlock } from './question.js';
import { saidOfPart, saidOfFilm, saidCell, saidAll } from './said.js';
import { agoOf } from './chapters-agents.js';
import { renderAskPanel, askedBlock, askTarget, verdictTarget, newVersionTarget, exchangesOf, cut, OWN, ASK_WIDE, ASK_LEAST } from './chapters-ask.js';
import { MOVE, SPRING, OUT, calmNow, carried, drawOn, over } from './motion.js';
import { pictureCorner } from './picture.js';
import { hearerOf } from './kept.js';
import { movieCell, movieWords } from './movie.js';
import { calledBy, onlyNumber } from './chat-words.js';
import { clipAsk } from './grid.js';
import { lengthWords, shortName, doesWords } from './version-words.js';

const PICK = { w: 492 / 1920, gap: 1 / 3 };
const PAGE = { tall: 0.16, most: 12 };
const NAME = { under: 12, line: 14, lines: 2, count: 18, slot: 72, stub: 62, apart: 14 };
const STUB = { at: 0.3, most: 40, corner: 12 };
const LOWER = { fork: 20, top: 40, pad: 14, slot: 96, roomy: 150, fine: 110, share: 240, most: 0.25, under: 8, labels: 60, answers: 56, words: 160, least: 72, keep: 140, smallest: 48, keysGap: 16 };
const labelsOf = (ch) => (ch?.list[0]?.post ? LOWER.answers : LOWER.labels);
const wordsRoom = (st, ch, high = LOWER.keep) => st.row.band.lowEnd - st.row.vt - high - LOWER.under - labelsOf(ch);
const WORDS = { column: 440, beside: 48, asked: 440, least: 320 };
const MARK = { out: 6 };
const EMPTY = { node: null, preview: null };

const shapes = new Map();
let told = null;
// Told too once the face has loaded: the names are measured in it.
export const onShape = (f) => { told = f; if (typeof document !== 'undefined') document.fonts?.ready.then(() => told?.()); };
// A picture's shape when known, else null (not loaded yet, or no picture).
export function shapeKnown(st, it) {
  const url = stillUrl(st, previewOf(it));
  return url ? shapes.get(url.split('?')[0]) ?? null : null;
}

const building = (node) => node.versions.some((v) => v.state === 'building');
const RANK = { building: 1, 'not built': 2, superseded: 4 };
function versionsOf(node) {
  const row = currentOf(node);
  const others = node.versions.filter((v) => v !== row && !v.now);
  const rank = (v) => (v.run && v.status === 'picked' ? 0 : RANK[v.state] ?? 3);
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
const countWidth = (text, air = 4) => measure(text, '400 11px Inter, system-ui, sans-serif', '0px') + air;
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
  const shapesOf = (list) => list.map((p) => (p.pic ? shape(p.pic) : null)).filter((a) => a > 0);
  const played = shapesOf(parts.filter((p) => inFilm(p.node)));
  const known = played.length ? played : shapesOf(parts);
  const tally = new Map();
  for (const a of known) tally.set(Math.round(a * 100), (tally.get(Math.round(a * 100)) ?? 0) + 1);
  const commonest = [...tally].sort((x, y) => y[1] - x[1] || x[0] - y[0])[0];
  const usual = commonest ? known.find((a) => Math.round(a * 100) === commonest[0]) : 16 / 9;
  const shaped = parts.map((p) => ({ p, pic: p.pic, a: (p.pic ? shape(p.pic) : null) ?? usual }));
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
    const r = { key: `part:${p.id}`, it: pic ?? EMPTY, empty: !pic, out: !inFilm(p.node), part: i, x, y: band.top, w: P * a, h: P, slot: slots[i], others: versionsOf(p.node).others.length };
    x += r.slot + gap;
    return r;
  });
  const bottom = band.top + P + NAME.under + NAME.lines * NAME.line + NAME.count + NAME.line;
  const x1 = items.length ? items.at(-1).x + items.at(-1).slot + (tail ? stubOff(gap) + STUB.corner : 0) : band.left;
  const box = { x0: band.left, y0: band.top, x1: Math.max(x1, band.left), y1: bottom };
  const vt = bottom + LOWER.top;
  return { items, parts, P, gap, band: { ...band, bottom }, box, fork: bottom + LOWER.fork, vt, byKey: new Map(items.map((r) => [r.key, r])) };
}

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
function shareOut(wide, room, pad) {
  let free = room - pad * (wide.length - 1);
  let rest = [...wide];
  for (let s = free / rest.length; rest.some((w) => w > s); s = free / Math.max(1, rest.length)) {
    free -= rest.filter((w) => w > s).reduce((n, w) => n + w, 0);
    rest = rest.filter((w) => w <= s);
    if (!rest.length) break;
  }
  const s = Math.max(LOWER.slot, Math.min(LOWER.share, rest.length ? free / rest.length : 0));
  return wide.map((w) => Math.max(w, s));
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
    else if (v !== ch.row) { const preview = lookOf(st, ch, v); if (preview) it = { node, preview }; }
    return { v, it, empty: it === EMPTY, key: `vrow:${v.id}`, a: it === EMPTY ? null : shapeKnown(st, it) };
  });
  const tally = new Map();
  for (const o of list) if (o.a > 0) tally.set(Math.round(o.a * 100), [(tally.get(Math.round(o.a * 100))?.[0] ?? 0) + 1, o.a]);
  const commonest = [...tally.values()].sort((x, y) => y[0] - x[0])[0]?.[1];
  const usual = commonest ?? (part && !part.empty ? shapeKnown(st, part.it) : null) ?? 16 / 9;
  for (const o of list) if (!(o.a > 0)) o.a = usual;
  const need = st.wordsNeed ?? LOWER.words;
  const over = (!!ch.thing || !!ch.done) && need > wordsRoom(st, ch);
  const above = (words) => band.lowEnd - words - LOWER.under - labelsOf(ch) - row.vt;
  const tall = Math.min(LOWER.most * innerHeight, over ? Math.max(LOWER.smallest / 2, above(need)) : Math.max(LOWER.keep, above(Math.max(need, ASK_LEAST))));
  const room = band.right - band.left;
  const heightAt = (least) => {
    let V = (room - LOWER.pad * (list.length - 1)) / list.reduce((n, x) => n + x.a, 0);
    for (let i = 0; i < 12; i++) {
      const narrow = list.filter((o) => o.a * V < least).length;
      V = (room - LOWER.pad * (list.length - 1) - narrow * least) / Math.max(1e-6, list.filter((o) => o.a * V >= least).reduce((n, x) => n + x.a, 0));
    }
    return V;
  };
  const roomy = heightAt(LOWER.roomy);
  const V = Math.max(LOWER.smallest / 2, Math.min(tall, roomy >= LOWER.fine ? roomy : heightAt(LOWER.slot)));
  const wides = list.map((o) => o.a * V);
  const slots = ch.list[0].post ? wides.map((w) => Math.max(w, LOWER.slot)) : shareOut(wides, room, LOWER.pad);
  const wide = slots.reduce((n, w) => n + w, 0) + LOWER.pad * (list.length - 1) - slots.at(-1) + list.at(-1).a * V;
  const all = slots.reduce((n, w) => n + w, 0) + LOWER.pad * (list.length - 1);
  const p = row.items[ch.index];
  const drop = p ? trunkX(row, ch.index, p, 1) : band.left;
  let x = clamp(drop - wide / 2, band.left, Math.max(band.left, band.right - all));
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
  const canUse = down && !inRow && !version.post && (versionsChoice?.status === 'open' || (versionsChoice?.status === 'picked' && !!versionsChoice.ruling)) && version.state !== 'superseded' && version.state !== 'not built' && version.state !== 'building' && !version.waits && version.id !== node.playing && !(version.status === 'picked' && !inFilm(node)) && !(version.run && version.status !== 'open');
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
    return [{ id: 'send', keys: ['Return'], label: st.ask.mode === 'version' && agentFor(st, ch).lane ? 'Send' : SEND[st.ask.mode] ?? 'Send' }, panelOf(st, ch).exchanges.length > 1 && { id: 'earlier', keys: ['↑', '↓'], label: 'Earlier' },
      agents && otherOf(st, ch) && { id: 'to', keys: ['Tab'], label: otherOf(st, ch) }, { id: 'cancel', keys: ['Esc'], label: 'Close' }].filter(Boolean);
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
  const close = !!st.chap.said && { id: 'escape', keys: ['Esc'], label: 'Close' };
  let want;
  if (ch.thing && (ch.thing.kind === 'kept' || ch.thing.kind === 'lock')) {
    want = [shots, use, play, long && { id: 'why', keys: ['W'], label: st.chap.why ? 'Close' : 'Why' }, { id: 'versions', keys: ['←', '→'], label: 'Versions' }, verdictTarget(ch) && { id: 'verdict', keys: ['V'], label: 'Verdict' }, newVersionTarget(ch) && { id: 'new', keys: ['N'], label: 'New version' }, ask];
  } else if (ch.thing) {
    const w = wordsHere(st, ch.thing);
    const heard = ch.down && ch.version.asked;
    const ways = !ch.down ? parts : ch.list.length > 1 || !heard ? { id: 'versions', keys: ['←', '→'], label: ch.version.post ? rowName(ch.list) : 'Versions' } : null;
    want = [
      ch.thing.act === 'again' && { id: 'escape', keys: ['Esc'], label: 'Back' },
      ...(heard ? [play, ways] : ch.down ? [below, play] : ch.list[0]?.asked ? [down, play] : [play]),
      w.words && { id: 'words', keys: ['/'], label: w.words === 'comment' ? 'Comment' : w.answers.length ? 'In your words' : 'Answer' },
      w.other.reasons && { id: 'reasons', keys: ['R'], label: 'Reasons' },
      long && { id: 'why', keys: ['W'], label: st.chap.why ? 'Close' : ch.thing.act === 'read' ? 'More' : 'Why' },
      ways, !ch.down && down, shots, !w.words && ask,
    ];
  } else if (ch.down) {
    const verdict = verdictTarget(ch) && { id: 'verdict', keys: ['V'], label: 'Verdict' };
    const nv = newVersionTarget(ch) && { id: 'new', keys: ['N'], label: 'New version' };
    const ways = ch.list.length > 1 && { id: 'versions', keys: ['←', '→'], label: ch.version.post ? rowName(ch.list) : 'Versions' };
    const job = [play, use || nv, verdict].filter(Boolean);
    const all = (close ? [close, play, ways, shots] : [ways, (!ways || job.length < most - 1) && shots, ...job]).filter(Boolean);
    const out = [...all.slice(0, most), next].filter(Boolean);
    const shown = new Set(out.map((c) => c.id));
    out.hidden = ['up', 'versions', ...[shots, nv, ask, verdict].filter((c) => c && !shown.has(c.id)).map((c) => c.id)];
    return out;
  } else {
    const nv = newVersionTarget(ch) && { id: 'new', keys: ['N'], label: 'New version' };
    want = close ? [close, play, parts, shots] : [parts, ...(next ? [shots, play, nv, ask, down] : [down, shots, play, nv, ask])];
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
function nameRoom(row, i, b, k) {
  const most = Math.max(0, Math.min(row.band.right - b.x, (row.items[i].slot + row.gap) * k - 8));
  if (i === row.items.length - 1) return most;
  const word = Math.ceil(Math.max(0, ...String(row.parts[i].node.name ?? '').split(/\s+/).map((t) => nameWidth(t, 600))));
  return Math.max(0, most - NAME.apart, Math.min(most - 8, word));
}
function trunkX(row, i, b, k) {
  const { slot } = row.items[i];
  const name = Math.max(0, ...nameLines(row.parts[i].node.name, nameRoom(row, i, b, k), 600).map((t) => nameWidth(t, 600)));
  const count = countWidth(plural(versionsOf(row.parts[i].node).list.length, 'version'), 12);
  return Math.max(stubX(b, slot * k, row.gap * k), Math.min(b.x + (slot + row.gap) * k - 10, b.x + Math.ceil(Math.max(name + 8, count))));
}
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
    el.classList.toggle('out', r.out);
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
    const whole = Math.max(0, Math.min(edge, trunk ? trunkX(row, i, b, k) - b.x - 6 : r.slot * k + gap - 8));
    const room = trunk ? whole : nameRoom(row, i, b, k);
    const lines = nameLines(node.name, room, 600);
    const name = h('div', { class: `chapter-name${inFilm(node) ? '' : ' out'}${chosen ? ' chosen' : ''}`, 'data-part': String(i) },
      h('span', { class: 'chapter-name-text' }, ...lines.map((t) => h('span', { class: 'chapter-name-line', text: t }))));
    Object.assign(name.style, { left: `${b.x}px`, top: `${b.y + b.h + NAME.under}px`, width: `${room}px` });
    words.push(name);
    const here = next?.part === node.id ? next : chosen ? (st.waiting ?? []).find((x) => x.part === node.id && !x.stale) ?? null : null;
    const waits = here && !stillPlays(here) ? here : null;
    const wide = whole + (trunk ? 6 : 0);
    const said = countLines(node, waits, some, wide, 2);
    if (said.length) {
      const count = h('div', { class: 'chapter-count', 'data-part': String(i) }, ...said.flatMap((t, j) => [j ? ' ' : null, h('span', { class: 'chapter-count-line' }, ...waitingInk(t, said.waits))]));
      Object.assign(count.style, { left: `${b.x}px`, top: `${b.y + b.h + NAME.under + NAME.lines * NAME.line + 4}px`, width: `${wide}px` });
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
    const s = trunkX(row, ch.index, part, st.cam.k);
    const fy = row.fork;
    const c = Math.max(1, Math.min(STUB.corner, s - part.x - part.w, (fy - y) / 3));
    const order = [...vrow].sort((a, b) => (a.v === ch.row) - (b.v === ch.row));
    for (const v of order) {
      const cx = v.x + v.w / 2;
      const apart = Math.abs(cx - s);
      const off = Math.min(c, apart / 2);
      const turn = Math.min(off, (v.y - fy) / 2);
      const dir = cx >= s ? 1 : -1;
      const d = `${drop(part.x + part.w, y, s, fy - off, c)} Q ${f2(s)} ${f2(fy)} ${f2(s + dir * off)} ${f2(fy)} H ${f2(cx - dir * turn)} Q ${f2(cx)} ${f2(fy)} ${f2(cx)} ${f2(fy + turn)} V ${f2(v.y)}`;
      const film = v.v === ch.row && inFilm(ch.part.node);
      const building = v.v.state === 'building' && !calmNow();
      pathOf(paths, apart < 2 ? drop(part.x + part.w, y, s, v.y, c) : d,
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
  const plays = !!ch && st.chap.play?.key === ch.key;
  root.toggleAttribute('data-asking', !!ch?.thing && ch.thing.act !== 'read');
  const boxes = drawMap(world, st, ch);
  const band = st.row.band;
  const room = band.right - band.left;
  const colW = Math.min(WORDS.column, (room - WORDS.beside) / 2);
  const askedW = Math.min(WORDS.asked, room - colW - WORDS.beside);
  let column = top.querySelector(':scope > .chapter-chosen');
  let asked = top.querySelector(':scope > .chapter-asked-place');
  const about = [ch?.key, ch?.thing?.key, ch?.done?.key].join(' ');
  if (ch) {
    const block = readingOf(st, ch, on, plays);
    if (!column) column = top.appendChild(h('div', { class: 'chapter-chosen' }));
    fill(column, [block], about);
    column.dataset.part = String(ch.index);
    Object.assign(column.style, { left: `${band.left}px`, width: `${colW}px`, maxHeight: 'none' });
    const block2 = !ch.part ? null : saidOpen(st, ch, on) ?? askedBlock(st, ch.part.node.id, askedBy(st));
    if (block2) {
      if (!asked) asked = top.appendChild(h('div', { class: 'chapter-asked-place' }));
      fill(asked, [block2], about);
      Object.assign(asked.style, { left: `${band.left + colW + WORDS.beside}px`, width: `${askedW}px`, maxHeight: 'none' });
    } else if (asked) { asked.remove(); asked = null; }
  } else {
    column?.remove(); column = null;
    asked?.remove(); asked = null;
  }
  const tallest = () => Math.max(LOWER.least, ...[column, st.chap.said ? null : asked].filter(Boolean).map((x) => x.scrollHeight));
  const teaser = column?.querySelector('.reading-context:not(.open, .whole)') ?? null;
  const tooTall = !!teaser && !plays && !!ch.list.length && tallest() > wordsRoom(st, ch, LOWER.fine);
  if (tooTall) { teaser.style.display = 'none'; if (teaser.previousElementSibling) teaser.previousElementSibling.style.marginBottom = '0'; }
  const asks = !!ch?.thing || !!ch?.done;
  if (column && !asks && !plays && ch.list.length) {
    const was = st.wordsNeed;
    st.wordsNeed = Infinity;
    const wide = versionsRow(st, ch, W);
    const r = wide.find((x) => x.v === ch.version);
    const does = r ? doesWords(r.v, againstOf(st, ch, r.v)) : null;
    const whole = does && measure(does, '400 11px Inter, system-ui, sans-serif', '-0.13px') <= r.slot * (newsOf(r, ch, st.chap.want) ? 1.6 : 2.5);
    fitFacts(column, wordsRoom(st, ch, wide[0].h), whole ? ['What it does', ...(does === r.v.reason ? ['Why'] : [])] : []);
    if (asked && !st.chap.said) fitFacts(asked, wordsRoom(st, ch, wide[0].h));
    st.wordsNeed = was;
  }
  const measured = () => { st.wordsNeed = (st.chap.why || ch?.done || plays) && st.wordsNeed != null ? st.wordsNeed : tallest(); return st.wordsNeed; };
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
    el.classList.toggle('replaced', outOfIt(r.v, ch.part?.node ?? null));
    el.classList.toggle('chosen', !!ch && ch.key === r.key);
    Object.assign(el.style, { left: `${r.x}px`, top: `${r.y}px`, width: `${r.w}px`, height: `${r.h}px` });
    el.style.setProperty('--r', `${pictureCorner(r.w, r.h)}px`);
    const img = r.empty ? null : still(st, r);
    if (!r.empty) shapeOf(st.media.get(`still:${r.key}`));
    if (img ? el.firstChild !== img || el.children.length !== 1 : el.firstChild) el.replaceChildren(...(img ? [img] : []));
    kids.push(el);
    const chosen = !!ch && ch.key === r.key;
    const ticked = r.v === ch.row && inFilm(ch.part?.node ?? null);
    const state = newsOf(r, ch, st.chap.want);
    const does = r.v.post ? null : doesWords(r.v, r.v === ch.row ? { ...againstOf(st, ch, r.v), against: null } : againstOf(st, ch, r.v));
    const label = h('div', { class: `version-label${outOfIt(r.v, ch.part?.node ?? null) ? ' replaced' : ''}${chosen ? ' chosen' : ''}`, 'data-ver': r.key },
      h('span', { class: 'version-label-text' }, h('span', { text: fitLine(r.v.post ? r.v.label ?? '' : shortName(r.v, ch.part?.node.name), r.slot - (ticked ? 14 : 0), chosen ? 600 : 400) }), ...(ticked ? [h('span', { class: 'chapter-tick', text: ' ✓' })] : [])),
      ...(state ? [h('span', { class: `version-state${r.v.broke ? ' broke' : r.v.waits && !r.v.post ? ' waits' : ''}`, text: state })] : []),
      ...(does ? [h('span', { class: `version-does${state ? ' short' : ''}`, text: does })] : []));
    Object.assign(label.style, { left: `${r.x}px`, top: `${r.y + r.h + LOWER.under}px`, width: `${r.slot}px` });
    kids.push(label);
  }
  for (const [kk, el] of st.media) if (kk.startsWith('pic:vrow:') && !keep.has(kk)) { el.remove(); st.media.delete(kk); }
  let vmark = lower.querySelector(':scope > .chapter-mark');
  if (!vmark) vmark = h('div', { class: 'chapter-mark' }, ...['tl', 'tr', 'bl', 'br'].map((x) => h('i', { class: x })));
  placeMark(vmark, ch?.down ? vrow.find((r) => r.key === ch.key) ?? null : null, ch?.key);
  fill(lower, [...kids, vmark]);
  carried(lower, [{ opacity: 0, transform: `translateY(${MOVE.rising}px)` }, { opacity: 1, transform: 'none' }], { id: 'rise', duration: MOVE.rise, easing: OUT }, st.motion?.forkAt);
  drawFork(top, st, ch, boxes, vrow);
  let large = top.querySelector(':scope > .chapter-large');
  const playing = plays ? st.chap.play.el : null;
  const beside = {};
  { const own = ownStill(st, ch, vrow); if (own) { still(st, own); shapeOf(st.media.get(`still:${own.key}`)); } }
  const sourceOf = (key) => { const el = st.media.get(`pic:${key}`); return el?.isConnected && el.style.display !== 'none' ? el.getBoundingClientRect() : null; };
  if (playing) {
    const r = ch.down ? vrow.find((x) => x.key === ch.key) : st.row.byKey.get(ch.key);
    const own = ownStill(st, ch, vrow);
    const a = own ? shapeKnown(st, own.it) ?? 16 / 9 : playing.videoWidth > 0 ? playing.videoWidth / playing.videoHeight : 16 / 9;
    const high = band.lowEnd - st.row.vt;
    const wide = column?.firstChild ? Math.min(colW, wordsWide(column)) : 0;
    const words = !wide ? 0 : (ch.version?.asked ? wide : Math.max(Math.min(wide, WORDS.least), Math.min(colW, room - high * a - WORDS.beside))) + WORDS.beside;
    const hh = Math.max(0, Math.min(high, (room - words) / a));
    if (words) Object.assign(beside, { left: `${band.left + hh * a + WORDS.beside}px`, width: `${words - WORDS.beside}px` });
    const grows = !large;
    if (!large) large = top.appendChild(h('div', { class: 'chapter-large' }));
    large.dataset.key = ch.key;
    Object.assign(large.style, { left: `${band.left}px`, top: `${st.row.vt}px`, width: `${hh * a}px`, height: `${hh}px` });
    large.style.setProperty('--r', `${pictureCorner(hh, hh)}px`);
    const img = r && !r.empty ? st.media.get(`still:${r.key}`) : null;
    const bars = own ? st.media.get(`still:${own.key}`)?.dataset.trim : null;
    if (bars) playing.style.setProperty('object-view-box', bars);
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
  const vBottom = vrow.length ? Math.max(...vrow.map((r) => r.y + r.h)) + LOWER.under + labelsOf(ch) : 0;
  const wordsTop = vrow.length ? (asks ? Math.min(band.lowEnd - need, vBottom) : vBottom) : ch && !ch.part ? band.lowEnd - need : st.row.vt;
  const wordsH = Math.max(0, band.wordsBottom - wordsTop);
  for (const x of [column, asked]) if (x) Object.assign(x.style, { top: `${wordsTop}px`, maxHeight: `${wordsH}px` });
  saidFoot(asked?.querySelector('.chapter-said') ?? null, st);
  const swapped = !!ch && st.chap.shownKey !== ch.key && st.chap.shownKey != null && !calm && !!st.motion?.pointer;
  st.chap.shownKey = ch ? ch.key : null;
  if (swapped) for (const x of [column, asked]) x?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: MOVE.words, easing: 'ease-out' });
  const fixed = top.querySelector(':scope > .chapter-fixed') ?? top.appendChild(h('div', { class: 'chapter-fixed' }, h('div', {}), h('div', {})));
  const [lineAt, barAt] = fixed.children;
  const context = column?.querySelector('.reading-context') ?? null;
  if (context && st.chap.why) {
    context.style.maxHeight = `${Math.max(3 * 20, band.wordsBottom - context.getBoundingClientRect().top)}px`;
    let t = 0;
    context.onscroll = () => { context.classList.add('scrolling'); clearTimeout(t); t = setTimeout(() => context.classList.remove('scrolling'), 700); };
  }
  const long = !!context && (st.chap.why || tooTall || context.scrollHeight > context.clientHeight + 1);
  const view = st.agents?.view() ?? null;
  st.agentsToday = view?.today ?? 0;
  const cmds = commandsOf(st, ch, long);
  st.chap.shown = new Set([...cmds.map((c) => c.id), ...(cmds.hidden ?? [])]);
  frameBar(barAt, band.fr, cmds, (id) => on.chapter?.(id), about);
  for (const x of [column, asked]) if (x) x.style.visibility = playing && !(beside.left && x === column) ? 'hidden' : '';
  if (beside.left) Object.assign(column.style, beside, { top: `${st.row.vt}px`, maxHeight: `${Math.max(0, band.wordsBottom - st.row.vt)}px` });
  const length = st.film ? st.film.root.out - st.film.root.in : 0;
  frameLine(lineAt, band.fr, [h('p', { class: 'frame-title', text: st.title ?? '' }), ...(length > 0 ? [h('span', { class: 'frame-count', text: lengthWords(length) })] : [])], viewsRow('film'));
  const askBottom = band.keysTop - LOWER.keysGap;
  const askTop = Math.min(wordsTop, namesBottom(top) ?? wordsTop);
  const spot = ch ? { x: spots.left ? spots.beside + spots.wide - Math.min(ASK_WIDE, spots.wide) : spots.beside, y: askTop, w: Math.min(ASK_WIDE, spots.wide), most: askBottom - askTop } : null;
  const ask = renderAskPanel(top, st, on, wordsFor(st, ch) ?? askTarget(st, ch), askPlace(st, ch, spot, calm));
  if (asked && st.ask.on) asked.style.visibility = 'hidden';
  const fork = top.querySelector(':scope > svg.chapter-fork');
  if (fork) fork.style.visibility = playing ? 'hidden' : '';
  for (const el of [...top.children]) if (![world, fixed, lower, fork, ask, column, asked, large].includes(el) && !el.classList.contains('chapter-leaving')) el.remove();
}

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

function wordsWide(column) {
  if (!column) return 0;
  const { left } = column.getBoundingClientRect();
  const range = document.createRange();
  const walk = document.createTreeWalker(column, NodeFilter.SHOW_TEXT, (n) => (n.parentElement.closest('.reading-said') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT));
  let wide = 0;
  while (walk.nextNode()) { range.selectNodeContents(walk.currentNode); for (const r of range.getClientRects()) wide = Math.max(wide, r.right - left); }
  return Math.ceil(wide) + 1;
}

const FEWER = (list) => list.querySelector('dd.reading-yours[data-of="part"]')?.fewer?.();
const BARE = (list) => list.querySelector('dd.reading-yours[data-of="film"]')?.bare?.();
const GIVES = ['Made', 'Agent', 'Also', 'Technique', 'Shots', FEWER, BARE, 'State', FEWER, 'Posted', 'Film', 'Verdict', 'Version'];
function fitFacts(column, room, said = []) {
  const list = column.querySelector('.reading-list');
  const over = () => column.scrollHeight > room;
  if (!list) return;
  const order = [...list.querySelectorAll('dt')];
  const gone = [];
  const shown = (x) => x.style.display !== 'none';
  const show = (row, on) => row.forEach((x) => { x.style.display = on ? '' : 'none'; });
  const leave = () => gone.flat().filter((x) => !shown(x)).forEach((x) => x.remove());
  for (const k of [...said, ...GIVES]) {
    if (!over()) break;
    if (typeof k === 'function') { k(list); continue; }
    const dt = order.find((x) => shown(x) && x.textContent === k);
    if (!dt) continue;
    gone.push([dt, dt.nextElementSibling]);
    show(gone.at(-1), false);
  }
  if (!over()) {
    for (const row of gone.filter(([dt]) => !said.includes(dt.textContent)).reverse()) {
      show(row, true);
      if (over()) show(row, false);
    }
    leave();
    return;
  }
  leave();
  for (const most of [2, 1]) for (const dd of [...list.querySelectorAll('dd')].reverse()) { if (!over()) return; for (const x of dd.matches('.reading-yours') ? dd.querySelectorAll('.said-words, .said-before') : [dd]) x.style.webkitLineClamp = String(most); }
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
// The model cut0's own agent runs, as its last run on this route said it; before the first, whose it is.
function ownModel(st) {
  const fireworks = st.route === 'fireworks';
  const last = (st.runs ?? []).find((r) => typeof r.served === 'string' && r.served.startsWith('Fireworks') === fireworks && (fireworks || r.model));
  if (last) return fireworks ? last.served : modelName(last.model);
  const paid = st.cost?.paid;
  return fireworks ? 'Fireworks, Nexus Auto' : paid?.free ? null : paid?.account ?? paid?.program ?? null;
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
const VERDICT_WORDS = { keep: 'Keep', revise: 'Revise', maybe: 'Maybe', cut: 'Drop', pick: 'Picked', accept: 'Accepted', reject: 'Rejected', hold: 'On hold' };
export function verdictWords(v) {
  if (!v) return null;
  const head = VERDICT_WORDS[v.status] ?? v.status;
  return [head, v.text, v.by ? `From ${v.by}${v.at && dayOf(v.at) ? `, ${dayOf(v.at)}` : ''}` : null].filter(Boolean).reduce((said, next) => `${said}${/[.!?…]$/.test(said) ? '' : '.'} ${next}`);
}

export function stateOf(v, node, whole = false) {
  if (!v) return '';
  if (v.run && v.status === 'picked') return whole ? 'Picked, goes into the film through Final Cut Pro' : 'Picked, for Final Cut Pro';
  if (v.state === 'superseded') return 'Replaced';
  if (v.state !== 'not built' && v.state !== 'building' && v === currentOf(node) && inFilm(node)) return 'In the film';
  if (v.verdict?.status === 'cut') return 'Dropped';
  if (v.status === 'picked' && v.state === 'done' && !inFilm(node)) return whole ? 'Picked, cannot play in the film yet' : 'Picked';
  return v.state === 'not built' ? 'Not built yet' : v.state === 'building' ? 'Being built' : 'Not in the film';
}
function newsOf(r, ch, want) {
  const v = r.v;
  if (v.broke) return v.broke[brokeRoom(r) ? 0 : 1];
  if (v.asked) return playsWords(v, want);
  if (v.post) return '';
  if (v.waits) return 'Question waiting';
  const s = stateOf(v, ch.part.node);
  return s === 'In the film' || s === 'Not in the film' ? '' : s;
}
const outOfIt = (v, node) => ['Replaced', 'Dropped'].includes(stateOf(v, node));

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

export function postedAt(st, partId, without = null) {
  const all = [...(st.posts?.values() ?? [])].filter((p) => p.title && !p.replaced && !without?.has(p.id) && (!p.asks || p.status === 'answered') && partOf(st.film, st.row.parts ?? [], p.at) === partId);
  return all.sort((a, b) => String(b.time ?? '').localeCompare(String(a.time ?? '')))[0] ?? null;
}
const fileCell = (f) => h('dd', { class: 'reading-export' }, f.url ? h('a', { class: 'reading-download', href: f.url, download: '', text: /\.[a-z]\w{1,5}$/i.test(f.name) ? f.name : `${f.name}.fcpxml` }) : h('span', { text: f.name }));
const BESIDE = new Set(['Version', 'What it does', 'Why']);
// Who answered an ask, when, and who one still waits for (chapters-ask.js).
const askedBy = (st) => ({ titleOf: (lane) => st.agents?.titleOf(lane) ?? null, agoOf, waitsFor: hearsOf(st) });
function sayingsOf(st, ch, all = false) {
  const list = st.sayings ?? [];
  const placed = (x) => (x.part === 'film' ? 'film' : x.post ? (st.posts?.has(x.post) ? partOf(st.film, st.row.parts ?? [], st.posts.get(x.post).at) ?? 'film' : null) : partOf(st.film, st.row.parts ?? [], x.part));
  const exchanges = ch.part ? exchangesOf(st, ch.part.node.id, askedBy(st)) : [];
  const beside = all ? null : exchanges[0]?.key ?? null;
  const version = ch.down ? ch.version?.branch ?? null : null;
  return { part: ch.part && !(ch.down && !version) ? saidOfPart(list, { part: ch.part.id, version, placed, exchanges, beside }) : [], film: ch.down ? [] : saidOfFilm(list, { placed, beside }) };
}
function saidOpen(st, ch, on) {
  if (!st.chap.said || ch.thing || ch.done || !ch.version) return null;
  const list = sayingsOf(st, ch, true)[st.chap.said];
  const name = st.chap.said === 'film' ? 'the film' : ch.down ? `${ch.part.node.name} ${shortName(ch.version, ch.part.node.name)}` : ch.part.node.name;
  return list.length ? saidAll(list, `You said of ${name}`, { press: (id) => on.chapter?.(id), dayOf }) : null;
}
function saidFoot(el, st) {
  if (!el) return;
  el.style.maxHeight = el.parentNode.style.maxHeight;
  const mark = () => el.classList.toggle('more', el.scrollTop + el.clientHeight < el.scrollHeight - 1);
  el.scrollTop = st.chap.saidAt ?? 0;
  el.onscroll = () => { st.chap.saidAt = el.scrollTop; mark(); };
  mark();
}
export function readingOf(st, ch, on = null, playing = false) {
  const lines = [];
  const press = (id) => on?.chapter?.(id);
  if (st.said) lines.push(h('p', { class: 'reading-said', text: st.said }));
  if (st.chap.file) lines.push(h('dl', { class: 'reading-list' }, h('dt', { text: 'Export' }), fileCell(st.chap.file)));
  const want = st.chap.want;
  if (want && ch.preview?.id === want && ch.preview.status !== 'ready' && !ch.version?.asked) lines.push(h('p', { class: 'reading-status', text: ['failed', 'none'].includes(ch.preview.status) ? 'It could not be made' : 'Being made' }));
  if (ch.done) {
    lines.push(answeredBlock({ who: `You, ${agoOf(ch.done.time)}`, question: ch.done.question, label: ch.done.label, change: ch.done.change ? CHANGE : null }, { press }));
  } else if (ch.thing) {
    // `inHand`: the answer whose picture he is on.
    lines.push(questionBlock(wordsHere(st, ch.thing), { press, still: (ask, place) => askedStill(st, ask, place), inHand: ch.down && ch.version?.asked && !ch.version.shot ? ch.version.label : null, open: st.chap.why, read: ch.thing.act === 'read' }));
  } else if (ch.version) {
    const v = ch.version;
    const state = stateOf(v, ch.part.node, true);
    const exPart = Array.isArray(st.explain?.film?.arc) ? st.explain.film.arc.find((p) => p?.id === ch.part.id) ?? null : null;
    const heldBy = exPart?.version?.id ? [v.branch, v.id].includes(exPart.version.id) : true;
    const named = (Array.isArray(exPart?.methods) ? exPart.methods : []).filter((m) => heldBy || m?.measured === undefined);
    const labels = (own) => named.filter((m) => (m?.measured === false) === own).map((m) => m?.label || m?.concept).filter(Boolean);
    const found = labels(false).slice(0, 4);
    const claimed = labels(true).slice(0, 4 - found.length);
    const word = claimed.length ? `${claimed.join(', ').replace(/, ([^,]*)$/, ' and $1')}, its agent says` : null;
    const sayings = playing ? { part: [], film: [] } : sayingsOf(st, ch);
    if (st.chap.said) sayings[st.chap.said] = [];
    const premise = st.explain?.film?.premise;
    const premiseText = typeof premise === 'string' ? premise : typeof premise?.text === 'string' ? premise.text : null;
    const shots = st.shots?.get(shotsAsk(st, ch)) ?? 0;
    const posted = ch.down ? null : postedAt(st, ch.part.id, new Set((playing ? [] : sayingsOf(st, ch, true).part).map((x) => x.post).filter(Boolean)));
    const does = playing ? doesWords(v, v === ch.row ? { ...againstOf(st, ch, v), against: null } : againstOf(st, ch, v)) : v.line ?? v.direction;
    const rows = [
      ['Film', ch.down ? null : sayings.film.length ? sayings.film : premiseText, sayings.film.length ? 'film-said' : 'premise'],
      ['Movie', ch.down ? null : movieWords(st.movie), 'movie'],
      ['Version', v.post ? v.label : shortName(v, ch.part.node.name), 'version'],
      ['State', state, 'state'],
      ...(ch.down ? [['Made', dayOf(v.date ?? v.saved ?? v.time), 'made'], ['Verdict', verdictWords(v.verdict), 'verdict'], ['Export', v.file?.name, 'export']] : []),
      ['Shots', shots > 0 ? String(shots) : null, 'shots'],
      ['What it does', does === v.reason ? null : does, 'direction'],
      ['Technique', found.join(', ') || word, 'technique'],
      ['Also', found.length ? word : null, 'also'],
      ['Why', v.reason || (exPart?.reason_status === 'hidden' ? 'Hidden until picked' : null), v.reason ? 'reason' : 'kept'],
      ['You said', sayings.part.length ? sayings.part : null, 'said'],
      ['Agent', (onlyNumber(v.writer) && st.agents?.titleOf(v.lane)) || v.writer, 'maker'],
      ['Posted', posted?.title, 'posted'],
    ].filter(([k, t]) => t && (!playing || BESIDE.has(k)));
    if (playing && rows.length < 2) return null;
    for (const k of ['Shots', 'Also', 'Technique', 'Agent']) if (!ch.down && rows.length > 8 && rows.some((r) => r[0] === k)) rows.splice(rows.findIndex((r) => r[0] === k), 1);
    const cell = (t, c) => (c === 'posted' ? h('dd', { class: 'reading-posted' }, h('button', { class: 'reading-download', type: 'button', onmousedown: (ev) => ev.preventDefault(), onclick: () => press(`post:${posted.id}`), text: t }))
      : c === 'said' ? saidCell(t, { press }) : c === 'film-said' ? saidCell(t, { press, of: 'film', most: 1, before: premiseText })
      : c === 'export' ? fileCell(v.file) : c === 'movie' ? movieCell(st.movie, on) : h('dd', { class: `reading-${c}`, text: t }));
    lines.push(h('dl', { class: 'reading-list' }, ...rows.flatMap(([k, t, c]) => [h('dt', { text: k }), cell(t, c)])));
  }
  return lines.length ? h('div', { class: 'chapter-reading' }, ...lines) : null;
}
