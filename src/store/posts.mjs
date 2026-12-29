// Store submodule for tokens, review-board posts, checkpoints, lanes, inbox, and FTS5 search.
import crypto from 'node:crypto';
import { Refusal, checkLane, OWNER_VOICES, singleLine, DAEMON } from '../refusal.mjs';
import { validateRelay } from '../posts.mjs';
import { backOf, isBack } from '../graph/withdraw.mjs';
import { STOP } from '../graph/schema.mjs';
import { namesSaid } from '../footage/common.mjs';
import { STAYS } from '../clips-out.mjs';
import { countsOf, fitting } from '../word-fit.mjs';
import { eventClass } from '../private-source.mjs';
import { saidWhen, sinceSaid, versionShotsOf } from '../version-shots.mjs';
import { sha256 } from '../store-chain.mjs';
import { heard } from '../own-film.mjs';

export function autoKey(p) {
  const basis = JSON.stringify([p.project, p.kind, p.title, p.body ?? '', p.media ?? [], p.made ?? {}, p.detail ?? {}, p.supersedes ?? null]);
  return `auto:${sha256(basis).slice(0, 20)}`;
}

export function createPostsStore({
  db, q, tx, append, needProject, auth, getHead, carriesOut, writeOwner, draftOf, store,
}) {
  let back = null;
  const toldBack = new Set();

  function voice(id, time, author, data) {
    const { request, owner, ...rest } = JSON.parse(data);
    const out = { id, time, author, ...rest };
    if (author === 'owner') {
      if (!request?.sec_fetch_site || !request?.sec_fetch_mode) out.unverified = true;
      out.proof = owner?.proof ? owner.proof.type : 'none';
    }
    if (author === 'relayed') out.relayed = true;
    return out;
  }
  const commentOut = (row) => voice(row.event, row.time, row.author, row.data);
  const answerOut = (row) => {
    const out = voice(row.event, row.time, row.author, row.data);
    const model = out.model ?? (out.relayed_by ? store.activity?.laneModel?.(out.relayed_by) ?? null : null);
    return { ...out, model: model ?? null };
  };

  function getPost(id) {
    if (typeof id !== 'string') return null;
    const row = q.postRow.get(id);
    if (!row) return null;
    const data = JSON.parse(row.data);
    const answers = q.answersOf.all(id).map(answerOut);
    const comments = q.commentsOf.all(id).map(commentOut);
    const older = [];
    for (let s = row.supersedes; s; s = q.postRow.get(s)?.supersedes) older.push(s);
    return {
      id: row.id, event: row.event, time: row.time, project: row.project, lane: row.lane, kind: row.kind, title: row.title,
      body: data.body, made: data.made, detail: data.detail, where: data.where ?? null, scene: data.scene ?? null, key: row.key,
      media: q.mediaRows.all(id).map((m) => ({ ...JSON.parse(m.data), n: m.n })),
      supersedes: row.supersedes, ...backOf(row, data), older,
      // A relayed answer stays open for the owner to confirm or correct; only the owner's own answer closes it.
      status: answers.some((a) => a.author === 'owner') ? 'answered' : answers.length ? 'relayed' : data.withdrawn ? 'withdrawn' : 'open',
      ...(answers.length && !answers.some((a) => a.author === 'owner') ? { confirm: 'relayed, confirm or correct' } : {}),
      answers, answer: answers.length ? answers[answers.length - 1] : null, comments,
    };
  }

  // The post a lane has under a key, or null. A question it took back is asked again under the same one:
  // that is a new post, in the place of the one taken back, with the key the log takes for it.
  function postUnder(lane, key) {
    for (let at = key, again = null; ;) {
      const post = getPost(q.postByKey.get(lane, at)?.id);
      if (post?.status !== 'withdrawn') return { post, key: at, again };
      again = post.id;
      at = `${key}:again:${again}`;
      const next = getPost(post.superseded_by);
      if (next && next.key !== at) return { post: next, key: at, again };
    }
  }

  return {
    getPost,
    postUnder: (lane, key) => postUnder(lane, key).post,

    // ---------- tokens: only the hash is stored ----------

    mintToken(env, { lane, scopes, budget = {}, note = null, expires = null, classes = null, tools = null, owner_event }) {
      checkLane(lane);
      if (expires !== null && !Number.isFinite(Date.parse(expires))) throw new Error('expires is an ISO time');
      if (expires !== null && [].concat(scopes).includes('tokens')) throw new Error('a token that expires has no tokens scope');
      if (classes !== null && !(Array.isArray(classes) && classes.every((c) => ['D', 'P'].includes(c)))) throw new Error('classes is a list of D and P');
      if (tools !== null && !(Array.isArray(tools) && tools.length && tools.every((t) => typeof t === 'string' && /^[a-z_]{1,64}$/.test(t)))) throw new Error('tools is a non-empty list of tool names');
      const raw = `cut0_${crypto.randomBytes(24).toString('base64url')}`;
      const hash = sha256(raw);
      const owned = carriesOut(env, owner_event);
      tx(() => {
        if ([...auth.tokens.values()].some((t) => t.lane === lane && !t.revoked)) append({ ...env, class: 'N', ref: lane }, 'revoke', { lane, replaced: true, ...owned });
        append({ ...env, class: 'N', ref: lane }, 'token', { hash, lane, scopes, budget, note, ...(expires ? { expires } : {}), ...(classes ? { classes } : {}), ...(tools ? { tools } : {}), ...owned });
      });
      return { token: raw, lane, scopes, budget, ...(expires ? { expires } : {}), ...(classes ? { classes } : {}), ...(tools ? { tools: [...tools] } : {}) };
    },
    tokenFor(raw) {
      if (typeof raw !== 'string' || !raw.startsWith('cut0_')) return null;
      const t = auth.tokens.get(sha256(raw));
      if (!t || t.revoked || (t.expires && Date.now() >= Date.parse(t.expires))) return null;
      return { lane: t.lane, scopes: [...t.scopes], budget: { ...t.budget }, event: t.event, ...(t.classes ? { classes: [...t.classes] } : {}), ...(t.tools ? { tools: [...t.tools] } : {}), ...(t.by_person ? { by_person: true } : {}) };
    },
    // Whether the key an event made still holds: a call that waits asks again before it answers.
    keyHolds(event) {
      for (const t of auth.tokens.values()) if (t.event === event) return !t.revoked && !(t.expires && Date.now() >= Date.parse(t.expires));
      return false;
    },
    // The lane of a key cut0 made, ended or not, or null: how a refused call is told by its chat (chats.mjs).
    laneOfKey(raw) { return typeof raw === 'string' && raw.startsWith('cut0_') ? auth.tokens.get(sha256(raw))?.lane ?? null : null; },
    revokeTokens(env, { lane, token, owner_event }) {
      return tx(() => append({ ...env, class: 'N', ref: lane ?? null }, 'revoke', { ...(token ? { hash: sha256(token) } : { lane: checkLane(lane) }), ...carriesOut(env, owner_event) }));
    },
    tokens() { return [...auth.tokens.values()].sort((a, b) => a.event - b.event).map((t) => ({ lane: t.lane, scopes: [...t.scopes], budget: { ...t.budget }, time: t.time, revoked: t.revoked, revokedAt: t.revokedAt ?? null, note: t.note, expires: t.expires, by: t.actor, ...(t.classes ? { classes: [...t.classes] } : {}), ...(t.tools ? { tools: [...t.tools] } : {}) })); },
    tokensAt() { return auth.at; },
    countSince(actor, kinds, since) {
      return db.prepare(`SELECT count(*) AS n FROM events WHERE actor = ? AND kind IN (${kinds.map(() => '?').join(', ')}) AND time >= ?`).get(actor, ...kinds, since).n;
    },

    // ---------- posts (the review board) ----------

    addPost(env, p, files = []) {
      const lane = env.actor;
      needProject(p.project);
      const postKey = p.key ?? autoKey(p);
      return tx(() => {
        const under = postUnder(lane, postKey);
        if (under.post) return { post: under.post, duplicate: true };
        if (p.supersedes) {
          const target = q.postRow.get(p.supersedes);
          if (!target) throw new Refusal({ field: 'supersedes', fix: `post ${p.supersedes} does not exist: give the id your earlier post's reply returned.` });
          if (target.lane !== lane) throw new Refusal({ field: 'supersedes', fix: `post ${p.supersedes} belongs to lane ${target.lane}; a lane supersedes only its own posts.` }, 403);
          if (target.superseded_by && !isBack(getPost(target.id))) throw new Refusal({ field: 'supersedes', fix: `post ${p.supersedes} is already superseded by ${target.superseded_by}: supersede ${target.superseded_by} instead.` });
        }
        const payload = {
          lane, kind: p.kind, title: p.title, body: p.body ?? '', media: p.media ?? [],
          made: p.made ?? {}, detail: p.detail ?? {}, key: under.key,
        };
        const before = p.supersedes ?? under.again;
        if (before) payload.supersedes = before;
        if (p.where) payload.where = p.where;
        // The scene the post is about, when the agent named one the project has.
        if (p.scene) payload.scene = p.scene;
        const ev = append({ ...env, project: p.project, ref: (id) => `p${id}` }, 'post', payload);
        files.forEach((f) => append({ ...DAEMON, project: p.project, ref: ev.ref, class: 'N', about: f.asset ? { asset: f.asset } : undefined }, 'post-media', f));
        return { post: getPost(ev.ref), duplicate: false };
      });
    },

    checkpoint(env, cp = {}) {
      const problems = [];
      const str = (k) => cp[k] === undefined || typeof cp[k] === 'string' || problems.push({ field: k, fix: `${k} must be text.` });
      const list = (k) => cp[k] === undefined || (Array.isArray(cp[k]) && cp[k].every((x) => typeof x === 'string')) || problems.push({ field: k, fix: `${k} must be a list of strings.` });
      str('done'); str('next'); list('open_questions'); list('files');
      if (cp.cursor !== undefined && !(Number.isInteger(cp.cursor) && cp.cursor >= 0)) problems.push({ field: 'cursor', fix: 'cursor must be the "next" number from your last inbox read.' });
      if (cp.project !== undefined && cp.project !== null && typeof cp.project !== 'string') problems.push({ field: 'project', fix: 'project must be a project id.' });
      if (cp.scene !== undefined && cp.scene !== null && typeof cp.scene !== 'string') problems.push({ field: 'scene', fix: 'scene must be a scene id or null.' });
      if (problems.length) throw new Refusal(problems);
      const payload = { done: cp.done ?? '', next: cp.next ?? '', open_questions: cp.open_questions ?? [], files: cp.files ?? [] };
      if (cp.cursor !== undefined) payload.cursor = cp.cursor;
      if (typeof cp.project === 'string' && cp.project) payload.project = cp.project;
      if (cp.scene !== undefined) payload.scene = cp.scene;
      return tx(() => append({ ...env, ...(payload.project ? { project: payload.project } : {}) }, 'checkpoint', payload));
    },

    postMediaUpdate(postId, n, info) {
      const post = q.postRow.get(postId);
      if (!post || !db.prepare('SELECT 1 FROM media WHERE post = ? AND n = ?').get(postId, n)) throw new Refusal({ field: 'media', fix: `no media ${n} on post ${postId}.` });
      return tx(() => append({ ...DAEMON, project: post.project, ref: postId, class: 'N' }, 'post-media', { ...info, n }));
    },

    ownerAnswer(input, request) { return writeOwner([draftOf('answer', input, request)])[0]; },
    ownerComment(input, request) { return writeOwner([draftOf('comment', input, request)])[0]; },
    relay(lane, input, { model = null } = {}) {
      const post = getPost(input?.post);
      const r = validateRelay(input || {}, post);
      const cleanModel = typeof model === 'string' && model.trim() ? singleLine(model, 120) : null;
      return tx(() => append({ actor: 'relayed', type: 'agent', project: post.project, ref: post.id }, 'answer', { ...r, relayed_by: lane, ...(cleanModel ? { model: cleanModel } : {}) }));
    },

    listPosts({ project, lane, kind, all = false } = {}) {
      const where = [];
      const args = [];
      if (project) { where.push('project = ?'); args.push(project); }
      if (lane) { where.push('lane = ?'); args.push(lane); }
      if (kind) { where.push('kind = ?'); args.push(kind); }
      if (!all) where.push('superseded_by IS NULL');
      return db.prepare(`SELECT id FROM posts ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY event`).all(...args).map((r) => getPost(r.id));
    },
    queue(project) {
      return db.prepare(`SELECT id FROM posts WHERE kind = 'decision' AND superseded_by IS NULL ${project ? 'AND project = ?' : ''}
        AND NOT EXISTS (SELECT 1 FROM answers WHERE answers.post = posts.id AND answers.author = 'owner') ORDER BY event`).all(...(project ? [project] : [])).map((r) => getPost(r.id));
    },

    // The last time an older log was put in the place of a longer one, { end, time }, or null.
    wentBack(at) { back = at ?? null; },
    // The time that is in no log since: from its last event then to when it was put back.
    lostSpan: () => (back ? { from: db.prepare('SELECT time FROM events WHERE id <= ? ORDER BY id DESC LIMIT 1').get(back.end)?.time ?? '', to: back.time } : null),
    // Where a lane goes on in its inbox: { from }, and with line when the log went back since it last
    // read it. after: the place it names, or its last checkpoint's. A place from before that is not
    // one in this log: the events after the end it was put back to are others now.
    inboxPlace(lane, after = null, { tell = false } = {}) {
      const head = getHead();
      const own = q.laneRow.get(lane)?.cursor ?? 0;
      const calls = (sql) => db.prepare(`SELECT 1 FROM calls WHERE lane = ? AND ${sql} LIMIT 1`).get(lane, back.time);
      const since = !!back && !toldBack.has(lane) && !calls("time > ? AND status < 400 AND tool IN ('board_inbox', 'lane_resume')");
      const end = since ? Math.min(back.end, head.id) : head.id;
      const asked = after ?? own;
      const past = asked > end;
      const from = past ? (own > end ? 0 : own) : asked;
      if (!past && !(since && calls('time <= ?'))) return { from };
      if (tell) toldBack.add(lane);
      return {
        from,
        line: `The log went back${since ? `: an older backup was put in its place on ${back.time}` : ''}. ${since ? `What was written after its event ${end} then is not in it` : `It ends at event ${end}`}${past ? `, so ${asked} is no place in it, and this begins ${from ? `after your last checkpoint's, ${from}` : 'at its start'}` : ''}. Posts, claims and answers of yours from after that backup are gone: read what you go on from again.`,
      };
    },

    inbox(lane, after = 0, limit = 100) {
      const roleObj = store.roleOfLane?.(lane) ?? null;
      const roleKeyStr = roleObj?.role ?? null;
      const wRow = store.activeWorkOf?.(lane) ?? store.workOf?.(lane) ?? null;
      const workJoin = store.workOfLane?.(lane) ?? null;
      const workProject = wRow?.project ?? workJoin?.project ?? null;
      const films = heard() ? JSON.stringify(heard()) : null;
      const workParts = JSON.stringify(workProject ? [...store.askPartsOf(workProject, lane)] : []);
      const rows = db.prepare(`WITH mine AS (SELECT id, json_extract(data, '$.option.decision') AS answers FROM branches WHERE author = ?),
        asked AS (SELECT id FROM decisions WHERE author = ? UNION SELECT answers FROM mine WHERE answers IS NOT NULL
          UNION SELECT o.decision FROM options o WHERE json_extract(o.data, '$.branch') IN (SELECT id FROM mine)),
        ruled AS (SELECT p.id FROM precedents p WHERE p.decision IN (SELECT id FROM asked)
          OR EXISTS (SELECT 1 FROM json_each(p.data, '$.branches') j WHERE j.value IN (SELECT id FROM mine)))
        SELECT e.* FROM events e WHERE e.id > ? AND (
          (e.kind IN ('answer', 'comment') AND e.actor IN (${OWNER_VOICES.map(() => '?').join(', ')}) AND e.ref IN (SELECT id FROM posts WHERE lane = ?))
          OR (e.kind = 'verdict' AND (e.ref IN (SELECT id FROM claims WHERE author = ?) OR e.ref IN (SELECT id FROM mine)))
          OR (e.kind = 'version_state' AND e.actor_type = 'owner' AND json_type(e.payload, '$.verdict') IS NOT NULL AND e.ref IN (SELECT id FROM mine))
          OR (e.kind = 'version_result' AND json_extract(e.payload, '$.branch') IN (SELECT id FROM mine)
            AND EXISTS (SELECT 1 FROM json_each(e.payload, '$.rules') j WHERE json_extract(j.value, '$.breaks') > 0
              AND (json_type(j.value, '$.kept') IS NOT NULL OR json_type(j.value, '$.locked') IS NOT NULL)))
          OR (e.kind = 'precedent' AND (e.ref IN (SELECT id FROM ruled)
            OR EXISTS (SELECT 1 FROM json_each(e.payload, '$.supersedes') s WHERE s.value IN (SELECT id FROM ruled))))
          OR (e.kind = 'precedent' AND e.actor_type = 'owner' AND e.project IN (SELECT value FROM json_each(?))
            AND (json_extract(e.payload, '$.origin') LIKE 'watch:%' OR json_extract(e.payload, '$.origin') LIKE 'made:%'))
          OR (e.kind = 'version_hold' AND (json_extract(e.payload, '$.to') = ? OR e.ref IN (SELECT id FROM mine)))
          OR (e.kind = 'lift' AND json_extract(e.payload, '$.proposal') IN (SELECT id FROM level_records WHERE kind = 'lift_proposal' AND author = ?))
          OR (e.kind = 'agent_ask' AND (
            json_extract(e.payload, '$.lane') = ?
            OR (json_extract(e.payload, '$.lane') IS NULL AND ? IS NOT NULL AND json_extract(e.payload, '$.role') = ? AND (? IS NULL OR e.project = ?))
            OR (json_extract(e.payload, '$.lane') IS NULL AND json_extract(e.payload, '$.role') IS NULL AND e.project = ? AND json_extract(e.payload, '$.scene') IN (SELECT value FROM json_each(?)))
          ))) AND (? IS NULL OR e.project IS NULL OR e.project IN (SELECT value FROM json_each(?)))
        ORDER BY e.id LIMIT ?`).all(lane, lane, after, ...OWNER_VOICES, lane, lane, films ?? JSON.stringify(workProject ? [workProject] : []), lane, lane, lane, roleKeyStr, roleKeyStr, workProject, workProject, workProject, workParts, films, films, limit + 1);
      const more = rows.length > limit;
      const versionAt = db.prepare('SELECT label, scene, class FROM branches WHERE id = ?');
      const items = rows.slice(0, limit).map((r) => {
        r.class = eventClass(db, r.id, r.class);
        const { id, ...v } = voice(r.id, r.time, r.actor, r.payload);
        if (r.kind === 'precedent') {
          const model = v.model ?? (v.relayed_by ? store.activity?.laneModel?.(v.relayed_by) ?? null : null);
          return { event: id, type: 'precedent', project: r.project, precedent: r.ref, class: r.class, ...v, model: model ?? null };
        }
        if (r.kind === 'version_hold') {
          return { event: id, type: 'version_hold', project: r.project, branch: r.ref, class: r.class, ...v };
        }
        if (r.kind === 'agent_ask') {
          const { take_back: takenBack, ...rest } = v;
          return { event: id, type: 'agent_ask', project: r.project, ask: takenBack ?? r.ref, class: r.class, ...rest, ...(takenBack ? { taken_back: true } : {}) };
        }
        // What a version this lane made breaks of what the owner keeps (keeps.mjs), found by cut0 as the
        // version appeared or changed.
        if (r.kind === 'version_result') {
          const b = versionAt.get(v.branch);
          const broke = (v.rules ?? []).filter((x) => x.breaks > 0 && (x.kept || x.locked));
          return {
            event: id, type: 'keep_broken', project: r.project, branch: v.branch, label: b?.label ?? null, scene: b?.scene ?? null, time: v.time, author: v.author, class: b?.class ?? r.class,
            broken: broke.filter((x) => x.kept).map((x) => ({ check: x.check, ...x.kept })), locked: broke.filter((x) => x.locked).map((x) => ({ check: x.check, ...x.locked })),
            line: broke.map((x) => x.line).join(' '),
          };
        }
        // The owner's verdict on a version this lane made, whichever action wrote it. A verdict he
        // took back reads as verdict null.
        if (r.kind === 'version_state' || (r.kind === 'verdict' && /^b\d+$/.test(r.ref))) {
          const b = versionAt.get(r.ref);
          const said = r.kind === 'verdict' ? { status: v.verdict, text: v.note ?? null } : v.verdict;
          const since = said ? sinceSaid(versionShotsOf(store).changedSince(r.ref, saidWhen(id))) : null;
          return {
            event: id, type: 'verdict', project: r.project, branch: r.ref, label: b?.label ?? null, scene: b?.scene ?? null, time: v.time, author: v.author,
            verdict: said?.status ?? null, note: said?.text ?? null, ...(since ? { changed_since: since } : {}), class: r.class === 'P' || b?.class === 'P' ? 'P' : r.class, proof: v.proof, ...(v.unverified ? { unverified: true } : {}),
          };
        }
        if (r.kind === 'lift') {
          const { declined, from: _f, ...rest } = v;
          return { event: id, type: 'lift', project: r.project, outcome: declined ? 'declined' : 'lifted', ...(r.class === 'D' ? {} : { class: r.class }), ...rest };
        }
        const target = r.kind === 'verdict' ? q.claim.get(r.ref) : q.postRow.get(r.ref);
        const about = r.kind === 'verdict' ? { claim: r.ref, predicate: target?.predicate, subject: target?.subject } : { post: r.ref, post_title: target?.title, post_kind: target?.kind };
        const answerModel = r.kind === 'answer' ? { model: (v.model ?? (v.relayed_by ? store.activity?.laneModel?.(v.relayed_by) ?? null : null)) ?? null } : {};
        return { event: id, type: r.kind, project: r.project, ...about, ...v, ...answerModel };
      });
      return { lane, after, next: items.length ? items[items.length - 1].event : after, more, items };
    },
    lane(name) { return q.laneRow.get(name) ?? null; },
    lastCheckpoint(lane) {
      const row = db.prepare('SELECT * FROM checkpoints WHERE lane = ? ORDER BY event DESC LIMIT 1').get(lane);
      return row ? { event: row.event, time: row.time, ...JSON.parse(row.data) } : null;
    },
    reportedPartOf(lane) {
      if (typeof lane !== 'string' || !lane) return null;
      const row = db.prepare("SELECT event, time, data FROM checkpoints WHERE lane = ? AND json_type(data, '$.scene') IS NOT NULL ORDER BY event DESC LIMIT 1").get(lane);
      if (!row) return null;
      let d;
      try { d = JSON.parse(row.data); } catch { return null; }
      if (d.scene === null || typeof d.scene !== 'string' || typeof d.project !== 'string') return null;
      const sc = store.sceneRow?.(d.project, d.scene);
      if (!sc || sc.status !== 'live' || sc.ended) return null;
      return { event: row.event, time: row.time, project: d.project, scene: d.scene, scene_name: sc.name ?? null, reported: true };
    },
    activeWorkOf(lane) {
      if (typeof lane !== 'string' || !lane) return null;
      const assigned = store.workOf?.(lane) ?? null;
      const hasAssigned = !!(assigned && (assigned.scene || assigned.thread));
      const reported = store.reportedPartOf(lane);
      if (reported && (!hasAssigned || (assigned.project === reported.project && reported.event > assigned.event))) {
        return {
          project: reported.project,
          scene: reported.scene,
          ...(reported.scene_name ? { scene_name: reported.scene_name } : {}),
          thread: hasAssigned ? (assigned.thread ?? null) : null,
          run: hasAssigned ? (assigned.run ?? null) : null,
          by: 'agent',
          reported: true,
          time: reported.time,
          event: reported.event,
        };
      }
      if (!hasAssigned) return null;
      const sc = assigned.scene ? store.sceneRow?.(assigned.project, assigned.scene) : null;
      return {
        project: assigned.project,
        scene: assigned.scene ?? null,
        ...(sc && sc.status === 'live' && !sc.ended && sc.name ? { scene_name: sc.name } : {}),
        thread: assigned.thread ?? null,
        run: assigned.run ?? null,
        by: assigned.by ?? null,
        time: assigned.time,
        event: assigned.event,
      };
    },
    listReportedParts(project) {
      const rows = db.prepare(`
        SELECT c.lane, c.event, c.time, c.data
        FROM checkpoints c
        JOIN (
          SELECT lane, max(event) AS event
          FROM checkpoints
          WHERE json_type(data, '$.scene') IS NOT NULL
          GROUP BY lane
        ) m ON c.lane = m.lane AND c.event = m.event
        ORDER BY c.event
      `).all();
      const out = [];
      for (const r of rows) {
        let d;
        try { d = JSON.parse(r.data); } catch { continue; }
        if (d.project !== project || typeof d.scene !== 'string') continue;
        const sc = store.sceneRow?.(project, d.scene);
        if (!sc || sc.status !== 'live' || sc.ended) continue;
        out.push({ lane: r.lane, event: r.event, time: r.time, project, scene: d.scene, scene_name: sc.name ?? null, reported: true });
      }
      return out;
    },
    allMediaPaths() {
      return db.prepare('SELECT data FROM media').all().flatMap((r) => {
        const d = JSON.parse(r.data);
        return [d.path, d.source, d.serve, d.poster].filter((x) => typeof x === 'string');
      });
    },

    // ---------- search (FTS5) ----------

    // The best of the records that have the words asked for, best first. privateTypes: the types whose class P
    // records are searched too, beside classes. reasons: by why a version or a step was made, all that match, of
    // which who asks passes over those its reader may not read. Neither these nor the private records move the
    // order of the open ones, or that of each other (word-fit.mjs).
    search({ text, project, types, classes = ['D'], privateTypes = [], limit = 50, any = false, reasons = false } = {}) {
      const terms = String(text ?? '').match(/[\p{L}\p{N}_]+/gu) ?? [];
      if (!terms.length) return [];
      const stem = (t) => t.replace(/(?:ings?|ed|es|s|ly)$/, '');
      // What is seen and heard is indexed as macOS names it, so a word cut0 says for it asks for that name too.
      const named = (t, begins = false) => (reasons ? [] : namesSaid(t, begins).map((n) => `"${n}"`));
      const ways = any
        ? [...new Set(terms.slice(0, 64).map((t) => t.toLowerCase()))].map((t) => [`"${t}"`, ...(t.length >= 5 && stem(t).length >= 4 ? [`"${stem(t)}"*`] : []), ...(STOP.has(t) ? [] : named(t))])
        : terms.slice(0, 12).map((t, i, a) => {
          const begins = i === a.length - 1 && t.length >= 3;
          return [`"${t}"${begins ? '*' : ''}`, ...named(t, begins)];
        });
      const match = ways.map((w) => `(${w.join(' OR ')})`).join(any ? ' OR ' : ' AND ');
      const phrases = ways.flat();
      // The words of a clip that is out of its film are not found; why a version was made still is.
      const among = (from) => {
        const where = reasons ? [] : [STAYS(from)];
        const args = [];
        if (project) { where.push("(project = ? OR project = '')"); args.push(project); }
        if (types?.length) { where.push(`type IN (${types.map(() => '?').join(', ')})`); args.push(...types); }
        where.push(`(class IN (${classes.map(() => '?').join(', ')})${privateTypes.length ? ` OR (class = 'P' AND type IN (${privateTypes.map(() => '?').join(', ')}))` : ''})`);
        args.push(...classes, ...privateTypes);
        return { where: where.join(' AND '), args };
      };
      const apart = (table, more) => fitting(db, { table, columns: ['text'], phrases, match, fields: ['ref', 'type', 'class', 'project', 'asset'], ...among(table), counts: () => countsOf(db, 'search', phrases), ...more })
        .map(({ at: _, ...hit }) => hit);
      if (reasons) return apart('reason_search');
      const { where, args } = among('search');
      const open = classes.includes('D') ? db.prepare(`SELECT ref, type, class, project, asset, bm25(search) AS score FROM search WHERE search MATCH ? AND ${where} ORDER BY score, rowid LIMIT ?`).all(match, ...args, limit) : [];
      if (!privateTypes.length && classes.every((c) => c === 'D')) return open;
      return [...open, ...apart('search_private', { limit })].sort((a, b) => a.score - b.score).slice(0, limit);
    },
  };
}
