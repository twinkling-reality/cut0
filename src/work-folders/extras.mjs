// What a version file may say beyond the range of each shot, each of it optional, and how two
// versions differ in it. Nothing here knows a film, a folder or a name.
//
// On a shot row:
//   trans_out  "kind:frames" or { kind, frames }   kept as transition_out { kind, frames }
//              (a kind with no frames, as in "cut", is kept with frames null: no length is made up)
//   scale      percent, 100 is full size            kept as a number
//   speed      percent, a number or text            kept as a number
//   reframe    "seconds:centre;seconds:centre" or a list of { at_s, y, x? }
//              kept as [{ at_s, y, x? }], y from 0 at the top to 1 at the bottom
//
// On the version, in the version's own clock (seconds):
//   titles  [{ from_s, to_s, what }]
//   pieces  [{ from_s, to_s, file, what }]   a finished rendered piece covering those seconds
//   meant   [{ from_s, to_s, what }]
//
// A value that cannot be read is null here: the caller leaves it out and names it. A list is read
// whole or not at all, so that an entry that could not be read is never taken for one that went.

export const MAX_LIST = 500;
export const MAX_POINTS = 200;
const MAX_KIND = 40;
const MAX_WHAT = 500;
const MAX_FILE = 1000;
const MAX_PERCENT = 100000;
const MAX_FRAMES = 100000;

const words = (v, max) => {
  if (typeof v !== 'string') return null;
  const t = v.replace(/\s+/g, ' ').trim();
  return t ? t.slice(0, max) : null;
};
const plain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const given = (v) => v !== undefined && v !== null;
// A number as a file may give it: a number, or text that is one.
const numberOf = (v) => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v !== 'string' || !/^\s*[-+]?\d{1,9}(?:\.\d{1,9})?\s*$/.test(v)) return null;
  return Number(v);
};
const wholeOf = (v) => {
  const n = numberOf(v);
  return n !== null && Number.isSafeInteger(n) && n >= 0 && n <= MAX_FRAMES ? n : null;
};

// How a shot goes over into the next one: { kind, frames }, or null when it cannot be read.
export function transitionOf(v) {
  let kind;
  let frames = null;
  if (typeof v === 'string') {
    const at = v.lastIndexOf(':');
    kind = at < 0 ? v : v.slice(0, at);
    if (at >= 0) {
      frames = wholeOf(v.slice(at + 1));
      if (frames === null) return null;
    }
  } else if (plain(v)) {
    kind = v.kind;
    if (given(v.frames)) {
      frames = wholeOf(v.frames);
      if (frames === null) return null;
    }
  } else return null;
  const k = words(kind, MAX_KIND);
  return k && !k.includes(':') ? { kind: k.toLowerCase(), frames } : null;
}

// Whether a shot goes over into the next one at all. A file may say of every shot that it is cut, where another
// says nothing: both are a cut, and so is one that takes no frames. A length that is not said is not none.
const CUT = /^\s*(?:|none|(?:hard|straight|plain)?[ _-]*cut)\s*$/i;
export const goesOver = (t) => !!t && !CUT.test(t.kind ?? '') && t.frames !== 0;

// A percent: a number, or text that is one, with or without the sign. Null when it is neither,
// or is 0.
export function percentOf(v) {
  const n = numberOf(typeof v === 'string' ? v.replace(/\s*%\s*$/, '') : v);
  return n !== null && n !== 0 && Math.abs(n) <= MAX_PERCENT ? n : null;
}
// A size in percent: above 0.
export const scaleOf = (v) => { const n = percentOf(v); return n !== null && n > 0 ? n : null; };

const unit = (n) => n !== null && n >= 0 && n <= 1;
// Where the picture is centred over the length of a shot: [{ at_s, y, x? }], or null.
export function reframeOf(v) {
  let list;
  if (typeof v === 'string') {
    list = v.split(';').map((s) => s.trim()).filter(Boolean).map((s) => {
      const m = /^([^:]+):([^:]+)$/.exec(s);
      return m ? { at_s: m[1], y: m[2] } : null;
    });
  } else if (Array.isArray(v)) list = v;
  else return null;
  if (!list.length || list.length > MAX_POINTS) return null;
  const out = [];
  for (const p of list) {
    if (!plain(p)) return null;
    const at = numberOf(p.at_s);
    const y = numberOf(p.y);
    const x = given(p.x) ? numberOf(p.x) : undefined;
    if (at === null || at < 0 || !unit(y) || (x !== undefined && !unit(x))) return null;
    out.push({ at_s: at, y, ...(x === undefined ? {} : { x }) });
  }
  return out;
}

// A list of stretches of the version: [{ from_s, to_s, what }], with file when it is a list of
// pieces. Null when it is not a list, holds too many, or one of its entries cannot be read.
export function stretchesOf(v, { file = false } = {}) {
  if (!Array.isArray(v) || v.length > MAX_LIST) return null;
  const out = [];
  for (const e of v) {
    if (!plain(e)) return null;
    const from = numberOf(e.from_s);
    const to = numberOf(e.to_s);
    if (from === null || to === null || from < 0 || to <= from) return null;
    const name = file ? words(e.file, MAX_FILE) : null;
    if (file && !name) return null;
    out.push({ from_s: from, to_s: to, ...(file ? { file: name } : {}), what: words(e.what, MAX_WHAT) });
  }
  return out;
}

// Which entries of a list appeared, went or moved against the list before. keyOf says which two
// entries are one thing (a title by its words, a piece by its file); within is how far a time may
// differ and still be the same time, in seconds.
export function listChanges(now, before, keyOf, within = 0) {
  const near = (within > 0 ? within : 0) + 1e-6;
  const pairs = [];
  now.forEach((a, i) => before.forEach((b, j) => {
    if (keyOf(a) === keyOf(b)) pairs.push({ i, j, far: Math.abs(a.from_s - b.from_s) + Math.abs(a.to_s - b.to_s) });
  }));
  pairs.sort((x, y) => x.far - y.far || x.i - y.i || x.j - y.j);
  const to = new Array(now.length).fill(null);
  const taken = new Set();
  for (const p of pairs) {
    if (to[p.i] !== null || taken.has(p.j)) continue;
    to[p.i] = p.j;
    taken.add(p.j);
  }
  const moved = [];
  now.forEach((a, i) => {
    const b = to[i] === null ? null : before[to[i]];
    if (b && (Math.abs(a.from_s - b.from_s) > near || Math.abs(a.to_s - b.to_s) > near)) moved.push({ ...a, was: { from_s: b.from_s, to_s: b.to_s } });
  });
  return {
    appeared: now.filter((_, i) => to[i] === null),
    gone: before.filter((_, j) => !taken.has(j)),
    moved,
  };
}
export const titleKey = (t) => (t.what ?? '').toLowerCase();
export const pieceKey = (p) => p.file.toLowerCase();
