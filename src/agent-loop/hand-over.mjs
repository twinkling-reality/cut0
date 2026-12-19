// The one line a chat gives the person it works for when it has made something they can look at: what it
// is and the address that opens cut0 on it (links.mjs). cut0 writes it as the chat's turn ends, so that
// nobody has to know of the board, or remember to look at it.
//
// Once for each thing, one address a turn: what was handed over is kept (told.mjs shown) with its state,
import { FILM } from '../scenes.mjs';
import { MOST_LINKED, linkTo } from '../links.mjs';
import { MOST_TITLE, listed, safeWords } from './words.mjs';

const WORDS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
const count = (n) => WORDS[n] ?? String(n);
const first = (t) => t[0].toUpperCase() + t.slice(1);
const NOT_YET = new Set(['building', 'not built', 'superseded']);

export function createHandOver({ store, told, origin, carries = () => false }) {
  const { plain, quoted } = safeWords(carries);
  const db = store.db;
  const q = {
    branches: db.prepare('SELECT id, event FROM branches WHERE project = ? AND author = ? AND event > ? ORDER BY event DESC LIMIT 200'),
    decisions: db.prepare('SELECT id, event, scene FROM decisions WHERE project = ? AND author = ? AND event > ? AND superseded_by IS NULL ORDER BY event DESC LIMIT 50'),
    posts: db.prepare("SELECT id, event FROM posts WHERE project = ? AND lane = ? AND event > ? AND kind = 'decision' AND superseded_by IS NULL ORDER BY event DESC LIMIT 50"),
    held: db.prepare('SELECT branch, held_time FROM branch_states WHERE project = ? AND held IS NOT NULL AND held_by = ?'),
    at: db.prepare('SELECT time FROM events WHERE id = ?'),
    scene: db.prepare('SELECT name, author FROM scenes WHERE project = ? AND id = ?'),
  };
  function partName(project, scene) {
    if (!scene || scene === FILM) return 'the film';
    const s = q.scene.get(project, scene);
    const name = s ? plain(s.name) : '';
    if (!name || name.startsWith('[')) return 'a part';
    return s.author === 'owner' && [...name].length <= MOST_TITLE ? name : quoted(s.name, MOST_TITLE);
  }

  // What there is to look at that this chat has not handed over: [{ ref, kind, scene, state, event }],
  // the oldest first. files: the versions its files made, [{ branch, state }], which are in nobody's name.
  function fresh({ project, lane, since: began, files = [] }) {
    const since = Math.max(began, told.shownFrom());
    const states = new Map(files.map((v) => [v.branch, v.state]));
    const rows = q.branches.all(project, lane, since);
    for (const v of files) if (!rows.some((r) => r.id === v.branch)) rows.push({ id: v.branch, event: v.state });
    const made = rows.map((r) => ({ ...r, b: store.getBranch(r.id) })).filter(({ b }) => b && b.project === project && !NOT_YET.has(b.state));
    const before = new Set(made.map(({ b }) => b.parent).filter(Boolean));
    const out = [];
    const add = (x) => { if (!told.shownOnce(lane, x.ref, x.state)) out.push(x); };
    for (const { id, event, b } of made) if (!b.held && !before.has(id)) add({ ref: id, kind: 'version', scene: b.scene, state: states.get(id) ?? 0, event });
    for (const d of q.decisions.all(project, lane, since)) if (store.getDecision(d.id)?.status === 'open') add({ ref: d.id, kind: 'question', scene: d.scene, state: 0, event: d.event });
    for (const p of q.posts.all(project, lane, since)) if (store.getPost(p.id)?.status === 'open') add({ ref: p.id, kind: 'question', scene: null, state: 0, event: p.event });
    const from = q.at.get(since)?.time ?? '';
    for (const h of q.held.all(project, lane)) {
      if ((h.held_time ?? '') <= from) continue;
      const b = store.getBranch(h.branch);
      // Another question on the same version is another thing.
      if (b && b.state !== 'superseded') add({ ref: b.id, kind: 'question', scene: b.scene, state: Date.parse(h.held_time) || 0, event: 0 });
    }
    return out.sort((a, b) => a.event - b.event).slice(-MOST_LINKED);
  }

  // "Three versions of Opening are ready to compare", "Two versions of Opening and one of Market are ready
  function sentence(project, things) {
    const parts = new Map();
    for (const x of things) if (x.kind === 'version') parts.set(x.scene, (parts.get(x.scene) ?? 0) + 1);
    const asks = things.filter((x) => x.kind === 'question').length;
    const total = things.length - asks;
    const said = [];
    if (parts.size) {
      const of = [...parts].map(([scene, n], i) => `${count(n)}${i ? '' : ` version${n === 1 ? '' : 's'}`} of ${partName(project, scene)}`);
      const one = total === 1 && `a new version of ${partName(project, [...parts.keys()][0])}`;
      said.push(`${one || listed(of.length > 4 ? [...of.slice(0, 3), `${count(of.length - 3)} more parts`] : of)} ${total === 1 ? 'is ready to look at' : parts.size === 1 ? 'are ready to compare' : 'are ready to look at'}`);
    }
    if (asks) said.push(`${count(asks)} question${asks === 1 ? ' needs' : 's need'} your answer`);
    return first(said.join(', and '));
  }
  function give(project, things) {
    // In the order the words name them: what there is to look at, then what is asked.
    const url = linkTo(origin, [...things.filter((x) => x.kind === 'version'), ...things.filter((x) => x.kind !== 'version')].map((x) => x.ref));
    return { line: `${sentence(project, things)}: ${url}`, url };
  }
  // Of a turn's things those that still stand: not what its maker replaced since, or made another from.
  function standing(things) {
    const of = new Map(things.filter((x) => x.kind === 'version').map((x) => [x.ref, store.getBranch(x.ref)]));
    const before = new Set([...of.values()].map((b) => b?.parent).filter(Boolean));
    return things.filter((x) => !of.has(x.ref) || (!before.has(x.ref) && !NOT_YET.has(of.get(x.ref)?.state))).slice(-MOST_LINKED);
  }

  return { fresh, give, standing };
}
