// The door: everything an agent can do, the same over MCP, the HTTP API and the CLI. The lane comes
// from the caller's token, never from the request body. Every result passes an output filter:
// class N (file paths, proxies, posters) never appears in anything an agent receives, a field that
// would carry one is replaced with "[withheld: path]", class P (transcript lines) goes out only when
// the owner has shared speech for that project, and nothing derived from held media goes out at all.
// What agents write is refused by its shape when it looks like a path or a media file name; it is
// never compared with the real names, so a refusal says nothing about what exists.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { Refusal, checkLane, checkProjectId, isStr, unknownFields } from './refusal.mjs';
import { validatePost } from './posts.mjs';
import { agentActor, DAEMON } from './store.mjs';
import { contentId, inspect, withHold, inside, VIDEO_EXT, STILL_EXT, AUDIO_EXT } from './media.mjs';
import { mediaType, resolveAsset } from './ingest.mjs';
import { agentMayRead } from './scan-rules.mjs';
import { underHold, recordUnderHold, mutedBy, heardHeld, placementHeld } from './holds.mjs';
import { parseSubject, checkHold, checkRanges, mergeHolds, readTime, round6, gridOf, ASSET_ID, isSceneClaim } from './records.mjs';
import { PRIVATE } from './graph.mjs';
import { buildFcpxml } from './fcpxml.mjs';
import { MOST_EDITS, MOST_RANGES, unknownEditFields } from './fcp/export.mjs';
import { onThread } from './fcp/export-job.mjs';
import { createBases, NO_BASE_LINE, STALE_LINE } from './fcp/bases.mjs';
import { seconds, readTv } from './time.mjs';
import { createGraphDoor, GRAPH_TYPES, RECORD_LISTS, LEVEL_LISTS, LEVEL_PROJECT_LISTS } from './door-graph.mjs';
import { withEvents, LANE_BYTES } from './activity.mjs';
import { workFor, giveWork, scopeOf, writeScopeOf, scenesOfWork, checkPlaces } from './scene-work.mjs';
import { argsForLog } from './frame-lookup.mjs';
import { listenArgsForLog } from './listen.mjs';
import { createChecks } from './learning.mjs';
import { checkRole, checkTitle } from './roles.mjs';
import { treesOf } from './trees.mjs';
import { createRulings, ASK_AFTER } from './rulings.mjs';
import { placementOf } from './levels.mjs';
import { BOUND, boundGate } from './bound.mjs';
import { FILM } from './scenes.mjs';
import { planFilmParts, planFilmPatch } from './scene-plan.mjs';

