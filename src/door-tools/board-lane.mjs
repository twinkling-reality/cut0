// Board, lane, ingest, relay, and film_parts tool handlers for door tools.
import fsp from 'node:fs/promises';
import { Refusal, checkProjectId, unknownFields } from '../refusal.mjs';
import { validatePost } from '../posts.mjs';
import { contentId, inspect, withHold, inside } from '../media.mjs';
import { mediaType, resolveAsset } from '../ingest.mjs';
import { WHYS } from '../ingest/why.mjs';
import { mayStart, stillsSent } from '../stills-sent.mjs';
import { agentMayRead } from '../scan-rules.mjs';
import { checkHold, checkRanges, mergeHolds, ASSET_ID } from '../records.mjs';
import { heldSince, holdsNow } from '../held-copies.mjs';
import { scopeOf, writeScopeOf } from '../scene-work.mjs';
import { FILM } from '../scenes.mjs';
import { hears } from '../own-film.mjs';
import { planFilmParts, planFilmPatch } from '../scene-plan.mjs';
import { inboxForAgent } from '../read-budget.mjs';
import { keepsOf, keepsLine } from '../keeps.mjs';
import { askInRecords } from '../says-why.mjs';
import { checkShape } from '../door-filter.mjs';
import { safeWords } from '../agent-loop/words.mjs';
import { relayBatchVerdicts } from './relay-verdicts.mjs';
import { relayedStory } from './stories.mjs';
import { clipsOfFilm, theirWords } from '../their-words.mjs';
import { besideOf } from '../like-before.mjs';
import { SAID_NO, turnedDown } from '../turned-down.mjs';
import { plural, rulesIn, stillOpen } from './views.mjs';
import { BY_AGENT } from '../moments-read.mjs';
import { smallFirstOfMovie } from '../first-minute.mjs';
import { postAt } from '../links.mjs';
import { besideItsFile } from '../places.mjs';

// Why a post does not take a file, the same for every one it does not take: where it would be taken,
// what the owner does for it, and the way that needs no post.
export const NO_POST_FILE = 'a post takes a video, still or sound file only from a folder the owner added as footage of a film, and not from a folder of frames, proxies or renders inside it: give its absolute path there, or ask the owner to add its folder in cut0 (Settings, Folders, Add footage). The movie of a version needs no post: saved beside its version file in a followed folder, under the same name with -preview at the end, it plays with that version by itself.';

