// The owner's changes to the film's tree of scenes (owner op scene), worked out against the film as
// it plays now (scene-tree.mjs). A change's patch is worked out when the owner asks for it and is
// signed with it; it is worked out again as it is written, and refused when the film changed in
// between, so the views rebuild from the log alone (scenes.mjs).
//
// A change of boundaries (split, divide, merge, boundary, nest, unnest) never changes what the film
// plays: what each scene played (its pick or its cut) is carried into the cuts of the scenes that
// take its place, and a pick a divide or a boundary move carries stops playing over them. order
// changes the order of a scene's scenes and nothing else; add makes an empty scene; remove takes
// out a scene that plays nothing. A scene with a cut has no scenes inside it: divide it to make some.
//
//   {"op": "scene", "project", "action": "add", "name", "parent"?, "after"?, "class"?}
//   {"op": "scene", "project", "action": "rename", "scene", "name", "class"?}
//   {"op": "scene", "project", "action": "split", "scene", "at_s", "names"?: [first, second]}
//   {"op": "scene", "project", "action": "divide", "scene", "at_s": [...], "names"?}
//   {"op": "scene", "project", "action": "merge", "scenes": [a, b, ...], "name"?}
//   {"op": "scene", "project", "action": "boundary", "scenes": [a, b], "at_s"}
//   {"op": "scene", "project", "action": "order", "scene", "children": [...]}
//   {"op": "scene", "project", "action": "nest", "scenes": [...], "name"}
//   {"op": "scene", "project", "action": "unnest", "scene"}
//   {"op": "scene", "project", "action": "remove", "scene"}
//
// An agent proposes the same changes, each with its reason (the scenes list of propose): a
// proposal changes nothing until the owner answers it (owner op scene_answer). An accepted one is
// the owner's own scene event naming it, worked out again on the film as it is then, and refused
// with what changed since when it no longer makes the same change.
//
//   {"op": "scene_answer", "project", "proposal": "sp12", "answer": "accept" | "decline", "text"?}
//
// The owner chooses the film from Final Cut (owner op film): the projects of a library read that
// are its sections, in order. Each becomes a scene under the film whose cut is its project's
// timeline from start to end, read again from the newest read each time; the scenes records made
// before move after them.
//
//   {"op": "film", "project", "sequences": [<sequence asset id>, ...], "names"?: [...]}
//
// A scene is named by its id or its key; at_s is seconds into what the scene plays (into both
// scenes, for boundary), a number or exact ("1001/30000"), moved to the nearest frame of the
// material there.
import { Refusal, checkProjectId, isStr, unknownFields } from './refusal.mjs';
import { OWNER, requestMeta } from './store.mjs';
import { readTime, round6, checkSceneRole, checkSceneLine, checkDirection, checkVersionState, checkDurationSeconds, rangeUri } from './records.mjs';
import { FILM, MAX_DEPTH, NAME_MAX, PROPOSAL_ID, SCENE_ACTIONS, SCENE_ID, sceneKey, cleanName, ownerSceneLock } from './scenes.mjs';
import { ZERO, filmOf, sumOf, snapInto, splitAt, piecesOf } from './scene-tree.mjs';
import { priorRouteChange } from './prior-routes.mjs';

export const MAX_SCENES = 200;
export const REASON_MAX = 2000;
// The fields a change is asked for with, as a proposal keeps them.
const FIELDS = ['scene', 'scenes', 'parent', 'after', 'planned_after', 'at_s', 'name', 'names', 'children', 'class', 'sequences', 'parts', 'role', 'line'];
const MAX_SECTIONS = 50;
const secs = (q) => round6(q.toNumber());
const cutOf = (segs) => {
  const pieces = piecesOf(segs);
  return pieces.length ? { pieces } : null;
};
const heightOf = (n) => (n.children.length ? 1 + Math.max(...n.children.map(heightOf)) : 0);
const under = (n) => [n, ...n.children.flatMap(under)];
const fail = (field, fix, status = 422) => { throw new Refusal({ field, fix }, status); };