export const SCOPES = ['read', 'propose', 'post', 'ingest', 'export', 'relay', 'tokens'];
export const LANE_SCOPES = ['read', 'propose', 'post', 'export'];
// Ingest reads a folder on the Mac: the lead's, not a lane's.
export const LEAD_SCOPES = [...LANE_SCOPES, 'ingest', 'relay', 'tokens'];
// Anything shaped like an absolute path on this Mac, even cut short, counts as class N.
const LOCAL_PATH = /(^|[^\w.])\/(Users|Volumes|private|var|tmp|home|Library|System)\//;
const LOCAL_PATH_ALL = /(^|[^\w.])\/(?:Users|Volumes|private|var|tmp|home|Library|System)\/\S*/g;
// The mints in an hour of a minting tree (trees.mjs) by lanes other than the lead: its live lanes
// (LANES_LIVE) replaced three times.
export const MINTS_PER_HOUR = 60;
// The live lanes a lane other than the lead may hold: those it minted and those they minted in
// turn. 20 is as many subagents as one Claude Code session runs at once by default.
export const LANES_LIVE = 20;
export const DEFAULT_BUDGET = { posts_per_hour: 120, claims_per_hour: 20000, calls_per_minute: 600, activity_bytes: LANE_BYTES };
// A budget as numbers: a count given as a whole number (or digits) is kept; anything else
// ("none", "unlimited", null, a negative number) is 0.
export function budgetOf(b = {}) {
  const out = { ...DEFAULT_BUDGET };
  for (const [k, v] of Object.entries(b && typeof b === 'object' ? b : {})) {
    if (!Object.hasOwn(DEFAULT_BUDGET, k)) continue;
    out[k] = typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : typeof v === 'string' && /^\d{1,9}$/.test(v) ? Number(v) : 0;
  }
  return out;
}
export const WITHHELD = '[withheld: path]';
const ONE = { concepts: 'concept', decisions: 'decision', branches: 'branch', version_states: 'version state', links: 'link', steps: 'step', guides: 'guide', actions: 'action', setups: 'setup', payoffs: 'payoff', facts: 'fact', lifts: 'lift', conflicts: 'conflict', references: 'reference', scenes: 'scene change', threads: 'thread', prior_routes: 'prior route' };
const MANY = { scenes: 'scene changes', version_states: 'version states', prior_routes: 'prior routes' };
// What a file path or a media file name looks like: an extension of a media file anywhere, a path of
// two or more parts from / or ~ or ./, a home path, a Windows drive, or a file: URL.
const MEDIA_EXTS = [...VIDEO_EXT, ...STILL_EXT, ...AUDIO_EXT, '.m3u8', '.m3u', '.fcpxml', '.fcpbundle', '.braw', '.r3d', '.ari', '.crm'].map((e) => e.slice(1));
const NAME_SHAPE = new RegExp(`\\.(?:${MEDIA_EXTS.join('|')})(?![\\p{L}\\p{N}_])`, 'iu');
// A word (a run of characters no file name is cut at), and the part of one up to its last media
// extension. Both run in time linear in the text: a word is matched once, and the name in it is
// looked for from the word's start only.
const WORD_ALL = /[^\s"'<>()[\]{},;:/\\]+/g;
const NAME_HEAD = new RegExp(`^[^]*\\.(?:${MEDIA_EXTS.join('|')})(?![\\p{L}\\p{N}_])`, 'iu');
// Scrubbed text is cut to this many characters first: a refusal or an error never needs more.
const SCRUB_MAX = 4096;
const PATH_SHAPE = /(?<![\p{L}\p{N}_:/.~\\])(?:~|\.{1,2})?\/[^\s/]+\//u;
const HOME_SHAPE = /(?<![\p{L}\p{N}_:/.])~\/[^\s/]/u;
const DRIVE_SHAPE = /(?<![\p{L}\p{N}_])[A-Za-z]:\\/u;
const FILE_URL = /\bfile:\/\//i;
export const looksLikeFile = (s) => NAME_SHAPE.test(s) || PATH_SHAPE.test(s) || HOME_SHAPE.test(s) || DRIVE_SHAPE.test(s) || FILE_URL.test(s) || LOCAL_PATH.test(s);
const SHAPE_FIX = 'this looks like a file path or a media file name. Name media by asset id or a cut0:// address, and describe it in words, never by its path or file name.';
// What export_fcpxml takes, at the top and on a range given as an object; and a field name that
const EXPORT_FIELDS = ['project', 'name', 'ranges', 'title', 'event', 'labels', 'rate', 'dry_run'];
const RANGE_FIELDS = ['asset', 'in', 'out', 'audioStart', 'audioDuration'];
const BASE_FIELDS = ['base', 'base_version', 'edits'];
const SPLIT_EDIT = /audio|sound|video|picture|split|[jl][-_ ]?cut|lead|lag|offset/i;
export const SPLIT_EDIT_LINE = 'A split edit (sound and picture cut at different times, as in a J-cut or an L-cut) is given on a range as audioStart (where its sound starts, seconds on the asset) and audioDuration (how long the sound runs), and no other way.';
// Refuses the first string (or key) in what an agent writes that looks like a file path or name.
export function checkShape(value, field) {
  const stack = [[value, field]];
  while (stack.length) {
    const [v, f] = stack.pop();
    if (typeof v === 'string') { if (looksLikeFile(v)) throw new Refusal({ field: f, fix: SHAPE_FIX }); continue; }
    if (Array.isArray(v)) { for (let i = v.length - 1; i >= 0; i--) stack.push([v[i], `${f}[${i}]`]); continue; }
    if (v && typeof v === 'object') {
      const entries = Object.entries(v);
      for (let i = entries.length - 1; i >= 0; i--) {
        const [k, x] = entries[i];
        if (looksLikeFile(k)) throw new Refusal({ field: f, fix: SHAPE_FIX });
        stack.push([x, `${f}.${k}`]);
      }
    }
  }
}
// Which scope each tool needs.
export const TOOL_SCOPES = {
  find: 'read', read: 'read', brief: 'read', board_inbox: 'read', lane_resume: 'read', frame_lookup: 'read',
  propose: 'propose', board_post: 'post', lane_checkpoint: 'post',
  ingest: 'ingest', export_fcpxml: 'export', relay: 'relay',
  preview: 'read', listen: 'propose', film_parts: 'propose',
};

// Every tool, as a read or a write, and every route of the agents' API (daemon.mjs) the same way, a
// tool route as the tool it carries: columns of the one table bound.mjs keeps (BOUND.writes).
export const TOOL_KINDS = Object.fromEntries(Object.keys(BOUND.tools).map((t) => [t, BOUND.writes.tools.includes(t) ? 'write' : 'read']));
export const ROUTE_KINDS = Object.fromEntries(Object.entries(BOUND.routes).filter(([r, how]) => /^\w+ \/(?:api\/(?!owner|board|session)|mcp$)/.test(r) && how !== 'session')
  .map(([r, how]) => [r, BOUND.writes.routes.includes(r) ? 'write' : how === 'tool' || how === 'mcp' ? 'tool' : 'read']));

const short = (v, n = 80) => {
  const s = typeof v === 'string' ? v : JSON.stringify(v);
  return s.length > n ? `${s.slice(0, n - 1)}...` : s;
};
const span = (a) => (a?.in_s !== null && a?.in_s !== undefined ? `${a.asset} ${a.in_s}-${a.out_s} s` : a?.asset ?? 'project');

export function createDoor({ store, ingest, dataDir, keyDir = null, origin, footage = [], notes = [], log = () => {}, previews = null, remakeFor, exportStep = () => {}, bases = createBases({ store, dataDir, keyDir, log }), listener = null }) {
  const exportDir = path.join(dataDir, 'exports');
  // An export's file while it is written and recorded: hidden beside where it goes.
  const partOf = (file) => path.join(path.dirname(file), `.${path.basename(file)}.part`);
  // At start: a hidden file of an export whose record was made goes in place; one with no record is
  // removed. exportStep is for tests: called at each step of an export's write.
  function sweepExports() {
    if (!fs.existsSync(exportDir)) return;
    const recorded = store.db.prepare('SELECT 1 FROM exports WHERE file = ?');
    for (const p of fs.readdirSync(exportDir)) {
      const dir = path.join(exportDir, p);
      if (!fs.statSync(dir).isDirectory()) continue;
      for (const f of fs.readdirSync(dir)) {
        const m = /^\.(.+)\.part$/.exec(f);
        if (!m) continue;
        const file = path.join(dir, m[1]);
        if (recorded.get(file)) fs.renameSync(path.join(dir, f), file);
        else fs.rmSync(path.join(dir, f), { force: true });
      }
    }
  }
  sweepExports();
  const calls = new Map();
  const graph = createGraphDoor({ store, notes, guard: (x) => guard(x), previews });
  const checks = createChecks({ store });
  const rulings = createRulings({ store, checks });
  // The project a run's token is bound to, or null for a token of no run.
  const boundOf = (ctx) => (typeof ctx?.budget?.project === 'string' ? ctx.budget.project : null);
  const gate = boundGate(store);
  const BOUND_DEFAULT = ['find', 'brief', 'frame_lookup', 'preview'];
  // One turn at a time per lane, in the order asked (export_fcpxml, from call).
  const turns = new Map();
  async function inTurn(lane, fn) {
    const prev = turns.get(lane) ?? null;
    let release;
    const mine = new Promise((r) => { release = r; });
    const tail = (prev ?? Promise.resolve()).then(() => mine);
    turns.set(lane, tail);
    if (prev) await prev;
    try { return await fn(); } finally {
      release();
      if (turns.get(lane) === tail) turns.delete(lane);
    }
  }

  // ---------- where a write lands ----------

  // A lane given a scene or a thread writes only inside it, and a lane minted with a project alone only
  const OWN = 'own';
  const at = (path, k) => (path ? (typeof k === 'number' ? `${path}[${k}]` : `${path}.${k}`) : String(k));
  const here = (a, what = 'this') => (isStr(a?.project) ? { project: a.project, field: 'project' } : { unknown: `${what} names no project`, field: 'project' });
  const sceneOfRecord = (get, id) => (typeof id === 'string' ? get(id)?.scene ?? null : null);
  const stepScene = (id) => {
    const st = typeof id === 'string' ? store.getStep(id) : null;
    return sceneOfRecord(store.getBranch, st?.branch) ?? sceneOfRecord(store.getDecision, st?.decision);
  };
  const eventAt = store.db.prepare('SELECT project, ref FROM events WHERE id = ?');
  const sceneAt = store.db.prepare("SELECT project FROM scenes WHERE id = ? AND id <> 'film'");
  const precedentAt = store.db.prepare('SELECT scene FROM precedents WHERE id = ?');
  // The scenes a record of one of these kinds is on.
  const SCENES_OF = {
    b: (id) => [sceneOfRecord(store.getBranch, id)],
    d: (id) => [sceneOfRecord(store.getDecision, id)],
    s: (id) => [stepScene(id)],
    t: (id) => [precedentAt.get(id)?.scene ?? null],
    th: (id) => { const x = store.getThread(id); return x ? [...scenesOfWork(store, x.project, { thread: id })] : []; },
    rt: (id) => {
      const x = store.getPriorRoute(id);
      if (!x) return [];
      const spans = x.pieces.map((p) => p.replaced_by).filter(Boolean).map((scene) => ({ scene }));
      return store.liveSpans(x.project, spans).map((sp) => sp.scene);
    },
  };
  // The place of one string an argument holds, when it names a record: an event's record by its id
  // ("b12"), a scene ("sc12"), a preview ("v..."), media ("a..."), or any of them in a cut0:// address.
  function placeOfId(v, field) {
    if (v.startsWith('cut0://')) return v.slice(7).split(/[/?#]/).flatMap((x) => (x && x.length <= 64 ? placeOfId(x, field) : []));
    let m;
    if ((m = /^sc(\d{1,12})(?:-\d{1,3})?$/.exec(v))) { const r = sceneAt.get(v); return r ? [{ project: r.project, scene: v, field }] : []; }
    if (ASSET_ID.test(v)) return store.getAsset(v) ? [{ asset: v, field }] : [];
    if (previews && /^v[0-9a-f]{16}$/.test(v)) {
      let n;
      try { n = previews.named({ id: v }); } catch (e) { if (e instanceof Refusal) return []; throw e; }
      return [{ project: n.project, scenes: [...n.branches.map((b) => sceneOfRecord(store.getBranch, b)), ...n.decisions.map((x) => sceneOfRecord(store.getDecision, x)), ...n.steps.map(stepScene)], field }];
    }
    if ((m = /^([a-z]{1,2})(\d{1,15})$/.exec(v))) {
      const r = eventAt.get(Number(m[2]));
      if (!r || r.ref !== v) return [];
      return [{ project: r.project, scenes: (SCENES_OF[m[1]]?.(v) ?? []).filter(Boolean), field, what: v }];
    }
    return [];
  }
  function namedIn(a) {
    const out = [];
    let seen = 0;
    const walk = (v, path, depth) => {
      if (++seen > 20000 || depth > 32) throw new Refusal({ field: path || 'arguments', fix: 'the arguments nest too deep, or hold too much, for cut0 to tell where they land.' }, 413);
      if (typeof v === 'string') { if (v.length <= 600) out.push(...placeOfId(v, path || 'arguments')); return; }
      if (Array.isArray(v)) { v.forEach((x, i) => walk(x, at(path, i), depth + 1)); return; }
      if (!v || typeof v !== 'object') return;
      for (const [k, x] of Object.entries(v)) {
        if (k === 'project' && x !== undefined && x !== null) out.push(isStr(x) ? { project: x, field: at(path, k) } : { unknown: `${at(path, k)} is no project's id`, field: at(path, k) });
        walk(x, at(path, k), depth + 1);
      }
    };
    walk(a, '', 0);
    return out;
  }
  const declaredScene = (a) => () => {
    const d = graph.declared(a);
    if (d.scene) return [{ project: a.project, scene: d.scene, field: 'scene' }];
    return d.scene_name !== undefined ? [{ unknown: `no scene is named ${JSON.stringify(d.scene_name)} yet, and a new scene is not inside your work`, field: 'scene' }] : [];
  };
  const levelPlace = (env, kind, input, field) => () => [{ project: store.levelDraft(env, kind, input ?? {}).project ?? null, field, what: `a ${kind}` }];
  const lists = (a, ctx) => Object.keys(RECORD_LISTS).filter((k) => Array.isArray(a[k])).flatMap((k) => {
    if (k === 'concepts') return [{ project: null, field: 'concepts', what: 'a concept (vocabulary of every project)' }];
    if (!LEVEL_LISTS[k]) return [];
    return a[k].map((item, i) => levelPlace(
      agentActor(ctx.lane),
      LEVEL_LISTS[k],
      item && typeof item === 'object' && !Array.isArray(item) && LEVEL_PROJECT_LISTS.has(k) ? { ...item, project: a.project } : item,
      `${k}[${i}]`,
    ));
  });
  function mintPlaces(b, w) {
    const given = (v) => v !== undefined && v !== null;
    if (!given(b?.scene) && !given(b?.thread)) return w.scenes ? [here(b, 'the mint'), { unknown: 'the lane it mints would work anywhere: give it a scene or a thread of your work', field: 'scene' }] : [here(b, 'the mint')];
    return [here(b, 'the mint'), () => {
      const work = workFor(store, b.project, b);
      return [{ project: b.project, scenes: [...scenesOfWork(store, b.project, work)], field: work.scene ? 'scene' : 'thread' }];
    }];
  }
  function revokePlaces(ctx, b) {
    const of = b?.token ? store.tokenFor(b.token)?.lane : b?.lane;
    if (of === ctx.lane) return OWN;
    const w = isStr(of) ? writeScopeOf(store, of) : null;
    return w ? [{ project: w.project, ...(w.scenes ? { scenes: [...w.scenes] } : {}), field: 'lane' }] : [{ unknown: `${isStr(of) ? of : 'that lane'} has no work inside yours`, field: 'lane' }];
  }
  const claimScenes = (a) => () => {
    if (!Array.isArray(a?.claims) || !isStr(a?.project)) return [];
    const out = [];
    a.claims.forEach((c, i) => {
      const sub = c?.subject;
      let sceneVal = null;
      if (typeof sub === 'string') {
        const m = /^cut0:\/\/scene\/([^/]+)\/([^/]+)$/.exec(sub);
        if (m) {
          if (m[1] !== a.project) { out.push({ project: m[1], field: `claims[${i}].subject` }); return; }
          try { sceneVal = decodeURIComponent(m[2]); } catch { out.push({ unknown: 'invalid scene address', field: `claims[${i}].subject` }); return; }
        }
      } else if (sub && typeof sub === 'object' && !Array.isArray(sub) && sub.scene !== undefined && sub.asset === undefined) {
        sceneVal = sub.scene;
      }
      if (sceneVal === null) return;
      const s = store.sceneFor(a.project, sceneVal, `claims[${i}].subject`);
      if (s?.id) out.push({ project: a.project, scene: s.id, field: `claims[${i}].subject` });
      else out.push({ unknown: `no scene is named ${JSON.stringify(sceneVal)}`, field: `claims[${i}].subject` });
    });
    return out;
  };
  const LANDS = {
    propose: (a, ctx) => [here(a), declaredScene(a), claimScenes(a), ...lists(a, ctx)],
    board_post: (a) => [here(a), declaredScene(a)],
    lane_checkpoint: () => OWN,
    ingest: (a) => [here(a)],
    export_fcpxml: (a) => [here(a)],
    relay: (a, ctx) => {
      const voice = { actor: 'relayed', type: 'agent', relayed_by: ctx.lane };
      if (a.precedent !== undefined) {
        const s = isStr(a.project) && isStr(a.precedent?.scene) ? store.sceneFor(a.project, a.precedent.scene, 'precedent.scene') : null;
        return [here(a), s?.id ? { project: a.project, scene: s.id, field: 'precedent.scene' } : { unknown: 'a precedent from a lane with work stands on a scene of it: give precedent.scene', field: 'precedent.scene' }];
      }
      if (a.practice !== undefined) return [here(a)];
      const lv = graph.relayKey(a);
      if (lv) return [levelPlace(voice, lv, a[lv], lv)];
      if (a.post !== undefined) { const p = isStr(a.post) ? store.getPost(a.post) : null; return [p ? { project: p.project, field: 'post' } : { unknown: `no post ${short(a.post, 40)}`, field: 'post' }]; }
      return [here(a)];
    },
    preview: (a) => (a.id !== undefined ? [] : [here(a)]),
    listen: (a) => (a.id !== undefined ? [] : [here(a)]),
    film_parts: (a) => [here(a), ...(isStr(a?.project) ? [{ project: a.project, scene: FILM, field: 'project' }] : [])],
    'POST /api/tokens': (b, ctx, w) => mintPlaces(b, w),
    'POST /api/tokens/revoke': (b, ctx) => revokePlaces(ctx, b),
    'POST /api/import/board': (b) => [here(b, 'the import')],
    'POST /api/import/fcp': (b) => [here(b, 'the import')],
    'POST /api/import/fcp/watch': (b) => [here(b, 'the watch')],
    'POST /api/backup': () => [{ project: null, field: 'route', what: 'a backup (the whole database)' }],
  };
  for (const [t, k] of [...Object.entries(TOOL_KINDS), ...Object.entries(ROUTE_KINDS)]) if (k === 'write' && !LANDS[t]) throw new Error(`door.mjs: the write ${t} has no place in LANDS`);
  function landsOf(ctx, key, a) {
    const w = ctx?.lane ? writeScopeOf(store, ctx.lane) : null;
    if (!w) return;
    const own = LANDS[key](a ?? {}, ctx, w);
    if (own === OWN) return;
    const eager = [...own.filter((x) => typeof x !== 'function'), ...namedIn(a ?? {})];
    checkPlaces(store, w, eager);
    for (const later of own.filter((x) => typeof x === 'function')) {
      const more = later();
      if (more.length) checkPlaces(store, w, more);
    }
  }

  // ---------- the owner's timeline as a base for an export ----------

  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
  const baseShown = ({ file, newest, ...b }) => b;
  const wholly = (asset) => !asset || store.heldOf(asset) === true;
  let pathsQuery = null;
  async function filesOf(project) {
    pathsQuery ??= store.db.prepare('SELECT asset, path FROM asset_paths WHERE project = ? ORDER BY event');
    const paths = []; const opaque = new Set(); const seen = new Set();
    let since = performance.now();
    for (const r of pathsQuery.all(project)) {
      paths.push([r.path, r.asset]);
      if (!seen.has(r.asset)) { seen.add(r.asset); if (wholly(r.asset)) opaque.add(r.asset); }
      if (performance.now() - since > 10) { await new Promise((go) => setImmediate(go)); since = performance.now(); }
    }
    return { paths, opaque: [...opaque] };
  }
  async function withHolds(project, job) {
    for (let k = 0; ; k++) {
      const files = await filesOf(project);
      const sent = new Set(files.opaque);
      const r = await onThread({ ...job, ...files });
      if ((r.plays ?? []).every((x) => wholly(x) === sent.has(x))) return r;
      if (k) throw new Refusal({ field: 'base', fix: 'the owner changed a hold while this was being worked on: try again.' }, 409);
    }
  }

  // ---------- who is calling ----------

  function need(ctx, scope) {
    if (!ctx?.lane) throw new Refusal({ field: 'token', fix: 'send your lane token: Authorization: Bearer <token>. The lead mints one per lane with `cut0 token mint --lane <name>`.' }, 401);
    if (!ctx.scopes.includes(scope)) throw new Refusal({ field: 'token', fix: `your token for ${ctx.lane} does not have the "${scope}" scope.` }, 403);
    return budgetOf(ctx.budget);
  }
  const treeCalls = new Map();
  function admit(ctx) {
    if (!ctx?.lane) return;
    const now = Date.now();
    const trees = treesOf(store);
    const head = trees.headOf(ctx.lane);
    const own = budgetOf(ctx.budget).calls_per_minute;
    const shared = head === ctx.lane ? own : budgetOf(trees.budgetOf(head) ?? {}).calls_per_minute;
    const recent = (calls.get(ctx.lane) ?? []).filter((t) => now - t < 60000);
    const tree = (treeCalls.get(head) ?? []).filter((t) => now - t < 60000);
    calls.set(ctx.lane, recent);
    treeCalls.set(head, tree);
    const fix = recent.length >= own ? `${ctx.lane} made ${recent.length} calls in the last minute; the budget is ${own}. Wait a minute.`
      : tree.length >= shared ? `the lanes minted from ${head}, and ${head}, made ${tree.length} calls in the last minute; ${head}'s budget is ${shared}. Wait a minute.` : null;
    if (fix) {
      store.activity.overBudget(ctx.lane, now);
      throw new Refusal({ field: 'budget', fix }, 429);
    }
    recent.push(now);
    tree.push(now);
  }
  // A body that names a lane must name the token's own.
  function sameLane(ctx, body) {
    if (body && body.lane !== undefined && body.lane !== ctx.lane) {
      throw new Refusal({ field: 'lane', fix: `your token is for lane ${ctx.lane}; you act only as ${ctx.lane}. Leave lane out.` }, 403);
    }
  }
  // The model or client a lane names, as short text; anything that is not text or a number is left out.
  const word = (v) => (typeof v === 'string' ? v.slice(0, 120) : typeof v === 'number' && Number.isFinite(v) ? String(v) : null);
  const env = (ctx) => agentActor(ctx.lane, { tool: word(ctx.model) ?? word(ctx.client?.name), version: word(ctx.model) ? null : word(ctx.client?.version) });
  const hourAgo = () => new Date(Date.now() - 3600000).toISOString();

  // ---------- the output filter ----------

  let nCache = { head: -1, values: [] };
  function nValues() {
    const h = store.head().id;
    if (nCache.head === h) return nCache.values;
    const set = new Set([dataDir, keyDir, ...footage, ...notes].filter(Boolean));
    const folders = new Set(store.allFolders());
    // Every folder and media file path, and each file's name with its extension (names can carry people's names).
    for (const p of [...store.allPaths(), ...store.allMediaPaths()]) {
      set.add(p);
      if (!folders.has(p) && path.extname(p)) set.add(path.basename(p));
    }
    const values = [...set].filter((s) => typeof s === 'string' && s.length >= 5);
    const same = values.length === nCache.values.length && values.every((v, i) => v === nCache.values[i]);
    nCache = { head: h, values: same ? nCache.values : values };
    return nCache.values;
  }
  const GRAM = 5;
  const ESCAPED = /[\u0000-\u001f"\\\ud800-\udfff]/;
  let finder = { values: null, find: () => false };
  function findsAny(values) {
    if (finder.values === values) return finder.find;
    const all = new Set();
    for (const v of values) { all.add(v); if (ESCAPED.test(v)) all.add(JSON.stringify(v).slice(1, -1)); }
    if (!all.size) {
      const find = () => false;
      finder = { values, find };
      return find;
    }
    const tail = (p) => Math.max(0, p.length - GRAM - 11);
    const shared = new Map();
    for (const p of all) for (let i = tail(p); i + GRAM <= p.length; i++) { const g = p.slice(i, i + GRAM); shared.set(g, (shared.get(g) ?? 0) + 1); }
    const at = new Map();
    for (const p of all) {
      let best = tail(p);
      let fewest = shared.get(p.slice(best, best + GRAM));
      for (let i = best + 1; i + GRAM <= p.length; i++) { const n = shared.get(p.slice(i, i + GRAM)); if (n < fewest) { best = i; fewest = n; } }
      const g = p.slice(best, best + GRAM);
      if (!at.has(g)) at.set(g, []);
      at.get(g).push([p, best]);
    }
    const shift = new Uint8Array(65536);
    shift.fill(GRAM - 1);
    for (const g of at.keys()) {
      for (let j = 0; j <= GRAM - 2; j++) {
        const k = ((g.charCodeAt(j) & 0xff) << 8) | (g.charCodeAt(j + 1) & 0xff);
        const d = (GRAM - 2) - j;
        if (d < shift[k]) shift[k] = d;
      }
    }
    const find = (text) => {
      const end = text.length - GRAM;
      for (let i = 0; i <= end;) {
        const k = ((text.charCodeAt(i + 3) & 0xff) << 8) | (text.charCodeAt(i + 4) & 0xff);
        const d = shift[k];
        if (d > 0) { i += d; continue; }
        const hits = at.get(text.slice(i, i + GRAM));
        if (hits) for (const [p, off] of hits) if (i >= off && text.startsWith(p, i - off)) return true;
        i += 1;
      }
      return false;
    };
    finder = { values, find };
    return find;
  }
  // Each text field of a result that would carry class N data (a path, or a file's name) is replaced
  // with "[withheld: path]"; the rest of the result still goes out.
  const carries = (text) => LOCAL_PATH.test(text) || findsAny(nValues())(text);
  function blank(root, count) {
    if (typeof root === 'string') { if (carries(root)) { count.n++; return WITHHELD; } return root; }
    if (!root || typeof root !== 'object' || ArrayBuffer.isView(root)) return root;
    const setKey = (o, k, v) => {
      if (k === '__proto__') Object.defineProperty(o, k, { value: v, enumerable: true, writable: true, configurable: true });
      else o[k] = v;
    };
    const active = new WeakSet();
    const done = new WeakMap();
    const first = Array.isArray(root) ? new Array(root.length) : {};
    done.set(root, first);
    const stack = [{ src: root, dst: first }];
    while (stack.length) {
      const frame = stack.pop();
      if (frame.exit) { active.delete(frame.exit); continue; }
      const { src, dst } = frame;
      active.add(src);
      stack.push({ exit: src });
      if (Array.isArray(src)) {
        for (let i = 0; i < src.length; i++) {
          const x = src[i];
          if (typeof x === 'string') { if (carries(x)) { count.n++; dst[i] = WITHHELD; } else dst[i] = x; }
          else if (x && typeof x === 'object' && !ArrayBuffer.isView(x)) {
            if (active.has(x)) { dst[i] = '[circular]'; continue; }
            if (done.has(x)) { dst[i] = done.get(x); continue; }
            const sub = Array.isArray(x) ? new Array(x.length) : {};
            done.set(x, sub);
            dst[i] = sub;
            stack.push({ src: x, dst: sub });
          } else dst[i] = x;
        }
      } else {
        for (const [k, x] of Object.entries(src)) {
          if (typeof x === 'string') { if (carries(x)) { count.n++; setKey(dst, k, WITHHELD); } else setKey(dst, k, x); }
          else if (x && typeof x === 'object' && !ArrayBuffer.isView(x)) {
            if (active.has(x)) { setKey(dst, k, '[circular]'); continue; }
            if (done.has(x)) { setKey(dst, k, done.get(x)); continue; }
            const sub = Array.isArray(x) ? new Array(x.length) : {};
            done.set(x, sub);
            setKey(dst, k, sub);
            stack.push({ src: x, dst: sub });
          } else setKey(dst, k, x);
        }
      }
    }
    return first;
  }
  function guard(result) {
    if (!carries(JSON.stringify(result) ?? '')) return result;
    const count = { n: 0 };
    const out = blank(result, count);
    log(`output filter blanked ${count.n} field${count.n === 1 ? '' : 's'} that carried a file path or name`);
    return out;
  }
  // Text with every file path and name blanked: those cut0 knows, any absolute local path, and any
  // word that ends in a media file's extension.
  const scrub = (text) => {
    const t = String(text);
    const cut = t.length > SCRUB_MAX ? `${t.slice(0, SCRUB_MAX)} (cut short)` : t;
    return (findsAny(nValues())(cut) ? nValues().reduce((s, v) => s.split(v).join('<file>'), cut) : cut).replace(LOCAL_PATH_ALL, '$1<path>')
      .replace(WORD_ALL, (w) => w.replace(NAME_HEAD, '<file>'));
  };
  // The same for refusal text.
  function redact(e) {
    if (!(e instanceof Refusal)) return e;
    e.problems = e.problems.map((p) => ({ ...p, fix: scrub(p.fix) }));
    return e;
  }

  // ---------- the activity log ----------

  // Run one call and add it to the activity log (see activity.mjs): the events it writes, its
  // result or refusal, and how long it took. Works for calls that return a value or a promise.
  function track(ctx, tool, args, fn) {
    admit(ctx);
    const t0 = performance.now();
    const time = new Date().toISOString();
    const events = [];
    const done = (result, error) => {
      try {
        store.activity.record({ time, ctx: ctx ?? {}, tool, args, result, error, events, ms: performance.now() - t0, blank: (v) => blank(v, { n: 0 }) });
      } catch (e) { log(`activity log: ${e.message}`); }
    };
    const run = () => {
      if (store.activity.carries?.(JSON.stringify(args ?? {}) + JSON.stringify(ctx?.client ?? null))) throw new Refusal({ field: 'arguments', fix: 'the arguments carry a key cut0 keeps secret: leave it out.' });
      return fn();
    };
    let out;
    try { out = withEvents(events, () => graph.as(ctx?.lane ?? null, run, ctx?.classes ?? null)); } catch (e) { done(undefined, e); throw e; }
    if (out && typeof out.then === 'function') return out.then((r) => { done(r, null); return r; }, (e) => { done(undefined, e); throw e; });
    done(out, null);
    return out;
  }
  const classes = (project) => (store.settingOf(project, 'share.speech') ? ['D', 'P'] : ['D']);
  const allowed = (cls, project) => graph.allows(cls) && (cls === 'D' || (cls === 'P' && !!store.settingOf(project, 'share.speech')));
  const privateAllowed = (cls, project) => graph.allows(cls) && (cls === 'D' || (cls === 'P' && !!project && !!store.settingOf(project, 'share.private')));
  const claimAllowed = (c) => (isSceneClaim(c) ? privateAllowed(c.class, c.project) : allowed(c.class, c.project));
  const withheld = (cls) => ({ withheld: cls === 'P' ? 'class P: transcript lines are shared with agents only when the owner turns on share.speech for this project' : cls === 'held' ? 'about media the owner holds' : 'class N' });
  const claimWithheld = (c) => (c.class === 'N' ? withheld('N') : c.class === 'P' && !claimAllowed(c) ? (isSceneClaim(c) ? PRIVATE : withheld('P')) : withheld('held'));
  // The owner's hold on an asset now, from the log.
  const heldOf = (asset) => (typeof asset === 'string' ? store.heldOf(asset) : null);
  const muted = mutedBy(store);
  const visible = (about) => !about?.asset || recordUnderHold(about, heldOf(about.asset));

  // ---------- views an agent sees ----------

  function assetView(a, project) {
    if (!a) return null;
    const hold = store.holdOf(a.id, store.assetPaths(a.id, project)[0]?.path);
    const { media, plan, reasons, proxy, full_hash: fh, ...probe } = a;
    const soundStatus = media?.sound_status ?? a.sound_status ?? null;
    return {
      ...probe, uri: `cut0://asset/${a.id}`, hashed: !!fh,
      media: {
        status: hold === true ? 'held' : media?.status ?? 'pending', proxy: !!media?.proxy, poster: media?.poster_status ?? 'pending',
        ...(soundStatus ? { sound_status: soundStatus } : {}),
        ...(media?.note ? { note: media.note } : {}),
        ...(Array.isArray(hold) ? { held_ranges: hold } : {}),
      },
      interlaced: !!plan?.interlaced,
    };
  }
  function observationView(o, { full = false } = {}) {
    if (!o || o.class === 'N') return null;
    if (o.about?.asset) {
      o = underHold(o, heldOf(o.about.asset), muted);
      if (!o) return null;
    }
    if (o.name === 'fcp.placement' && placementHeld(o.value, heldOf)) return null;
    if (o.name === 'fcp.file' && typeof o.value?.asset === 'string' && heldOf(o.value.asset) === true) return null;
    const out = { id: o.id, name: o.name, about: o.about, run: o.run, extractor: o.extractor, class: o.class, uri: `cut0://observation/${o.id}` };
    if (!allowed(o.class, o.project)) return { ...out, ...withheld(o.class) };
    if (full || o.value !== undefined) out.value = full ? o.value : summarize(o);
    return out;
  }
  // A short form of a long series: counts and ranges, never the samples.
  function summarize(o) {
    const v = o.value;
    if (!v || typeof v !== 'object') return v;
    if (o.name === 'loudness.momentary') { const vals = v.values.filter((x) => x > -120); return { points: v.values.length, step: v.step, max: vals.length ? Math.max(...vals) : null, unit: v.unit }; }
    if (o.name === 'motion.ydif') return { frames: v.values.length };
    if (o.name === 'sound.windows') return { windows: v.windows.length };
    if (o.name === 'vision.frames') return { frames: v.frames.length };
    if (o.name === 'music.beats') return { beats: v.beats.length, downbeats: v.downbeats.length, meter: v.meter };
    if (o.name === 'listen.loudness') return { label: v.label, points: v.mix.length, step: v.step, max: Math.max(...v.mix), unit: v.unit };
    return v;
  }
  const claimView = (c) => (c && c.class !== 'N' && claimAllowed(c) && visible(c.about) ? { ...c, uri: `cut0://claim/${c.id}` } : null);
  const refusedRecord = (rec) => {
    if (!rec) return 404;
    if (rec.id.startsWith('r')) {
      const hold = heldOf(rec.asset);
      if (!hold) return null;
      if (hold === true) return 403;
      const p = rec.params ?? {};
      return (rec.extractor === 'cut0.speech' || 'heard_music' in p || 'pieces' in p) && heardHeld(hold, p.muted) ? 403 : null;
    }
    if (rec.class === 'N') return 404;
    if (rec.id.startsWith('c')) return !claimAllowed(rec) ? 404 : visible(rec.about) ? null : 403;
    return observationView(rec) ? null : 403;
  };
  const postView = (p) => p && {
    id: p.id, time: p.time, project: p.project, lane: p.lane, kind: p.kind, title: p.title, body: p.body, made: p.made, detail: p.detail,
    where: p.where, status: p.status, supersedes: p.supersedes, superseded_by: p.superseded_by, older: p.older, url: `${origin}/#/p/${p.id}`,
    media: p.media.map((m) => ({ n: m.n, label: m.label ?? null, asset: m.asset, ...(m.preview ? { preview: m.preview } : {}), type: m.type, duration: m.duration ?? null, status: m.status ?? null })),
    answers: p.answers, comments: p.comments,
  };
  const wordsView = (w) => (w.class === 'N' || !visible(w.about) ? null : allowed(w.class, w.project) ? w : { id: w.id, time: w.time, about: w.about, ...withheld(w.class) });

  function line(hit) {
    const story = graph.line(hit);
    if (story !== undefined) return story;
    if (hit.type === 'claim') {
      const c = store.getClaim(hit.ref);
      return c && claimView(c) && { id: c.id, type: 'claim', uri: `cut0://claim/${c.id}`, line: `${c.predicate} = ${short(c.value)} on ${span(c.about)} (${c.status}, ${c.author})`, status: c.status };
    }
    if (hit.type === 'observation') {
      const o = store.getObservation(hit.ref);
      const v = observationView(o, { full: true });
      if (!v) return null;
      const text = v.withheld ? '[withheld]' : o.name === 'speech.text' ? `"${short(o.value.text)}"` : o.name === 'segment.moment' ? o.value.why.join(', ') : short(summarize(o));
      return { id: o.id, type: 'observation', uri: v.uri, line: `${o.name} ${text} on ${span(o.about)}`, name: o.name };
    }
    if (hit.type === 'post') {
      const p = store.getPost(hit.ref);
      return p && { id: p.id, type: 'post', uri: `cut0://post/${p.id}`, url: `${origin}/#/p/${p.id}`, line: `${p.kind} "${short(p.title)}" by ${p.lane} (${p.status})`, status: p.status };
    }
    if (hit.type === 'owner_words') {
      const w = store.listOwnerWords({ project: hit.project }).find((x) => x.id === hit.ref);
      const v = w && wordsView(w);
      // Words a lane relayed from chat say so; only the owner's own words are labelled owner.
      const who = w.author === 'owner' ? 'owner' : 'relayed';
      return v && { id: w.id, type: 'owner_words', voice: who, line: v.withheld ? `${who} words [withheld]` : `${who}: "${short(w.text)}"${w.about ? ` on ${span(w.about)}` : ''}` };
    }
    return null;
  }

  // ---------- tools ----------

  const tools = {
    find(ctx, a = {}) {
      need(ctx, 'read');
      const limit = Math.max(1, Math.min(100, Number(a.limit) || 20));
      if (a.project !== undefined) store.needProject(a.project);
      const types = a.type ? [].concat(a.type) : undefined;
      const known = ['claim', 'observation', 'post', 'owner_words', 'asset', ...GRAPH_TYPES];
      if (types && types.some((t) => !known.includes(t))) throw new Refusal({ field: 'type', fix: `type is one of ${known.join(', ')}.` });
      const phrasings = graph.phrasingsOf(a);
      const said = graph.declared(a);
      const standing = a.project ? graph.standing(a.project, said) : undefined;
      const out = (items) => ({ count: items.length, items, ...(standing ? { standing } : {}) });
      if (phrasings.length) {
        if (types && types.some((t) => !GRAPH_TYPES.includes(t))) throw new Refusal({ field: 'type', fix: `phrasings search story records: type is one of ${GRAPH_TYPES.join(', ')}, or left out for precedents, decisions and concepts.` });
        return out(graph.search({ text: a.text, phrasings, project: a.project, scene: said.scene, topics: said.topics, types, limit }));
      }
      let items = [];
      if (isStr(a.text)) {
        const shared = a.project ? store.settingsOf(a.project) : {};
        const cls = ['D', ...(shared['share.speech'] || shared['share.private'] ? ['P'] : [])].filter(graph.allows);
        const hits = graph.hits({ text: a.text, project: a.project, types: types?.filter((t) => t !== 'asset'), classes: cls, limit: limit * 4 });
        for (const h of hits) {
          if (a.asset && h.asset !== a.asset) continue;
          const l = line(h);
          if (!l) continue;
          if (a.status && l.status !== a.status) continue;
          items.push(l);
          if (items.length >= limit) break;
        }
      } else {
        if (!a.project) throw new Refusal({ field: 'text', fix: 'give text to search for, or a project and a type to list, e.g. {"project": "demo", "type": "asset"}.' });
        const t = types?.[0] ?? 'asset';
        const overlap = a.asset && a.in !== undefined && a.out !== undefined ? [Number(readTime(a.in)?.toNumber()), Number(readTime(a.out)?.toNumber())] : undefined;
        if (t === 'asset') items = store.listAssets(a.project, { type: a.kind }).map((x) => ({ id: x.id, type: 'asset', uri: `cut0://asset/${x.id}`, line: `${x.type} ${x.duration ?? ''}${x.duration ? ' s' : ''} ${x.width ? `${x.width}x${x.height}` : ''} ${x.rate ? `${round6(seconds(x.rate).toNumber())} fps` : ''}`.replace(/\s+/g, ' ').trim() }));
        if (t === 'claim') items = store.listClaims({ project: a.project, asset: a.asset, predicate: a.predicate, status: a.status, author: a.author, overlap }).map((c) => line({ type: 'claim', ref: c.id })).filter(Boolean);
        if (t === 'observation') items = store.listObservations({ project: a.project, asset: a.asset, prefix: a.name, overlap }).map((o) => line({ type: 'observation', ref: o.id })).filter(Boolean);
        if (t === 'post') items = store.listPosts({ project: a.project, lane: a.lane }).map((p) => line({ type: 'post', ref: p.id }));
        if (t === 'owner_words') items = store.listOwnerWords({ project: a.project, asset: a.asset }).map((w) => line({ type: 'owner_words', ref: w.id, project: a.project })).filter(Boolean);
        if (GRAPH_TYPES.includes(t)) items = graph.list(t, { project: a.project, scene: said.scene, status: a.status, kind: a.kind, decision: a.decision, branch: a.branch });
        items = items.slice(0, limit);
      }
      return out(items);
    },

    brief(ctx, a = {}) {
      need(ctx, 'read');
      return { ...graph.brief(a), ...graph.roles(ctx.lane, boundOf(ctx)) };
    },

    read(ctx, a = {}) {
      need(ctx, 'read');
      return readUri(a.uri, boundOf(ctx));
    },

    propose(ctx, a = {}) {
      const b = need(ctx, 'propose');
      sameLane(ctx, a);
      const bad = unknownFields(a, ['project', 'model', 'scene', 'topics', 'claims', ...Object.keys(RECORD_LISTS), 'lane'], { what: 'propose', skip: ['part'] });
      if (bad.length) throw new Refusal(bad);
      const lists = graph.listsIn(a);
      const said = graph.declared(a);
      if (a.claims === undefined && !lists.length) throw new Refusal({ field: 'claims', fix: `add claims, or one of ${Object.keys(RECORD_LISTS).join(', ')}: each a list of records.` });
      const n = (Array.isArray(a.claims) ? a.claims.length : 0) + lists.reduce((s, k) => s + a[k].length, 0);
      const used = store.countSince(ctx.lane, ['claim', ...Object.values(RECORD_LISTS)], hourAgo());
      if (used + n > b.claims_per_hour) throw new Refusal({ field: 'budget', fix: `${ctx.lane} proposed ${used} claims and records in the last hour; the budget is ${b.claims_per_hour}.` }, 429);
      if (Array.isArray(a.claims)) checkShape(a.claims, 'claims');
      for (const k of lists) checkShape(a[k], k);
      const who = env({ ...ctx, model: a.model ?? ctx.model });
      // Claims and records land together, or none of them.
      const { ids, records } = store.atomic(() => ({
        ids: a.claims !== undefined ? store.propose(who, a.project, a.claims) : [],
        records: lists.length ? graph.writeLists(who, a.project, a, lists) : {},
      }));
      const standing = graph.standing(a.project, said);
      const checked = checks.run(a.project, checks.rangesOf(ids, records));
      const counts = [
        ...(ids.length ? [`${ids.length} claim${ids.length === 1 ? '' : 's'} (${ids.slice(0, 5).join(', ')}${ids.length > 5 ? ', ...' : ''})`] : []),
        ...Object.entries(records).filter(([k]) => k !== 'actions_skipped').map(([k, v]) => `${v.length} ${v.length === 1 ? ONE[k] : MANY[k] ?? k}`),
      ];
      return {
        ids, ...(lists.length ? { records } : {}), ...(standing ? { standing } : {}), ...(checked.checks && checked.ranges ? { checks: checked } : {}),
        line: `Proposed ${counts.join(', ') || 'nothing new'} in ${a.project}. The owner's verdicts and rulings come back in board_inbox.${standing?.length ? ` Follow the ${standing.length} standing precedent${standing.length === 1 ? '' : 's'} listed for this scene and its topics.` : ''}${checks.line(checked)}`,
      };
    },

    async board_post(ctx, input = {}) {
      const b = need(ctx, 'post');
      sameLane(ctx, input);
      if (store.countSince(ctx.lane, ['post'], hourAgo()) >= b.posts_per_hour) throw new Refusal({ field: 'budget', fix: `${ctx.lane} posted ${b.posts_per_hour} times in the last hour, its budget.` }, 429);
      const p = validatePost({ ...input, lane: ctx.lane });
      checkShape({ key: input.key, title: p.title, body: p.body, detail: p.detail, where: p.where, labels: p.media.map((m) => m.label ?? '') }, 'post');
      const said = graph.declared(input);
      const pushed = graph.standing(p.project, said);
      const seen = store.db.prepare('SELECT id FROM posts WHERE lane = ? AND key = ?').get(ctx.lane, p.key);
      if (seen) {
        const first = store.getPost(seen.id);
        return { id: first.id, duplicate: true, url: `${origin}/#/p/${first.id}`, line: `Already posted: ${p.key.startsWith('auto:') ? 'the same content' : `key "${p.key}"`} is ${first.id} "${first.title}"; returned that post. To post a new version, use a new key and "supersedes": "${first.id}".` };
      }
      if (p.kind === 'measurement' && typeof p.detail.about === 'string' && !store.getPost(p.detail.about)) throw new Refusal({ field: 'detail.about', fix: `post ${p.detail.about} does not exist.` });
      if (p.kind === 'decision' && Array.isArray(p.detail.evidence)) {
        const missing = p.detail.evidence.filter((id) => !store.getPost(id));
        if (missing.length) throw new Refusal({ field: 'detail.evidence', fix: `post ${missing.join(', ')} does not exist: evidence lists ids of posts already on the board.` });
      }
      // Only files inside the served folders are read. A missing file, a folder, a file that is not
      // media and a file outside them all get the same answer.
      const roots = [...store.allFolders(), ...footage];
      const pub = [];
      const files = [];
      const notes = [];
      const holds = [];
      for (const [i, m] of p.media.entries()) {
        // A preview cut0 made: the post carries its id, and the board plays it through the post.
        if (m.preview) {
          const nope = new Refusal({ field: `media[${i}].preview`, fix: `${m.preview} is not a preview of project ${p.project}: make one with the preview tool and give the id it returned.` }, 404);
          if (!previews) throw nope;
          let v;
          try { v = previews.request({ id: m.preview, project: p.project }, { lane: ctx.lane, queue: false }); } catch (e) { if (e instanceof Refusal) throw nope; throw e; }
          const [w, h] = v.size.split('x').map(Number);
          pub.push({ n: i, label: m.label ?? null, preview: v.id, type: 'video', duration: v.duration_s, width: w, height: h, fps: v.fps });
          continue;
        }
        const field = `media[${i}].path`;
        const nowhere = () => new Refusal({ field, fix: 'give the absolute path of a video, still or sound file inside a folder cut0 serves: an ingested folder, or a folder the owner named with --footage when starting cut0.' });
        let real;
        let sampled;
        try {
          real = await fsp.realpath(m.path);
          if (!inside(real, roots) || !mediaType(real) || !(await fsp.stat(real)).isFile()) throw nowhere();
          sampled = await contentId(real);
          if (!agentMayRead(store, real, sampled.id, { footage, skip: [dataDir, keyDir].filter(Boolean) })) throw nowhere();
        } catch { throw nowhere(); }
        const { id } = await resolveAsset(store, real, sampled.id);
        const info = await inspect(real, field, { id }).catch(() => { throw nowhere(); });
        if (m.hold) holds.push({ asset: id, path: real, hold: checkHold(m.hold, `media[${i}].hold`) });
        const served = real;
        const mine = holds.filter((h) => h.asset === id).reduce((h, x) => mergeHolds(h, x.hold, { cap: false }), null);
        const hold = mergeHolds(store.holdOf(id, real), checkRanges(store.holdOf(id, real), mine, `media[${i}].hold`));
        if (Array.isArray(hold) && info.type === 'image') throw new Refusal({ field: `media[${i}].hold`, fix: 'hold ranges apply to video or sound; for a still use "hold": true.' });
        const item = withHold({ ...info, path: served, hold: hold ?? undefined });
        pub.push({ n: i, label: m.label ?? null, asset: id, type: info.type, duration: info.duration ?? null, width: info.width ?? null, height: info.height ?? null, fps: info.fps ?? null });
        const { hold: _h, ...file } = item;
        files.push({ ...file, n: i, asset: id, status: hold === true ? 'held' : item.status, poster_status: hold === true ? 'held' : item.poster_status });
      }
      const was = new Map(holds.map((h) => [h.asset, JSON.stringify(store.heldOf(h.asset))]));
      const { post, duplicate } = store.atomic(() => {
        const out = store.addPost(env(ctx), { ...p, media: pub }, files);
        if (!out.duplicate) for (const h of holds) store.hold(env(ctx), { ...h, project: p.project });
        return out;
      });
      if (duplicate) return { id: post.id, duplicate: true, url: `${origin}/#/p/${post.id}`, line: `Already posted as ${post.id}; returned that post.` };
      for (const [asset, before] of was) if (JSON.stringify(store.heldOf(asset)) !== before) remakeFor(asset);
      ingest.queuePostMedia(post);
      for (const m of pub.filter((x) => x.preview)) {
        try { previews.request({ id: m.preview }, { lane: ctx.lane }); } catch (e) { if (!(e instanceof Refusal)) throw e; notes.push(`preview ${m.preview} is made when the owner opens it`); }
      }
      const proxies = files.filter((f) => f.proxy);
      if (proxies.length) notes.push(`making ${proxies.length === 1 ? 'a proxy' : `${proxies.length} proxies`} (${[...new Set(proxies.flatMap((f) => f.reasons))].join(', ')})`);
      if (p.supersedes) notes.push(`folds ${p.supersedes} under it`);
      return { id: post.id, url: `${origin}/#/p/${post.id}`, ...(pushed ? { standing: pushed } : {}), line: `Posted ${p.kind} ${post.id} "${p.title}" in ${ctx.lane}${notes.length ? `; ${notes.join('; ')}` : ''}.` };
    },

    board_inbox(ctx, a = {}) {
      need(ctx, 'read');
      sameLane(ctx, a);
      if (a.after !== undefined && !(Number.isInteger(a.after) && a.after >= 0)) throw new Refusal({ field: 'after', fix: 'after must be the "next" number from your last inbox read, or 0.' });
      const from = Number.isInteger(a.after) ? a.after : (store.lane(ctx.lane)?.cursor ?? 0);
      const box = store.inbox(ctx.lane, from);
      return { ...box, items: box.items.map(graph.inboxItem) };
    },

    lane_checkpoint(ctx, cp = {}) {
      need(ctx, 'post');
      sameLane(ctx, cp);
      const bad = unknownFields(cp, ['done', 'next', 'open_questions', 'files', 'cursor', 'lane'], { what: 'lane_checkpoint' });
      if (bad.length) throw new Refusal(bad);
      // The lane's own files may be listed in files; they are given back blanked.
      checkShape({ done: cp.done, next: cp.next, open_questions: cp.open_questions }, 'checkpoint');
      const ev = store.checkpoint(env(ctx), cp);
      return { id: ev.id, line: `Checkpoint ${ev.id} stored for ${ctx.lane}${Number.isInteger(cp?.cursor) ? `; inbox cursor now ${cp.cursor}` : ''}.` };
    },

    lane_resume(ctx, a = {}) {
      need(ctx, 'read');
      sameLane(ctx, a);
      // The model a lane names here is kept in the activity log, for its profile.
      if (a.model !== undefined && !(typeof a.model === 'string' && a.model.length <= 120)) throw new Refusal({ field: 'model', fix: 'model is the name of the model you run on, up to 120 characters.' });
      const lane = ctx.lane;
      const row = store.lane(lane);
      const cursor = row?.cursor ?? 0;
      const posts = store.listPosts({ lane }).map((p) => ({ id: p.id, project: p.project, kind: p.kind, title: p.title, time: p.time, status: p.status, url: `${origin}/#/p/${p.id}`, older: p.older }));
      const box = store.inbox(lane, cursor);
      const inbox = { ...box, items: box.items.map(graph.inboxItem) };
      const open = posts.filter((p) => p.kind === 'decision' && p.status === 'open').length;
      const claims = store.listClaims({ author: lane });
      const w = store.workOfLane(lane);
      const on = scopeOf(store, lane);
      const project = on?.project ?? w?.project ?? null;
      const work = { role: w?.name ?? null, title: w?.title ?? null, team_goal: w?.team?.title ?? null, project, scene: on?.scene ?? null, thread: on?.thread ?? null };
      const where = work.scene ? ` You write on scene ${work.scene} and the scenes inside it: call brief with project ${project} and scene ${work.scene} next.`
        : work.thread ? ` You write on the scenes thread ${work.thread} spans: read cut0://story/${project}, then call brief with project ${project} next.`
          : project ? ` It is on project ${project}: call brief with project ${project} next.${writeScopeOf(store, lane) ? ` You write only in project ${project}; you read every project.` : ''}` : ' Read cut0://projects for the project ids, then call brief with yours.';
      const bound = `${work.title ? ` Your work: ${work.title}.` : ''}${where}`;
      return {
        lane, work, checkpoint: store.lastCheckpoint(lane), cursor, posts, inbox,
        claims: { total: claims.length, by_status: claims.reduce((m, c) => ({ ...m, [c.status]: (m[c.status] ?? 0) + 1 }), {}) },
        line: (row || claims.length
          ? `${lane}: ${posts.length} posts (${open} open decisions), ${claims.length} live claims, ${inbox.items.length} owner answers, comments or verdicts since cursor ${cursor}.`
          : `${lane} has no posts, claims or checkpoints yet.`) + bound,
      };
    },

    async ingest(ctx, a = {}) {
      need(ctx, 'ingest');
      const bad = unknownFields(a, ['project', 'folder', 'title', 'reference', 'skip', 'derived', 'retry_failed'], { what: 'ingest' });
      if (bad.length) throw new Refusal(bad);
      checkProjectId(a.project);
      if (a.retry_failed !== undefined) {
        if (a.retry_failed !== true && a.retry_failed !== 'all') throw new Refusal({ field: 'retry_failed', fix: 'retry_failed is true for the failed jobs whose cause cut0 now handles, or "all" for every failed job.' });
        if (a.folder !== undefined) throw new Refusal({ field: 'folder', fix: 'give a folder or retry_failed, not both.' });
        store.needProject(a.project);
        const r = ingest.retryFailed(a.project, { all: a.retry_failed === 'all' });
        const left = Object.values(r.left).reduce((x, y) => x + y, 0);
        return { ...r, line: `Queued ${r.requeued} failed jobs of ${a.project} again${r.then ? ` and ${r.then} that use their results` : ''}; ${left} failed jobs left as they are.` };
      }
      if (!isStr(a.folder) || !path.isAbsolute(a.folder)) throw new Refusal({ field: 'folder', fix: 'folder is the absolute path of a folder of footage, stills or sound on this Mac.' });
      let real;
      try { real = await fsp.realpath(a.folder); } catch { throw new Refusal({ field: 'folder', fix: 'that folder does not exist on this Mac.' }); }
      if (!fs.statSync(real).isDirectory()) throw new Refusal({ field: 'folder', fix: 'that is a file, not a folder: give the folder that holds the media.' });
      if ([dataDir, keyDir].filter(Boolean).some((own) => inside(own, [real]) || inside(real, [own]))) {
        throw new Refusal({ field: 'folder', fix: 'that folder holds cut0\'s own data folder or keys, or is inside them: give a folder of footage, stills or sound.' });
      }
      if (a.title !== undefined) checkShape(a.title, 'title');
      const skip = a.skip ?? [];
      if (!Array.isArray(skip) || skip.length > 100 || !skip.every((s) => isStr(s) && s.length <= 300 && !path.isAbsolute(s) && !s.split('/').includes('..'))) {
        throw new Refusal({ field: 'skip', fix: 'skip lists folders to leave out: folder names or paths inside the folder, e.g. ["exports", "old/renders"].' });
      }
      if (a.derived !== undefined && typeof a.derived !== 'boolean') throw new Refusal({ field: 'derived', fix: 'derived is true to ingest frames, thumbnails and editors\' caches too.' });
      const { created } = store.createProject(env(ctx), { id: a.project, title: a.title });
      const { added } = store.addFolder(env(ctx), a.project, { path: real, reference: !!a.reference });
      const job = ingest.folder(a.project, real, { reference: !!a.reference, skip, derived: a.derived === true });
      return {
        project: a.project, job: job.id, created,
        line: `${created ? 'Created' : 'Using'} project ${a.project}; ${added ? 'added the folder and started' : 'started again'} ingest (job ${job.id}). Progress: read("cut0://project/${a.project}").`,
      };
    },

    async export_fcpxml(ctx, a = {}) {
      need(ctx, 'export');
      store.needProject(a.project);
      const withBase = a.base !== undefined && a.base !== null && a.base !== false;
      if (a.edits !== undefined && !withBase) throw new Refusal({ field: 'edits', fix: 'edits are edits of a base, the owner\'s own timeline: give base too (its id and base_version, from the listing), or give ranges alone.' });
      if (a.edits !== undefined && a.ranges !== undefined) throw new Refusal({ field: 'edits', fix: 'give ranges (a version: cut0 works out the edits) or edits (your own), not both.' });
      const unknown = [
        ...Object.keys(a).filter((k) => !EXPORT_FIELDS.includes(k) && !BASE_FIELDS.includes(k)).map((k) => ({ field: k, k, of: `a field of export_fcpxml. export_fcpxml takes ${EXPORT_FIELDS.slice(0, -1).join(', ')} and ${EXPORT_FIELDS.at(-1)}; over the owner's timeline, ${BASE_FIELDS.join(', ')} too` })),
        ...(Array.isArray(a.ranges) ? a.ranges : []).flatMap((r, i) => (r && typeof r === 'object' && !Array.isArray(r) ? Object.keys(r).filter((k) => !RANGE_FIELDS.includes(k)).map((k) => ({ field: `ranges[${i}].${k}`, k, of: 'a field of a range' })) : [])),
      ];
      const badEdits = Array.isArray(a.edits) ? a.edits.flatMap((e, i) => unknownEditFields(e, `edits[${i}]`)) : [];
      if (unknown.length || badEdits.length) {
        throw new Refusal([
          ...unknown.map((u) => ({
            field: u.field, code: 'unknown-field',
            fix: `${u.k} is not ${u.of}. A range is a claim id ("c12"), an observation id ("o40"), a range address ("cut0://range/<asset>/<in>-<out>") or {"asset", "in", "out"}, with "audioStart" and "audioDuration" where its sound is cut apart from its picture, and nothing more.${SPLIT_EDIT.test(u.k) ? ` ${SPLIT_EDIT_LINE}` : ''}`,
          })),
          ...badEdits,
        ]);
      }
      if (a.dry_run !== undefined && typeof a.dry_run !== 'boolean') throw new Refusal({ field: 'dry_run', fix: 'dry_run is true to check the export and write nothing, or left out.' });
      if (withBase && Array.isArray(a.ranges) && a.ranges.length > MOST_RANGES) throw new Refusal({ field: 'ranges', fix: `${a.ranges.length} ranges; one export over a base carries at most ${MOST_RANGES}.` }, 413);
      if (Array.isArray(a.edits) && a.edits.length > MOST_EDITS) throw new Refusal({ field: 'edits', fix: `${a.edits.length} edits; one export carries at most ${MOST_EDITS}. Give a version (ranges) instead, or export in steps.` }, 413);
      const base = withBase ? bases.pick(a.project, a.base) : null;
      if (base && !base.newest) throw new Refusal({ field: 'base', fix: `base ${base.id} is no longer the newest of its timeline: list the timeline again (export_fcpxml with base: true, or the newest base's id).` }, 409);
      if (base && a.edits !== undefined) {
        if (typeof a.base !== 'string') throw new Refusal({ field: 'base', fix: 'edits name the base by the id the listing gave (base: "b3") and its base_version; base: true is for a listing.' });
        if (typeof a.base_version !== 'string') throw new Refusal({ field: 'base_version', fix: 'edits name the base_version the listing gave, so they are never done on a timeline other than the one listed.' });
        if (a.base_version !== base.base_version) throw new Refusal({ field: 'base_version', fix: `base ${base.id} is not the timeline those items were listed from: list the timeline again.` }, 409);
      }
      const job = base ? { base: base.id, file: base.file, sha256: base.sha256 } : null;
      if (base && a.ranges === undefined && a.edits === undefined) {
        if (a.name !== undefined) throw new Refusal({ field: 'name', fix: 'a name is for an export: give ranges (a version) or edits with it, or leave name out to list the base.' });
        const other = Object.keys(a).find((k) => !['project', 'base', 'base_version'].includes(k));
        if (other) throw new Refusal({ field: other, fix: `${other} is not a field of export_fcpxml with a base: give ranges (a version) or edits (with base_version), or base alone to list it.` });
        const r = await withHolds(a.project, { op: 'list', ...job });
        return { base: baseShown(base), base_version: base.base_version, items: r.items, version: r.version, line: `${base.line} Give ranges (a version) or edits of these items, with base "${base.id}" and base_version "${base.base_version}", to export over it.` };
      }
      if (!isStr(a.name) || !/^[\w .-]{1,80}$/.test(a.name)) throw new Refusal({ field: 'name', fix: 'name is a short file name: letters, digits, spaces, dots and dashes, e.g. "rough cut 1".' });
      if (!base && (!Array.isArray(a.ranges) || !a.ranges.length)) throw new Refusal({ field: 'ranges', fix: 'ranges lists what goes in, in order: claim ids ("c12"), observation ids ("o40"), range URIs, or {"asset", "in", "out"}.' });
      if (a.ranges !== undefined && (!Array.isArray(a.ranges) || !a.ranges.length)) throw new Refusal({ field: 'ranges', fix: 'ranges lists what goes in, in order: claim ids ("c12"), observation ids ("o40"), range URIs, or {"asset", "in", "out"}.' });
      checkShape({ title: a.title, event: a.event, labels: a.labels }, 'export');
      const getAsset = (id) => (store.inProject(a.project, id) ? store.getAsset(id) : null);
      const clips = (a.ranges ?? []).map((r, i) => {
        const field = `ranges[${i}]`;
        let about = null;
        let note = null;
        if (typeof r === 'string' && /^[co]\d+$/.test(r)) {
          const rec = r.startsWith('c') ? store.getClaim(r) : store.getObservation(r);
          const refused = rec?.project === a.project ? refusedRecord(rec) : 404;
          if (refused === 403) throw new Refusal({ field, fix: `${r} is about media the owner holds; it is not exported.` }, 403);
          if (refused) throw new Refusal({ field, fix: `${r} is not a record of project ${a.project}.` }, 404);
          if (!rec.about?.in) throw new Refusal({ field, fix: `${r} is not about a range of an asset.` });
          about = rec.about;
          note = `cut0 ${r}`;
        } else {
          const uriM = base && typeof r === 'string' ? /^cut0:\/\/range\/([^/]+)\/(\d+(?:\/\d+)?s?)-(\d+(?:\/\d+)?s?)$/.exec(r) : null;
          const explicit = uriM ? { asset: uriM[1], in: uriM[2], out: uriM[3] }
            : (base && r && typeof r === 'object' && !Array.isArray(r) && (r.in !== undefined || r.out !== undefined) ? r : null);
          if (explicit) {
            const a0 = typeof explicit.asset === 'string' && ASSET_ID.test(explicit.asset) ? getAsset(explicit.asset) : null;
            if (!a0) throw new Refusal({ field, fix: `asset ${JSON.stringify(explicit.asset)} is not in project ${a.project}: find asset ids with find or read("cut0://project/${a.project}").` }, 404);
            const grid = gridOf(a0);
            if (!grid) throw new Refusal({ field, fix: `${a0.id} is a ${a0.type}: ranges apply to video, sound and sequences only. Use "cut0://asset/${a0.id}" as the subject.` });
            const ri = readTime(explicit.in); const ro = readTime(explicit.out);
            if (!ri || !ro) throw new Refusal({ field, fix: 'in and out are seconds from the start of the asset, as numbers (3.5) or exactly ("7007/2000"), with out after in.' });
            if (ro.cmp(ri) <= 0) throw new Refusal({ field, fix: 'in is a time from 0 on, and out later than in.' });
            const dur = seconds(a0.media?.duration_exact ?? a0.duration_exact ?? a0.duration ?? 0);
            if (ro.sub(dur).toNumber() > 2 / grid.toNumber() + 0.001) throw new Refusal({ field, fix: `out ${round6(ro.toNumber())} s is past the end of ${a0.id} (${a0.duration} s).` });
            about = { asset: a0.id, in: ri.toString(), out: ro.toString() };
            note = `cut0 cut0://range/${a0.id}/${about.in}-${about.out}`;
          } else {
            const s = parseSubject(r, { project: a.project, getAsset, extraFields: ['audioStart', 'audioDuration'] }, field);
            if (!s.about?.in) {
              const asset = getAsset(s.about?.asset);
              if (!asset) throw new Refusal({ field, fix: 'give a range, not the whole project.' });
              about = { asset: asset.id, in: '0', out: String(asset.duration) };
            } else about = s.about;
            note = `cut0 ${s.subject}`;
          }
        }
        const asset = getAsset(about.asset);
        const src = store.assetPaths(about.asset, a.project)[0]?.path;
        if (!asset || !src) throw new Refusal({ field, fix: `asset ${about.asset} is not in project ${a.project}.` }, 404);
        const split = {};
        for (const k of ['audioStart', 'audioDuration']) {
          if (r?.[k] === undefined) continue;
          split[k] = readTime(r[k]);
          if (split[k] === null) throw new Refusal({ field: `${field}.${k}`, fix: `${k} is seconds on the asset, like in and out: a number or an exact time like "1001/30000".` });
        }
        return { asset, src, in: about.in, out: about.out, note, name: a.labels?.[i], ...split, held: store.holdOf(asset.id, src) };
      });
      let text; let info; let format; let made = null; let sha;
      if (base) {
        const media = new Map();
        const want = (id, field) => {
          if (typeof id !== 'string' || media.has(id)) return;
          const asset = getAsset(id);
          const src = asset && store.assetPaths(id, a.project)[0]?.path;
          if (!src) return;
          if (wholly(asset.id)) throw new Refusal({ field, fix: `${asset.id} is held by the owner; it is not exported.` }, 403);
          media.set(id, { asset, src });
        };
        (Array.isArray(a.edits) ? a.edits : []).forEach((e, i) => { if (e?.op === 'insert') want(e.asset, `edits[${i}].asset`); });
        clips.forEach((c, i) => want(c.asset.id, `ranges[${i}]`));
        try {
          made = await withHolds(a.project, a.edits !== undefined
            ? { op: 'edits', ...job, edits: a.edits, media: [...media] }
            : { op: 'version', ...job, media: [...media], ranges: clips.map((c) => ({ asset: c.asset.id, in: String(c.in), out: String(c.out), ...(c.audioStart !== undefined ? { audioStart: String(c.audioStart) } : {}), ...(c.audioDuration !== undefined ? { audioDuration: String(c.audioDuration) } : {}) })) });
        } catch (e) {
          if (e instanceof Refusal && a.edits !== undefined && e.status !== 503) throw new Refusal([...e.problems, { field: 'base', fix: 'or export without a base: the plain export writes ranges as they are, without the timeline\'s titles and effects.' }], e.status);
          throw e;
        }
        ({ text, sha256: sha } = made);
        format = `FCPXML ${/<fcpxml\s[^>]*version="([^"]+)"/.exec(text)?.[1] ?? ''}`;
        const m = made.info;
        const unlaid = m.unread.map((u) => `${u.count} ${u.what}${u.count === 1 ? '' : 's'}`);
        info = {
          base: base.id, base_sha256: base.sha256, edits: m.edits, made: m.made, notes: m.notes, carried: m.carried ?? [], clips: m.laid, duration: m.duration, rate: m.rate, stale: base.stale,
          ...(unlaid.length ? { not_laid: [`what cut0 cannot play here, black and silent in this preview: ${unlaid.join(', ')}`] } : {}),
        };
      } else {
        ({ text, info } = buildFcpxml({ title: a.title ?? a.name, event: a.event ?? `cut0 ${a.project}`, clips, rate: a.rate }));
        format = 'FCPXML 1.14';
        sha = crypto.createHash('sha256').update(text).digest('hex');
      }
      const ours = new Map();
      const isOurs = (id) => { if (!ours.has(id)) ours.set(id, !!getAsset(id)); return ours.get(id); };
      const ranges = base
        ? made.info.played.filter((r) => isOurs(r.asset)).map((r) => ({ asset: r.asset, in_s: readTv(r.in).toNumber(), out_s: readTv(r.out).toNumber() }))
        : clips.map((c) => ({ asset: c.asset.id, in_s: seconds(c.in).toNumber(), out_s: seconds(c.out).toNumber() }));
      const secs = (x) => readTv(x).toNumber();
      const over = base ? {
        length: secs(made.info.duration), unread: made.info.unread,
        shots: made.info.shots.map((x) => ({ where: `${x.item} (${x.kind}) at ${round6(secs(x.at))} s`, length_s: secs(x.duration) })),
      } : {};
      const turn = () => (base ? new Promise((go) => setImmediate(go)) : null);
      await turn();
      const most = ctx.budget?.exports;
      if (Number.isInteger(most)) {
        const mine = rulings.madeBy(ctx.lane);
        const splits = (x) => ((x.clips ?? []).some((c) => c.audio) ? JSON.stringify(x.clips.map((c) => c.audio ?? null)) : '');
        const same = mine.find((x) => x.project === a.project && x.info && splits(x.info) === splits(info) && rulings.samePlayed(info, x.info));
        if (same) {
          throw new Refusal({ field: 'ranges', code: 'same-version', fix: `${base ? 'this export makes' : 'these ranges make'} the same version as ${same.id}, which this run made already as "${same.name}". A version needs ranges of its own; if the change cannot be made with ranges alone, say so in your done line instead.` }, 409);
        }
        if (mine.length >= most) {
          rulings.refused(ctx.lane, 'versions');
          throw new Refusal({ field: 'budget', code: 'versions-made', fix: `${ctx.lane} has made ${mine.length} of the ${most} version${most === 1 ? '' : 's'} the plan the owner agreed to allows. Do not export again: end with your done line. The owner starts a new run for more.` }, 409);
        }
      }
      const against = rulings.broken(a.project, info, ctx.lane, over);
      if (against.length) {
        const t = rulings.refused(ctx.lane, 'noes', against.map((x) => x.ruling));
        const run = Number.isInteger(ctx.budget?.exports);
        const then = !run ? '' : t.noes >= ASK_AFTER ? ` This run has had ${t.noes} exports refused for the owner's standing noes: it ends here and asks the owner.`
          : ` After ${ASK_AFTER} exports refused for the owner's standing noes, dry runs included, the run ends and asks the owner.`;
        throw new Refusal(against.map((x) => ({
          field: x.field, code: 'standing-no', ruling: x.ruling,
          fix: `${x.ruling}: the owner said no to this change, and that no stands. Leave the change out of this version, or end without exporting and say that the owner must allow ${x.ruling} for this run.${then}`,
        })), 409);
      }
      if (a.dry_run === true) {
        await turn();
        const checked = checks.run(a.project, ranges, { whole: true, ...over });
        const what = base ? `the owner's timeline (base ${base.id}) with ${plural(made.info.edits, 'edit')}` : `${info.clips.length} clips, ${round6(info.duration_s)} s at ${info.rate_name} fps`;
        return {
          dry_run: true, written: false, name: a.name, format, ...(base ? { base: base.id, base_version: base.base_version, edits: made.edits, notes: made.info.notes } : { rate: info.rate_name, duration_s: round6(info.duration_s), clips: info.clips.length, warnings: info.warnings }),
          ...(checked.checks ? { checks: checked } : {}),
          line: `Checked "${a.name}": ${what}. Nothing was written, and a dry run is not an export.${checks.line(checked)}`,
        };
      }
      const dir = path.join(exportDir, a.project);
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      const file = path.join(dir, `${a.name.replace(/\s+/g, '-')}-${Date.now()}.fcpxml`);
      const part = partOf(file);
      let ev;
      try {
        await fsp.writeFile(part, text, { mode: 0o600 });
        exportStep('written');
        await turn();
        ev = store.recordExport(env(ctx), a.project, { name: a.name, file, sha256: sha, info: { ...info, format } });
      } catch (e) {
        await fsp.rm(part, { force: true });
        throw e;
      }
      exportStep('recorded');
      await fsp.rename(part, file);
      await turn();
      const checked = checks.run(a.project, ranges, { whole: true, ...over });
      const opens = `The owner opens it from the board (${origin}/#/x/${ev.ref}).`;
      if (base) {
        const m = made.info;
        return {
          id: ev.ref, name: a.name, format, base: base.id, base_version: base.base_version, edits: made.edits, made: m.made, notes: m.notes, carried: m.carried ?? [], stale: base.stale, sha256: sha,
          ...(checked.checks ? { checks: checked } : {}),
          line: `Exported "${a.name}" as ${ev.ref}: the owner's timeline (base ${base.id}) with ${plural(m.edits, 'edit')}${m.notes.length ? `; ${m.notes.join(' ')}` : ''}. ${base.stale ? `Base ${base.id}: ${STALE_LINE}. ` : ''}${opens}${checks.line(checked)}${checked.unchecked?.length ? ` Checks ${checked.unchecked[0].words}.` : ''}`,
        };
      }
      return {
        id: ev.ref, name: a.name, format, rate: info.rate_name, duration_s: round6(info.duration_s), clips: info.clips.length, warnings: info.warnings, sha256: sha,
        ...(checked.checks ? { checks: checked } : {}),
        line: `Exported "${a.name}" as ${ev.ref}: ${info.clips.length} clips, ${round6(info.duration_s)} s at ${info.rate_name} fps. ${NO_BASE_LINE} ${opens}${checks.line(checked)}`,
      };
    },

    // A screenshot or frame to the clip and time it came from (frame-lookup.mjs).
    async frame_lookup(ctx, a = {}) {
      need(ctx, 'read');
      return ingest.frames.forAgent(a, { footage, lane: ctx.lane });
    },

    // A short clip for the owner (previews.mjs): the agent gets its id and what it does not show.
    preview(ctx, a = {}) {
      need(ctx, 'read');
      if (!previews) throw new Refusal({ field: 'tool', fix: 'previews are not set up on this daemon.' }, 404);
      return previews.request(a, { lane: ctx.lane });
    },

    async listen(ctx, a = {}) {
      need(ctx, 'propose');
      if (!listener) throw new Refusal({ field: 'tool', fix: 'listening is not set up on this daemon.' }, 404);
      const text = JSON.stringify(a ?? {});
      let plain = text;
      for (let i = 0; i < 3; i++) { try { plain = decodeURIComponent(plain); } catch { plain = plain.replace(/%([0-9a-f]{2})/gi, (m, h) => String.fromCharCode(parseInt(h, 16))); } }
      if (store.activity.carries?.(text) || store.activity.carries?.(plain)) throw new Refusal({ field: 'arguments', fix: 'the arguments carry a key cut0 keeps secret: leave it out.' });
      return listener.request(ctx, a);
    },

    relay(ctx, a = {}) {
      need(ctx, 'relay');
      const bad = unknownFields(a, [
        'post', 'text', 'chat_time', 'option', 'yes', 'project', 'about', 'context', 'class',
        'precedent', 'practice', 'identity', 'outlet', 'placement', 'override', 'arc', 'series', 'reference',
      ], { what: 'relay', skip: ['author', 'words'] });
      if (bad.length) throw new Refusal(bad);
      const voice = { actor: 'relayed', type: 'agent', relayed_by: ctx.lane };
      // The owner's ruling or rule from chat, as a precedent; or how a guide's step went, as practice.
      if (a.precedent !== undefined || a.practice !== undefined) {
        const what = a.precedent !== undefined ? 'precedent' : 'practice';
        checkShape(a[what], what);
        if (what === 'precedent') {
          const r = store.addPrecedent(voice, a.project, a.precedent);
          return { id: r.id, duplicate: r.duplicate, line: `${r.duplicate ? 'Already recorded' : 'Recorded'} the owner's words as precedent ${r.id} (author relayed).` };
        }
        const r = store.addPractice(voice, a.project, a.practice);
        return { event: r.event, line: `Recorded how the step went (event ${r.event}, author relayed).` };
      }
      // An identity, outlet, placement, override, arc, series or reference in the owner's words.
      const lv = graph.relayKey(a);
      if (lv) { checkShape(a[lv], lv); return graph.relayLevel(voice, lv, a[lv]); }
      checkShape({ text: a.text, context: a.context }, 'relay');
      if (a.post !== undefined) {
        const ev = store.relay(ctx.lane, a);
        return { id: ev.id, line: `Relayed the owner's chat words on ${a.post} (event ${ev.id}, author relayed).` };
      }
      const ev = store.words(voice, a);
      return { id: ev.ref, line: `Recorded the owner's words as ${ev.ref} (author relayed).` };
    },

    film_parts(ctx, a = {}) {
      need(ctx, 'propose');
      sameLane(ctx, a);
      const bad = unknownFields(a, ['project', 'parts', 'patch', 'replace', 'prior_routes', 'lane'], { what: 'film_parts' });
      if (bad.length) throw new Refusal(bad);
      checkShape(a, 'film_parts');
      const project = a.project;
      checkProjectId(project, 'project');
      store.needProject(project);
      const plan = a.patch !== undefined
        ? planFilmPatch(store, project, a, { owner: false })
        : planFilmParts(store, project, a, { owner: false });
      const res = store.addFilmParts(env(ctx), project, plan);
      const verb = plan.patch_mode ? 'Patched' : 'Grouped';
      return {
        project,
        scenes: res.scenes,
        branches: res.branches,
        claims: res.claims,
        prior_routes: res.prior_routes,
        line: `${verb} ${res.scenes.length} scene${res.scenes.length === 1 ? '' : 's'} and ${res.branches.length} version${res.branches.length === 1 ? '' : 's'} in ${project}.`,
      };
    },
  };

  // ---------- read ----------

  function readUri(uri, bound = null) {
    if (typeof uri !== 'string' || !uri.startsWith('cut0://')) throw new Refusal({ field: 'uri', fix: 'uri is a cut0:// address, e.g. "cut0://projects", "cut0://project/<id>", "cut0://asset/<id>", "cut0://range/<asset>/<in>-<out>", "cut0://claim/<id>".' });
    gate.uri(uri, bound);
    let m;
    if (uri === 'cut0://projects') return { uri, projects: store.listProjects().filter((p) => !bound || p.id === bound).map((p) => ({ ...p, uri: `cut0://project/${p.id}` })) };
    if (bound && uri === 'cut0://identities') return { uri, identities: store.listIdentities().filter((x) => x.id === placementOf(store.db, bound)?.identity) };
    if ((m = /^cut0:\/\/project\/([^/]+)$/.exec(uri))) {
      const p = store.needProject(m[1]) && store.getProject(m[1]);
      // A job's ref is an asset id, a post id or, for a scan, the folder: only ids go out.
      const all = store.jobSummary(p.id);
      const jobs = { ...all, running: all.running.map((j) => ({ id: j.id, kind: j.kind, progress: j.progress, ...(/^(a[0-9a-f]{16}|p\d+)$/.test(j.ref ?? '') ? { ref: j.ref } : {}) })) };
      return {
        uri, project: p, ingest: { ...jobs, line: jobs.idle ? `ingest idle: ${jobs.finished} of ${jobs.total} jobs finished` : `ingest running: ${jobs.finished} of ${jobs.total} jobs finished` },
        folders: store.folders(p.id).length, assets: store.listAssets(p.id).map((a) => ({ id: a.id, type: a.type, duration: a.duration ?? null, uri: `cut0://asset/${a.id}` })),
        exports: store.listExports(p.id).map((x) => ({ id: x.id, name: x.name, time: x.time, clips: x.clips?.length ?? null })),
        open_decisions: store.queue(p.id).map((x) => ({ id: x.id, title: x.title })),
      };
    }
    if ((m = /^cut0:\/\/asset\/([^/]+)$/.exec(uri))) {
      const a = ASSET_ID.test(m[1]) ? store.getAsset(m[1]) : null;
      if (!a) throw new Refusal({ field: 'uri', fix: `no asset ${m[1]}.` }, 404);
      const project = bound ?? store.assetPaths(a.id)[0]?.project;
      const hold = heldOf(a.id);
      const obs = store.listObservations({ asset: a.id, project, full: true }).map((o) => underHold(o, hold, muted)).filter(Boolean);
      const moments = obs.filter((o) => o.name === 'segment.moment').map((o) => ({ id: o.id, in_s: o.about.in_s, out_s: o.about.out_s, why: o.value.why, speech: o.value.speech, uri: `cut0://range/${a.id}/${o.about.in}-${o.about.out}` }));
      const speech = obs.filter((o) => o.name === 'speech.text').map((o) => observationView(o, { full: true })).filter(Boolean);
      return {
        uri, project, asset: assetView(a, project),
        observations: obs.filter((o) => !['segment.moment', 'speech.text'].includes(o.name)).map((o) => observationView(o)).filter(Boolean),
        moments, speech: speech.map((s) => (s.withheld ? { id: s.id, about: s.about, withheld: s.withheld } : { id: s.id, about: s.about, text: s.value.text })),
        claims: store.listClaims({ project, asset: a.id }).map(claimView).filter(Boolean),
      };
    }
    if ((m = /^cut0:\/\/range\/([^/]+)\/(\d+(?:\/\d+)?s?)-(\d+(?:\/\d+)?s?)$/.exec(uri))) {
      const a = ASSET_ID.test(m[1]) ? store.getAsset(m[1]) : null;
      if (!a) throw new Refusal({ field: 'uri', fix: `no asset ${m[1]}.` }, 404);
      const project = bound ?? store.assetPaths(a.id)[0]?.project;
      const s = parseSubject({ asset: a.id, in: m[2], out: m[3] }, { project, getAsset: () => a }, 'uri');
      const lo = seconds(s.about.in).toNumber();
      const hi = seconds(s.about.out).toNumber();
      const hold = heldOf(a.id);
      const obs = store.listObservations({ asset: a.id, project, full: true }).map((o) => underHold(o, hold, muted)).filter(Boolean);
      const within = (t) => t >= lo && t < hi;
      const loud = obs.find((o) => o.name === 'loudness.momentary')?.value;
      const lv = loud ? loud.values.filter((v, k) => within(loud.t0 + k * loud.step - 0.2) && v > -120) : [];
      const mot = obs.find((o) => o.name === 'motion.ydif')?.value;
      const mv = mot ? mot.values.filter((v, k) => k > 0 && within(mot.times[k])) : [];
      const held = obs.find((o) => o.name === 'motion.held')?.value?.frames?.filter((f) => within(f.t)) ?? [];
      const frames = obs.find((o) => o.name === 'vision.frames')?.value?.frames?.filter((f) => within(f.t)) ?? [];
      const sound = obs.find((o) => o.name === 'sound.windows')?.value?.windows?.filter((w) => within(w.t + w.d / 2)) ?? [];
      const overlap = (o) => o.about?.in_s < hi && o.about?.out_s > lo;
      const beats = obs.find((o) => o.name === 'music.beats')?.value;
      const spans = (name) => obs.filter((o) => o.name === name && overlap(o)).map((o) => ({ id: o.id, in_s: o.about.in_s, out_s: o.about.out_s, ...o.value }));
      return {
        uri: s.subject, asset: a.id, in: s.about.in, out: s.about.out, in_s: round6(lo), out_s: round6(hi),
        loudness: lv.length ? { max: Math.max(...lv), mean: round6(10 * Math.log10(lv.reduce((x, v) => x + 10 ** (v / 10), 0) / lv.length)), unit: 'LUFS momentary' } : null,
        motion: mv.length ? { mean: round6(mv.reduce((x, v) => x + v, 0) / mv.length), max: Math.max(...mv), held_frames: held } : null,
        sound: sound.length ? { speech: round6(sound.filter((w) => w.speech >= 0.5).length / sound.length), labels: [...new Set(sound.flatMap((w) => w.top.map((t) => t[0])))].slice(0, 8) } : null,
        vision: frames.length ? { people_max: Math.max(...frames.map((f) => f.people ?? 0)), labels: [...new Set(frames.flatMap((f) => (f.labels ?? []).map((l) => l[0])))].slice(0, 8) } : null,
        moments: obs.filter((o) => o.name === 'segment.moment' && overlap(o)).map((o) => ({ id: o.id, in_s: o.about.in_s, out_s: o.about.out_s, why: o.value.why })),
        music: beats ? { beats: beats.beats.filter(within), downbeats: beats.downbeats.filter(within), sections: spans('music.section'), marks: spans('music.mark') } : null,
        speech: obs.filter((o) => o.name === 'speech.text' && overlap(o)).map((o) => observationView(o, { full: true })).filter(Boolean)
          .map((v) => (v.withheld ? { id: v.id, about: v.about, withheld: v.withheld } : { id: v.id, about: v.about, text: v.value.text })),
        claims: store.listClaims({ project, asset: a.id, overlap: [lo, hi] }).map(claimView).filter(Boolean),
        owner_words: store.listOwnerWords({ project, asset: a.id, overlap: [lo, hi] }).map(wordsView).filter(Boolean),
      };
    }
    if ((m = /^cut0:\/\/observation\/(o\d+)$/.exec(uri))) {
      const o = store.getObservation(m[1]);
      const refused = refusedRecord(o);
      if (refused === 403) throw new Refusal({ field: 'uri', fix: `${m[1]} is about media the owner holds; it is not shared.` }, 403);
      if (refused) throw new Refusal({ field: 'uri', fix: `no observation ${m[1]}.` }, 404);
      return { uri, observation: observationView(o, { full: true }) };
    }
    if ((m = /^cut0:\/\/claim\/(c\d+)$/.exec(uri))) {
      const refused = refusedRecord(store.getClaim(m[1]));
      if (refused === 403) throw new Refusal({ field: 'uri', fix: `${m[1]} is about media the owner holds; it is not shared.` }, 403);
      if (refused) throw new Refusal({ field: 'uri', fix: `no claim ${m[1]}.` }, 404);
      const c = claimView(store.getClaim(m[1]));
      // What counts on the subject, for each predicate, as far as this reader may see: class N never,
      // class P only when shared, nothing about held media.
      const current = {};
      for (const [pred, v] of Object.entries(store.currentValues(c.project, c.subject, { classes: ['D', 'P'] }))) {
        const other = store.getClaim(v.claim);
        current[pred] = claimView(other) ? v : { claim: v.claim, ...claimWithheld(other) };
      }
      return { uri, claim: c, verdicts: store.verdictsOn(c.id), current };
    }
    if ((m = /^cut0:\/\/post\/(p\d+)$/.exec(uri))) {
      const p = store.getPost(m[1]);
      if (!p) throw new Refusal({ field: 'uri', fix: `no post ${m[1]}.` }, 404);
      return { uri, post: postView(p) };
    }
    if ((m = /^cut0:\/\/run\/(r\d+)$/.exec(uri))) {
      const r = store.getRun(m[1]);
      const refused = refusedRecord(r);
      if (refused === 403) throw new Refusal({ field: 'uri', fix: `${m[1]} measured media the owner holds; it is not shared.` }, 403);
      if (refused) throw new Refusal({ field: 'uri', fix: `no run ${m[1]}.` }, 404);
      return { uri, run: r };
    }
    if ((m = /^cut0:\/\/export\/(x\d+)$/.exec(uri))) {
      const x = store.getExport(m[1]);
      if (!x) throw new Refusal({ field: 'uri', fix: `no export ${m[1]}.` }, 404);
      const { file, ...rest } = x;
      return { uri, export: rest };
    }
    const story = graph.read(uri, bound);
    if (story) return story;
    throw new Refusal({ field: 'uri', fix: `${uri} is not a cut0 address this door knows. Try "cut0://projects".` }, 404);
  }

  return {
    tools,
    bases,
    // Run one tool for a caller. Results pass the output filter; refusals have file paths blanked.
    call(name, ctx, args) {
      const bound = boundOf(ctx);
      if (bound && BOUND_DEFAULT.includes(name) && (args === undefined || (args && typeof args === 'object' && !Array.isArray(args) && args.project === undefined))) args = { ...(args ?? {}), project: bound };
      return track(ctx, typeof name === 'string' ? (store.activity.unsecret?.(name) ?? name).slice(0, 64) : 'unknown', name === 'frame_lookup' ? argsForLog(args) : name === 'listen' ? listenArgsForLog(args) : args, async () => {
        if (typeof name !== 'string' || !Object.hasOwn(tools, name)) throw new Refusal({ field: 'tool', fix: `no tool ${name}. Tools: ${Object.keys(tools).join(', ')}.` }, 404);
        gate.tool(name, boundOf(ctx));
        if (Array.isArray(ctx?.tools) && !ctx.tools.includes(name)) {
          throw new Refusal({ field: 'tool', fix: `your token for ${ctx.lane} is limited to ${ctx.tools.join(', ')}; ${name} is not allowed.` }, 403);
        }
        if (args !== undefined && (!args || typeof args !== 'object' || Array.isArray(args))) throw new Refusal({ field: 'arguments', fix: `${name} takes an object.` });
        if (store.activity.carries?.(JSON.stringify(args ?? {}))) throw new Refusal({ field: 'arguments', fix: 'the arguments carry a key cut0 keeps secret: leave it out.' });
        if (bound && args?.project !== undefined && args.project !== bound) throw new Refusal({ field: 'project', fix: `this token works in project ${bound} alone.` }, 403);
        try {
          if (TOOL_KINDS[name] === 'write') landsOf(ctx, name, args ?? {});
          const run = () => tools[name](ctx, args ?? {});
          return guard(await (name === 'export_fcpxml' ? inTurn(ctx?.lane ?? '', run) : run()));
        } catch (e) {
          throw redact(e);
        }
      });
    },
    boundOf,
    gate,
    read: (ctx, uri) => track(ctx, 'read', { uri }, () => {
      need(ctx, 'read');
      if (Array.isArray(ctx?.tools) && !ctx.tools.includes('read')) {
        throw new Refusal({ field: 'tool', fix: `your token for ${ctx.lane} is limited to ${ctx.tools.join(', ')}; read is not allowed.` }, 403);
      }
      try { return guard(readUri(uri, boundOf(ctx))); } catch (e) { throw redact(e); }
    }),
    // A call that is not a door tool (an import, a backup), added to the activity log the same way.
    track,
    route(ctx, method, p, body) {
      const kind = ROUTE_KINDS[`${method} ${p}`];
      if (!kind) throw new Refusal({ field: 'route', fix: `${method} ${p} is not a route of the agents' API.` }, 404);
      if (kind === 'write') landsOf(ctx, `${method} ${p}`, body);
    },
    toolsFor: (ctx) => Object.keys(TOOL_SCOPES).filter((t) => ctx?.scopes?.includes(TOOL_SCOPES[t]) && (!Array.isArray(ctx?.tools) || ctx.tools.includes(t))),
    guard,
    rulings,
    // Error text with every file path and name blanked, for replies to unexpected failures.
    scrub,
    nValues,
    // Lane tokens: only a caller with the tokens scope mints or revokes them.
    mint(ctx, a = {}, opts = {}) { return track(ctx, 'token_mint', a, () => mintToken(ctx, a, opts)); },
    revoke(ctx, a = {}) { return track(ctx, 'token_revoke', a, () => revokeTokens(ctx, a)); },
  };

  // Lane tokens: only a caller with the tokens scope mints or revokes them. A mint may declare the
  // model the lane runs on; it is kept in the activity log, for the lane's profile. The lane joins
  // as its role (the lane's name unless one is given), with the title of its work and the minter's
  //
  function live(t) { return !t.revoked && !(t.expires && Date.parse(t.expires) <= Date.now()); }
  function mayManage(ctx, lane) {
    const first = store.tokens().find((t) => t.lane === lane);
    if (ctx.lane !== 'lead' && first && first.by !== ctx.lane && lane !== ctx.lane) {
      throw new Refusal({ field: 'lane', fix: `${lane} was minted by another lane: only that lane or the lead mints or revokes its tokens.` }, 403);
    }
  }
  function mintToken(ctx, { lane, scopes = LANE_SCOPES, budget = {}, note, model, role, title, goal, project, scene, thread } = {}, { allowChat = false } = {}) {
    need(ctx, 'tokens');
    if (model !== undefined && !(typeof model === 'string' && model.length <= 120)) throw new Refusal({ field: 'model', fix: 'model is the name of the model the lane runs on, up to 120 characters.' });
    checkLane(lane);
    // run-<n> lanes are cut0's own runs (runner.mjs), each minted its token when it starts.
    if (/^run-/.test(lane)) throw new Refusal({ field: 'lane', fix: 'lanes named run-... are cut0\'s own Ask and Agent runs: pick another name.' });
    if (!allowChat && /^chat-\d+$/.test(lane)) throw new Refusal({ field: 'lane', fix: 'lanes named chat-<n> are reserved for chats connected from the board: pick another name.' }, 403);
    if (lane === 'lead') throw new Refusal({ field: 'lane', fix: 'lead is the lead\'s own lane: cut0 makes its token when it starts. Pick another name.' }, 403);
    const bad = [].concat(scopes).filter((s) => !SCOPES.includes(s));
    if (bad.length) throw new Refusal({ field: 'scopes', fix: `unknown scopes ${bad.join(', ')}; scopes are ${SCOPES.join(', ')}.` });
    const wider = [].concat(scopes).filter((s) => !ctx.scopes.includes(s));
    if (wider.length) throw new Refusal({ field: 'scopes', fix: `a token grants only scopes its minter has: ${wider.join(', ')} ${wider.length === 1 ? 'is' : 'are'} not in ${ctx.lane}'s token.` }, 403);
    mayManage(ctx, lane);
    if (store.tokens().some((t) => t.lane === lane && live(t))) {
      throw new Refusal({ field: 'lane', fix: `${lane} has a live token: revoke it first (cut0 token revoke --lane ${lane}), then mint a new one.` }, 409);
    }
    if (ctx.lane !== 'lead') {
      const trees = treesOf(store);
      const head = trees.headOf(ctx.lane);
      if (trees.liveUnder(head) >= LANES_LIVE) {
        throw new Refusal({ field: 'lane', fix: `the lanes minted from ${head}, and from those in turn, hold ${LANES_LIVE} live lanes: revoke one first (cut0 token revoke --lane <name>).` }, 429);
      }
      if (trees.mintsSince(head, Date.now() - 3600000) >= MINTS_PER_HOUR) {
        throw new Refusal({ field: 'lane', fix: `the lanes minted from ${head}, and from those in turn, minted ${MINTS_PER_HOUR} lanes in the last hour, the most: mint again later, or ask the lead to.` }, 429);
      }
    }
    if (budget !== undefined && (!budget || typeof budget !== 'object' || Array.isArray(budget) || Object.keys(budget).some((k) => !Object.hasOwn(DEFAULT_BUDGET, k)))) {
      throw new Refusal({ field: 'budget', fix: `budget is an object of counts: ${Object.keys(DEFAULT_BUDGET).join(', ')}, each at most the minter's own. A count that is not a whole number counts as 0.` });
    }
    const own = budgetOf(ctx.budget);
    const granted = Object.fromEntries(Object.entries(budgetOf(budget)).map(([k, v]) => [k, Math.min(v, own[k])]));
    const joining = { role: checkRole(role ?? lane), title: checkTitle(title), goal: checkTitle(goal, 'goal') };
    for (const [k, v] of Object.entries(joining)) checkShape(v, k);
    const work = workFor(store, project, { scene, thread });
    if (project !== undefined) store.needProject(project);
    return store.atomic(() => {
      const minted = store.mintToken(env(ctx), { lane, scopes: [].concat(scopes), budget: granted, note: note ?? `minted by ${ctx.lane}` });
      const joined = store.joinRole({ role: joining.role, lane, source: 'mint', by: ctx.lane, team: { id: ctx.lane, title: joining.goal }, title: joining.title, project: project ?? null });
      if (work) giveWork(store, lane, project, work, { by: ctx.lane });
      else if (store.workOf(lane)?.scene || store.workOf(lane)?.thread) giveWork(store, lane, store.workOf(lane).project, {}, { by: ctx.lane });
      return { ...minted, role: joined.role, ...(joined.known ? { known_roles: joined.known } : {}), ...(work ? { work: { project, ...work } } : {}) };
    });
  }
  function revokeTokens(ctx, { lane, token } = {}) {
    need(ctx, 'tokens');
    if (!token) {
      if (lane === 'lead' && ctx.lane !== 'lead') throw new Refusal({ field: 'lane', fix: 'only the lead revokes the lead\'s token.' }, 403);
      mayManage(ctx, lane);
    }
    return store.atomic(() => {
      const of = token ? store.tokenFor(token)?.lane : lane;
      const was = store.tokens().some((t) => t.lane === of && live(t));
      store.revokeTokens(env(ctx), { lane, token });
      const lives = new Set(store.tokens().filter(live).map((t) => t.lane));
      const under = of && of !== 'lead' && !lives.has(of) ? treesOf(store).under(of).filter((l) => lives.has(l)) : [];
      for (const l of under) store.revokeTokens(env(ctx), { lane: l });
      const lanes = `${under.length} live lane${under.length === 1 ? '' : 's'} minted under`;
      const line = token ? `Revoked that token${under.length ? ` and every token of the ${lanes} ${of}` : ''}.` : `Revoked every token of ${lane}${under.length ? ` and of the ${lanes} it` : ''}.`;
      return { line, ended: (was && !lives.has(of) ? 1 : 0) + under.length };
    });
  }
}

export { DAEMON };
