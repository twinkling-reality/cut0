// Store submodule for claims, verdicts, holds, owner words, and owner challenge/ops lifecycle.
import crypto from 'node:crypto';
import {
  Refusal, checkProjectId, isStr, singleLine, requestMeta, unknownFields,
  OWNER, DAEMON,
} from '../refusal.mjs';
import { validateAnswer, validateComment } from '../posts.mjs';
import {
  ALL_FILMS, validateClaim, validateVerdict, validateOwnerWords, validateSettingOp, parseSubject,
  mergeHolds, capHold, HOLD_RANGES, checkHold, checkRanges, checkSceneRole, checkSceneLine, checkPremise,
} from '../records.mjs';
import { ownerChallenge, eventHash as signedHash, challengeStore, CHALLENGE_TTL_MS } from '../owner/owner.mjs';
import { b64u } from '../owner/util.mjs';
import { validateConnector } from '../claude-code/settings.mjs';
import { checkDraft } from '../learning.mjs';
import { classFrom } from '../private-source.mjs';
import { isRangeFactInput } from '../range-facts-store.mjs';
import { checkAskInput, checkTargetLane } from '../agent-asks.mjs';
import { checkPersonNameInput, checkPlaceNameInput } from '../presence-store.mjs';
import { joinedFaces, laterFaces, namedAlike, namedFace, partedFaces } from '../people.mjs';
import { checkAssetLabelInput } from '../clip-labels-store.mjs';
import { workFor } from '../scene-work.mjs';
import { SESSION_KINDS } from '../store-schema.mjs';
import { pairKey } from '../store-chain.mjs';
import { filesOf, holdsToAdd, letGoWith } from '../held-copies.mjs';
import { assetOut, json, plain, range } from './assets.mjs';

// The owner's level ops and the kind of event each writes.
const OWNER_LEVEL_OPS = {
  identity: 'identity', outlet: 'outlet', place: 'placement', lift: 'lift', override: 'override',
  arc: 'arc', series: 'series', reference: 'reference', fact: 'fact', setup: 'setup', payoff: 'payoff',
};

export function claimOut(row) {
  if (!row) return null;
  return {
    id: row.id, time: row.time, project: row.project, author: row.author, actor_type: row.actor_type, tool: row.tool, version: row.version,
    subject: row.subject, about: range(row), predicate: row.predicate, value: json(row.value), confidence: row.confidence,
    basis: row.basis, how: row.how, evidence: json(row.evidence), supersedes: row.supersedes, superseded_by: row.superseded_by,
    class: row.class, status: row.status, ...(row.owner_value !== null ? { owner_value: json(row.owner_value) } : {}),
    ...(row.note ? { note: row.note } : {}),
  };
}

export function wordsOut(row) {
  return { id: row.id, time: row.time, project: row.project, author: row.author, subject: row.subject, about: range(row), text: row.text, context: row.context, post: row.post, class: row.class };
}

// The value that counts on a subject, for each predicate: the owner's newest edit, accept or pick,
// else the newest live proposal. Rejected and superseded claims never count. Agents cannot change the first.
function currentOf(claims) {
  const by = new Map();
  for (const c of claims) {
    if (c.status === 'rejected' || c.superseded_by) continue;
    const owner = ['accepted', 'edited', 'picked'].includes(c.status);
    const rank = owner ? 2 : 1;
    const cur = by.get(c.predicate);
    if (!cur || rank > cur.rank || (rank === cur.rank && Number(c.id.slice(1)) > Number(cur.c.id.slice(1)))) by.set(c.predicate, { rank, c });
  }
  const out = {};
  for (const [pred, { c }] of [...by].sort(([a], [b]) => a.localeCompare(b))) {
    out[pred] = { value: c.owner_value !== undefined ? c.owner_value : c.value, claim: c.id, author: c.author, status: c.status };
  }
  return out;
}

