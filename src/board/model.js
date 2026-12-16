
export const FLOOR = 64;
export const SHOWN = 8;
const GAP = 2;
const SECTION_GAP = 12;
const EDGE = 0.1;
const MAX_DEPTH = 5; // the film and four levels under it
const GONE = 'That scene is gone. Read the story again.';
const SAVING = 'cut0 is still saving the last change there. Try again in a moment.';

export class CanvasRefusal extends Error {
  constructor(line) {
    super(line);
    this.name = 'CanvasRefusal';
    this.line = line;
  }
}
const refuse = (line) => { throw new CanvasRefusal(line); };

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const str = (v) => (typeof v === 'string' && v ? v : null);
const list = (v) => (Array.isArray(v) ? v : []);
const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : null);
const r6 = (x) => Math.round(x * 1e6) / 1e6;
// Media the page loads comes from the daemon itself: a path on this origin, never another host. A
// backslash or a control character (which URL parsing turns into a slash or drops) is refused, and
// the path must stay on the origin it is resolved against.
const HERE = 'http://cut0.invalid';
const local = (u) => {
  if (typeof u !== 'string' || !u.startsWith('/') || /[\\\p{Cc}]/u.test(u)) return null;
  try { return new URL(u, HERE).origin === HERE ? u : null; } catch { return null; }
};
const graphemes = new Intl.Segmenter('en', { granularity: 'grapheme' });
export function monogram(name) {
  const words = (str(name) ?? '').split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w));
  const first = (w) => {
    const g = graphemes.segment(w.replace(/^[^\p{L}\p{N}]+/u, '')).containing(0).segment;
    const up = g.toUpperCase();
    return graphemes.segment(up)[Symbol.iterator]().next().value.segment === up ? up : g;
  };
  return (words.length > 1 ? [words[0], words.at(-1)] : words).map(first).join('');
}
const nameOf = (raw) => str(raw?.name) ?? 'Untitled';
const names = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);

function byOf(b) {
  const o = obj(b) ?? {};
  if (o.owner === true) return { owner: true };
  return { lane: str(o.lane), role: str(o.role), name: str(o.name) ?? 'An agent', monogram: monogram(o.name) };
}

// A URL's expiry (`exp`, in seconds since 1970), or null for none known: never taken as expired.
function expOf(url) {
  const e = url ? new URL(url, HERE).searchParams.get('exp') : null;
  const exp = e ? Number(e) : NaN;
  return Number.isFinite(exp) && exp > 0 ? exp : null;
}

// A preview: its status, its URL once ready (signed, until `exp`), and the request that asks for
// it. One the page asked for since the read (`made`, by id) stands in for the read's until the read
// has caught up with it; of two ready URLs, the one that expires later is used.
function previewOf(p, made) {
  const o = obj(p);
  if (!o) return null;
  const id = str(o.id);
  const m = id && made?.get(id);
  const read = str(o.status) ?? 'not made';
  const status = m && read !== 'ready' ? m.status : read;
  let url = null;
  if (status === 'ready') {
    const ours = read === 'ready' ? local(o.url) : null;
    const fresh = m?.status === 'ready' ? local(m.url) : null;
    url = ours && fresh ? ((expOf(fresh) ?? Infinity) > (expOf(ours) ?? Infinity) ? fresh : ours) : ours ?? fresh;
  }
  return { id, status, url, exp: expOf(url), ask: obj(o.request) };
}

function versionOf(o, made) {
  const held = o.status === 'withheld' || obj(o.side)?.withheld != null || obj(o.preview)?.withheld != null;
  const preview = held ? null : previewOf(o.preview, made);
  return {
    id: o.id, label: str(o.label) ?? o.id, parent: str(o.parent), branch: str(o.branch) ?? o.id, by: byOf(o.by),
    duration: num(o.duration_s), status: str(o.status) ?? 'open', held, url: preview?.url ?? null, previewStatus: preview?.status ?? null, preview,
  };
}

function choiceOf(c, made) {
  const o = obj(c);
  const id = str(o?.id);
  if (!id) return null;
  const kind = str(o.kind) ?? (id.startsWith('versions:') ? 'versions' : 'decision');
  if (kind !== 'versions' && kind !== 'decision') return null;
  const seen = new Set();
  const versions = [];
  for (const x of list(o.options)) {
    const v = obj(x);
    if (!str(v?.id) || seen.has(v.id)) continue;
    seen.add(v.id);
    versions.push(versionOf(v, made));
  }
  return { id, kind, question: str(o.question), status: str(o.status) ?? 'open', versions };
}

