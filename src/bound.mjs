// What a token that hears of some films alone may get from each way in: every tool, every HTTP route
// a token reaches, every MCP method and every kind of cut0:// address. Such a token is a run's, bound to
// one project, or a connected chat's (own-film.mjs says which films a call hears of). One table, read in
// one place (boundGate below) by the door, the daemon and the MCP server. Each entry is one of:
//   own      records of its project alone; another project's record and an id that does not exist
//            get the same answer (404, the same words, the same lookups)
//   lane     its lane's own records (a run's lane works in its project alone)
//   reach    the owner's defaults that reach its project: its identity, its outlet, and level records
//            placed where they reach it; any other is answered as one that does not exist
//   shared   a list or text that holds no work's records
//   refused  refused to a run's token; a chat's gets its own film's, as own
//   session  the owner's board alone (its session, or a signed link for one item): no token is taken
//   tool, uri, mcp  as the tool, address or method it carries says
// A way in that is not listed is refused to both (test/bound.test.mjs keeps the table whole). What a chat
// names of a film it does not hear of is nothing to it: the same answer, word for word, as for what does
// not exist (test/own-film-only.test.mjs asks every one of them).
import { Refusal, checkProjectId } from './refusal.mjs';
import { placementOf, precedentLevelOf, reaches } from './levels.mjs';
import { heard, hears, hide } from './own-film.mjs';

