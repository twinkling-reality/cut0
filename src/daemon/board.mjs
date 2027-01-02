// Daemon /api/board/* routes and static board asset serving.
import fs from 'node:fs';
import path from 'node:path';
import { DAEMON } from '../store.mjs';
import { checkProjectId } from '../refusal.mjs';
import { readRegularNoFollow } from '../io-safe.mjs';
import { BASE_LIMIT, SUGGESTED_FOLDER } from '../fcp/bases.mjs';
import { slimOf } from '../board-slim.mjs';
import { sendJson, attachJsonBuf, serveFile, inside } from '../media.mjs';
import { alignLyricsLocal } from '../lyrics-align.mjs';
import { resolveSentFilmMedia } from '../sent-films.mjs';
import { messagePage } from '../message-page.mjs';
import { PAGES } from '../board/page-words.js';
import { STATIC_TYPES, readBody, readJson } from './http-utils.mjs';
import { readInTurns } from './in-turns.mjs';
import { aheadIn } from '../board-ahead.mjs';

export function createBoardRoutes({
  store, ingest, previews, door, batches, craft, versionMovies, placesKept, cutOpened, deliver,
  passkeys, stream, chats, loop, realData, boardFiles, boardOrigin, port, app = false,
  fromBoard, notBoard, hasSession, noSession, ownerText, pathOf, present, assetCard,
  followedRoute, rulesRoute, viewRoute, whileMeasured,
}) {
  const qJobsSig = store.db.prepare(
    "SELECT count(*) AS n, coalesce(max(id), 0) AS m, coalesce(max(coalesce(ended, started, created)), '') AS t, coalesce(sum(CASE WHEN status = 'running' THEN 1 ELSE 0 END), 0) AS r, coalesce(sum(CASE WHEN status = 'done' THEN 1 ELSE 0 END), 0) AS d, coalesce(sum(CASE WHEN status = 'failed' THEN 1 ELSE 0 END), 0) AS f FROM jobs",
  );
  const qSeenSig = store.db.prepare("SELECT count(*) AS n, coalesce(max(event_id), 0) AS e, coalesce(max(time), '') AS t FROM owner_seen");
  const stateCache = new Map();
  const assetCardsCache = new Map();

  // A file of the page: a kind a page is made of, inside the folder where its links lead, with no
  // dot at the start of any name on the way, asked for or resolved.
  const dotted = (parts) => parts.some((x) => x.startsWith('.'));
  const boardFile = (rel) => {
    if (dotted(rel.split('/')) || !STATIC_TYPES[path.extname(rel).toLowerCase()]) return null;
    let real;
    try { real = fs.realpathSync(path.join(boardFiles, rel)); } catch { return null; }
    const type = STATIC_TYPES[path.extname(real).toLowerCase()];
    if (!type || !inside(real, [boardFiles]) || real === boardFiles || dotted(path.relative(boardFiles, real).split(path.sep))) return null;
    return { real, type };
  };

  const aheadOf = aheadIn((rel) => boardFile(rel)?.real ?? null);

  async function route(req, res, p, url, origin) {
    if (p === '/api/board/preview' || p.startsWith('/api/board/preview/') || p === '/api/board/previews' || p === '/api/board/stills') {
      if (!fromBoard(req) || (req.method === 'POST' && origin !== boardOrigin)) { notBoard(res); return true; }
      if (!hasSession(req)) { noSession(res); return true; }
      await previews.board(req, res, p, url, req.method === 'POST' ? ownerText(await readJson(req)) : null);
      return true;
    }

    // A version of a part, to play on the Film page: made on this Mac where it has no movie (version-movie.mjs).
    if (p === '/api/board/film-cut/movie' && req.method === 'POST') {
      if (!fromBoard(req) || origin !== boardOrigin) { notBoard(res); return true; }
      if (!hasSession(req)) { noSession(res); return true; }
      const a = ownerText(await readJson(req));
      sendJson(res, 200, versionMovies.ask(checkProjectId(a.project, 'project'), { name: a.name ?? null, part: a.part, version: a.version }));
      return true;
    }

    // That they watch a cut on the Film page (cut-opened.mjs).
    if (p === '/api/board/film-cut/opened' && req.method === 'POST') {
      if (!fromBoard(req) || origin !== boardOrigin) { notBoard(res); return true; }
      if (!hasSession(req)) { noSession(res); return true; }
      sendJson(res, 200, cutOpened.mark(ownerText(await readJson(req))));
      return true;
    }

    // The owner's own timeline as a base for exports: an FCPXML file dropped on the board (the
    // body is the file), or the folder cut0 looks in for them (fcp/bases.mjs).
    if (p === '/api/board/base' || p === '/api/board/base/folder') {
      if (!fromBoard(req) || (req.method === 'POST' && origin !== boardOrigin)) { notBoard(res); return true; }
      if (!hasSession(req)) { noSession(res); return true; }
      if (req.method === 'GET') {
        if (p === '/api/board/base/folder') { sendJson(res, 200, { folders: door.bases.folders(), suggested: SUGGESTED_FOLDER }); return true; }
        const project = checkProjectId(url.searchParams.get('project') ?? '', 'project');
        store.needProject(project);
        sendJson(res, 200, { bases: door.bases.list(project) });
        return true;
      }
      if (req.method !== 'POST') { sendJson(res, 405, { error: 'method not allowed' }); return true; }
      if (p === '/api/board/base') {
        sendJson(res, 201, await door.bases.take(checkProjectId(url.searchParams.get('project') ?? '', 'project'), await readBody(req, BASE_LIMIT, { raw: true }), { source: 'drop' }));
        return true;
      }
      const a = ownerText(await readJson(req));
      sendJson(res, 201, door.bases.setFolder(checkProjectId(a.project, 'project'), a.folder ?? null));
      return true;
    }

    if (p === '/api/board/seen') {
      if (req.method !== 'POST') { sendJson(res, 405, { error: 'method not allowed' }); return true; }
      if (!fromBoard(req) || origin !== boardOrigin) { notBoard(res); return true; }
      if (!hasSession(req)) { noSession(res); return true; }
      sendJson(res, 200, batches.markSeen(ownerText(await readJson(req))));
      return true;
    }

    if (req.method === 'POST' && (p === '/api/board/craft' || p === '/api/board/craft/pair')) {
      if (!fromBoard(req) || origin !== boardOrigin) { notBoard(res); return true; }
      if (!hasSession(req)) { noSession(res); return true; }
      sendJson(res, 200, await craft.post(p, await readJson(req)));
      return true;
    }

    // Local on-demand lyric alignment from owner-supplied lyric text ONLY: never logs or persists raw lyric text.
    if (p === '/api/board/lyrics') {
      if (req.method !== 'POST') { sendJson(res, 405, { error: 'method not allowed' }); return true; }
      if (!fromBoard(req) || origin !== boardOrigin) { notBoard(res); return true; }
      if (!hasSession(req)) { noSession(res); return true; }
      sendJson(res, 200, alignLyricsLocal(store, await readJson(req)));
      return true;
    }

    if (!p.startsWith('/api/board/')) return false;
    if (!['GET', 'HEAD'].includes(req.method)) { sendJson(res, 405, { error: 'method not allowed' }); return true; }
    if (!fromBoard(req)) { notBoard(res); return true; }
    if (!hasSession(req)) { noSession(res); return true; }

    // What a view leaves out of what it reads (board-slim.mjs).
    const slim = slimOf(url.searchParams);
    const answer = (body) => { sendJson(res, 200, slim ? slim(body) : body); return true; };

    await readInTurns(store, p, url.searchParams.get('project'));

    const followedView = followedRoute(p, url.searchParams);
    if (followedView !== undefined) return answer(followedView);

    // For the Film page: whether a chat is there to hear what they say, and which of these it has been told.
    if (p === '/api/board/film-cut/agent') {
      const project = checkProjectId(url.searchParams.get('project'), 'project');
      const of = chats.view(project);
      sendJson(res, 200, { there: [...of.chats, ...of.everywhere].some((c) => c.live), heard: loop.heard(project, (url.searchParams.get('notes') ?? '').split(',').filter((id) => /^t\d{1,12}$/.test(id)).slice(0, 50)) });
      return true;
    }
    // Who was told of each of the owner's decisions, when and how (agent-loop/loop.mjs).
    if (p === '/api/board/told') return answer(loop.view(checkProjectId(url.searchParams.get('project'), 'project')));

    const view = await whileMeasured(p, url.searchParams, () => { const r = rulesRoute(p, url.searchParams); return r !== undefined ? r : viewRoute(p, url.searchParams, slim); }, slim ? url.search : '');
    if (view !== undefined) return answer(view);

    const project = url.searchParams.get('project') || undefined;
    if (p === '/api/board/passkeys') return answer(passkeys.view());

    if (p === '/api/board/state') {
      if (project) store.needProject(project);
      const bucket = Math.floor(Date.now() / 30000);
      const js = qJobsSig.get();
      const ss = qSeenSig.get();
      const paused = ingest.paused;
      const waitNote = ingest.waitNote?.() ?? '';
      const headHash = store.head().hash;
      const stateKey = `${headHash}|${js.n}:${js.m}:${js.t}:${js.r}:${js.d}:${js.f}|${ss.n}:${ss.e}:${ss.t}|${store.activity.lastId()}|${previews.version()}|${JSON.stringify(paused ?? null)}|${waitNote}|${bucket}`;
      const cacheSlot = project ?? '';
      const hit = stateCache.get(cacheSlot);
      if (hit && hit.key === stateKey) return answer(hit.body);
      const projects = store.listProjects();
      let assets = [];
      if (project) {
        const cardsKey = `${headHash}|${bucket}`;
        const cardsHit = assetCardsCache.get(project);
        if (cardsHit && cardsHit.key === cardsKey) {
          assets = cardsHit.assets;
        } else {
          const firstPaths = store.hasHolds() ? store.assetFirstPaths(project) : null;
          assets = store.listAssets(project).map((a) => assetCard(a, project, firstPaths ? (firstPaths.get(a.id) ?? null) : null));
          if (assetCardsCache.size >= 16) assetCardsCache.clear();
          assetCardsCache.set(project, { key: cardsKey, assets });
        }
      }
      const jobSum = store.jobSummary(project);
      const body = {
        projects, all_settings: store.globalSettings(), queue: store.queue(project).map(present),
        posts: store.listPosts({ project }).slice(-200).map(present),
        assets,
        claims: project ? store.listClaims({ project, limit: 1000 }) : [],
        jobs: { ...jobSum, paused, line: ingest.statusLine(jobSum) },
        exports: project ? store.listExports(project).map(({ file, ...x }) => ({ ...x, url: `/api/board/export/${x.id}` })) : [],
        since_seen: project ? store.sinceSeen(project) : store.sinceSeenAll(),
        stream: stream.cursor(),
        identity_ready: true,
      };
      attachJsonBuf(body, Buffer.from(JSON.stringify(body)));
      if (stateCache.size >= 16) stateCache.clear();
      stateCache.set(cacheSlot, { key: stateKey, body });
      return answer(body);
    }

    let m = /^\/api\/board\/post\/(p\d+)$/.exec(p);
    if (m) {
      const post = store.getPost(m[1]);
      if (post) sendJson(res, 200, present(post)); else sendJson(res, 404, { error: 'no such post' });
      return true;
    }

    m = /^\/api\/board\/asset\/(a[0-9a-f]{16})$/.exec(p);
    if (m) {
      const a = store.getAsset(m[1]);
      const proj = a && store.assetPaths(a.id)[0]?.project;
      if (a) sendJson(res, 200, { ...assetCard(a, proj), observations: store.listObservations({ asset: a.id, project: proj }), claims: store.listClaims({ project: proj, asset: a.id }) });
      else sendJson(res, 404, { error: 'no such asset' });
      return true;
    }

    // Stream a sent film MP4 inline for the owner watch player (owner session only).
    if (p === '/api/board/craft/clip') {
      const file = craft.clipFile(url.searchParams);
      if (file) await serveFile(req, res, file, 'video/mp4', { roots: [craft.dir], pathOf: (fd, st) => pathOf(fd, st) });
      else sendJson(res, 404, { error: 'no such clip' });
      return true;
    }

    if (p === '/api/board/sent-films/video') {
      const film = checkProjectId(url.searchParams.get('project'), 'project');
      const media = resolveSentFilmMedia(store, film, url.searchParams.get('name') || null, { clean: url.searchParams.get('clean') === '1' });
      if (!media) { sendJson(res, 404, { error: 'no sent video', line: 'No playable MP4 was found for that sent version.' }); return true; }
      await serveFile(req, res, media.path, path.extname(media.path) === '.mov' ? 'video/quicktime' : 'video/mp4', { roots: [path.dirname(media.path)], pathOf: (fd, st) => pathOf(fd, st) });
      return true;
    }

    // The movie of a version that had none, once it was made (version-movie.mjs).
    if (p === '/api/board/film-cut/movie') {
      const file = versionMovies.fileOf(url.searchParams.get('id'));
      if (file) await serveFile(req, res, file, 'video/mp4', { roots: [path.dirname(file)], pathOf: (fd, st) => pathOf(fd, st) });
      else sendJson(res, 404, { error: 'no such movie' });
      return true;
    }

    // A place they liked or turned down, as it was kept: its movie, its pictures on one sheet, or the one that shows it best (place-copies.mjs).
    if (p === '/api/board/film-place') {
      const what = url.searchParams.get('what') ?? 'movie';
      const file = placesKept?.fileOf(url.searchParams.get('key'), what);
      if (file) await serveFile(req, res, file, what === 'movie' ? 'video/mp4' : 'image/jpeg', { roots: [path.dirname(file)], pathOf: (fd, st) => pathOf(fd, st) });
      else sendJson(res, 404, { error: 'no such place' });
      return true;
    }

    // The film file, or its phone copy, to keep or to play (deliver.mjs).
    if (p === '/api/board/deliver/file') {
      const film = checkProjectId(url.searchParams.get('project'), 'project');
      const file = deliver.fileOf(film, { phone: url.searchParams.get('phone') === '1' });
      if (!file) { sendJson(res, 404, { error: 'no film file', line: 'The film file is not there: it was not made yet, or it was moved.' }); return true; }
      if (url.searchParams.get('inline') !== '1') {
        res.setHeader('content-disposition', `attachment; filename="${path.basename(file).replace(/[^\w .-]/g, '')}"; filename*=UTF-8''${encodeURIComponent(path.basename(file))}`);
      }
      await serveFile(req, res, file, path.extname(file) === '.mov' ? 'video/quicktime' : 'video/mp4', { roots: [path.dirname(file)], pathOf: (fd, st) => pathOf(fd, st) });
      return true;
    }

    // What a file is, without taking it: which film and which version it is of. For a link to it (#/x/x40).
    m = /^\/api\/board\/export\/(x\d+)\/about$/.exec(p);
    if (m) {
      const x = store.getExport(m[1]);
      if (x) sendJson(res, 200, { id: x.id, project: x.project, name: x.name, time: x.time, version: x.version ?? null, url: `/api/board/export/${x.id}` });
      else sendJson(res, 404, { error: 'no such export' });
      return true;
    }

    m = /^\/api\/board\/export\/(x\d+)$/.exec(p);
    if (m) {
      const x = store.getExport(m[1]);
      if (!x || !inside(x.file, [path.join(realData, 'exports')])) { sendJson(res, 404, { error: 'no such export' }); return true; }
      let data;
      try { data = fs.readFileSync(x.file); } catch (e) {
        if (e.code === 'ENOENT') { sendJson(res, 404, { error: 'no such export' }); return true; }
        throw e;
      }
      if (req.method === 'GET') store.recordExportDownload(DAEMON, x.id);
      res.writeHead(200, { 'content-type': 'application/xml; charset=utf-8', 'content-length': data.length, 'content-disposition': `attachment; filename="${x.name.replace(/[^\w .-]/g, '')}.fcpxml"` });
      res.end(req.method === 'HEAD' ? undefined : data);
      return true;
    }

    sendJson(res, 404, { error: 'not found' });
    return true;
  }

  function serveStatic(req, res, p, url) {
    if (!['GET', 'HEAD'].includes(req.method)) return sendJson(res, 405, { error: 'method not allowed' });
    // The board lives on http://localhost, the origin a passkey can be bound to.
    if (req.headers.host !== `localhost:${port}`) { res.writeHead(302, { location: `${boardOrigin}${p}${url.search}` }); return res.end(); }
    const rel = p === '/' ? 'index.html' : p.slice(1);
    const file = boardFile(rel);
    if (file) {
      try {
        // The very file checked: its resolved path, opened without following a link put there since.
        let data = readRegularNoFollow(file.real);
        // Where the Mac app is, the page offers it to a browser nobody is signed in in (sign-in.js).
        if (rel === 'index.html') data = Buffer.from(aheadOf(app ? data.toString('utf8').replace('<html lang="en">', '<html lang="en" data-app>') : data.toString('utf8')));
        res.writeHead(200, { 'content-type': file.type, 'content-length': data.length, 'cache-control': 'no-cache' });
        return res.end(req.method === 'HEAD' ? undefined : data);
      } catch { /* gone or swapped since: not found */ }
    }
    // An address somebody opened in a browser gets a page; a program gets the word for it.
    if (req.headers['sec-fetch-dest'] === 'document') {
      res.writeHead(404, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      return res.end(req.method === 'HEAD' ? undefined : messagePage({ title: PAGES.noPage.title, action: { label: PAGES.noPage.button, href: '/' } }));
    }
    return sendJson(res, 404, { error: 'not found' });
  }

  return { route, serveStatic };
}
