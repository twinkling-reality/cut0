
export const FLOOR = 64;
export const SHOWN = 8;
const GAP = 2;
const stateWord = (v) => ({ building: 'Being built', 'not built': 'Planned', superseded: 'Replaced' })[v?.state] ?? null;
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

// Words from an agent as the owner reads them, on one line: breaks and tabs as spaces, and every
// control, direction and zero-width character gone, so nothing reorders, hides or rings.
const UNSEEN = /[\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF\u061C]/g;
export function plain(s) {
  if (typeof s !== 'string') return null;
  const t = s.replace(/[\t\n\v\f\r\u0085\u2028\u2029]+/g, ' ').replace(UNSEEN, '').replace(/\p{Cc}/gu, '').replace(/ {2,}/g, ' ').trim();
  return t || null;
}

function byOf(b) {
  const o = obj(b) ?? {};
  if (o.owner === true) return { owner: true };
  const name = plain(o.name);
  return { lane: str(o.lane), role: str(o.role), name: name ?? 'An agent', monogram: monogram(name) };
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
    id: o.id, label: plain(o.label) ?? o.id, parent: str(o.parent), branch: str(o.branch) ?? o.id, by: byOf(o.by),
    duration: num(o.duration_s), status: str(o.status) ?? 'open', held, url: preview?.url ?? null, previewStatus: preview?.status ?? null, preview,
    steps: stepsOf(o),
    line: plain(o.line) ?? null,
    // Which way it takes the part, in a few words, when the read gives them.
    direction: plain(o.direction) ?? null,
    // Whether it is the version in the film now (on a part's Final Cut versions).
    current: o.current === true,
    state: str(o.state),
    // What it waits on from the owner, in the agent's words, when the read says.
    waits: plain(o.held) ?? null,
    building: o.state === 'building' ? { built: Number.isFinite(o.built_s) ? o.built_s : null, row: typeof o.row === 'number' ? String(o.row) : plain(o.row) ?? null, held: plain(o.held) ?? null } : null,
    standin: o.standin === true,
    // Why it was made, in its maker's words, when the read says (its reasons' why, else rationale,
    // else note), and who wrote that by name when the read names them.
    reason: plain(obj(o.reasons)?.why) ?? plain(obj(o.reasons)?.rationale) ?? plain(obj(o.reasons)?.note) ?? null,
    writer: obj(o.by)?.owner === true ? null : plain(obj(o.by)?.name) ?? null,
  };
}
export function directionOf(v) {
  if (!v || v.now) return null;
  if (v.line) return v.line;
  const own = v.label && v.label !== v.id && v.label !== v.branch ? v.label : null;
  return own ?? v.steps?.at(-1)?.did ?? null;
}

// Seconds as the daemon writes them in a range: a number, a decimal string or an exact fraction ("7007/2000").
function seconds(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
  const m = /^\s*(-?\d+(?:\.\d+)?)(?:\s*\/\s*(\d+(?:\.\d+)?))?\s*$/.exec(String(v ?? ''));
  if (!m) return 0;
  const t = m[2] ? Number(m[1]) / Number(m[2]) : Number(m[1]);
  return Number.isFinite(t) ? t : 0;
}
function stepsOf(o) {
  const why = new Map(list(obj(o.reasons)?.steps).map((r) => [str(r?.id), plain(r?.why)]));
  return list(o.steps).map((x) => ({ id: str(x?.id), did: plain(x?.do), concept: str(x?.concept) })).filter((x) => x.id && x.did).map((x) => ({ ...x, why: why.get(x.id) ?? null, state: 'done' }));
}

