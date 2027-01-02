// The door: everything an agent can do, the same over MCP, the HTTP API and the CLI. The lane comes
// from the caller's token, never from the request body. Every result passes an output filter
// (door-filter.mjs): class N (file paths, proxies, posters) never appears in anything an agent
// receives, a field that would carry one is replaced with "[withheld: path]", class P (transcript
// lines) goes out only when the owner has shared speech for that project, and nothing derived from
// held media goes out at all. What agents write is refused by its shape when it looks like a path
// or a media file name; it is never compared with the real names, so a refusal says nothing about
// what exists.
import fs from 'node:fs';
import path from 'node:path';
import { standsIn } from './copies.mjs';
import { Refusal, checkLane, isStr, unknownFields, didYouMean } from './refusal.mjs';
import { askFor, strangers, whatTools } from './tool-list.mjs';
import { isKey, keyRefusal } from './own-keys.mjs';
import { agentActor, DAEMON } from './store.mjs';
import { ASSET_ID } from './records.mjs';
import { onThread } from './fcp/export-job.mjs';
import { openGate } from './heavy/gate.mjs';
import { createBases } from './fcp/bases.mjs';
import { createGraphDoor, RECORD_LISTS, LEVEL_LISTS, LEVEL_PROJECT_LISTS } from './door-graph.mjs';
import { withEvents, LANE_BYTES } from './activity.mjs';
import { workFor, giveWork, writeScopeOf, scenesOfWork, checkPlaces } from './scene-work.mjs';
import { argsForLog } from './frame-lookup.mjs';
import { listenArgsForLog } from './listen.mjs';
import { createChecks } from './learning.mjs';
import { checkNotSaid, checkRole, checkTitle } from './roles.mjs';
import { treesOf } from './trees.mjs';
import { createRulings } from './rulings.mjs';
import { BOUND, boundGate } from './bound.mjs';
import { createOwnFilm, shownAgain } from './own-film.mjs';
import { profileKind } from './footage/profile-cache.mjs';
import { FILM } from './scenes.mjs';
import { WITHHELD, looksLikeFile, checkShape, createOutputFilter } from './door-filter.mjs';
import { withoutNames } from './named-clips.mjs';
import { numbersToIds } from './clip-numbers.mjs';
import { LOOP_TOOLS, loopArgsForLog } from './agent-loop/loop.mjs';
import { SPLIT_EDIT_LINE, short, createDoorTools } from './door-tools.mjs';
import { TOOLS, FULL_TOOLS } from './mcp.mjs';
import { isRangeFactInput } from './range-facts-store.mjs';

export { WITHHELD, looksLikeFile, SPLIT_EDIT_LINE, checkShape, DAEMON };

export const SCOPES = ['read', 'propose', 'post', 'ingest', 'export', 'relay', 'tokens'];
export const LANE_SCOPES = ['read', 'propose', 'post', 'export'];
// Ingest reads a folder on the Mac: the lead's, not a lane's.
export const LEAD_SCOPES = [...LANE_SCOPES, 'ingest', 'relay', 'tokens'];
// The mints in an hour of a minting tree (trees.mjs) by lanes other than the lead: its live lanes
// (LANES_LIVE) replaced three times.
export const MINTS_PER_HOUR = 60;
// The live lanes a lane other than the lead may hold: those it minted and those they minted in
// turn. 20 is as many subagents as one Claude Code session runs at once by default.
export const LANES_LIVE = 20;
export const DEFAULT_BUDGET = { posts_per_hour: 120, claims_per_hour: 20000, calls_per_minute: 600, activity_bytes: LANE_BYTES };
// What the program an agent runs in may ask by itself, for each call the agent may make.
const LOOP_PER_CALL = 5;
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

// Which scope each tool needs.
export const TOOL_SCOPES = {
  find: 'read', read: 'read', read_many: 'read', brief: 'read', board_inbox: 'read', lane_resume: 'read', frame_lookup: 'read',
  propose: 'propose', propose_many: 'propose', board_post: 'post', lane_checkpoint: 'post',
  ingest: 'ingest', export_fcpxml: 'export', relay: 'relay',
  preview: 'read', lay_shots: 'read', taste: 'read', look_at_happenings: 'propose', listen: 'propose', film_parts: 'propose', deliver: 'export',
  // What the program an agent runs in asks for by itself (agent-loop/).
  turn_news: 'read', version_faults: 'read', session_brief: 'read',
  show_footage: 'read', open_shown: 'read', look_at_frames: 'read',
};