export const BOUND = Object.freeze({
  tools: {
    find: 'own', brief: 'own', frame_lookup: 'own', preview: 'own', lay_shots: 'own', loved_and_refused: 'own', look_at_happenings: 'own', propose: 'own', propose_many: 'own', export_fcpxml: 'own', ingest: 'own',
    board_inbox: 'lane', lane_resume: 'lane', lane_checkpoint: 'lane', board_post: 'own',
    read: 'uri', read_many: 'uri', relay: 'refused',
    // Asks to listen in its project, and looks up its own listens of that project alone.
    listen: 'own',
    film_parts: 'own',
    // What a connected chat's own program asks for by itself: cut0's own runs are given theirs.
    turn_news: 'refused', version_faults: 'refused', session_brief: 'refused',
    // Shows the person footage in a chat; a run has no chat of its own.
    show_footage: 'refused', open_shown: 'refused',
    // Pictures go to the chats the owner works in, not to a run, whatever model it is on.
    look_at_frames: 'refused',
    // Asks for the film file of its project, and how it stands.
    deliver: 'own',
  },
  resources: {
    projects: 'own', project: 'own', asset: 'own', range: 'own', observation: 'own', claim: 'own', post: 'own', run: 'own',
    export: 'own', decision: 'own', precedent: 'own', branch: 'own', step: 'own', guide: 'own', checks: 'own', levels: 'own',
    story: 'own', 'story-plan': 'own', stories: 'own', precedents: 'own', md: 'own',
    // The film's Final Cut projects and likely sections, and one scene laid out: by project.
    film: 'own', scene: 'own',
    // Version A/B diff, local craft continuity checks, ranked moments, timecode resolution, reference metrics, critic stage, opt-in local faces, beat-locked rough-cut assembly, glass-box explanation, unified range facts, speech search, open-until-answered notes, compound footage queries, analyzer provenance/comparison, and the editorial reads: by project.
    compare: 'own', continuity: 'own', moments: 'own', turns: 'own', seconds: 'own', pairs: 'own', links: 'own', resolve: 'own', references: 'own', critic: 'own', problems: 'own', faces: 'own', presence: 'own', assemble: 'own', explain: 'own', facts: 'own', speech: 'own', notes: 'own', footage: 'own', analyzers: 'own',
    coverage: 'own', copies: 'own', ledger: 'own', shots: 'own', 'export-checks': 'own', 'people-moments': 'own', 'speech-meta': 'own', fusion: 'own', flags: 'own', places: 'own', happenings: 'own', 'song-maps': 'own', song: 'own', 'edit-table': 'own', taste: 'own', history: 'own', acts: 'own', learning: 'own', readback: 'own', 'movie-compare': 'own', 'sent-films': 'own', 'sent-compare': 'own', 'so-far': 'own', repeats: 'own', 'film-shape': 'own', fits: 'own', batches: 'own',
    identities: 'reach', identity: 'reach', bible: 'reach', outlet: 'reach',
    fact: 'reach', override: 'reach', arc: 'reach', series: 'reach', setup: 'reach', payoff: 'reach', reference: 'reach', lift: 'reach', conflict: 'reach',
    // What an agent can ask, the same for every work.
    ask: 'shared',
    concept: 'shared', concepts: 'shared', skills: 'shared', skill: 'shared', glossary: 'shared',
    // How many ranges a proposal and an export carry: the same for every work.
    limits: 'shared',
    // The owner's words, topics and scenes of this work alone, plus shared glossary concepts.
    vocabulary: 'own',
    // The roster: names and counts, each role's recent titles of this work alone.
    roles: 'shared',
    // A role's history spans works.
    role: 'refused',
    // What the owner typed in followed chats: never to cut0's own runs or a cloud route.
    heard: 'refused',
  },
  routes: {
    'POST /api/tools/<tool>': 'tool', 'GET /api/read': 'uri', 'POST /mcp': 'mcp', 'GET /api/status': 'own',
    'POST /api/tokens': 'refused', 'POST /api/tokens/revoke': 'refused', 'POST /api/tokens/keep': 'refused', 'GET /api/setup': 'refused', 'POST /api/setup': 'refused', 'GET /api/films': 'refused', 'POST /api/films': 'refused', 'POST /api/import/board': 'refused', 'POST /api/import/fcp': 'refused',
    'GET /api/import/fcp/watch': 'refused', 'POST /api/import/fcp/watch': 'refused', 'POST /api/backup': 'refused',
    'POST /api/session': 'session', 'POST /api/session/ask': 'session', 'POST /api/session/ask/wait': 'session', 'GET /api/session/status': 'session', 'POST /api/session/passkey/begin': 'session', 'POST /api/session/passkey/finish': 'session', 'POST /api/session/logout': 'session',
    'GET /api/owner/*': 'session', 'POST /api/owner/*': 'session', 'GET /api/board/*': 'session', 'POST /api/board/*': 'session',
    'GET /media/*': 'session',
    // What a chat shows the person (chat-view.mjs): a ticket made for one showing, then a pass; no token is taken.
    'GET /chat/*': 'session', 'POST /chat/*': 'session',
    // The owner's own timelines as bases for an export: dropped on the board, or the folder cut0 watches.
    'GET /api/board/base': 'session', 'POST /api/board/base': 'session', 'GET /api/board/base/folder': 'session', 'POST /api/board/base/folder': 'session',
    // The listens waiting for the owner, and the owner's yes or no to one (listen.mjs).
    'GET /api/board/listens': 'session', 'POST /api/owner/listen/go': 'session', 'POST /api/owner/listen/stop': 'session',
    // Unattended batch morning digests, live SSE events, owner watermark, and zero-log local lyric alignment.
    'GET /api/board/batches': 'session', 'GET /api/board/batches/*': 'session', 'GET /api/board/events': 'session', 'POST /api/board/seen': 'session', 'POST /api/board/lyrics': 'session',
    // The board's own page and script: no records.
    'GET /': 'shared', 'GET /index.html': 'shared', 'GET /board.js': 'shared', 'GET /*': 'shared',
  },
  // Every tool and route that writes, for any token: a write by a lane given a scene or a thread
  // lands only inside its work (door.mjs LANDS, scene-work.mjs checkPlaces). Every other tool and
  // route of the agents' API reads. A preview is a write: it queues work.
  writes: {
    tools: ['propose', 'propose_many', 'board_post', 'lane_checkpoint', 'ingest', 'export_fcpxml', 'relay', 'preview', 'listen', 'film_parts', 'show_footage', 'deliver'],
    routes: ['POST /api/tokens', 'POST /api/tokens/revoke', 'POST /api/tokens/keep', 'POST /api/setup', 'POST /api/films', 'POST /api/import/board', 'POST /api/import/fcp', 'POST /api/import/fcp/watch', 'POST /api/backup'],
  },
  mcp: {
    initialize: 'shared', 'server/discover': 'shared', ping: 'shared', 'tools/list': 'shared', 'resources/templates/list': 'shared',
    'tools/call': 'tool', 'resources/read': 'uri', 'resources/list': 'own',
  },
});

// The kind of a cut0:// address: its first segment, "glossary" for the glossary.
export function kindOf(uri) {
  if (uri === 'cut0://md/glossary') return 'glossary';
  return /^cut0:\/\/([a-z][a-z-]*)(?:\/|$)/.exec(uri ?? '')?.[1] ?? null;
}
// An HTTP route as the table names it.
export const routeOf = (method, p) => `${method} ${/^\/api\/tools\/[a-z_]+$/.test(p) ? '/api/tools/<tool>' : p}`;