// The tree, walked once. A scene without an id, a repeated id, or one past the deepest level is
// left out with everything inside it.
function sceneOf(raw, parent, depth, ctx) {
  const id = str(raw?.id);
  if (!id || ctx.byId.has(id) || depth >= MAX_DEPTH) return null;
  const inS = num(raw.film_in_s);
  const plays = str(obj(raw.plays)?.from) ?? 'nothing';
  const choices = list(raw.choices).map((c) => choiceOf(c, ctx.made)).filter(Boolean);
  const preview = plays === 'nothing' ? null : previewOf(raw.preview, ctx.made);
  const versions = [...(choices.find((c) => c.kind === 'versions')?.versions ?? [])];
  // What the scene plays now, its cut or the scenes inside it, is the owner's own version beside
  // the agents' when no option is the owner's: it plays until one is chosen, and is never chosen.
  // Who made a version comes from the read's `by` alone.
  if (versions.length && (plays === 'cut' || plays === 'scenes') && !versions.some((v) => v.by.owner)) {
    versions.unshift({ id: `${id}:now`, label: 'As it plays', parent: null, branch: `${id}:now`, by: { owner: true }, duration: Math.max(0, num(raw.film_out_s) - inS), status: 'playing', held: false, url: preview?.url ?? null, previewStatus: preview?.status ?? null, preview, now: true });
  }
  // What a pick plays, as the daemon names it: {branch} or {decision, option} (a bare id, from an
  // older read, as it is).
  const pick = plays === 'pick' ? raw.plays.version : null;
  const picked = pick == null ? null : typeof pick === 'string' ? pick
    : versions.find((v) => (str(pick.branch) && v.branch === pick.branch) || (str(pick.option) && v.id === pick.option))?.id ?? null;
  const node = {
    id, key: str(raw.key), name: depth === 0 ? (str(raw.name) ?? 'Film') : nameOf(raw), parent, depth, index: 0,
    in: inS, out: Math.max(inS, num(raw.film_out_s)), plays,
    playing: picked ?? versions.find((v) => v.by.owner)?.id ?? null,
    choices, versions, preview,
    notes: ctx.notesOf(raw.notes, { kind: 'scene', id }), working: [], proposals: [],
    suggested: list(raw.suggested).map(obj).filter(Boolean).map((s) => ({ at: num(s.at_s), film: num(s.film_s), op: obj(s.op) })),
    children: [], pending: raw.pending === true,
  };
  ctx.byId.set(id, node);
  for (const c of choices) for (const v of c.versions) { ctx.versionAt.set(v.id, { scene: id, version: v.id }); ctx.versionAt.set(v.branch, { scene: id, version: v.id }); }
  for (const b of choices.flatMap((c) => c.versions)) if (b.by.lane) ctx.laneNames.set(b.by.lane, b.by.name);
  for (const c of list(raw.children)) {
    const kid = sceneOf(obj(c), id, depth + 1, ctx);
    if (kid) { kid.index = node.children.length; node.children.push(kid); }
  }
  return node;
}

const LINES = {
  split: (p, n) => `Split ${n(p.scene)} at ${clock(num(p.at_s))}`,
  divide: (p, n) => `Split ${n(p.scene)} at ${names(list(p.at_s).map((t) => clock(num(t))))}`,
  merge: (p, n) => `Merge ${names(list(p.scenes).map(n))}`,
  boundary: (p, n) => `Move the boundary between ${names(list(p.scenes).map(n))} to ${clock(num(p.at_s))}`,
  order: (p, n) => `Reorder ${n(p.scene)}`,
  rename: (p, n) => `Rename ${n(p.scene)} to ${str(p.name) ?? 'Untitled'}`,
  add: (p, n) => `Add ${str(p.name) ?? 'a scene'} to ${n(p.parent)}`,
  nest: (p, n) => `Group ${names(list(p.scenes).map(n))}`,
  unnest: (p, n) => `Break apart ${n(p.scene)}`,
  remove: (p, n) => `Remove ${n(p.scene)}`,
};