// Every tool, as a read or a write, and every route of the agents' API (daemon.mjs) the same way, a
// tool route as the tool it carries: columns of the one table bound.mjs keeps (BOUND.writes).
// The fields of each tool that does not check its own, as its schema lists them: one it does not know is
// refused, never passed over, or a misspelt filter would answer with everything.
const FIELDS = Object.fromEntries(TOOLS.filter((t) => ['find', 'brief', 'read', 'board_inbox', 'lane_resume', 'frame_lookup', 'listen'].includes(t.name)).map((t) => [t.name, Object.keys(t.inputSchema.properties ?? {})]));
// A refused call is put right in one more: the refusal names every field no shape has, not the first
// alone, says in one line what to rename or leave out and that nothing was written, and where the shape is.
const ALL_OR_NONE = new Set(['propose', 'propose_many', 'board_post', 'lane_checkpoint', 'film_parts', 'relay']);
function tellMore(e, name, args) {
  if (!(e instanceof Refusal) || e.status !== 422) return e;
  const tool = FULL_TOOLS.find((t) => t.name === name);
  if (!tool) return e;
  if (e.problems.some((p) => p.code === 'unknown-field')) {
    const named = new Set(e.problems.map((p) => p.field));
    const more = strangers(tool.inputSchema, args).filter((x) => !named.has(x.field) && x.name !== 'lane')
      .map((x) => ({ field: x.field.slice(0, 120), code: 'unknown-field', fix: `${x.name.slice(0, 40)} is not a field here.${didYouMean(x.name, x.allowed)} Accepted fields: ${x.allowed.join(', ')}.` }));
    e.problems = [...e.problems, ...more];
  }
  const meant = (p) => (p.code === 'unknown-field' ? /Did you mean (\w+)\?/.exec(p.fix)?.[1] : null);
  // What is missing only because it stands under another name is put right by the renaming.
  const renamed = new Set(e.problems.filter(meant).map((p) => p.field.replace(/\w+$/, meant(p))));
  const some = [...new Set(e.problems.filter((p) => p.code === 'unknown-field' || !renamed.has(p.field))
    .map((p) => (p.code !== 'unknown-field' ? `put ${p.field} right` : meant(p) ? `rename ${p.field} to ${meant(p)}` : `leave out ${p.field}`)))];
  e.mend = (ALL_OR_NONE.has(name) ? 'Nothing was written. ' : '') + (e.problems.some((p) => p.code === 'unknown-field')
    ? `Send it again whole, with this changed: ${some.slice(0, 8).join('; ')}${some.length > 8 ? `; and ${some.length - 8} more` : ''}` : 'Fix and call again');
  e.ask = ['read', 'read_many'].includes(name) ? 'cut0://ask' : askFor(tool, e.problems[0].field);
  return e;
}
export const TOOL_KINDS = Object.fromEntries(Object.keys(BOUND.tools).map((t) => [t, BOUND.writes.tools.includes(t) ? 'write' : 'read']));
export const ROUTE_KINDS = Object.fromEntries(Object.entries(BOUND.routes).filter(([r, how]) => /^\w+ \/(?:api\/(?!owner|board|session)|mcp$)/.test(r) && how !== 'session')
  .map(([r, how]) => [r, BOUND.writes.routes.includes(r) ? 'write' : how === 'tool' || how === 'mcp' ? 'tool' : 'read']));

