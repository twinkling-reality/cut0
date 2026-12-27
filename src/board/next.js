// What waits for the owner, as one list in one order. The film's corner names the first of it, a part with several reads the first of its
// own, and the panel of the one button lists the same. Facts only, from the reads the board has already: a thing
// with no asker or no time on record is left out, never guessed.
//
//   question   a decision an agent asked (story.mjs), open, or a ruling an agent passed on from his chat
//   hold       a version that is held on a question or on him (story.mjs held)
//   plan       a run of cut0's that ended its turn on a plan (runner.mjs needs "plan")
//   pick       a run of cut0's whose versions wait to be picked (story.mjs, a choice of kind run)
//   change     a change to the film's parts an agent proposes (story.mjs proposals)
//   post       a decision on the board (posts.mjs), open, or an answer an agent passed on
//   listen     a page cut0 may listen to once he says yes (listen.mjs)
//   kept       the newest version of a part lost a shot he keeps, or cut it short (/api/board/keeps)
//   lock       the newest version of a part changes one he locked (the same read)
//   rule       a rule an agent suggests (/api/board/rules/waiting): read and answered in Techniques,
//              never on the film, and always last, since nothing waits on it
//
// Nothing here draws or sends.
import { currentOf } from './model.js';
import { askFor, brokeWords } from './kept.js';
import { calledBy } from './chat-words.js';

// The name in the corner, at most this many letters, cut after a whole word.
export const NAME_MOST = 22;
// The run's agent when its read names none.
const CUT0 = 'cut0';
// What he does with each, as the corner says it; a thing an agent passed on from his chat is CONFIRM.
const ACT = { question: 'answer', hold: 'answer', plan: 'look', pick: 'look', change: 'look', post: 'answer', listen: 'answer', kept: 'look', lock: 'look', rule: 'look' };
const ACT_WORDS = { answer: 'Answer', look: 'Look at', confirm: 'Confirm' };
// What has stopped until he answers: a run at its plan or its pick has ended its turn, and a held
// version cannot go on. Nothing on record says so of the rest.
const STOPPED = new Set(['hold', 'plan', 'pick']);

// Nobody asked these, so they come after everything somebody did: what a version broke of his, then a
// suggested rule.
const RANK = { kept: 1, lock: 1, rule: 2 };
const rankOf = (x) => RANK[x.kind] ?? 0;

const ms = (t) => { const n = typeof t === 'string' ? Date.parse(t) : NaN; return Number.isFinite(n) ? n : null; };
const before = (a, b) => ms(a) != null && ms(b) != null && ms(a) < ms(b);

// The part of the line a scene is, or is inside; null when it is on none of them.
export function partOf(film, parts, id) {
  const ids = new Set(parts.map((p) => p.id));
  for (let i = 0; id && i < 50; i++) { if (ids.has(id)) return id; id = film?.byId?.get(id)?.parent ?? null; }
  return null;
}
// The scene a post is about: the one it names; else the one its section names; else the part its time
// in the film falls in; null when it names none (it is about the film).
export function sceneOfPost(film, parts, post) {
  if (post.scene && film?.byId?.has(post.scene) && post.scene !== film.root.id) return post.scene;
  const said = post.section?.toLowerCase();
  if (said) for (const n of film?.byId?.values() ?? []) if (n.depth > 0 && n.name.toLowerCase() === said) return n.id;
  const t = post.film_t;
  return t == null ? null : parts.find((p) => t >= p.node.in && t < p.node.out)?.id ?? null;
}

const list = (x) => (Array.isArray(x) ? x : []);
// The line of what a version broke (kept.js) goes by its file. A version he picked and whose file
// changed since plays in the film as he picked it (the part's `plays`), so under that one the film's own
// word decides (/api/board/keeps: in_film): a shot the film still plays is not called gone, nor one cut0
// cannot tell of.
export function asTheFilmPlays(film, read, keeps) {
  const lost = new Set([...list(keeps?.kept_shots), ...list(keeps?.locked_parts)].filter((k) => k.in_film === false).map((k) => k.id));
  const walk = (n) => {
    const b = n?.plays?.changed_since?.plays === 'as picked' ? n.plays.version?.branch : null;
    const v = b && film.byId.get(n.id)?.versions.find((x) => x.branch === b);
    const k = v?.broke && list(n.choices).flatMap((c) => list(c.options)).find((o) => o.branch === b)?.keeps;
    if (k) v.broke = brokeWords({ broken: list(k.broken).filter((x) => lost.has(x?.check)), locked: list(k.locked).filter((x) => lost.has(x?.check)) }, b);
    for (const c of list(n?.children)) walk(c);
  };
  walk(read?.film);
}