// A refusal of the owner's act, in the page's own words: what the owner did (named from the page's
// own read) and why cut0 refused, from the answer's status and the reason codes it names. The
// daemon's line is never shown or rewritten: it is written for agents.
const REFUSED_WHY = {
  secret: 'A key cut0 keeps secret was in the text. Take it out and send it again.',
};
const REFUSED_STATUS = {
  409: 'It does not fit the story as it is now.',
  404: 'What it names is no longer there; the story is shown as it is now.',
  410: 'What it names is no longer there; the story is shown as it is now.',
  403: 'That is not open to change here.',
  429: 'cut0 is busy. Try again in a moment.',
};
export function refusalWords(op, refused, film) {
  const o = obj(op) ?? {};
  const n = (id) => (film?.byId?.has(id) ? `"${film.byId.get(id).name}"` : 'a scene');
  let what = 'do that';
  if (o.op === 'scene') {
    what = o.action === 'merge' ? `merge ${names(list(o.scenes).map(n))}` : o.action === 'split' ? `split ${n(o.scene)}`
      : o.action === 'order' ? 'move the scene' : `change ${n(o.scene)}`;
  } else if (o.op === 'precedent') what = 'keep your note';
  else if (o.op === 'story_pick') what = 'play that version';
  else if (o.op === 'scene_answer') what = o.answer === 'accept' ? 'take the change' : 'decline the change';
  const codes = list(obj(refused)?.problems).map((p) => str(obj(p)?.why)).filter((w) => w && Object.hasOwn(REFUSED_WHY, w));
  const status = obj(refused)?.status;
  const reason = codes.length ? REFUSED_WHY[codes[0]] : Object.hasOwn(REFUSED_STATUS, status) ? REFUSED_STATUS[status] : 'cut0 cannot do that as it stands.';
  return `cut0 did not ${what}. ${reason}`;
}

export function normalize(read, made = null) {
  const r = obj(read) ?? {};
  const laneNames = new Map();
  for (const w of list(r.working)) if (str(w?.lane) && str(w?.by?.name)) laneNames.set(w.lane, w.by.name);
  for (const t of list(r.threads)) if (str(t?.by?.lane) && str(t?.by?.name)) laneNames.set(t.by.lane, t.by.name);
  const notes = [];
  const noteById = new Map();
  const ctx = {
    byId: new Map(), versionAt: new Map(), laneNames, made,
    notesOf: (raw, on) => list(raw).map(obj).filter((n) => str(n?.id) && str(n?.text)).map((n) => {
      const note = { id: n.id, text: n.text, time: str(n.time), by: n.by, pending: n.pending === true };
      notes.push(note);
      noteById.set(n.id, on);
      return note;
    }),
  };
  const rawFilm = obj(r.film) ?? {};
  const root = sceneOf({ ...rawFilm, id: str(rawFilm.id) ?? 'film' }, null, 0, ctx);
  const { byId } = ctx;

  const threadById = new Map();
  const threads = [];
  for (const t of list(r.threads)) {
    const id = str(t?.id);
    if (!id || threadById.has(id)) continue;
    const thread = {
      id, name: nameOf(t), purpose: str(t.purpose), by: byOf(t.by),
      spans: list(t.spans).filter((s) => byId.has(s?.scene)).map((s) => ({ scene: s.scene, name: byId.get(s.scene).name, line: str(s.line) })),
      film: list(t.film).filter((x) => Array.isArray(x) && x.length >= 2).map(([a, b]) => ({ in: num(a), out: Math.max(num(a), num(b)) })),
      notes: ctx.notesOf(t.notes, { kind: 'thread', id }), working: [],
    };
    threadById.set(id, thread);
    threads.push(thread);
  }
  for (const n of notes) {
    const b = obj(n.by) ?? {};
    n.by = b.owner === true ? 'You' : b.relayed === true ? `You, through ${laneNames.get(b.lane) ?? 'an agent'}` : 'An agent';
  }

  const working = [];
  const workingByLane = new Map();
  for (const w of list(r.working)) {
    const lane = str(w?.lane);
    if (!lane || workingByLane.has(lane)) continue;
    const target = byId.has(w.scene) ? { kind: 'scene', id: w.scene } : threadById.has(w.thread) ? { kind: 'thread', id: w.thread } : null;
    if (!target) continue;
    const by = byOf(w.by);
    const entry = { lane, role: by.role ?? null, name: by.name ?? 'An agent', monogram: by.monogram ?? '', target, since: str(w.since) };
    working.push(entry);
    workingByLane.set(lane, entry);
    (target.kind === 'scene' ? byId.get(target.id) : threadById.get(target.id)).working.push(entry);
  }

  const proposals = [];
  const proposalById = new Map();
  const sceneName = (id) => byId.get(id)?.name ?? 'a scene';
  for (const p of list(r.proposals)) {
    const id = str(p?.id);
    if (!id || proposalById.has(id) || (str(p.status) ?? 'open') !== 'open') continue;
    const on = [p.scene, ...list(p.scenes), p.parent].find((s) => s !== 'film' && byId.has(s));
    if (!on) continue;
    const line = Object.hasOwn(LINES, p.action) ? LINES[p.action](p, sceneName) : `A change to ${sceneName(on)}`;
    const proposal = { id, action: str(p.action), by: byOf(p.by), time: str(p.time), on, line };
    proposals.push(proposal);
    proposalById.set(id, proposal);
    byId.get(on).proposals.push(proposal);
  }

  return { project: str(r.project), line: str(r.line), root, byId, threads, threadById, working, workingByLane, proposals, proposalById, versionAt: ctx.versionAt, noteById, laneNames };
}

