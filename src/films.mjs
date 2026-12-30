// Every film on this Mac in one read, for the cards under a film's name (board/films.js): what its newest version
// looks like, how long it is, how many chats work on it now, and whether something waits for the owner there.
//
//   GET /api/board/films   { films: [{ id, title, last_worked, holds, length_s, picture, working, waits }] }
//     holds     whether it has footage or a version
//     picture   { id, ask }: what POST /api/board/stills takes for the first picture of its newest version, or of
//               its newest footage while it has no version; null when there is none
//     length_s  the film's length as its own page says it
//     waits     whether his own page of it names something to answer or look at; not a rule an agent suggests,
//               on which nothing waits, nor a question that a newer version overtook
//
// The newest worked on first. What a card says is worked out by the page's own functions on the page's own reads,
// so that a card never says other than the film itself, and is kept until something is written to that film:
// one film's work never has the others read again.
import { beatsOf, filmLength, newestPicture, normalize, plansMade, postOf, storyParts, waitingParts } from './board/model.js';
import { waitingOf } from './board/next.js';

const FIRST_S = 2;

// reads: (project) => { story, asks, posts, keeps }, as the page gets them; runs(): what cut0's own runs wait for;
// listens(): the pages it may listen to once he says yes; version(): when the files it follows changed; working():
// Map of film to the chats that work on it now.
export function createFilms({ store, reads, runs = () => [], listens = () => [], version = () => 0, working = () => new Map() }) {
  const { db } = store;
  const q = {
    last: db.prepare("SELECT id FROM events WHERE project = ? AND class <> 'N' ORDER BY id DESC LIMIT 1"),
    footage: db.prepare('SELECT 1 FROM asset_paths WHERE project = ? AND reference = 0 LIMIT 1'),
    made: db.prepare('SELECT 1 FROM branches WHERE project = ? LIMIT 1'),
    clip: db.prepare("SELECT a.id FROM asset_paths p JOIN assets a ON a.id = p.asset WHERE p.project = ? AND p.reference = 0 AND a.type = 'video' ORDER BY p.event DESC LIMIT 1"),
  };
  const kept = new Map();

  // A film with footage and no version yet: the start of the clip that came last.
  function clipOf(project) {
    const id = q.clip.get(project)?.id;
    if (!id) return null;
    const long = store.getAsset(id).duration;
    return { id: `clip:${id}`, ask: { project, recipe: 'range', of: { asset: id, in: 0, out: long > 0 ? Math.min(FIRST_S, long) : FIRST_S } } };
  }
  const keyOf = (project) => `${q.last.get(project)?.id ?? 0} ${version()}`;
  function cardOf(project) {
    const key = keyOf(project);
    const had = kept.get(project);
    if (had?.key === key) return had.card;
    const holds = !!(q.made.get(project) ?? q.footage.get(project));
    const card = { holds, length_s: 0, picture: null, waits: 0 };
    if (holds) {
      const r = reads(project);
      const film = normalize(r.story);
      plansMade(film, r.asks);
      const parts = storyParts(film, beatsOf(film), (it) => !!it.preview?.id, waitingParts(film));
      const all = waitingOf({ film, parts, runs: [], posts: r.posts.map(postOf).filter(Boolean), keeps: r.keeps, read: r.story, asks: r.asks });
      Object.assign(card, { length_s: filmLength(film), picture: newestPicture(film), waits: all.filter((x) => !x.stale).length });
      card.picture ??= clipOf(project);
    }
    kept.set(project, { key, card });
    return card;
  }

  // The first time all of them are worked out, one after the other: what else is asked of cut0 comes in between.
  async function ready() {
    let before = false;
    for (const { id } of store.listProjects()) {
      if (kept.get(id)?.key === keyOf(id)) continue;
      if (before) await new Promise(setImmediate);
      before = true;
      cardOf(id);
    }
  }

  async function all() {
    await ready();
    const at = working();
    const asked = new Set([...runs(), ...listens()].map((x) => x.project));
    const films = store.listProjects().map(({ id, title, last_worked, time }) => {
      const { holds, length_s, picture, waits } = cardOf(id);
      return { id, title, last_worked: last_worked ?? time, holds, length_s, picture, working: at.get(id) ?? 0, waits: waits > 0 || asked.has(id) };
    });
    const gone = new Set(kept.keys());
    for (const f of films) gone.delete(f.id);
    for (const id of gone) kept.delete(id);
    return { films: films.sort((a, b) => String(b.last_worked ?? '').localeCompare(String(a.last_worked ?? ''))) };
  }

  // How many things wait for him in each film that has any: Map of film to a number, for an agent (setup/films-overview.mjs).
  async function waiting() {
    await ready();
    const n = new Map(store.listProjects().map(({ id }) => [id, cardOf(id).waits]));
    for (const { project } of [...runs(), ...listens()]) if (n.has(project)) n.set(project, n.get(project) + 1);
    return new Map([...n].filter(([, k]) => k > 0));
  }

  return { waiting, route: (p) => (p === '/api/board/films' ? all() : undefined) };
}
