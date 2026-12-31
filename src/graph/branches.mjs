// Scene version branches, version_state updates, and version_hold responses.
import { Refusal, isStr, unknownFields } from '../refusal.mjs';
import {
  readTime, round6, checkDirection, checkVersionState, checkVersionDate, checkVersionVerdict,
  checkVersionExport, checkDurationSeconds, checkMethodRefs, checkAnswersNotes, checkReferenceLink, checkClipRole,
} from '../records.mjs';
import { FILM } from '../scenes.mjs';
import { saidWhen, sinceSaid } from '../version-shots.mjs';
import { pointedRight } from '../question-fields.mjs';
import { noReason, reasonOf } from '../says-why.mjs';
import { json, OPTION_ID, check } from './schema.mjs';

export function createBranchStore(ctx, h) {
  const { tx, append, needProject } = ctx;
  const { get, all, assetOf, sceneField, plannedAfterField, mediaList, song, answerPlay, songsInside, aboutList, sourceKey, liveDecision } = h;
  const aboutOf = (project, list, field) => { const c = check(); const out = aboutList(project, list, field, c); c.done(); return out; };

  function checkBranch(env, project, input) {
    const c = check();
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Refusal({ field: 'branch', fix: 'a branch is an object: {"scene", "label", "parent", "rationale", "ranges"}.' });
    c.problems.push(...pointedRight(unknownFields(input, [
      'scene', 'planned_after', 'label', 'direction', 'why', 'rationale', 'state', 'built_s', 'row', 'held', 'held_options', 'held_about', 'planned_s',
      'duration_s', 'parent', 'ranges', 'song', 'option', 'post', 'source', 'class',
      'methods', 'concepts', 'answers_notes', 'reference', 'date', 'verdict', 'export',
    ], { what: 'a branch', skip: ['part'] }), 'version'));
    if (input.scene === undefined || input.scene === null) c.fail('scene', 'add scene: the scene this is a version of: its id ("sc12"), its key, or a new scene\'s name, e.g. "Opening".');
    const scene = sceneField(project, input, c);
    const plannedAfter = plannedAfterField(project, input, scene, c);
    const label = c.text(input.label, 'label', { required: true, max: 300, fix: 'add label: a short name for this version, e.g. "Opening v2, warmer".' });
    let direction;
    if (input.direction !== undefined && input.direction !== null) {
      try { direction = checkDirection(input.direction, 'direction'); } catch (e) {
        if (!(e instanceof Refusal)) throw e;
        c.problems.push(...e.problems);
      }
    }
    const why = c.text(input.why, 'why', { max: 8000 });
    const hasWhy = input.why !== undefined && input.why !== null && input.why !== '';
    const rationale = c.text(input.rationale, 'rationale', { required: env.type === 'agent' && !hasWhy, max: 8000, fix: 'add rationale: why this version exists, what it changes from its parent.' });
    const effectiveRationale = rationale ?? why;
    const branchExists = (id) => !!get('SELECT 1 FROM branches WHERE id = ? AND project = ?', id, project);
    let vState = {};
    try { vState = checkVersionState(input, '', { branchExists, playOf: (o, f) => answerPlay(project, o, f), aboutOf: (x, f) => aboutOf(project, x, f) }); } catch (e) {
      if (!(e instanceof Refusal)) throw e;
      c.problems.push(...e.problems);
    }
    let plannedS;
    if (input.planned_s !== undefined && input.planned_s !== null) {
      try { plannedS = checkDurationSeconds(input.planned_s, 'planned_s'); } catch (e) {
        if (!(e instanceof Refusal)) throw e;
        c.problems.push(...e.problems);
      }
    }
    let explicitDur;
    if (input.duration_s !== undefined && input.duration_s !== null) {
      try { explicitDur = checkDurationSeconds(input.duration_s, 'duration_s'); } catch (e) {
        if (!(e instanceof Refusal)) throw e;
        c.problems.push(...e.problems);
      }
    }
    let parent = null;
    if (input.parent !== undefined && input.parent !== null) {
      const b = typeof input.parent === 'string' ? get('SELECT id, project FROM branches WHERE id = ?', input.parent) : null;
      if (!b || b.project !== project) c.fail('parent', `branch ${JSON.stringify(input.parent)} does not exist in project ${project}.`);
      else parent = b.id;
    }
    const emptyUnbuilt = vState.state === 'not built' && (input.ranges === undefined || (Array.isArray(input.ranges) && input.ranges.length === 0));
    const noteExists = (id) => !!get("SELECT 1 FROM precedents WHERE id = ? AND project = ? AND kind = 'note'", id, project);
    const refAssetExists = (id) => !!assetOf(project)(id);
    const refRecordExists = (id) => !!get("SELECT 1 FROM level_records WHERE id = ? AND kind = 'reference'", id);
    const ranges = emptyUnbuilt ? [] : mediaList(project, input.ranges, 'ranges', c, { extraFields: ['note', 'role', 'reference', 'answers_notes', 'concepts'] }).map((s, i) => {
      const rawItem = input.ranges[i];
      const note = c.text(rawItem?.note, `ranges[${i}].note`, { max: 500 });
      let role;
      if (rawItem?.role !== undefined && rawItem?.role !== null && rawItem?.role !== '') {
        try { role = checkClipRole(rawItem.role, `ranges[${i}].role`); } catch (e) {
          if (!(e instanceof Refusal)) throw e;
          c.problems.push(...e.problems);
        }
      }
      let refLink;
      if (rawItem?.reference !== undefined && rawItem?.reference !== null) {
        try { refLink = checkReferenceLink(rawItem.reference, `ranges[${i}].reference`, { assetExists: refAssetExists, refExists: refRecordExists }); } catch (e) {
          if (!(e instanceof Refusal)) throw e;
          c.problems.push(...e.problems);
        }
      }
      let rangeNotes;
      if (rawItem?.answers_notes !== undefined && rawItem?.answers_notes !== null) {
        try { rangeNotes = checkAnswersNotes(rawItem.answers_notes, `ranges[${i}].answers_notes`, { noteExists }); } catch (e) {
          if (!(e instanceof Refusal)) throw e;
          c.problems.push(...e.problems);
        }
      }
      let rangeConcepts;
      if (rawItem?.concepts !== undefined && rawItem?.concepts !== null) {
        try { rangeConcepts = checkMethodRefs(rawItem.concepts, `ranges[${i}].concepts`); } catch (e) {
          if (!(e instanceof Refusal)) throw e;
          c.problems.push(...e.problems);
        }
      }
      return {
        uri: s.subject, asset: s.about.asset, in: s.about.in, out: s.about.out,
        ...(note ? { note } : {}),
        ...(role ? { role } : {}),
        ...(refLink ? { reference: refLink } : {}),
        ...(rangeNotes?.length ? { answers_notes: rangeNotes } : {}),
        ...(rangeConcepts?.length ? { concepts: rangeConcepts } : {}),
      };
    });
    if (!emptyUnbuilt && !ranges.length && !c.problems.some((p) => p.field.startsWith('ranges'))) c.fail('ranges', 'ranges lists the cut in order: range addresses, asset addresses or {"asset", "in", "out"}.');
    let methods;
    const rawMethods = input.methods !== undefined ? input.methods : input.concepts;
    if (rawMethods !== undefined && rawMethods !== null) {
      try {
        const list = checkMethodRefs(rawMethods, input.methods !== undefined ? 'methods' : 'concepts');
        if (list.length) methods = list;
      } catch (e) {
        if (!(e instanceof Refusal)) throw e;
        c.problems.push(...e.problems);
      }
    }
    if (input.methods !== undefined && input.concepts !== undefined && input.concepts !== null) {
      try {
        const extra = checkMethodRefs(input.concepts, 'concepts');
        const seen = new Set((methods ?? []).map((x) => x.concept));
        methods = [...(methods ?? []), ...extra.filter((x) => !seen.has(x.concept))];
      } catch (e) {
        if (!(e instanceof Refusal)) throw e;
        c.problems.push(...e.problems);
      }
    }
    let answersNotes;
    if (input.answers_notes !== undefined && input.answers_notes !== null) {
      try {
        const list = checkAnswersNotes(input.answers_notes, 'answers_notes', { noteExists });
        if (list.length) answersNotes = list;
      } catch (e) {
        if (!(e instanceof Refusal)) throw e;
        c.problems.push(...e.problems);
      }
    }
    let branchReference;
    if (input.reference !== undefined && input.reference !== null) {
      try {
        branchReference = checkReferenceLink(input.reference, 'reference', { assetExists: refAssetExists, refExists: refRecordExists });
      } catch (e) {
        if (!(e instanceof Refusal)) throw e;
        c.problems.push(...e.problems);
      }
    }
    const sg = song(project, input.song, 'song', c);
    let option;
    if (input.option !== undefined) {
      const o = input.option;
      if (o && typeof o === 'object' && !Array.isArray(o)) c.problems.push(...unknownFields(o, ['decision', 'option'], { prefix: 'option', what: 'branch.option' }));
      const row = isStr(o?.decision) && isStr(o.option) ? get('SELECT d.project FROM options o JOIN decisions d ON d.id = o.decision WHERE o.decision = ? AND o.id = ?', o.decision, o.option) : null;
      if (!row || row.project !== project) c.fail('option', 'option is {"decision": "d7", "option": "A"}: the option this version answers.');
      else option = { decision: o.decision, option: o.option };
    }
    let post;
    if (input.post !== undefined) {
      const p = typeof input.post === 'string' ? ctx.getPost(input.post) : null;
      if (!p || p.project !== project) c.fail('post', `post ${JSON.stringify(input.post)} is not on the board for project ${project}.`);
      else post = p.id;
    }
    let versionDate;
    if (input.date !== undefined && input.date !== null) {
      try { versionDate = checkVersionDate(input.date, 'date'); } catch (e) {
        if (!(e instanceof Refusal)) throw e;
        c.problems.push(...e.problems);
      }
    }
    let versionVerdict;
    if (input.verdict !== undefined && input.verdict !== null) {
      try { versionVerdict = checkVersionVerdict(input.verdict, 'verdict'); } catch (e) {
        if (!(e instanceof Refusal)) throw e;
        c.problems.push(...e.problems);
      }
    }
    let versionExport;
    if (input.export !== undefined && input.export !== null) {
      const exportExists = (id) => !!get('SELECT 1 FROM exports WHERE id = ? AND project = ?', id, project);
      try {
        versionExport = checkVersionExport(input.export, 'export', {
          owner: env.type === 'owner',
          exportExists,
          assetExists: refAssetExists,
        });
      } catch (e) {
        if (!(e instanceof Refusal)) throw e;
        c.problems.push(...e.problems);
      }
    }
    const { source, src } = sourceKey(input.source, c);
    const cls = c.cls(input.class);
    songsInside(project, vState.held_options, { about: vState.held_about?.length ? vState.held_about : ranges }, 'held_options', c);
    c.done();
    const duration = ranges.length
      ? round6(ranges.reduce((s, r) => s + (r.in !== null && r.out !== null ? readTime(r.out).toNumber() - readTime(r.in).toNumber() : 0), 0))
      : (explicitDur ?? plannedS ?? null);
    return {
      class: cls,
      payload: {
        ...scene, ...plannedAfter, label, parent, ...(direction ? { direction } : {}), ...(effectiveRationale ? { rationale: effectiveRationale } : {}), ...(why ? { why } : {}),
        ...vState, ...(plannedS !== undefined ? { planned_s: plannedS } : {}), ranges, duration_s: duration,
        ...(methods?.length ? { methods } : {}),
        ...(answersNotes?.length ? { answers_notes: answersNotes } : {}),
        ...(branchReference ? { reference: branchReference } : {}),
        ...(versionDate ? { date: versionDate } : {}),
        ...(versionVerdict ? { verdict: versionVerdict } : {}),
        ...(versionExport ? { export: versionExport } : {}),
        ...(sg ? { song: sg } : {}), ...(option ? { option } : {}), ...(post ? { post } : {}), ...(source ? { source, src } : {}),
      },
    };
  }

  function checkVersionStateInput(env, project, input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
      throw new Refusal({ field: 'version_state', fix: 'version_state is {"branch": "b12", "why"?, "state"?, "built_s"?, "row"?, "held"?, "held_options"?, "held_about"?, "date"?, "verdict"?, "export"?}.' });
    }
    if (env.type !== 'owner') {
      const bad = unknownFields(input, ['branch', 'why', 'state', 'built_s', 'row', 'held', 'held_options', 'held_about', 'date', 'verdict', 'export', 'class'], { what: 'version_state' });
      if (bad.length) throw new Refusal(pointedRight(bad, 'version'));
    }
    if (!isStr(input.branch) || !/^b\d+$/.test(input.branch)) {
      throw new Refusal({ field: 'branch', fix: 'branch is a version id ("b12"): read the story for its versions.' });
    }
    const b = get('SELECT id, project, author, class, data FROM branches WHERE id = ?', input.branch);
    if (!b || b.project !== project) {
      throw new Refusal({ field: 'branch', fix: `version ${input.branch} does not exist in project ${project}.` }, 404);
    }
    // The reason of a version that was saved without one, from the agent that made it.
    const gives = env.type !== 'owner' && input.why !== undefined;
    const onlyWhy = gives && Object.keys(input).every((k) => ['branch', 'why', 'class'].includes(k));
    const bs = get('SELECT * FROM branch_states WHERE branch = ?', b.id);
    if (env.type !== 'owner') {
      const isDaemonCritic = env.type === 'daemon';
      const isCriticAgent = !isDaemonCritic
        && Object.keys(input).every((k) => ['branch', 'held', 'held_options', 'held_about', 'class'].includes(k))
        && input.held !== null && input.held !== undefined
        && get('SELECT role FROM role_joins WHERE lane = ? ORDER BY event DESC LIMIT 1', env.actor)?.role === 'critic';
      if (!isDaemonCritic && !isCriticAgent && b.author !== env.actor) {
        throw new Refusal({ field: 'branch', fix: `version ${b.id} is ${b.author === 'owner' ? 'the owner\'s' : `${b.author}'s`}: a lane updates only versions it authored.` }, 403);
      }
      if (!onlyWhy && bs && bs.owner_event !== null) {
        throw new Refusal({ field: 'branch', fix: `the owner has set the state of version ${b.id}: a lane cannot overwrite or clear the owner's version state.` }, 409);
      }
      if (Object.hasOwn(input, 'verdict') && bs && bs.verdict_owner_event !== null) {
        throw new Refusal({ field: 'verdict', fix: `the owner has already given a verdict on version ${b.id}: a lane cannot overwrite or clear it.` }, 409);
      }
    }
    const c = check();
    const given = c.cls(input.class);
    const why = gives ? c.text(input.why, 'why', { required: true, max: 8000, fix: 'why says why this version is there, in your own words.' }) : undefined;
    const its = json(b.data);
    const names = [its?.label, get('SELECT name FROM scenes WHERE id = ?', its?.scene ?? null)?.name];
    const said = why && !noReason(reasonOf(its), { names });
    const no = why && !said ? noReason(why, { names }) : null;
    if (no) c.fail('why', `why ${no}: put your own reason in its place, what this version does that the one before does not.`);
    c.done();
    if (said) throw new Refusal({ field: 'why', fix: `version ${b.id} gives its reason already: make a new version for a new one.` }, 409);
    // It is read with its version, wherever that is read: it is of the version's class, and never more private.
    if (why && given === 'P' && b.class === 'D') throw new Refusal({ field: 'class', fix: `version ${b.id} is open, and its reason is read with it: leave class out to give the reason openly, or save a new version with class "P" for one that stays private.` });
    const cls = why ? b.class : given;
    const branchExists = (id) => !!get('SELECT 1 FROM branches WHERE id = ? AND project = ?', id, project);
    const exportExists = (id) => !!get('SELECT 1 FROM exports WHERE id = ? AND project = ?', id, project);
    const assetExists = (id) => !!assetOf(project)(id);
    const hasMeta = Object.hasOwn(input, 'date') || Object.hasOwn(input, 'verdict') || Object.hasOwn(input, 'export');
    const fields = checkVersionState(input, '', { allowNull: true, requireOne: !hasMeta && !why, branchExists, playOf: (o, f) => answerPlay(project, o, f), aboutOf: (x, f) => aboutOf(project, x, f), currentlyHeld: bs?.held != null });
    if (fields.held_options) {
      const s = check();
      songsInside(project, fields.held_options, { about: fields.held_about ?? (fields.held ? null : JSON.parse(bs?.held_about ?? 'null')), branch: b.id }, 'held_options', s);
      s.done();
    }
    if (Object.hasOwn(input, 'date')) fields.date = checkVersionDate(input.date, 'date', { allowNull: true });
    if (Object.hasOwn(input, 'verdict')) fields.verdict = checkVersionVerdict(input.verdict, 'verdict', { allowNull: true });
    if (Object.hasOwn(input, 'export')) {
      fields.export = checkVersionExport(input.export, 'export', { allowNull: true, owner: env.type === 'owner', exportExists, assetExists });
    }
    if (why) fields.why = why;
    if (!Object.keys(fields).length) {
      throw new Refusal({ field: 'version_state', fix: 'give at least one of why, state, built_s, row, held, held_options, held_about, date, verdict or export.' });
    }
    return { branch: b.id, class: cls, payload: { branch: b.id, ...fields } };
  }

  function checkVersionHoldInput(project, action, input) {
    const validActions = ['answer', 'lift', 'decline'];
    if (!validActions.includes(action)) throw new Refusal({ field: 'action', fix: `action is one of ${validActions.join(', ')}.` });
    const opName = `hold_${action}`;
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
      throw new Refusal({ field: opName, fix: `${opName} is {"project", "branch"${action === 'answer' ? ', "text" | "option"' : ', "text"?'}}.` });
    }
    const allowed = action === 'answer' ? ['op', 'project', 'branch', 'text', 'option', 'class'] : ['op', 'project', 'branch', 'text', 'class'];
    const bad = unknownFields(input, allowed, { what: opName });
    if (bad.length) throw new Refusal(bad);
    if (!isStr(input.branch) || !/^b\d+$/.test(input.branch)) {
      throw new Refusal({ field: 'branch', fix: 'branch is a version id ("b12"): read the story for its held versions.' });
    }
    const b = get('SELECT id, project, author, class, data FROM branches WHERE id = ?', input.branch);
    if (!b || b.project !== project) {
      throw new Refusal({ field: 'branch', fix: `version ${input.branch} does not exist in project ${project}.` }, 404);
    }
    const readHeld = () => {
      const st = get('SELECT * FROM branch_states WHERE branch = ?', b.id);
      const bData = JSON.parse(b.data);
      const heldText = st ? st.held : (bData.held ?? null);
      const heldOpts = st ? json(st.held_options) : (bData.held_options ?? null);
      const heldBy = st?.held_by ?? st?.author ?? b.author;
      const heldClass = st?.held_class ?? b.class;
      return { st, heldText, heldOpts, heldBy, heldClass };
    };
    const now = readHeld();
    if (now.heldText === null || now.heldText === undefined) {
      throw new Refusal({ field: 'branch', fix: `version ${b.id} is not held.` }, 409);
    }
    const c = check();
    const clsAsked = c.cls(input.class);
    const text = c.text(input.text, 'text', { max: 4000 });
    let option;
    let optionLabel;
    if (action === 'answer') {
      if (input.option !== undefined && input.option !== null) {
        if (!isStr(input.option) || !OPTION_ID.test(input.option)) {
          c.fail('option', 'option is the id of one of the hold\'s options.');
        } else if (!Array.isArray(now.heldOpts) || !now.heldOpts.length) {
          c.fail('option', `${b.id} has no hold options: send text to answer this hold.`);
        } else {
          const hit = now.heldOpts.find((o) => o.id === input.option);
          if (!hit) c.fail('option', `option is one of ${now.heldOpts.map((o) => o.id).join(', ')}.`);
          else { option = hit.id; optionLabel = hit.label; }
        }
      }
      if (!text && option === undefined) {
        c.fail('text', 'give text or option to answer this hold.');
      }
    }
    c.done();
    const cls = [b.class, now.heldClass, clsAsked].includes('P') ? 'P' : 'D';
    const to = now.heldBy && now.heldBy !== 'owner' ? now.heldBy : (b.author !== 'owner' ? b.author : null);
    const payload = {
      action,
      branch: b.id,
      held_was: now.heldText,
      ...(to ? { to } : {}),
      ...(option !== undefined ? { option, option_label: optionLabel } : {}),
      ...(text ? { text } : {}),
    };
    const checkHeld = (earlier = []) => {
      if (earlier.some((e) => e.kind === 'version_hold' && e.project === project && e.payload?.branch === b.id)) {
        throw new Refusal({ field: 'ops', fix: `this batch acts on the hold of ${b.id} twice: keep one.` }, 409);
      }
      const again = readHeld();
      if (again.heldText === null || again.heldText === undefined) {
        throw new Refusal({ field: 'branch', fix: `version ${b.id} is no longer held.` }, 409);
      }
      if (option !== undefined && (!Array.isArray(again.heldOpts) || !again.heldOpts.some((o) => o.id === option))) {
        throw new Refusal({ field: 'option', fix: `the hold options on ${b.id} changed since this action was begun: read the story again.` }, 409);
      }
    };
    return { branch: b.id, class: cls, payload, check: checkHeld };
  }

  // The newest file for Final Cut Pro cut0 wrote of each version, by version: an export names the
  // version it is of (door-tools.mjs export_fcpxml), and the version's own record is not written again.
  // Read on from the last export seen, once for a whole list.
  const files = new Map();
  function filesOf(project) {
    if (!files.has(project)) files.set(project, { last: 0, newest: new Map() });
    const f = files.get(project);
    for (const r of all("SELECT id, event, json_extract(data, '$.version') AS version FROM exports WHERE project = ? AND event > ? ORDER BY event", project, f.last)) {
      f.last = r.event;
      if (r.version) f.newest.set(r.version, r.id);
    }
    return f.newest;
  }
  // What a version was exported as: as it was said of the version, and the newest file cut0 wrote of it.
  function exportOf(file, said) {
    return file && !(said?.id && Number(said.id.slice(1)) > Number(file.slice(1))) ? { ...said, id: file } : said;
  }

  // kids, st, made: the ids of the versions made from it, its state and the files written of its
  // project's versions, when a list read them all at once. What it plays is what it plays now
  // (version-shots.mjs), not what its record held when it was made.
  function branchOut(row, kids = null, st = undefined, made = null) {
    if (!row) return null;
    // Its scene as the view resolved it, not as its payload named it (an id, a name, or a part).
    const { part: _p, part_label: _l, scene_name: _n, scene: _s, scene_ref: _sr, new_part: _np, request: _req, owner: _own, ...b } = JSON.parse(row.data);
    const children = kids ?? all('SELECT id FROM branches WHERE parent = ? ORDER BY event', row.id).map((r) => r.id);
    const stateRow = st === undefined ? (get('SELECT * FROM branch_states WHERE branch = ?', row.id) ?? null) : st;
    const state = stateRow ? stateRow.state : (b.state ?? null);
    const built_s = stateRow ? stateRow.built_s : (b.built_s ?? null);
    const rowText = stateRow ? stateRow.row : (b.row ?? null);
    const held = stateRow ? stateRow.held : (b.held ?? null);
    const held_options = stateRow ? json(stateRow.held_options) : (b.held_options ?? null);
    const held_about = stateRow ? json(stateRow.held_about) : (b.held_about ?? null);
    const held_by = held !== null ? (stateRow?.held_by ?? stateRow?.author ?? row.author) : null;
    const held_time = held !== null ? (stateRow?.held_time ?? stateRow?.time ?? row.time) : null;
    const hold_response = stateRow ? json(stateRow.hold_response) : null;
    const declined = stateRow ? stateRow.declined_event !== null : false;
    const date = stateRow ? (stateRow.version_date ?? null) : (b.date ?? null);
    const verdict = stateRow
      ? json(stateRow.verdict)
      : (b.verdict ? { status: b.verdict.status ?? null, text: b.verdict.text ?? null, by: row.author, verified: row.author === 'owner', at: row.time, event: row.event } : null);
    const exportRef = exportOf((made ?? filesOf(row.project)).get(row.id) ?? null, stateRow ? json(stateRow.export_ref) : (b.export ?? null));
    const plays = ctx.versionShots().playing(row.id, row.project, b);
    const since = verdict && Number.isInteger(verdict.event) ? sinceSaid(ctx.versionShots().changedSince(row.id, saidWhen(verdict.event)), verdict.by) : null;
    return {
      id: row.id, uri: `cut0://branch/${row.id}`, project: row.project, time: row.time, author: row.author, class: row.class, scene: row.scene,
      ...b, ...(plays ? { ranges: plays.ranges, duration_s: plays.duration_s } : {}),
      state: state === 'not built' && plays?.ranges.length ? 'done' : state, built_s, row: rowText, held,
      date,
      verdict: since ? { ...verdict, changed_since: since } : verdict,
      export: exportRef,
      ...(held_options ? { held_options } : {}),
      ...(held_about ? { held_about } : {}),
      ...(held_by ? { held_by, held_time } : {}),
      ...(hold_response ? { hold_response } : {}),
      ...(declined ? { declined: true } : {}),
      children,
    };
  }

  return {
    aboutOf,
    checkBranch,
    checkVersionStateInput,
    checkVersionHoldInput,
    branchOut,
    versionStateDraft(env, project, input) {
      needProject(project);
      const v = checkVersionStateInput(env, project, input);
      return { kind: 'version_state', project, ref: v.branch, about: null, class: v.class, payload: v.payload };
    },
    versionHoldDraft(env, project, action, input) {
      needProject(project);
      const h2 = checkVersionHoldInput(project, action, input);
      return { kind: 'version_hold', project, ref: h2.branch, about: null, class: h2.class, payload: h2.payload, check: h2.check };
    },
    // movedTo: the part its file's version stands in from now on (scenes.mjs leaveScene). No field of the input.
    setVersionState(env, project, input, { movedTo = null } = {}) {
      needProject(project);
      const v = checkVersionStateInput(env, project, input);
      return tx(() => {
        const ev = append({ ...env, project, ref: v.branch, class: v.class }, 'version_state', { ...v.payload, ...(movedTo ? { moved_to: movedTo } : {}) });
        return { id: v.branch, event: ev.id };
      });
    },
    branchStateRow: (id) => get('SELECT * FROM branch_states WHERE branch = ?', id) ?? null,
    branchStateRows: (project) => all('SELECT * FROM branch_states WHERE project = ?', project),
    addBranch(env, project, input) {
      needProject(project);
      const b = checkBranch(env, project, input);
      return tx(() => {
        if (b.payload.src) {
          const seen = get('SELECT id FROM branches WHERE project = ? AND src = ?', project, b.payload.src);
          if (seen) return { id: seen.id, duplicate: true };
        }
        const about = b.payload.ranges[0];
        return { id: append({ ...env, project, ref: (id) => `b${id}`, class: b.class, about: about ? { asset: about.asset, in: about.in, out: about.out } : undefined, derived: b.payload.parent ? [b.payload.parent] : [] }, 'branch', b.payload).ref, duplicate: false };
      });
    },
    // newPart: the scene may be a name no scene has, and the version makes it. No field of the input.
    // whole: a film made outside cut0 is one version of all of it, beside the parts it has here.
    branchDraft(env, project, input, { newPart = false, whole = false } = {}) {
      needProject(project);
      if (!input || typeof input !== 'object' || Array.isArray(input)) {
        throw new Refusal({ field: 'version', fix: 'version is {"project", "scene", "label"?, "direction"?, "parent"?, "state"?, "planned_s"?, "ranges"?}.' });
      }
      if (input.scene === undefined || input.scene === null) {
        throw new Refusal({ field: 'scene', fix: 'add scene: a live scene id or key in this project.' });
      }
      const sc = ctx.sceneFor(project, input.scene, 'scene');
      if (!sc?.id && !(newPart && sc?.name)) {
        throw new Refusal({ field: 'scene', fix: `no scene ${JSON.stringify(input.scene)} in project ${project}.` }, 404);
      }
      const sceneId = sc.id ?? null;
      const checkLeaf = () => {
        if (!sceneId || (whole && sceneId === FILM)) return;
        const live = sceneId === FILM || !!get("SELECT 1 FROM scenes WHERE project = ? AND id = ? AND status = 'live'", project, sceneId);
        if (!live) throw new Refusal({ field: 'scene', fix: `scene ${sceneId} is no longer live in project ${project}.` }, 409);
        const child = sceneId === FILM
          ? get("SELECT 1 FROM scenes WHERE project = ? AND status = 'live' AND id <> ? LIMIT 1", project, FILM)
          : get("SELECT 1 FROM scenes WHERE project = ? AND parent = ? AND status = 'live' LIMIT 1", project, sceneId);
        if (child) {
          throw new Refusal({ field: 'scene', fix: `scene ${sceneId} plays scenes inside it: add a version to a scene with no scenes inside it.` }, 409);
        }
      };
      checkLeaf();
      const hasRanges = Array.isArray(input.ranges) && input.ranges.length > 0;
      const existingCount = get('SELECT count(*) AS n FROM branches WHERE project = ? AND scene = ?', project, sceneId)?.n ?? 0;
      const defaultLabel = typeof input.direction === 'string' && input.direction.trim()
        ? input.direction.trim().slice(0, 300)
        : `Version ${existingCount + 1}`;
      const normalized = {
        ...input,
        scene: sceneId ?? sc.name,
        label: input.label !== undefined && input.label !== null ? input.label : defaultLabel,
        state: input.state !== undefined ? input.state : (hasRanges ? 'done' : 'not built'),
      };
      const b = checkBranch(env, project, normalized);
      const about = b.payload.ranges[0];
      return {
        kind: 'branch', project, ref_prefix: 'b',
        about: about ? { asset: about.asset, in: about.in, out: about.out } : null,
        derived: b.payload.parent ? [b.payload.parent] : [],
        class: b.class, payload: { ...b.payload, ...(sceneId ? {} : { new_part: true }) }, check: checkLeaf,
      };
    },
    getBranch: (id) => branchOut(get('SELECT * FROM branches WHERE id = ?', id)),
    listBranches({ project, scene } = {}) {
      const inside = scene && project ? ctx.scenesUnder(project, scene) : null;
      const rows = all(`SELECT * FROM branches WHERE 1 = 1 ${project ? 'AND project = ?' : ''} ORDER BY event`, ...(project ? [project] : []));
      const states = new Map(all(`SELECT * FROM branch_states WHERE 1 = 1 ${project ? 'AND project = ?' : ''}`, ...(project ? [project] : [])).map((r) => [r.branch, r]));
      const kids = new Map();
      for (const r of rows) if (r.parent) kids.set(r.parent, [...(kids.get(r.parent) ?? []), r.id]);
      const made = new Map([...new Set(rows.map((r) => r.project))].map((p) => [p, filesOf(p)]));
      return rows.filter((r) => !inside || inside.has(r.scene)).map((r) => branchOut(r, kids.get(r.id) ?? [], states.get(r.id) ?? null, made.get(r.project)));
    },
  };
}