export function tileOrder(film) {
  return film.root.children.flatMap((sec) => (sec.children.length ? sec.children : [sec]));
}

function fill(lengths, room) {
  const n = lengths.length;
  if (n * FLOOR >= room) return lengths.map(() => FLOOR);
  const total = lengths.reduce((a, b) => a + b, 0);
  if (total <= 0) return lengths.map(() => room / n);
  const order = lengths.map((d, i) => i).sort((a, b) => lengths[a] - lengths[b]);
  let rest = total;
  let m = 0;
  let k = room / total;
  while (m < n) {
    k = (room - m * FLOOR) / rest;
    if (lengths[order[m]] * k >= FLOOR) break;
    rest -= lengths[order[m]];
    m += 1;
  }
  const floored = new Set(order.slice(0, m));
  return lengths.map((d, i) => (floored.has(i) ? FLOOR : d * k));
}

export function stripLayout(film, width, { focus = null, share = 0 } = {}) {
  const tiles = [];
  const sections = [];
  let x = 0;
  const kids = tileOrder(film);
  const counts = film.root.children.length;
  const room = Math.max(0, width - (kids.length - counts) * GAP - Math.max(0, counts - 1) * SECTION_GAP);
  const at = kids.findIndex((n) => n.id === focus);
  let widths;
  if (at >= 0 && share > 0 && kids.length > 1) {
    const wide = Math.max(FLOOR, share * room);
    const rest = fill(kids.filter((n, i) => i !== at).map((n) => n.out - n.in), Math.max(0, room - wide));
    widths = [...rest.slice(0, at), wide, ...rest.slice(at)];
  } else widths = fill(kids.map((n) => n.out - n.in), room);
  let k = 0;
  for (const sec of film.root.children) {
    const start = x;
    for (const n of sec.children.length ? sec.children : [sec]) {
      const w = widths[k++];
      const len = n.out - n.in;
      const moments = len > 0 ? n.children.map((c) => ({ id: c.id, name: c.name, x: ((c.in - n.in) / len) * w, w: ((c.out - c.in) / len) * w })) : [];
      const ticks = moments.slice(1).map((m) => m.x).filter((t) => t > 0 && t < w);
      tiles.push({ id: n.id, node: n, section: sec.id, x, w, ticks, moments });
      x += w + GAP;
    }
    x -= GAP;
    sections.push({ id: sec.id, name: sec.name, x: start, w: x - start });
    x += SECTION_GAP;
  }
  const end = tiles.length ? tiles.at(-1).x + tiles.at(-1).w : 0;
  const place = (t, closing) => {
    if (!tiles.length) return 0;
    let lo = 0;
    let hi = tiles.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      const out = tiles[mid].node.out;
      if (closing ? out >= t : out > t) hi = mid; else lo = mid + 1;
    }
    if (lo === tiles.length) return end;
    const tile = tiles[lo];
    const len = tile.node.out - tile.node.in;
    if (t <= tile.node.in || len <= 0) return closing && len <= 0 ? tile.x + tile.w : tile.x;
    return tile.x + Math.min(1, (t - tile.node.in) / len) * tile.w;
  };
  return { tiles, sections, width: end, xOf: (t) => place(t, false), xEnd: (t) => place(t, true) };
}

export function laneLayout(film, strip) {
  return film.threads.map((t) => ({ id: t.id, name: t.name, segments: t.film.map((r) => ({ x0: strip.xOf(r.in), x1: strip.xEnd(r.out) })) }));
}

