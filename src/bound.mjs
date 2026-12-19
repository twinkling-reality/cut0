//   own      records of its project alone; another project's record and an id that does not exist
//            get the same answer (404, the same words, the same lookups)
//   lane     its lane's own records (a run's lane works in its project alone)
//   reach    the owner's defaults that reach its project: its identity, its outlet, and level records
//            placed where they reach it; any other is answered as one that does not exist
//   shared   a list or text that holds no work's records
//   session  the owner's board alone (its session, or a signed link for one item): no token is taken
//   tool, uri, mcp  as the tool, address or method it carries says
import { Refusal } from './refusal.mjs';
import { placementOf, reaches } from './levels.mjs';

export const BOUND = Object.freeze({
  tools: {
    find: 'own', brief: 'own', frame_lookup: 'own', preview: 'own', propose: 'own', propose_many: 'own', export_fcpxml: 'own', ingest: 'own',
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
    story: 'own', precedents: 'own', md: 'own',
    // The film's Final Cut projects and likely sections, and one scene laid out: by project.
    film: 'own', scene: 'own',
    compare: 'own', continuity: 'own', moments: 'own', resolve: 'own', references: 'own', critic: 'own', problems: 'own', faces: 'own', presence: 'own', assemble: 'own', explain: 'own', facts: 'own', speech: 'own', notes: 'own', footage: 'own', analyzers: 'own',
    coverage: 'own', copies: 'own', ledger: 'own', shots: 'own', 'export-checks': 'own', 'people-moments': 'own', 'speech-meta': 'own', flags: 'own', places: 'own', 'song-maps': 'own', 'edit-table': 'own', taste: 'own', history: 'own', acts: 'own', learning: 'own', readback: 'own', 'movie-compare': 'own', batches: 'own',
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
    'POST /api/tokens': 'refused', 'POST /api/tokens/revoke': 'refused', 'POST /api/tokens/keep': 'refused', 'GET /api/setup': 'refused', 'POST /api/setup': 'refused', 'POST /api/import/board': 'refused', 'POST /api/import/fcp': 'refused',
    'GET /api/import/fcp/watch': 'refused', 'POST /api/import/fcp/watch': 'refused', 'POST /api/backup': 'refused',
    'POST /api/session': 'session', 'GET /api/session/status': 'session', 'POST /api/session/passkey/begin': 'session', 'POST /api/session/passkey/finish': 'session', 'POST /api/session/logout': 'session',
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
    routes: ['POST /api/tokens', 'POST /api/tokens/revoke', 'POST /api/tokens/keep', 'POST /api/setup', 'POST /api/import/board', 'POST /api/import/fcp', 'POST /api/import/fcp/watch', 'POST /api/backup'],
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
const LEVEL_RECORD = /^(fact|override|arc|series|setup|payoff|reference|lift|conflict)$/;

export function boundGate(store) {
  const db = store.db;
  const get = (sql, ...a) => db.prepare(sql).get(...a);
  const refused = (field, what) => new Refusal({ field, fix: `a run's token works in its project alone, and ${what} is not open to it.` }, 403);
  // Whether an address of an own or reach kind is of the bound project, or reaches it. Another
  // project's and one that does not exist are both false, by the same lookups.
  function within(kind, uri, bound) {
    let m;
    if (['project', 'checks', 'levels', 'story', 'precedents', 'film', 'scene', 'compare', 'continuity', 'moments', 'resolve', 'references', 'critic', 'problems', 'faces', 'presence', 'assemble', 'explain', 'facts', 'speech', 'notes', 'footage', 'analyzers', 'coverage', 'copies', 'ledger', 'shots', 'export-checks', 'people-moments', 'speech-meta', 'flags', 'places', 'song-maps', 'edit-table', 'taste', 'history', 'acts', 'learning', 'readback', 'movie-compare', 'batches'].includes(kind)) return /^cut0:\/\/[a-z][a-z-]*\/([^/?]+)/.exec(uri)?.[1] === bound;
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
  return {
    tool(name, bound) {
      if (!bound) return;
      const how = BOUND.tools[name];
      if (!how || how === 'refused') throw refused('tool', `the tool ${name}`);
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