// The patch a change makes to the film as it plays now: { action, fields, patch, class }.
// actions: the ones this caller may ask for (the film op asks for film).
export function planScene(store, project, input, { actions = SCENE_ACTIONS } = {}) {
  checkProjectId(project, 'project');
  store.needProject(project);
  const action = input.action;
  if (!actions.includes(action)) fail('action', `action is one of ${actions.join(', ')}.`);
  const film = filmOf(store, project);
  const { root, nodes } = film;
  const story = `read the story (/api/board/story?project=${project}) for its scenes`;
  // A live scene of the film, by id or key.
  function node(field, v, { film: wholeOk = false } = {}) {
    if (v === undefined || v === null) fail(field, `add ${field}: a scene's id ("sc12") or key; ${story}.`);
    const s = store.sceneFor(project, v, field);
    if (!s.id) fail(field, `no scene named ${JSON.stringify(v)} in project ${project}: ${story}.`, 404);
    if (s.id === FILM && !wholeOk) fail(field, `the film itself cannot be changed this way: name a scene inside it.`);
    return s.id === FILM ? root : nodes.get(s.id);
  }
  function list(field, v, { min = 1 } = {}) {
    if (!Array.isArray(v) || v.length < min || v.length > MAX_SCENES) fail(field, `${field} lists ${min} to ${MAX_SCENES} scenes, by id or key.`);
    const out = v.map((x, i) => node(`${field}[${i}]`, x));
    if (new Set(out.map((n) => n.id)).size !== out.length) fail(field, 'a scene is listed twice.');
    return out;
  }
  // A name no other live scene has (by key), but for the scenes the change ends.
  const ending = new Set();
  // A reader that may not read class P names never meets one: to it they are no scene's (the
  // owner's accept works the change out again as the owner, and refuses a clash there).
  const seesP = store.seesPrivateNames(project);
  const taken = (key) => [...nodes.values()].find((n) => n !== root && !ending.has(n.id) && (seesP || n.row.class !== 'P') && sceneKey(n.row.name) === key);
  const named = [];
  // What makes a name no scene's to have, or null.
  function badName(field, name) {
    const key = sceneKey(name);
    if (!key) return `${field} has no letters or digits to name a scene by.`;
    if (key === FILM || key === 'whole-film') return `"${name}" names the film itself: give the scene another name.`;
    if (SCENE_ID.test(key)) return `"${name}" reads as a scene's id: give the scene a name with words, so it is found by its name.`;
    return null;
  }
  function nameOf(field, v, cls) {
    if (!isStr(v) || v.length > NAME_MAX) fail(field, `${field} is a name of up to ${NAME_MAX} characters.`);
    const name = cleanName(v);
    const key = sceneKey(name);
    const bad = badName(field, name);
    if (bad) fail(field, bad);
    const other = taken(key);
    if (other) fail(field, `${other.id} is named ${key} already: give another name, or rename ${other.id} first.`, 409);
    if (named.some((x) => sceneKey(x.name) === key)) fail(field, `two scenes of this change would be named ${key}: give each its own name.`);
    named.push({ name, cls });
    return name;
  }
  function classOf(v, dflt) {
    if (v === undefined || v === null) return dflt;
    if (v !== 'D' && v !== 'P') fail('class', 'class is "D", or "P" for a name that stays with the owner.');
    return v;
  }
  // Names for the scenes a change makes: the ones given, or free ones made from a name (itself
  // first when plain, then with a number).
  function namesFor(field, given, base, count, cls, { plain = false, from = 1 } = {}) {
    if (given !== undefined && given !== null) {
      if (!Array.isArray(given) || given.length !== count) fail(field, `${field} lists ${count} names, one for each scene this makes.`);
      return given.map((x, i) => nameOf(`${field}[${i}]`, x, cls));
    }
    // The stem leaves room for a number, so each numbered name is a name of its own; a stem none of
    // whose names can be had gives way to "Scene".
    const free = (name) => !badName(field, name) && !taken(sceneKey(name)) && !named.some((x) => sceneKey(x.name) === sceneKey(name));
    const out = [];
    for (const stem of [...new Set([cleanName(base, NAME_MAX - 8), 'Scene'])].filter(Boolean)) {
      if (plain && free(stem)) out.push(nameOf(field, stem, cls));
      for (let i = plain ? 2 : from; out.length < count && i < from + count + 1000; i++) if (free(`${stem} ${i}`)) out.push(nameOf(field, `${stem} ${i}`, cls));
      if (out.length === count) return out;
    }
    fail(field, `no free names are left to give ${count === 1 ? 'this scene' : `these ${count} scenes`}: give ${field} yourself.`, 409);
  }
  // A time into what scenes play, on the frame of the material there, strictly inside them.
  function timeIn(field, v, segs, label) {
    const t = readTime(v);
    const length = sumOf(segs);
    if (!t) fail(field, `${field} is seconds into ${label}: a number, or exact as "1001/30000".`);
    const at = snapInto(store, segs, t);
    if (at.cmp(ZERO) <= 0 || at.cmp(length) >= 0) fail(field, `${field} is inside ${label}: more than 0 and less than ${secs(length)} s, on a frame.`);
    return at;
  }
  const leaf = (n, what) => {
    if (n.children.length) fail('scene', `${n.id} has scenes inside it: ${what} one of them, or unnest ${n.id} first.`, 409);
    if (n.length.cmp(ZERO) <= 0) fail('scene', `${n.id} plays nothing: there is nothing to ${what}. Add scenes beside it, or remove it.`, 409);
  };
  // The places of a scene's scenes, after a change: [{ id, parent, position }].
  const placed = (parent, ids) => ids.map((id, position) => ({ id, parent, position }));
  const carried = (n) => (n.pick ? { carried: [...n.row.carried, n.pick.ruling] } : {});
  const sameClass = (n) => (n.row.class === 'P' ? 'P' : 'D');
  const fields = {};
  const patch = { create: [], move: [], set: [], end: [] };
  let privatePlan = false;

  switch (action) {
    case 'add': {
      const parent = input.parent === undefined || input.parent === null ? root : node('parent', input.parent, { film: true });
      if (parent.row.cut) fail('parent', `${parent.id} plays its cut: divide it to make scenes inside it, or add the scene beside it (parent: "${parent.parent?.id ?? FILM}").`, 409);
      if (parent.depth + 1 > MAX_DEPTH) fail('parent', `${parent.id} is ${MAX_DEPTH} levels down already, as deep as scenes go: add the scene beside it.`, 409);
      const ids = parent.children.map((c) => c.id);
      if (input.after !== undefined && input.after !== null && input.planned_after !== undefined && input.planned_after !== null && input.after !== input.planned_after) {
        fail('planned_after', 'give after or planned_after, not conflicting values.');
      }
      const afterGiven = input.after !== undefined && input.after !== null ? input.after : input.planned_after;
      const afterField = input.after !== undefined && input.after !== null ? 'after' : 'planned_after';
      let at = ids.length;
      if (afterGiven === 'start') at = 0;
      else if (afterGiven !== undefined && afterGiven !== null) {
        const a = node(afterField, afterGiven);
        at = ids.indexOf(a.id) + 1;
        if (at === 0) fail(afterField, `${a.id} is not inside ${parent.id}: name a scene of ${parent.id}, or "start".`);
      }
      const cls = classOf(input.class, 'D');
      const name = nameOf('name', input.name, cls);
      const line = input.line === undefined || input.line === null ? null : checkSceneLine(input.line, 'line');
      if (line !== null && cls === 'P') privatePlan = true;
      const after = at === 0 ? 'start' : ids[at - 1];
      const explicitPlanned = afterGiven !== undefined && afterGiven !== null ? after : null;
      ids.splice(at, 0, 'new:1');
      patch.create.push({ n: 1, parent: parent.id, position: at, ...(explicitPlanned ? { planned_after: explicitPlanned } : {}), name, class: cls, cut: null, made: 'empty', from: [], ...(line ? { line, line_class: cls } : {}) });
      patch.move.push(...placed(parent.id, ids).filter((m) => m.id !== 'new:1'));
      Object.assign(fields, { parent: parent.id, after, ...(explicitPlanned ? { planned_after: explicitPlanned } : {}), name, class: cls, ...(line ? { line } : {}) });
      break;
    }
    case 'planned_after': {
      const n = node('scene', input.scene);
      let pa = null;
      if (input.planned_after === 'start') pa = 'start';
      else if (input.planned_after !== undefined && input.planned_after !== null) {
        const a = node('planned_after', input.planned_after);
        if (a.id === n.id) fail('planned_after', 'a scene cannot be planned after itself.');
        if (a.parent !== n.parent) fail('planned_after', `${a.id} is not inside ${n.parent.id}: name a scene of ${n.parent.id}, or "start".`);
        pa = a.id;
      }
      patch.set.push({ id: n.id, planned_after: pa });
      if (pa !== null && n.row.position !== null) {
        const ids = n.parent.children.map((c) => c.id).filter((id) => id !== n.id);
        const idx = pa === 'start' ? 0 : ids.indexOf(pa) + 1;
        ids.splice(idx, 0, n.id);
        patch.move.push(...placed(n.parent.id, ids));
      }
      Object.assign(fields, { scene: n.id, planned_after: pa });
      break;
    }
    case 'rename': {
      const n = node('scene', input.scene);
      ending.add(n.id);
      const cls = classOf(input.class, sameClass(n));
      const name = nameOf('name', input.name, cls);
      if (name === n.row.name && cls === n.row.class) fail('name', `${n.id} is named that already.`, 409);
      // The name it had is in the patch: a change asked for on an older name no longer fits.
      patch.set.push({ id: n.id, name, class: cls, was: n.row.name });
      Object.assign(fields, { scene: n.id, name, class: cls });
      break;
    }
    case 'role': {
      const n = node('scene', input.scene);
      const role = input.role === undefined || input.role === null ? null : checkSceneRole(input.role, 'role');
      const cls = classOf(input.class, 'D');
      if (role !== null && cls === 'P') privatePlan = true;
      patch.set.push({ id: n.id, role, role_class: role === null ? null : cls, was_role: n.row.role ?? null });
      Object.assign(fields, { scene: n.id, role, class: cls });
      break;
    }
    case 'line': {
      const n = node('scene', input.scene);
      const line = input.line === undefined || input.line === null ? null : checkSceneLine(input.line, 'line');
      const cls = classOf(input.class, 'D');
      if (line !== null && cls === 'P') privatePlan = true;
      patch.set.push({ id: n.id, line, line_class: line === null ? null : cls, was_line: n.row.line ?? null });
      Object.assign(fields, { scene: n.id, line, class: cls });
      break;
    }
    case 'split': {
      const n = node('scene', input.scene);
      leaf(n, 'split');
      const at = timeIn('at_s', input.at_s, n.segs, n.id);
      ending.add(n.id);
      const names = namesFor('names', input.names, n.row.name, 2, sameClass(n));
      const [left, right] = splitAt(film.fc, n.segs, at);
      const ids = n.parent.children.map((c) => c.id);
      const i = ids.indexOf(n.id);
      ids.splice(i, 1, 'new:1', 'new:2');
      [left, right].forEach((segs, k) => patch.create.push({ n: k + 1, parent: n.parent.id, position: i + k, name: names[k], class: sameClass(n), cut: cutOf(segs), made: 'split', from: [n.id] }));
      patch.move.push(...placed(n.parent.id, ids).filter((m) => !m.id.startsWith('new:')));
      patch.end.push({ id: n.id, into: ['new:1', 'new:2'] });
      Object.assign(fields, { scene: n.id, at_s: secs(at), names });
      break;
    }
    case 'divide': {
      const n = node('scene', input.scene, { film: true });
      leaf(n, 'divide');
      if (n.depth + 1 > MAX_DEPTH) fail('scene', `${n.id} is ${MAX_DEPTH} levels down, as deep as scenes go: split it instead.`, 409);
      if (!Array.isArray(input.at_s) || input.at_s.length < 1 || input.at_s.length > MAX_SCENES - 1) fail('at_s', `at_s lists 1 to ${MAX_SCENES - 1} times into ${n.id}, in order.`);
      const times = input.at_s.map((t, i) => timeIn(`at_s[${i}]`, t, n.segs, n.id));
      times.forEach((t, i) => { if (i && t.cmp(times[i - 1]) <= 0) fail(`at_s[${i}]`, 'the times are in order, each on a later frame than the one before.'); });
      const names = namesFor('names', input.names, n.row.name, times.length + 1, sameClass(n));
      let rest = n.segs;
      let done = ZERO;
      const parts = [];
      for (const t of times) {
        const [a, b] = splitAt(film.fc, rest, t.sub(done));
        parts.push(a);
        [rest, done] = [b, t];
      }
      parts.push(rest);
      parts.forEach((segs, k) => patch.create.push({ n: k + 1, parent: n.id, position: k, name: names[k], class: sameClass(n), cut: cutOf(segs), made: 'divide', from: [] }));
      patch.set.push({ id: n.id, cut: null, ...carried(n) });
      Object.assign(fields, { scene: n.id, at_s: times.map(secs), names });
      break;
    }
    case 'merge': {
      const group = adjacent('scenes', list('scenes', input.scenes, { min: 2 }));
      const parent = group[0].parent;
      const leaves = group.every((n) => !n.children.length);
      if (!leaves && group.some((n) => !n.children.length)) fail('scenes', 'merge scenes that each play a cut, or scenes that each have scenes inside them, not both: divide or unnest first.', 409);
      if (!leaves) for (const n of group) if (n.pick) fail('scenes', `${n.id}'s pick (${n.pick.ruling}) plays in place of the scenes inside it: reverse that pick first, or merge the scenes inside it.`, 409);
      group.forEach((n) => ending.add(n.id));
      const cls = classOf(input.class, group.some((n) => n.row.class === 'P') ? 'P' : 'D');
      const name = input.name === undefined || input.name === null
        ? namesFor('name', null, group.map((n) => n.row.name).join(' and '), 1, cls, { plain: true })[0]
        : nameOf('name', input.name, cls);
      const ids = parent.children.map((c) => c.id);
      const i = ids.indexOf(group[0].id);
      ids.splice(i, group.length, 'new:1');
      patch.create.push({ n: 1, parent: parent.id, position: i, name, class: cls, cut: leaves ? cutOf(group.flatMap((n) => n.segs)) : null, made: 'merge', from: group.map((n) => n.id) });
      patch.move.push(...placed(parent.id, ids).filter((m) => m.id !== 'new:1'));
      if (!leaves) patch.move.push(...placed('new:1', group.flatMap((n) => n.children.map((c) => c.id))));
      patch.end.push(...group.map((n) => ({ id: n.id, into: ['new:1'] })));
      Object.assign(fields, { scenes: group.map((n) => n.id), name, class: cls });
      break;
    }
    case 'boundary': {
      const pair = list('scenes', input.scenes, { min: 2 });
      if (pair.length !== 2) fail('scenes', 'scenes names the two scenes the boundary is between, in film order.');
      const [a, b] = adjacent('scenes', pair, { ordered: true });
      for (const n of [a, b]) if (n.children.length) fail('scenes', `${n.id} has scenes inside it, and a boundary never moves past them: move a boundary of the scenes inside it.`, 409);
      const both = [...a.segs, ...b.segs];
      const at = timeIn('at_s', input.at_s, both, `${a.id} and ${b.id}`);
      if (at.eq(a.length)) fail('at_s', `the boundary is at ${secs(at)} s already.`, 409);
      const [left, right] = splitAt(film.fc, both, at);
      patch.set.push({ id: a.id, cut: cutOf(left), made: 'boundary', ...carried(a) }, { id: b.id, cut: cutOf(right), made: 'boundary', ...carried(b) });
      Object.assign(fields, { scenes: [a.id, b.id], at_s: secs(at) });
      break;
    }
    case 'order': {
      const n = node('scene', input.scene, { film: true });
      const now = n.children.map((c) => c.id);
      if (now.length < 2) fail('scene', `${n.id} has ${now.length} scene${now.length === 1 ? '' : 's'} inside it: nothing to order.`, 409);
      const given = list('children', input.children, { min: 2 }).map((c) => c.id);
      if (given.length !== now.length || given.some((id) => !now.includes(id))) fail('children', `children lists every scene inside ${n.id}, each once, in the new order: ${now.join(', ')}.`);
      if (given.every((id, i) => id === now[i])) fail('children', `${n.id}'s scenes are in this order already.`, 409);
      patch.move.push(...placed(n.id, given));
      Object.assign(fields, { scene: n.id, children: given });
      break;
    }
    case 'nest': {
      const group = adjacent('scenes', list('scenes', input.scenes));
      const parent = group[0].parent;
      const deepest = Math.max(...group.map(heightOf));
      if (parent.depth + 2 + deepest > MAX_DEPTH) fail('scenes', `nesting these would put scenes ${parent.depth + 2 + deepest} levels down, deeper than ${MAX_DEPTH}: unnest some first.`, 409);
      const cls = classOf(input.class, 'D');
      const name = nameOf('name', input.name, cls);
      const ids = parent.children.map((c) => c.id);
      const i = ids.indexOf(group[0].id);
      ids.splice(i, group.length, 'new:1');
      patch.create.push({ n: 1, parent: parent.id, position: i, name, class: cls, cut: null, made: 'nest', from: [] });
      patch.move.push(...placed(parent.id, ids).filter((m) => m.id !== 'new:1'), ...placed('new:1', group.map((n) => n.id)));
      Object.assign(fields, { scenes: group.map((n) => n.id), name, class: cls });
      break;
    }
    case 'unnest': {
      const n = node('scene', input.scene);
      if (!n.children.length) fail('scene', `${n.id} has no scenes inside it: nothing to unnest.`, 409);
      if (n.pick) fail('scene', `${n.id}'s pick (${n.pick.ruling}) plays in place of the scenes inside it: reverse that pick first.`, 409);
      const ids = n.parent.children.map((c) => c.id);
      const kids = n.children.map((c) => c.id);
      ids.splice(ids.indexOf(n.id), 1, ...kids);
      patch.move.push(...placed(n.parent.id, ids));
      // Its scenes came from it too: what reached it reaches them.
      patch.set.push(...n.children.map((c) => ({ id: c.id, from: [...c.row.from, n.id] })));
      patch.end.push({ id: n.id, into: kids });
      fields.scene = n.id;
      break;
    }
    case 'film': {
      if (input.parts !== undefined && input.sequences !== undefined) fail('parts', 'give parts or sequences, not both.');
      if (input.replace !== undefined && typeof input.replace !== 'boolean') fail('replace', 'replace is true or false.');
      if (!Array.isArray(input.sequences) || !input.sequences.length || input.sequences.length > MAX_SECTIONS) {
        fail('sequences', `sequences lists 1 to ${MAX_SECTIONS} Final Cut projects, by their sequence asset id, in film order: read /api/board/film?project=${project} for them.`);
      }
      const known = new Map(film.fc.projects().map((x) => [x.sequence, x]));
      const seqs = input.sequences.map((id, i) => {
        if (!isStr(id) || !known.has(id)) fail(`sequences[${i}]`, `${JSON.stringify(id)} is not a project of the newest library read of ${project}: read /api/board/film?project=${project} for them.`, 404);
        return id;
      });
      if (new Set(seqs).size !== seqs.length) fail('sequences', 'a project is listed twice.');
      const filmEvents = new Set(store.db.prepare("SELECT event FROM scene_changes WHERE project = ? AND action = 'film'").all(project).map((r) => r.event));
      const isFilmScene = (n) => n !== root && (n.row.cut?.pieces?.some((x) => x.kind === 'final-cut') || n.row.made === 'final-cut' || filmEvents.has(n.row.event));
      const fcScenes = [...nodes.values()].filter(isFilmScene);
      const ownerChosen = fcScenes.find((n) => n.row.author === 'owner')
        || (fcScenes.length && store.db.prepare("SELECT 1 FROM scene_changes WHERE project = ? AND author = 'owner' AND action = 'film' LIMIT 1").get(project));
      if (ownerChosen && input.replace !== true) {
        fail('sequences', `the film is chosen already (${fcScenes[0].id} plays a Final Cut project): change its scenes with the scene op.`, 409);
      }
      const keptKids = [];
      for (const c of root.children) {
        const sub = under(c);
        if (sub.some(isFilmScene)) {
          for (const x of sub) { ending.add(x.id); patch.end.push({ id: x.id, into: [] }); }
        } else keptKids.push(c.id);
      }
      // Each section's name: the one given, else its project's (class P), else a number.
      let names;
      if (input.names !== undefined && input.names !== null) names = namesFor('names', input.names, '', seqs.length, classOf(input.class, 'D'));
      else {
        names = seqs.map((id, i) => {
          const own = seesP ? known.get(id).name : null;
          return own ? namesFor('names', null, own, 1, 'P', { plain: true })[0] : namesFor('names', null, 'Section', 1, 'D', { plain: false, from: i + 1 })[0];
        });
      }
      seqs.forEach((sequence, k) => patch.create.push({
        n: k + 1, parent: FILM, position: k, name: names[k], class: named.find((x) => x.name === names[k])?.cls ?? 'D',
        cut: { pieces: [{ kind: 'final-cut', sequence, in: 'start', out: 'end' }] }, made: 'final-cut', from: [],
      }));
      patch.move.push(...keptKids.map((id, i) => ({ id, parent: FILM, position: seqs.length + i })));
      Object.assign(fields, { sequences: seqs, names });
      break;
    }
    case 'remove': {
      const n = node('scene', input.scene);
      if (n.length.cmp(ZERO) > 0) fail('scene', `${n.id} plays ${secs(n.length)} s: merge it with a scene beside it instead, so nothing the film plays is lost.`, 409);
      const held = holdings(store, project, under(n).map((x) => x.id));
      if (held.length) fail('scene', `${n.id} holds ${held.join(', ')}: a scene removed would leave ${held.length === 1 && held[0].startsWith('1 ') ? 'it' : 'them'} without a scene. Keep it, or rename it.`, 409);
      const ids = n.parent.children.map((c) => c.id).filter((id) => id !== n.id);
      patch.move.push(...placed(n.parent.id, ids));
      patch.end.push(...under(n).map((x) => ({ id: x.id, into: [] })));
      fields.scene = n.id;
      break;
    }
  }
  // Scenes side by side in their parent's order, as that order has them.
  function adjacent(field, group, { ordered = false } = {}) {
    const parent = group[0].parent;
    if (group.some((n) => n.parent !== parent)) fail(field, `the scenes are side by side in one scene: these are in ${[...new Set(group.map((n) => n.parent.id))].join(' and ')}.`, 409);
    const ids = parent.children.map((c) => c.id);
    const at = group.map((n) => ids.indexOf(n.id));
    const sorted = [...at].sort((x, y) => x - y);
    if (sorted.some((x, i) => i && x !== sorted[i - 1] + 1)) fail(field, `the scenes are side by side, with nothing between them: in ${parent.id} the order is ${ids.join(', ')}.`, 409);
    if (ordered && at.some((x, i) => x !== sorted[i])) fail(field, `name them in film order: ${sorted.map((x) => ids[x]).join(', ')}.`);
    return sorted.map((x) => parent.children[x]);
  }
  for (const k of Object.keys(patch)) if (!patch[k].length) delete patch[k];
  return { action, fields, patch, class: privatePlan || named.some((x) => x.cls === 'P') ? 'P' : 'D' };
}