export function graphLayout(versions, { playing = null, all = false } = {}) {
  const vs = list(versions);
  const n = vs.length;
  if (!n) return { nodes: [], edges: [], cols: 0, rows: 0, hidden: 0 };
  const index = new Map(vs.map((v, i) => [v.id, i]));
  const parentIn = (i) => { const j = index.get(vs[i].parent); return j === undefined || j === i ? -1 : j; };
  const up = new Int32Array(n).fill(-1);
  const state = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const path = [];
    let u = i;
    while (u !== -1 && state[u] === 0) { state[u] = 1; path.push(u); u = parentIn(u); }
    const cut = u !== -1 && state[u] === 1 ? u : -1;
    for (const p of path) { state[p] = 2; up[p] = p === cut ? -1 : parentIn(p); }
  }
  let shown;
  if (all || n <= SHOWN) shown = new Set(vs.map((v, i) => i));
  else {
    shown = new Set();
    const p = index.get(playing);
    if (p !== undefined) shown.add(p);
    for (let i = n - 1; i >= 0 && shown.size < SHOWN; i--) shown.add(i);
  }
  const order = [...shown].sort((a, b) => a - b);
  const parent = new Map();
  for (const i of order) { let u = up[i]; while (u !== -1 && !shown.has(u)) u = up[u]; parent.set(i, u); }
  const col = new Map();
  for (const i of order) {
    const path = [];
    let u = i;
    while (u !== -1 && !col.has(u)) { path.push(u); u = parent.get(u); }
    let c = u === -1 ? -1 : col.get(u);
    for (let k = path.length - 1; k >= 0; k--) col.set(path[k], ++c);
  }
  const kids = new Map(order.map((i) => [i, []]));
  const roots = [];
  for (const i of order) (parent.get(i) === -1 ? roots : kids.get(parent.get(i))).push(i);
  const row = new Map();
  let rows = 0;
  const stack = roots.map((i) => ({ i, of: -1 })).reverse();
  while (stack.length) {
    const { i, of } = stack.pop();
    row.set(i, of === -1 ? rows++ : row.get(of));
    const ks = kids.get(i);
    for (let k = ks.length - 1; k >= 0; k--) stack.push({ i: ks[k], of: k === 0 ? i : -1 });
  }
  return {
    nodes: order.map((i) => ({ id: vs[i].id, col: col.get(i), row: row.get(i), version: vs[i] })),
    edges: order.filter((i) => parent.get(i) !== -1).map((i) => ({ from: vs[parent.get(i)].id, to: vs[i].id })),
    cols: Math.max(...order.map((i) => col.get(i))) + 1,
    rows,
    hidden: n - order.length,
  };
}

export function firstFocus(film) {
  const stack = [...film.root.children].reverse();
  while (stack.length) {
    const n = stack.pop();
    if (n.choices.some((c) => c.status === 'open' && c.versions.length)) return n.id;
    for (let k = n.children.length - 1; k >= 0; k--) stack.push(n.children[k]);
  }
  return tileOrder(film)[0]?.id ?? film.threads[0]?.id ?? null;
}

let pendingSeq = 0;

function findRaw(read, id) {
  const root = obj(read.film);
  if (!root) return null;
  const stack = [{ node: root, parent: null, index: 0 }];
  while (stack.length) {
    const it = stack.pop();
    if (it.node.id === id) return it;
    list(it.node.children).forEach((c, i) => { if (obj(c)) stack.push({ node: c, parent: it.node, index: i }); });
  }
  return null;
}

// Film times from the leaves' lengths, as the read derives them: a scene that plays a pick takes
// the pick's length, the scenes inside it keep their places under it.
function retime(n, t) {
  n.film_in_s = r6(t);
  const kids = list(n.children);
  let c = t;
  for (const k of kids) c = retime(k, c);
  if (n.plays?.from === 'pick' || !kids.length) n.film_out_s = r6(t + num(n.duration_s));
  else { n.duration_s = r6(c - t); n.film_out_s = r6(c); }
  return n.film_out_s;
}

function settle(read) {
  if (obj(read.film)) retime(read.film, num(read.film.film_in_s));
  const range = new Map();
  const stack = obj(read.film) ? [read.film] : [];
  while (stack.length) { const n = stack.pop(); range.set(n.id, [n.film_in_s, n.film_out_s]); stack.push(...list(n.children)); }
  for (const t of list(read.threads)) {
    const spans = list(t.spans).map((s) => range.get(s?.scene)).filter(Boolean).sort((a, b) => a[0] - b[0]);
    const joined = [];
    for (const s of spans) { if (joined.length && Math.abs(joined.at(-1)[1] - s[0]) < 1e-9) joined.at(-1)[1] = s[1]; else joined.push([...s]); }
    t.film = joined;
  }
  return read;
}

