// The daemon: one local server for the board (http://localhost:<port>/), the owner's routes
// (/api/owner/), the media server (/media/, board only), the agents' API (/api/tools/, /api/read)
// and MCP (/mcp). Agents authenticate with a bearer token minted per lane; the board is the
// owner's browser on the daemon's own origin.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { openStore, DAEMON } from './store.mjs';
import { Refusal } from './refusal.mjs';
import { createDoor, LEAD_SCOPES } from './door.mjs';
import { createIngest } from './ingest.mjs';
import { createExtractor } from './extract.mjs';
import { handleMcp } from './mcp.mjs';
import { sendJson, serveMedia, inside } from './media.mjs';

export const DEFAULT_PORT = 4756;
export const BODY_LIMIT = 1024 * 1024;
// Tools whose call adds a record: answered 201 Created.
const WRITES = new Set(['propose', 'board_post', 'lane_checkpoint', 'export_fcpxml', 'relay']);
const SECURITY_HEADERS = {
  'content-security-policy': "default-src 'self'; img-src 'self' data:; media-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
  'cross-origin-resource-policy': 'same-origin',
  'x-content-type-options': 'nosniff',
};
const STATIC_TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.ico': 'image/x-icon',
};
export const escapeHtml = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

function readBody(req, limit = BODY_LIMIT) {
  return new Promise((resolve, reject) => {
    const declared = Number(req.headers['content-length']);
    if (Number.isFinite(declared) && declared > limit) {
      reject(new Refusal({ field: 'body', fix: `the request is ${declared} bytes; the most is ${limit}. Send paths to media, not the media.` }, 413));
      return;
    }
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        req.pause();
        reject(new Refusal({ field: 'body', fix: `the request is over ${limit} bytes. Send paths to media, not the media.` }, 413));
      } else chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}
async function readJson(req) {
  const ct = String(req.headers['content-type'] || '');
  if (!/^application\/json\b/i.test(ct)) throw new Refusal({ field: 'content-type', fix: 'send JSON with Content-Type: application/json.' }, 415);
  const text = await readBody(req);
  if (!text.trim()) return {};
  try { return JSON.parse(text); } catch { throw new Refusal({ field: 'body', fix: 'the body is not valid JSON.' }, 400); }
}
const refusalBody = (e) => ({ error: 'refused', line: `Refused: ${e.problems.map((p) => p.fix).join(' ')}`.slice(0, 2000), problems: e.problems });

const listenOn = (server, port, host) => new Promise((resolve, reject) => {
  server.once('error', reject);
  server.listen(port, host, () => { server.off('error', reject); resolve(server); });
});

export async function startDaemon(opts = {}) {
  process.umask(0o077);
  const dataDir = path.resolve(opts.dataDir);
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  fs.chmodSync(dataDir, 0o700);
  const realData = fs.realpathSync(dataDir);
  const log = opts.quiet ? () => {} : (...a) => console.log(new Date().toISOString(), ...a);
  const footage = [].concat(opts.footage ?? []).map((r) => { try { return fs.realpathSync(r); } catch { return path.resolve(r); } });

  const store = openStore(path.join(realData, 'cut0.db'));
  const chain = store.verifyChain();
  if (!chain.ok) log(`the event log does not match its hash chain from event ${chain.bad}: it was changed outside the daemon`);
  const extractor = createExtractor({ binDir: opts.binDir ?? path.join(realData, 'bin'), workDir: path.join(realData, 'work'), log });
  const ingest = createIngest({ store, extractor, dataDir: realData, log, loadLimit: opts.loadLimit ?? 20, pollMs: opts.pollMs ?? 2000 });

  // The lead's token: minted once, kept in the data folder (mode 600), never in the log.
  const leadFile = path.join(realData, 'lead.token');
  let leadToken = fs.existsSync(leadFile) ? fs.readFileSync(leadFile, 'utf8').trim() : null;
  if (!leadToken || !store.tokenFor(leadToken)) {
    leadToken = store.mintToken(DAEMON, { lane: 'lead', scopes: LEAD_SCOPES, note: 'the lead, minted at first start' }).token;
    fs.writeFileSync(leadFile, `${leadToken}\n`, { mode: 0o600 });
  }

  // Listen first, so a test can ask for any free port (0) and the origin names the real one.
  const servers = [await listenOn(http.createServer(), opts.port ?? DEFAULT_PORT, '127.0.0.1').catch((e) => { store.close(); throw e; })];
  const port = servers[0].address().port;
  try { servers.push(await listenOn(http.createServer(), port, '::1')); } catch { /* no IPv6 loopback */ }
  const boardOrigin = `http://localhost:${port}`;
  const hosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`]);
  const door = createDoor({ store, ingest, dataDir: realData, origin: boardOrigin, footage, log });
  const boardDir = opts.boardDir ? fs.realpathSync(opts.boardDir) : null;
  const mediaRoots = () => [ingest.dirs.proxies, ingest.dirs.posters, path.join(realData, 'store'), ...store.allFolders(), ...footage];

  const tokenCtx = (req) => {
    const m = /^Bearer\s+(\S+)$/i.exec(String(req.headers.authorization || ''));
    const t = m ? store.tokenFor(m[1]) : null;
    return t ? { lane: t.lane, scopes: t.scopes, budget: t.budget } : null;
  };
  const needToken = (req) => {
    const ctx = tokenCtx(req);
    if (!ctx) throw Object.assign(new Refusal({ field: 'authorization', fix: 'send your lane token: Authorization: Bearer <token>. The lead mints one per lane with `cut0 token mint --lane <name>`.' }, 401), { bearer: true });
    return ctx;
  };
  // The owner's browser on the board's own origin. Scripts outside a browser can forge these
  // headers; the owner's passkey (not built yet) is what will prove an owner event.
  const fromBoard = (req) => req.headers.host === `localhost:${port}` && req.headers['sec-fetch-site'] === 'same-origin';
  const notBoard = (res) => sendJson(res, 403, { error: 'board only', line: `Only the board page at ${boardOrigin} reads this. Agents use MCP or the API with a lane token.` });
  const meta = (req) => ({ sec_fetch_site: req.headers['sec-fetch-site'], sec_fetch_mode: req.headers['sec-fetch-mode'], user_agent: req.headers['user-agent'] });

  // What the board shows of a post: media by URL, never by path.
  const present = (post) => post && {
    id: post.id, time: post.time, project: post.project, kind: post.kind, lane: post.lane, title: post.title, body: post.body,
    media: post.media.map((m) => ({
      n: m.n, label: m.label ?? null, asset: m.asset, url: `/media/post/${post.id}/${m.n}`, poster: m.type === 'audio' ? null : `/media/post/${post.id}/${m.n}/poster`,
      type: m.type, duration: m.duration ?? null, width: m.width ?? null, height: m.height ?? null, fps: m.fps ?? null,
      status: store.holdOf(m.asset, m.source ?? m.path) === true ? 'held' : m.status,
    })),
    made: post.made, detail: post.detail, where: post.where, supersedes: post.supersedes, superseded_by: post.superseded_by, older: post.older,
    status: post.status, answers: post.answers, comments: post.comments,
  };
  const assetCard = (a, project) => a && {
    id: a.id, type: a.type, duration: a.duration ?? null, width: a.width ?? null, height: a.height ?? null, rate: a.rate ?? null,
    status: store.holdOf(a.id, store.assetPaths(a.id, project)[0]?.path) === true ? 'held' : a.media?.status ?? 'pending',
    url: `/media/asset/${a.id}/file`, poster: a.type === 'audio' ? null : `/media/asset/${a.id}/poster`,
  };
  // After the owner releases a hold, remake what was made with it.
  const remakeFor = (asset) => {
    for (const p of store.assetPaths(asset)) ingest.remake('proxy', p.project, asset);
    for (const r of store.db.prepare('SELECT post, n FROM media WHERE json_extract(data, \'$.asset\') = ?').all(asset)) {
      ingest.remake('post-media', store.getPost(r.post)?.project ?? null, r.post, { n: r.n });
    }
  };

  function page() {
    const projects = store.listProjects();
    const queue = store.queue();
    const rows = projects.map((p) => {
      const j = store.jobSummary(p.id);
      const counts = Object.entries(p.assets).map(([k, v]) => `${v} ${k}`).join(', ') || 'no assets yet';
      return `<li><b>${escapeHtml(p.title)}</b> (${escapeHtml(p.id)}): ${escapeHtml(counts)}; ingest ${j.finished} of ${j.total} jobs done</li>`;
    }).join('');
    const q = queue.map((d) => `<li>${escapeHtml(d.title)} <small>${escapeHtml(d.lane)}, ${escapeHtml(d.id)}</small></li>`).join('');
    return '<!doctype html><html lang="en"><meta charset="utf-8"><title>cut0</title>'
      + '<style>body{font:15px/1.5 -apple-system,system-ui,sans-serif;margin:3rem auto;max-width:40rem;color:#222}small{color:#888}</style>'
      + `<h1>cut0</h1><h2>Projects</h2><ul>${rows || '<li>No projects yet.</li>'}</ul><h2>Open decisions</h2><ul>${q || '<li>None.</li>'}</ul>`
      + '<p><small>The board UI is not built yet. This page lists what the daemon holds.</small></p></html>';
  }

  const handler = async (req, res) => {
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) res.setHeader(k, v);
    const url = new URL(req.url, boardOrigin);
    const p = url.pathname;
    try {
      // DNS rebinding: only our own loopback names.
      if (!hosts.has(String(req.headers.host || ''))) return sendJson(res, 403, { error: 'wrong host', line: `This server answers only on ${boardOrigin}.` });
      const origin = req.headers.origin;
      if (!['GET', 'HEAD'].includes(req.method) && origin !== undefined && origin !== boardOrigin) {
        return sendJson(res, 403, { error: 'foreign origin', line: `Requests from ${origin} are refused.` });
      }
      if (req.method === 'OPTIONS') { res.writeHead(204, { allow: 'GET, HEAD, POST' }); return res.end(); }

      if (p === '/mcp') {
        if (req.method !== 'POST') { res.writeHead(405, { allow: 'POST' }); return res.end(); }
        const ctx = needToken(req);
        const text = await readBody(req);
        let msg;
        try { msg = JSON.parse(text); } catch { return sendJson(res, 400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error: the body is not JSON.' } }); }
        const out = await handleMcp({ msg, headers: req.headers, door, ctx });
        if (out.body === undefined) { res.writeHead(out.status); return res.end(); }
        return sendJson(res, out.status, out.body);
      }

      if (p.startsWith('/media/')) {
        if (!['GET', 'HEAD'].includes(req.method)) return sendJson(res, 405, { error: 'method not allowed' });
        if (!fromBoard(req)) return notBoard(res);
        let m = /^\/media\/post\/(p\d+)\/(\d+)(\/poster)?$/.exec(p);
        if (m) {
          const post = store.getPost(m[1]);
          const item = post?.media.find((x) => x.n === Number(m[2]));
          if (!item) return sendJson(res, 404, { error: 'no such media' });
          return await serveMedia(req, res, item, m[3] ? 'poster' : 'file', {
            hold: store.holdOf(item.asset, item.source ?? item.path), roots: mediaRoots(),
            onStale: () => ingest.remake('post-media', post.project, post.id, { n: item.n }),
          });
        }
        m = /^\/media\/asset\/(a[0-9a-f]{16})\/(file|poster)$/.exec(p);
        if (m) {
          const a = store.getAsset(m[1]);
          const where = a && store.assetPaths(a.id)[0];
          if (!where) return sendJson(res, 404, { error: 'no such asset' });
          const item = { ...a.media, path: where.path, status: a.media?.status ?? 'pending', poster_status: a.media?.poster_status ?? 'pending' };
          return await serveMedia(req, res, item, m[2] === 'poster' ? 'poster' : 'file', {
            hold: store.holdOf(a.id, where.path), roots: [ingest.dirs.proxies, ingest.dirs.posters, ...store.folders(where.project).map((f) => f.path)],
            onStale: () => ingest.remake('proxy', where.project, a.id),
          });
        }
        return sendJson(res, 404, { error: 'not found' });
      }

      if (p.startsWith('/api/owner/')) {
        if (req.method !== 'POST') return sendJson(res, 405, { error: 'method not allowed' });
        if (!fromBoard(req) || origin !== boardOrigin) {
          return sendJson(res, 403, { error: 'owner only', line: `The owner's answers, verdicts and words are accepted only from the board page at ${boardOrigin}. Agents read them with board_inbox; they cannot write them.` });
        }
        const body = await readJson(req);
        const what = p.slice('/api/owner/'.length);
        const ops = {
          answer: () => store.ownerAnswer(body, meta(req)),
          comment: () => store.ownerComment(body, meta(req)),
          verdict: () => store.ownerVerdict(body, meta(req)),
          words: () => store.ownerWords(body, meta(req)),
          setting: () => store.ownerSetting(body, meta(req)),
          release: () => { const ev = store.ownerRelease(body, meta(req)); if (body.asset) remakeFor(body.asset); return ev; },
        };
        if (!ops[what]) return sendJson(res, 404, { error: 'not found' });
        const ev = ops[what]();
        return sendJson(res, 201, { id: ev.id, ref: ev.ref, time: ev.time });
      }

      if (p.startsWith('/api/board/')) {
        if (!['GET', 'HEAD'].includes(req.method)) return sendJson(res, 405, { error: 'method not allowed' });
        if (!fromBoard(req)) return notBoard(res);
        const project = url.searchParams.get('project') || undefined;
        if (p === '/api/board/state') {
          if (project) store.needProject(project);
          return sendJson(res, 200, {
            projects: store.listProjects(), queue: store.queue(project).map(present),
            posts: store.listPosts({ project }).slice(-200).map(present),
            assets: project ? store.listAssets(project).map((a) => assetCard(a, project)) : [],
            claims: project ? store.listClaims({ project, limit: 1000 }) : [],
            jobs: store.jobSummary(project), exports: project ? store.listExports(project).map(({ file, ...x }) => ({ ...x, url: `/api/board/export/${x.id}` })) : [],
          });
        }
        let m = /^\/api\/board\/post\/(p\d+)$/.exec(p);
        if (m) { const post = store.getPost(m[1]); return post ? sendJson(res, 200, present(post)) : sendJson(res, 404, { error: 'no such post' }); }
        m = /^\/api\/board\/asset\/(a[0-9a-f]{16})$/.exec(p);
        if (m) {
          const a = store.getAsset(m[1]);
          const proj = a && store.assetPaths(a.id)[0]?.project;
          return a ? sendJson(res, 200, { ...assetCard(a, proj), observations: store.listObservations({ asset: a.id, project: proj }), claims: store.listClaims({ project: proj, asset: a.id }) }) : sendJson(res, 404, { error: 'no such asset' });
        }
        m = /^\/api\/board\/export\/(x\d+)$/.exec(p);
        if (m) {
          const x = store.getExport(m[1]);
          if (!x || !inside(x.file, [path.join(realData, 'exports')])) return sendJson(res, 404, { error: 'no such export' });
          const data = fs.readFileSync(x.file);
          res.writeHead(200, { 'content-type': 'application/xml; charset=utf-8', 'content-length': data.length, 'content-disposition': `attachment; filename="${x.name.replace(/[^\w .-]/g, '')}.fcpxml"` });
          return res.end(data);
        }
        return sendJson(res, 404, { error: 'not found' });
      }

      if (p.startsWith('/api/')) {
        const ctx = needToken(req);
        let m = /^\/api\/tools\/([a-z_]+)$/.exec(p);
        if (m && req.method === 'POST') {
          const out = await door.call(m[1], ctx, await readJson(req));
          return sendJson(res, WRITES.has(m[1]) && !out.duplicate ? 201 : 200, out);
        }
        if (p === '/api/read' && req.method === 'GET') return sendJson(res, 200, door.read(ctx, url.searchParams.get('uri')));
        if (p === '/api/tokens' && req.method === 'POST') return sendJson(res, 201, door.mint(ctx, await readJson(req)));
        if (p === '/api/tokens/revoke' && req.method === 'POST') return sendJson(res, 200, door.revoke(ctx, await readJson(req)));
        if (p === '/api/status' && req.method === 'GET') {
          if (!ctx.scopes.includes('read')) throw new Refusal({ field: 'token', fix: 'this needs the read scope.' }, 403);
          const { running, ...jobs } = store.jobSummary();
          const { ok, events } = store.verifyChain();
          return sendJson(res, 200, door.guard({
            lane: ctx.lane, scopes: ctx.scopes, chain: { ok, events }, jobs: { ...jobs, running: running.map((j) => ({ id: j.id, kind: j.kind, progress: j.progress })) },
            paused: ingest.paused, projects: store.listProjects().map((x) => x.id),
          }));
        }
        m = null;
        return sendJson(res, 404, { error: 'not found' });
      }

      if (!['GET', 'HEAD'].includes(req.method)) return sendJson(res, 405, { error: 'method not allowed' });
      // The board lives on http://localhost, the origin a passkey can be bound to.
      if (req.headers.host !== `localhost:${port}`) { res.writeHead(302, { location: `${boardOrigin}${p}` }); return res.end(); }
      if (boardDir) {
        const rel = p === '/' ? 'index.html' : p.slice(1);
        const file = path.join(boardDir, rel);
        if (!rel.split('/').some((s) => s.startsWith('.')) && fs.existsSync(file) && inside(fs.realpathSync(file), [boardDir]) && fs.statSync(file).isFile()) {
          const data = fs.readFileSync(file);
          res.writeHead(200, { 'content-type': STATIC_TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream', 'content-length': data.length, 'cache-control': 'no-cache' });
          return res.end(req.method === 'HEAD' ? undefined : data);
        }
        if (p !== '/') return sendJson(res, 404, { error: 'not found' });
      }
      if (p === '/' || p === '/index.html') {
        const html = page();
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
        return res.end(req.method === 'HEAD' ? undefined : html);
      }
      return sendJson(res, 404, { error: 'not found' });
    } catch (e) {
      if (e instanceof Refusal || e?.name === 'Refusal') {
        const headers = e.bearer ? { 'www-authenticate': 'Bearer realm="cut0"' } : {};
        // Too large: the rest of the body is never read. The socket stays open (paused) long enough
        // for the client to read the 413, then it is dropped; closing at once would reset the connection.
        if (e.status === 413) setTimeout(() => req.socket?.destroy(), 2000).unref();
        return sendJson(res, e.status || 422, refusalBody(e), headers);
      }
      if (e?.withheld) return sendJson(res, 500, { error: 'withheld', line: e.message });
      log('error', req.method, p, e);
      return sendJson(res, 500, { error: 'server error', line: door.scrub(e.message || e) });
    }
  };

  for (const s of servers) s.on('request', (req, res) => { handler(req, res); });
  ingest.start();
  log(`cut0 on ${boardOrigin} (MCP at http://127.0.0.1:${port}/mcp); log ${chain.ok ? `intact, ${chain.events} events` : `CHANGED OUTSIDE THE DAEMON at event ${chain.bad}`}`);
  return {
    origin: boardOrigin, api: `http://127.0.0.1:${port}`, port, store, door, ingest, extractor, dataDir: realData, leadToken, chain,
    async stop() {
      await ingest.stop();
      await Promise.all(servers.map((s) => { const c = new Promise((r) => s.close(r)); s.closeAllConnections?.(); return c; }));
      store.close();
    },
  };
}