// What scenes hold that a removal would leave without a scene: decisions and versions, the owner's
// standing notes and rulings, thread spans, scene proposals waiting on them, and lanes working there.
function holdings(store, project, ids) {
  const set = new Set(ids);
  const n = (k, one, many = `${one}s`) => (k ? [`${k} ${k === 1 ? one : many}`] : []);
  const count = (sql, ...a) => store.db.prepare(sql).all(project, ...a).filter((r) => set.has(r.scene)).length;
  const threads = store.listThreads(project).filter((t) => t.status === 'live' && t.spans.some((sp) => set.has(sp.scene))).length;
  // Notes on a scene a change ended show on the live scenes its material went to: removing all of
  // those would leave them on none.
  const liveFrom = (id, seen = new Set()) => {
    if (seen.has(id)) return [];
    seen.add(id);
    const r = store.sceneRow(project, id);
    return !r ? [] : r.ended ? (r.ended.into ?? []).flatMap((x) => liveFrom(x, seen)) : [id];
  };
  const carried = new Set([...store.scenesBefore(project, ids)].filter((id) => { const at = liveFrom(id); return at.length && at.every((x) => set.has(x)); }));
  const notes = store.db.prepare("SELECT scene FROM precedents WHERE project = ? AND status = 'standing'").all(project).filter((r) => set.has(r.scene) || carried.has(r.scene)).length;
  // Only lanes that can still work: a revoked or expired lane works nowhere.
  const now = Date.now();
  const tokened = new Set(store.tokens().filter((t) => !t.revoked && (!t.expires || now < Date.parse(t.expires))).map((t) => t.lane));
  const work = [...new Map(store.db.prepare('SELECT lane, project, scene FROM scene_work ORDER BY event').all().map((w) => [w.lane, w])).values()].filter((w) => w.project === project && set.has(w.scene) && tokened.has(w.lane)).length;
  const waiting = store.listSceneProposals(project, { status: 'open' }).filter((p) => [p.scene, ...(p.scenes ?? []), ...(p.children ?? [])].some((x) => set.has(x))).length;
  return [
    ...n(count('SELECT scene FROM decisions WHERE project = ? AND superseded_by IS NULL'), 'decision'),
    ...n(count('SELECT scene FROM branches WHERE project = ?'), 'version'),
    ...n(notes, 'standing precedent'),
    ...n(threads, 'thread span'),
    ...n(waiting, 'scene proposal'),
    ...n(work, 'lane working there', 'lanes working there'),
  ];
}

