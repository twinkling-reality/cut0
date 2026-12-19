// Film parts and surgical film patches (owner op film with parts/patch, and agent tool film_parts).
// Groups Final Cut projects into ordered parts (scenes) and their versions (branches), with
// optional scene roles, lines, version states, held options, and planned_after positions.
import { Refusal, checkProjectId, isStr, unknownFields } from './refusal.mjs';
import { OWNER } from './store.mjs';
import { round6, checkSceneRole, checkSceneLine, checkDirection, checkVersionState, checkVersionDate, checkVersionVerdict, checkVersionExport, checkDurationSeconds, rangeUri, checkPremise, checkMethodRefs, checkAnswersNotes, checkReferenceLink } from './records.mjs';
import { FILM, NAME_MAX, SCENE_ID, sceneKey, cleanName, ownerSceneLock } from './scenes.mjs';
import { ZERO, filmOf } from './scene-tree.mjs';
import { priorRouteChange } from './prior-routes.mjs';

export const MAX_SCENES = 200;
const MAX_SECTIONS = 50;
const LOCKED = 'the owner has already arranged or ruled on scenes in this project: propose scene changes or versions instead.';
const under = (n) => [n, ...n.children.flatMap(under)];
const fail = (field, fix, status = 422) => { throw new Refusal({ field, fix }, status); };
// The parts made for version files whose names the film grouped anew gives to parts of its own: each goes
// into that one, where the folders cut0 follows take its versions (work-folders/own-parts.mjs).
export function giveNames(patch, forFiles, kept) {
  for (const n of forFiles) {
    const to = patch.create.find((c) => sceneKey(c.name) === sceneKey(n.row.name));
    if (!to || patch.end.some((e) => e.id === n.id)) continue;
    patch.end.push({ id: n.id, into: [`new:${to.n}`] });
    if (kept.includes(n.id)) kept.splice(kept.indexOf(n.id), 1);
  }
}
// Those of the film's parts that may go like that: none the owner has spoken on since, and none made of others.
export function partsForFiles(store, project, nodes) {
  const ofFiles = store.scenesForFiles(project);
  return ofFiles.size ? nodes.filter((n) => ofFiles.has(n.id) && !n.children.length && !store.ownerSpokeOn(project, n.id)) : [];
}
// Group Final Cut projects into ordered parts (scenes) and their versions (branches), with
// optional scene roles. Used by both owner op `film` (with `parts`) and agent tool `film_parts`.
export function planFilmParts(store, project, input, { owner = true } = {}) {
  checkProjectId(project, 'project');
  store.needProject(project);
  if (!input || typeof input !== 'object' || Array.isArray(input)) fail('parts', 'parts is a list of 1 to 50 part objects.');
  if (input.parts !== undefined && input.sequences !== undefined) fail('parts', 'give parts or sequences, not both.');
  if (input.replace !== undefined && typeof input.replace !== 'boolean') fail('replace', 'replace is true or false.');
  if (input.imported !== undefined && typeof input.imported !== 'boolean') fail('imported', 'imported is true or false.');
  const imported = owner && input.imported === true;
  if (!Array.isArray(input.parts) || !input.parts.length || input.parts.length > MAX_SECTIONS) {
    fail('parts', `parts lists 1 to ${MAX_SECTIONS} parts in film order, each with current (a sequence asset id) and optional name, role and versions.`);
  }
  let premise = undefined;
  if (input.premise !== undefined) {
    premise = checkPremise(input.premise, 'premise', { allowNull: owner });
  }
  const noteExists = (id) => !!store.db.prepare("SELECT 1 FROM precedents WHERE id = ? AND project = ? AND kind = 'note'").get(id, project);
  const assetExists = (id) => store.inProject(project, id);
  const exportExists = (id) => !!store.db.prepare('SELECT 1 FROM exports WHERE id = ? AND project = ?').get(id, project);
  const refExists = (id) => !!store.db.prepare("SELECT 1 FROM level_records WHERE id = ? AND kind = 'reference'").get(id);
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
      fail('project', LOCKED, 409);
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
  // A part made for a version file gives its name to one of that name in the new film, with its versions.
  const forFiles = partsForFiles(store, project, [...nodes.values()].filter((n) => !ending.has(n.id)));
  const taken = (key) => [...nodes.values()].find((n) => n !== root && !ending.has(n.id) && !forFiles.includes(n) && (seesP || n.row.class !== 'P') && sceneKey(n.row.name) === key);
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
    if (!owner && other && store.sceneForFiles(project, other.id)) fail('project', LOCKED, 409);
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
        const bad = unknownFields(v, ['sequence', 'label', 'direction', 'why', 'rationale', 'state', 'built_s', 'row', 'held', 'held_options', 'held_about', 'duration_s', 'planned_s', 'methods', 'concepts', 'answers_notes', 'reference', 'date', 'verdict', 'export', 'class'], { prefix: vf, what: 'a part version' });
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
      const vState = checkVersionState(v, vf, { branchExists: (id) => !!store.db.prepare('SELECT 1 FROM branches WHERE id = ? AND project = ?').get(id, project), ...store.questionChecks(project) });
      let plannedS;
      if (v.planned_s !== undefined && v.planned_s !== null) plannedS = checkDurationSeconds(v.planned_s, `${vf}.planned_s`);
      let explicitDur;
      if (v.duration_s !== undefined && v.duration_s !== null) explicitDur = checkDurationSeconds(v.duration_s, `${vf}.duration_s`);
      let methods;
      const rawMethods = v.methods !== undefined ? v.methods : v.concepts;
      if (rawMethods !== undefined && rawMethods !== null) {
        const list = checkMethodRefs(rawMethods, `${vf}.${v.methods !== undefined ? 'methods' : 'concepts'}`);
        if (list.length) methods = list;
      }
      if (v.methods !== undefined && v.concepts !== undefined && v.concepts !== null) {
        const extra = checkMethodRefs(v.concepts, `${vf}.concepts`);
        const seenM = new Set((methods ?? []).map((x) => x.concept));
        methods = [...(methods ?? []), ...extra.filter((x) => !seenM.has(x.concept))];
      }
      let answersNotes;
      if (v.answers_notes !== undefined && v.answers_notes !== null) {
        const list = checkAnswersNotes(v.answers_notes, `${vf}.answers_notes`, { noteExists });
        if (list.length) answersNotes = list;
      }
      let reference;
      if (v.reference !== undefined && v.reference !== null) {
        reference = checkReferenceLink(v.reference, `${vf}.reference`, { assetExists, refExists });
      }
      let versionDate;
      if (v.date !== undefined && v.date !== null) versionDate = checkVersionDate(v.date, `${vf}.date`);
      let versionVerdict;
      if (v.verdict !== undefined && v.verdict !== null) versionVerdict = checkVersionVerdict(v.verdict, `${vf}.verdict`);
      let versionExport;
      if (v.export !== undefined && v.export !== null) versionExport = checkVersionExport(v.export, `${vf}.export`, { owner, exportExists, assetExists });
      const effectiveRationale = rationale ?? why;
      const extraMeta = {
        ...(methods?.length ? { methods } : {}),
        ...(answersNotes?.length ? { answers_notes: answersNotes } : {}),
        ...(reference ? { reference } : {}),
        ...(versionDate ? { date: versionDate } : {}),
        ...(versionVerdict ? { verdict: versionVerdict } : {}),
        ...(versionExport ? { export: versionExport } : {}),
      };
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
            ...extraMeta,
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
            ...extraMeta,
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
    giveNames(patch, forFiles, keptKids);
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
    fields: { parts: partsSummary, ...(imported ? { imported: true } : {}) },
    patch,
    class: privatePlan || named.some((x) => x.cls === 'P') ? 'P' : 'D',
    branches,
    roles,
    lines,
    prior_routes: priorRoutes,
    ...(premise !== undefined ? { premise } : {}),
  };
}