// What the newest versions broke of what he keeps and locked, one entry a version, its kept shots before
// its lock: which versions, as the engine says it (/api/board/keeps: broken_in, changed_in), and how,
// from the version in the film's read (its `keeps`). Left out: a shot he asked back that is still open,
// and the lock of that version with it, since an agent is to make the next one; the version a part is
// locked as; and a version of his own, or one he chose or gave a verdict on already.
export function brokenBy({ film, keeps = null, read = null, asks = [] }) {
  const how = new Map();
  const walk = (n) => { for (const c of list(n?.choices)) for (const o of list(c?.options)) if (o?.keeps) how.set(o.branch ?? o.id, o.keeps); for (const c of list(n?.children)) walk(c); };
  if (list(keeps?.kept_shots).length || list(keeps?.locked_parts).length) walk(read?.film); else return [];
  const out = [];
  const seen = new Set();
  for (const n of film.byId.values()) {
    const scene = n.id === film.root.id ? null : n.id;
    for (const v of n.versions) {
      const b = v.branch;
      if (!/^b\d+$/.test(b ?? '') || seen.has(b) || v.state === 'superseded' || v.owner || v.status === 'picked' || v.verdict?.by === 'you') continue;
      seen.add(b);
      const entry = (kind, id) => list(how.get(b)?.[kind]).find((x) => x?.check === id) ?? {};
      const lost = list(keeps.kept_shots).filter((k) => list(k.broken_in).includes(b));
      const asked = new Set(lost.filter((k) => askFor(asks, { clip: k.clip, source_in_s: k.in_s, source_out_s: k.out_s }, scene)));
      const kept = lost.filter((k) => !asked.has(k)).map((k) => ({ clip: k.clip, in_s: k.in_s, out_s: k.out_s, ...entry('broken', k.id), id: k.id, what: k.what, text: k.text, film: k.in_film ?? null }));
      const locks = list(keeps.locked_parts).filter((l) => list(l.changed_in).includes(b) && l.version !== b).map((l) => ({ ...entry('locked', l.id), id: l.id, scene: l.scene, as: l.version_label, text: l.text, film: l.in_film ?? null }));
      const one = { branch: b, scene, who: v.writer, time: v.time };
      if (kept.length) out.push({ kind: 'kept', ...one, items: kept, locks });
      else if (locks.length && !asked.size) out.push({ kind: 'lock', ...one, items: locks, locks });
    }
  }
  return out;
}

