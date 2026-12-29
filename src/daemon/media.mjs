// Daemon /media/* routes: signed board playback of proxies, posters, previews, and stills.
import fs from 'node:fs';
import path from 'node:path';
import { AGAIN_LINE, sendJson, serveMedia, inside, relocateDataPath } from '../media.mjs';

export function createMediaRoutes({ store, ingest, previews, realData, footage, copyHere, pathOf, mediaRoots, fromBoard, notBoard, hasSession, noSession, signedNow }) {
  const relocateItem = (item, roots) => {
    const out = { ...item };
    const has = (p) => typeof p === 'string' && p.startsWith('/') && fs.existsSync(p) && inside((() => { try { return fs.realpathSync(p); } catch { return ''; } })(), roots);
    if (typeof out.serve === 'string' && !has(out.serve)) {
      const rel = (out.proxy || out.remux || out.serve.includes('/proxies/') ? relocateDataPath(out.serve, realData, 'proxies') : null)
        ?? relocateDataPath(out.serve, realData, 'store');
      if (rel) out.serve = rel;
    }
    if (typeof out.poster === 'string' && !has(out.poster)) {
      const rel = relocateDataPath(out.poster, realData, 'posters');
      if (rel) out.poster = rel;
    }
    if (typeof out.path === 'string' && !has(out.path)) {
      const rel = relocateDataPath(out.path, realData, 'store');
      if (rel) out.path = rel;
    }
    return out;
  };

  async function route(req, res, p, url) {
    if (!p.startsWith('/media/')) return false;
    if (!['GET', 'HEAD'].includes(req.method)) { sendJson(res, 405, { error: 'method not allowed' }); return true; }
    if (!fromBoard(req)) { notBoard(res); return true; }
    if (p.startsWith('/media/preview/')) { await previews.serve(req, res, url, { session: hasSession(req), pathOf }); return true; }
    if (p.startsWith('/media/still/')) { await previews.serveStill(req, res, url, { session: hasSession(req), pathOf }); return true; }
    if (!hasSession(req) && !signedNow(p, url)) { noSession(res); return true; }

    let m = /^\/media\/post\/(p\d+)\/(\d+)(\/poster)?$/.exec(p);
    if (m) {
      const post = store.getPost(m[1]);
      const item = post?.media.find((x) => x.n === Number(m[2]));
      if (!item) { sendJson(res, 404, { error: 'no such media' }); return true; }
      if (item.preview) {
        if (m[3]) sendJson(res, 404, { error: 'a preview has no poster' });
        else await previews.serveId(req, res, item.preview, { pathOf });
        return true;
      }
      const roots = mediaRoots();
      if (!m[3] && item.asset && !(await copyHere(item.asset))) { sendJson(res, 503, { status: 'pending', line: AGAIN_LINE }, { 'retry-after': '2' }); return true; }
      await serveMedia(req, res, relocateItem(item, roots), m[3] ? 'poster' : 'file', {
        hold: store.holdOf(item.asset, item.source ?? item.path), roots, pathOf,
        onStale: () => ingest.remake('post-media', post.project, post.id, { n: item.n }),
      });
      return true;
    }

    m = /^\/media\/asset\/(a[0-9a-f]{16})\/(file|poster)$/.exec(p);
    if (m) {
      const a = store.getAsset(m[1]);
      const where = a && store.assetPaths(a.id)[0];
      if (!where) { sendJson(res, 404, { error: 'no such asset' }); return true; }
      const roots = [ingest.dirs.proxies, ingest.dirs.posters, path.join(realData, 'store'), ...store.folders(where.project, { ever: true }).map((f) => f.path), ...footage];
      if (m[2] === 'file' && !(await copyHere(a.id))) { sendJson(res, 503, { status: 'pending', line: AGAIN_LINE }, { 'retry-after': '2' }); return true; }
      const item = relocateItem({ ...a.media, path: where.path, status: a.media?.status ?? 'pending', poster_status: a.media?.poster_status ?? 'pending' }, roots);
      await serveMedia(req, res, item, m[2] === 'poster' ? 'poster' : 'file', {
        hold: store.holdOf(a.id, where.path), roots, pathOf,
        onStale: () => ingest.remake('proxy', where.project, a.id),
      });
      return true;
    }

    sendJson(res, 404, { error: 'not found' });
    return true;
  }

  return { route };
}