// Group Final Cut projects into ordered parts (scenes) and their versions (branches), with
// optional scene roles. Used by both owner op `film` (with `parts`) and agent tool `film_parts`.
export function planFilmParts(store, project, input, { owner = true } = {}) {
  checkProjectId(project, 'project');
  store.needProject(project);
  if (!input || typeof input !== 'object' || Array.isArray(input)) fail('parts', 'parts is a list of 1 to 50 part objects.');
  if (input.parts !== undefined && input.sequences !== undefined) fail('parts', 'give parts or sequences, not both.');
  if (input.replace !== undefined && typeof input.replace !== 'boolean') fail('replace', 'replace is true or false.');
  if (!Array.isArray(input.parts) || !input.parts.length || input.parts.length > MAX_SECTIONS) {
    fail('parts', `parts lists 1 to ${MAX_SECTIONS} parts in film order, each with current (a sequence asset id) and optional name, role and versions.`);
  }
  const film = filmOf(store, project);
  const { root, nodes } = film;
  const known = new Map(film.fc.projects().map((x) => [x.sequence, x]));
  const filmEvents = new Set(store.db.prepare("SELECT event FROM scene_changes WHERE project = ? AND action = 'film'").all(project).map((r) => r.event));
  const isFilmScene = (n) => n !== root && (n.row.cut?.pieces?.some((x) => x.kind === 'final-cut') || n.row.made === 'final-cut' || filmEvents.has(n.row.event));
  const fcScenes = [...nodes.values()].filter(isFilmScene);
  const ending = new Set();
  const patch = { create: [], move: [], set: [], end: [] };
  const keptKids = [];
  for (const c of root.children) {
    const sub = under(c);
    if (sub.some(isFilmScene)) {
      for (const x of sub) { ending.add(x.id); patch.end.push({ id: x.id, into: [] }); }
    } else keptKids.push(c.id);
  }
  if (!owner) {
    if (ownerSceneLock(store.db, project, [...ending])) {
      fail('project', 'the owner has already arranged or ruled on scenes in this project: propose scene changes or versions instead.', 409);
    }
    if (fcScenes.length && input.replace !== true) {
      fail('parts', `the film parts are already grouped (${fcScenes[0].id} plays a Final Cut project): pass replace: true to regroup them, or propose scene changes.`, 409);
    }
  } else {
    const ownerChosen = fcScenes.find((n) => n.row.author === 'owner')
      || (fcScenes.length && store.db.prepare("SELECT 1 FROM scene_changes WHERE project = ? AND author = 'owner' AND action = 'film' LIMIT 1").get(project));
    if (ownerChosen && input.replace !== true) {
      fail('parts', `the film is chosen already (${fcScenes[0].id} plays a Final Cut project): change its scenes with the scene op, or pass replace: true.`, 409);
    }
  }

  const seesP = owner ? true : store.seesPrivateNames(project);
  const taken = (key) => [...nodes.values()].find((n) => n !== root && !ending.has(n.id) && (seesP || n.row.class !== 'P') && sceneKey(n.row.name) === key);
  const named = [];
  function badName(field, name) {
    const key = sceneKey(name);
    if (!key) return `${field} has no letters or digits to name a scene by.`;
    if (key === FILM || key === 'whole-film') return `"${name}" names the film itself: give the scene another name.`;
    if (SCENE_ID.test(key)) return `"${name}" reads as a scene's id: give the scene a name with words, so it is found by its name.`;
    return null;
  }
  function classOf(v, dflt, field = 'class') {
    if (v === undefined || v === null) return dflt;
    if (v !== 'D' && v !== 'P') fail(field, `${field} is "D", or "P" for a name that stays with the owner.`);
    return v;
  }
  function nameOf(field, v, cls) {
    if (!isStr(v) || v.length > NAME_MAX) fail(field, `${field} is a name of up to ${NAME_MAX} characters.`);
    const name = cleanName(v);
    const key = sceneKey(name);
    const bad = badName(field, name);
    if (bad) fail(field, bad);
    const other = taken(key);
    if (other) fail(field, `${other.id} is named ${key} already: give another name, or rename ${other.id} first.`, 409);
    if (named.some((x) => sceneKey(x.name) === key)) fail(field, `two scenes of this change would be named ${key}: give each its own name.`);
    named.push({ name, cls });
    return { name, cls };
  }
  function autoName(field, base, cls, { plain = false, from = 1 } = {}) {
    const free = (name) => !badName(field, name) && !taken(sceneKey(name)) && !named.some((x) => sceneKey(x.name) === sceneKey(name));
    for (const stem of [...new Set([cleanName(base, NAME_MAX - 8), 'Scene'])].filter(Boolean)) {
      if (plain && free(stem)) return nameOf(field, stem, cls);
      for (let i = plain ? 2 : from; i < from + 1000; i++) if (free(`${stem} ${i}`)) return nameOf(field, `${stem} ${i}`, cls);
    }
    fail(field, 'no free names are left for this part: give name yourself.', 409);
  }

  const seenCurrent = new Set();
  const branches = [];
  const roles = [];
  const lines = [];
  const partsSummary = [];
  let privatePlan = false;

  input.parts.forEach((part, i) => {
    const f = `parts[${i}]`;
    if (!part || typeof part !== 'object' || Array.isArray(part)) fail(f, `${f} is an object with current (a sequence asset id or null) and optional name, role, line and versions.`);
    if (!owner) {
      const bad = unknownFields(part, ['name', 'role', 'line', 'current', 'versions', 'planned_after', 'class'], { prefix: f, what: 'a film part' });
      if (bad.length) throw new Refusal(bad);
    }
    const current = part.current;
    if (current !== null) {
      if (!isStr(current) || !known.has(current)) {
        fail(`${f}.current`, `${JSON.stringify(current)} is not a project of the newest library read of ${project}: read /api/board/film?project=${project} for them.`, 404);
      }
      if (seenCurrent.has(current)) fail(`${f}.current`, `sequence ${current} is listed as current for two parts.`);
      seenCurrent.add(current);
    }

    const partCls = classOf(part.class, 'D', `${f}.class`);
    let chosenName;
    if (part.name !== undefined && part.name !== null) chosenName = nameOf(`${f}.name`, part.name, partCls);
    else if (current === null) {
      fail(`${f}.name`, `add ${f}.name: a part with current: null needs a name.`);
    } else {
      const own = seesP ? known.get(current).name : null;
      chosenName = own ? autoName(`${f}.name`, own, 'P', { plain: true }) : autoName(`${f}.name`, 'Section', 'D', { plain: false, from: i + 1 });
    }
    let role = null;
    const roleCls = part.class === 'P' ? 'P' : 'D';
    if (part.role !== undefined && part.role !== null) {
      role = checkSceneRole(part.role, `${f}.role`);
      if (owner && roleCls === 'P') privatePlan = true;
    }
    let line = null;
    const lineCls = part.class === 'P' ? 'P' : 'D';
    if (part.line !== undefined && part.line !== null) {
      line = checkSceneLine(part.line, `${f}.line`);
      if (owner && lineCls === 'P') privatePlan = true;
    }

    let rawVersions = [];
    if (part.versions !== undefined && part.versions !== null) {
      if (!Array.isArray(part.versions) || part.versions.length > MAX_SECTIONS) {
        fail(`${f}.versions`, `${f}.versions lists up to ${MAX_SECTIONS} versions (sequence asset ids or {sequence?, label, direction, why, state, built_s, row, held}).`);
      }
      rawVersions = part.versions;
    }
    const seenSeq = new Set();
    const normVersions = rawVersions.map((entry, j) => {
      const vf = `${f}.versions[${j}]`;
      const v = isStr(entry) ? { sequence: entry } : entry;
      if (!v || typeof v !== 'object' || Array.isArray(v)) fail(vf, `${vf} is a sequence asset id or an object {sequence?, label?, direction?, why?, state?, built_s?, row?, held?}.`);
      if (!owner && !isStr(entry)) {
        const bad = unknownFields(v, ['sequence', 'label', 'direction', 'why', 'rationale', 'state', 'built_s', 'row', 'held', 'held_options', 'duration_s', 'planned_s', 'class'], { prefix: vf, what: 'a part version' });
        if (bad.length) throw new Refusal(bad);
      }
      const hasSeq = v.sequence !== undefined && v.sequence !== null;
      if (hasSeq) {
        if (!isStr(v.sequence) || !known.has(v.sequence)) {
          fail(`${vf}.sequence`, `${JSON.stringify(v.sequence)} is not a project of the newest library read of ${project}: read /api/board/film?project=${project} for them.`, 404);
        }
        if (seenSeq.has(v.sequence)) fail(`${vf}.sequence`, `sequence ${v.sequence} is listed twice in ${f}.versions.`);
        seenSeq.add(v.sequence);
      } else {
        if (v.state !== 'not built') {
          fail(`${vf}.sequence`, `${vf}.sequence is required unless state is "not built".`);
        }
        if (!isStr(v.label) || !v.label.trim() || v.label.length > 300) {
          fail(`${vf}.label`, `${vf}.label is required (1 to 300 characters) for a not built version.`);
        }
      }
      return { v, vf, hasSeq };
    });
    if (current !== null && !seenSeq.has(current)) normVersions.push({ v: { sequence: current }, vf: `${f}.current`, hasSeq: true });

    normVersions.forEach(({ v, vf, hasSeq }, k) => {
      const askedCls = classOf(v.class, 'D', `${vf}.class`);
      let label;
      let vCls;
      if (v.label !== undefined && v.label !== null) {
        if (!isStr(v.label) || !v.label.trim() || v.label.length > 300) fail(`${vf}.label`, `${vf}.label is text of 1 to 300 characters.`);
        label = v.label.trim();
        vCls = askedCls;
      } else {
        const own = seesP ? known.get(v.sequence).name : null;
        if (own) { label = own; vCls = 'P'; }
        else { label = `Version ${k + 1}`; vCls = askedCls; }
      }
      let direction;
      if (v.direction !== undefined && v.direction !== null) direction = checkDirection(v.direction, `${vf}.direction`);
      let why;
      if (v.why !== undefined && v.why !== null) {
        if (!isStr(v.why) || v.why.length > 8000) fail(`${vf}.why`, `${vf}.why is text of up to 8000 characters.`);
        if (v.why) why = v.why;
      }
      let rationale;
      if (v.rationale !== undefined && v.rationale !== null) {
        if (!isStr(v.rationale) || v.rationale.length > 8000) fail(`${vf}.rationale`, `${vf}.rationale is text of up to 8000 characters.`);
        if (v.rationale) rationale = v.rationale;
      }
      const vState = checkVersionState(v, vf, { branchExists: (id) => !!store.db.prepare('SELECT 1 FROM branches WHERE id = ? AND project = ?').get(id, project) });
      let plannedS;
      if (v.planned_s !== undefined && v.planned_s !== null) plannedS = checkDurationSeconds(v.planned_s, `${vf}.planned_s`);
      let explicitDur;
      if (v.duration_s !== undefined && v.duration_s !== null) explicitDur = checkDurationSeconds(v.duration_s, `${vf}.duration_s`);
      const effectiveRationale = rationale ?? why;
      if (hasSeq) {
        const len = known.get(v.sequence).length;
        const hasLen = len.cmp(ZERO) > 0;
        const ranges = hasLen
          ? [{ uri: rangeUri(v.sequence, '0', len.toString()), asset: v.sequence, in: '0', out: len.toString() }]
          : [{ uri: `cut0://asset/${v.sequence}`, asset: v.sequence, in: null, out: null }];
        const about = hasLen ? { asset: v.sequence, in: '0', out: len.toString() } : { asset: v.sequence };
        branches.push({
          partIndex: i,
          class: vCls,
          about,
          payload: {
            label, parent: null,
            ...(direction ? { direction } : {}),
            ...(effectiveRationale ? { rationale: effectiveRationale } : {}),
            ...(why ? { why } : {}),
            ...vState,
            ...(plannedS !== undefined ? { planned_s: plannedS } : {}),
            ranges, duration_s: round6(len.toNumber()),
            sequence: v.sequence, current: Boolean(current && v.sequence === current),
          },
        });
      } else {
        const dur = explicitDur ?? plannedS ?? null;
        branches.push({
          partIndex: i,
          class: vCls,
          about: null,
          payload: {
            label, parent: null,
            ...(direction ? { direction } : {}),
            ...(effectiveRationale ? { rationale: effectiveRationale } : {}),
            ...(why ? { why } : {}),
            ...vState,
            ...(plannedS !== undefined ? { planned_s: plannedS } : {}),
            ranges: [], duration_s: dur,
            sequence: null, current: false,
          },
        });
      }
    });

    patch.create.push({
      n: i + 1, parent: FILM, position: i, name: chosenName.name, class: chosenName.cls,
      cut: current !== null ? { pieces: [{ kind: 'final-cut', sequence: current, in: 'start', out: 'end' }] } : null,
      made: current !== null ? 'final-cut' : 'empty', from: [],
      ...(owner && role ? { role, role_class: roleCls } : {}),
      ...(owner && line ? { line, line_class: lineCls } : {}),
    });
    if (!owner && role) roles.push({ partIndex: i, text: role, class: roleCls });
    if (!owner && line) lines.push({ partIndex: i, text: line, class: lineCls });
    partsSummary.push({
      name: chosenName.name, current, ...(role ? { role } : {}), ...(line ? { line } : {}),
      versions: normVersions.map(({ v }) => v.sequence ?? v.label),
    });
  });

  // Validate optional planned_after on parts[] entries (e.g. "start", another part name/key, or a kept scene).
  const createdByKey = new Map(partsSummary.map((pt, idx) => [sceneKey(pt.name), `new:${idx + 1}`]));
  const keptNodes = new Map(keptKids.map((id) => [id, nodes.get(id)]));
  input.parts.forEach((part, i) => {
    if (part.planned_after === undefined || part.planned_after === null) return;
    const f = `parts[${i}].planned_after`;
    if (part.planned_after === 'start') {
      patch.create[i].planned_after = 'start';
      return;
    }
    if (!isStr(part.planned_after) || !part.planned_after.trim()) fail(f, `${f} is "start", a part name, or a scene id.`);
    const raw = part.planned_after.trim();
    const k = sceneKey(raw);
    let target = createdByKey.get(k) ?? null;
    if (!target && keptNodes.has(raw)) target = raw;
    if (!target) {
      const keptHit = [...keptNodes.values()].find((n) => n && (seesP || n.row.class !== 'P') && sceneKey(n.row.name) === k);
      if (keptHit) target = keptHit.id;
    }
    if (!target) fail(f, `${JSON.stringify(part.planned_after)} is not a part of this film or "start".`, 404);
    if (target === `new:${i + 1}`) fail(f, 'a part cannot be planned after itself.');
    patch.create[i].planned_after = target;
  });

  const priorRoutes = [];
  if (input.prior_routes !== undefined && input.prior_routes !== null) {
    if (!Array.isArray(input.prior_routes) || input.prior_routes.length < 1 || input.prior_routes.length > 20) {
      fail('prior_routes', 'prior_routes lists 1 to 20 prior route objects.');
    }
    const partByKey = new Map(partsSummary.map((pt, idx) => [sceneKey(pt.name), idx]));
    const partLookup = (v) => {
      if (!isStr(v)) return null;
      const k = sceneKey(v);
      return partByKey.has(k) ? { partIndex: partByKey.get(k) } : null;
    };
    input.prior_routes.forEach((entry, idx) => {
      try {
        const raw = entry && typeof entry === 'object' && !Array.isArray(entry) && entry.action === undefined
          ? { action: 'add', ...entry }
          : entry;
        priorRoutes.push(priorRouteChange(store, OWNER, project, raw, { partLookup, ending, actions: ['add'], strict: !owner }));
      } catch (e) {
        if (e instanceof Refusal) {
          e.problems = e.problems.map((p) => ({ ...p, field: `prior_routes[${idx}].${p.field}` }));
        }
        throw e;
      }
    });
  }

  patch.move.push(...keptKids.map((id, i) => ({ id, parent: FILM, position: input.parts.length + i })));
  for (const k of Object.keys(patch)) if (!patch[k].length) delete patch[k];
  return {
    action: 'film',
    fields: { parts: partsSummary },
    patch,
    class: privatePlan || named.some((x) => x.cls === 'P') ? 'P' : 'D',
    branches,
    roles,
    lines,
    prior_routes: priorRoutes,
  };
}