// Everything that waits, in order: what an agent has stopped for first, then the oldest, then what a
// version broke, then a suggested rule. Each:
//   key, kind, act   what it is, and what he does with it
//   part, scene      the part on the line it is read at (null: the film's own words), the scene it names
//   place            the name of that place, whole (a suggested rule has none: it says what it is)
//   version          the version it is about, when it is read at one (a held version, or one that broke
//                    something of his), by its branch
//   who, time        who asks (or passed on his words) and when; of a version that broke something, who
//                    made it, where the read says, and when
//   stopped          whether it cannot go on until he answers
//   stale            asked before the version in the film at that place was made, or about a version since replaced, or two
//                    cuts ago or more (`cuts`, when each was sent: one asked while a cut was made is still open when that
//                    one goes out): the agents went on without him, so it is read where it stands and offered nowhere
//   of               the thing itself, as the board's model gives it
export function waitingOf({ film, parts = [], runs = [], posts = [], listens = [], keeps = null, read = null, asks = [], rule = null, title = null, cuts = [] } = {}) {
  if (!film?.root) return [];
  const out = [];
  const add = (kind, id, of, { scene = null, who, time, version = null, stale = false, act = ACT[kind] }) => {
    if (!who || ms(time) == null) return;
    const part = scene ? partOf(film, parts, scene) : null;
    const place = film.byId.get(part ?? scene)?.name ?? title ?? film.root.name;
    out.push({ key: `${kind}:${id}`, kind, act, part, scene, place, version, who, time, stopped: STOPPED.has(kind), stale, of });
  };
  // The version in the film at a scene, or at the part it is in, when one is built and its time is known.
  const inFilmAt = (scene) => { for (const id of [scene, partOf(film, parts, scene)]) { const v = id && film.byId.has(id) ? currentOf(film.byId.get(id)) : null; if (v && !v.now && v.state !== 'not built' && v.time) return v; } return null; };
  const replaced = (branch) => !!branch && [...film.byId.values()].some((n) => n.versions.some((v) => v.branch === branch && v.state === 'superseded'));
  const overtaken = (scene, time, about = null) => replaced(about) || (!!scene && before(time, inFilmAt(scene)?.time));

  const choice = (c, scene) => {
    const passed = c.status === 'relayed' ? c.relayed : null;
    if (c.kind === 'run') { if (c.status === 'open') add('pick', c.run, c, { scene, who: c.asker === 'You' ? CUT0 : c.asker, time: c.time }); return; }
    if (c.kind !== 'decision' || !c.question || c.versions.length < 2 || c.asker === 'You') return;
    if (c.status === 'open') add('question', c.id, c, { scene, who: c.asker, time: c.time, stale: overtaken(scene, c.time, c.about) });
    else if (passed) add('question', c.id, c, { scene, who: passed.by, time: passed.time, act: 'confirm' });
  };
  const held = new Set();
  for (const n of film.byId.values()) {
    const scene = n.id === film.root.id ? null : n.id;
    for (const c of n.choices) choice(c, scene);
    for (const v of n.versions) {
      if (!v.waits || v.state === 'superseded' || !/^b\d+$/.test(v.branch ?? '') || held.has(v.branch)) continue;
      held.add(v.branch);
      // One he holds himself waits for nobody's answer.
      add('hold', v.branch, v, { scene, who: v.waitsBy === 'You' ? null : v.waitsBy, time: v.waitsTime, version: v.branch });
    }
  }
  for (const c of film.unplaced ?? []) choice(c, null);
  for (const r of runs) if (r?.needs === 'plan' && typeof r.run === 'string') add('plan', r.run, r, { scene: r.scene ?? null, who: calledBy(r.by?.name ?? r.agent?.name, r.by?.lane) ?? CUT0, time: r.time });
  for (const p of film.proposals ?? []) add('change', p.id, p, { scene: [p.at, ...(p.scenes ?? [])].find((id) => film.byId.has(id) && id !== film.root.id) ?? null, who: p.by === 'You' ? null : p.by, time: p.time });
  for (const p of posts) {
    if (!p.asks || p.replaced || p.status === 'answered') continue;
    const scene = sceneOfPost(film, parts, p);
    if (p.status === 'relayed' && p.relayed) add('post', p.id, p, { scene, who: p.relayed.by, time: p.relayed.time, act: 'confirm' });
    else add('post', p.id, p, { scene, who: p.by, time: p.time, stale: overtaken(scene, p.time) });
  }
  for (const l of listens) if (typeof l?.id === 'string') add('listen', l.id, l, { who: calledBy(l.by?.name, l.by?.lane) ?? (l.by?.lane ? 'An agent' : null), time: l.time });
  for (const x of brokenBy({ film, keeps, read, asks })) {
    if (ms(x.time) == null) continue;
    const part = x.scene ? partOf(film, parts, x.scene) : null;
    out.push({ key: `${x.kind}:${x.branch}:${x.items.map((i) => i.id).join(',')}`, kind: x.kind, act: ACT[x.kind], part, scene: x.scene, place: film.byId.get(part ?? x.scene)?.name ?? title ?? film.root.name, version: x.branch, who: x.who, time: x.time, stopped: false, stale: false, of: x });
  }
  // The read gives the first suggestion and since when; who made it only where it says so.
  if (typeof rule?.next?.id === 'string' && rule.next.text && ms(rule.since) != null) out.push({ key: `rule:${rule.next.id}`, kind: 'rule', act: ACT.rule, part: null, scene: null, place: 'A suggested rule', version: null, who: calledBy(rule.next.by?.name ?? rule.next.by) ?? null, time: rule.since, stopped: false, stale: false, of: rule.next });
  const past = list(cuts).filter((t) => ms(t) != null).sort((a, b) => ms(a) - ms(b)).at(-2);
  for (const x of out) if (x.kind !== 'rule' && before(x.time, past)) x.stale = true;
  return out.sort((a, b) => rankOf(a) - rankOf(b) || b.stopped - a.stopped || ms(a.time) - ms(b.time) || a.key.localeCompare(b.key, 'en', { numeric: true }));
}

// The one the corner names: the first in order that is offered, not in his hand, and not passed by
// in this walk; when he has passed them all, the first again. Null when nothing else waits.
export function nextOf(list, { inHand = null, passed = new Set() } = {}) {
  const rest = list.filter((x) => !x.stale && x.key !== inHand);
  return rest.find((x) => !passed.has(x.key)) ?? rest[0] ?? null;
}

// The corner's words: the act and the place, a name over 22 letters cut after a whole word.
export function nextLabel(x) {
  const name = String(x.kind === 'rule' ? 'a suggested rule' : x.place ?? '').trim();
  let cut = name;
  if (name.length > NAME_MOST) {
    const at = name.lastIndexOf(' ', NAME_MOST);
    cut = `${name.slice(0, at > 0 ? at : NAME_MOST).replace(/[\s,;:.-]+$/, '')}…`;
  }
  return `${ACT_WORDS[x.act]} ${cut}`.trim();
}
