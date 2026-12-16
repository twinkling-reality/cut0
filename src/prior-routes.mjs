// Prior routes: an earlier whole film kept as a route, with its ordered pieces, the part that
// replaced each piece (or null when dropped without replacement), and when and why it was dropped.
//
// The owner makes and changes any prior route (owner op prior_route); an agent makes prior routes
// via propose (prior_routes) or film_parts (prior_routes) and changes or ends only those its lane
// made. Each is an event of kind prior_route; add gives it its id, rt<event>.
//
//   {"op": "prior_route", "project", "action": "add", "name", "sequence"?, "duration_s"?, "dropped_at"?, "why", "pieces": [...], "class"?}
//   {"op": "prior_route", "project", "action": "update", "route", "name"?, "sequence"?, "duration_s"?, "dropped_at"?, "why"?, "pieces"?, "class"?}
//   {"op": "prior_route", "project", "action": "end", "route"}
import { Refusal, checkProjectId, isStr, unknownFields } from './refusal.mjs';
import { OWNER, requestMeta } from './store.mjs';
import { ASSET_ID, checkDurationSeconds, round6 } from './records.mjs';
import { NAME_MAX, ROUTE_ID, ROUTE_ACTIONS, cleanName } from './scenes.mjs';
import { finalCut } from './scene-tree.mjs';

export const WHY_MAX = 2000;
export const PIECE_WHY_MAX = 500;
export const MAX_PIECES = 100;
const ISO = /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;
const fail = (field, fix, status = 422) => { throw new Refusal({ field, fix }, status); };

