// The door: everything an agent can do, the same over MCP, the HTTP API and the CLI. The lane comes
// from the caller's token, never from the request body. Every result passes an output filter:
// class N (file paths, proxies, posters, held words) never appears in anything an agent receives,
// and class P (transcript lines) only when the owner has shared speech for that project.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { Refusal, checkLane, checkProjectId, isStr } from './refusal.mjs';
import { validatePost } from './posts.mjs';
import { agentActor, DAEMON } from './store.mjs';
import { contentId, inspect, withHold, copyIntoStore, inside } from './media.mjs';
import { parseSubject, checkHold, readTime, round6, ASSET_ID } from './records.mjs';
import { buildFcpxml } from './fcpxml.mjs';
import { seconds } from './time.mjs';

export const SCOPES = ['read', 'propose', 'post', 'ingest', 'export', 'relay', 'replay', 'tokens'];
export const LANE_SCOPES = ['read', 'propose', 'post', 'ingest', 'export'];
export const LEAD_SCOPES = [...LANE_SCOPES, 'relay', 'tokens'];
// Anything shaped like an absolute path on this Mac, even cut short, counts as class N.
const LOCAL_PATH = /(^|[^\w.])\/(Users|Volumes|private|var|tmp|home|Library|System)\//;
const LOCAL_PATH_ALL = /(^|[^\w.])\/(?:Users|Volumes|private|var|tmp|home|Library|System)\/\S*/g;
export const DEFAULT_BUDGET = { posts_per_hour: 120, claims_per_hour: 20000, calls_per_minute: 600 };
// Which scope each tool needs.
export const TOOL_SCOPES = {
  find: 'read', read: 'read', board_inbox: 'read', lane_resume: 'read',
  propose: 'propose', board_post: 'post', lane_checkpoint: 'post',
  ingest: 'ingest', export_fcpxml: 'export', relay: 'relay',
};

const short = (v, n = 80) => {
  const s = typeof v === 'string' ? v : JSON.stringify(v);
  return s.length > n ? `${s.slice(0, n - 1)}...` : s;
};
const span = (a) => (a?.in_s !== null && a?.in_s !== undefined ? `${a.asset} ${a.in_s}-${a.out_s} s` : a?.asset ?? 'project');