const PATCH_OPS = ['upsert_part', 'add_version', 'set_current', 'reorder_parts'];
const VERSION_FIELDS = ['sequence', 'label', 'direction', 'why', 'rationale', 'state', 'built_s', 'row', 'held', 'held_options', 'duration_s', 'planned_s', 'class'];

// Incrementally patch film parts (scenes) and their version branches without wiping untouched
// parts. Supports upsert_part, add_version, set_current and reorder_parts. Used by both owner
// op `film` (with `patch`) and agent tool `film_parts` (with `patch`).
export function planFilmPatch(store, project, input, { owner = true } = {}) {
  checkProjectId(project, 'project');
  store.needProject(project);
  if (!input || typeof input !== 'object' || Array.isArray(input)) fail('patch', 'patch is a list of 1 to 50 patch operations.');
  if (input.parts !== undefined) fail('patch', 'give patch or parts, not both.');
  if (input.sequences !== undefined) fail('patch', 'give patch or sequences, not both.');
  if (input.replace !== undefined) fail('replace', 'replace applies to parts or sequences, not patch.');
  if (input.prior_routes !== undefined) fail('prior_routes', 'prior_routes applies to parts, not patch.');
  if (input.names !== undefined) fail('names', 'names applies to sequences, not patch.');
  const topBad = unknownFields(input, owner ? ['project', 'patch'] : ['project', 'patch', 'lane'], { what: owner ? 'film patch' : 'film_parts' });
  if (topBad.length) throw new Refusal(topBad);
  if (!Array.isArray(input.patch) || !input.patch.length || input.patch.length > MAX_SECTIONS) {
    fail('patch', `patch lists 1 to ${MAX_SECTIONS} operations (${PATCH_OPS.join(', ')}).`);
  }
  // Check top-level shape and unknown fields on every patch op before scene resolution and lock checks.
  for (let i = 0; i < input.patch.length; i++) {
    const entry = input.patch[i];
    const pf = `patch[${i}]`;
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      fail(pf, `${pf} is an object with op (${PATCH_OPS.join(', ')}).`);
    }
    if (!PATCH_OPS.includes(entry.op)) {
      fail(`${pf}.op`, `${pf}.op is one of ${PATCH_OPS.join(', ')}.`);
    }
    const allowed = entry.op === 'upsert_part'
      ? ['op', 'scene', 'name', 'role', 'line', 'current', 'versions', 'planned_after', 'class']
      : entry.op === 'add_version'
        ? ['op', 'scene', 'current', ...VERSION_FIELDS]
        : entry.op === 'set_current'
          ? ['op', 'scene', 'branch', 'sequence']
          : ['op', 'order'];
    const bad = unknownFields(entry, allowed, { prefix: pf, what: entry.op });
    if (bad.length) throw new Refusal(bad);
    if (entry.op === 'upsert_part' && Array.isArray(entry.versions)) {
      entry.versions.forEach((raw, j) => {
        if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
          const vBad = unknownFields(raw, VERSION_FIELDS, { prefix: `${pf}.versions[${j}]`, what: 'a part version' });
          if (vBad.length) throw new Refusal(vBad);
        }
      });
    }
  }
  if (!owner && ownerSceneLock(store.db, project)) {
    fail('project', 'the owner has already arranged or ruled on scenes in this project: propose scene changes or versions instead.', 409);
  }

  const film = filmOf(store, project);
  const { root, nodes } = film;
  const known = new Map(film.fc.projects().map((x) => [x.sequence, x]));
  const seesP = owner ? true : store.seesPrivateNames(project);

  const existingBranches = store.listBranches({ project });
  const branchesById = new Map(existingBranches.map((b) => [b.id, b]));
  const branchesByScene = new Map();
  for (const b of existingBranches) {
    const list = branchesByScene.get(b.scene) ?? [];
    list.push({ id: b.id, newIdx: null, sequence: b.sequence ?? null, label: b.label, cls: b.class, current: b.current === true });
    branchesByScene.set(b.scene, list);
  }

  const topOrder = root.children.map((c) => c.id);
  const working = new Map();
  for (const n of nodes.values()) {
    if (n === root) continue;
    const cut = n.row.cut;
    const fcPiece = cut?.pieces?.length === 1 && cut.pieces[0].kind === 'final-cut' ? cut.pieces[0] : null;
    const currentSeq = fcPiece && fcPiece.in === 'start' && fcPiece.out === 'end' ? fcPiece.sequence : null;
    working.set(n.id, {
      id: n.id, isNew: false, newN: null, parent: n.row.parent,
      name: n.row.name, key: sceneKey(n.row.name), cls: n.row.class,
      hasChildren: n.children.length > 0, cut, made: n.row.made,
      currentSeq, hadPosition: n.row.position !== null,
    });
  }

  const creates = [];
  const sets = new Map();
  const touched = new Set();
  const currentOverrides = new Map();
  const newBranches = [];
  const roles = [];
  const lines = [];
  const summary = [];
  let orderChanged = false;
  let privatePlan = false;

  const setFor = (target) => {
    if (target.isNew) return creates[target.newN - 1];
    if (!sets.has(target.id)) sets.set(target.id, { id: target.id });
    return sets.get(target.id);
  };
  function badName(field, name) {
    const key = sceneKey(name);
    if (!key) return `${field} has no letters or digits to name a scene by.`;
    if (key === FILM || key === 'whole-film') return `"${name}" names the film itself: give the scene another name.`;
    if (SCENE_ID.test(key)) return `"${name}" reads as a scene's id: give the scene a name with words, so it is found by its name.`;
    return null;
  }
  function classOf(v, dflt, field = 'class') {
    if (v === undefined || v === null) return dflt;
    if (v !== 'D' && v !== 'P') fail(field, `${field} is "D", or "P" for a name that stays with the owner.`);
    return v;
  }
  function checkName(field, v, cls, excludeId = null) {
    if (!isStr(v) || v.length > NAME_MAX) fail(field, `${field} is a name of up to ${NAME_MAX} characters.`);
    const name = cleanName(v);
    const key = sceneKey(name);
    const bad = badName(field, name);
    if (bad) fail(field, bad);
    const clash = [...working.values()].find((w) => w.id !== excludeId && (seesP || w.cls !== 'P') && w.key === key);
    if (clash) fail(field, `${clash.id} is named ${key} already: give another name, or rename ${clash.id} first.`, 409);
    if (cls === 'P') privatePlan = true;
    return { name, key, cls };
  }
  function autoName(field, base, cls, { plain = false, from = 1 } = {}) {
    const taken = (key) => [...working.values()].some((w) => (seesP || w.cls !== 'P') && w.key === key);
    const free = (name) => !badName(field, name) && !taken(sceneKey(name));
    for (const stem of [...new Set([cleanName(base, NAME_MAX - 8), 'Scene'])].filter(Boolean)) {
      if (plain && free(stem)) return checkName(field, stem, cls);
      for (let i = plain ? 2 : from; i < from + 1000; i++) if (free(`${stem} ${i}`)) return checkName(field, `${stem} ${i}`, cls);
    }
    fail(field, 'no free names are left for this part: give name yourself.', 409);
  }
  function resolveScene(v, field) {
    if (!isStr(v) || v.length > NAME_MAX) fail(field, `${field} is a scene's id ("sc12") or key.`);
    const s = v.trim();
    const k = sceneKey(s);
    if (!k) fail(field, `${field} has no letters or digits to name a scene by.`);
    if (s === FILM || k === FILM || k === 'whole-film') fail(field, 'the film itself cannot be changed this way: name a scene inside it.');
    if (SCENE_ID.test(s)) {
      if (working.has(s)) return working.get(s);
      store.sceneFor(project, s, field);
      fail(field, `no scene ${s} in project ${project}.`, 404);
    }
    const hits = [...working.values()].filter((w) => (seesP || w.cls !== 'P') && w.key === k);
    if (hits.length > 1) fail(field, `${hits.length} scenes are named ${k}: name one by its id (${hits.map((h) => h.id).join(', ')}).`, 409);
    if (hits.length === 1) return hits[0];
    fail(field, `no scene named ${JSON.stringify(v)} in project ${project}.`, 404);
  }
  function findByName(v, field) {
    const k = sceneKey(v);
    if (!k) return null;
    const hits = [...working.values()].filter((w) => (seesP || w.cls !== 'P') && w.key === k);
    if (hits.length > 1) fail(field, `${hits.length} scenes are named ${k}: name one by its id (${hits.map((h) => h.id).join(', ')}).`, 409);
    return hits[0] ?? null;
  }
  function checkSeq(seq, field) {
    if (!isStr(seq) || !known.has(seq)) {
      fail(field, `${JSON.stringify(seq)} is not a project of the newest library read of ${project}: read /api/board/film?project=${project} for them.`, 404);
    }
    return seq;
  }
  function addVersionBranch(target, v, vf) {
    const hasSeq = v.sequence !== undefined && v.sequence !== null;
    if (hasSeq) {
      checkSeq(v.sequence, `${vf}.sequence`);
    } else {
      if (v.state !== 'not built') fail(`${vf}.sequence`, `${vf}.sequence is required unless state is "not built".`);
      if (!isStr(v.label) || !v.label.trim() || v.label.length > 300) {
        fail(`${vf}.label`, `${vf}.label is required (1 to 300 characters) for a not built version.`);
      }
    }
    const list = branchesByScene.get(target.id) ?? [];
    let label;
    let vCls;
    if (v.label !== undefined && v.label !== null) {
      if (!isStr(v.label) || !v.label.trim() || v.label.length > 300) fail(`${vf}.label`, `${vf}.label is text of 1 to 300 characters.`);
      label = v.label.trim();
      vCls = classOf(v.class, 'D', `${vf}.class`);
    } else {
      const own = seesP ? known.get(v.sequence).name : null;
      if (own) { label = own; vCls = 'P'; }
      else { label = `Version ${list.length + 1}`; vCls = classOf(v.class, 'D', `${vf}.class`); }
    }
    let direction;
    if (v.direction !== undefined && v.direction !== null) direction = checkDirection(v.direction, `${vf}.direction`);
    let why;
    if (v.why !== undefined && v.why !== null) {
      if (!isStr(v.why) || v.why.length > 8000) fail(`${vf}.why`, `${vf}.why is text of up to 8000 characters.`);
      if (v.why) why = v.why;
    }
    let rationale;
    if (v.rationale !== undefined && v.rationale !== null) {
      if (!isStr(v.rationale) || v.rationale.length > 8000) fail(`${vf}.rationale`, `${vf}.rationale is text of up to 8000 characters.`);
      if (v.rationale) rationale = v.rationale;
    }
    const vState = checkVersionState(v, vf, { branchExists: (id) => branchesById.has(id) });
    let plannedS;
    if (v.planned_s !== undefined && v.planned_s !== null) plannedS = checkDurationSeconds(v.planned_s, `${vf}.planned_s`);
    let explicitDur;
    if (v.duration_s !== undefined && v.duration_s !== null) explicitDur = checkDurationSeconds(v.duration_s, `${vf}.duration_s`);
    const effectiveRationale = rationale ?? why;
    const loc = target.isNew ? { newN: target.newN } : { scene: target.id };
    let branchEntry;
    if (hasSeq) {
      const len = known.get(v.sequence).length;
      const hasLen = len.cmp(ZERO) > 0;
      const ranges = hasLen
        ? [{ uri: rangeUri(v.sequence, '0', len.toString()), asset: v.sequence, in: '0', out: len.toString() }]
        : [{ uri: `cut0://asset/${v.sequence}`, asset: v.sequence, in: null, out: null }];
      const about = hasLen ? { asset: v.sequence, in: '0', out: len.toString() } : { asset: v.sequence };
      branchEntry = {
        ...loc,
        class: vCls,
        about,
        payload: {
          label, parent: null,
          ...(direction ? { direction } : {}),
          ...(effectiveRationale ? { rationale: effectiveRationale } : {}),
          ...(why ? { why } : {}),
          ...vState,
          ...(plannedS !== undefined ? { planned_s: plannedS } : {}),
          ranges, duration_s: round6(len.toNumber()),
          sequence: v.sequence, current: false,
        },
      };
    } else {
      branchEntry = {
        ...loc,
        class: vCls,
        about: null,
        payload: {
          label, parent: null,
          ...(direction ? { direction } : {}),
          ...(effectiveRationale ? { rationale: effectiveRationale } : {}),
          ...(why ? { why } : {}),
          ...vState,
          ...(plannedS !== undefined ? { planned_s: plannedS } : {}),
          ranges: [], duration_s: explicitDur ?? plannedS ?? null,
          sequence: null, current: false,
        },
      };
    }
    const newIdx = newBranches.length;
    newBranches.push(branchEntry);
    list.push({ id: null, newIdx, sequence: hasSeq ? v.sequence : null, label, cls: vCls, current: false });
    branchesByScene.set(target.id, list);
    return newIdx;
  }

  input.patch.forEach((entry, i) => {
    const pf = `patch[${i}]`;
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      fail(pf, `${pf} is an object with op (${PATCH_OPS.join(', ')}).`);
    }
    if (!PATCH_OPS.includes(entry.op)) {
      fail(`${pf}.op`, `${pf}.op is one of ${PATCH_OPS.join(', ')}.`);
    }
    switch (entry.op) {
      case 'upsert_part': {
        const bad = unknownFields(entry, ['op', 'scene', 'name', 'role', 'line', 'current', 'versions', 'planned_after', 'class'], { prefix: pf, what: 'upsert_part' });
        if (bad.length) throw new Refusal(bad);
        let target = null;
        if (entry.scene !== undefined && entry.scene !== null) target = resolveScene(entry.scene, `${pf}.scene`);
        else if (isStr(entry.name)) target = findByName(entry.name, `${pf}.name`);

        const partCls = classOf(entry.class, target ? target.cls : 'D', `${pf}.class`);
        const hasCurrent = entry.current !== undefined;
        if (hasCurrent && entry.current !== null) checkSeq(entry.current, `${pf}.current`);

        let roleVal;
        const roleCls = entry.class === 'P' ? 'P' : 'D';
        if (entry.role !== undefined) {
          if (entry.role === null) {
            if (!owner) fail(`${pf}.role`, 'role is 1 to 3 words; only the owner clears a scene role.');
            roleVal = null;
          } else {
            roleVal = checkSceneRole(entry.role, `${pf}.role`);
            if (owner && roleCls === 'P') privatePlan = true;
          }
        }
        let lineVal;
        const lineCls = entry.class === 'P' ? 'P' : 'D';
        if (entry.line !== undefined) {
          if (entry.line === null) {
            if (!owner) fail(`${pf}.line`, 'line is 1 to 300 characters; only the owner clears a scene line.');
            lineVal = null;
          } else {
            lineVal = checkSceneLine(entry.line, `${pf}.line`);
            if (owner && lineCls === 'P') privatePlan = true;
          }
        }
        let rawVersions = [];
        if (entry.versions !== undefined && entry.versions !== null) {
          if (!Array.isArray(entry.versions) || entry.versions.length > MAX_SECTIONS) {
            fail(`${pf}.versions`, `${pf}.versions lists up to ${MAX_SECTIONS} versions.`);
          }
          rawVersions = entry.versions;
        }
        const seenSeq = new Set();
        const normVersions = rawVersions.map((raw, j) => {
          const vf = `${pf}.versions[${j}]`;
          const v = isStr(raw) ? { sequence: raw } : raw;
          if (!v || typeof v !== 'object' || Array.isArray(v)) fail(vf, `${vf} is a sequence asset id or a version object.`);
          if (!isStr(raw)) {
            const vBad = unknownFields(v, VERSION_FIELDS, { prefix: vf, what: 'a part version' });
            if (vBad.length) throw new Refusal(vBad);
          }
          if (v.sequence !== undefined && v.sequence !== null) {
            checkSeq(v.sequence, `${vf}.sequence`);
            if (seenSeq.has(v.sequence)) fail(`${vf}.sequence`, `sequence ${v.sequence} is listed twice in ${pf}.versions.`);
            seenSeq.add(v.sequence);
          }
          return { v, vf };
        });

        if (target) {
          if (entry.name === undefined && entry.role === undefined && entry.line === undefined && entry.current === undefined && entry.versions === undefined && entry.planned_after === undefined) {
            fail(pf, 'upsert_part on an existing scene needs at least one of name, role, line, current, versions or planned_after.');
          }
          if (!target.isNew) touched.add(target.id);
          if (target.hasChildren && hasCurrent) {
            fail(`${pf}.scene`, `${target.id} has scenes inside it: unnest or change its child scenes instead.`, 409);
          }
          const rec = setFor(target);
          if (entry.planned_after !== undefined) {
            if (entry.planned_after === null) {
              rec.planned_after = null;
            } else if (entry.planned_after === 'start') {
              if (target.parent !== FILM) fail(`${pf}.planned_after`, `${target.id} is not a top-level part of the film.`);
              rec.planned_after = 'start';
              const curIdx = topOrder.indexOf(target.id);
              if (curIdx > 0) {
                topOrder.splice(curIdx, 1);
                topOrder.unshift(target.id);
                orderChanged = true;
              }
            } else {
              const afterW = resolveScene(entry.planned_after, `${pf}.planned_after`);
              if (afterW.id === target.id) fail(`${pf}.planned_after`, 'a scene cannot be planned after itself.');
              if (target.parent !== FILM || afterW.parent !== FILM) fail(`${pf}.planned_after`, `${afterW.id} is not a top-level part of the film.`);
              rec.planned_after = afterW.id;
              const curIdx = topOrder.indexOf(target.id);
              if (curIdx >= 0) topOrder.splice(curIdx, 1);
              const afterIdx = topOrder.indexOf(afterW.id);
              topOrder.splice(afterIdx + 1, 0, target.id);
              orderChanged = true;
            }
          }
          if (entry.name !== undefined && entry.name !== null) {
            const chosen = checkName(`${pf}.name`, entry.name, partCls, target.id);
            target.name = chosen.name;
            target.key = chosen.key;
            target.cls = chosen.cls;
            rec.name = chosen.name;
            rec.class = chosen.cls;
          }
          if (roleVal !== undefined) {
            if (owner) { rec.role = roleVal; rec.role_class = roleVal === null ? null : roleCls; }
            else roles.push({ ...(target.isNew ? { newN: target.newN } : { scene: target.id }), text: roleVal, class: roleCls });
          }
          if (lineVal !== undefined) {
            if (owner) { rec.line = lineVal; rec.line_class = lineVal === null ? null : lineCls; }
            else lines.push({ ...(target.isNew ? { newN: target.newN } : { scene: target.id }), text: lineVal, class: lineCls });
          }
          const addedBySeq = new Map();
          for (const { v, vf } of normVersions) {
            const idx = addVersionBranch(target, v, vf);
            if (v.sequence) addedBySeq.set(v.sequence, idx);
          }
          if (hasCurrent) {
            if (entry.current === null) {
              target.cut = null;
              target.made = 'empty';
              target.currentSeq = null;
              rec.cut = null;
              rec.made = 'empty';
              currentOverrides.set(target.id, { branch: null, newBranchIdx: null });
            } else {
              const cut = { pieces: [{ kind: 'final-cut', sequence: entry.current, in: 'start', out: 'end' }] };
              target.cut = cut;
              target.made = 'final-cut';
              target.currentSeq = entry.current;
              rec.cut = cut;
              rec.made = 'final-cut';
              if (addedBySeq.has(entry.current)) {
                currentOverrides.set(target.id, { branch: null, newBranchIdx: addedBySeq.get(entry.current) });
              } else {
                const match = [...(branchesByScene.get(target.id) ?? [])].reverse().find((b) => b.sequence === entry.current);
                if (match && match.id) currentOverrides.set(target.id, { branch: match.id, newBranchIdx: null });
                else if (match && match.newIdx !== null) currentOverrides.set(target.id, { branch: null, newBranchIdx: match.newIdx });
                else {
                  const idx = addVersionBranch(target, { sequence: entry.current }, `${pf}.current`);
                  currentOverrides.set(target.id, { branch: null, newBranchIdx: idx });
                }
              }
            }
          }
          const summaryName = target.cls === 'P' && !seesP ? null : target.name;
          if (target.cls === 'P' && summaryName !== null) privatePlan = true;
          summary.push({ op: 'upsert_part', scene: target.id, ...(summaryName !== null ? { name: summaryName } : {}), current: target.currentSeq });
        } else {
          const current = hasCurrent ? entry.current : null;
          let chosen;
          if (entry.name !== undefined && entry.name !== null) chosen = checkName(`${pf}.name`, entry.name, partCls);
          else if (current === null) fail(`${pf}.name`, `add ${pf}.name: a part with current: null needs a name.`);
          else {
            const own = seesP ? known.get(current).name : null;
            chosen = own ? autoName(`${pf}.name`, own, 'P', { plain: true }) : autoName(`${pf}.name`, 'Section', 'D', { plain: false, from: topOrder.length + 1 });
          }
          let plannedAfterVal = null;
          let insertIdx = topOrder.length;
          if (entry.planned_after !== undefined && entry.planned_after !== null) {
            if (entry.planned_after === 'start') {
              plannedAfterVal = 'start';
              insertIdx = 0;
            } else {
              const afterW = resolveScene(entry.planned_after, `${pf}.planned_after`);
              if (afterW.parent !== FILM) fail(`${pf}.planned_after`, `${afterW.id} is not a top-level part of the film.`);
              plannedAfterVal = afterW.id;
              insertIdx = topOrder.indexOf(afterW.id) + 1;
            }
          }
          const newN = creates.length + 1;
          const tempId = `new:${newN}`;
          const cut = current !== null ? { pieces: [{ kind: 'final-cut', sequence: current, in: 'start', out: 'end' }] } : null;
          const made = current !== null ? 'final-cut' : 'empty';
          const createObj = {
            n: newN, parent: FILM, position: insertIdx, ...(plannedAfterVal ? { planned_after: plannedAfterVal } : {}), name: chosen.name, class: chosen.cls, cut, made, from: [],
            ...(owner && roleVal ? { role: roleVal, role_class: roleCls } : {}),
            ...(owner && lineVal ? { line: lineVal, line_class: lineCls } : {}),
          };
          creates.push(createObj);
          const created = {
            id: tempId, isNew: true, newN, parent: FILM,
            name: chosen.name, key: chosen.key, cls: chosen.cls,
            hasChildren: false, cut, made, currentSeq: current, hadPosition: true,
          };
          working.set(tempId, created);
          topOrder.splice(insertIdx, 0, tempId);
          if (insertIdx < topOrder.length - 1) orderChanged = true;
          branchesByScene.set(tempId, []);
          if (!owner && roleVal) roles.push({ newN, text: roleVal, class: roleCls });
          if (!owner && lineVal) lines.push({ newN, text: lineVal, class: lineCls });

          const addedBySeq = new Map();
          for (const { v, vf } of normVersions) {
            const idx = addVersionBranch(created, v, vf);
            if (v.sequence) addedBySeq.set(v.sequence, idx);
          }
          if (current !== null) {
            const curIdx = addedBySeq.has(current) ? addedBySeq.get(current) : addVersionBranch(created, { sequence: current }, `${pf}.current`);
            currentOverrides.set(tempId, { branch: null, newBranchIdx: curIdx });
          }
          summary.push({ op: 'upsert_part', scene: tempId, name: chosen.name, current });
        }
        break;
      }
      case 'add_version': {
        const bad = unknownFields(entry, ['op', 'scene', 'current', ...VERSION_FIELDS], { prefix: pf, what: 'add_version' });
        if (bad.length) throw new Refusal(bad);
        const target = resolveScene(entry.scene, `${pf}.scene`);
        if (!target.isNew) touched.add(target.id);
        if (entry.current !== undefined && typeof entry.current !== 'boolean') fail(`${pf}.current`, `${pf}.current is true or false.`);
        const hasSeq = entry.sequence !== undefined && entry.sequence !== null;
        if (entry.current === true && !hasSeq) fail(`${pf}.current`, 'a not built version with no sequence cannot be set current.');
        if (entry.current === true && target.hasChildren) fail(`${pf}.scene`, `${target.id} has scenes inside it: unnest or change its child scenes instead.`, 409);
        const idx = addVersionBranch(target, entry, pf);
        if (entry.current === true) {
          const cut = { pieces: [{ kind: 'final-cut', sequence: entry.sequence, in: 'start', out: 'end' }] };
          target.cut = cut;
          target.made = 'final-cut';
          target.currentSeq = entry.sequence;
          const rec = setFor(target);
          rec.cut = cut;
          rec.made = 'final-cut';
          currentOverrides.set(target.id, { branch: null, newBranchIdx: idx });
        }
        summary.push({ op: 'add_version', scene: target.id, sequence: hasSeq ? entry.sequence : null, current: entry.current === true });
        break;
      }
      case 'set_current': {
        const bad = unknownFields(entry, ['op', 'scene', 'branch', 'sequence'], { prefix: pf, what: 'set_current' });
        if (bad.length) throw new Refusal(bad);
        const target = resolveScene(entry.scene, `${pf}.scene`);
        if (!target.isNew) touched.add(target.id);
        if (target.hasChildren) fail(`${pf}.scene`, `${target.id} has scenes inside it: unnest or change its child scenes instead.`, 409);
        const hasBranch = entry.branch !== undefined;
        const hasSeq = entry.sequence !== undefined;
        if (hasBranch && hasSeq) fail(pf, 'give branch or sequence, not both.');
        if (!hasBranch && !hasSeq) fail(pf, 'give branch or sequence.');
        const rec = setFor(target);
        if (hasBranch) {
          const b = isStr(entry.branch) && /^b\d+$/.test(entry.branch) ? branchesById.get(entry.branch) : null;
          if (!b || (!owner && !seesP && b.class === 'P')) fail(`${pf}.branch`, `${JSON.stringify(entry.branch)} is not a branch of project ${project}.`, 404);
          if (b.scene !== target.id) fail(`${pf}.branch`, `branch ${b.id} belongs to scene ${b.scene}, not ${target.id}.`, 409);
          if (b.sequence) {
            checkSeq(b.sequence, `${pf}.branch`);
            const cut = { pieces: [{ kind: 'final-cut', sequence: b.sequence, in: 'start', out: 'end' }] };
            target.cut = cut;
            target.made = 'final-cut';
            target.currentSeq = b.sequence;
            rec.cut = cut;
            rec.made = 'final-cut';
          } else if (Array.isArray(b.ranges) && b.ranges.length) {
            const cut = { pieces: [{ kind: 'ranges', ranges: b.ranges.map((x) => x.uri) }] };
            target.cut = cut;
            target.made = 'ranges';
            target.currentSeq = null;
            rec.cut = cut;
            rec.made = 'ranges';
          } else {
            target.cut = null;
            target.made = 'empty';
            target.currentSeq = null;
            rec.cut = null;
            rec.made = 'empty';
          }
          currentOverrides.set(target.id, { branch: b.id, newBranchIdx: null });
          summary.push({ op: 'set_current', scene: target.id, branch: b.id });
        } else if (entry.sequence === null) {
          target.cut = null;
          target.made = 'empty';
          target.currentSeq = null;
          rec.cut = null;
          rec.made = 'empty';
          currentOverrides.set(target.id, { branch: null, newBranchIdx: null });
          summary.push({ op: 'set_current', scene: target.id, sequence: null });
        } else {
          checkSeq(entry.sequence, `${pf}.sequence`);
          const cut = { pieces: [{ kind: 'final-cut', sequence: entry.sequence, in: 'start', out: 'end' }] };
          target.cut = cut;
          target.made = 'final-cut';
          target.currentSeq = entry.sequence;
          rec.cut = cut;
          rec.made = 'final-cut';
          const match = [...(branchesByScene.get(target.id) ?? [])].reverse().find((b) => b.sequence === entry.sequence);
          if (match && match.id) currentOverrides.set(target.id, { branch: match.id, newBranchIdx: null });
          else if (match && match.newIdx !== null) currentOverrides.set(target.id, { branch: null, newBranchIdx: match.newIdx });
          else {
            const idx = addVersionBranch(target, { sequence: entry.sequence }, `${pf}.sequence`);
            currentOverrides.set(target.id, { branch: null, newBranchIdx: idx });
          }
          summary.push({ op: 'set_current', scene: target.id, sequence: entry.sequence });
        }
        break;
      }
      case 'reorder_parts': {
        const bad = unknownFields(entry, ['op', 'order'], { prefix: pf, what: 'reorder_parts' });
        if (bad.length) throw new Refusal(bad);
        if (!Array.isArray(entry.order) || !entry.order.length || entry.order.length > MAX_SCENES) {
          fail(`${pf}.order`, `${pf}.order lists every top-level part, each once, in the new order.`);
        }
        const resolved = entry.order.map((x, j) => resolveScene(x, `${pf}.order[${j}]`));
        const ids = resolved.map((w) => w.id);
        if (new Set(ids).size !== ids.length) fail(`${pf}.order`, 'a part is listed twice.');
        for (const w of resolved) {
          if (w.parent !== FILM) fail(`${pf}.order`, `${w.id} is not a top-level part of the film.`);
        }
        if (ids.length !== topOrder.length || topOrder.some((id) => !ids.includes(id))) {
          fail(`${pf}.order`, `order lists every top-level part of the film, each once: ${topOrder.join(', ')}.`);
        }
        topOrder.splice(0, topOrder.length, ...ids);
        orderChanged = true;
        for (const id of ids) if (!id.startsWith('new:')) touched.add(id);
        summary.push({ op: 'reorder_parts', order: ids });
        break;
      }
    }
  });

  if (!owner && ownerSceneLock(store.db, project, [...touched])) {
    fail('project', 'the owner has already arranged or ruled on scenes in this project: propose scene changes or versions instead.', 409);
  }

  // Ensure no two live parts share the same non-null current sequence.
  const seenCurrent = new Set();
  for (const w of working.values()) {
    if (!w.currentSeq) continue;
    if (seenCurrent.has(w.currentSeq)) fail('patch', `sequence ${w.currentSeq} is listed as current for two parts.`);
    seenCurrent.add(w.currentSeq);
  }

  const patch = { create: creates, move: [], set: [], current: [] };
  for (const c of creates) c.position = topOrder.indexOf(`new:${c.n}`);
  const needsMove = orderChanged || (creates.length > 0 && topOrder.some((id) => !id.startsWith('new:') && !working.get(id).hadPosition));
  if (needsMove) {
    topOrder.forEach((id, position) => {
      if (!id.startsWith('new:')) patch.move.push({ id, parent: FILM, position });
    });
  }
  for (const s of sets.values()) {
    if (Object.keys(s).length > 1) patch.set.push(s);
  }
  for (const [sid, ov] of currentOverrides) {
    for (let idx = 0; idx < newBranches.length; idx++) {
      const b = newBranches[idx];
      const bSid = b.scene ?? `new:${b.newN}`;
      if (bSid === sid) b.payload.current = ov.newBranchIdx === idx;
    }
    if (!sid.startsWith('new:')) {
      patch.current.push({ scene: sid, branch: ov.newBranchIdx !== null ? null : ov.branch });
    }
  }
  for (const k of Object.keys(patch)) if (!patch[k].length) delete patch[k];

  return {
    action: 'film',
    patch_mode: true,
    fields: { patch_ops: summary },
    patch,
    touched_scenes: [...touched],
    class: privatePlan ? 'P' : 'D',
    branches: newBranches,
    roles,
    lines,
    prior_routes: [],
  };
}