const within = (parent) => (parent.depth === 0 || parent.id === 'film' ? 'the film' : nameOf(parent));

export function splitRead(read, sceneId, atS) {
  const copy = structuredClone(read);
  const found = findRaw(copy, sceneId);
  if (!found || !found.parent) refuse(GONE);
  const s = found.node;
  const len = num(s.film_out_s) - num(s.film_in_s);
  if (s.plays?.from === 'nothing' || len <= 0) refuse(`${nameOf(s)} plays nothing yet: there is nothing to split.`);
  if (!(atS > EDGE && atS < len - EDGE)) refuse(`Move the playhead inside ${nameOf(s)} first.`);
  const t = num(s.film_in_s) + atS;
  let leaf = s;
  let holder = found.parent;
  if (s.pending) refuse(SAVING);
  while (list(leaf.children).length && leaf.plays?.from !== 'pick') {
    const kids = leaf.children;
    for (let i = 1; i < kids.length; i++) if (Math.abs(kids[i].film_in_s - t) <= EDGE) refuse(`Move the playhead off the boundary between ${nameOf(kids[i - 1])} and ${nameOf(kids[i])}.`);
    holder = leaf;
    leaf = kids.find((k) => t < k.film_out_s) ?? kids.at(-1);
  }
  const at = r6(t - leaf.film_in_s);
  const whole = num(leaf.film_out_s) - num(leaf.film_in_s);
  if (leaf.pending) refuse(SAVING);
  const right = { ...structuredClone(leaf), id: `${leaf.id}~${++pendingSeq}`, duration_s: r6(whole - at), children: [], choices: [], notes: [], working: [], suggested: [], preview: null, pending: true };
  if (right.plays?.from === 'scenes') right.plays = { from: 'cut' };
  leaf.duration_s = at;
  holder.children.splice(holder.children.indexOf(leaf) + 1, 0, right);
  return { read: settle(copy), op: { op: 'scene', project: copy.project ?? null, action: 'split', scene: leaf.id, at_s: at } };
}

export function mergeRead(read, sceneId) {
  const copy = structuredClone(read);
  const found = findRaw(copy, sceneId);
  if (!found || !found.parent) refuse(GONE);
  const { node, parent, index } = found;
  if (index === 0) refuse(`${nameOf(node)} is the first in ${within(parent)}: nothing comes before it to merge with.`);
  const prev = parent.children[index - 1];
  if (node.pending || prev.pending) refuse(SAVING);
  if (list(prev.children).length && list(node.children).length) {
    prev.children = [...prev.children, ...node.children.map((c) => ({ ...c, parent: prev.id }))];
  } else {
    prev.duration_s = r6(num(prev.film_out_s) - num(prev.film_in_s) + num(node.film_out_s) - num(node.film_in_s));
    prev.children = [];
    if (prev.plays?.from !== 'pick') prev.plays = { from: 'cut' };
  }
  prev.pending = true;
  parent.children.splice(index, 1);
  for (const t of list(copy.threads)) {
    const spans = list(t.spans).map((s) => (s?.scene === node.id ? { ...s, scene: prev.id } : s));
    t.spans = spans.filter((s, i) => spans.findIndex((x) => x?.scene === s?.scene) === i);
  }
  return { read: settle(copy), op: { op: 'scene', project: copy.project ?? null, action: 'merge', scenes: [prev.id, node.id] } };
}

export function moveRead(read, sceneId, delta) {
  if (Math.abs(delta) !== 1) refuse('One place at a time.');
  const copy = structuredClone(read);
  const found = findRaw(copy, sceneId);
  if (!found || !found.parent) refuse(GONE);
  const { node, parent, index } = found;
  const to = index + delta;
  if (to < 0) refuse(`${nameOf(node)} is first in ${within(parent)} already.`);
  if (to >= parent.children.length) refuse(`${nameOf(node)} is last in ${within(parent)} already.`);
  if (node.pending || parent.children[to].pending) refuse(SAVING);
  [parent.children[index], parent.children[to]] = [parent.children[to], parent.children[index]];
  return { read: settle(copy), op: { op: 'scene', project: copy.project ?? null, action: 'order', scene: parent.id, children: parent.children.map((c) => c.id) } };
}