const RECORD_TABLES = { claim: 'claims', observation: 'observations', post: 'posts', run: 'runs', export: 'exports', decision: 'decisions', precedent: 'precedents', branch: 'branches', step: 'steps', guide: 'guides' };
// The kinds whose address begins with the project it is of.
const BY_PROJECT = new Set(['project', 'checks', 'levels', 'story', 'story-plan', 'stories', 'precedents', 'md', 'heard', 'film', 'scene', 'compare', 'continuity', 'moments', 'turns', 'seconds', 'pairs', 'links', 'resolve',
  'references', 'critic', 'problems', 'faces', 'presence', 'assemble', 'explain', 'facts', 'speech', 'notes', 'footage', 'analyzers', 'coverage', 'copies',
  'ledger', 'shots', 'export-checks', 'people-moments', 'speech-meta', 'fusion', 'flags', 'places', 'happenings', 'song-maps', 'song', 'edit-table', 'taste', 'history', 'acts', 'learning',
  'readback', 'movie-compare', 'sent-films', 'sent-compare', 'so-far', 'repeats', 'film-shape', 'fits', 'batches']);
const LEVEL_RECORD = /^(fact|override|arc|series|setup|payoff|reference|lift|conflict)$/;

// The refusal of a project that is not there: the one the store gives (store.mjs needProject), naming the
// films that are heard of.
const isProjectId = (id) => { try { return checkProjectId(id) === id; } catch { return false; } };
const noFilm = (id) => new Refusal({ field: 'project', fix: `project "${id}" does not exist. Projects: ${heard().join(', ')}.` }, 404);

