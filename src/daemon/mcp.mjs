// Daemon MCP (/mcp), key-proof (/api/proof), and token-authenticated agent API (/api/*) routes.
import path from 'node:path';
import { Refusal, checkProjectId, MAX_JSON_DEPTH, jsonDepthOver } from '../refusal.mjs';
import { proofFor, proofForLane, QUESTION } from '../lead-door.mjs';
import { handleMcp } from '../mcp.mjs';
import { importBoard } from '../board-import.mjs';
import { importFcp } from '../fcp/connector.mjs';
import { attachJsonBuf, getJsonBuf, sendJson, withQos } from '../media.mjs';
import { readyFor } from './in-turns.mjs';
import { APP, withPlaces } from '../links.mjs';
import { readBody, readJson, fcpSource } from './http-utils.mjs';

// Tools whose call adds a record: answered 201 Created.
const WRITES = new Set(['propose', 'propose_many', 'board_post', 'lane_checkpoint', 'export_fcpxml', 'relay', 'film_parts']);

export function createAgentRoutes({
  store, door, chats, chatKeys, offers, overview, filmChanges, ingest, heavy, fcpWatch, backupMaker,
  leadToken, realData, footage, opts, log, opens,
}) {
  // The film an answer is about, for the address of a place in its settings: the one that was asked of, by its
  // name or in a cut0:// address, else the one film the caller hears of.
  const filmOf = (ctx, a) => [a?.project, String(a?.uri ?? '').split(/[/?]/)[3]].find((id) => typeof id === 'string' && id && store.getProject(id)) ?? door.filmsOf(ctx)?.[0] ?? null;
  // What goes out to an agent: where it says a place in Settings in words, the address that opens the app there
  // stands before them.
  // What is known of the film is read in turns the first time it is asked for (kept-over.mjs), as this chat may have it.
  const readied = async (ctx, asked) => { const film = filmOf(ctx, asked); if (film) await readyFor(store, film, door.readerIn(ctx, film)); };
  const placed = (text, ctx, asked) => (text.includes('Settings, ') ? withPlaces(text, opens, filmOf(ctx, asked)) : text);
  const give = (res, status, body, headers, ctx, asked) => {
    if (opens !== APP) return sendJson(res, status, body, headers);
    const kept = getJsonBuf(body);
    const text = kept ? Buffer.concat([].concat(kept)).toString('utf8') : JSON.stringify(body);
    return sendJson(res, status, attachJsonBuf({}, Buffer.from(placed(text, ctx, asked))), headers);
  };
  const refusedAt = (e, ctx, asked) => { if (opens === APP && e?.problems) e.problems = JSON.parse(placed(JSON.stringify(e.problems), ctx, asked)); return e; };
  const tokenCtx = (req) => {
    const m = /^Bearer\s+(\S+)$/i.exec(String(req.headers.authorization || ''));
    const t = m ? store.tokenFor(m[1]) : null;
    return t ? { lane: t.lane, key: t.event, scopes: t.scopes, budget: t.budget, ...(t.classes ? { classes: t.classes } : {}), ...(t.tools ? { tools: t.tools } : {}), ...(t.by_person ? { by_person: true } : {}) } : null;
  };
  const needToken = (req) => {
    const ctx = tokenCtx(req);
    if (!ctx) chats.refused(req.headers.authorization);
    if (!ctx) throw Object.assign(new Refusal({ field: 'authorization', fix: 'send your lane token: Authorization: Bearer <token>. The lead mints one per lane with `cut0 token mint --lane <name>`.' }, 401), { bearer: true });
    return ctx;
  };

  async function routeMcp(req, res, p) {
    if (p !== '/mcp') return false;
    if (req.method !== 'POST') { res.writeHead(405, { allow: 'POST' }); res.end(); return true; }
    const ctx = { ...needToken(req), via: 'mcp' };
    chats.heard(ctx.lane);
    door.gate.route(req.method, p, door.boundOf(ctx));
    const text = await readBody(req);
    if (jsonDepthOver(text)) {
      sendJson(res, 400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: `Parse error: the JSON body is nested more than ${MAX_JSON_DEPTH} levels deep.` } });
      return true;
    }
    let msg;
    try { msg = JSON.parse(text); } catch {
      sendJson(res, 400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error: the body is not JSON.' } });
      return true;
    }
    await readied(ctx, { uri: msg?.params?.uri, ...msg?.params?.arguments }).catch(() => {});
    const out = await handleMcp({ msg, headers: req.headers, door, ctx });
    if (out.body === undefined) { res.writeHead(out.status); res.end(); return true; }
    give(res, out.status, out.body, out.headers, ctx, { ...msg?.params?.arguments, uri: msg?.params?.uri });
    return true;
  }

  function routeProof(req, res, p, url) {
    if (p !== QUESTION) return false;
    if (req.method !== 'GET') { sendJson(res, 405, { error: 'method not allowed' }); return true; }
    const asks = url.searchParams.get('lane');
    const proof = asks === null
      ? proofFor(leadToken, url.searchParams.get('n'), req.socket)
      : proofForLane(chatKeys.keyOf(asks), asks, url.searchParams.get('n'), req.socket);
    if (proof) sendJson(res, 200, { proof });
    else sendJson(res, 400, { error: 'bad number', line: 'Ask with n, a random number of 32 bytes in base64url.' });
    return true;
  }

  async function routeApi(req, res, p, url) {
    if (!p.startsWith('/api/')) return false;
    const ctx = { ...needToken(req), via: 'http' };
    chats.heard(ctx.lane);
    // A run's token: only the routes bound.mjs opens to it.
    const bound = door.boundOf(ctx);
    door.gate.route(req.method, p, bound);
    // Each route of the agents' API is a read or a write (door.mjs ROUTE_KINDS): its body is read
    // and checked there; a tool is checked as its tool, in door.call.
    const bodyOf = async () => { const body = await readJson(req); door.route(ctx, req.method, p, body); return body; };

    let m = /^\/api\/tools\/([a-z_]+)$/.exec(p);
    if (m && req.method === 'POST') {
      const asked = await readJson(req);
      await readied(ctx, asked).catch(() => {});
      const out = await door.call(m[1], ctx, asked).catch((e) => { throw refusedAt(e, ctx, asked); });
      // an export that wrote nothing (a dry run, a base listed) has no id
      give(res, WRITES.has(m[1]) && !out.duplicate && !out.dry_run && !(m[1] === 'export_fcpxml' && out.id === undefined) ? 201 : 200, out, {}, ctx, asked);
      return true;
    }
    if (p === '/api/read' && req.method === 'GET') { const uri = url.searchParams.get('uri'); await readied(ctx, { uri }).catch(() => {}); give(res, 200, await door.read(ctx, uri), {}, ctx, { uri }); return true; }
    if (p === '/api/tokens' && req.method === 'POST') {
      const made = door.mint(ctx, await bodyOf());
      chatKeys.made(made.lane, made.token);
      sendJson(res, 201, made);
      return true;
    }
    if (p === '/api/tokens/keep' && req.method === 'POST') { sendJson(res, 200, chatKeys.keep(ctx, await bodyOf())); return true; }
    if (p === '/api/setup' && req.method === 'POST') { sendJson(res, 201, await offers.ask(ctx, await bodyOf(), req.socket.remotePort)); return true; }
    if (p === '/api/setup' && req.method === 'GET') { sendJson(res, 200, offers.state(ctx, url.searchParams.get('id'))); return true; }
    if (p === '/api/films' && req.method === 'GET') {
      if (ctx.lane !== 'lead') throw new Refusal({ field: 'token', fix: 'all films are read with cut0 films on the command line. A chat\'s own key is for its own film.' }, 403);
      sendJson(res, 200, await overview.read());
      return true;
    }
    if (p === '/api/films' && req.method === 'POST') { sendJson(res, 201, filmChanges.propose(ctx, await bodyOf())); return true; }
    if (p === '/api/tokens/revoke' && req.method === 'POST') {
      const out = door.revoke(ctx, await bodyOf());
      chatKeys.ended();
      sendJson(res, 200, out);
      return true;
    }
    if (p === '/api/import/board' && req.method === 'POST') {
      if (!ctx.scopes.includes('tokens')) throw new Refusal({ field: 'token', fix: 'an import is the lead\'s: send the lead token.' }, 403);
      const a = await bodyOf();
      checkProjectId(a.project, 'project');
      sendJson(res, 201, await door.track(ctx, 'import_board', a, () => importBoard({ store, project: a.project, from: a.from, lane: ctx.lane, log })));
      return true;
    }
    if (p === '/api/import/fcp' && req.method === 'POST') {
      if (!ctx.scopes.includes('tokens')) throw new Refusal({ field: 'token', fix: 'an import is the lead\'s: send the lead token.' }, 403);
      const a = await bodyOf();
      checkProjectId(a.project, 'project');
      // The lead waits for this one: utility QoS, like the media the owner waits for.
      sendJson(res, 201, await door.track(ctx, 'import_fcp', a, () => heavy.answer({ kind: 'reading a Final Cut library' }, () => withQos('utility', () => importFcp({
        store, project: a.project, source: fcpSource(a), dataDir: realData, ingest,
        allowedRoots: [...store.allFolders(), path.join(realData, 'store'), ...footage],
        log, wait: opts.fcpWait,
      })))));
      return true;
    }
    if (p === '/api/import/fcp/watch') {
      if (!ctx.scopes.includes('tokens')) throw new Refusal({ field: 'token', fix: 'a library watch is the lead\'s: send the lead token.' }, 403);
      if (req.method === 'GET') { sendJson(res, 200, { watches: fcpWatch.list() }); return true; }
      if (req.method === 'POST') {
        const a = await bodyOf();
        checkProjectId(a.project, 'project');
        if (a.bundle !== undefined || a.copy !== undefined) throw new Refusal({ field: a.bundle !== undefined ? 'bundle' : 'copy', fix: 'a watch reads the automatic backups: give backups {"root", "library"}, both optional.' });
        if (a.on !== undefined && typeof a.on !== 'boolean') throw new Refusal({ field: 'on', fix: 'on is true or false.' });
        sendJson(res, 201, door.track(ctx, 'import_fcp_watch', a, () => {
          const { backups } = fcpSource(a);
          const w = fcpWatch.set({ project: a.project, library: backups.library ?? null, root: backups.root ?? null, on: a.on !== false });
          const queued = a.on === false ? [] : fcpWatch.tick();
          return { ...w, queued: queued.length, line: a.on === false ? 'The watch is off.' : `Watching the backups for ${a.project}: each new finished backup is read at background QoS.` };
        }));
        return true;
      }
    }
    if (p === '/api/backup' && req.method === 'POST') {
      if (!ctx.scopes.includes('tokens')) throw new Refusal({ field: 'token', fix: 'a backup is the lead\'s: send the lead token.' }, 403);
      await bodyOf();
      sendJson(res, 201, await door.track(ctx, 'backup', {}, async () => {
        const b = await backupMaker.make({ force: true, hand: true });
        const bad = b.broken === null ? '' : ` The log in it does not hold together${b.broken ? ` at event ${b.broken}` : ''}, so cut0 restore will not take it: run cut0 doctor.`;
        return { name: b.name, bytes: b.bytes, head: b.head, whole: b.broken === null, line: `Backed up ${b.events} ${b.events === 1 ? 'event' : 'events'} as ${b.name} (${b.bytes} bytes) in the backups folder. It is kept for 30 days, and longer when no newer backup holds everything in it.${bad}` };
      }));
      return true;
    }
    if (p === '/api/status' && req.method === 'GET') {
      if (!ctx.scopes.includes('read')) throw new Refusal({ field: 'token', fix: 'this needs the read scope.' }, 403);
      const films = door.filmsOf(ctx); // null for all (own-film.mjs)
      const { running, ...jobs } = store.jobSummary(films ?? undefined);
      const batchProgress = store.batchProgressSummary(films ?? undefined);
      const { ok, events } = store.verifyChain({ incremental: true });
      sendJson(res, 200, door.guard({
        lane: ctx.lane, scopes: ctx.scopes, chain: { ok, ...(films && !bound ? {} : { events }), ...(ok ? {} : { line: store.logTrouble()?.line }) },
        jobs: { ...jobs, running: running.map((j) => ({ ...(films ? {} : { id: j.id }), kind: j.kind, progress: j.progress, ...(j.live_progress ? { live_progress: j.live_progress } : {}) })) },
        progress: { jobs: jobs.progress, batches: batchProgress },
        paused: ingest.paused, projects: store.listProjects().map((x) => x.id).filter((id) => !films || films.includes(id)),
      }));
      return true;
    }

    sendJson(res, 404, { error: 'not found' });
    return true;
  }

  return { routeMcp, routeProof, routeApi };
}