export function createDoor({ store, ingest, dataDir, origin, footage = [], log = () => {} }) {
  const storeDir = path.join(dataDir, 'store');
  const exportDir = path.join(dataDir, 'exports');
  const calls = new Map();

  // ---------- who is calling ----------

  function need(ctx, scope) {
    if (!ctx?.lane) throw new Refusal({ field: 'token', fix: 'send your lane token: Authorization: Bearer <token>. The lead mints one per lane with `cut0 token mint --lane <name>`.' }, 401);
    if (!ctx.scopes.includes(scope)) throw new Refusal({ field: 'token', fix: `your token for ${ctx.lane} does not have the "${scope}" scope.` }, 403);
    const b = { ...DEFAULT_BUDGET, ...(ctx.budget ?? {}) };
    const now = Date.now();
    const recent = (calls.get(ctx.lane) ?? []).filter((t) => now - t < 60000);
    if (recent.length >= b.calls_per_minute) throw new Refusal({ field: 'budget', fix: `${ctx.lane} made ${recent.length} calls in the last minute; the budget is ${b.calls_per_minute}. Wait a minute.` }, 429);
    recent.push(now);
    calls.set(ctx.lane, recent);
    return b;
  }
  // A body that names a lane must name the token's own.
  function sameLane(ctx, body) {
    if (body && body.lane !== undefined && body.lane !== ctx.lane) {
      throw new Refusal({ field: 'lane', fix: `your token is for lane ${ctx.lane}; you act only as ${ctx.lane}. Leave lane out.` }, 403);
    }
  }
  const env = (ctx) => agentActor(ctx.lane, { tool: ctx.model ?? ctx.client?.name ?? null, version: ctx.model ? null : ctx.client?.version ?? null });
  const hourAgo = () => new Date(Date.now() - 3600000).toISOString();

  // ---------- the output filter ----------

  let nCache = { head: -1, values: [] };
  function nValues() {
    const h = store.head().id;
    if (nCache.head === h) return nCache.values;
    const set = new Set([dataDir, ...footage]);
    const folders = new Set(store.allFolders());
    // Every folder and media file path, and each file's name with its extension (names can carry people's names).
    for (const p of [...store.allPaths(), ...store.allMediaPaths()]) {
      set.add(p);
      if (!folders.has(p) && path.extname(p)) set.add(path.basename(p));
    }
    nCache = { head: h, values: [...set].filter((s) => typeof s === 'string' && s.length >= 5) };
    return nCache.values;
  }
  // Throws when a result would carry class N data. Nothing is sent in that case.
  const carries = (text) => LOCAL_PATH.test(text) || nValues().some((v) => text.includes(v) || text.includes(JSON.stringify(v).slice(1, -1)));
  function guard(result) {
    const text = JSON.stringify(result);
    {
      if (carries(text)) {
        log('output filter withheld a result that carried a file path or name');
        throw Object.assign(new Error('The door withheld this result: it would have carried private data (a file path or name). Report this to the lead.'), { withheld: true });
      }
    }
    return result;
  }
  // The same for refusal text: file paths and names are blanked.
  function redact(e) {
    if (!(e instanceof Refusal)) return e;
    const vals = nValues();
    e.problems = e.problems.map((p) => ({ ...p, fix: vals.reduce((s, v) => s.split(v).join('<file>'), p.fix) }));
    return e;
  }
  const classes = (project) => (store.settingsOf(project)['share.speech'] ? ['D', 'P'] : ['D']);
  const allowed = (cls, project) => cls === 'D' || (cls === 'P' && classes(project).includes('P'));
  const withheld = (cls) => ({ withheld: cls === 'P' ? 'class P: transcript lines are shared with agents only when the owner turns on share.speech for this project' : 'class N' });

  // ---------- views an agent sees ----------

  function assetView(a, project) {
    if (!a) return null;
    const hold = store.holdOf(a.id, store.assetPaths(a.id, project)[0]?.path);
    const { media, plan, reasons, proxy, full_hash: fh, ...probe } = a;
    return {
      ...probe, uri: `cut0://asset/${a.id}`, hashed: !!fh,
      media: { status: hold === true ? 'held' : media?.status ?? 'pending', proxy: !!media?.proxy, poster: media?.poster_status ?? 'pending', ...(Array.isArray(hold) ? { held_ranges: hold } : {}) },
      interlaced: !!plan?.interlaced,
    };
  }
  function observationView(o, { full = false } = {}) {
    if (!o || o.class === 'N') return null;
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
    return v;
  }
  const claimView = (c) => (c && c.class !== 'N' && allowed(c.class, c.project) ? { ...c, uri: `cut0://claim/${c.id}` } : null);
  const postView = (p) => p && {
    id: p.id, time: p.time, project: p.project, lane: p.lane, kind: p.kind, title: p.title, body: p.body, made: p.made, detail: p.detail,
    where: p.where, status: p.status, supersedes: p.supersedes, superseded_by: p.superseded_by, older: p.older, url: `${origin}/#/p/${p.id}`,
    media: p.media.map((m) => ({ n: m.n, label: m.label ?? null, asset: m.asset, type: m.type, duration: m.duration ?? null, status: m.status ?? null })),
    answers: p.answers, comments: p.comments,
  };
  const wordsView = (w) => (w.class === 'N' ? null : allowed(w.class, w.project) ? w : { id: w.id, time: w.time, about: w.about, ...withheld(w.class) });

  function line(hit) {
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
      return v && { id: w.id, type: 'owner_words', line: v.withheld ? 'owner words [withheld]' : `owner: "${short(w.text)}"${w.about ? ` on ${span(w.about)}` : ''}` };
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
      const known = ['claim', 'observation', 'post', 'owner_words', 'asset'];
      if (types && types.some((t) => !known.includes(t))) throw new Refusal({ field: 'type', fix: `type is one of ${known.join(', ')}.` });
      let items = [];
      if (isStr(a.text)) {
        const hits = store.search({ text: a.text, project: a.project, types: types?.filter((t) => t !== 'asset'), classes: a.project ? classes(a.project) : ['D'], limit: limit * 4 });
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
        items = items.slice(0, limit);
      }
      return { count: items.length, items };
    },

    read(ctx, a = {}) {
      need(ctx, 'read');
      return readUri(a.uri);
    },

    propose(ctx, a = {}) {
      const b = need(ctx, 'propose');
      sameLane(ctx, a);
      const n = Array.isArray(a.claims) ? a.claims.length : 0;
      const used = store.countSince(ctx.lane, ['claim'], hourAgo());
      if (used + n > b.claims_per_hour) throw new Refusal({ field: 'budget', fix: `${ctx.lane} proposed ${used} claims in the last hour; the budget is ${b.claims_per_hour}.` }, 429);
      if (Array.isArray(a.claims) && carries(JSON.stringify(a.claims))) {
        throw new Refusal({ field: 'claims', fix: 'a claim carries a file path or file name. Claims are shared with other agents: name media by asset id or a cut0:// address, never by path.' });
      }
      const ids = store.propose(env({ ...ctx, model: a.model ?? ctx.model }), a.project, a.claims);
      return { ids, line: `Proposed ${ids.length} claim${ids.length === 1 ? '' : 's'} (${ids.slice(0, 5).join(', ')}${ids.length > 5 ? ', ...' : ''}) in ${a.project}. The owner's verdicts come back in board_inbox.` };
    },

    async board_post(ctx, input = {}) {
      const b = need(ctx, 'post');
      sameLane(ctx, input);
      if (store.countSince(ctx.lane, ['post'], hourAgo()) >= b.posts_per_hour) throw new Refusal({ field: 'budget', fix: `${ctx.lane} posted ${b.posts_per_hour} times in the last hour, its budget.` }, 429);
      const p = validatePost({ ...input, lane: ctx.lane });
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
      const roots = [...store.allFolders(), ...footage, storeDir];
      const pub = [];
      const files = [];
      const notes = [];
      let copied = 0;
      for (const [i, m] of p.media.entries()) {
        const field = `media[${i}].path`;
        let real;
        try { real = await fsp.realpath(m.path); } catch { throw new Refusal({ field, fix: 'that file does not exist on this Mac: give the absolute path of the file itself.' }); }
        const { id } = await contentId(real).catch(() => { throw new Refusal({ field, fix: 'that file cannot be read.' }); });
        const info = await inspect(real, field, { id });
        if (m.hold) store.hold(env(ctx), { asset: id, path: real, hold: checkHold(m.hold, `media[${i}].hold`), project: p.project });
        let served = real;
        if (!inside(real, roots)) {
          served = await copyIntoStore(real, id, storeDir);
          copied++;
        }
        const hold = store.holdOf(id, real);
        if (Array.isArray(hold) && info.type === 'image') throw new Refusal({ field: `media[${i}].hold`, fix: 'hold ranges apply to video or sound; for a still use "hold": true.' });
        const item = withHold({ ...info, path: served, hold: hold ?? undefined });
        pub.push({ n: i, label: m.label ?? null, asset: id, type: info.type, duration: info.duration ?? null, width: info.width ?? null, height: info.height ?? null, fps: info.fps ?? null });
        const { hold: _h, ...file } = item;
        files.push({ ...file, n: i, asset: id, ...(served !== real ? { source: real } : {}), status: hold === true ? 'held' : item.status, poster_status: hold === true ? 'held' : item.poster_status });
      }
      const { post, duplicate } = store.addPost(env(ctx), { ...p, media: pub }, files);
      if (duplicate) return { id: post.id, duplicate: true, url: `${origin}/#/p/${post.id}`, line: `Already posted as ${post.id}; returned that post.` };
      ingest.queuePostMedia(post);
      const proxies = files.filter((f) => f.proxy);
      if (proxies.length) notes.push(`making ${proxies.length === 1 ? 'a proxy' : `${proxies.length} proxies`} (${[...new Set(proxies.flatMap((f) => f.reasons))].join(', ')})`);
      if (copied) notes.push(`${copied === 1 ? 'one file was' : `${copied} files were`} outside the served folders and ${copied === 1 ? 'was' : 'were'} copied into cut0's store`);
      if (p.supersedes) notes.push(`folds ${p.supersedes} under it`);
      return { id: post.id, url: `${origin}/#/p/${post.id}`, line: `Posted ${p.kind} ${post.id} "${p.title}" in ${ctx.lane}${notes.length ? `; ${notes.join('; ')}` : ''}.` };
    },

    board_inbox(ctx, a = {}) {
      need(ctx, 'read');
      sameLane(ctx, a);
      if (a.after !== undefined && !(Number.isInteger(a.after) && a.after >= 0)) throw new Refusal({ field: 'after', fix: 'after must be the "next" number from your last inbox read, or 0.' });
      const from = Number.isInteger(a.after) ? a.after : (store.lane(ctx.lane)?.cursor ?? 0);
      return store.inbox(ctx.lane, from);
    },

    lane_checkpoint(ctx, cp = {}) {
      need(ctx, 'post');
      sameLane(ctx, cp);
      const ev = store.checkpoint(env(ctx), cp);
      return { id: ev.id, line: `Checkpoint ${ev.id} stored for ${ctx.lane}${Number.isInteger(cp?.cursor) ? `; inbox cursor now ${cp.cursor}` : ''}.` };
    },

    lane_resume(ctx, a = {}) {
      need(ctx, 'read');
      sameLane(ctx, a);
      const lane = ctx.lane;
      const row = store.lane(lane);
      const cursor = row?.cursor ?? 0;
      const posts = store.listPosts({ lane }).map((p) => ({ id: p.id, project: p.project, kind: p.kind, title: p.title, time: p.time, status: p.status, url: `${origin}/#/p/${p.id}`, older: p.older }));
      const inbox = store.inbox(lane, cursor);
      const open = posts.filter((p) => p.kind === 'decision' && p.status === 'open').length;
      const claims = store.listClaims({ author: lane });
      return {
        lane, checkpoint: store.lastCheckpoint(lane), cursor, posts, inbox,
        claims: { total: claims.length, by_status: claims.reduce((m, c) => ({ ...m, [c.status]: (m[c.status] ?? 0) + 1 }), {}) },
        line: row || claims.length
          ? `${lane}: ${posts.length} posts (${open} open decisions), ${claims.length} live claims, ${inbox.items.length} owner answers, comments or verdicts since cursor ${cursor}.`
          : `${lane} has no posts, claims or checkpoints yet.`,
      };
    },

    async ingest(ctx, a = {}) {
      need(ctx, 'ingest');
      checkProjectId(a.project);
      if (!isStr(a.folder) || !path.isAbsolute(a.folder)) throw new Refusal({ field: 'folder', fix: 'folder is the absolute path of a folder of footage, stills or sound on this Mac.' });
      let real;
      try { real = await fsp.realpath(a.folder); } catch { throw new Refusal({ field: 'folder', fix: 'that folder does not exist on this Mac.' }); }
      if (!fs.statSync(real).isDirectory()) throw new Refusal({ field: 'folder', fix: 'that is a file, not a folder: give the folder that holds the media.' });
      if (real === dataDir || real.startsWith(dataDir + path.sep)) throw new Refusal({ field: 'folder', fix: 'that folder is inside cut0\'s own data folder.' });
      const { created } = store.createProject(env(ctx), { id: a.project, title: a.title });
      const { added } = store.addFolder(env(ctx), a.project, { path: real, reference: !!a.reference });
      const job = ingest.folder(a.project, real, { reference: !!a.reference });
      return {
        project: a.project, job: job.id, created,
        line: `${created ? 'Created' : 'Using'} project ${a.project}; ${added ? 'added the folder and started' : 'started again'} ingest (job ${job.id}). Progress: read("cut0://project/${a.project}").`,
      };
    },

    async export_fcpxml(ctx, a = {}) {
      need(ctx, 'export');
      store.needProject(a.project);
      if (!isStr(a.name) || !/^[\w .-]{1,80}$/.test(a.name)) throw new Refusal({ field: 'name', fix: 'name is a short file name: letters, digits, spaces, dots and dashes, e.g. "rough cut 1".' });
      if (!Array.isArray(a.ranges) || !a.ranges.length) throw new Refusal({ field: 'ranges', fix: 'ranges lists what goes in, in order: claim ids ("c12"), observation ids ("o40"), range URIs, or {"asset", "in", "out"}.' });
      const getAsset = (id) => (store.inProject(a.project, id) ? store.getAsset(id) : null);
      const clips = a.ranges.map((r, i) => {
        const field = `ranges[${i}]`;
        let about = null;
        let note = null;
        if (typeof r === 'string' && /^[co]\d+$/.test(r)) {
          const rec = r.startsWith('c') ? store.getClaim(r) : store.getObservation(r);
          if (!rec || rec.project !== a.project || rec.class === 'N') throw new Refusal({ field, fix: `${r} is not a record of project ${a.project}.` }, 404);
          if (!rec.about?.in) throw new Refusal({ field, fix: `${r} is not about a range of an asset.` });
          about = rec.about;
          note = `cut0 ${r}`;
        } else {
          const s = parseSubject(r, { project: a.project, getAsset }, field);
          if (!s.about?.in) {
            const asset = getAsset(s.about?.asset);
            if (!asset) throw new Refusal({ field, fix: 'give a range, not the whole project.' });
            about = { asset: asset.id, in: '0', out: String(asset.duration) };
          } else about = s.about;
          note = `cut0 ${s.subject}`;
        }
        const asset = getAsset(about.asset);
        const src = store.assetPaths(about.asset, a.project)[0]?.path;
        if (!asset || !src) throw new Refusal({ field, fix: `asset ${about.asset} is not in project ${a.project}.` }, 404);
        if (store.holdOf(asset.id, src) === true) throw new Refusal({ field, fix: `${asset.id} is held by the owner; it is not exported.` }, 403);
        return { asset, src, in: about.in, out: about.out, note, name: a.labels?.[i] };
      });
      const { text, info } = buildFcpxml({ title: a.title ?? a.name, event: a.event ?? `cut0 ${a.project}`, clips, rate: a.rate });
      const dir = path.join(exportDir, a.project);
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      const file = path.join(dir, `${a.name.replace(/\s+/g, '-')}-${Date.now()}.fcpxml`);
      await fsp.writeFile(file, text, { mode: 0o600 });
      const sha = crypto.createHash('sha256').update(text).digest('hex');
      const ev = store.recordExport(env(ctx), a.project, { name: a.name, file, sha256: sha, info: { ...info, format: 'FCPXML 1.14' } });
      return {
        id: ev.ref, name: a.name, format: 'FCPXML 1.14', rate: info.rate_name, duration_s: round6(info.duration_s), clips: info.clips.length, warnings: info.warnings, sha256: sha,
        line: `Exported "${a.name}" as ${ev.ref}: ${info.clips.length} clips, ${round6(info.duration_s)} s at ${info.rate_name} fps. The owner opens it from the board (${origin}/#/x/${ev.ref}).`,
      };
    },

    relay(ctx, a = {}) {
      need(ctx, 'relay');
      if (a.post !== undefined) {
        const ev = store.relay(ctx.lane, a);
        return { id: ev.id, line: `Relayed the owner's chat words on ${a.post} (event ${ev.id}, author relayed).` };
      }
      const ev = store.words({ actor: 'relayed', type: 'agent', relayed_by: ctx.lane }, a);
      return { id: ev.ref, line: `Recorded the owner's words as ${ev.ref} (author relayed).` };
    },
  };

  // ---------- read ----------

  function readUri(uri) {
    if (typeof uri !== 'string' || !uri.startsWith('cut0://')) throw new Refusal({ field: 'uri', fix: 'uri is a cut0:// address, e.g. "cut0://projects", "cut0://project/<id>", "cut0://asset/<id>", "cut0://range/<asset>/<in>-<out>", "cut0://claim/<id>".' });
    let m;
    if (uri === 'cut0://projects') return { uri, projects: store.listProjects().map((p) => ({ ...p, uri: `cut0://project/${p.id}` })) };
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
      const project = store.assetPaths(a.id)[0]?.project;
      const obs = store.listObservations({ asset: a.id, project, full: true });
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
      const project = store.assetPaths(a.id)[0]?.project;
      const s = parseSubject({ asset: a.id, in: m[2], out: m[3] }, { project, getAsset: () => a }, 'uri');
      const lo = seconds(s.about.in).toNumber();
      const hi = seconds(s.about.out).toNumber();
      const obs = store.listObservations({ asset: a.id, project, full: true });
      const within = (t) => t >= lo && t < hi;
      const loud = obs.find((o) => o.name === 'loudness.momentary')?.value;
      const lv = loud ? loud.values.filter((v, k) => within(loud.t0 + k * loud.step - 0.2) && v > -120) : [];
      const mot = obs.find((o) => o.name === 'motion.ydif')?.value;
      const mv = mot ? mot.values.filter((v, k) => k > 0 && within(mot.times[k])) : [];
      const held = obs.find((o) => o.name === 'motion.held')?.value?.frames?.filter((f) => within(f.t)) ?? [];
      const frames = obs.find((o) => o.name === 'vision.frames')?.value?.frames?.filter((f) => within(f.t)) ?? [];
      const sound = obs.find((o) => o.name === 'sound.windows')?.value?.windows?.filter((w) => within(w.t + w.d / 2)) ?? [];
      const overlap = (o) => o.about?.in_s < hi && o.about?.out_s > lo;
      return {
        uri: s.subject, asset: a.id, in: s.about.in, out: s.about.out, in_s: round6(lo), out_s: round6(hi),
        loudness: lv.length ? { max: Math.max(...lv), mean: round6(10 * Math.log10(lv.reduce((x, v) => x + 10 ** (v / 10), 0) / lv.length)), unit: 'LUFS momentary' } : null,
        motion: mv.length ? { mean: round6(mv.reduce((x, v) => x + v, 0) / mv.length), max: Math.max(...mv), held_frames: held } : null,
        sound: sound.length ? { speech: round6(sound.filter((w) => w.speech >= 0.5).length / sound.length), labels: [...new Set(sound.flatMap((w) => w.top.map((t) => t[0])))].slice(0, 8) } : null,
        vision: frames.length ? { people_max: Math.max(...frames.map((f) => f.people ?? 0)), labels: [...new Set(frames.flatMap((f) => (f.labels ?? []).map((l) => l[0])))].slice(0, 8) } : null,
        moments: obs.filter((o) => o.name === 'segment.moment' && overlap(o)).map((o) => ({ id: o.id, in_s: o.about.in_s, out_s: o.about.out_s, why: o.value.why })),
        speech: obs.filter((o) => o.name === 'speech.text' && overlap(o)).map((o) => observationView(o, { full: true })).filter(Boolean)
          .map((v) => (v.withheld ? { id: v.id, about: v.about, withheld: v.withheld } : { id: v.id, about: v.about, text: v.value.text })),
        claims: store.listClaims({ project, asset: a.id, overlap: [lo, hi] }).map(claimView).filter(Boolean),
        owner_words: store.listOwnerWords({ project, overlap: [lo, hi] }).map(wordsView).filter(Boolean),
      };
    }
    if ((m = /^cut0:\/\/observation\/(o\d+)$/.exec(uri))) {
      const v = observationView(store.getObservation(m[1]), { full: true });
      if (!v) throw new Refusal({ field: 'uri', fix: `no observation ${m[1]}.` }, 404);
      return { uri, observation: v };
    }
    if ((m = /^cut0:\/\/claim\/(c\d+)$/.exec(uri))) {
      const c = claimView(store.getClaim(m[1]));
      if (!c) throw new Refusal({ field: 'uri', fix: `no claim ${m[1]}.` }, 404);
      return { uri, claim: c, verdicts: store.verdictsOn(c.id), current: store.currentValues(c.project, c.subject) };
    }
    if ((m = /^cut0:\/\/post\/(p\d+)$/.exec(uri))) {
      const p = store.getPost(m[1]);
      if (!p) throw new Refusal({ field: 'uri', fix: `no post ${m[1]}.` }, 404);
      return { uri, post: postView(p) };
    }
    if ((m = /^cut0:\/\/run\/(r\d+)$/.exec(uri))) {
      const r = store.getRun(m[1]);
      if (!r) throw new Refusal({ field: 'uri', fix: `no run ${m[1]}.` }, 404);
      return { uri, run: r };
    }
    if ((m = /^cut0:\/\/export\/(x\d+)$/.exec(uri))) {
      const x = store.getExport(m[1]);
      if (!x) throw new Refusal({ field: 'uri', fix: `no export ${m[1]}.` }, 404);
      const { file, ...rest } = x;
      return { uri, export: rest };
    }
    throw new Refusal({ field: 'uri', fix: `${uri} is not a cut0 address this door knows. Try "cut0://projects".` }, 404);
  }

  return {
    tools,
    // Run one tool for a caller. Results pass the output filter; refusals have file paths blanked.
    async call(name, ctx, args) {
      if (!tools[name]) throw new Refusal({ field: 'tool', fix: `no tool ${name}. Tools: ${Object.keys(tools).join(', ')}.` }, 404);
      if (args !== undefined && (!args || typeof args !== 'object' || Array.isArray(args))) throw new Refusal({ field: 'arguments', fix: `${name} takes an object.` });
      try {
        return guard(await tools[name](ctx, args ?? {}));
      } catch (e) {
        throw redact(e);
      }
    },
    read: (ctx, uri) => { need(ctx, 'read'); try { return guard(readUri(uri)); } catch (e) { throw redact(e); } },
    toolsFor: (ctx) => Object.keys(TOOL_SCOPES).filter((t) => ctx?.scopes?.includes(TOOL_SCOPES[t])),
    guard,
    // Error text with every file path and name blanked, for replies to unexpected failures.
    scrub: (text) => nValues().reduce((s, v) => s.split(v).join('<file>'), String(text)).replace(LOCAL_PATH_ALL, '$1<path>'),
    nValues,
    // Lane tokens: only a caller with the tokens scope mints or revokes them.
    mint(ctx, { lane, scopes = LANE_SCOPES, budget = {}, note } = {}) {
      need(ctx, 'tokens');
      checkLane(lane);
      const bad = [].concat(scopes).filter((s) => !SCOPES.includes(s));
      if (bad.length) throw new Refusal({ field: 'scopes', fix: `unknown scopes ${bad.join(', ')}; scopes are ${SCOPES.join(', ')}.` });
      return store.mintToken(env(ctx), { lane, scopes: [].concat(scopes), budget, note: note ?? `minted by ${ctx.lane}` });
    },
    revoke(ctx, { lane, token } = {}) {
      need(ctx, 'tokens');
      store.revokeTokens(env(ctx), { lane, token });
      return { line: token ? 'Revoked that token.' : `Revoked every token of ${lane}.` };
    },
  };
}

export { DAEMON };
