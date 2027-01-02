// Door tool handlers, URI reader, agent view builders, and write validators.
import { Refusal } from './refusal.mjs';
import { keyRefusal } from './own-keys.mjs';
import { attachPushedIds } from './media.mjs';
import { createFolderIngest } from './ingest/folder.mjs';
import { heardNew } from './claude-code/heard.mjs';
import { createAgentLoop } from './agent-loop/loop.mjs';
import { littleLine } from './room.mjs';
import { scopeOf } from './scene-work.mjs';
import { layShots } from './door-tools/lay-shots.mjs';
import { lookAtHappenings } from './door-tools/look.mjs';
import { tasteFor } from './like-before.mjs';
import { safeWords } from './agent-loop/words.mjs';
import { short, createDoorViews } from './door-tools/views.mjs';
import { createUriReader } from './door-tools/read-uri.mjs';
import { createProposeTools } from './door-tools/propose.mjs';
import { SPLIT_EDIT_LINE, createExportTool } from './door-tools/export-fcpxml.mjs';
import { NO_POST_FILE, createBoardLaneTools } from './door-tools/board-lane.mjs';
import { jobTold } from './own-film.mjs';

export { NO_POST_FILE, SPLIT_EDIT_LINE, short };

export function createDoorTools({
  store, ingest, saidYes = null, dataDir, keyDir, origin, footage, previews, remakeFor, exportStep, bases, listener, deliver = null, chatView = null, frames = null,
  graph, checks, rulings, gate, need, sameLane, env, hourAgo, boundOf, filmsOf,
  exportDir, partOf, withHolds, wholly, baseShown, guard = (x) => x, carries = () => false, little = () => null, markClean = (x) => x, redact = (e) => e, workFolders = null, filmCut = null, loopTiming = {}, log = () => {},
}) {
  const addFolder = createFolderIngest({ store, ingest, dataDir, keyDir });
  const views = createDoorViews({ store, ingest, origin, graph, workFolders, log });

  // The film a lane's last call was about.
  const lastFilm = store.db.prepare('SELECT project FROM calls WHERE lane = ? AND project IS NOT NULL AND status < 400 ORDER BY id DESC LIMIT 1');
  const lastPost = store.db.prepare('SELECT project FROM posts WHERE lane = ? ORDER BY event DESC LIMIT 1');
  // The film a lane is on: its token's, else its work's, else the one it called cut0 about last, else the
  // one its last checkpoint or post names, else the only one there is. Of those it hears of alone.
  const onlyFilm = () => { const ps = store.listProjects(); return ps.length === 1 ? ps[0].id : null; };
  const filmOf = (ctx) => {
    const films = filmsOf(ctx);
    const of = (film) => (film && (!films || films.includes(film)) ? film : null);
    return boundOf(ctx) ?? of(scopeOf(store, ctx.lane)?.project) ?? of(store.workOfLane(ctx.lane)?.project) ?? of(lastFilm.get(ctx.lane)?.project)
      ?? of(store.lastCheckpoint(ctx.lane)?.project) ?? of(lastPost.get(ctx.lane)?.project) ?? films?.[0] ?? onlyFilm();
  };
  // What an agent hears without asking (agent-loop/): its own tools, beside those an agent calls.
  const loop = createAgentLoop({ store, graph, need, filmOf, origin, follows: workFolders, newestCut: (project) => filmCut?.playing(project) ?? null, cutsWith: (...x) => filmCut?.cutsWith(...x) ?? new Map(), keyDir, carries, little, log, timing: loopTiming });
  // What a chat with no hooks gives the person of what it has just made (agent-loop/hand-over.mjs).
  const handed = (ctx, project, records) => (records.branches?.length || records.decisions?.length || records.version_states?.length ? loop.offer(ctx.lane, project) : {});
  // What the owner typed that this lane has not read, for brief and lane_resume: nothing for a token that
  // may not read it (a run's, or one capped to class D).
  const heardOf = (ctx, project) => (boundOf(ctx) || !graph.allows('P') || !graph.ofFilm(ctx.lane, project) ? null : heardNew(store.db, project, ctx.lane));

  let tools;
  const { readUri, read_many, askedFirst } = createUriReader({
    store, ingest, graph, gate, loop, views, need, boundOf, guard, redact,
    getToolNames: () => Object.keys(tools),
  });
  const proposeTools = createProposeTools({
    store, graph, checks, need, sameLane, env, hourAgo, boundOf, views, handed, askedFirst,
  });
  const exportTool = createExportTool({
    store, origin, exportStep, bases, graph, checks, rulings, need, env,
    exportDir, partOf, withHolds, wholly, baseShown, views,
  });
  const boardLaneTools = createBoardLaneTools({
    store, ingest, dataDir, keyDir, origin, footage, previews, remakeFor, addFolder,
    graph, need, sameLane, env, hourAgo, boundOf, filmsOf, carries, filmCut, log,
    loop, onlyFilm, filmOf, heardOf, views, saidYes,
  });

  tools = {
    ...proposeTools,
    ...exportTool,
    ...boardLaneTools,
    ingest: async (ctx, a) => jobTold(await boardLaneTools.ingest(ctx, a)),
    read_many,

    brief(ctx, a = {}) {
      need(ctx, 'read');
      const { res, prefixBuf, pushedIds, standingById } = graph.briefCached(a);
      const heard = heardOf(ctx, a.project);
      const low = little();
      const rolesPart = guard({ ...graph.roles(ctx.lane, boundOf(ctx), standingById, a.project), ...(heard ? { heard } : {}), ...(low ? { little_room: littleLine(low) } : {}) });
      const out = { ...res, standing: [...res.standing], ...rolesPart };
      const rolesJson = JSON.stringify(rolesPart);
      if (prefixBuf && rolesJson.length > 2 && rolesJson.startsWith('{')) {
        markClean(out, [prefixBuf, Buffer.from(`,${rolesJson.slice(1)}`)]);
      }
      if (pushedIds) attachPushedIds(out, pushedIds);
      return out;
    },

    read(ctx, a = {}) {
      need(ctx, 'read');
      return readUri(a.uri, boundOf(ctx));
    },

    look_at_happenings(ctx, a = {}) { need(ctx, 'propose'); return lookAtHappenings(a, { store, env: env(ctx), reader: graph.reader() }); },
    lay_shots(ctx, a = {}) { need(ctx, 'read'); return layShots(a, { store, reader: graph.reader() }); },
    taste(ctx, a = {}) { need(ctx, 'read'); return guard(tasteFor(a, { store, reader: graph.reader(), quoted: safeWords(carries).quoted, notShared: graph.notShared })); },

    async frame_lookup(ctx, a = {}) {
      need(ctx, 'read');
      return ingest.frames.forAgent(a, { footage, lane: ctx.lane });
    },

    preview(ctx, a = {}) {
      need(ctx, 'read');
      if (!previews) throw new Refusal({ field: 'tool', fix: 'previews are not set up on this daemon.' }, 404);
      return previews.request(a, { lane: ctx.lane });
    },

    show_footage(ctx, a = {}) {
      need(ctx, 'read');
      if (!chatView) throw new Refusal({ field: 'tool', fix: 'showing footage is not set up on this daemon.' }, 404);
      return chatView.show(ctx, a, { ...graph.reader(), lane: ctx.lane });
    },

    open_shown(ctx, a = {}) {
      need(ctx, 'read');
      if (!chatView) throw new Refusal({ field: 'tool', fix: 'showing footage is not set up on this daemon.' }, 404);
      return chatView.open(ctx, a);
    },

    look_at_frames(ctx, a = {}) {
      need(ctx, 'read');
      if (!frames) throw new Refusal({ field: 'tool', fix: 'frames are not set up on this daemon.' }, 404);
      // What the owner shares of a film goes to its own agents, pictures as well as words.
      if (typeof a.project === 'string' && !graph.ofFilm(ctx.lane, a.project)) throw new Refusal({ field: 'project', fix: 'still pictures of a film go to the agents of that film alone, and your work is in another.' }, 403);
      return frames.look(ctx, { ...a, asset: views.clipSaid(a.project, a.asset) }, graph.reader()).then((r) => ({ ...r, ...views.couldBe(r.project, r.asset, a.in === undefined && a.out === undefined ? null : [r.in_s, r.out_s]) }));
    },

    async listen(ctx, a = {}) {
      need(ctx, 'propose');
      if (!listener) throw new Refusal({ field: 'tool', fix: 'listening is not set up on this daemon.' }, 404);
      const text = JSON.stringify(a ?? {});
      let plain = text;
      for (let i = 0; i < 3; i++) { try { plain = decodeURIComponent(plain); } catch { plain = plain.replace(/%([0-9a-f]{2})/gi, (m, h) => String.fromCharCode(parseInt(h, 16))); } }
      const key = store.activity.carries?.(text) || store.activity.carries?.(plain);
      if (key) throw key === 'kept' ? new Refusal({ field: 'arguments', fix: 'the arguments carry a key cut0 keeps secret: leave it out.' }) : keyRefusal(key, 'arguments');
      return listener.request(ctx, a);
    },

    async deliver(ctx, a = {}) {
      need(ctx, 'export');
      if (!deliver) throw new Refusal({ field: 'tool', fix: 'film files are not set up on this daemon.' }, 404);
      return deliver.request(ctx, a, { seen: (cls) => views.privateAllowed(cls, a.project) });
    },
  };

  return { tools: { ...tools, ...loop.tools }, readUri, loop, filmOf };
}