export function createDoor({
  store, ingest, saidYes = null, dataDir, keyDir = null, origin, footage = [], notes = [], log = () => {}, heavy = openGate,
  // A timeline worked on for an export or a base, on a thread of its own.
  thread = (job) => heavy.answer({ kind: 'a timeline' }, () => onThread(job)),
  previews = null, remakeFor, exportStep = () => {}, bases = createBases({ store, dataDir, keyDir, log, thread }), listener = null,
  workFolders = null, loopTiming = {}, little = () => null, deliver = null, chatView = null, frames = null, filmShape = null, filmCut = null,
}) {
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
  const { nValues, carries, blank, guard, markClean, scrub, redact } = createOutputFilter({ store, dataDir, keyDir, footage, notes, log });
  const graph = createGraphDoor({ store, notes, guard, markClean, previews, dataDir, workFolders, heavy, filmShape, filmCut, compareLinks: (project) => ingest?.compareLinks?.(project) });
  const checks = createChecks({ store });
  const rulings = createRulings({ store, checks });
  // The project a run's token is bound to, or null for a token of no run.
  const boundOf = (ctx) => (typeof ctx?.budget?.project === 'string' ? ctx.budget.project : null);
  const gate = boundGate(store, { previewOf: (id) => { try { return previews?.named({ id }).project ?? null; } catch (e) { if (e instanceof Refusal) return null; throw e; } } });
  // The films a call hears of, or null for all of them (own-film.mjs).
  const { filmsOf } = createOwnFilm({ store });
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
  // in that project (scene-work.mjs writeScopeOf, checkPlaces). Each write tool and write route has a
  // place here; a write with no entry stops the daemon from starting.
  const OWN = 'own';
  const at = (p, k) => (p ? (typeof k === 'number' ? `${p}[${k}]` : `${p}.${k}`) : String(k));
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
  // films: those the call hears of, or null for all; a record of another is nothing that is there.
  function namedIn(a, films) {
    const out = [];
    const there = (x) => !films || (x.asset ? films.some((f) => store.inProject(f, x.asset)) : x.project === null || films.includes(x.project));
    let seen = 0;
    const walk = (v, p, depth) => {
      if (++seen > 20000 || depth > 32) throw new Refusal({ field: p || 'arguments', fix: 'the arguments nest too deep, or hold too much, for cut0 to tell where they land.' }, 413);
      if (typeof v === 'string') { if (v.length <= 600) out.push(...placeOfId(v, p || 'arguments').filter(there)); return; }
      if (Array.isArray(v)) { v.forEach((x, i) => walk(x, at(p, i), depth + 1)); return; }
      if (!v || typeof v !== 'object') return;
      for (const [k, x] of Object.entries(v)) {
        if (k === 'project' && x !== undefined && x !== null) out.push(isStr(x) ? { project: x, field: at(p, k) } : { unknown: `${at(p, k)} is no project's id`, field: at(p, k) });
        walk(x, at(p, k), depth + 1);
      }
    };
    walk(a, '', 0);
    return out;
  }
  // A clip that left every film it was in with the folder it came from (clips-out.mjs), named by the id an
  // agent had of it before. One that is in another film still is found there.
  const anyClipOut = store.db.prepare('SELECT 1 FROM main.clips_out LIMIT 1');
  const left = store.db.prepare('SELECT 1 FROM main.clips_out o WHERE o.asset = ? AND NOT EXISTS (SELECT 1 FROM asset_paths p WHERE p.asset = o.asset) LIMIT 1');
  const leftOne = store.db.prepare('SELECT 1 FROM main.clips_out WHERE project = ? AND asset = ?');
  const leftWhere = store.db.prepare('SELECT project FROM main.clips_out WHERE asset = ?');
  // Another file of the same clip that is in the film, or null: in one the call hears of.
  const copyLeft = (id, project, films) => (project ? [project] : leftWhere.all(id).map((r) => r.project).filter((p) => !films || films.includes(p)))
    .map((p) => standsIn(store, p)(id)).find((x) => x !== id && store.heldOf(x) !== true) ?? null;
  function stillIn(a, films) {
    if (!anyClipOut.get()) return;
    const project = isStr(a?.project) ? a.project : null;
    // For one that hears of some films alone, whether it left those. Another film is none (bound.mjs says so).
    if (project && films && !films.includes(project)) return;
    const gone = (asset) => (films ? films.some((f) => leftOne.get(f, asset)) && !films.some((f) => store.inProject(f, asset)) : left.get(asset));
    for (const x of namedIn(a)) {
      if (!x.asset || !(project ? leftOne.get(project, x.asset) : gone(x.asset))) continue;
      const copy = copyLeft(x.asset, project, films);
      throw new Refusal({ field: x.field, code: 'clip-out', fix: `${x.asset} is not in the film any more: the owner took the folder it came from out. ${copy ? `${copy} is another file of the same clip: work with that.` : 'Work with the clips that are in it.'}` }, 410);
    }
  }
  const declaredScene = (a) => () => {
    const d = graph.declared(a);
    if (d.scene) return [{ project: a.project, scene: d.scene, field: 'scene' }];
    return d.scene_name !== undefined ? [{ unknown: `no scene is named ${JSON.stringify(d.scene_name)} yet, and a new scene is not inside your work`, field: 'scene' }] : [];
  };
  const levelPlace = (who, kind, input, field) => () => [{ project: store.levelDraft(who, kind, input ?? {}).project ?? null, field, what: `a ${kind}` }];
  const lists = (a, ctx) => Object.keys(RECORD_LISTS).filter((k) => Array.isArray(a[k])).flatMap((k) => {
    if (k === 'concepts') return [{ project: null, field: 'concepts', what: 'a concept (vocabulary of every project)' }];
    if (!LEVEL_LISTS[k]) return [];
    return a[k].map((item, i) => {
      if (k === 'facts' && isRangeFactInput(item)) return () => [{ project: a.project ?? null, field: `facts[${i}]`, what: 'a range fact' }];
      return levelPlace(
        agentActor(ctx.lane),
        LEVEL_LISTS[k],
        item && typeof item === 'object' && !Array.isArray(item) && LEVEL_PROJECT_LISTS.has(k) ? { ...item, project: a.project } : item,
        `${k}[${i}]`,
      );
    });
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
    return w && (filmsOf(ctx)?.includes(w.project) ?? true) ? [{ project: w.project, ...(w.scenes ? { scenes: [...w.scenes] } : {}), field: 'lane' }] : [{ unknown: `${isStr(of) ? of : 'that lane'} has no work inside yours`, field: 'lane' }];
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
    propose_many: (a, ctx) => [
      here(a),
      declaredScene(a),
      ...(Array.isArray(a?.items) ? a.items.flatMap((item) => {
        if (!item || typeof item !== 'object' || Array.isArray(item)) return [];
        const scoped = { ...item, project: a.project };
        const singleClaim = item.subject !== undefined && item.predicate !== undefined ? [claimScenes({ project: a.project, claims: [item] })] : [];
        return [
          declaredScene(scoped),
          claimScenes(scoped),
          ...singleClaim,
          ...lists(scoped, ctx),
        ];
      }) : []),
    ],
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
    show_footage: (a) => [here(a)],
    film_parts: (a) => [here(a), ...(isStr(a?.project) ? [{ project: a.project, scene: FILM, field: 'project' }] : [])],
    // The film file is of the whole film; how it stands is a read.
    deliver: (a) => (a?.action === 'status' ? [] : [here(a), ...(isStr(a?.project) ? [{ project: a.project, scene: FILM, field: 'project' }] : [])]),
    'POST /api/tokens': (b, ctx, w) => mintPlaces(b, w),
    'POST /api/tokens/revoke': (b, ctx) => revokePlaces(ctx, b),
    'POST /api/tokens/keep': () => [{ project: null, field: 'route', what: 'a chat\'s key, kept for its hooks' }],
    'POST /api/setup': () => [{ project: null, field: 'route', what: 'a question to the owner about a folder' }],
    'POST /api/films': () => [{ project: null, field: 'route', what: 'changes to the films of the owner' }],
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
    const eager = [...own.filter((x) => typeof x !== 'function'), ...namedIn(a ?? {}, filmsOf(ctx))];
    checkPlaces(store, w, eager);
    for (const later of own.filter((x) => typeof x === 'function')) {
      const more = later();
      if (more.length) checkPlaces(store, w, more);
    }
  }

  // ---------- the owner's timeline as a base for an export ----------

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
      const r = await thread({ ...job, ...files });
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
  // What an agent's program asks by itself after each step of it and of its helpers: counted apart, so it
  // never spends the calls the agent itself may make.
  const byItself = new Map();
  function admitItself(ctx) {
    if (!ctx?.lane) return;
    const now = performance.now();
    const recent = (byItself.get(ctx.lane) ?? []).filter((t) => now - t < 60000);
    byItself.set(ctx.lane, recent);
    const most = LOOP_PER_CALL * budgetOf(ctx.budget).calls_per_minute;
    if (recent.length >= most) throw new Refusal({ field: 'budget', fix: `the program of ${ctx.lane} asked ${recent.length} times by itself in the last minute, the most it may.` }, 429);
    recent.push(now);
  }
  function admit(ctx) {
    if (!ctx?.lane) return;
    const now = performance.now();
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
      store.activity.overBudget(ctx.lane);
      throw new Refusal({ field: 'budget', fix }, 429);
    }
    recent.push(now);
    tree.push(now);
  }
  function sameLane(ctx, body) {
    if (body && body.lane !== undefined && body.lane !== ctx.lane) {
      throw new Refusal({ field: 'lane', fix: `your token is for lane ${ctx.lane}; you act only as ${ctx.lane}. Leave lane out.` }, 403);
    }
  }
  const word = (v) => (typeof v === 'string' ? v.slice(0, 120) : typeof v === 'number' && Number.isFinite(v) ? String(v) : null);
  const env = (ctx) => agentActor(ctx.lane, { tool: word(ctx.model) ?? word(ctx.client?.name), version: word(ctx.model) ? null : word(ctx.client?.version) });
  const hourAgo = () => new Date(Date.now() - 3600000).toISOString();

  // ---------- the activity log ----------

  // Nothing an agent sends is kept, or read, with a key in it: cut0's own or one it keeps secret.
  const noKeys = (args) => {
    const key = store.activity.carries?.(JSON.stringify(args ?? {}));
    if (key) throw key === 'kept' ? new Refusal({ field: 'arguments', fix: 'the arguments carry a key cut0 keeps secret: leave it out.' }) : keyRefusal(key, 'arguments');
  };

  function track(ctx, tool, args, fn) {
    const itself = LOOP_TOOLS.includes(tool);
    if (itself) admitItself(ctx); else admit(ctx);
    const t0 = performance.now();
    const time = new Date().toISOString();
    const events = [];
    const done = (result, error) => {
      // Asked by itself, with nothing to say: no line.
      if (itself && !error && !result?.text) return;
      try {
        store.activity.record({ time, ctx: ctx ?? {}, tool, args: /^propose/.test(tool) ? withoutNames(args) : tool === 'look_at_frames' ? withoutNames(args, [[]]) : args, result, error, events, ms: performance.now() - t0, blank: (v) => blank(v, { n: 0 }) });
      } catch (e) { log(`activity log: ${e.message}`); }
    };
    const run = () => {
      // A token is revoked by naming it, and that is the one place for one.
      noKeys(tool === 'token_revoke' && isKey(args?.token) ? { ...args, token: null } : args);
      noKeys(ctx?.client);
      return fn();
    };
    let out;
    try { out = withEvents(events, () => graph.as(ctx?.lane ?? null, run, ctx?.classes ?? null, boundOf(ctx), filmsOf(ctx))); } catch (e) { done(undefined, e); throw e; }
    if (out && typeof out.then === 'function') return out.then((r) => { done(r, null); return r; }, (e) => { done(undefined, e); throw e; });
    done(out, null);
    return out;
  }

  const { tools, readUri, loop, filmOf } = createDoorTools({
    saidYes,
    store, ingest, dataDir, keyDir, origin, footage, previews, remakeFor, exportStep, bases, listener, deliver, chatView, frames,
    graph, checks, rulings, gate, need, sameLane, env, hourAgo, boundOf, filmsOf,
    exportDir, partOf, withHolds, wholly, baseShown, guard, carries, little, markClean, redact, workFolders, filmCut, loopTiming, log,
  });

  // ---------- lane tokens ----------

  function live(t) { return !t.revoked && !(t.expires && Date.parse(t.expires) <= Date.now()); }
  function mayManage(ctx, lane) {
    const first = store.tokens().find((t) => t.lane === lane);
    if (ctx.lane !== 'lead' && first && first.by !== ctx.lane && lane !== ctx.lane) {
      throw new Refusal({ field: 'lane', fix: `${lane} was minted by another lane: only that lane or the lead mints or revokes its tokens.` }, 403);
    }
  }
  // ownerEvent: the owner's own connect or disconnect (connect.mjs), which this carries out with the
  // lead's scopes and budget. cut0 writes it and names that event, so it is kept as the owner's and
  // never the lead's, and a lane the owner connected is in no team. Only there may a lane be named
  // chat-<n>, and only there is a live token replaced by a new one (replace).
  const writes = (ctx, ownerEvent) => (ownerEvent === null ? { by: ctx.lane, env: env(ctx) } : { by: 'owner', env: DAEMON, owner_event: ownerEvent });
  function mintToken(ctx, { lane, scopes = LANE_SCOPES, budget = {}, note, model, role, title, goal, project, scene, thread } = {}, { ownerEvent = null, replace = false } = {}) {
    const who = writes(ctx, ownerEvent);
    need(ctx, 'tokens');
    if (model !== undefined && !(typeof model === 'string' && model.length <= 120)) throw new Refusal({ field: 'model', fix: 'model is the name of the model the lane runs on, up to 120 characters.' });
    checkLane(lane);
    if (/^run-/.test(lane)) throw new Refusal({ field: 'lane', fix: 'lanes named run-... are cut0\'s own Ask and Agent runs: pick another name.' });
    if (ownerEvent === null && /^chat-\d+$/.test(lane)) throw new Refusal({ field: 'lane', fix: 'lanes named chat-<n> are reserved for chats connected from the board: pick another name.' }, 403);
    if (lane === 'lead') throw new Refusal({ field: 'lane', fix: 'lead is the lead\'s own lane: cut0 makes its token when it starts. Pick another name.' }, 403);
    const bad = [].concat(scopes).filter((s) => !SCOPES.includes(s));
    if (bad.length) throw new Refusal({ field: 'scopes', fix: `unknown scopes ${bad.join(', ')}; scopes are ${SCOPES.join(', ')}.` });
    const wider = [].concat(scopes).filter((s) => !ctx.scopes.includes(s));
    if (wider.length) throw new Refusal({ field: 'scopes', fix: `a token grants only scopes its minter has: ${wider.join(', ')} ${wider.length === 1 ? 'is' : 'are'} not in ${ctx.lane}'s token.` }, 403);
    mayManage(ctx, lane);
    if (!(replace && ownerEvent !== null) && store.tokens().some((t) => t.lane === lane && live(t))) {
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
    // A chat the owner connects again keeps the name it had.
    if (!replace) { if (joining.title) checkNotSaid(joining.title); if (role !== undefined && role !== null) checkNotSaid(joining.role, 'role'); }
    for (const [k, v] of Object.entries(joining)) checkShape(v, k);
    const work = workFor(store, project, { scene, thread });
    if (project !== undefined) store.needProject(project);
    return store.atomic(() => {
      const minted = store.mintToken(who.env, { lane, scopes: [].concat(scopes), budget: granted, note: note ?? `minted by ${who.by}`, owner_event: who.owner_event });
      const joined = store.joinRole({ role: joining.role, lane, source: 'mint', by: who.by, team: ownerEvent === null ? { id: ctx.lane, title: joining.goal } : null, title: joining.title, project: project ?? null });
      if (work) giveWork(store, lane, project, work, { by: who.by });
      else if (store.workOf(lane)?.scene || store.workOf(lane)?.thread) giveWork(store, lane, store.workOf(lane).project, {}, { by: who.by });
      return { ...minted, role: joined.role, ...(joined.known ? { known_roles: joined.known } : {}), ...(work ? { work: { project, ...work } } : {}) };
    });
  }
  // The film a chat is on from here on, or null for none: what its newest mint says, said anew with the same
  // key, role and title, for the owner (connect.mjs chat_hears). Work it was given in a film ends with it.
  function putOn(lane, project) {
    const was = store.workOfLane(lane);
    return store.atomic(() => {
      store.joinRole({ role: was?.name ?? lane, lane, source: 'mint', by: 'owner', team: was?.team ?? null, title: was?.title ?? null, project, ...(was ? { cls: was.class } : {}) });
      const work = store.workOf(lane);
      if ((work?.scene || work?.thread) && work.project !== project) giveWork(store, lane, work.project, {}, { by: 'owner' });
    });
  }
  function revokeTokens(ctx, { lane, token } = {}, { ownerEvent = null } = {}) {
    const who = writes(ctx, ownerEvent);
    need(ctx, 'tokens');
    if (!token) {
      if (lane === 'lead' && ctx.lane !== 'lead') throw new Refusal({ field: 'lane', fix: 'only the lead revokes the lead\'s token.' }, 403);
      mayManage(ctx, lane);
    }
    return store.atomic(() => {
      const of = token ? store.tokenFor(token)?.lane : lane;
      const was = store.tokens().some((t) => t.lane === of && live(t));
      store.revokeTokens(who.env, { lane, token, owner_event: who.owner_event });
      const lives = new Set(store.tokens().filter(live).map((t) => t.lane));
      const under = of && of !== 'lead' && !lives.has(of) ? treesOf(store).under(of).filter((l) => lives.has(l)) : [];
      for (const l of under) store.revokeTokens(who.env, { lane: l, owner_event: who.owner_event });
      const lanes = `${under.length} live lane${under.length === 1 ? '' : 's'} minted under`;
      const line = token ? `Revoked that token${under.length ? ` and every token of the ${lanes} ${of}` : ''}.` : `Revoked every token of ${lane}${under.length ? ` and of the ${lanes} it` : ''}.`;
      return { line, ended: (was && !lives.has(of) ? 1 : 0) + under.length };
    });
  }

  // A refusal with the ids as they were asked.
  const asAsked = (e, swapped) => {
    if (swapped?.size && e instanceof Refusal) { e.problems = shownAgain(e.problems, swapped); if (e.mend) e.mend = shownAgain(e.mend, swapped); }
    return e;
  };

  // A clip that is named by its number, as "#358", with its id in place of that (clip-numbers.mjs).
  const byNumber = (ctx, args) => numbersToIds(store, args, { film: () => (ctx?.lane ? filmOf(ctx) : null), hears: (p) => filmsOf(ctx)?.includes(p) ?? true });

  // What a token may call.
  const toolsFor = (ctx) => Object.keys(TOOL_SCOPES).filter((t) => ctx?.scopes?.includes(TOOL_SCOPES[t]) && (t !== 'open_shown' || ctx.views === true) && !(boundOf(ctx) && BOUND.tools[t] === 'refused') && (!Array.isArray(ctx?.tools) || ctx.tools.includes(t)));

  return {
    tools,
    loop,
    bases,
    call(name, ctx, args) {
      const bound = boundOf(ctx);
      // A run works in one film, and a chat searches the one it was connected to, without naming it.
      const film = bound && BOUND_DEFAULT.includes(name) ? bound : name === 'find' && filmsOf(ctx)?.length === 1 ? filmsOf(ctx)[0] : null;
      if (film && (args === undefined || (args && typeof args === 'object' && !Array.isArray(args) && args.project === undefined))) args = { ...(args ?? {}), project: film };
      return track(ctx, typeof name === 'string' ? (store.activity.unsecret?.(name) ?? name).slice(0, 64) : 'unknown', name === 'frame_lookup' ? argsForLog(args) : name === 'listen' ? listenArgsForLog(args) : LOOP_TOOLS.includes(name) ? loopArgsForLog(args) : args, async () => {
        if (typeof name !== 'string' || !Object.hasOwn(tools, name)) throw new Refusal({ field: 'tool', fix: `no tool ${name}.${whatTools(name, toolsFor(ctx).filter((t) => TOOLS.some((x) => x.name === t)))}` }, 404);
        gate.tool(name, boundOf(ctx));
        if (Array.isArray(ctx?.tools) && !ctx.tools.includes(name)) {
          throw new Refusal({ field: 'tool', fix: `your token for ${ctx.lane} is limited to ${ctx.tools.join(', ')}; ${name} is not allowed.` }, 403);
        }
        if (args !== undefined && (!args || typeof args !== 'object' || Array.isArray(args))) throw new Refusal({ field: 'arguments', fix: `${name} takes an object.` });
        noKeys(args);
        stillIn(args, filmsOf(ctx));
        if (bound && args?.project !== undefined && args.project !== bound) throw new Refusal({ field: 'project', fix: `this token works in project ${bound} alone.` }, 403);
        // What is asked of a film this call does not hear of is asked of nothing (bound.mjs), and said so.
        let swapped = null;
        try {
          ({ args, swapped } = gate.asked(args));
          args = byNumber(ctx, args);
          if (TOOL_KINDS[name] === 'write') landsOf(ctx, name, args ?? {});
          // scene is where a writing lane says it works: landsOf has read it.
          if (FIELDS[name]) { const bad = unknownFields(args, FIELDS[name], { what: name, skip: ['lane', 'part', ...(TOOL_KINDS[name] === 'write' ? ['scene'] : [])] }); if (bad.length) throw new Refusal(bad); }
          const run = () => tools[name](ctx, args ?? {});
          const out = await (name === 'export_fcpxml' ? inTurn(ctx?.lane ?? '', run) : run());
          if (name === 'relay') loop.passedOn(ctx.lane);
          return guard(swapped?.size ? shownAgain(out, swapped) : out);
        } catch (e) {
          throw redact(asAsked(tellMore(e, name, args), swapped));
        }
      });
    },
    boundOf,
    filmsOf,
    // Who reads a film in this call, for what is kept of it (kept-over.mjs): { kind, reader(), run(fn) }.
    readerIn(ctx, project) {
      const run = (fn) => graph.as(ctx?.lane ?? null, fn, ctx?.classes ?? null, boundOf(ctx), filmsOf(ctx));
      return { kind: run(() => profileKind(graph.reader(), project)), reader: graph.reader, run };
    },
    gate,
    // The view show_footage draws in, for a token that may call it: { uri, mimeType, text, _meta }, or null.
    chatPage: (ctx) => (chatView && ctx?.scopes?.includes('read') && !boundOf(ctx) ? chatView.resource() : null),
    // The pictures of a look_at_frames answer, once: they are in none of what call returns.
    framesOf: (id) => frames?.take(id) ?? [],
    read: (ctx, uri) => track(ctx, 'read', { uri }, () => {
      need(ctx, 'read');
      if (Array.isArray(ctx?.tools) && !ctx.tools.includes('read')) {
        throw new Refusal({ field: 'tool', fix: `your token for ${ctx.lane} is limited to ${ctx.tools.join(', ')}; read is not allowed.` }, 403);
      }
      let swapped = null;
      try {
        ({ args: uri, swapped } = gate.asked(uri));
        uri = byNumber(ctx, uri);
        stillIn({ uri }, filmsOf(ctx));
        const res = readUri(uri, boundOf(ctx));
        const told = (r) => guard(swapped?.size ? shownAgain(r, swapped) : r);
        if (res && typeof res.then === 'function') {
          return res.then(told, (e) => { throw redact(asAsked(e, swapped)); });
        }
        return told(res);
      } catch (e) { throw redact(asAsked(e, swapped)); }
    }),
    track,
    route(ctx, method, p, body) {
      const kind = ROUTE_KINDS[`${method} ${p}`];
      if (!kind) throw new Refusal({ field: 'route', fix: `${method} ${p} is not a route of the agents' API.` }, 404);
      stillIn(body ?? {}, filmsOf(ctx));
      if (kind === 'write') landsOf(ctx, `${method} ${p}`, body);
    },
    // open_shown only for a client that shows views, and a tool refused to a run's token never for one.
    toolsFor,
    guard,
    rulings,
    scrub,
    nValues,
    mint(ctx, a = {}) { return track(ctx, 'token_mint', a, () => mintToken(ctx, a)); },
    revoke(ctx, a = {}) { return track(ctx, 'token_revoke', a, () => revokeTokens(ctx, a)); },
    // The owner's connect and disconnect: no call of the lead's, so none in the activity log.
    connect: (ctx, a, ownerEvent, { replace = false } = {}) => mintToken(ctx, a, { ownerEvent, replace }),
    disconnect: (ctx, a, ownerEvent) => revokeTokens(ctx, a, { ownerEvent }),
    putOn,
  };
}