export function createBoardLaneTools({
  store, ingest, dataDir, keyDir, origin, footage, previews, remakeFor, addFolder,
  graph, need, sameLane, env, hourAgo, boundOf, filmsOf, carries, filmCut, log,
  loop, onlyFilm, filmOf, heardOf, views, saidYes = null,
}) {
  const { checkModel, resolveModel } = views;

  // Moments, for the chats of a film the owner lets look for them (agent.moments): which clips, and the stop, and nothing else.
  function mayLookForMoments(ctx, a) {
    need(ctx, 'propose'); store.needProject(a.project);
    const bad = unknownFields(a, ['project', 'layer', 'assets', 'except', 'in_order', 'stop'], { what: 'looking for moments' }); if (bad.length) throw new Refusal(bad);
    if (store.settingOf(a.project, 'agent.moments') === true) return;
    const said = saidYes?.may(ctx.lane, a.project, 'agent.moments') ?? null; if (said === true) return;
    const AT = 'in cut0: Settings, Permissions, "Find Moments"';
    throw new Refusal({ field: 'agent.moments', fix: said ? `${said.why ? `${said.why} ` : ''}A yes they type in this chat is enough. End your message to them with exactly this, word for word and with nothing after it: ${said.question} When they typed yes, send this same call again: cut0 looks for their answer itself. They can also turn it on ${AT}.`
      : `the owner has not turned this on for this film. Only they can, ${AT}. With "Allow by Chat" on, in the same place, a yes they type in the chat is enough.` }, 403);
  }

  // Describe Clips, for the one chat the owner lets start it (vlm.start_chat): as his own press does, only the clips no cloud
  // model described, under his limits as they stand; with cap_usd it may stop sooner. And its stop.
  function describeClips(a) {
    const bad = unknownFields(a, ['project', 'layer', 'backend', 'cap_usd', 'stop'], { what: 'starting Describe Clips' });
    if (bad.length) throw new Refusal(bad);
    if (a.stop !== undefined && a.stop !== true) throw new Refusal({ field: 'stop', fix: 'stop is true, or left out.' });
    store.needProject(a.project);
    if (a.stop) { const n = ingest.stopCloud(a.project); return { project: a.project, layer: 'vlm', stopped: n, line: n ? 'Describe Clips stops: what is on its way is kept, and no other clip goes.' : 'Describe Clips was not going.' }; }
    const r = ingest.reanalyseLayer(a.project, 'vlm', { backend: 'cloud', concurrency: 4, ...(a.cap_usd !== undefined ? { cap_usd: a.cap_usd } : {}) });
    const { cap_usd, stills_max, cost_usd } = stillsSent(store, a.project);
    return { ...r, cap_usd: a.cap_usd ?? cap_usd, spent_usd: cost_usd, line: r.queued ? `Started: Claude describes up to ${plural(r.queued, 'clip')} of ${a.project} from at most ${stills_max} stills each, and stops at $${a.cap_usd ?? cap_usd} for the film, of which $${cost_usd.toFixed(2)} is spent. How far it is: the owner's Settings, and cut0://project/${a.project}.` : r.note ?? 'No clip of this film is left to describe.' };
  }

  return {
    async board_post(ctx, input = {}) {
      const b = need(ctx, 'post');
      sameLane(ctx, input);
      if (store.countSince(ctx.lane, ['post'], hourAgo()) >= b.posts_per_hour) throw new Refusal({ field: 'budget', fix: `${ctx.lane} posted ${b.posts_per_hour} times in the last hour, its budget.` }, 429);
      const p = validatePost({ ...input, lane: ctx.lane });
      checkShape({ key: input.key, title: p.title, body: p.body, detail: p.detail, where: p.where, labels: p.media.map((m) => m.label ?? '') }, 'post');
      const said = graph.declared(input);
      const pushed = graph.standing(p.project, said);
      const first = store.postUnder(ctx.lane, p.key);
      if (first) {
        return { id: first.id, duplicate: true, url: postAt(origin, first.id), line: `Already posted: ${p.key.startsWith('auto:') ? 'the same content' : `key "${p.key}"`} is ${first.id} "${first.title}"; returned that post. To post a new version, use a new key and "supersedes": "${first.id}".` };
      }
      if (p.kind === 'measurement' && typeof p.detail.about === 'string' && !store.getPost(p.detail.about)) throw new Refusal({ field: 'detail.about', fix: `post ${p.detail.about} does not exist.` });
      if (p.kind === 'decision' && Array.isArray(p.detail.evidence)) {
        const missing = p.detail.evidence.filter((id) => !store.getPost(id));
        if (missing.length) throw new Refusal({ field: 'detail.evidence', fix: `post ${missing.join(', ')} does not exist: evidence lists ids of posts already on the board.` });
      }
      const roots = [...store.allFolders(), ...footage];
      const pub = [];
      const files = [];
      const postNotes = [];
      const holds = [];
      for (const [i, m] of p.media.entries()) {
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
        const nowhere = () => new Refusal({ field, fix: NO_POST_FILE });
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
      const explicitModel = checkModel(input.model);
      const answerModel = resolveModel(ctx, explicitModel);
      const who = env({ ...ctx, model: explicitModel ?? ctx.model });
      const was = holdsNow(store);
      const { post, duplicate } = store.atomic(() => {
        const out = store.addPost(who, { ...p, media: pub, ...(said.scene ? { scene: said.scene } : {}) }, files);
        if (!out.duplicate) {
          for (const h of holds) store.hold(who, { ...h, project: p.project });
          if (input.answers_asks !== undefined) {
            store.answerAsks(who, p.project, input.answers_asks, { ref: out.post.id, note: p.title, model: answerModel });
          }
        }
        return out;
      });
      if (duplicate) return { id: post.id, duplicate: true, url: postAt(origin, post.id), line: `Already posted as ${post.id}; returned that post.` };
      for (const id of heldSince(store, was)) remakeFor(id);
      ingest.queuePostMedia(post);
      for (const m of pub.filter((x) => x.preview)) {
        try { previews.request({ id: m.preview }, { lane: ctx.lane }); } catch (e) { if (!(e instanceof Refusal)) throw e; postNotes.push(`preview ${m.preview} is made when the owner opens it`); }
      }
      const proxies = files.filter((f) => f.proxy);
      if (proxies.length) postNotes.push(`making ${proxies.length === 1 ? 'a proxy' : `${proxies.length} proxies`} (${[...new Set(proxies.flatMap((f) => f.reasons))].join(', ')})`);
      if (p.supersedes) postNotes.push(`folds ${p.supersedes} under it`);
      // A whole film whose first minute has no yes from them: said, with the call that sends that minute, and it stands on the board all the same.
      let small = null; for (const f of files) small ??= f.type === 'video' ? smallFirstOfMovie(store, p.project, f, graph.reader()) : null;
      const left = input.answers_asks === undefined ? null : stillOpen(store, input.answers_asks);
      const before = p.kind === 'decision' ? loop.saidBefore(p.project, p.detail?.question ?? p.title) : [];
      const nos = p.kind !== 'decision' ? [] : turnedDown(store, p.project, [p.title, p.detail?.question, ...(p.detail?.options ?? []).map((o) => o.label)].join('. '), { seen: (cls) => graph.reader().seen(p.project, cls), quote: safeWords(carries).quoted })
        .filter((x) => !before.some((b) => b.startsWith(`${x.id}: `))).map((x) => x.line);
      const like = p.kind !== 'decision' ? [] : besideOf(store, p.project, [p.title, p.detail?.question, ...(p.detail?.options ?? []).map((o) => o.label)].join('. '), { reader: graph.reader(), quoted: safeWords(carries).quoted });
      return { id: post.id, url: postAt(origin, post.id), ...(p.kind === 'decision' ? loop.offer(ctx.lane, p.project) : {}), ...rulesIn(pushed), ...(left ? { asks_open: left.asks } : {}), ...(before.length ? { said_before: before } : {}), ...(nos.length ? { turned_down: nos } : {}), ...(like.length ? { taste: like } : {}), ...(small ? { first_minute: small } : {}), line: `Posted ${p.kind} ${post.id} "${p.title}" in ${ctx.lane}${postNotes.length ? `; ${postNotes.join('; ')}` : ''}.${pushed?.left ? ` ${pushed.left.line}` : ''}${left?.line ?? ''}${before.length ? ` To a question like it they have answered before: ${before[0]}. Where that settles this one, go by it, and do not wait for them.` : ''}${nos.length ? ` ${SAID_NO}: ${nos[0]}. Leave it out, or say in the question what is different now.` : ''}${small ? `\n${small}` : ''}` };
    },

    board_inbox(ctx, a = {}) {
      need(ctx, 'read');
      sameLane(ctx, a);
      if (a.after !== undefined && !(Number.isInteger(a.after) && a.after >= 0)) throw new Refusal({ field: 'after', fix: 'after must be the "next" number from your last inbox read, or 0.' });
      const { from, line } = store.inboxPlace(ctx.lane, a.after, { tell: true });
      const box = store.inbox(ctx.lane, from);
      const out = inboxForAgent({ ...box, items: box.items.map(graph.inboxItem), ...(line ? { line } : {}) });
      loop.read(ctx.lane, out.items);
      return out;
    },

    lane_checkpoint(ctx, cp = {}) {
      need(ctx, 'post');
      sameLane(ctx, cp);
      const bad = unknownFields(cp, ['done', 'next', 'open_questions', 'files', 'cursor', 'project', 'scene', 'lane'], { what: 'lane_checkpoint' });
      if (bad.length) throw new Refusal(bad);
      checkShape({
        done: cp.done,
        next: cp.next,
        open_questions: cp.open_questions,
        ...(typeof cp.scene === 'string' ? { scene: cp.scene } : {}),
      }, 'checkpoint');
      const bound = boundOf(ctx);
      const ws = writeScopeOf(store, ctx.lane);
      let resolvedProject = null;
      if (cp.project !== undefined && cp.project !== null) {
        checkProjectId(cp.project, 'project');
        store.needProject(cp.project);
        if (bound && bound !== cp.project) throw new Refusal({ field: 'project', fix: `this token is bound to project ${bound}.` }, 403);
        if (ws && ws.project !== cp.project) throw new Refusal({ field: 'project', fix: `your work is in project ${ws.project}: write there, or ask the lead for work in ${cp.project}.` }, 403);
        resolvedProject = cp.project;
      }
      let hasScene = false;
      let resolvedScene = null;
      if (cp.scene !== undefined) {
        hasScene = true;
        if (cp.scene === null) {
          resolvedScene = null;
        } else {
          if (!resolvedProject) {
            resolvedProject = bound
              ?? ws?.project
              ?? store.workOfLane(ctx.lane)?.project
              ?? onlyFilm();
          }
          if (!resolvedProject) {
            throw new Refusal({ field: 'project', fix: 'give project alongside scene so cut0 knows which project that scene belongs to.' });
          }
          checkProjectId(resolvedProject, 'project');
          store.needProject(resolvedProject);
          if (bound && bound !== resolvedProject) throw new Refusal({ field: 'project', fix: `this token is bound to project ${bound}.` }, 403);
          if (ws && ws.project !== resolvedProject) throw new Refusal({ field: 'project', fix: `your work is in project ${ws.project}: write there, or ask the lead for work in ${resolvedProject}.` }, 403);
          const s = store.sceneFor(resolvedProject, cp.scene, 'scene');
          if (!s?.id) {
            throw new Refusal({ field: 'scene', fix: `no scene ${JSON.stringify(cp.scene)} in project ${resolvedProject}: read cut0://story/${resolvedProject} for its scenes.` }, 404);
          }
          if (s.id === FILM) {
            throw new Refusal({ field: 'scene', fix: 'scene is a part of the film, not "film"; pass scene: null to clear.' });
          }
          if (ws?.scenes && !ws.scenes.has(s.id)) {
            const where = ws.scene ? `${ws.scene} and the scenes inside it` : `the scenes ${ws.thread} spans`;
            throw new Refusal({ field: 'scene', fix: `${s.id} is outside your work: you write on ${where}.` }, 403);
          }
          resolvedScene = s.id;
        }
      }
      // A place in the log as it was before an older backup was put back is not kept.
      const lost = Number.isInteger(cp.cursor) ? store.inboxPlace(ctx.lane, cp.cursor) : null;
      const kept = !lost || lost.from === cp.cursor;
      const nextCp = {
        ...cp,
        ...(kept ? {} : { cursor: undefined }),
        ...(resolvedProject ? { project: resolvedProject } : {}),
        ...(hasScene ? { scene: resolvedScene } : {}),
      };
      const ev = store.checkpoint(env(ctx), nextCp);
      const sceneNote = hasScene ? (resolvedScene ? `; active scene ${resolvedScene}` : '; cleared active scene') : '';
      return {
        id: ev.id,
        ...(resolvedProject ? { project: resolvedProject } : {}),
        ...(hasScene ? { scene: resolvedScene } : {}),
        line: `Checkpoint ${ev.id} stored for ${ctx.lane}${Number.isInteger(cp?.cursor) ? (kept ? `; inbox cursor now ${cp.cursor}` : '; its cursor was not kept') : ''}${sceneNote}.${kept ? '' : ` ${lost.line}`}`,
      };
    },

    lane_resume(ctx, a = {}) {
      need(ctx, 'read');
      sameLane(ctx, a);
      if (a.model !== undefined && !(typeof a.model === 'string' && a.model.length <= 120)) throw new Refusal({ field: 'model', fix: 'model is the name of the model you run on, up to 120 characters.' });
      if (a.project !== undefined) store.needProject(checkProjectId(a.project, 'project'));
      const lane = ctx.lane;
      const films = filmsOf(ctx);
      const row = store.lane(lane);
      const { from: cursor, line: wentBack } = store.inboxPlace(lane, null, { tell: true });
      const posts = store.listPosts({ lane }).filter((p) => hears(p.project)).map((p) => ({ id: p.id, project: p.project, kind: p.kind, title: p.title, time: p.time, status: p.status, url: postAt(origin, p.id), older: p.older }));
      const box = store.inbox(lane, cursor);
      const inbox = inboxForAgent({ ...box, items: box.items.map(graph.inboxItem) });
      loop.read(lane, inbox.items);
      const open = posts.filter((p) => p.kind === 'decision' && p.status === 'open').length;
      const claims = store.listClaims({ author: lane }).filter((c) => hears(c.project));
      const w = store.workOfLane(lane);
      const on = scopeOf(store, lane);
      const project = on?.project ?? w?.project ?? a.project ?? null;
      const work = { role: w?.name ?? null, title: w?.title ?? null, team_goal: w?.team?.title ?? null, project, scene: on?.scene ?? null, thread: on?.thread ?? null };
      const last = store.lastCheckpoint(lane);
      const checkpoint = last && !hears(last.project) ? null : last;
      const film = a.project ?? filmOf(ctx);
      const part = (on?.project === film ? on.scene : null) ?? (() => { const aw = store.activeWorkOf?.(lane); return aw?.project === film ? aw?.scene ?? null : null; })();
      const keeps = film && store.getProject(film) ? { project: film, scene: part, ...keepsOf(store).countsFor(film, part) } : null;
      const heard = film && store.getProject(film) ? heardOf(ctx, film) : null;
      const asks = film && store.getProject(film) ? graph.openAsks(film, { lane, scene: part }) : [];
      const where = work.scene ? ` You write on scene ${work.scene} and the scenes inside it: call brief with project ${project} and scene ${work.scene} next.`
        : work.thread ? ` You write on the scenes thread ${work.thread} spans: read cut0://story/${project}, then call brief with project ${project} next.`
          : project ? ` It is on project ${project}: call brief with project ${project} next.${writeScopeOf(store, lane) ? ` You write only in project ${project}${!films ? '; you read every project' : films.length > 1 ? `, and hear of ${films.join(' and ')} alone` : ', and hear of no other'}.` : ''}` : ' Read cut0://projects for the project ids, then call brief with yours.';
      const bound = `${work.title ? ` Your work: ${work.title}.` : ''}${where}`;
      const unshared = film ? graph.notShared(['records'], film) : null;
      return {
        lane, ...(unshared ? { not_shared: unshared } : {}), work, checkpoint, cursor, posts, inbox, ...(keeps ? { keeps } : {}), ...(heard ? { heard } : {}), open_asks: asks,
        claims: { total: claims.length, by_status: claims.reduce((m, c) => ({ ...m, [c.status]: (m[c.status] ?? 0) + 1 }), {}) },
        line: (row || claims.length
          ? `${lane}: ${posts.length} posts (${open} open decisions), ${claims.length} live claims, ${inbox.items.length} owner answers, comments or verdicts since cursor ${cursor}.`
          : `${lane} has no posts, claims or checkpoints yet.`) + (wentBack ? ` ${wentBack}` : '') + bound + (keeps ? keepsLine(keeps, { project: keeps.project }) : '') + (heard ? ` ${heard.line}` : '')
          + (asks.length ? ` The owner waits for ${plural(asks.length, 'answer')}${asks.length >= 100 ? ' or more' : ''}: open_asks lists what he asked and how to answer.` : ''),
      };
    },

    async ingest(ctx, a = {}) {
      const described = a.layer === 'vlm' && a.backend === 'cloud' && !ctx.scopes.includes('ingest') && typeof a.project === 'string' && mayStart(store, a.project, ctx);
      if (described) return describeClips(a);
      const moments = a.layer === 'moments' && !ctx.scopes.includes('ingest') && typeof a.project === 'string' && /^chat-\d+$/.test(ctx.lane ?? '');
      if (moments) mayLookForMoments(ctx, a); else need(ctx, 'ingest');
      const bad = unknownFields(a, ['project', 'folder', 'title', 'reference', 'skip', 'derived', 'retry_failed', 'layer', 'assets', 'except', 'in_order', 'downstream', 'backend', 'pass', 'cap_usd', 'local_server_url', 'max_frames', 'concurrency', 'force', 'items', 'stop'], { what: 'ingest' });
      if (bad.length) throw new Refusal(bad);
      checkProjectId(a.project);
      if (a.layer !== undefined) {
        if (a.folder !== undefined || a.retry_failed !== undefined) {
          throw new Refusal({ field: 'layer', fix: 'give layer to re-run one analysis layer, or folder/retry_failed, not both.' });
        }
        store.needProject(a.project);
        const assets = a.assets === undefined ? null : (Array.isArray(a.assets) ? a.assets : [a.assets]);
        if (assets && (!assets.length || assets.length > 2000 || !assets.every((id) => typeof id === 'string' && ASSET_ID.test(id)))) {
          throw new Refusal({ field: 'assets', fix: 'assets is a list of 1 to 2000 asset ids.' });
        }
        for (const k of ['except', 'in_order']) if (a[k] !== undefined && (a.layer !== 'moments' || a.stop !== undefined)) throw new Refusal({ field: k, fix: `${k} is of a look at the clips in motion: give it with layer "moments".` });
        const but = a.except === undefined || a.except === BY_AGENT ? a.except ?? null : [].concat(a.except);
        if (Array.isArray(but) && (!but.length || but.length > 2000 || !but.every((id) => typeof id === 'string' && ASSET_ID.test(id)))) throw new Refusal({ field: 'except', fix: `except is a list of 1 to 2000 asset ids, or "${BY_AGENT}" for the clips an agent watched.` });
        if (a.in_order !== undefined && (typeof a.in_order !== 'boolean' || (a.in_order && !assets))) throw new Refusal({ field: 'in_order', fix: 'in_order is true, with assets in the order they are to be looked at.' });
        if (a.stop !== undefined) {
          if (a.layer !== 'moments' || a.stop !== true) throw new Refusal({ field: 'stop', fix: 'stop is true, with layer "moments": it ends the look at the clips in motion.' });
          const n = ingest.stopMoments(a.project); return { project: a.project, layer: a.layer, stopped: n, line: n ? 'The look at the clips in motion stops: what was seen is kept, and it goes on from there when it is asked for again.' : 'No look at the clips in motion was going.' };
        }
        const r = ingest.reanalyseLayer(a.project, a.layer, {
          assets,
          downstream: a.downstream === true,
          ...(but ? { but } : {}),
          ...(a.in_order === true ? { in_order: true } : {}),
          ...(a.backend !== undefined ? { backend: a.backend } : {}),
          ...(a.pass !== undefined ? { pass: a.pass } : {}),
          ...(a.cap_usd !== undefined ? { cap_usd: a.cap_usd } : {}),
          ...(a.local_server_url !== undefined ? { local_server_url: a.local_server_url } : {}),
          ...(a.max_frames !== undefined ? { max_frames: a.max_frames } : {}),
          ...(a.concurrency !== undefined ? { concurrency: a.concurrency } : {}),
          ...(a.force !== undefined ? { force: a.force === true } : {}),
          ...(Array.isArray(a.items) ? { items: a.items } : {}),
        });
        return {
          ...r,
          line: r.layer === 'moments' ? `The model on this Mac looks at ${r.queued} clip${r.queued === 1 ? '' : 's'} of ${a.project} in motion, ${r.in_order ? 'in the order you named them' : 'those with a laugh first'}, ${r.few ? 'before what cut0 still makes up for older clips' : 'when nothing else is to be done'}.${r.left_out ? ` ${plural(r.left_out, 'clip')} ${r.left_out === 1 ? 'is' : 'are'} left out${a.except === BY_AGENT ? ', as an agent watched them' : ''}.` : ''} What was seen before is not looked at again. Read what it finds at cut0://turns/${a.project}.` : `Queued non-destructive ${r.layer} re-run for ${r.queued} asset${r.queued === 1 ? '' : 's'} in ${a.project}${r.skipped ? ` (${r.skipped} skipped)` : ''}; previous runs remain kept for comparison at cut0://analyzers/${a.project}.`,
        };
      }
      if (a.retry_failed !== undefined) {
        const cause = WHYS.includes(a.retry_failed) ? a.retry_failed : null;
        if (a.retry_failed !== true && a.retry_failed !== 'all' && !cause) {
          throw new Refusal({ field: 'retry_failed', fix: `retry_failed is true for the failed jobs whose cause is put right or that cut0 now handles, "all" for every failed job, or one cause: ${WHYS.join(', ')}.` });
        }
        if (a.folder !== undefined) throw new Refusal({ field: 'folder', fix: 'give a folder or retry_failed, not both.' });
        store.needProject(a.project);
        const { said, ...r } = await ingest.tryAgain(a.project, { all: a.retry_failed === 'all', why: cause });
        const left = Object.values(r.left).reduce((x, y) => x + y, 0);
        return { ...r, line: `Queued ${r.requeued} failed jobs of ${a.project} again${r.then ? ` and ${r.then} that use their results` : ''}; ${left} failed jobs left as they are.${r.scans ? ` Looking through ${r.scans} folder${r.scans === 1 ? '' : 's'} again.` : ''}${said ? ` ${said}` : ''}` };
      }
      return addFolder(env(ctx), a);
    },

    relay(ctx, a = {}) {
      // A chat the person connected themself is one they talk in: what they say of the film there is kept. The rest is the lead's.
      const theirsToo = ctx.by_person && ctx.scopes.includes('propose');
      // Nothing is in it: what is missing is the words, and no right of this chat's.
      if (theirsToo && Object.keys(a).every((k) => ['project', 'version', 'model', 'chat_time'].includes(k))) throw new Refusal({ field: 'verdicts', fix: 'nothing is in this. Pass on what the person said as verdicts: [{"text", "verdict": "yes" | "lock" | "no" | "unsure" | "note" | "rule" | "correction" | "reversal", "words_kind": "verbatim" | "paraphrase", "t"?, "version"?, "topics"?}], one for each thing they said.' });
      if (!((a.verdicts !== undefined || a.story !== undefined) && theirsToo)) need(ctx, 'relay');
      const bad = unknownFields(a, [
        'post', 'text', 'chat_time', 'option', 'yes', 'project', 'about', 'context', 'class', 'model',
        'version', 'verdicts',
        'precedent', 'practice', 'identity', 'outlet', 'placement', 'override', 'arc', 'series', 'reference', 'story',
      ], { what: 'relay', skip: ['author', 'words'] });
      if (bad.length) throw new Refusal(bad);
      const relayModel = resolveModel(ctx, a.model);
      const voice = { actor: 'relayed', type: 'agent', relayed_by: ctx.lane, ...(relayModel ? { relayed_model: relayModel } : {}) };
      if (a.verdicts !== undefined) {
        return relayBatchVerdicts({ store, voice, project: a.project, verdicts: a.verdicts, defaultVersion: a.version ?? null, checkShape, hears: { reader: graph.reader(), typed: graph.allows('P'), rulings: graph.rulingsFor(a.project, null).list, ...safeWords(carries), log, afterNoes: loop.afterNoes, newestPieces: loop.newestPieces } });
      }
      if (a.story !== undefined) { checkShape(a.story, 'story'); if (typeof a.text === 'string') a = { ...a, text: theirWords(a.text, 'text', clipsOfFilm(store, a.project)) }; return relayedStory(store, voice, a, { reader: graph.reader(), cutStory: (...x) => filmCut?.story?.(...x) ?? null }); }
      if (a.precedent !== undefined || a.practice !== undefined) {
        const what = a.precedent !== undefined ? 'precedent' : 'practice';
        // What they said is taken as they said it, with a file they name in it (their-words.mjs).
        if (what === 'precedent' && typeof a.precedent?.text === 'string') a = { ...a, precedent: { ...a.precedent, text: theirWords(a.precedent.text, 'precedent.text', clipsOfFilm(store, a.project)) } };
        checkShape(what === 'precedent' ? { ...a.precedent, text: undefined } : a[what], what);
        if (what === 'precedent') {
          const r = store.addPrecedent(voice, a.project, a.precedent);
          return { id: r.id, duplicate: r.duplicate, line: `${r.duplicate ? 'Already recorded' : 'Recorded'} the owner's words as precedent ${r.id} (author relayed).` };
        }
        const r = store.addPractice(voice, a.project, a.practice);
        return { event: r.event, line: `Recorded how the step went (event ${r.event}, author relayed).` };
      }
      const lv = graph.relayKey(a);
      if (lv) { checkShape(lv === 'reference' ? besideItsFile(a[lv]) : a[lv], lv); return graph.relayLevel(voice, lv, a[lv]); }
      if (typeof a.text === 'string') a = { ...a, text: theirWords(a.text, 'text', clipsOfFilm(store, a.post === undefined ? a.project : store.getPost(a.post)?.project)) };
      checkShape({ context: a.context }, 'relay');
      if (a.post !== undefined) {
        const ev = store.relay(ctx.lane, a, { model: relayModel });
        return { id: ev.id, line: `Relayed the owner's chat words on ${a.post} (event ${ev.id}, author relayed).` };
      }
      const ev = store.words(voice, a);
      return { id: ev.ref, line: `Recorded the owner's words as ${ev.ref} (author relayed).` };
    },

    film_parts(ctx, a = {}) {
      need(ctx, 'propose');
      sameLane(ctx, a);
      const bad = unknownFields(a, ['project', 'parts', 'patch', 'replace', 'prior_routes', 'premise', 'lane'], { what: 'film_parts' });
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
        line: `${verb} ${res.scenes.length} scene${res.scenes.length === 1 ? '' : 's'} and ${res.branches.length} version${res.branches.length === 1 ? '' : 's'} in ${project}.${askInRecords(store, project, res.branches.map((b) => b.id), ctx.lane)}`,
      };
    },
  };
}
