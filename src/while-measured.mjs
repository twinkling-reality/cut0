// Answers that take long and hang on the whole log, asked for again and again by an open page while clips are read. Each
// measurement moves the log on, and so little in what such an answer says that it is not worked out anew for every one: it is kept
// for so many times as long as it took. Anything else that is new (a cut, a rule, a word of the owner, a followed file, a press on the page) counts at once.
const SHARE = 15;
const MOST_MS = 60000;
const LEAST_TOOK_MS = 60;
const MOST_KEPT = 60;
const LASTING = new Set(['explain', 'learned', 'taste', 'flags', 'findings', 'export-checks', 'film-cut/story', 'rules/waiting'].map((x) => `/api/board/${x}`));
// The whole history of one chat: every call it ever made is gone through for it, and a page asks for all chats at once.
const HISTORY = /^\/api\/board\/agents\/[^/]+$/;
// What is still looked for in the background comes with no entry in the log.
const unfinished = (x) => x?.looking === true || (x?.entries ?? []).some?.((e) => e?.agents?.measuring > 0);

// mark: (project) what else such an answer hangs on that the log does not have.
export function createWhileMeasured({ store, mark = () => '', now = () => performance.now() }) {
  const kept = new Map();
  let pressed = 0;
  const since = store.db.prepare(`SELECT EXISTS (SELECT 1 FROM events WHERE id = ?1 AND hash = ?2)
    AND NOT EXISTS (SELECT 1 FROM events WHERE id > ?1 AND kind NOT IN ('run', 'observation', 'asset-media', 'asset-hash')) AS same`);
  // make: works it out; its answer, or undefined where the address is none of its own. more: what else was asked for.
  const answer = async (path, query, make, more = '') => {
    const project = query.get('project');
    if (!HISTORY.test(path) && (!LASTING.has(path) || !project)) return make();
    const key = `${path}?${query} ${more}`;
    const head = store.head?.();
    const at = project ? mark(project) : '';
    const had = kept.get(key);
    if (had && head && had.at === at && now() - had.time < Math.min(MOST_MS, had.took * SHARE) && since.get(had.head.id, had.head.hash)?.same === 1) return had.answer;
    kept.delete(key);
    const was = pressed;
    const t0 = now();
    const said = await make();
    const took = now() - t0;
    if (said !== undefined && head && took >= LEAST_TOOK_MS && !unfinished(said) && pressed === was) {
      if (kept.size >= MOST_KEPT) kept.delete(kept.keys().next().value);
      kept.set(key, { answer: said, head, at, took, time: now() });
    }
    return said;
  };
  // He pressed something, which not all of these have in the log.
  return Object.assign(answer, { forget: () => { pressed += 1; kept.clear(); } });
}