const PATCH_OPS = ['upsert_part', 'add_version', 'set_current', 'reorder_parts'];
const VERSION_FIELDS = ['sequence', 'label', 'direction', 'why', 'rationale', 'state', 'built_s', 'row', 'held', 'held_options', 'held_about', 'duration_s', 'planned_s', 'methods', 'concepts', 'answers_notes', 'reference', 'date', 'verdict', 'export', 'class'];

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
  const topBad = unknownFields(input, owner ? ['project', 'patch', 'premise'] : ['project', 'patch', 'premise', 'lane'], { what: owner ? 'film patch' : 'film_parts' });
  if (topBad.length) throw new Refusal(topBad);
  let premise = undefined;
  if (input.premise !== undefined) {
    premise = checkPremise(input.premise, 'premise', { allowNull: owner });
  }
  const noteExists = (id) => !!store.db.prepare("SELECT 1 FROM precedents WHERE id = ? AND project = ? AND kind = 'note'").get(id, project);
  const assetExists = (id) => store.inProject(project, id);
  const exportExists = (id) => !!store.db.prepare('SELECT 1 FROM exports WHERE id = ? AND project = ?').get(id, project);
  const refExists = (id) => !!store.db.prepare("SELECT 1 FROM level_records WHERE id = ? AND kind = 'reference'").get(id);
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
    fail('project', LOCKED, 409);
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
    const vState = checkVersionState(v, vf, { branchExists: (id) => branchesById.has(id), ...store.questionChecks(project) });
    let plannedS;
    if (v.planned_s !== undefined && v.planned_s !== null) plannedS = checkDurationSeconds(v.planned_s, `${vf}.planned_s`);
    let explicitDur;
    if (v.duration_s !== undefined && v.duration_s !== null) explicitDur = checkDurationSeconds(v.duration_s, `${vf}.duration_s`);
    let methods;
    const rawMethods = v.methods !== undefined ? v.methods : v.concepts;
    if (rawMethods !== undefined && rawMethods !== null) {
      const mList = checkMethodRefs(rawMethods, `${vf}.${v.methods !== undefined ? 'methods' : 'concepts'}`);
      if (mList.length) methods = mList;
    }
    if (v.methods !== undefined && v.concepts !== undefined && v.concepts !== null) {
      const extra = checkMethodRefs(v.concepts, `${vf}.concepts`);
      const seenM = new Set((methods ?? []).map((x) => x.concept));
      methods = [...(methods ?? []), ...extra.filter((x) => !seenM.has(x.concept))];
    }
    let answersNotes;
    if (v.answers_notes !== undefined && v.answers_notes !== null) {
      const aList = checkAnswersNotes(v.answers_notes, `${vf}.answers_notes`, { noteExists });
      if (aList.length) answersNotes = aList;
    }
    let reference;
    if (v.reference !== undefined && v.reference !== null) {
      reference = checkReferenceLink(v.reference, `${vf}.reference`, { assetExists, refExists });
    }
    let versionDate;
    if (v.date !== undefined && v.date !== null) versionDate = checkVersionDate(v.date, `${vf}.date`);
    let versionVerdict;
    if (v.verdict !== undefined && v.verdict !== null) versionVerdict = checkVersionVerdict(v.verdict, `${vf}.verdict`);
    let versionExport;
    if (v.export !== undefined && v.export !== null) versionExport = checkVersionExport(v.export, `${vf}.export`, { owner, exportExists, assetExists });
    const effectiveRationale = rationale ?? why;
    const extraMeta = {
      ...(methods?.length ? { methods } : {}),
      ...(answersNotes?.length ? { answers_notes: answersNotes } : {}),
      ...(reference ? { reference } : {}),
      ...(versionDate ? { date: versionDate } : {}),
      ...(versionVerdict ? { verdict: versionVerdict } : {}),
      ...(versionExport ? { export: versionExport } : {}),
    };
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
          ...extraMeta,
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
          ...extraMeta,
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
    fail('project', LOCKED, 409);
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
    ...(premise !== undefined ? { premise } : {}),
  };
}