// A choice: a decision, a scene's versions, or a run's versions (kind run), which are picked with
function choiceOf(c, made) {
  const o = obj(c);
  const id = str(o?.id);
  if (!id) return null;
  const kind = str(o.kind) ?? (id.startsWith('versions:') ? 'versions' : 'decision');
  if (kind !== 'versions' && kind !== 'decision' && kind !== 'run') return null;
  const run = kind === 'run' ? str(o.run) : null;
  if (kind === 'run' && !run) return null;
  const seen = new Set();
  const versions = [];
  for (const x of list(o.options)) {
    const v = obj(x);
    if (!str(v?.id) || seen.has(v.id)) continue;
    if (run && !str(v.version)) continue;
    seen.add(v.id);
    versions.push(run ? { ...versionOf({ ...v, id: v.version }, made), run, export: v.version } : versionOf(v, made));
  }
  return { id, kind, ...(run ? { run } : {}), question: str(o.question), status: str(o.status) ?? 'open', ruling: str(o.ruling), versions,
    context: str(o.context), asker: obj(o.by)?.owner === true ? null : plain(obj(o.by)?.name) ?? null, time: str(o.time) };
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
  const versions = [...(choices.find((c) => c.kind === 'versions')?.versions ?? []), ...choices.filter((c) => c.kind === 'run' && c.status === 'open').flatMap((c) => c.versions)];
  // What the scene plays now, its cut or the scenes inside it, is the owner's own version beside
  // the agents' when no option is the owner's: it plays until one is chosen, and is never chosen.
  // Who made a version comes from the read's `by` alone.
  if (versions.length && (plays === 'cut' || plays === 'scenes') && !versions.some((v) => v.by.owner || v.standin)) {
    versions.unshift({ id: `${id}:now`, label: 'As it plays', parent: null, branch: `${id}:now`, by: { owner: true }, duration: Math.max(0, num(raw.film_out_s) - inS), status: 'playing', held: false, url: preview?.url ?? null, previewStatus: preview?.status ?? null, preview, now: true });
  }
  // What a pick plays, as the daemon names it: {branch} or {decision, option} (a bare id, from an
  // older read, as it is).
  const pick = plays === 'pick' ? raw.plays.version : null;
  const picked = pick == null ? null : typeof pick === 'string' ? pick
    : versions.find((v) => (str(pick.branch) && v.branch === pick.branch) || (str(pick.option) && v.id === pick.option))?.id ?? null;
  const node = {
    id, key: str(raw.key), name: depth === 0 ? (str(raw.name) ?? 'Film') : nameOf(raw), named: depth !== 0 || !!plain(raw.name), parent, depth, index: 0,
    in: inS, out: Math.max(inS, num(raw.film_out_s)), plays,
    playing: picked ?? versions.find((v) => v.current)?.id ?? versions.find((v) => v.by.owner)?.id ?? versions.find((v) => v.standin && v.status === 'picked')?.id ?? null,
    choices, versions, preview,
    notes: ctx.notesOf(raw.notes, { kind: 'scene', id }), working: [], proposals: [],
    suggested: list(raw.suggested).map(obj).filter(Boolean).map((s) => ({ at: num(s.at_s), film: num(s.film_s), op: obj(s.op) })),
    children: [], pending: raw.pending === true,
    // The threads this scene is in, as the read lists them.
    threads: list(raw.threads).map(str).filter(Boolean),
    role: plain(obj(raw.role)?.text) ?? null,
    line: plain(obj(raw.line)?.text) ?? plain(raw.line) ?? null,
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
      id, name: nameOf(t), purpose: str(t.purpose), by: byOf(t.by), status: str(t.status),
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

  const route = obj(r.route) ? { label: plain(r.route.label) ?? null, duration: num(r.route.duration_s), state: str(r.route.state), stops: list(r.route.stops).map(obj).filter(Boolean).map((s) => ({ label: plain(s.label) ?? '', duration: num(s.duration_s), to: str(s.to), carried: s.carried === true })) } : null;
  return { project: str(r.project), line: str(r.line), root, byId, threads, threadById, working, workingByLane, proposals, proposalById, versionAt: ctx.versionAt, noteById, laneNames, route };
}

export function pictureRow(beats, { shape = () => null, has = () => true, h = PLANE.h, gap = PLANE.gap } = {}) {
  const items = [];
  let x = 0;
  for (const it of beats) {
    if (!has(it)) continue;
    const w = h * (shape(it) ?? 16 / 9);
    items.push({ key: it.key, it, x, y: 0, w, h });
    x += w + gap;
  }
  return { items, width: Math.max(0, x - gap), height: h, byKey: new Map(items.map((r) => [r.key, r])) };
}
export const rowName = (v) => v.direction ?? nameOfVersion(v) ?? null;
export const currentOf = (n) => (n?.plays === 'pick' && n.playing ? n.versions.find((v) => v.id === n.playing) : null) ?? n?.versions?.find((v) => v.current) ?? (n?.plays === 'nothing' ? n.versions.findLast((v) => v.state === 'not built') : null) ?? n?.versions?.find((v) => v.id === n.playing) ?? null;
export const builtOf = (v) => (v?.state === 'building' && Number.isFinite(v.building?.built) && v.duration > 0 ? { built: v.building.built, length: v.duration } : null);

export const STORY = { hw: 400, gap: 0.4, corner: 0.35, grow: 1.15, forks: 5, lane: 0.6 };
export const HOUSE = { text: 13, textLine: 18, label: 11, labelLine: 14, title: 40, titleLine: 44, light: 300, name: 500, body: 400, control: 32, pad: 14, line: 2, pair: 4, row: 8, gap: 12, block: 24 };
export function storyHead(W, H, edge = HOUSE.block) {
  const top = edge;
  return { left: edge, top, size: HOUSE.title, bottom: top + HOUSE.titleLine };
}
const mss = (t) => { const s = Math.max(0, Math.round(t)); const h = Math.floor(s / 3600); const m = Math.floor((s % 3600) / 60); const ss = String(s % 60).padStart(2, '0'); return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`; };
// A beat not built yet: it plays nothing, or the version in the film there is not built.
const unbuiltBeat = (n, part) => (n.plays === 'nothing' && n.out - n.in <= 0) || currentOf(n)?.state === 'not built' || currentOf(part)?.state === 'not built';
export function storyParts(film, beats, pic = () => false) {
  const top = (n) => { let id = n.id; for (let i = 0; i < 50; i++) { const up = film.byId.get(id)?.parent; if (!up || up === film.root.id) break; id = up; } return film.byId.get(id) ?? n; };
  const parts = [];
  for (const it of beats) {
    const node = top(it.node);
    let p = parts.at(-1);
    if (p?.id !== node.id) { p = { id: node.id, node, name: node.name, beats: [], built: false, pic: null, in: node.in, length: Math.max(0, node.out - node.in) }; parts.push(p); }
    const built = !unbuiltBeat(it.node, node);
    p.beats.push({ it, key: it.key, name: it.node.name, built });
    if (built) p.built = true;
    if (!p.pic && pic(it)) p.pic = it;
  }
  for (const p of parts) {
    const seen = new Set();
    for (const n0 of [p.node, ...p.beats.map((b) => b.it.node)]) {
      for (let n = n0, i = 0; n && i < 50 && !seen.has(n.id); i++) { seen.add(n.id); if (n === p.node) break; n = film.byId.get(n.parent); }
    }
    p.needs = p.node.versions.some((v) => v.waits) || [...seen].some((id) => { const n = film.byId.get(id); return !!n && (n.proposals.length > 0 || n.choices.some((c) => c.kind === 'decision' && c.status === 'open')); });
    const ns = [...seen].map((id) => film.byId.get(id)).filter(Boolean);
    p.what = !p.needs ? null
      : ns.flatMap((n) => n.choices).find((c) => c.kind === 'decision' && c.status === 'open' && c.question)?.question
        ?? p.node.versions.find((v) => v.waits)?.waits ?? ns.flatMap((n) => n.proposals)[0]?.line ?? null;
    p.ask = !p.needs ? null
      : ns.flatMap((n) => n.choices).find((c) => c.kind === 'decision' && c.status === 'open' && c.question)?.question ?? ns.flatMap((n) => n.proposals)[0]?.line ?? null;
    p.held = p.node.versions.find((v) => v.waits)?.waits ?? null;
  }
  const kept = parts.filter((p) => (p.node.plays !== 'nothing' && p.length > 0) || p.node.versions.some((v) => !v.now));
  for (const n of film.root.children ?? []) {
    if (kept.some((p) => p.id === n.id)) continue;
    const was = parts.find((p) => p.id === n.id);
    kept.push({ ...(was ?? {}), id: n.id, node: n, name: n.name, beats: [], built: false, pic: null, veil: false, in: n.in, length: 0, planned: true,
      needs: was?.needs ?? false, what: was?.what ?? null, ask: was?.ask ?? null, held: null });
  }
  for (const p of kept) {
    if (p.built) continue;
    const cur = currentOf(p.node);
    const older = p.node.versions.filter((v) => v !== cur && !v.now && v.state !== 'not built' && v.preview?.id).reverse()
      .map((v) => ({ key: `veil:${p.id}`, node: p.node, preview: v.preview })).find(pic);
    p.pic = older ?? null;
    p.veil = !!older;
  }
  return kept;
}
export function storyLayout(film, beats, { level = 1, chosen = null, step = null, shot: shotKey = null, said = null, title = null, W = 1440, H = 900, edge = 24, pic, measure = (t, px) => t.length * px * 0.56, waiting = null } = {}) {
  const S = STORY;
  const T = HOUSE;
  const parts = storyParts(film, beats, pic);
  const out = { level, parts, chosen: null, pics: [], places: [], shapes: [], curves: [], words: [], bars: [], times: [], lines: [], rects: [], ticks: [], texts: [], box: { x: 0, y: 0, w: 1, h: 1 }, head: level === 1 ? storyHead(W, H, edge) : null, unplaced: [] };
  if (waiting) {
    const at = new Map(parts.map((p) => [p.node.id, p]));
    for (const p of parts) Object.assign(p, { needs: false, ask: null, held: null, waitN: 0, waitT: Infinity, waitKeys: [] });
    for (const w of waiting) {
      let n = w.part ? film.byId.get(w.part) : null;
      for (let i = 0; n && !at.has(n.id) && i < 50; i++) n = film.byId.get(n.parent);
      const p = n ? at.get(n.id) : null;
      if (!p) {
        out.unplaced.push(w.key);
        if (out.unplacedAsk == null || (w.time ?? Infinity) < out.unplacedT) { out.unplacedAsk = w.line ?? ''; out.unplacedT = w.time ?? Infinity; }
        continue;
      }
      p.needs = true; p.waitN += 1; p.waitKeys.push(w.key);
      if (p.ask == null || (w.time ?? Infinity) < p.waitT) { p.ask = w.line ?? ''; p.waitT = w.time ?? Infinity; }
    }
  }
  out.waiting = !!waiting;
  if (!parts.length) return out;
  const building = parts.findIndex((p) => currentOf(p.node)?.state === 'building');
  const c = chosen != null && chosen >= 0 && chosen < parts.length ? chosen : building >= 0 ? building : Math.max(0, parts.findLastIndex((p) => p.built));
  out.chosen = c;
  const h1 = storyHead(W, H, edge);
  const HW = S.hw;
  const pw = HW;
  const ph = HW;
  const others = (p) => p.node.versions.filter((v) => v.id !== currentOf(p.node)?.id);
  const rejoins = (v) => v.state !== 'superseded';
  const IND = 0.14;

  const linesOf = (text, size, w, weight = T.name) => {
    let n = 1;
    let at = 0;
    for (const word of String(text).split(/\s+/).filter(Boolean)) {
      const ww = measure(word, size, weight);
      const add = at ? measure(' ', size, weight) + ww : ww;
      if (at && at + add > w) { n++; at = ww; } else at += add;
    }
    return n;
  };
  const pillOf = (text, k, most, cap = Infinity) => {
    const tw = measure(text, T.text, T.name);
    const room = (w) => linesOf(text, T.text, w);
    let inner = tw + 1;
    if (tw + 1 > cap * k - 2 * T.pad) {
      let lo = Math.min(tw / 2, most * k - 2 * T.pad);
      let hi = tw + 1;
      for (let i = 0; i < 24; i++) { const mid = (lo + hi) / 2; if (room(mid) <= 2) hi = mid; else lo = mid; }
      inner = hi + 1;
    }
    inner = Math.max(T.pad, Math.min(inner, cap * k - 2 * T.pad));
    const lines = room(inner);
    return { w: (inner + 2 * T.pad) / k, h: (T.control + (lines - 1) * T.textLine) / k, lines, pad: T.pad / k, inner: inner / k };
  };
  const g = (S.grow - 1) / 2;
  const bends = (k) => ({ og: g * HW, clear: T.pair / k, least: 16 / k, run: T.row / k });
  const forks = (i) => i >= 0 && i < parts.length && others(parts[i]).length > 0;
  const back = (i) => i >= 0 && i < parts.length && others(parts[i]).some(rejoins);
  const xtOf = (i, k, G, x, lead) => { const { og, clear } = bends(k); return x - (back(i - 1) ? og + clear : Math.max(og + clear, ((i ? G : lead) - clear) / 2)); };
  const lineY = ph / 2;
  const HANG = 2;
  const lanesOf = (p) => {
    const more = others(p);
    const hang = [...more.filter((v) => v.waits), ...more.filter((v) => !v.waits)].slice(0, HANG);
    const rest = more.filter((v) => !hang.includes(v));
    return [...hang.map((v) => ({ kind: 'version', v })), ...(rest.length ? [{ kind: 'fold', v: rest[0], n: rest.length, all: rest.every((v) => !rejoins(v)) }] : [])];
  };
  const labelOf = (v) => v.label && v.label !== v.id ? v.label : 'Version';
  const directionOf2 = (v) => (v.direction && v.direction !== labelOf(v) ? v.direction : null);
  const partWhat = (p) => (waiting ? p.ask : p.ask ?? (lanesOf(p).some((it) => it.kind === 'version' && it.v.waits) ? null : p.held));
  const itemOf = (it, k) => {
    const s = (it.kind === 'fold' ? 0.3 : 0.5) * HW;
    const words = [];
    if (it.kind === 'fold') words.push({ cls: 'v-state', text: `${it.n} more`, size: T.label, line: T.labelLine, weight: T.body });
    else {
      words.push({ cls: 'v-label', text: labelOf(it.v), size: T.text, line: T.textLine, weight: T.name, lines: 2 });
      const d = directionOf2(it.v);
      if (d) words.push({ cls: 'v-dir', text: d, size: T.label, line: T.labelLine, weight: T.body });
      if (it.v.waits && !waiting) {
        words.push({ cls: 'needs', text: 'Needs you', size: T.label, line: T.labelLine, weight: T.body });
        words.push({ cls: 'what', text: it.v.waits, size: T.label, line: T.labelLine, weight: T.body, lines: 3 });
      }
      if (!rejoins(it.v)) words.push({ cls: 'v-state', text: 'Replaced', size: T.label, line: T.labelLine, weight: T.body });
    }
    let h = s + T.row / k;
    for (const w of words) { w.h = (Math.min(w.lines ?? 99, linesOf(w.text, w.size, (1 - IND) * HW * k, w.weight)) * w.line) / k; h += w.h; }
    return { s, words, h };
  };
  const sizes = (k) => {
    const name = T.text / k;
    const lh = T.textLine / k;
    const time = T.label / k;
    const nameW = (pw + 0.8 * S.gap * HW) * k - 1;
    const linesP = new Map(parts.map((p) => [p.id, Math.min(3, linesOf(p.name, T.text, nameW))]));
    const two = Math.max(1, ...linesP.values());
    const ny = ph + T.row / k;
    const ty = ny + two * lh;
    const hh = ty + T.labelLine / k;
    const G = S.gap * HW;
    const items = new Map(parts.map((p) => [p.id, lanesOf(p).map((it) => ({ ...it, ...itemOf(it, k) }))]));
    const gap = T.block / k;
    const bottom = lineY + S.grow * (hh - lineY);
    let deepest = bottom;
    for (const p of parts) {
      let y = ny + linesP.get(p.id) * lh + ((partWhat(p) || p.node.role) ? T.labelLine / k : 0) + (partWhat(p) ? (Math.min(waiting ? 1 : 3, linesOf(partWhat(p), T.label, pw * k, T.body)) * T.labelLine) / k : 0);
      for (const it of items.get(p.id)) { y += gap; it.top = y; y += it.h; }
      deepest = Math.max(deepest, y);
    }
    return { name, lh, time, two, ny, ty, hh, items, deepest, G, nameW: nameW / k, linesP, k };
  };
  const extent = (z) => {
    const hangs = (p) => lanesOf(p).some((it) => it.kind === 'version');
    const lead0 = 0;
    const tail = lanesOf(parts.at(-1)).some((it) => it.kind === 'version' && rejoins(it.v)) ? HOUSE.gap / (z.k ?? 1) : 0;
    return {
      lead0, tail,
      x0: -lead0 - g * HW, x1: parts.length * HW + (parts.length - 1) * z.G + tail + g * HW,
      y0: lineY - S.grow * lineY, y1: z.deepest,
    };
  };
  const most = Math.max(160, 0.14 * W) / HW;
  const least = 96 / HW;
  const fitOf = (z) => { const e = extent(z); return Math.max(least, Math.min(most, (W - 2 * edge) / (e.x1 - e.x0), (H - h1.bottom - 2 * edge) / (e.y1 - e.y0))); };
  let k1 = fitOf(sizes(1e9));
  let z = sizes(k1);
  for (let i = 0; i < 5; i++) { k1 = fitOf(z); z = sizes(k1); }
  const { G } = z;
  const { lead0, tail } = extent(z);
  const grow = (x, on) => ({ cx: x + HW / 2, cy: lineY, on });
  const one = parts.map((p, i) => {
    const x = i * (HW + G);
    const kind = p.built ? 'built' : p.veil ? 'veiled' : 'slot';
    const holder = { key: `part:${p.id}`, part: i, x, y: 0, w: HW, h: z.hh, kind, chosen: i === c };
    return { i, p, x, holder, more: others(p) };
  });
  out.k1 = k1;
  out.place = { w: pw, h: ph };
  const forkOf = new Map();
  for (const o of one) for (const v of o.more) forkOf.set(v.id, (forkOf.size % S.forks) + 1);
  out.forkOf = forkOf;
  const K = 0.5523;
  const hv = (a, b) => ['C', a[0] + K * (b[0] - a[0]), a[1], b[0], b[1] - K * (b[1] - a[1]), b[0], b[1]];
  const vh = (a, b) => ['C', a[0], a[1] + K * (b[1] - a[1]), b[0] - K * (b[0] - a[0]), b[1], b[0], b[1]];
  const forksOf = (list, { x, xt, xr, y0, aDown, aUp, floor = -Infinity }) => {
    const turns = (ls) => {
      const b1 = (ls[0].ly - y0) / 2;
      return { b1, b2: ls.map((f, j) => Math.min(j ? Math.min(b1, f.ly - ls[j - 1].ly) : f.ly - y0 - b1, f.ly - floor)) };
    };
    const down = [];
    const t = turns(list);
    const a1 = Math.max(0, Math.min(aDown, t.b1));
    list.forEach((f, j) => {
      const b2 = t.b2[j];
      const d = [['M', xt - a1, y0], hv([xt - a1, y0], [xt, y0 + t.b1])];
      if (f.ly - b2 > y0 + t.b1) d.push(['L', xt, f.ly - b2]);
      d.push(vh([xt, f.ly - b2], [x, f.ly]));
      down.push({ d, fork: f.n, pale: f.pale, building: !!f.building });
    });
    const live = list.filter((f) => !f.pale);
    const up = [];
    if (live.length) {
      const u = turns(live);
      const a3 = Math.max(0, Math.min(aUp, u.b1));
      live.forEach((f, j) => {
        const b2 = u.b2[j];
        const a2 = Math.min(xr - f.right, b2);
        const d = [['M', f.right, f.ly]];
        if (xr - a2 > f.right) d.push(['L', xr - a2, f.ly]);
        d.push(['C', xr - a2 + K * a2, f.ly, xr, f.ly - K * b2, xr, f.ly - b2]);
        if (f.ly - b2 > y0 + u.b1) d.push(['L', xr, y0 + u.b1]);
        d.push(['C', xr, y0 + u.b1 - K * u.b1, xr + a3 - K * a3, y0, xr + a3, y0]);
        up.push({ d, fork: f.n, pale: false });
      });
    }
    return [...down.reverse(), ...up.reverse()];
  };
  if (level === 1) {
    out.bars = one.map((o) => o.holder);
    const { og, clear } = bends(k1);
    const xts = one.map((o) => (o.more.length ? xtOf(o.i, k1, G, o.x, lead0) : null));
    const xrs = one.map((o) => (back(o.i) ? o.x + HW + og + clear : null));
    for (const o of one) {
      const gr = grow(o.x, false);
      out.shapes.push({ ...o.holder, cls: `holder ${o.holder.kind}${gr.on ? ' chosen' : ''}`, grow: gr });
      const place = { x: o.x, y: 0, w: pw, h: ph, r: S.corner * ph, it: o.p.pic ?? null, veil: o.p.veil === true, grow: gr, word: o.p.planned ? 'Planned' : null };
      if (o.p.pic) out.pics.push({ key: o.p.pic.key, it: o.p.pic, part: o.i, x: place.x, y: place.y, w: pw, h: ph, r: place.r, grow: gr, square: true });
      out.places.push(place);
      out.words.push({ cls: 'part-name', part: o.i, x: o.x, y: z.ny, w: z.nameW, size: z.name, lines: 3, text: o.p.name, grow: gr });
      const what = partWhat(o.p);
      const role = what != null ? (o.p.waitN > 1 ? `Needs you ${o.p.waitN}` : 'Needs you') : o.p.node.role;
      const ry = z.ny + z.linesP.get(o.p.id) * z.lh;
      if (role) out.words.push({ cls: what != null ? 'role needs' : 'role', part: o.i, x: o.x, y: ry, w: pw, size: z.time, text: role, grow: gr });
      if (what) out.words.push({ cls: 'what', part: o.i, x: o.x, y: ry + z.lh * (T.labelLine / T.textLine), w: pw, size: z.time, lines: waiting ? 1 : 3, text: what, grow: gr });
      const lanes = z.items.get(o.p.id);
      if (!lanes.length) continue;
      const list = lanes.map((it) => {
        const n = forkOf.get(it.v.id);
        const ly = it.top + it.s / 2;
        const pale = it.kind === 'fold';
        const spur = it.kind === 'version' && !rejoins(it.v);
        const key = `fork:${it.v.id}`;
        if (it.kind === 'fold') {
          const off = T.pair / k1;
          const depth = Math.min(3, it.n);
          for (let d = depth - 1; d >= 0; d--) out.places.push({ x: o.x + IND * HW + d * off, y: it.top - d * off, w: it.s, h: it.s, r: S.corner * it.s, it: null, cls: d ? 'back' : null, part: o.i, version: it.v.id, word: d ? null : stateWord(it.v) });
        } else {
          const pv = it.v.preview?.id ? { key, node: o.p.node, preview: it.v.preview } : null;
          const has = pv && pic(pv);
          const place = { x: o.x + IND * HW, y: it.top, w: it.s, h: it.s, r: S.corner * it.s, it: has ? pv : null, part: o.i, version: it.v.id, word: stateWord(it.v) };
          if (has) out.pics.push({ key, it: pv, part: o.i, x: place.x, y: place.y, w: it.s, h: it.s, r: place.r, square: true, dim: spur });
          out.places.push(place);
        }
        out.shapes.push({ key, part: o.i, version: it.v.id, x: o.x + IND * HW, y: it.top, w: it.s, h: it.s, fork: n, pale, cls: `version${pale ? ' fold' : ''}${spur ? ' spur' : ''}` });
        let wy = it.top + it.s + T.row / k1;
        for (const w of it.words) {
          out.words.push({ cls: w.cls, part: o.i, x: o.x + IND * HW, y: wy, w: (1 - IND) * HW, size: w.size / k1, text: w.text, version: it.v.id, ...(w.lines ? { lines: w.lines } : {}) });
          wy += w.h;
        }
        return { n, ly, pale, spur, right: o.x + IND * HW + it.s, building: it.kind === 'version' && it.v.state === 'building' };
      });
      const hung = list.filter((f) => !f.pale);
      if (!hung.length) continue;
      const ind = IND * HW;
      const tx = o.x + 0.45 * ind;
      const y0 = Math.min(...lanes.map((it) => it.top)) - 0.5 * (T.block / k1);
      const r = Math.min(0.55 * ind, 0.5 * (T.block / k1));
      const c0 = T.gap / k1;
      const rx = o.x + HW + c0;
      const a = c0;
      hung.forEach((f) => {
        const d = [['M', tx, y0], ['L', tx, f.ly - r], vh([tx, f.ly - r], [tx + r, f.ly]), ['L', o.x + ind, f.ly]];
        if (!f.spur) {
          const rr = Math.min(r, (f.ly - lineY - a) / 2);
          d.push(['M', f.right, f.ly], ['L', rx - rr, f.ly], hv([rx - rr, f.ly], [rx, f.ly - rr]), ['L', rx, lineY + a], vh([rx, lineY + a], [o.x + HW, lineY]));
        }
        out.curves.push({ d, part: o.i, fork: f.n, pale: f.spur, building: !f.spur && f.building, });
      });
    }
    const film = (a, b) => out.lines.push({ pts: [[a, lineY], [b, lineY]], cls: 'film' });
    for (let i = 0; i + 1 < one.length; i++) {
      if (one[i + 1].p.planned) break;
      film(one[i].x + HW, one[i + 1].x);
      if (currentOf(one[i + 1].p.node)?.state === 'building') out.lines.at(-1).building = true;
    }
    const e = extent(z);
    out.box = { x: e.x0, y: e.y0, w: e.x1 - e.x0, h: e.y1 - e.y0 };
    const k = k1;
    out.wide = out.box.w * k > W - 2 * edge;
    out.head.left = Math.round((out.wide ? edge : (W - out.box.w * k) / 2) + (0 - e.x0) * k);
    return out;
  }
  const p = parts[c];
  const versions = p.node.versions;
  const cur = currentOf(p.node);
  const j = versions.length ? Math.max(0, Math.min(versions.length - 1, step ?? Math.max(0, versions.indexOf(cur)))) : null;
  out.step = j;
  const v = j == null ? null : versions[j];
  const FW = W - 2 * edge;
  const FH = H - 2 * edge;
  const gap = T.block;
  const filmName = plain(title) ?? plain(film.root.name) ?? 'The film';
  const bw = Math.ceil(measure(filmName, T.text, T.name)) + 2 * T.pad;
  out.shapes.push({ key: 'back', x: 0, y: 0, w: bw, h: T.control, cls: 'pill use back' });
  out.words.push({ cls: 'use-words back-words', x: 0, y: 0, w: bw, middle: T.control, size: T.text, text: filmName });
  const TW = Math.min(Math.round(FW / 3), Math.max(240, measure(p.name, T.title, T.light) + 1));
  const x0 = TW + 2 * gap;
  const sh = Math.round(0.05 * H);
  const rowGap = T.gap;
  const lengthOf = (x) => ((x === cur || x.bare) && p.length > 0 ? p.length : x.duration > 0 ? x.duration : null);
  const list0 = versions.length ? versions : [{ id: `${p.id}:cut`, bare: true, state: 'done', preview: null }];
  const rows = list0.map((x) => {
    const d = x.bare ? null : directionOf2(x);
    const st = x.bare ? null : stateWord(x);
    const wordsH = (x.bare ? 0 : linesOf(labelOf(x), T.text, TW - gap, T.name) * T.textLine) + (d ? linesOf(d, T.label, TW - gap, T.body) * T.labelLine : 0) + (st ? T.labelLine : 0) + (x.waits ? (1 + Math.min(3, linesOf(x.waits, T.label, TW - gap, T.body))) * T.labelLine : 0);
    return { v: x, d, st, len: lengthOf(x), h: Math.max(sh, wordsH) };
  });
  const stripsH = rows.reduce((a, r) => a + r.h, 0) + rowGap * Math.max(0, rows.length - 1);
  const useW = Math.ceil(measure('Use this version', T.text, T.name)) + 2 * T.pad;
  const timeW = Math.ceil(measure('00:00', T.label, T.body)) + T.gap;
  const SW = Math.max(120, FW - x0 - timeW - T.gap - useW);
  const spanOf = (b) => Math.max(0, b.it.part ? b.it.part.length : b.it.node.out - b.it.node.in);
  const beatsSpan = p.beats.reduce((s, b) => s + spanOf(b), 0);
  const longest = Math.max(1, beatsSpan, ...rows.map((r) => r.len ?? 0));
  const pps = SW / longest;
  const top = T.control + gap;
  const AW = FW - x0;
  const AH = FH - top - gap - stripsH;
  const PW = Math.max(160, Math.min(AW, (AH * 16) / 9));
  const PH = (PW * 9) / 16;
  const px = x0;
  const py = top;
  const big = { x: px, y: py, w: PW, h: PH, r: S.corner * 0.5 * PH };
  const shot = shotKey != null ? p.beats.find((b) => b.key === shotKey) : null;
  const own = shot && pic(shot.it) ? shot.it : v === cur && v?.state !== 'not built' && p.pic ? p.pic : v?.preview?.id ? { key: `large:${v.id}`, node: p.node, preview: v.preview } : null;
  const shown = own && pic(own) ? own : null;
  out.places.push({ ...big, it: shown, part: c, word: stateWord(v) });
  if (shown) out.pics.push({ key: shown.key, it: shown, part: c, ...big, square: true, large: true, version: v?.id ?? null });
  out.large = shown ? { key: shown.key, version: v?.id ?? null, url: v?.url ?? null, at: shot ? Math.max(0, shot.it.node.in - p.in + (shot.it.part?.at ?? 0)) : 0 } : null;
  let ry = py + PH + gap;
  const rr = S.corner * 0.5 * sh;
  for (const [i, r] of rows.entries()) {
    const x = r.v;
    const looked = i === j;
    const sy = ry;
    const holder = { key: `version:${x.id}`, part: c, version: x.id, x: 0, y: ry, w: FW, h: r.h, cls: 'version' };
    out.shapes.push(holder);
    out.bars.push(holder);
    let wy = ry;
    const label = x.bare ? '' : labelOf(x);
    const labelLines = x.bare ? 0 : linesOf(label, T.text, TW - gap, T.name);
    if (!x.bare) out.words.push({ cls: looked ? 'v-label' : 'v-label dim', x: 0, y: wy, w: TW - gap, size: T.text, lines: 9, text: label, version: x.id });
    if (x === cur && x.state !== 'not built' && labelLines === 1) out.words.push({ cls: 'tag', x: Math.ceil(measure(label, T.text, T.name)) + T.row, y: wy, size: T.label, text: 'Current' });
    wy += labelLines * T.textLine;
    if (r.d) { const n = linesOf(r.d, T.label, TW - gap, T.body); out.words.push({ cls: 'v-dir', x: 0, y: wy, w: TW - gap, size: T.label, lines: 9, text: r.d, version: x.id }); wy += n * T.labelLine; }
    if (r.st) { out.words.push({ cls: 'v-state', x: 0, y: wy, w: TW, size: T.label, text: r.st, version: x.id }); wy += T.labelLine; }
    if (x.waits) {
      out.words.push({ cls: 'needs', x: 0, y: wy, w: TW, size: T.label, text: 'Needs you' });
      wy += T.labelLine;
      out.words.push({ cls: 'what', x: 0, y: wy, w: TW - gap, size: T.label, lines: 3, text: x.waits, version: x.id });
    }
    const len = r.len;
    const full = len ? len * pps : 0.12 * SW;
    let end = x0 + full;
    if ((x === cur || x.bare) && p.beats.length > 1 && p.length > 0) {
      let sx = x0;
      for (const b of p.beats) {
        const w = Math.max(2, spanOf(b) * pps - 2);
        const key = pic(b.it);
        const q = { x: sx, y: sy, w, h: sh, r: Math.min(rr, w / 2), it: key ? b.it : null, part: c, version: x.id };
        out.places.push(q);
        if (key) out.pics.push({ key: `shot:${b.key}`, it: b.it, part: c, x: sx, y: sy, w, h: sh, r: q.r, square: true, version: x.id });
        out.shapes.push({ key: `shot:${b.key}`, part: c, version: x.id, x: sx, y: sy, w, h: sh, cls: 'version shot' });
        sx += w + 2;
      }
      end = sx - 2;
    } else {
      const pv = x.bare ? (p.pic ? { ...p.pic, key: `strip:${x.id}` } : null) : x.preview?.id ? { key: `strip:${x.id}`, node: p.node, preview: x.preview } : null;
      const has = x.state !== 'not built' && pv && pic(pv);
      const built = x.state === 'building' && Number.isFinite(x.building?.built) && len ? Math.min(full, x.building.built * pps) : full;
      if (has) {
        out.places.push({ x: x0, y: sy, w: built, h: sh, r: Math.min(rr, built / 2), it: pv, part: c, version: x.id });
        out.pics.push({ key: pv.key, it: pv, part: c, x: x0, y: sy, w: built, h: sh, r: Math.min(rr, built / 2), square: true, version: x.id });
      }
      if (!has || built < full) {
        const wx = has ? x0 + built + 2 : x0;
        const ww = has ? full - built - 2 : full;
        if (ww > 0) out.places.push({ x: wx, y: sy, w: ww, h: sh, r: Math.min(rr, ww / 2), it: null, part: c, version: x.id, cls: x.state === 'building' ? 'rest building' : null });
      }
    }
    if (len) out.words.push({ cls: 'time', x: end + T.row, y: sy + (sh - T.labelLine) / 2, size: T.label, text: mss(len), version: x.id });
    if (looked && x !== cur && (x.state === 'done' || (x.state === 'superseded' && x.preview?.id))) {
      const ux = (len ? end + T.row : end + T.row) + (len ? timeW : 0);
      out.shapes.push({ key: `use:${x.id}`, version: x.id, x: ux, y: sy + (sh - T.control) / 2, w: useW, h: T.control, cls: 'pill use' });
      out.words.push({ cls: 'use-words', x: ux, y: sy + (sh - T.control) / 2, w: useW, middle: T.control, size: T.text, text: 'Use this version' });
      if (said) out.words.push({ cls: 'v-state', x: ux, y: sy + (sh + T.control) / 2 + T.pair, w: Math.max(useW, FW - ux), size: T.label, lines: 3, text: said });
    }
    ry += r.h + rowGap;
  }
  const caption = null;
  const capLines = 0;
  const titleLines = linesOf(p.name, T.title, TW, T.light);
  const role = p.node.role;
  const colH = titleLines * T.titleLine + (role ? T.pair + T.labelLine : 0) + (caption ? T.pair + capLines * T.textLine : 0);
  let cy = Math.max(top, py + PH - colH);
  out.words.push({ cls: 'part-title', x: 0, y: cy, w: TW, size: T.title, lines: 3, text: p.name });
  cy += titleLines * T.titleLine;
  if (role) { out.words.push({ cls: 'role', x: 0, y: cy + T.pair, w: TW, size: T.label, text: role }); cy += T.pair + T.labelLine; }
  if (caption) { out.words.push({ cls: 'caption', x: 0, y: cy + T.pair, w: TW, size: T.text, lines: 9, text: caption }); cy += T.pair + capLines * T.textLine; }
  out.name = p.name;
  out.share = false;
  out.box = { x: 0, y: 0, w: FW, h: FH };
  out.focus = { x: px + PW / 2, w: PW };
  return out;
}
export const PLANE = { w: 320, h: 180, gap: 24, section: 144, row: 64, under: 48, indent: 24, pair: 8, named: 34, open: 72, step: 26, lane: 18, loop: 0.42, label: 150, track: 22, part: 56, card: 0.5, cardWords: 84 };
export const LINE_COLOURS = ['#332288', '#CC6677', '#117733', '#999933', '#882255', '#AA4499'];
const others = (n) => n.versions.filter((v) => v.id !== n.playing);
export const nameOfVersion = (v) => (v && !v.now && v.label && v.label !== v.id && v.label !== v.branch && v.label !== v.line && v.label.length <= 24 ? v.label : null);
export const waitsAt = (n) => (n?.choices ?? []).filter((c) => c.kind === 'decision' && c.status === 'open' && c.question);
export function planeLayout(film, { cols = Infinity, one = false, focus = null, making = new Map(), hidden = new Set() } = {}) {
  const P = PLANE;
  const lines = (film.threads ?? []).filter((t) => !hidden.has(t.id));
  const route = film.route?.stops?.length ? film.route : null;
  const band = (lines.length || route ? P.pair + lines.length * P.lane : 0) + (route ? P.lane * 2.5 : 0);
  const X0 = lines.length || route ? P.label : 0;
  const now = currentOf;
  const planned = (n, sec) => now(n)?.state === 'not built' || now(sec)?.state === 'not built';
  const ends = [];
  const loops = [];
  const wraps = [];
  const stations = [];
  const scenes = [];
  const alts = [];
  const elbows = [];
  const path = [];
  const traces = [];
  const rows = [];
  const sections = sectionsOf(film);
  const flow = sections.filter((sc) => !sc.small).flatMap((sc, i) => sc.nodes.map((c, j) => ({ ...c, sec: sc.node ?? null, lead: i > 0 && j === 0, path: sc.path })));
  const small = sections.filter((sc) => sc.small);
  const per = one ? Infinity : Math.max(1, cols);
  for (let i = 0; i < flow.length; i += per) rows.push({ items: flow.slice(i, i + per).map((c, j) => ({ ...c, lead: c.lead && j > 0 })), path: flow.slice(i, i + per).every((c) => c.path) });
  for (const sc of small) for (let i = 0; i < sc.nodes.length; i += per) rows.push({ items: sc.nodes.slice(i, i + per).map((c) => ({ ...c, lead: false })), path: false, small: true });
  const named = P.named + ([...(film.byId?.values() ?? [])].some((n) => n.line) ? P.step * 0.75 : 0);
  let y = 0;
  let width = 0;
  let lastRow = null;
  const rowsAt = [];
  const partHeads = [];
  for (const [ri, row] of rows.entries()) {
    let x = X0;
    let below = band + named;
    const firstAt = scenes.length;
    const groups = [];
    let prev = null;
    const size = row.small ? 0.5 : 1;
    for (const { n, part, lead, unbuilt: empty, sec: inPart } of row.items) {
      const unbuilt = empty || planned(n, inPart);
      if (lead) x += (one ? P.section : P.part) - P.gap;
      if (part) {
        const it = { key: part.i ? `part:${n.id}:${part.i}` : `scene:${n.id}`, id: n.id, node: n, part, preview: part.preview, x, y, w: P.w, h: P.h, nameY: y + P.h + band };
        scenes.push(it);
        if (prev && row.path) path.push({ x0: prev.x + prev.w, x1: x, y: y + P.h / 2, dashed: part.i > 0 });
        prev = it;
        x += P.w + P.gap;
        continue;
      }
      const alt = others(n);
      const made = making.get(n.id) ?? [];
      if (n.id === focus && (alt.length || made.length)) {
        if (x > X0) x += P.open - P.gap;
        const order = n.playing && n.versions.some((v) => v.id === n.playing) ? n.versions : [{ id: null }, ...n.versions];
        let enter = null;
        for (const v of order) {
          const own = v.id === n.playing || (v.id === null && !n.playing);
          const it = own ? { key: `scene:${n.id}`, id: n.id, node: n, x, y, w: P.w, h: P.h, current: true, nameY: y + P.h + band } : { key: `alt:${n.id}:${v.id}`, id: v.id, scene: n.id, version: v, x, y, w: P.w, h: P.h, nameY: y + P.h + band };
          (own ? scenes : alts).push(it);
          if (enter === null) enter = it;
          if (it !== enter) elbows.push({ flat: true, x0: x - P.pair, y0: y + P.h / 2, x1: x, y1: y + P.h / 2 });
          const steps = own ? [] : v.steps ?? [];
          if (steps.length && !v.by?.owner) {
            traces.push(hang(`trace:${n.id}:${v.id}`, n.id, v.by, steps, false, x, y + band));
            below = Math.max(below, band + named + steps.length * P.step + P.pair);
          }
          x += P.w + P.pair;
        }
        for (const m of made) {
          traces.push({ ...hang(`trace:${n.id}:${m.key}`, n.id, m.by, m.steps, true, x, y + band), slot: { x, y, w: P.w, h: P.h }, nameY: y + P.h + band, ...(m.plan ? { plan: { ...m.plan, run: m.key, x: x + P.pair * 2, y: y + band + P.h + P.named + m.steps.length * P.step + P.pair } } : {}) });
          below = Math.max(below, band + named + m.steps.length * P.step + P.step * (m.plan ? 2.5 : 1));
          x += P.w + P.pair;
        }
        below = Math.max(below, band + named + P.step * 2);
        if (prev && row.path) path.push({ x0: prev.x + prev.w, x1: enter.x, y: y + P.h / 2 });
        prev = { x: x - P.pair - P.w, w: P.w };
        x += P.open - P.pair;
        continue;
      }
      const scene = { key: `scene:${n.id}`, id: n.id, node: n, x, y, w: P.w * size, h: P.h * size, nameY: y + P.h * size + (row.small ? 0 : band), ...(unbuilt ? { unbuilt: true } : {}) };
      scenes.push(scene);
      if (prev && row.path) path.push({ x0: prev.x + prev.w, x1: x, y: y + scene.h / 2, ...(unbuilt || prev.unbuilt ? { dashed: true } : {}) });
      prev = scene;
      x += scene.w + P.gap;
      if (n.id === focus) below = Math.max(below, band + named + P.step * 2);
      if (alt.length || made.length) groups.push({ n, items: [scene], alt, made, inner: true });
    }
    for (const it of scenes.slice(firstAt)) {
      const sec = row.items.find((c) => c.n === it.node)?.sec;
      if (!sec || it.part?.i) continue;
      const g = groups.find((x) => x.n === sec);
      if (g) g.items.push(it);
      else groups.push({ n: sec, items: [it], alt: others(sec), made: making.get(sec.id) ?? [], inner: false });
    }
    const cw = P.w * P.card;
    const ch = (cw * 9) / 16;
    const lineH = ch + P.cardWords + P.pair * 2;
    const top = y + P.h * size + band + named + P.pair;
    const rowRight = scenes.slice(firstAt).reduce((m, it) => Math.max(m, it.x + it.w), X0 + P.w);
    let cursor = -Infinity;
    let strip = 0;
    const heads = [];
    for (const g of [...groups].sort((a, b) => a.items[0].x - b.items[0].x || (a.inner ? -1 : 1))) {
      const first = g.items[0];
      const last = g.items.at(-1);
      if (!g.inner) heads.push({ key: `head:${g.n.id}:${ri}`, id: g.n.id, node: g.n, x: first.x, w: last.x + last.w - first.x, y: y - P.pair });
      const xl = first.x - P.gap / 2 + 3;
      const cur = now(g.n);
      if (cur?.state === 'building' && cur.building) {
        const total = cur.duration || g.items.reduce((a, it) => a + (it.node.out - it.node.in), 0) || 1;
        let left = Math.max(0, Math.min(total, cur.building.built ?? 0)) / total * g.items.reduce((a, it) => a + (it.node.out - it.node.in), 0);
        let xe = first.x;
        for (const it of g.items) { const len = it.node.out - it.node.in; if (left <= len) { xe = it.x + (len ? left / len : 0) * it.w; break; } left -= len; xe = it.x + it.w; }
        ends.push({ key: `end:${g.n.id}`, id: g.n.id, x0: first.x, x: xe, y: y + first.h + 3, by: cur.by, row: cur.building.row, held: cur.building.held });
      }
      const stops = [...g.alt.map((v) => ({ v })), ...g.made.map((m) => ({ m }))];
      if (!stops.length) continue;
      cursor = Math.max(cursor, first.x + P.indent);
      let runEnd = null;
      const n = g.n;
      for (const { v, m } of stops) {
        if (cursor + cw > rowRight + 1 && cursor > first.x + P.indent) {
          if (runEnd) loops.push({ ...runEnd, branch: true });
          strip += 1;
          cursor = X0 + P.indent;
        }
        const sy = top + strip * lineH;
        const box = { x: cursor, y: sy, w: cw, h: ch };
        const text = { x: cursor, y: sy + ch + P.pair / 2, w: cw, below: true };
        if (v) alts.push({ key: `alt:${n.id}:${v.id}`, id: v.id, scene: n.id, version: v, ...box, loop: { text, line: directionOf(v) } });
        else traces.push({ key: `trace:${n.id}:${m.key}`, scene: n.id, by: m.by, live: true, steps: [], slot: box, loop: { text, line: m.steps.at(-1)?.did ?? null, state: m.steps.at(-1)?.state ?? null } });
        runEnd = { key: `loop:${n.id}:${strip}`, scene: n.id, x0: xl, y0: y + first.h / 2, y1: sy + ch / 2, x1: cursor + cw / 2, live: !!m, state: v?.state ?? null };
        cursor += cw + P.gap;
      }
      loops.push({ ...runEnd, branch: true });
    }
    if (groups.some((g) => g.alt.length || g.made.length)) below = Math.max(below, band + named + P.pair + (strip + 1) * lineH);
    partHeads.push(...heads);
    width = Math.max(width, x - P.gap);
    const mine = scenes.slice(firstAt);
    if (row.path && mine.length) {
      for (const it of mine) stations.push({ it, row: ri });
      if (lastRow) wraps.push({ x0: lastRow.end, y0: lastRow.line, xm: lastRow.right, ym: y - P.row + P.pair * 2, x1: X0 - P.gap / 2, y1: y + P.h / 2, x2: mine[0].x });
      lastRow = { end: mine.at(-1).x + mine.at(-1).w, line: y + P.h / 2, right: Math.max(mine.at(-1).x + mine.at(-1).w + P.gap / 2, 0), bottom: y + P.h * size + below };
      rowsAt.push({ y, line: y + P.h / 2, bandY: y + P.h + P.pair, x0: X0, x1: mine.at(-1).x + mine.at(-1).w, items: mine.filter((it) => it.key.startsWith('scene:') || it.key.startsWith('part:')) });
    }
    y += P.h * size + below + P.row;
  }
  const order = stations.map((s) => s.it);
  const threads = [];
  lines.forEach((t, j) => {
    const at = order.map((it, i) => (it.node.threads.includes(t.id) ? i : -1)).filter((i) => i >= 0);
    if (!at.length) return;
    const a = at[0];
    const b = at.at(-1);
    let k = 0;
    for (const r of rowsAt) {
      const idx = r.items.map((it) => order.indexOf(it));
      const lo = idx[0];
      const hi = idx.at(-1);
      if (hi < a || lo > b) { k += 0; continue; }
      const first = r.items[Math.max(0, a - lo)];
      const last = r.items[Math.min(r.items.length - 1, b - lo)];
      const x0 = a < lo ? r.x0 - P.gap / 2 : first.x + first.w / 2;
      const x1 = b > hi ? r.x1 + P.gap / 2 : last.x + last.w / 2;
      const stops = r.items.filter((it) => it.node.threads.includes(t.id)).map((it) => it.x + it.w / 2);
      threads.push({ key: `line:${t.id}:${k++}`, id: t.id, name: t.name, i: j, x0, x1, y: r.bandY + j * P.lane, stops, start: a >= lo, end: b <= hi, label: { x: X0 - P.pair * 2, y: r.bandY + j * P.lane }, dashed: t.status && t.status !== 'live' });
    }
  });
  const routeStops = [];
  const routeLines = [];
  if (route) {
    const ry = (r) => r.bandY + lines.length * P.lane + P.lane * 1.5;
    const stationsOf = (id) => order.filter((it) => it.id === id || it.node.parent === id);
    const rowOf = (it) => rowsAt.find((r) => r.items.includes(it));
    const groupsBy = new Map();
    for (const st8 of route.stops) if (st8.to) groupsBy.set(st8.to, [...(groupsBy.get(st8.to) ?? []), st8]);
    let last = null;
    for (const [i, st8] of route.stops.entries()) {
      const at = st8.to ? stationsOf(st8.to) : [];
      let x;
      let r;
      if (at.length) {
        r = rowOf(at[0]);
        const lastIn = at.filter((it) => rowOf(it) === r).at(-1);
        const sib = groupsBy.get(st8.to);
        const k = sib.indexOf(st8);
        x = st8.carried ? at[0].x + at[0].w / 2 : at[0].x + ((lastIn.x + lastIn.w - at[0].x) * (k + 1)) / (sib.length + 1);
      } else if (last) { r = last.r; x = last.x + P.w / 2; } else continue;
      const stop = { key: `route:${i}`, label: st8.label, duration: st8.duration, carried: st8.carried && at.length > 0, gone: !at.length, x, y: ry(r), r, up: st8.carried && at.length ? at[0].y + at[0].h : null };
      routeStops.push(stop);
      last = stop;
    }
    for (const r of rowsAt) {
      const here = routeStops.filter((s) => s.r === r);
      if (!here.length) continue;
      const before = routeStops.indexOf(here[0]) > 0;
      const after = routeStops.indexOf(here.at(-1)) < routeStops.length - 1;
      routeLines.push({ key: `route-line:${r.y}`, x0: before ? r.x0 - P.gap / 2 : here[0].x, x1: after ? r.x1 + P.gap / 2 : here.at(-1).x, y: ry(r), first: !before, label: { x: X0 - P.pair * 2 } });
    }
  }
  const height = Math.max(P.h, y - P.row);
  return { scenes, alts, elbows, path, traces, loops, wraps, threads, heads: partHeads, named, ends, route: route ? { ...route, stops: routeStops, lines: routeLines } : null, lines: lines.map((t, i) => ({ id: t.id, name: t.name, i })), band, x0: X0, width, height, byScene: new Map(scenes.filter((s) => !s.part?.i).map((s) => [s.id, s])) };
}

function sectionsOf(film) {
  const sections = [];
  const empty = [];
  const order = film.root.children.flatMap((sec) => (sec.children.length ? sec.children : [sec]));
  const lastPlaying = order.findLastIndex((n) => !(n.plays === 'nothing' && n.out - n.in <= 0));
  const cells = (n) => {
    if (n.plays === 'nothing' && n.out - n.in <= 0 && !n.threads.length && order.indexOf(n) > lastPlaying) { empty.push({ n }); return []; }
    if (n.plays === 'nothing' && n.out - n.in <= 0) return [{ n, unbuilt: true }];
    if (!n.suggested?.length || !n.preview?.ask?.of) return [{ n }];
    const at = [...new Set(n.suggested.map((x) => x.at).filter((t) => t > 0 && t < n.out - n.in))].sort((a, b) => a - b);
    const edges = [0, ...at, n.out - n.in];
    const of = n.preview.ask.of;
    const base = seconds(of.in);
    // Where to look further into a part whose first minute has no picture (a filmstrip shows a
    // frame that stands for the clip, not strictly its first). The daemon's still of a range is
    // already the first picture anywhere in it, so further in means the next minutes, four at most.
    const range = (t, end) => ({ ...n.preview.ask, of: { ...of, in: base + t, out: base + Math.min(end, t + 60) } });
    const later = (a, end) => [1, 2, 3, 4].map((k) => a + 60 * k).filter((t) => t < end).map((t) => range(t, end));
    return edges.slice(0, -1).map((a, i) => ({
      n,
      part: {
        i, at: a, end: edges[i + 1], length: edges[i + 1] - a, op: i ? n.suggested.find((x) => x.at === a)?.op ?? null : null,
        all: at.length ? { op: 'scene', project: n.suggested[0]?.op?.project ?? null, action: 'divide', scene: n.id, at_s: at } : null,
        preview: i ? { id: `part:${n.id}:${a}`, status: 'not made', url: null, exp: null, ask: range(a, edges[i + 1]), later: later(a, edges[i + 1]) } : { ...n.preview, later: later(0, edges[1]) },
      },
    }));
  };
  for (const sec of film.root.children) {
    if (sec.children.length) { const nodes = sec.children.flatMap(cells); if (nodes.length) sections.push({ nodes, node: sec, path: !sec.options }); continue; }
    const c = cells(sec);
    if (!c.length) continue;
    if (sections.at(-1)?.loose) sections.at(-1).nodes.push(...c);
    else sections.push({ nodes: c, loose: true, path: !sec.options });
  }
  if (empty.length) sections.push({ nodes: empty, path: false, small: true });
  return sections;
}

function hang(key, scene, by, steps, live, x, y) {
  const P = PLANE;
  const top = y + P.h + P.named;
  const rows = steps.map((st, i) => ({ ...st, key: `${key}#${i}`, i, x: x + P.pair * 2, y: top + i * P.step, w: P.w - P.pair * 2, h: P.step }));
  return { key, scene, by, live, steps: rows, line: { x: x + P.pair / 2, y0: y + P.h + P.named - P.pair, y1: top + steps.length * P.step - P.step / 2 } };
}

export function bestCols(film, aspect, top = 0) {
  const longest = Math.max(1, ...sectionsOf(film).map((sec) => sec.nodes.length));
  let best = { cols: longest, k: 0 };
  for (let cols = 1; cols <= Math.min(longest, 64); cols++) {
    const l = planeLayout(film, { cols });
    const k = Math.min(aspect / l.width, 1 / (l.height + top));
    if (k > best.k) best = { cols, k };
  }
  return best.cols;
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
  let followed = [];
  const roster = new Map();
  let waiting = null;
  let jobs = null;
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
          for (const a of list(d.agents)) {
            if (!str(a?.lane)) continue;
            roster.set(a.lane, a);
            changed = true;
            if (here(a.lane)) agents.set(a.lane, { state: str(a.state), doing: str(a.doing), title: str(a.title) });
          }
          return { reread: false, changed };
        }
        case 'followed': {
          if (!Array.isArray(d.sessions)) return none;
          followed = d.sessions.filter(obj);
          return { reread: false, changed: true };
        }
        case 'waiting': { waiting = d; return { reread: false, changed: true }; }
        case 'jobs': { jobs = d; return { reread: false, changed: true }; }
        case 'event': return { reread: !!str(d.kind) && !WORK_ONLY.has(d.kind), changed: false };
        case 'resync': return { reread: true, changed: false };
        case 'hello': hellos += 1; return { reread: hellos > 1 && d.resumed !== true, changed: false };
        default: return none;
      }
    },
    calls: (lane) => calls.get(lane) ?? [],
    running: (lane) => running.get(lane) ?? [],
    agent: (lane) => agents.get(lane) ?? null,
    followed: () => followed,
    roster: () => roster,
    waiting: () => waiting,
    jobs: () => jobs,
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

export function shareSeconds(lengths) {
  const xs = lengths.map((t) => (Number.isFinite(t) && t > 0 ? t : 0));
  const total = Math.round(xs.reduce((a, b) => a + b, 0));
  const out = xs.map(Math.floor);
  let left = total - out.reduce((a, b) => a + b, 0);
  for (const i of xs.map((t, i) => i).sort((a, b) => (xs[b] - Math.floor(xs[b])) - (xs[a] - Math.floor(xs[a])))) { if (left <= 0) break; out[i] += 1; left -= 1; }
  return out;
}
export function lengthClock(t) {
  const s = Math.max(0, Math.round(Number.isFinite(t) ? t : 0));
  const h = Math.floor(s / 3600); const m = Math.floor((s % 3600) / 60); const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}
export function clock(s) {
  const tenths = Math.round((Number.isFinite(s) && s > 0 ? s : 0) * 10);
  const h = Math.floor(tenths / 36000);
  const m = Math.floor((tenths % 36000) / 600);
  const sec = `${String(Math.floor((tenths % 600) / 10)).padStart(2, '0')}.${tenths % 10}`;
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}