export function noteRead(read, target, text) {
  const words = typeof text === 'string' ? text.trim() : '';
  if (!words) refuse('Write the note first.');
  const copy = structuredClone(read);
  const on = target?.kind === 'thread'
    ? list(copy.threads).find((t) => t?.id === target.id) ?? refuse('That thread is gone. Read the story again.')
    : findRaw(copy, target?.id)?.node ?? refuse(GONE);
  on.notes = [...list(on.notes), { id: `note~${++pendingSeq}`, text: words, time: null, by: { owner: true }, pending: true }];
  return { read: copy, op: { op: 'precedent', project: copy.project ?? null, kind: 'note', text: words, [target.kind === 'thread' ? 'thread' : 'scene']: target.id } };
}

export function pickRead(read, choiceId, optionId) {
  const copy = structuredClone(read);
  const stack = obj(copy.film) ? [copy.film] : [];
  let owner = null;
  let choice = null;
  while (stack.length && !choice) {
    const n = stack.pop();
    choice = list(n.choices).find((c) => c?.id === choiceId) ?? null;
    if (choice) owner = n;
    stack.push(...list(n.children));
  }
  if (!choice) refuse('That question is gone. Read the story again.');
  const isVersions = (choice.kind ?? 'versions') === 'versions';
  if ((choice.status ?? 'open') !== 'open') refuse(isVersions ? `${nameOf(owner)} has a chosen version already.` : 'This question is answered already.');
  const option = list(choice.options).find((o) => o?.id === optionId) ?? refuse('That version is gone. Read the story again.');
  choice.status = 'picked';
  for (const o of choice.options) o.status = o === option ? 'picked' : 'not picked';
  if (isVersions) {
    owner.plays = { from: 'pick', version: { branch: str(option.branch) ?? optionId } };
    if (num(option.duration_s) > 0) owner.duration_s = option.duration_s;
  }
  return { read: settle(copy), op: { op: 'story_pick', project: copy.project ?? null, choice: choiceId, option: optionId } };
}

export function answerRead(read, proposalId, answer) {
  if (answer !== 'accept' && answer !== 'decline') refuse('Accept or decline.');
  const copy = structuredClone(read);
  const at = list(copy.proposals).findIndex((p) => p?.id === proposalId && (p.status ?? 'open') === 'open');
  if (at < 0) refuse('That change is answered already. Read the story again.');
  copy.proposals.splice(at, 1);
  return { read: copy, op: { op: 'scene_answer', project: copy.project ?? null, proposal: proposalId, answer } };
}

const WORK_ONLY = new Set(['claim', 'role', 'role_join', 'role_merge']);
const changesStory = (records) => list(obj(records)?.list).some((r) => (r?.change === 'created' || r?.change === 'changed') && !WORK_ONLY.has(r.kind));
const SEEN = 4000;

export function createLive({ keep = 5 } = {}) {
  const calls = new Map();
  const seen = new Set();
  let running = new Map();
  const agents = new Map();
  let hellos = 0;
  const none = { reread: false, changed: false };
  const remember = (id) => { seen.add(id); if (seen.size > SEEN) seen.delete(seen.values().next().value); };
  return {
    apply(msg, film) {
      const d = obj(msg?.data);
      if (!d) return none;
      const here = (lane) => !!lane && film.workingByLane.has(lane);
      switch (msg.event) {
        case 'call': {
          const reread = changesStory(d.records);
          if (d.id == null || seen.has(d.id) || (d.link?.id != null && seen.has(d.link.id))) return { reread: false, changed: false };
          remember(d.id);
          if (!here(d.lane)) return { reread, changed: false };
          const row = {
            id: d.id, line: str(d.line) ?? 'Worked', tool: str(d.tool), time: str(d.time), status: d.status ?? null,
            records: list(obj(d.records)?.list).map(obj).filter((x) => str(x?.record)),
          };
          calls.set(d.lane, [row, ...(calls.get(d.lane) ?? [])].slice(0, keep));
          return { reread, changed: true };
        }
        case 'running': {
          const next = new Map();
          for (const r of list(d.running)) if (here(r?.lane)) next.set(r.lane, [...(next.get(r.lane) ?? []), { line: str(r.line) ?? 'Working', tool: str(r.tool), since: str(r.since) }]);
          const changed = JSON.stringify([...next]) !== JSON.stringify([...running]);
          running = next;
          return { reread: false, changed };
        }
        case 'agents': {
          let changed = false;
          for (const a of list(d.agents)) if (here(a?.lane)) { agents.set(a.lane, { state: str(a.state), doing: str(a.doing), title: str(a.title) }); changed = true; }
          return { reread: false, changed };
        }
        case 'event': return { reread: !!str(d.kind) && !WORK_ONLY.has(d.kind), changed: false };
        case 'resync': return { reread: true, changed: false };
        case 'hello': hellos += 1; return { reread: hellos > 1 && d.resumed !== true, changed: false };
        default: return none;
      }
    },
    calls: (lane) => calls.get(lane) ?? [],
    running: (lane) => running.get(lane) ?? [],
    agent: (lane) => agents.get(lane) ?? null,
  };
}