export function boundGate(store, { previewOf = () => null } = {}) {
  const db = store.db;
  const get = (sql, ...a) => db.prepare(sql).get(...a);
  const refused = (field, what) => new Refusal({ field, fix: `a run's token works in its project alone, and ${what} is not open to it.` }, 403);
  // Whether an address of an own or reach kind is of the bound project, or reaches it. Another
  // project's and one that does not exist are both false, by the same lookups.
  function within(kind, uri, bound) {
    let m;
    if (BY_PROJECT.has(kind) && kind !== 'md' && kind !== 'heard') return /^cut0:\/\/[a-z][a-z-]*\/([^/?]+)/.exec(uri)?.[1] === bound;
    if (kind === 'md') return /^cut0:\/\/md\/([^/]+)\/[a-z]+$/.exec(uri)?.[1] === bound;
    if (kind === 'asset' || kind === 'range') return !!(m = /^cut0:\/\/(?:asset|range)\/(a[0-9a-f]{16})(?:\/|$)/.exec(uri)) && store.assetPaths(m[1], bound).length > 0;
    if (RECORD_TABLES[kind]) return !!(m = /^cut0:\/\/[a-z]+\/([a-z]+\d+)$/.exec(uri)) && get(`SELECT project FROM ${RECORD_TABLES[kind]} WHERE id = ?`, m[1])?.project === bound;
    const at = placementOf(db, bound) ?? {};
    if (kind === 'identity' || kind === 'bible') return /^cut0:\/\/[a-z]+\/([a-z0-9-]{1,64})$/.exec(uri)?.[1] === at.identity && !!at.identity;
    if (kind === 'outlet') return /^cut0:\/\/outlet\/([a-z0-9-]{1,64})$/.exec(uri)?.[1] === at.outlet && !!at.outlet;
    if (LEVEL_RECORD.test(kind)) {
      if (kind === 'fact' && (m = /^cut0:\/\/fact\/(rf\d+)$/.exec(uri))) {
        return get('SELECT project FROM range_facts WHERE id = ?', m[1])?.project === bound;
      }
      const row = (m = /^cut0:\/\/[a-z]+\/([a-z]\d+)$/.exec(uri)) ? get('SELECT project, identity, outlet, level FROM level_records WHERE id = ?', m[1]) : null;
      return !!row && (row.project === bound || reaches(db, bound, { ...row, level: row.level ?? (row.project ? 'work' : row.outlet ? 'outlet' : row.identity ? 'identity' : 'person') }));
    }
    return false;
  }
  // Whether an id is of a film this call does not hear of: the film its event names, unless it is a rule or
  // a record the owner placed above its film, where it reaches one that is heard of.
  const eventAt = db.prepare('SELECT project, ref FROM events WHERE id = ?');
  const leftWith = db.prepare('SELECT 1 FROM main.clips_out WHERE project = ? AND asset = ?');
  const reached = (lv) => heard().some((film) => reaches(db, film, lv));
  function elsewhere(id) {
    if (!heard()) return false;
    // A clip that left a film that is heard of, with its folder, is told as that (door.mjs stillIn).
    if (/^a[0-9a-f]{16}$/.test(id)) return !heard().some((film) => store.inProject(film, id) || leftWith.get(film, id)) && !!store.getAsset(id);
    if (/^v[0-9a-f]{16}$/.test(id)) { const film = previewOf(id); return !!film && !hears(film); }
    const ev = eventAt.get(Number(/\d+$/.exec(id)[0]));
    if (/^sc\d+$/.test(id)) return !!ev && !hears(ev.project) && !!get('SELECT 1 FROM scenes WHERE id = ? OR id GLOB ?', id, `${id}-*`);
    if (!ev || ev.ref !== id) return false;
    const lv = get('SELECT project, identity, outlet, level FROM level_records WHERE id = ?', id);
    if (lv) return !(lv.project && hears(lv.project)) && !reached({ ...lv, level: lv.level ?? (lv.project ? 'work' : lv.outlet ? 'outlet' : lv.identity ? 'identity' : 'person') });
    if (hears(ev.project)) return false;
    const check = get('SELECT project, identity, outlet, level FROM checks WHERE id = ?', id);
    return !reached(check ?? { project: ev.project, ...precedentLevelOf(db, id) });
  }
  // The films a call names, each at any depth of what it was sent: one that is not heard of does not exist.
  function films(v, depth = 0) {
    if (!v || typeof v !== 'object' || depth > 32) return;
    for (const [k, x] of Object.entries(v)) {
      if (k === 'project' && isProjectId(x) && !hears(x)) throw noFilm(x);
      films(x, depth + 1);
    }
  }
  return {
    elsewhere,
    // What a call was sent, as one that hears of some films alone may ask it: { args, swapped } (own-film.mjs
    // hide). Names no film but those it hears of, or is refused as if there were none.
    asked(args) {
      if (!heard()) return { args, swapped: null };
      films(args);
      return hide(args, elsewhere);
    },
    // A tool: refused to a run's token when the table says so, and to it and a chat's when the table does not name it.
    tool(name, bound) {
      const how = BOUND.tools[name];
      if (!how && heard()) throw refused('tool', `the tool ${name}`);
      if (bound && how === 'refused') throw refused('tool', `the tool ${name}`);
    },
    // The film an address is answered for, of those this call hears of, or null for a list or a record of
    // none. One of a film it does not hear of was made the address of nothing before this (asked).
    film(uri) {
      if (!heard()) return null;
      const kind = kindOf(uri);
      if (!kind || !BOUND.resources[kind]) throw refused('uri', uri);
      const first = /^cut0:\/\/[a-z-]+\/([^/?]+)/.exec(uri)?.[1] ?? null;
      if (first === null) return null;
      if (BY_PROJECT.has(kind) && uri !== 'cut0://md/glossary') {
        let film = first;
        try { film = decodeURIComponent(first); } catch { /* looked up as it stands */ }
        if (isProjectId(film) && !hears(film)) throw noFilm(film);
        return film;
      }
      if (kind === 'asset' || kind === 'range') return heard().find((film) => store.inProject(film, first)) ?? null;
      if (['identity', 'bible', 'outlet'].includes(kind) && !heard().some((film) => placementOf(db, film)?.[kind === 'outlet' ? 'outlet' : 'identity'] === first)) throw new Refusal({ field: 'uri', fix: `no ${kind === 'outlet' ? 'outlet' : 'identity'} ${first}.` }, 404);
      return RECORD_TABLES[kind] ? get(`SELECT project FROM ${RECORD_TABLES[kind]} WHERE id = ?`, first)?.project ?? null : null;
    },
    // An address: refused (403) when the table says so; another project's record, or one that does
    // not reach it, answered as one that does not exist (404). Lists (projects, identities, roles) are
    // filtered where they are made.
    uri(uri, bound) {
      if (!bound) return;
      const kind = kindOf(uri);
      const how = kind ? BOUND.resources[kind] : null;
      if (how === 'refused') throw refused('uri', uri);
      const list = ['projects', 'identities', 'vocabulary'].includes(kind) && uri === `cut0://${kind}`;
      if (!how || (!list && ['own', 'reach'].includes(how) && !within(kind, uri, bound))) {
        // One record is answered as the door answers one it keeps back, so that the two are not told apart.
        const one = (RECORD_TABLES[kind] || LEVEL_RECORD.test(kind)) && /^cut0:\/\/[a-z]+\/([a-z]{1,2}\d+)$/.exec(uri);
        throw new Refusal({ field: 'uri', fix: one ? `no ${kind} ${one[1]}.` : `no ${uri} in project ${bound}.` }, 404);
      }
    },
    route(method, p, bound) {
      if (!bound) return;
      const how = BOUND.routes[routeOf(method, p)];
      if (!how || !['tool', 'uri', 'mcp', 'own'].includes(how)) throw refused('token', `${method} ${p}`);
    },
    mcp(method, bound) {
      return !bound || !!BOUND.mcp[method];
    },
  };
}
