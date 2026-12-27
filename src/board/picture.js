// One picture for every view: its corner, its size, its still and, for a person, the frame placed so
// the face sits in its middle. The film screen, the Library and the Breakdown all draw through here.

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

// The picture corner: a squircle 0.35 of the shorter side, at most 28.
export const pictureCorner = (w, hh) => Math.min(0.35 * Math.min(w, hh), 28);

// A face is shown this many face heights across.
export const FACE_ROOM = 2.4;

// A face's box as the presence read gives it, [x, y from the top, width, height] in shares of the
// upright frame, kept inside the frame; none when it is not four numbers with a size.
export function boxOf(b) {
  if (!Array.isArray(b) || b.length !== 4 || !b.every((v) => Number.isFinite(v))) return null;
  const [x0, y0, x1, y1] = [b[0], b[1], b[0] + b[2], b[1] + b[3]].map((v) => clamp(v, 0, 1));
  return x1 > x0 && y1 > y0 ? [x0, y0, x1 - x0, y1 - y0] : null;
}

// Where the whole frame sits in a square picture of `side` px so the face is in its middle: the
// square is FACE_ROOM face heights across, at most the frame's shorter side, and never leaves the
// frame. `a` is the frame's width over its height.
export function faceCrop([x, y, w, hh], a, side) {
  const s = Math.min(FACE_ROOM * hh, a, 1);
  const k = side / s;
  return { x: -clamp((x + w / 2) * a - s / 2, 0, a - s) * k, y: -clamp(y + hh / 2 - s / 2, 0, 1 - s) * k, w: a * k, h: k };
}

// A picture's shape, width over height: a still's inside when canvas.js cut bars off it (it then
// carries the inside's share of a 16 by 9 box), else the file's own; a movie's own.
export function shapeOf(img) {
  if (img instanceof HTMLVideoElement) return img.videoWidth && img.videoHeight ? img.videoWidth / img.videoHeight : 16 / 9;
  const fw = parseFloat(img.style.getPropertyValue('--fw'));
  const fh = parseFloat(img.style.getPropertyValue('--fh'));
  return fw && fh ? (fw / fh) * (16 / 9) : img.naturalWidth / Math.max(1, img.naturalHeight);
}

// Half a second of a clip from t, as the Library asks a clip's still, kept inside what the film
// uses of the clip when the read says where that ends. In and out as numbers of seconds.
const STILL_S = 0.5;
const sec3 = (t) => Math.round(Math.max(0, Number(t) || 0) * 1000) / 1000;
export function clipAsk(project, asset, t, end) {
  let a = sec3(t);
  let b = sec3(a + STILL_S);
  if (end > 0 && b > end) { b = sec3(end); a = Math.min(a, sec3(Math.max(0, b - STILL_S))); }
  return { project, recipe: 'range', of: { asset, in: a, out: b } };
}

// A picture at a size, its corner the picture corner, its still inside and cut to its
// shape. Without its still it is the empty fill, one look whether one is coming or not; `state`
// (waiting or none) is kept on it for its view. With `crop` the still is the whole
// frame placed at crop's box inside a cut, so only a part of it shows. Every still is trimmed by one
// of its own pixels on each side, so a still's edge bar never shows as a dark line. `under`: the
// picture that stood in for this one, kept beneath it while it fades in, so the place never empties.
export function setPicture(el, w, hh, img, state = 'waiting', crop = null, under = null, extra = []) {
  const pw = w;
  const ph = hh;
  Object.assign(el.style, { width: `${pw}px`, height: `${ph}px` });
  el.style.setProperty('--r', `${pictureCorner(pw, ph)}px`);
  el.classList.toggle('empty', !img);
  el.classList.toggle('pic-empty', !img);
  el.dataset.still = img ? 'ready' : state;
  let kid = img;
  if (img && crop) {
    kid = el.firstChild?.classList?.contains('pic-crop') ? el.firstChild : document.createElement('div');
    kid.className = 'pic-crop';
    if (kid.firstChild !== img || kid.childElementCount !== 1) kid.replaceChildren(img);
    Object.assign(img.style, { left: `${crop.x}px`, top: `${crop.y}px`, width: `${crop.w}px`, height: `${crop.h}px` });
  } else if (img) for (const p of ['left', 'top', 'width', 'height']) img.style.removeProperty(p);
  if (img) img.style.objectViewBox = 'inset(1px)';
  const kids = [kid && under, kid, ...extra].filter(Boolean);
  if (el.childNodes.length !== kids.length || kids.some((x, i) => el.childNodes[i] !== x)) el.replaceChildren(...kids);
}
