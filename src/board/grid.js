// A box of pictures as Review draws it, shared by Review (review.js) and the storyboard of a
// version (shots.js): where the boxes sit at a window size, how many pictures a row holds, and the
// stills asked for them and kept.
import { frameOf } from './frame.js';
import { still } from './canvas.js';
import { shapeOf } from './picture.js';
import { lost } from './live.js';
import { MOVE, calmNow } from './motion.js';

export { shapeOf, clipAsk } from './picture.js';

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

// Where everything sits at a window W by H: the Library's own boxes (library.js layoutOf, the same
// numbers), with no search field over the two lists.
export function layoutOf(W, H) {
  const fr = frameOf(W, H);
  const mid = Math.round(W / 2);
  const left = { x: fr.left, r: mid - 20 };
  const right = { x: mid + 20, r: fr.right };
  // The lists end one clear gap above the command row: the bottom band is the commands' alone.
  const end = fr.barTop - 24;
  const groupsW = Math.round(clamp(0.12 * W, 176, 200));
  const lx = left.x + groupsW + 28;
  // Room on the right for the scroll bar.
  return { fr, top: fr.top, left, right, end, bottom: fr.barTop - 20, groupsW, list: { x: lx, y: fr.top, w: left.r - lx - 14, h: end - fr.top } };
}

// The middle box as pictures, in the Breakdown's measures: 3 or 4 to a row, each in a square place
// with one line under it.
const COLS = 4;
const CELL_LEAST = 64;
export const GAP = 12;
export const UNDER = 6;
export const LABEL_LINE = 14;
export const FADE = 32;
export function tileLay(lay) {
  const cols = clamp(Math.floor((lay.list.w + GAP) / (CELL_LEAST + GAP)), 3, COLS);
  const cw = Math.floor((lay.list.w - (cols - 1) * GAP) / cols);
  return { cols, cw, rowH: cw + GAP + UNDER + LABEL_LINE };
}
// A picture's size in its square place of side cw: its own shape; one on its way, or with none,
// the room of a wide one.
export const sizeIn = (cw, img) => { const a = img ? shapeOf(img) : 16 / 9; return a >= 1 ? [cw, cw / a] : [cw * a, cw]; };