// An agent's change: worked out as the owner's would be, and kept with its reason as a proposal.
export function proposeScene(store, env, project, item) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) fail('scene', 'a scene change is an object: {"action", ..., "reason"}, as the owner op scene takes it.');
  const bad = unknownFields(item, ['action', 'reason', 'project', 'scene', 'scenes', 'parent', 'after', 'planned_after', 'at_s', 'name', 'names', 'children', 'class', 'role', 'line'], { what: 'a scene change' });
  if (bad.length) throw new Refusal(bad);
  const { reason, project: _p, ...rest } = item;
  if (!isStr(reason) || !reason.trim() || reason.length > REASON_MAX) fail('reason', `add reason: why this change, in up to ${REASON_MAX} characters.`);
  return store.addSceneProposal(env, project, planScene(store, project, rest), reason.trim());
}
export const fieldsOf = (p) => Object.fromEntries(FIELDS.filter((k) => p[k] !== undefined).map((k) => [k, p[k]]));

// A sentence without its closing full stop, to be said inside another.
const unstop = (s) => s.replace(/\.+$/, '');

// Registers the owner ops scene and scene_answer.
export function createScenePlans({ store }) {
  // A change is written alone in its batch, and as it was worked out when asked for. The work is
  // done again, inside the write, only when the log moved since: nothing long runs there otherwise.
  const checked = (project, signed, plan, changed) => {
    const at = store.head().hash;
    return (earlier) => {
      if (earlier.some((e) => e.kind === 'scene' && e.project === project)) {
        throw new Refusal({ field: 'ops', fix: 'send one scene change at a time: each is worked out on the film as the one before it left it.' }, 409);
      }
      if (store.head().hash === at) return;
      // Worked out again: a change the film moved past is refused as changed, with why it no longer fits.
      let again;
      try { again = plan(); } catch (e) {
        if (!(e instanceof Refusal)) throw e;
        // A refusal that says already how the film changed goes as it is; another is said after it.
        if (e.status === 409 && e.problems[0]?.field === 'proposal') throw e;
        const [p] = changed().problems;
        throw new Refusal({ field: p.field, fix: `${p.fix.replace(/: ask for it again\.$/, '')}: ${unstop(e.problems[0]?.fix ?? e.message)}. Ask for it again.` }, 409);
      }
      if (JSON.stringify(again.patch) !== signed) throw changed();
    };
  };
  function sceneDraft(input, request, actions = SCENE_ACTIONS) {
    const { project, ...rest } = input ?? {};
    const plan = () => planScene(store, project, rest, { actions });
    const p = plan();
    return {
      kind: 'scene', project, ref: null, about: null, class: p.class,
      payload: { action: p.action, ...p.fields, patch: p.patch, request: requestMeta(request) },
      check: checked(project, JSON.stringify(p.patch), plan, () => new Refusal({ field: 'scene', fix: 'the film changed since this change was asked for: ask for it again.' }, 409)),
    };
  }
  function filmDrafts(input, request) {
    const { project, ...rest } = input ?? {};
    if (rest.parts === undefined && rest.patch === undefined) return sceneDraft({ ...input, action: 'film' }, request, ['film']);
    const plan = () => (rest.patch !== undefined
      ? planFilmPatch(store, project, rest, { owner: true })
      : planFilmParts(store, project, rest, { owner: true }));
    const p = plan();
    const signed = JSON.stringify({ patch: p.patch, branches: p.branches, prior_routes: p.prior_routes });
    const reqMeta = requestMeta(request);
    // Re-check compares patch, branches and prior_routes when head moved between begin and finish.
    const at = store.head().hash;
    const filmCheck = (earlier) => {
      if (earlier.some((e) => e.kind === 'scene' && e.project === project)) {
        throw new Refusal({ field: 'ops', fix: 'send one scene change at a time: each is worked out on the film as the one before it left it.' }, 409);
      }
      if (store.head().hash === at) return;
      let again;
      try { again = plan(); } catch (e) {
        if (!(e instanceof Refusal)) throw e;
        throw new Refusal({ field: 'scene', fix: `the film changed since this change was asked for: ${unstop(e.problems[0]?.fix ?? e.message)}. Ask for it again.` }, 409);
      }
      if (JSON.stringify({ patch: again.patch, branches: again.branches, prior_routes: again.prior_routes }) !== signed) {
        throw new Refusal({ field: 'scene', fix: 'the film changed since this change was asked for: ask for it again.' }, 409);
      }
    };
    const branchCount = p.branches.length;
    return [
      {
        kind: 'scene', project, ref: null, about: null, class: p.class,
        payload: { action: 'film', ...p.fields, patch: p.patch, request: reqMeta },
        check: filmCheck,
      },
      ...p.branches.map((b, idx) => ({
        kind: 'branch', project, ref: null, ref_prefix: 'b', about: b.about, class: b.class,
        payload: {
          ...(b.scene ? { scene: b.scene } : { scene_ref: { back: idx + 1, n: b.newN ?? (b.partIndex + 1) } }),
          ...b.payload,
          request: reqMeta,
        },
      })),
      ...p.prior_routes.map((rt, idx) => {
        const back = branchCount + idx + 1;
        const pieces = rt.payload.pieces.map((pc) => {
          const { replaced_by_part, ...pieceRest } = pc;
          return Number.isInteger(replaced_by_part)
            ? { ...pieceRest, replaced_by_ref: { back, n: replaced_by_part + 1 } }
            : pieceRest;
        });
        return {
          kind: 'prior_route', project, ref: null, ref_prefix: 'rt', about: null, class: rt.class,
          payload: { ...rt.payload, pieces, request: reqMeta },
        };
      }),
    ];
  }
  store.ownerOp('scene', (input, request) => sceneDraft(input, request));
  store.ownerOp('film', (input, request) => filmDrafts(input, request));

  function answerDraft(input, request) {
    const { project, proposal, answer, text } = input ?? {};
    checkProjectId(project, 'project');
    store.needProject(project);
    if (!isStr(proposal) || !PROPOSAL_ID.test(proposal)) fail('proposal', `proposal is a scene proposal's id ("sp12"): read the story (/api/board/story?project=${project}) for the ones that wait.`);
    const p = store.getSceneProposal(proposal);
    if (!p || p.project !== project) fail('proposal', `no scene proposal ${proposal} in project ${project}.`, 404);
    if (answer !== 'accept' && answer !== 'decline') fail('answer', 'answer is "accept" or "decline".');
    if (text !== undefined && text !== null && (!isStr(text) || text.length > REASON_MAX)) fail('text', `text is your words on the answer, up to ${REASON_MAX} characters.`);
    const open = () => {
      const now = store.getSceneProposal(proposal);
      if (now.status !== 'open') throw new Refusal({ field: 'proposal', fix: `${proposal} was ${now.status} already.` }, 409);
    };
    open();
    const words = isStr(text) && text.trim() ? { text: text.trim() } : {};
    const meta = { request: requestMeta(request) };
    if (answer === 'decline') {
      return { kind: 'scene', project, ref: null, about: null, class: 'D', payload: { action: p.action, declines: proposal, ...words, ...meta }, check: () => open() };
    }
    // What changed since it was proposed, when it no longer makes the change it made then.
    const changed = (why = null) => {
      const since = store.sceneChanges(project).filter((c) => c.event > p.event).map((c) => c.action);
      const what = since.length ? `${since.length} scene change${since.length === 1 ? '' : 's'} since (${since.join(', ')})` : 'what it changes moved since';
      return new Refusal({ field: 'proposal', fix: `the film changed since ${proposal} was proposed: ${what}${why ? `; ${unstop(why)}` : ''}. Decline it, or ask ${p.author} for another.` }, 409);
    };
    const plan = () => {
      try { return planScene(store, project, { action: p.action, ...fieldsOf(p) }); } catch (e) {
        if (e instanceof Refusal) throw changed(e.problems.map((x) => x.fix).join(' '));
        throw e;
      }
    };
    const signed = JSON.stringify(p.patch);
    const now = plan();
    if (JSON.stringify(now.patch) !== signed) throw changed();
    const again = checked(project, signed, plan, () => changed());
    return {
      kind: 'scene', project, ref: null, about: null, class: now.class,
      payload: { action: p.action, ...fieldsOf(p), patch: p.patch, accepts: proposal, ...words, ...meta },
      check: (earlier) => { open(); again(earlier); },
    };
  }
  store.ownerOp('scene_answer', answerDraft);
}