// Server-Sent Events, parsed as the WHATWG event-stream parser does: lines end in CR, LF or CRLF
// (also across chunks), a leading BOM is dropped, comments are skipped, data lines join with LF, an
// id with a NULL is ignored, retry takes digits only, and a block with no data dispatches nothing.
export function sseParser(onMessage) {
  let buf = '';
  let started = false;
  let cr = false;
  let data = [];
  let event = '';
  let lastId = '';
  let retry = null;
  const line = (l) => {
    if (l === '') {
      if (data.length) onMessage({ event: event || 'message', data: data.join('\n'), id: lastId });
      data = [];
      event = '';
      return;
    }
    if (l[0] === ':') return;
    const i = l.indexOf(':');
    const field = i < 0 ? l : l.slice(0, i);
    let value = i < 0 ? '' : l.slice(i + 1);
    if (value[0] === ' ') value = value.slice(1);
    if (field === 'data') data.push(value);
    else if (field === 'event') event = value;
    else if (field === 'id') { if (!value.includes('\u0000')) lastId = value; } else if (field === 'retry' && /^\d+$/.test(value)) retry = Number(value);
  };
  return {
    push(chunk) {
      let s = String(chunk ?? '');
      if (!s) return;
      if (!started) { started = true; if (s[0] === '﻿') s = s.slice(1); }
      if (cr && s[0] === '\n') s = s.slice(1);
      cr = false;
      buf += s;
      let start = 0;
      for (let k = 0; k < buf.length; k++) {
        const ch = buf[k];
        if (ch !== '\n' && ch !== '\r') continue;
        line(buf.slice(start, k));
        if (ch === '\r') { if (buf[k + 1] === '\n') k += 1; else if (k + 1 === buf.length) cr = true; }
        start = k + 1;
      }
      buf = buf.slice(start);
    },
    lastId: () => lastId,
    retry: () => retry,
  };
}

const VERB = { created: 'Made', changed: 'Changed', read: 'Read', pushed: 'Was shown' };
const KIND = {
  branch: 'a version', decision: 'a question', claim: 'a finding', precedent: 'one of your rulings', post: 'a post', comment: 'a comment',
  scene: 'a change to the scenes', scene_proposal: 'a change to the scenes', thread: 'a thread', answer: 'an answer',
};
export function recordWords(rec, film) {
  const id = str(rec?.record);
  const verb = VERB[rec?.change] ?? 'Changed';
  const version = film.versionAt.get(id);
  if (version) return { text: `${verb} a version of ${film.byId.get(version.scene).name}`, target: { kind: 'scene', id: version.scene, version: version.version } };
  const thread = film.threadById.get(id);
  if (thread) return { text: `${verb} the thread ${thread.name}`, target: { kind: 'thread', id } };
  const note = film.noteById.get(id);
  if (note) {
    const on = note.kind === 'thread' ? film.threadById.get(note.id).name : film.byId.get(note.id).name;
    return { text: rec.change === 'pushed' ? `Was shown your note on ${on}` : `${verb} a note on ${on}`, target: { ...note } };
  }
  const proposal = film.proposalById.get(id);
  if (proposal) return { text: rec.change === 'created' ? `Proposed: ${proposal.line}` : `${verb} the proposal: ${proposal.line}`, target: { kind: 'scene', id: proposal.on } };
  const scene = id !== 'film' ? film.byId.get(id) : null;
  if (scene) return { text: `${verb} the scene ${scene.name}`, target: { kind: 'scene', id } };
  return { text: `${verb} ${KIND[rec?.kind] ?? 'an item'}`, target: null };
}

export function clock(s) {
  const tenths = Math.round((Number.isFinite(s) && s > 0 ? s : 0) * 10);
  const h = Math.floor(tenths / 36000);
  const m = Math.floor((tenths % 36000) / 600);
  const sec = `${String(Math.floor((tenths % 600) / 10)).padStart(2, '0')}.${tenths % 10}`;
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}