// The stills of one open view, asked as the film screen asks its own (app.js): one call at a time,
// at most STILLS_ASKED in it, REST_MS after the drawing that wants them, so a row scrolled past
// before then is not asked for. A still the daemon is making (pending) or has queued (waiting) is
// asked again AGAIN_MS later, one that failed FAILED_MS later, one with none or refused never.
// `draw`: the view drawn again when a still arrives. `stop()` when the view closes.
const STILLS_ASKED = 24;
const REST_MS = 120;
const AGAIN_MS = 1500;
const FAILED_MS = 15000;
// What an ask is of: a stretch of a clip or a version, or a frame of a cut by its id.
const keyOf = (ask) => JSON.stringify(ask.of ?? ask.movie);
export function stillsKeeper(api, draw, { fade = true } = {}) {
  const k = { stills: new Map(), wants: new Map(), asking: false, pics: { stills: new Map(), media: new Map(), row: { byKey: new Map() } }, coming: new Set(), rest: 0, later: 0, done: false };
  // A picture at a place on the screen from the first of `asks` that has a still: the still once
  // decoded (null while it is on its way). `pic` when none has (a still with none is passed over).
  // `wanted`: a still not there yet is put among those to ask for.
  k.pick = (asks, place, wanted = true, pic = null) => {
    for (const ask of asks) {
      const key = keyOf(ask);
      const s = k.stills.get(key);
      if (s?.status === 'none') continue;
      if (s?.url) return { img: decoded(place, key, s.url) };
      if (wanted && s?.status !== 'asked') k.wants.set(key, { ask, next: s?.next ?? 0 });
      return { img: null };
    }
    return pic;
  };
  // Why an ask has no still and will have none: the daemon's own word for it ("not in cut0" for a
  // clip it does not hold), '' where it gave none; null while the still is there, on its way or
  // not asked yet.
  k.none = (ask) => { const s = k.stills.get(keyOf(ask)); return s?.status === 'none' ? s.why ?? '' : null; };
  // A still wanted for what it answers and not for a place on the screen: asked with the others,
  // after them, and never decoded here.
  k.want = (ask) => {
    const key = keyOf(ask);
    const s = k.stills.get(key);
    if (!s?.url && s?.status !== 'none' && s?.status !== 'asked' && !k.wants.has(key)) k.wants.set(key, { ask, next: s?.next ?? 0 });
  };
  // A still decoded, kept as the film keeps its own (canvas.js still), once for each place it shows
  // at: black bars inside it are cut off, so an upright clip in a wide frame shows at its own shape.
  // It fades in when it arrives, as the Library's pictures do (`fade`: not where it takes the place of another). One that does not decode is no picture.
  const decoded = (place, key, url) => {
    k.pics.stills.set(key, { url });
    const at = `${place}\u0000${key}`;
    const img = still(k.pics, { key: at, it: { preview: { id: key } } });
    const coming = k.pics.media.get(`still:${at}`);
    if (!img && !k.coming.has(coming)) {
      k.coming.add(coming);
      const come = () => {
        if (k.done) return;
        k.coming.delete(coming);
        draw();
        if (fade && coming.isConnected && !calmNow()) coming.animate([{ opacity: 0 }, { opacity: 1 }], { duration: MOVE.picture, easing: 'ease-out' });
      };
      // One that did not load because cut0 was not there is on its way still, and comes once it is.
      coming.decode().then(come, async () => {
        if (await lost()) { coming.addEventListener('load', come, { once: true }); return; }
        if (!k.done) { k.coming.delete(coming); k.stills.set(key, { url: null, status: 'none' }); draw(); }
      });
    }
    return img;
  };
  k.askSoon = () => {
    clearTimeout(k.later);
    k.later = 0;
    if (k.asking || k.rest || !k.wants.size) return;
    const now = Date.now();
    const first = Math.min(...[...k.wants.values()].map((w) => w.next));
    // What is wanted may have changed by then: the call takes what is due, and what is not waits.
    if (first <= now) k.rest = setTimeout(() => { k.rest = 0; if (!k.done) { ask(); k.askSoon(); } }, REST_MS);
    // Drawn again when the soonest still not ready is due, so it asks again if it is still in view.
    else k.later = setTimeout(() => { k.later = 0; if (!k.done) draw(); }, first - now + 20);
  };
  const ask = async () => {
    const due = [...k.wants].filter(([, w]) => w.next <= Date.now()).slice(0, STILLS_ASKED);
    if (k.asking || !due.length) return;
    k.asking = true;
    for (const [key] of due) k.stills.set(key, { url: null, status: 'asked' });
    const answers = await stillsOf(api, due.map(([, w]) => w.ask));
    if (k.done) return;
    due.forEach(([key], i) => {
      const x = answers[i];
      if (x?.status === 'ready' && typeof x.url === 'string' && x.url.startsWith('/media/still/')) k.stills.set(key, { url: x.url, status: 'ready' });
      else if (x?.status === 'none' || x?.status === 'refused') k.stills.set(key, { url: null, status: 'none', why: x.status === 'none' && typeof x.why === 'string' ? x.why : null });
      else k.stills.set(key, { url: null, status: x?.status ?? 'failed', next: Date.now() + (x?.status === 'pending' || x?.status === 'waiting' || x?.status === 'not made' ? AGAIN_MS : FAILED_MS) });
    });
    // Drawn again, each place says what it waits for now: its still again later, another, or none.
    k.asking = false;
    draw();
  };
  k.stop = () => { k.done = true; clearTimeout(k.rest); clearTimeout(k.later); };
  return k;
}
// One call's answers, one for each ask. When the daemon refuses a call (4xx) that holds several,
// each is asked alone, as the film screen does, so a clip that cannot be shown does not take the
// others' pictures with it; refused alone, it is a still refused. Any other failure leaves its
// asks without an answer, to be asked again later.
async function stillsOf(api, asks) {
  const call = async (list) => (await api.post('/api/board/stills', { stills: list }))?.stills ?? [];
  const refusal = (e) => e?.status >= 400 && e.status < 500 && !e.gone;
  try { return await call(asks); } catch (e) {
    if (!refusal(e)) return [];
    if (asks.length === 1) return [{ status: 'refused' }];
  }
  const out = [];
  for (const ask of asks) {
    try { out.push((await call([ask]))[0] ?? null); } catch (e) { out.push(refusal(e) ? { status: 'refused' } : null); }
  }
  return out;
}

// The words under a picture in two lines of `room`, broken between words (never at a no-break space) and
// inside a word too long for a line; when they do not all fit, the second line ends in an ellipsis. Each
// line is measured as the page draws it: in `probe`, a hidden label of the view's own, with its font and
// letter spacing.
const fitted = new WeakMap();
export function linesIn(text, room, probe) {
  if (!fitted.has(probe)) fitted.set(probe, new Map());
  const known = fitted.get(probe);
  const key = `${room}|${text}`;
  if (known.has(key)) return known.get(key);
  const fits = (t) => { probe.textContent = t; return probe.getBoundingClientRect().width <= room; };
  const lines = [];
  let line = '';
  const chars = [...String(text).replace(/[^\S\u00a0]+/g, ' ').trim()];
  let i = 0;
  while (i < chars.length && lines.length < 2) {
    let j = i;
    while (j < chars.length && chars[j] === ' ') j++;
    let k = j;
    while (k < chars.length && chars[k] !== ' ') k++;
    const word = chars.slice(j, k).join('');
    const next = line ? `${line} ${word}` : word;
    if (fits(next)) { line = next; i = k; continue; }
    if (line && fits(word)) { lines.push(line); line = ''; i = j; continue; }
    // A word wider than the room goes in character by character.
    let cut = line ? `${line} ` : '';
    let m = j;
    while (m < k && fits(cut + chars[m])) cut += chars[m++];
    if (m === j && !line) cut += chars[m++];
    lines.push(cut.trimEnd());
    line = '';
    i = m;
  }
  if (line && lines.length < 2) { lines.push(line); line = ''; }
  if (chars.slice(i).join('').trim() && lines.length) {
    let last = lines[lines.length - 1];
    while (last && !fits(`${last.trimEnd()}…`)) last = last.slice(0, -1);
    lines[lines.length - 1] = `${last.trimEnd()}…`;
  }
  known.set(key, lines);
  return lines;
}