export function createClaimsStore({
  db, q, tx, append, appendEvents, needProject, auth, getHead, getPost, carriesOut, now, store,
}) {
  // heldOf's answers since the last event (head is a new object after each).
  const heldMemo = { at: null, of: new Map() };

  // ---------- the owner's events: begin, then finish ----------
  //
  // Each owner action is built first, without writing: the events exactly as they will be stored
  // (actor, time, project, ref, about, class, payload). Begin returns them with a challenge over the
  // log head and a random nonce, single use, valid for 5 minutes. Finish verifies and appends them.
  const pending = challengeStore({ ttlMs: CHALLENGE_TTL_MS, now });
  const hold404 = (asset) => { if (typeof asset !== 'string' || !q.asset.get(asset)) throw new Refusal({ field: 'asset', fix: `no asset ${JSON.stringify(asset)}.` }, 404); };

  function wordsDraft(env, input, request) {
    const project = input?.project;
    needProject(project);
    const w = validateOwnerWords(input || {});
    let s = null;
    if (input.about !== undefined) {
      const getAsset = (id) => (q.inProject.get(project, id) ? assetOut(q.asset.get(id)) : null);
      s = parseSubject(input.about, { project, getAsset, getScene: (val, f) => store.sceneFor(project, val, f) }, 'about');
    }
    const payload = { ...w, ...(s ? { subject: s.subject } : {}), ...(env.type === 'owner' ? { request: requestMeta(request) } : {}) };
    if (env.relayed_by) payload.relayed_by = env.relayed_by;
    return { kind: 'owner_words', project, ref_prefix: 'w', about: s?.about ?? null, class: w.class, payload };
  }

  // What the owner says of who is who, besides a name: with the faces he said it of (people.mjs).
  const linkOf = (project, { key, ...said }, act, request) => ({ kind: 'person_link', project, ref: key, about: null, class: 'P', payload: { act, ...said, request: requestMeta(request) } });

  const own = {
    verdict(input, request) {
      const v = validateVerdict(input || {});
      if (/^b\d+$/.test(v.target)) {
        const brow = db.prepare('SELECT id, project, class FROM branches WHERE id = ?').get(v.target);
        if (!brow) throw new Refusal({ field: 'target', fix: `version ${v.target} does not exist.` }, 404);
        const cls = input?.class === 'P' ? 'P' : (brow.class === 'P' ? 'P' : 'D');
        return { kind: 'verdict', project: brow.project, ref: v.target, about: null, class: cls, payload: { ...v, request: requestMeta(request) } };
      }
      const row = q.claim.get(v.target);
      if (!row) throw new Refusal({ field: 'target', fix: `claim ${v.target} does not exist.` }, 404);
      if (v.verdict === 'edit' && row.predicate === 'scene.role') v.value = checkSceneRole(v.value, 'value');
      if (v.verdict === 'edit' && row.predicate === 'scene.line') v.value = checkSceneLine(v.value, 'value');
      return { kind: 'verdict', project: row.project, ref: v.target, about: row.asset ? { asset: row.asset, in: row.t_in, out: row.t_out } : null, class: row.class === 'D' ? 'D' : row.class, payload: { ...v, request: requestMeta(request) } };
    },
    words: (input, request) => wordsDraft(OWNER, input, request),
    setting(input, request) {
      const all = input?.scope === 'all';
      if (all) {
        if (input?.project !== undefined && input?.project !== null) {
          throw new Refusal({ field: 'project', fix: 'omit project when scope is "all".' });
        }
      } else {
        needProject(input?.project);
      }
      const s = validateSettingOp(input || {});
      return { kind: 'setting', project: all ? ALL_FILMS : input.project, ref: null, about: null, class: 'D', payload: { ...s, request: requestMeta(request) } };
    },
    answer(input, request) {
      const post = getPost(input?.post);
      const a = validateAnswer(input || {}, post);
      return { kind: 'answer', project: post.project, ref: post.id, about: null, class: 'D', payload: { ...a, request: requestMeta(request) } };
    },
    confirm(input, request) {
      if (typeof input?.post !== 'string' || !/^p\d+$/.test(input.post)) {
        throw new Refusal({ field: 'post', fix: 'post is the id of a post on the board, e.g. "p12".' }, 422);
      }
      const post = getPost(input.post);
      if (!post) throw new Refusal({ field: 'post', fix: `post ${JSON.stringify(input.post)} does not exist.` }, 404);
      const r = post.answers.find((x) => x.id === input.event && x.author === 'relayed');
      if (!r) throw new Refusal({ field: 'event', fix: `event ${JSON.stringify(input.event)} is not a relayed answer on ${post.id}.` }, 404);
      const a = validateAnswer({ post: post.id, option: r.option, yes: r.yes, text: r.text }, post);
      return { kind: 'answer', project: post.project, ref: post.id, about: null, class: 'D', payload: { ...a, confirms: r.id, request: requestMeta(request) } };
    },
    comment(input, request) {
      const post = getPost(input?.post);
      const c = validateComment(input || {}, post);
      delete c.source;
      return { kind: 'comment', project: post.project, ref: post.id, about: null, class: 'D', payload: { ...c, request: requestMeta(request) } };
    },
    hold(input, request) {
      hold404(input?.asset);
      const hold = checkHold(input.hold, 'hold', { now: store.holdOf(input.asset, null), owner: true });
      return { kind: 'hold', project: input.project ?? null, ref: null, about: { asset: input.asset }, class: 'N', payload: { asset: input.asset, path: null, hold, request: requestMeta(request) } };
    },
    // Letting one file of a clip go lets every file of it go, and what was held only for looking like it: one
    // event each, all signed at once.
    release(input, request) {
      const { asset = null, path: filePath = null, project = null } = input ?? {};
      if (!asset && !filePath) throw new Refusal({ field: 'asset', fix: 'give the asset id (or the file path) whose hold the owner releases.' });
      const letGo = (id, at = null, more = {}) => {
        const only = (x) => q.assetsAt.all(x).every((r) => r.asset === id);
        const paths = id ? [...new Set(store.assetPaths(id, null, { ever: true }).map((x) => x.path))].filter((x) => auth.holds.paths.has(x) && only(x)) : [];
        return { kind: 'hold', project, ref: null, about: id ? { asset: id } : null, class: 'N', payload: { asset: id, path: at, ...(paths.length ? { paths } : {}), release: true, ...more, request: requestMeta(request) } };
      };
      // A file let go by its path is free when nothing else holds it.
      const free = asset ? [asset] : store.assetsAt(filePath).filter((id) => !store.holdOf(id, null, (h, key) => key === `path:${filePath}`));
      const others = new Set(free.flatMap((id) => [...filesOf(store, id).keys()]).filter((id) => !free.includes(id) && store.heldOf(id)));
      const { apart, with: also } = letGoWith(store, [...free, ...others]);
      return [letGo(asset, filePath, apart.length ? { apart } : {}), ...[...others].map((id) => letGo(id)), ...[...also].map(([id, like]) => letGo(id, null, { like }))];
    },
    check(input, request) {
      const { project, ...rest } = input ?? {};
      needProject(project);
      return { kind: 'check', project, ref_prefix: 'q', about: null, class: 'D', payload: { ...checkDraft(db, project, rest), request: requestMeta(request) } };
    },
    precedent(input, request) {
      const { project, ...rest } = input ?? {};
      const d = store.precedentDraft(OWNER, project, rest);
      return { ...d, payload: { ...d.payload, request: requestMeta(request) } };
    },
    practice(input, request) {
      const { project, ...rest } = input ?? {};
      const d = store.practiceDraft(OWNER, project, rest);
      return { ...d, payload: { ...d.payload, request: requestMeta(request) } };
    },
    link(input, request) {
      const { project = null, ...rest } = input ?? {};
      const d = store.linkDraft(OWNER, project, rest);
      return { ...d, payload: { ...d.payload, request: requestMeta(request) } };
    },
    version_state(input, request) {
      const { project, ...rest } = input ?? {};
      const d = store.versionStateDraft(OWNER, project, rest);
      return { ...d, payload: { ...d.payload, request: requestMeta(request) } };
    },
    hold_answer(input, request) {
      const { project, ...rest } = input ?? {};
      const d = store.versionHoldDraft(OWNER, project, 'answer', rest);
      return { ...d, payload: { ...d.payload, request: requestMeta(request) } };
    },
    hold_lift(input, request) {
      const { project, ...rest } = input ?? {};
      const d = store.versionHoldDraft(OWNER, project, 'lift', rest);
      return { ...d, payload: { ...d.payload, request: requestMeta(request) } };
    },
    hold_decline(input, request) {
      const { project, ...rest } = input ?? {};
      const d = store.versionHoldDraft(OWNER, project, 'decline', rest);
      return { ...d, payload: { ...d.payload, request: requestMeta(request) } };
    },
    version(input, request) {
      const { project, ...rest } = input ?? {};
      const d = store.branchDraft(OWNER, project, rest);
      return { ...d, payload: { ...d.payload, request: requestMeta(request) } };
    },
    project_title(input, request) {
      const { project, title } = input ?? {};
      needProject(project);
      if (typeof title !== 'string' || !singleLine(title, 200)) {
        throw new Refusal({ field: 'title', fix: 'title is a short single-line name for the film, up to 200 characters.' });
      }
      const clean = singleLine(title, 200);
      return { kind: 'project_title', project, ref: project, about: null, class: 'D', payload: { title: clean, request: requestMeta(request) } };
    },
    project_premise(input, request) {
      const { project, premise, class: cls } = input ?? {};
      needProject(project);
      if (cls !== undefined && cls !== 'D' && cls !== 'P') {
        throw new Refusal({ field: 'class', fix: 'class is "D" or "P".' });
      }
      const clean = checkPremise(premise, 'premise', { allowNull: true });
      return { kind: 'project_premise', project, ref: project, about: null, class: cls ?? 'D', payload: { premise: clean, request: requestMeta(request) } };
    },
    connector(input, request) {
      const c = validateConnector(input || {});
      if (c.project) needProject(c.project);
      return { kind: 'connector', project: c.project ?? null, ref: null, about: null, class: c.folder !== undefined ? 'N' : 'D', payload: { ...c, request: requestMeta(request) } };
    },
    ...Object.fromEntries(Object.entries(OWNER_LEVEL_OPS).map(([op, kind]) => [op, (input, request) => {
      if (op === 'fact' && isRangeFactInput(input)) {
        const d = store.rangeFactDraft(OWNER, input?.project, input);
        return { ...d, payload: { ...d.payload, request: requestMeta(request) } };
      }
      const d = store.levelDraft(OWNER, kind, input ?? {});
      return { ...d, payload: { ...d.payload, request: requestMeta(request) } };
    }])),
    range_fact(input, request) {
      const d = store.rangeFactDraft(OWNER, input?.project, input ?? {});
      return { ...d, payload: { ...d.payload, request: requestMeta(request) } };
    },
    range_fact_check(input, request) {
      const d = store.rangeFactCheckDraft(OWNER, input?.project, input ?? {});
      return { ...d, payload: { ...d.payload, request: requestMeta(request) } };
    },
    note_status(input, request) {
      return store.noteStatusDraft(input ?? {}, request);
    },
    note_verify(input, request) {
      return store.noteStatusDraft(input ?? {}, request, { forceStatus: 'answered', forceVerified: true });
    },
    note_reopen(input, request) {
      return store.noteStatusDraft(input ?? {}, request, { forceStatus: 'open', forceVerified: false });
    },
    role_merge(input, request) {
      const d = store.roleMergeDraft(input ?? {});
      return { ...d, payload: { ...d.payload, request: requestMeta(request) } };
    },
    tag(input, request) {
      const { project, asset, tag } = input ?? {};
      needProject(project);
      if (typeof asset !== 'string' || !/^a[0-9a-f]{16}$/.test(asset) || !q.inProject.get(project, asset)) {
        throw new Refusal({ field: 'asset', fix: `no asset ${JSON.stringify(asset)} in project ${project}.` }, 404);
      }
      if (typeof tag !== 'string' || !tag.trim() || tag.trim().length > 64 || /[\r\n\0]/.test(tag)) {
        throw new Refusal({ field: 'tag', fix: 'tag is a short label up to 64 characters (e.g. "favourite", "reject", or a custom mark).' });
      }
      const clean = tag.trim().toLowerCase();
      return { kind: 'asset_tag', project, ref: null, about: { asset }, class: 'D', payload: { asset, tag: clean, remove: false, request: requestMeta(request) } };
    },
    untag(input, request) {
      const { project, asset, tag } = input ?? {};
      needProject(project);
      if (typeof asset !== 'string' || !/^a[0-9a-f]{16}$/.test(asset) || !q.inProject.get(project, asset)) {
        throw new Refusal({ field: 'asset', fix: `no asset ${JSON.stringify(asset)} in project ${project}.` }, 404);
      }
      if (typeof tag !== 'string' || !tag.trim() || tag.trim().length > 64 || /[\r\n\0]/.test(tag)) {
        throw new Refusal({ field: 'tag', fix: 'tag is a short label up to 64 characters.' });
      }
      const clean = tag.trim().toLowerCase();
      return { kind: 'asset_tag', project, ref: null, about: { asset }, class: 'D', payload: { asset, tag: clean, remove: true, request: requestMeta(request) } };
    },
    assign_work(input, request) {
      const { project, lane, scene, thread } = input ?? {};
      checkProjectId(project, 'project');
      needProject(project);
      const targetLane = checkTargetLane(lane, 'lane');
      const work = workFor(store, project, { scene, thread }) ?? {};
      return { kind: 'scene_work', project, ref: targetLane, about: null, class: 'D', payload: { lane: targetLane, ...work, by: 'owner', request: requestMeta(request) } };
    },
    ask_agent(input, request) {
      const { project } = input ?? {};
      checkProjectId(project, 'project');
      needProject(project);
      // The shot a version lost, asked back (shot-back.mjs).
      if (input.shot_back !== undefined) return store.shotBackDraft(input, request);
      if (input.take_back !== undefined) {
        const bad = unknownFields(input, ['op', 'project', 'take_back'], { what: 'ask_agent with take_back' });
        if (bad.length) throw new Refusal(bad);
        const old = isStr(input.take_back) ? store.getAsk(input.take_back) : null;
        if (!old || old.project !== project) throw new Refusal({ field: 'take_back', fix: `no ask ${JSON.stringify(input.take_back)} in project ${project}: give an ask's id, like "k12".` }, 404);
        if (old.status !== 'open') throw new Refusal({ field: 'take_back', fix: `${old.id} is ${old.status === 'answered' ? 'answered' : 'taken back'} already.` }, 409);
        return {
          kind: 'agent_ask', project, ref_prefix: 'k', about: null, class: old.class,
          payload: { take_back: old.id, ...(old.lane ? { lane: old.lane } : {}), ...(old.role ? { role: old.role } : {}), ...(old.scene ? { scene: old.scene } : {}), request: requestMeta(request) },
        };
      }
      const ask = checkAskInput(input, store, project);
      return {
        kind: 'agent_ask', project, ref_prefix: 'k', about: null, class: ask.cls,
        payload: {
          text: ask.text,
          ...(ask.lane ? { lane: ask.lane } : {}),
          ...(ask.role ? { role: ask.role } : {}),
          ...(ask.scene ? { scene: ask.scene } : {}),
          ...(ask.branch ? { branch: ask.branch } : {}),
          ...(ask.at ? { at: ask.at } : {}),
          ...(ask.story ? { story: ask.story } : {}), ...(ask.happening ? { happening: ask.happening } : {}),
          request: requestMeta(request),
        },
      };
    },
    name_person(input, request) {
      const { project } = input ?? {};
      checkProjectId(project, 'project');
      needProject(project);
      const { person, name, letter, cls, face } = checkPersonNameInput(input);
      // Asked who somebody is, and not now: cut0 does not ask of them again.
      if (input.later === true) return linkOf(project, laterFaces(store, project, input), 'later', request);
      const known = namedFace(store, project, { person, face });
      // A name somebody here has already: the same person, or two of one name. Only the owner knows.
      const twin = known && name ? namedAlike(store, project, { person, face, name }) : null;
      if (twin && input.same === true) return linkOf(project, joinedFaces(store, project, { person: twin, with: person, withFace: face }), 'join', request);
      if (twin && input.same !== false) throw new Refusal({ field: 'same', fix: `${name} is somebody in this film already. If they are one person send "same": true, and if they are two of one name "same": false.` }, 409);
      const payload = {
        person: known?.key ?? person,
        ...(input.name !== undefined ? { name } : {}),
        ...(letter !== undefined ? { letter } : {}),
        ...(known ? { faces: known.faces } : {}),
        request: requestMeta(request),
      };
      return {
        kind: 'person_name', project, ref: known?.key ?? person, about: null, class: cls,
        payload,
      };
    },
    // Two people of the film are one, and somebody in a clip is not who they were taken for (people.mjs).
    join_people(input, request) {
      const { project } = input ?? {};
      checkProjectId(project, 'project');
      needProject(project);
      return linkOf(project, joinedFaces(store, project, input), 'join', request);
    },
    part_person(input, request) {
      const { project } = input ?? {};
      checkProjectId(project, 'project');
      needProject(project);
      return linkOf(project, partedFaces(store, project, input), 'part', request);
    },
    name_place(input, request) {
      const { project } = input ?? {};
      checkProjectId(project, 'project');
      needProject(project);
      const { cell, name, cls } = checkPlaceNameInput(input);
      return {
        kind: 'place_name', project, ref: cell, about: null, class: cls,
        payload: { cell, name, request: requestMeta(request) },
      };
    },
    asset_label(input, request) {
      const { project } = input ?? {};
      checkProjectId(project, 'project');
      needProject(project);
      const { asset, label, cls } = checkAssetLabelInput(input);
      if (!q.inProject.get(project, asset)) {
        throw new Refusal({ field: 'asset', fix: `no asset ${JSON.stringify(asset)} in project ${project}.` }, 404);
      }
      return {
        kind: 'asset_label', project, ref: asset, about: { asset }, class: cls,
        payload: { asset, label, request: requestMeta(request) },
      };
    },
  };

  const external = new Set();
  const signedForm = (d) => ({
    kind: d.kind, actor: 'owner', time: d.time, project: d.project ?? null, ref: d.ref ?? null,
    ...(d.ref_prefix ? { ref_prefix: d.ref_prefix } : {}), about: d.about ?? null, class: d.class, payload: d.payload,
  });
  const passkeyOnly = () => new Refusal({ field: 'assertion', code: 'passkey-required', fix: 'a passkey is enrolled: owner events need its signature, and the session alone is refused.' }, 401);

  function writeOwner(drafts, proofFor = () => null) {
    return tx(() => drafts.map((d, i) => {
      const proof = proofFor(i);
      if (auth.passkey && proof?.type !== 'passkey' && !(d.kind === 'passkey' && proof?.type === 'registration') && !SESSION_KINDS.includes(d.kind)) throw passkeyOnly();
      d.check?.(drafts.slice(0, i));
      return append({
        ...OWNER, time: d.time, project: d.project ?? null, ref: d.ref_prefix ? (id) => `${d.ref_prefix}${id}` : d.ref ?? null,
        about: d.about ?? undefined, class: d.class, proof,
      }, d.kind, d.payload);
    }));
  }

  const draftsOf = (op, input, request) => {
    if (!Object.hasOwn(own, op)) throw new Refusal({ field: 'op', fix: `op is one of ${Object.keys(own).join(', ')}.` });
    const built = own[op](input, request);
    const time = new Date().toISOString();
    const drafts = (Array.isArray(built) ? built : [built]).map((d) => ({ ...d, class: classFrom(db, { ...d, type: 'owner' }), time }));
    // What the owner marks private is kept private or refused, never stored where every agent reads it.
    const kept = { D: 0, P: 1, N: 2 };
    if (kept[input?.class] > 0 && drafts.some((d) => kept[d.class] < kept[input.class])) {
      throw new Refusal({ field: 'class', fix: `${op} has nothing that can be kept private: every agent may read it. Leave out class, and write in it only what they may know.` });
    }
    return drafts;
  };
  const draftOf = (op, input, request) => draftsOf(op, input, request)[0];

  const methods = {
    // ---------- holds, keyed by the file (content id and real path), never by post ----------

    hold(env, { asset = null, path: filePath = null, hold, project = null }) {
      return tx(() => {
        const at = filePath ? q.assetsAt.all(filePath).map((r) => r.asset) : [];
        const targets = at.length ? new Set(asset ? [asset, ...at] : at) : new Set([asset]);
        for (const a of targets) checkRanges(store.holdOf(a, filePath), hold);
        return append({ ...env, project, class: 'N', about: asset ? { asset } : undefined }, 'hold', { asset, path: filePath, hold });
      });
    },
    ownerRelease(input, request) { return writeOwner(draftsOf('release', input, request))[0]; },
    ownerHold(input, request) { return writeOwner([draftOf('hold', input, request)])[0]; },
    // except(hold, key): the holds that do not count.
    holdOf(asset, filePath, except = () => false) {
      const { all, paths, byAsset } = auth.holds;
      if (!all.size) return null;
      let h = null;
      if (asset) for (const k of byAsset.get(asset) ?? []) if (!except(all.get(k), k)) h = mergeHolds(h, all.get(k).hold, { cap: false });
      if (paths.size) {
        const at = asset ? q.pathsOf.all(asset).map((r) => r.path) : [];
        for (const p of filePath ? [filePath, ...at] : at) {
          const v = paths.get(p);
          if (v && !(asset && v.asset === asset) && !except(v, `path:${p}`)) h = mergeHolds(h, v.hold, { cap: false });
        }
      }
      if (!asset && filePath && Array.isArray(h) && h.length > HOLD_RANGES) {
        const v = paths.get(filePath);
        const owners = new Set([v?.asset, ...q.assetsAt.all(filePath).map((r) => r.asset)].filter(Boolean));
        if (owners.size === 1) {
          const [only] = owners;
          for (const k of byAsset.get(only) ?? []) h = mergeHolds(h, all.get(k).hold, { cap: false });
        }
      }
      return capHold(h);
    },
    // Holds each other file of the clip this one is of as this one is held, where it is not yet.
    holdFilesOf(asset, project = null) {
      tx(() => { for (const p of holdsToAdd(store, asset)) append({ ...DAEMON, project, class: 'N', about: { asset: p.asset } }, 'hold', p); });
    },
    // Every file held now, in whole or in part, by the same holds heldOf goes by.
    filesHeld: () => [...new Set([...auth.holds.byAsset.keys(), ...[...auth.holds.paths.keys()].flatMap((x) => store.assetsAt(x))])],
    // Whether the owner let one of these two go as no copy of the other.
    letApart: (a, b) => auth.holds.apart.has(pairKey(a, b)),
    assetsAt: (filePath) => q.assetsAt.all(filePath ?? null).map((r) => r.asset),
    heldOf(asset) {
      const head = getHead();
      if (heldMemo.at !== head) { heldMemo.at = head; heldMemo.of.clear(); }
      if (!heldMemo.of.has(asset)) {
        const h = store.holdOf(asset, null);
        if (Array.isArray(h)) { h.forEach((r) => Object.freeze(r)); Object.freeze(h); }
        heldMemo.of.set(asset, h);
      }
      return heldMemo.of.get(asset);
    },

    ownerBegin(ops, request) {
      const list = Array.isArray(ops) ? ops : [ops];
      if (list.length < 1 || list.length > 50) throw new Refusal({ field: 'ops', fix: 'send 1 to 50 owner actions in ops.' });
      const time = new Date().toISOString();
      const drafts = list.flatMap((o, i) => {
        if (!o || typeof o !== 'object') throw new Refusal({ field: `ops[${i}]`, fix: 'each action is an object with op, e.g. {"op": "verdict", "target": "c12", "verdict": "accept"}.' });
        const { op, ...input } = o;
        return draftsOf(op, input, request).map((d) => ({ ...d, time, about: d.about ? plain(d.about) : null, payload: plain(d.payload) }));
      });
      const events = drafts.map(signedForm);
      const hashes = events.map(signedHash);
      const nonce = b64u(crypto.randomBytes(16));
      const head = getHead();
      const challenge = ownerChallenge({ head: head.hash, nonce, hashes });
      const key = pending.issue({ challenge, head: head.hash, nonce, hashes, drafts });
      return { challenge: key, head: head.hash, events, hashes, expires_in_s: CHALLENGE_TTL_MS / 1000 };
    },
    ownerFinish({ challenge, events } = {}, proof = { type: 'session' }) {
      let entry;
      try { entry = pending.take(typeof challenge === 'string' ? challenge : ''); } catch (e) {
        throw new Refusal({ field: 'challenge', fix: `${e.message}: begin again.` }, 401);
      }
      const same = Array.isArray(events) && events.length === entry.hashes.length && events.every((e, i) => { try { return signedHash(e) === entry.hashes[i]; } catch { return false; } });
      if (!same || !ownerChallenge({ head: entry.head, nonce: entry.nonce, hashes: entry.hashes }).equals(entry.challenge)) {
        throw new Refusal({ field: 'events', fix: 'the events differ from the ones this challenge was issued for: begin again.' }, 409);
      }
      const signed = proof.verify ? proof.verify(entry) : {};
      return writeOwner(entry.drafts, (i) => ({ type: proof.type, v: 1, head: entry.head, nonce: entry.nonce, batch: entry.hashes, index: i, ...signed }));
    },
    // What a press of the owner's that stands (claude-code/every-folder.mjs) lets cut0 do without another.
    // The same events as by a press of its own, but written by cut0, and each names the one it rests on.
    carry(press, drafts) {
      return tx(() => drafts.map((d, i) => {
        d.check?.(drafts.slice(0, i));
        const { request, ...payload } = d.payload;
        return append({ ...DAEMON, project: d.project ?? null, ref: d.ref ?? null, class: d.class }, d.kind, { ...payload, ...carriesOut(DAEMON, press) });
      }));
    },
    ownerOp(name, build) {
      if (Object.hasOwn(own, name) && !external.has(name)) throw new Error(`owner op ${name} is the store's own`);
      external.add(name);
      own[name] = build;
    },
    ownerPasskey(payload, proof) {
      if (proof?.type !== 'registration') throw new Refusal({ field: 'proof', fix: 'a passkey is registered with its registration as proof.' }, 401);
      return writeOwner([{ kind: 'passkey', project: null, ref: null, about: null, class: 'N', time: new Date().toISOString(), payload: plain(payload) }], () => proof)[0];
    },

    // ---------- claims ----------

    propose(env, project, list) {
      needProject(project);
      if (!Array.isArray(list) || list.length === 0) throw new Refusal({ field: 'claims', fix: 'claims is a list of one or more claims.' });
      if (list.length > 500) throw new Refusal({ field: 'claims', fix: `send at most 500 claims at once; this had ${list.length}.` });
      const getAsset = (id) => (q.inProject.get(project, id) ? assetOut(q.asset.get(id)) : null);
      const getScene = (val, f) => store.sceneFor(project, val, f);
      const clean = list.map((c, i) => {
        const v = validateClaim(c, i);
        const s = parseSubject(v.subject, { project, getAsset, getScene }, `claims[${i}].subject`);
        if (v.predicate === 'scene.role') {
          if (!s.scene || s.scene === 'film') {
            throw new Refusal({ field: `claims[${i}].subject`, fix: 'scene.role claims apply to a scene inside the film: use "cut0://scene/<project>/<scene>" or {"scene": "<id or key>"}.' });
          }
          v.value = checkSceneRole(v.value, `claims[${i}].value`);
        }
        if (v.predicate === 'scene.line') {
          if (!s.scene || s.scene === 'film') {
            throw new Refusal({ field: `claims[${i}].subject`, fix: 'scene.line claims apply to a scene inside the film: use "cut0://scene/<project>/<scene>" or {"scene": "<id or key>"}.' });
          }
          v.value = checkSceneLine(v.value, `claims[${i}].value`);
        }
        if (v.supersedes) {
          const old = q.claim.get(v.supersedes);
          const fix = (why) => new Refusal({ field: `claims[${i}].supersedes`, fix: why });
          if (!old || old.project !== project) throw fix(`claim ${v.supersedes} does not exist in project ${project}.`);
          if (old.author !== env.actor) throw fix(`claim ${v.supersedes} is ${old.author}'s; you supersede only your own claims. To disagree, propose a new claim with it as evidence.`);
          if (old.superseded_by) throw fix(`claim ${v.supersedes} is already superseded by ${old.superseded_by}: supersede that one.`);
          if (old.status !== 'proposed') throw fix(`the owner has given a verdict on ${v.supersedes} (${old.status}); it cannot be superseded. Propose a new claim with it as evidence.`);
        }
        return { ...v, subject: s.subject, about: s.about };
      });
      return appendEvents(clean.map((c) => ({
        env: { ...env, project, ref: (id) => `c${id}`, about: c.about ?? undefined, class: c.class, derived: c.evidence },
        kind: 'claim',
        payload: {
          subject: c.subject, predicate: c.predicate, value: c.value, confidence: c.confidence, basis: c.basis, how: c.how,
          evidence: c.evidence, supersedes: c.supersedes,
        },
      }))).map((ev) => ev.ref);
    },
    getClaim(id) { return claimOut(q.claim.get(id)); },
    listClaims({ project, subject, asset, predicate, status, author, live = true, overlap, limit = 2000 } = {}) {
      const where = [];
      const args = [];
      if (project) { where.push('project = ?'); args.push(project); }
      if (subject) { where.push('subject = ?'); args.push(subject); }
      if (asset) { where.push('asset = ?'); args.push(asset); }
      if (predicate) { where.push('predicate = ?'); args.push(predicate); }
      if (status) { where.push('status = ?'); args.push(status); }
      if (author) { where.push('author = ?'); args.push(author); }
      if (live) where.push('superseded_by IS NULL');
      if (overlap) { where.push('((in_s < ? AND out_s > ?) OR (asset IS NOT NULL AND in_s IS NULL))'); args.push(overlap[1], overlap[0]); }
      return db.prepare(`SELECT * FROM claims ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY event LIMIT ?`).all(...args, limit).map(claimOut);
    },
    currentValues(project, subject, { classes } = {}) { return currentOf(store.listClaims({ project, subject, live: false }).filter((c) => !classes || classes.includes(c.class))); },
    verdictsOn(id) {
      return db.prepare('SELECT * FROM verdicts WHERE target = ? ORDER BY event').all(id)
        .map((v) => ({ event: v.event, time: v.time, verdict: v.verdict, ...(v.value !== null ? { value: json(v.value) } : {}), ...(v.note ? { note: v.note } : {}) }));
    },

    // ---------- the owner's own records (owner routes in the daemon only) ----------

    ownerVerdict(input, request) { return writeOwner([draftOf('verdict', input, request)])[0]; },
    ownerWords(input, request) { return writeOwner([draftOf('words', input, request)])[0]; },
    words(env, input, request) {
      if (env.type === 'owner') return store.ownerWords(input, request);
      const d = wordsDraft(env, input, request);
      return tx(() => append({ actor: env.actor, type: env.type, project: d.project, ref: (id) => `w${id}`, about: d.about ?? undefined, class: d.class }, 'owner_words', d.payload));
    },
    ownerSetting(input, request) { return writeOwner([draftOf('setting', input, request)])[0]; },
    listOwnerWords({ project, overlap, asset, limit = 500 } = {}) {
      const where = [];
      const args = [];
      if (project) { where.push('project = ?'); args.push(project); }
      if (asset) { where.push('asset = ?'); args.push(asset); }
      if (overlap) { where.push('in_s < ? AND out_s > ?'); args.push(overlap[1], overlap[0]); }
      return db.prepare(`SELECT * FROM owner_words ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY event LIMIT ?`).all(...args, limit).map(wordsOut);
    },
  };

  return { methods, writeOwner, draftOf };
}