// A prior route change as its event: { ref, class, payload }. who: OWNER or an agent's env.
// partLookup: optional (val) => { partIndex } for resolving newly-created parts in film / film_parts.
// ending: optional Set of scene ids being ended in the same film / film_parts call.
export function priorRouteChange(store, who, project, input, { partLookup = null, ending = null, actions = ROUTE_ACTIONS, strict = who !== OWNER } = {}) {
  checkProjectId(project, 'project');
  store.needProject(project);
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    fail('prior_route', 'a prior route is an object: {"action": "add", "name", "why", "pieces": [{"name", "replaced_by"?}]}.');
  }
  if (strict) {
    const bad = unknownFields(input, ['action', 'route', 'name', 'sequence', 'duration_s', 'dropped_at', 'why', 'pieces', 'class'], { what: 'a prior route' });
    if (bad.length) throw new Refusal(bad);
  }
  const { action } = input;
  if (!actions.includes(action)) fail('action', `action is one of ${actions.join(', ')}.`);
  const classOf = (v, dflt) => {
    if (v === undefined || v === null) return dflt;
    if (v !== 'D' && v !== 'P') fail('class', 'class is "D", or "P" for words that stay with the owner.');
    return v;
  };
  const singleLine = (field, v, max, { required = false } = {}) => {
    if (v === undefined || v === null) return required ? fail(field, `add ${field}.`) : undefined;
    if (!isStr(v) || v.length > max) fail(field, `${field} is text of up to ${max} characters.`);
    const out = cleanName(v, max);
    if (!out) fail(field, `${field} is non-empty text of up to ${max} characters.`);
    return out;
  };
  const noteText = (field, v, max, { required = false } = {}) => {
    if (v === undefined || v === null) return required ? fail(field, `add ${field}.`) : undefined;
    if (!isStr(v) || v.length > max) fail(field, `${field} is text of up to ${max} characters.`);
    const out = v.replace(/\p{C}+/gu, ' ').replace(/\s+/g, ' ').trim();
    if (!out) fail(field, `${field} is non-empty text of up to ${max} characters.`);
    return out;
  };
  const droppedAtOf = (v) => {
    if (v === undefined || v === null) return undefined;
    if (!isStr(v) || v.length > 64 || !ISO.test(v.trim())) {
      fail('dropped_at', 'dropped_at is a date or ISO 8601 timestamp up to 64 characters, e.g. "2026-12-15" or "2026-12-15T14:10:00Z".');
    }
    return v.trim();
  };

  let fcProjects = null;
  const knownSeqs = () => {
    if (!fcProjects) fcProjects = new Map(finalCut(store, project).projects().map((x) => [x.sequence, x]));
    return fcProjects;
  };
  const sequenceOf = (field, v) => {
    if (v === undefined) return undefined;
    if (v === null) return null;
    if (!isStr(v) || !ASSET_ID.test(v)) fail(field, `${field} is a sequence asset id in project ${project}, or null.`, 404);
    const asset = store.inProject(project, v) ? store.getAsset(v) : null;
    if (!asset || asset.type !== 'sequence') {
      fail(field, `sequence ${JSON.stringify(v)} is not a sequence asset in project ${project}: read /api/board/film?project=${project} for them.`, 404);
    }
    return v;
  };
  const durationOfSeq = (seq) => {
    if (!seq) return null;
    const hit = knownSeqs().get(seq);
    if (hit) return round6(hit.length.toNumber());
    const asset = store.getAsset(seq);
    return typeof asset?.duration === 'number' && Number.isFinite(asset.duration) ? round6(asset.duration) : null;
  };
  const replacedByOf = (field, v) => {
    if (v === undefined || v === null) return { replaced_by: null };
    if (partLookup) {
      const hit = partLookup(v);
      if (hit) return { replaced_by: null, replaced_by_part: hit.partIndex };
    }
    const s = store.sceneFor(project, v, field);
    if (!s?.id) fail(field, `no scene named ${JSON.stringify(v)} in project ${project}: read the story for its scenes.`, 404);
    if (ending?.has(s.id)) fail(field, `scene ${s.id} is replaced by this change: name one of the new parts instead.`, 409);
    return { replaced_by: s.id };
  };
  const piecesOf = (field, list) => {
    if (!Array.isArray(list) || list.length < 1 || list.length > MAX_PIECES) {
      fail(field, `${field} lists 1 to ${MAX_PIECES} pieces in order: {"name", "sequence"?, "duration_s"?, "replaced_by"?, "why"?}.`);
    }
    return list.map((x, i) => {
      const pf = `${field}[${i}]`;
      if (!x || typeof x !== 'object' || Array.isArray(x)) fail(pf, `${pf} is an object {"name", "sequence"?, "duration_s"?, "replaced_by"?, "why"?}.`);
      if (strict) {
        const bad = unknownFields(x, ['name', 'sequence', 'duration_s', 'replaced_by', 'why'], { prefix: pf, what: 'a prior route piece' });
        if (bad.length) throw new Refusal(bad);
      }
      const name = singleLine(`${pf}.name`, x.name, NAME_MAX, { required: true });
      const seq = sequenceOf(`${pf}.sequence`, x.sequence);
      const explicitDur = x.duration_s !== undefined && x.duration_s !== null ? checkDurationSeconds(x.duration_s, `${pf}.duration_s`) : undefined;
      const duration_s = explicitDur !== undefined ? explicitDur : durationOfSeq(seq ?? null);
      const rep = replacedByOf(`${pf}.replaced_by`, x.replaced_by);
      const why = noteText(`${pf}.why`, x.why, PIECE_WHY_MAX);
      return {
        name,
        sequence: seq ?? null,
        duration_s,
        ...rep,
        why: why ?? null,
      };
    });
  };

  if (action === 'add') {
    const cls = classOf(input.class, 'D');
    const name = singleLine('name', input.name, NAME_MAX, { required: true });
    const sequence = sequenceOf('sequence', input.sequence) ?? null;
    const explicitDur = input.duration_s !== undefined && input.duration_s !== null ? checkDurationSeconds(input.duration_s, 'duration_s') : undefined;
    const duration_s = explicitDur !== undefined ? explicitDur : durationOfSeq(sequence);
    const dropped_at = droppedAtOf(input.dropped_at);
    const why = noteText('why', input.why, WHY_MAX, { required: true });
    const pieces = piecesOf('pieces', input.pieces);
    return {
      ref: (id) => `rt${id}`,
      class: cls,
      payload: {
        action, name, sequence, duration_s, ...(dropped_at !== undefined ? { dropped_at } : {}), why, pieces,
      },
    };
  }

  if (!isStr(input.route) || !ROUTE_ID.test(input.route)) fail('route', 'route is a prior route\'s id ("rt12"): read the story for its prior_routes.');
  const r = store.getPriorRoute(input.route);
  if (!r || r.project !== project) fail('route', `no prior route ${input.route} in project ${project}.`, 404);
  if (who !== OWNER && r.author !== who.actor) {
    fail('route', `${r.id} is ${r.author === OWNER.actor ? 'the owner\'s' : `${r.author}'s`}: a lane changes only the prior routes it made.`, 403);
  }
  if (r.status !== 'live') fail('route', `${r.id} was ended.`, 409);

  if (action === 'end') {
    return { ref: r.id, class: r.class, payload: { action, route: r.id } };
  }

  // update
  const payload = { action, route: r.id };
  let touched = false;
  if (input.name !== undefined) { payload.name = singleLine('name', input.name, NAME_MAX, { required: true }); touched = true; }
  if (input.sequence !== undefined) {
    payload.sequence = sequenceOf('sequence', input.sequence);
    touched = true;
    if (input.duration_s === undefined) payload.duration_s = durationOfSeq(payload.sequence);
  }
  if (input.duration_s !== undefined) {
    payload.duration_s = input.duration_s === null ? null : checkDurationSeconds(input.duration_s, 'duration_s');
    touched = true;
  }
  if (input.dropped_at !== undefined) {
    if (input.dropped_at === null) fail('dropped_at', 'dropped_at is a date or ISO 8601 timestamp up to 64 characters.');
    payload.dropped_at = droppedAtOf(input.dropped_at);
    touched = true;
  }
  if (input.why !== undefined) { payload.why = noteText('why', input.why, WHY_MAX, { required: true }); touched = true; }
  if (input.pieces !== undefined) { payload.pieces = piecesOf('pieces', input.pieces); touched = true; }
  let nextCls = r.class;
  if (input.class !== undefined) {
    const asked = classOf(input.class, r.class);
    nextCls = who === OWNER ? asked : (r.class === 'P' ? 'P' : asked);
    payload.class = nextCls;
    touched = true;
  }
  if (!touched) fail('prior_route', 'give at least one of name, sequence, duration_s, dropped_at, why, pieces or class to update.');
  return { ref: r.id, class: nextCls, payload };
}

// Registers the owner op prior_route.
export function createPriorRoutes({ store }) {
  store.ownerOp('prior_route', (input, request) => {
    const { project, ...rest } = input ?? {};
    const rt = priorRouteChange(store, OWNER, project, rest);
    const signed = JSON.stringify(rt.payload);
    const at = store.head().hash;
    const check = () => {
      if (store.head().hash === at) return;
      let again;
      try { again = priorRouteChange(store, OWNER, project, rest); } catch (e) {
        if (!(e instanceof Refusal)) throw e;
        throw new Refusal({ field: 'prior_route', fix: `the film changed since this change was asked for: ${e.problems[0]?.fix ?? e.message} Ask for it again.` }, 409);
      }
      if (JSON.stringify(again.payload) !== signed) {
        throw new Refusal({ field: 'prior_route', fix: 'the film changed since this change was asked for: ask for it again.' }, 409);
      }
    };
    return {
      kind: 'prior_route', project,
      ref_prefix: typeof rt.ref === 'function' ? 'rt' : undefined,
      ref: typeof rt.ref === 'function' ? null : rt.ref,
      about: null, class: rt.class,
      payload: { ...rt.payload, request: requestMeta(request) },
      check,
    };
  });
}
