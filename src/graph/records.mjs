// Concepts, links, build steps, actions, guides, practice, reveals, vocabulary, and graphStore assembly.
import { Refusal, isStr, isNum, unknownFields } from '../refusal.mjs';
import { STEP_REQUIRED, ASSET_ID, insideFolder, parseSubject, readTime, round6 } from '../records.mjs';
import { FILM } from '../scenes.mjs';
import { MOST_MEDIA_ITEMS } from '../limits.mjs';
import { MOST_ABOUT } from '../question-fields.mjs';
import { lengthNamed } from '../question-media.mjs';
import { rangeOf } from '../preview-plan.mjs';
import {
  LINK_RELATIONS, PRACTICE_STATES, FADES,
  sha, json, SLUG, check, timeOn,
} from './schema.mjs';
import { hears, hearsMaker } from '../own-film.mjs';
import { createPrecedentStore } from './precedents.mjs';
import { createBranchStore } from './branches.mjs';
import { backOf, createWithdrawals } from './withdraw.mjs';

export function graphStore(ctx) {
  const { db, tx, append, needProject } = ctx;
  const get = (sql, ...a) => db.prepare(sql).get(...a);
  const all = (sql, ...a) => db.prepare(sql).all(...a);
  const assetOf = (project) => (id) => ctx.assetIn(project, id);
  const decisionRow = (id) => get('SELECT * FROM decisions WHERE id = ?', id);
  // A word an agent added while it worked on a film is told to those who hear of that film (own-film.mjs).
  const conceptAny = (id) => get('SELECT * FROM concepts WHERE id = ?', id);
  const conceptHeard = (row) => hearsMaker(db, row.author);
  const conceptRow = (id) => { const row = conceptAny(id); return row && conceptHeard(row) ? row : undefined; };
  const conceptRows = () => all('SELECT * FROM concepts ORDER BY id').filter(conceptHeard);
  const conceptId = (v) => (typeof v === 'string' ? v.replace(/^cut0:\/\/concept\//, '') : v);
  // The scene a record names (scenes.mjs): { scene } of a live one, { scene_name } of one it makes.
  function sceneField(project, input, c) {
    if (input.part !== undefined) c.fail('part', 'a record names its scene with scene: a scene\'s id or key from cut0://story/<project>, or a new scene\'s name.');
    try {
      const s = ctx.sceneFor(project, input.scene, 'scene');
      return !s ? {} : s.id ? { scene: s.id } : { scene_name: s.name };
    } catch (e) {
      if (!(e instanceof Refusal)) throw e;
      c.problems.push(...e.problems);
      return {};
    }
  }

  // Optional planned_after on a decision or branch: "start" or a live scene id/key in this project.
  function plannedAfterField(project, input, scene, c) {
    if (input.planned_after === undefined || input.planned_after === null) return {};
    if (input.planned_after === 'start') return { planned_after: 'start' };
    try {
      const s = ctx.sceneFor(project, input.planned_after, 'planned_after');
      if (!s?.id) {
        c.fail('planned_after', `no scene ${JSON.stringify(input.planned_after)} in project ${project}: give a live scene id or key, or "start".`);
        return {};
      }
      if (s.id === FILM) {
        c.fail('planned_after', 'planned_after is a scene inside the film, or "start".');
        return {};
      }
      if (scene.scene && s.id === scene.scene) {
        c.fail('planned_after', 'a scene cannot be planned after itself.');
        return {};
      }
      return { planned_after: s.id };
    } catch (e) {
      if (!(e instanceof Refusal)) throw e;
      c.problems.push(...e.problems);
      return {};
    }
  }
  function mediaList(project, list, field, c, { extraFields = [] } = {}) {
    return c.list(list, field, { max: MOST_MEDIA_ITEMS }).map((m, i) => {
      try {
        const s = parseSubject(m, { project, getAsset: assetOf(project), extraFields }, `${field}[${i}]`);
        return s.about ? s : c.fail(`${field}[${i}]`, 'give an asset or a range, not the whole project.');
      } catch (e) { c.problems.push(...e.problems); return null; }
    }).filter(Boolean);
  }
  // under: the song of an answer, which plays under pictures and may say where in them it starts (at).
  function song(project, s, field, c, { under = false } = {}) {
    if (s === undefined || s === null) return undefined;
    if (typeof s !== 'object' || Array.isArray(s)) return c.fail(field, `${field} is {"asset": "<song asset id>", "song_in": seconds into the song, "film_in": seconds into the film}.`);
    c.problems.push(...unknownFields(s, ['asset', 'song_in', 'film_in', ...(under ? ['at'] : [])], { prefix: field, what: 'song' }));
    const a = typeof s.asset === 'string' && ASSET_ID.test(s.asset) ? assetOf(project)(s.asset) : null;
    if (!a || !['audio', 'video'].includes(a.type)) return c.fail(`${field}.asset`, `asset ${JSON.stringify(s.asset)} is not a sound or video asset of project ${project}.`);
    const songIn = timeOn(a, s.song_in ?? 0, `${field}.song_in`, c);
    const filmIn = readTime(s.film_in ?? 0);
    if (!filmIn) c.fail(`${field}.film_in`, `${field}.film_in is seconds into the film, e.g. 6 or "12/5".`);
    const at = under && s.at !== undefined && s.at !== null ? readTime(s.at) : null;
    if (under && s.at !== undefined && s.at !== null && !at) c.fail(`${field}.at`, `${field}.at is seconds into the pictures it plays under, where it starts, e.g. 6 or "12/5".`);
    return songIn && filmIn ? { asset: a.id, song_in: songIn, film_in: filmIn.toString(), song_in_s: round6(readTime(songIn).toNumber()), film_in_s: round6(filmIn.toNumber()), ...(at ? { at: at.toString(), at_s: round6(at.toNumber()) } : {}) } : undefined;
  }
  // What an answer plays (question-media.mjs): its media and its song, checked as a decision's options are.
  function answerPlay(project, o, field) {
    const c = check();
    const media = mediaList(project, o.media, `${field}.media`, c).map((s) => s.subject);
    const sg = song(project, o.song, `${field}.song`, c, { under: true });
    c.done();
    return { ...(media.length ? { media } : {}), ...(sg ? { song: sg } : {}) };
  }
  // An answer's song starts while the pictures it plays under still play: the answer's own, else those
  // the question is about, else the version it is asked of. A length nobody can tell refuses nothing.
  function songsInside(project, options, { about = null, branch = null }, field, c) {
    const asset = assetOf(project);
    const versionLength = (id) => { const b = br.getBranch(id); return b?.ranges?.length && b.duration_s > 0 ? readTime(b.duration_s) : null; };
    const under = () => (about?.length ? lengthNamed(about, asset) : branch ? versionLength(branch) : null);
    for (const [i, o] of (options ?? []).entries()) {
      const at = o?.song?.at ? readTime(o.song.at) : null;
      if (!at) continue;
      const own = o.media?.some((m) => { const a = asset(rangeOf(m)?.asset); return a && a.type !== 'audio'; });
      const length = own ? lengthNamed(o.media, asset) : o.branch ? versionLength(o.branch) : under();
      if (length && at.cmp(length) >= 0) c.fail(`${field}[${i}].song.at`, `the pictures it plays under are ${round6(length.toNumber())} s long, so a song starting at ${round6(at.toNumber())} s is never heard: at is seconds into those pictures.`);
    }
  }
  // What a question is about: a range, or a few, each an address.
  function aboutList(project, list, field, c) {
    if (list === undefined || list === null) return [];
    if (Array.isArray(list) && list.length > MOST_ABOUT) return c.fail(field, `${field} is at most ${MOST_ABOUT} ranges: the shots the question is about.`) ?? [];
    return mediaList(project, list, field, c).map((s) => s.subject);
  }
  function sourceKey(source, c, field = 'source') {
    if (source === undefined || source === null) return { source: undefined, src: null };
    if (typeof source !== 'object' || Array.isArray(source) || !Object.values(source).every((v) => ['string', 'number'].includes(typeof v) && String(v).length <= 300)) {
      return c.fail(field, `${field} says where this came from: an object of short texts, e.g. {"system": "board", "id": "p13"}.`) ?? { source: undefined, src: null };
    }
    return { source, src: source.id !== undefined ? `${source.system ?? 'other'}:${source.id}` : null };
  }
  const liveDecision = (project, id, field, c) => {
    const row = typeof id === 'string' ? decisionRow(id) : null;
    if (!row || row.project !== project) return c.fail(field, `decision ${JSON.stringify(id)} does not exist in project ${project}: find open decisions with find {"type": "decision"}.`);
    if (row.superseded_by && !backOf(row, JSON.parse(row.data)).superseded_by) return c.fail(field, `decision ${id} was taken back by the one who asked: nobody needs to answer it.`);
    if (row.superseded_by) return c.fail(field, `decision ${id} has a newer version, ${row.superseded_by}: answer that one.`);
    return { ...row, data: JSON.parse(row.data) };
  };

  const h = { get, all, assetOf, decisionRow, conceptRow, conceptId, sceneField, plannedAfterField, mediaList, song, answerPlay, songsInside, aboutList, sourceKey, liveDecision };
  const prec = createPrecedentStore(ctx, h);
  const br = createBranchStore(ctx, h);
  const back = createWithdrawals(ctx, prec);

  function checkConcept(env, input) {
    const c = check();
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Refusal({ field: 'concept', fix: 'a concept is an object: {"id", "prefLabel", "altLabel", "definition", "broader", "related"}.' });
    const strict = env.type !== 'owner';
    if (strict) {
      c.problems.push(...unknownFields(input, [
        'id', 'prefLabel', 'altLabel', 'definition', 'scopeNote', 'broader', 'related', 'app_steps', 'sources', 'feels_like', 'measurable',
      ], { what: 'concept' }));
    }
    if (!(typeof input.id === 'string' && SLUG.test(input.id) && input.id.length <= 64)) c.fail('id', 'id is lowercase words joined by dashes, e.g. "j-cut".');
    const prefLabel = c.text(input.prefLabel, 'prefLabel', { required: true, max: 120, fix: 'add prefLabel: the usual name, e.g. "J-cut".' });
    const altLabel = c.list(input.altLabel, 'altLabel', { max: 20 }).map((s, i) => c.text(s, `altLabel[${i}]`, { required: true, max: 120 })).filter(Boolean);
    const definition = c.text(input.definition, 'definition', { required: true, max: 2000, fix: 'add definition: one or two plain sentences.' });
    const scopeNote = c.text(input.scopeNote, 'scopeNote', { max: 2000 });
    const rel = (k) => c.list(input[k], k, { max: 30 }).map(conceptId).filter((id, i) => {
      if (typeof id !== 'string' || !conceptRow(id)) return c.fail(`${k}[${i}]`, `concept ${JSON.stringify(id)} does not exist: add it first, or link it later.`) ?? false;
      return true;
    });
    const broader = rel('broader');
    const related = rel('related');
    const appSteps = c.list(input.app_steps, 'app_steps', { max: 5 }).map((a, i) => {
      const f = `app_steps[${i}]`;
      if (!a || typeof a !== 'object' || Array.isArray(a)) return c.fail(f, 'each app_steps item is {"app", "version"?, "steps"?}.');
      if (strict) c.problems.push(...unknownFields(a, ['app', 'version', 'steps'], { prefix: f, what: 'app_steps item' }));
      const app = c.text(a.app, `${f}.app`, { required: true, max: 80 });
      const version = c.text(a.version, `${f}.version`, { max: 40 });
      const steps = c.list(a.steps, `${f}.steps`, { max: 30 }).map((s, j) => c.text(s, `${f}.steps[${j}]`, { required: true, max: 1000 })).filter(Boolean);
      return app ? { app, ...(version ? { version } : {}), steps } : null;
    }).filter(Boolean);
    const sources = c.list(input.sources, 'sources', { max: 20 }).filter((u, i) => {
      let ok = false;
      try { ok = typeof u === 'string' && new URL(u).protocol === 'https:'; } catch { ok = false; }
      return ok || (c.fail(`sources[${i}]`, 'sources are https URLs.') ?? false);
    });
    const feels = c.list(input.feels_like, 'feels_like', { max: 12 }).map((f, i) => {
      if (f && typeof f === 'object' && !Array.isArray(f) && strict) {
        c.problems.push(...unknownFields(f, ['word', 'status'], { prefix: `feels_like[${i}]`, what: 'feels_like item' }));
      }
      const word = c.text(typeof f === 'string' ? f : f?.word, `feels_like[${i}]`, { required: true, max: 60 });
      return word ? { word, status: f?.status === 'confirmed' ? 'confirmed' : 'hypothesis' } : null;
    }).filter(Boolean);
    const measurable = c.oneOf(input.measurable, 'measurable', ['now', 'model', 'human']);
    c.done();
    const payload = {
      id: input.id, prefLabel, altLabel, definition, ...(scopeNote ? { scopeNote } : {}), broader, related,
      ...(appSteps.length ? { app_steps: appSteps } : {}), ...(sources.length ? { sources } : {}), ...(feels.length ? { feels_like: feels } : {}),
      ...(measurable ? { measurable } : {}),
    };
    return { ...payload, digest: sha(JSON.stringify(payload)).slice(0, 16) };
  }

  // A link from a record, an asset or a range to a concept.
  function checkLink(env, project, input) {
    const c = check();
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Refusal({ field: 'link', fix: 'a link is {"from", "to", "relation"}: from a range, asset or record to a concept id.' });
    const strict = env.type !== 'owner';
    if (input.retracts !== undefined) {
      if (strict) {
        const bad = unknownFields(input, ['retracts'], { what: 'link retraction' });
        if (bad.length) throw new Refusal(bad);
      }
      const row = typeof input.retracts === 'string' ? get('SELECT * FROM concept_links WHERE id = ?', input.retracts) : null;
      if (!row) throw new Refusal({ field: 'retracts', fix: `link ${JSON.stringify(input.retracts)} does not exist.` }, 404);
      if (row.retracted_by) throw new Refusal({ field: 'retracts', fix: `link ${row.id} was already retracted by ${row.retracted_by}.` });
      if (env.actor !== 'owner' && row.author !== env.actor) throw new Refusal({ field: 'retracts', fix: `link ${row.id} is ${row.author}'s; you retract only your own links. The owner retracts any.` }, 403);
      return { project: row.project, class: row.class, payload: { retracts: row.id } };
    }
    if (strict) c.problems.push(...unknownFields(input, ['from', 'to', 'relation', 'note', 'confidence', 'class'], { what: 'link' }));
    const to = conceptId(input.to);
    if (typeof to !== 'string' || !conceptRow(to)) c.fail('to', `to is a concept id, e.g. "j-cut": find concepts with find {"type": "concept", "text": "..."}.`);
    const relation = c.oneOf(input.relation, 'relation', LINK_RELATIONS, { required: true });
    let from = null;
    let linkProject = project;
    const f = input.from;
    const m = typeof f === 'string' ? /^cut0:\/\/(concept|decision|precedent|branch|step|guide|claim|post)\/([^/]+)$/.exec(f) : null;
    if (m) {
      const [, type, id] = m;
      const table = { concept: 'concepts', decision: 'decisions', precedent: 'precedents', branch: 'branches', step: 'steps', guide: 'guides', claim: 'claims', post: 'posts' }[type];
      const row = get(`SELECT * FROM ${table} WHERE id = ?`, id);
      if (!row) c.fail('from', `${f} does not exist.`);
      else if (type === 'concept') { from = f; linkProject = null; } else if (row.project !== project) c.fail('from', `${f} is not in project ${project}.`);
      else from = f;
      if (type === 'concept' && relation && !['broader', 'narrower', 'related'].includes(relation)) c.fail('relation', 'between two concepts the relation is broader, narrower or related.');
      if (type !== 'concept' && relation && !['uses', 'example'].includes(relation)) c.fail('relation', `from a ${type} the relation is "uses" (it uses the technique) or "example".`);
    } else if (f !== undefined) {
      try {
        const s = parseSubject(f, { project, getAsset: assetOf(project), getScene: ctx.sceneFor ? (val, fld) => ctx.sceneFor(project, val, fld) : null }, 'from');
        if (s.scene) {
          from = s.subject;
          if (relation && !['uses', 'example'].includes(relation)) c.fail('relation', 'from a scene the relation is "uses" (it uses the technique) or "example".');
        } else if (!s.about) {
          c.fail('from', 'link an asset, a range, a scene or a record, not the whole project.');
        } else {
          from = s.subject;
          if (relation && !['example', 'uses'].includes(relation)) c.fail('relation', 'from an asset or a range the relation is "example" or "uses".');
        }
      } catch (e) { c.problems.push(...e.problems); }
    } else c.fail('from', 'add from: a range ("cut0://range/<asset>/<in>-<out>"), an asset, a scene, or a record address ("cut0://step/s4").');
    if (from && from === `cut0://concept/${to}`) c.fail('to', 'a concept does not link to itself.');
    const note = c.text(input.note, 'note', { max: 1000 });
    if (input.confidence !== undefined && !(isNum(input.confidence) && input.confidence >= 0 && input.confidence <= 1)) c.fail('confidence', 'confidence is a number from 0 to 1.');
    const cls = c.cls(input.class);
    c.done();
    return { project: linkProject, class: cls, payload: { from, to, relation, ...(note ? { note } : {}), ...(isNum(input.confidence) ? { confidence: input.confidence } : {}) } };
  }

  function stepFields(s, f, c, { project, guide = false, strict = false } = {}) {
    const out = {};
    out.do = c.text(s.do, `${f}.do`, { required: true, max: 2000, fix: 'add do: what was done, in the tool\'s own words.' });
    for (const k of ['why', 'check']) {
      const v = c.text(s[k], `${f}.${k}`, { max: 2000, required: true, fix: STEP_REQUIRED[k] });
      if (v) out[k] = v;
    }
    for (const k of ['panel', 'control', 'value', 'at']) { const v = c.text(s[k], `${f}.${k}`, { max: 300 }); if (v) out[k] = v; }
    const who = c.oneOf(s.who, `${f}.who`, ['owner', 'agent', 'together']);
    if (who) out.who = who;
    if (s.technique !== undefined) {
      const t = conceptId(s.technique);
      if (typeof t !== 'string' || !conceptRow(t)) c.fail(`${f}.technique`, `technique is a concept id, e.g. "j-cut": find concepts with find {"type": "concept"}.`);
      else out.technique = t;
    }
    const ev = c.refs(s.evidence, `${f}.evidence`);
    if (ev.length) out.evidence = ev;
    if (!guide) {
      const result = c.oneOf(s.result, `${f}.result`, ['ok', 'error', 'unverified', 'landed']);
      if (result) out.result = result;
      if (s.decision !== undefined) { const d = typeof s.decision === 'string' ? decisionRow(s.decision) : null; if (!d || d.project !== project) c.fail(`${f}.decision`, `decision ${JSON.stringify(s.decision)} is not in project ${project}.`); else out.decision = d.id; }
      if (s.branch !== undefined) { const b = typeof s.branch === 'string' ? get('SELECT id, project FROM branches WHERE id = ?', s.branch) : null; if (!b || b.project !== project) c.fail(`${f}.branch`, `branch ${JSON.stringify(s.branch)} is not in project ${project}.`); else out.branch = b.id; }
      if (s.film_range !== undefined && s.film_range !== null) {
        if (typeof s.film_range !== 'object' || Array.isArray(s.film_range)) c.fail(`${f}.film_range`, 'film_range is {"in", "out"} in exact seconds, with in >= 0 and out > in.');
        else {
          if (strict) c.problems.push(...unknownFields(s.film_range, ['in', 'out'], { prefix: f === 'step' ? 'film_range' : `${f}.film_range`, what: 'film_range' }));
          const a = readTime(s.film_range.in);
          const b = readTime(s.film_range.out);
          if (!a || !b || a.cmp(0) < 0 || b.cmp(a) <= 0) c.fail(`${f}.film_range`, 'film_range is {"in", "out"} in exact seconds, with in >= 0 and out > in.');
          else out.film_range = { in: a.toString(), out: b.toString(), in_s: round6(a.toNumber()), out_s: round6(b.toNumber()) };
        }
      }
      if (s.app !== undefined) {
        if (!s.app || typeof s.app !== 'object' || Array.isArray(s.app)) c.fail(`${f}.app`, 'app is {"name", "version"?}.');
        else {
          if (strict) c.problems.push(...unknownFields(s.app, ['name', 'version'], { prefix: f === 'step' ? 'app' : `${f}.app`, what: 'app' }));
          const app = c.text(s.app.name, `${f}.app.name`, { required: true, max: 80 });
          const version = c.text(s.app.version, `${f}.app.version`, { max: 40 });
          if (app) out.app = { name: app, ...(version ? { version } : {}) };
        }
      }
    }
    return out;
  }

  function checkAction(project, a, i) {
    const c = check();
    const f = `actions[${i}]`;
    if (!a || typeof a !== 'object' || Array.isArray(a)) throw new Refusal({ field: f, fix: 'an action is {"run", "seq", "time", "source", "tool", "summary", "result"}.' });
    c.problems.push(...unknownFields(a, [
      'run', 'seq', 'time', 'source', 'actor', 'app', 'target', 'tool', 'summary', 'value', 'timeline_t', 'result', 'evidence', 'step',
    ], { prefix: f, what: 'action' }));
    const out = {};
    out.run = c.text(a.run, `${f}.run`, { required: true, max: 200, fix: 'add run: the session or transcript id the action came from.' });
    if (!(Number.isInteger(a.seq) && a.seq >= 0)) c.fail(`${f}.seq`, 'seq is the action\'s order within its run: 0, 1, 2, ...');
    else out.seq = a.seq;
    if (a.time === undefined) c.fail(`${f}.time`, 'add time: when the action happened, e.g. "2026-01-31T16:34:00Z".');
    else out.time = c.time(a.time, `${f}.time`);
    const src = a.source;
    if (!src || typeof src !== 'object' || Array.isArray(src)) c.fail(`${f}.source`, 'source is {"kind": "claude-transcript" | "hook" | "door" | "stream-json" | "other", "line", "tool_use_id"}.');
    else {
      c.problems.push(...unknownFields(src, ['kind', 'line', 'tool_use_id'], { prefix: `${f}.source`, what: 'action source' }));
      const kind = c.oneOf(src.kind, `${f}.source.kind`, ['claude-transcript', 'hook', 'door', 'stream-json', 'other'], { required: true });
      out.source = { kind, ...(Number.isInteger(src.line) ? { line: src.line } : {}), ...(isStr(src.tool_use_id) ? { tool_use_id: src.tool_use_id.slice(0, 120) } : {}) };
    }
    for (const k of ['actor', 'app', 'target']) {
      if (a[k] === undefined) continue;
      if (!a[k] || typeof a[k] !== 'object' || Array.isArray(a[k]) || !Object.values(a[k]).every((v) => v === null || ['string', 'number'].includes(typeof v) || (Array.isArray(v) && v.every(isNum)))) {
        c.fail(`${f}.${k}`, `${k} is an object of short texts or numbers.`);
      } else out[k] = a[k];
    }
    out.tool = c.text(a.tool, `${f}.tool`, { required: true, max: 200 });
    out.summary = c.text(a.summary, `${f}.summary`, { required: true, max: 500, fix: 'add summary: one line saying what the action did.' });
    for (const k of ['value', 'timeline_t']) { const v = c.text(a[k], `${f}.${k}`, { max: 500 }); if (v) out[k] = v; }
    out.result = c.oneOf(a.result, `${f}.result`, ['ok', 'error', 'unverified'], { required: true });
    const ev = c.refs(a.evidence, `${f}.evidence`);
    if (ev.length) out.evidence = ev;
    if (a.step !== undefined) { const s = typeof a.step === 'string' ? get('SELECT id, project FROM steps WHERE id = ?', a.step) : null; if (!s || s.project !== project) c.fail(`${f}.step`, `step ${JSON.stringify(a.step)} is not in project ${project}.`); else out.step = s.id; }
    c.done();
    return out;
  }

  function checkGuide(env, project, input) {
    const c = check();
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Refusal({ field: 'guide', fix: 'a guide is {"title", "goal", "why", "subgoals": [{"label", "steps": [{"do", "why", "check"}]}]}.' });
    const strict = env.type === 'agent';
    if (strict) {
      c.problems.push(...unknownFields(input, ['title', 'goal', 'why', 'subgoals', 'supersedes', 'app', 'made', 'pitfalls', 'source_runs', 'outcome', 'class'], { what: 'guide' }));
    }
    const title = c.text(input.title, 'title', { required: true, max: 300 });
    const goal = c.text(input.goal, 'goal', { required: true, max: 2000, fix: 'add goal: what the guide gets done.' });
    const why = c.text(input.why, 'why', { required: true, max: 2000, fix: 'add why: why it matters for this film.' });
    let n = 0;
    const seen = new Set();
    const subgoals = c.list(input.subgoals, 'subgoals', { max: 30 }).map((sg, i) => {
      const f = `subgoals[${i}]`;
      if (!sg || typeof sg !== 'object' || Array.isArray(sg)) return c.fail(f, 'each subgoal is {"label", "predict", "why", "steps"}.');
      if (strict) c.problems.push(...unknownFields(sg, ['id', 'label', 'predict', 'why', 'why_source', 'steps'], { prefix: f, what: 'subgoal' }));
      const label = c.text(sg.label, `${f}.label`, { required: true, max: 300 });
      const out = { id: isStr(sg.id) ? sg.id.slice(0, 20) : String.fromCharCode(65 + (i % 26)), label };
      for (const k of ['predict', 'why']) { const v = c.text(sg[k], `${f}.${k}`, { max: 2000 }); if (v) out[k] = v; }
      const ws = c.list(sg.why_source, `${f}.why_source`, { max: 10 }).map((s, j) => c.text(s, `${f}.why_source[${j}]`, { required: true, max: 300 })).filter(Boolean);
      if (ws.length) out.why_source = ws;
      const steps = c.list(sg.steps, `${f}.steps`, { max: 60 });
      if (!steps.length) c.fail(`${f}.steps`, 'each subgoal has at least one step.');
      out.steps = steps.map((s, j) => {
        const g = `${f}.steps[${j}]`;
        if (!s || typeof s !== 'object' || Array.isArray(s)) return c.fail(g, 'each step is {"do", "why", "check", "panel", "control", "value", "at", "who", "technique"}.');
        if (strict) {
          c.problems.push(...unknownFields(s, ['n', 'do', 'why', 'check', 'panel', 'control', 'value', 'at', 'who', 'technique', 'evidence'], { prefix: g, what: 'guide step' }));
        }
        n = Number.isInteger(s.n) && s.n > 0 ? s.n : n + 1;
        if (seen.has(n)) c.fail(`${g}.n`, `step number ${n} is used twice.`);
        seen.add(n);
        return { n, ...stepFields(s, g, c, { project, guide: true, strict }) };
      }).filter(Boolean);
      return out;
    }).filter(Boolean);
    if (!subgoals.length && !c.problems.some((p) => p.field.startsWith('subgoals'))) c.fail('subgoals', 'add subgoals: at least one, each with steps.');
    let supersedes;
    if (input.supersedes !== undefined) {
      const g = typeof input.supersedes === 'string' ? get('SELECT * FROM guides WHERE id = ?', input.supersedes) : null;
      if (!g || g.project !== project) c.fail('supersedes', `guide ${JSON.stringify(input.supersedes)} is not in project ${project}.`);
      else if (g.author !== env.actor) c.fail('supersedes', `guide ${g.id} is ${g.author}'s; you supersede only your own guides.`);
      else if (g.superseded_by) c.fail('supersedes', `guide ${g.id} is already superseded by ${g.superseded_by}.`);
      else supersedes = g.id;
    }
    const extra = {};
    if (input.app !== undefined) {
      if (!input.app || typeof input.app !== 'object' || Array.isArray(input.app)) c.fail('app', 'app is {"name", "version"?}.');
      else {
        if (strict) c.problems.push(...unknownFields(input.app, ['name', 'version'], { prefix: 'app', what: 'app' }));
        const name = c.text(input.app.name, 'app.name', { required: true, max: 80 });
        const version = c.text(input.app.version, 'app.version', { max: 40 });
        if (name) extra.app = { name, ...(version ? { version } : {}) };
      }
    }
    // What came out of it: the clips, the tries before too, the working file or the folder that holds all of it by its place in the film's
    // folder, whether AI made them, and what makes it work, whatever it looks like. By it a thing they loved is told with how it was made
    // (loved.mjs), so it is said here and never guessed.
    if (input.made !== undefined) {
      const m = input.made;
      if (!m || typeof m !== 'object' || Array.isArray(m)) c.fail('made', 'made is {"clips": ["<asset id>"], "file"?: "3d/opening.blend", "ai_made": true or false, "principle"?: "what makes it work, in one sentence"}.');
      else {
        if (strict) c.problems.push(...unknownFields(m, ['clips', 'file', 'ai_made', 'principle'], { prefix: 'made', what: 'made' }));
        const clips = c.list(m.clips, 'made.clips', { max: 50 }).map((x, i) => {
          const id = String(x).replace(/^cut0:\/\/asset\//, '');
          return ctx.assetIn(project, id) ? id : c.fail(`made.clips[${i}]`, `${JSON.stringify(x)} is not in project ${project}: name a clip of this film by its id or its file name.`);
        }).filter(Boolean);
        if (!clips.length && !c.problems.some((p) => p.field.startsWith('made.clips'))) c.fail('made.clips', 'add clips: which clips of this film came out of it.');
        const file = c.text(m.file, 'made.file', { max: 300 });
        const at = file && insideFolder(file.replace(/(?<=[^/])\/+$/, ''));
        if (file && !at) c.fail('made.file', 'file is the working file, or the folder with all that made it, by its place inside the film\'s folder, like "3d/opening.blend". Copy it there first when it lies somewhere else.');
        const principle = c.text(m.principle, 'made.principle', { max: 300 });
        if (typeof m.ai_made !== 'boolean') c.fail('made.ai_made', 'say whether AI made these clips: true or false.');
        extra.made = { clips: [...new Set(clips)], ...(at ? { file: at } : {}), ai_made: m.ai_made, ...(principle ? { principle } : {}) };
      }
    }
    const pitfalls = c.list(input.pitfalls, 'pitfalls', { max: 20 }).map((p, i) => {
      if (!p || typeof p !== 'object' || Array.isArray(p)) return c.fail(`pitfalls[${i}]`, 'each pitfall is {"text", "evidence"?}.');
      if (strict) c.problems.push(...unknownFields(p, ['text', 'evidence'], { prefix: `pitfalls[${i}]`, what: 'pitfall' }));
      const t = c.text(p.text, `pitfalls[${i}].text`, { required: true, max: 1000 });
      const ev = c.refs(p.evidence, `pitfalls[${i}].evidence`);
      return t ? { text: t, ...(ev.length ? { evidence: ev } : {}) } : null;
    }).filter(Boolean);
    if (pitfalls.length) extra.pitfalls = pitfalls;
    const runs = c.list(input.source_runs, 'source_runs', { max: 20 }).map((r, i) => {
      if (!r || typeof r !== 'object' || Array.isArray(r)) return c.fail(`source_runs[${i}]`, 'each source_run is {"run", "from"?, "to"?}.');
      if (strict) c.problems.push(...unknownFields(r, ['run', 'from', 'to'], { prefix: `source_runs[${i}]`, what: 'source_run' }));
      const run = c.text(r.run, `source_runs[${i}].run`, { required: true, max: 200 });
      return run ? { run, ...(isStr(r.from) ? { from: r.from.slice(0, 100) } : {}), ...(isStr(r.to) ? { to: r.to.slice(0, 100) } : {}) } : null;
    }).filter(Boolean);
    if (runs.length) extra.source_runs = runs;
    if (input.outcome !== undefined) {
      if (!input.outcome || typeof input.outcome !== 'object' || Array.isArray(input.outcome)) c.fail('outcome', 'outcome is {"status"?, "measured"?, "open"?}.');
      else {
        if (strict) c.problems.push(...unknownFields(input.outcome, ['status', 'measured', 'open'], { prefix: 'outcome', what: 'outcome' }));
        const o = {};
        for (const k of ['status', 'measured', 'open']) { const v = c.text(input.outcome[k], `outcome.${k}`, { max: 2000 }); if (v) o[k] = v; }
        extra.outcome = o;
      }
    }
    const cls = c.cls(input.class);
    c.done();
    return { class: cls, payload: { title, goal, why, subgoals, ...extra, ...(supersedes ? { supersedes } : {}) } };
  }

  function checkPractice(env, project, input) {
    const c = check();
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Refusal({ field: 'practice', fix: 'practice is {"guide", "step", "state", "fade"?, "text"?}.' });
    if (env.type !== 'owner') {
      const bad = unknownFields(input, ['guide', 'step', 'state', 'fade', 'text'], { what: 'practice' });
      if (bad.length) throw new Refusal(bad);
    }
    const g = typeof input.guide === 'string' ? get('SELECT * FROM guides WHERE id = ?', input.guide) : null;
    if (!g || g.project !== project) throw new Refusal({ field: 'guide', fix: `guide ${JSON.stringify(input.guide)} is not in project ${project}.` }, 404);
    const steps = JSON.parse(g.data).subgoals.flatMap((sg) => sg.steps.map((s) => s.n));
    if (!steps.includes(input.step)) c.fail('step', `step is one of guide ${g.id}'s step numbers: ${steps.join(', ')}.`);
    const state = c.oneOf(input.state, 'state', PRACTICE_STATES, { required: true });
    const fade = c.oneOf(input.fade, 'fade', FADES);
    const text = c.text(input.text, 'text', { required: env.actor === 'relayed' || input.state === 'explained', max: 4000, fix: input.state === 'explained' ? 'add text: the owner\'s own explanation of the technique.' : 'add text: the owner\'s words saying how the step went.' });
    c.done();
    return { guide: g.id, payload: { guide: g.id, step: input.step, state, ...(fade ? { fade } : {}), ...(text ? { text } : {}), ...(env.relayed_by ? { relayed_by: env.relayed_by } : {}) } };
  }

  function conceptOut(row) {
    if (!row) return null;
    const c = JSON.parse(row.data);
    const links = all('SELECT * FROM concept_links WHERE (concept = ? OR from_uri = ?) AND retracted_by IS NULL ORDER BY event', row.id, `cut0://concept/${row.id}`).filter((l) => hears(l.project)).map(linkOut);
    const inv = { broader: 'narrower', narrower: 'broader', related: 'related' };
    const broader = new Set(c.broader);
    const narrower = new Set();
    const related = new Set(c.related);
    for (const l of links) {
      if (!l.from.startsWith('cut0://concept/')) continue;
      const other = l.to === row.id ? l.from.slice(15) : l.to;
      const rel = l.to === row.id ? inv[l.relation] : l.relation;
      ({ broader, narrower, related })[rel]?.add(other);
    }
    for (const r of conceptRows()) if (JSON.parse(r.data).broader?.includes(row.id)) narrower.add(r.id);
    return {
      id: row.id, uri: `cut0://concept/${row.id}`, time: row.time, author: row.author, ...c, digest: undefined,
      broader: [...broader], narrower: [...narrower], related: [...related],
      examples: links.filter((l) => l.relation === 'example' && l.to === row.id), used_by: links.filter((l) => l.relation === 'uses' && l.to === row.id),
    };
  }
  function linkOut(row) {
    return { id: row.id, time: row.time, project: row.project, author: row.author, by: row.actor_type === 'owner' ? 'owner' : 'agent', from: row.from_uri, to: row.concept, relation: row.relation, class: row.class, ...JSON.parse(row.data) };
  }
  function stepOut(row) { return row && { id: row.id, uri: `cut0://step/${row.id}`, project: row.project, time: row.time, author: row.author, class: row.class, ...JSON.parse(row.data) }; }
  // The concepts the owner has learned (levels.mjs skills), worked out once for each read of guides.
  const learnedNow = () => new Set((ctx.skills?.(hears) ?? []).filter((k) => k.learned).map((k) => k.concept));
  function guideOut(row, learned = learnedNow()) {
    if (!row) return null;
    const g = JSON.parse(row.data);
    const practice = all('SELECT * FROM practice WHERE guide = ? ORDER BY event', row.id).map((r) => ({ event: r.event, time: r.time, voice: r.author, ...JSON.parse(r.data) }));
    return { id: row.id, uri: `cut0://guide/${row.id}`, project: row.project, time: row.time, author: row.author, class: row.class, superseded_by: row.superseded_by, ...g, subgoals: fadeOf(g, practice, learned), practice };
  }
  // Backward fading: help on a step goes from full to hint to label to goal as the owner does that
  // technique unaided; a "stuck" puts it back to full. The last subgoal fades first, so no subgoal
  // shows less help than any of the owner's steps after it. Steps the agent does are not practised
  // by the owner, so they hold back no earlier subgoal. A subgoal whose every technique the owner
  // has learned (levels.mjs skills: done unaided in a later work than the one where it was first
  // met) starts at a hint whatever comes after it, unless they got stuck on it in this guide: full
  // help on a skill the owner has slows them down (the expertise reversal effect). Backward fading
  // governs every other subgoal.
  function fadeOf(g, practice, learned) {
    const stuck = new Set();
    const history = new Map();
    const keyOf = (s) => s.technique ?? `step:${s.n}`;
    const byN = new Map(g.subgoals.flatMap((sg) => sg.steps.map((s) => [s.n, s])));
    for (const p of practice) {
      const s = byN.get(p.step);
      if (!s) continue;
      const k = keyOf(s);
      const h = history.get(k) ?? 0;
      history.set(k, p.state === 'done-unaided' ? h + 1 : p.state === 'stuck' ? 0 : h);
      if (p.state === 'stuck') stuck.add(k);
    }
    const known = g.subgoals.map((sg) => {
      const ts = sg.steps.map((s) => s.technique).filter(Boolean);
      return ts.length > 0 && ts.every((t) => learned.has(t)) && !sg.steps.some((s) => stuck.has(keyOf(s)));
    });
    const atLeastHint = (i, l) => (known[i] ? Math.max(l, 1) : l);
    const levels = g.subgoals.map((sg, i) => sg.steps.map((s) => atLeastHint(i, Math.min(FADES.length - 1, history.get(keyOf(s)) ?? 0))));
    let cap = FADES.length - 1;
    for (let i = levels.length - 1; i >= 0; i--) {
      levels[i] = levels[i].map((l) => atLeastHint(i, Math.min(l, cap)));
      cap = Math.min(cap, ...levels[i].filter((l, j) => g.subgoals[i].steps[j].who !== 'agent'));
    }
    return g.subgoals.map((sg, i) => ({ ...sg, steps: sg.steps.map((s, j) => ({ ...s, fade: FADES[levels[i][j]] })) }));
  }


  return {
    addDecision: prec.addDecision,
    withdrawQuestion: back.withdrawQuestion,
    precedentDraft: prec.precedentDraft,
    addPrecedent: prec.addPrecedent,
    getDecision: prec.getDecision,
    listDecisions: prec.listDecisions,
    getPrecedent: prec.getPrecedent,
    listPrecedents: prec.listPrecedents,
    searchPrecedents: prec.searchPrecedents,
    standingFor: prec.standingFor,
    versionStateDraft: br.versionStateDraft,
    versionHoldDraft: br.versionHoldDraft,
    setVersionState: br.setVersionState,
    branchStateRow: br.branchStateRow,
    branchStateRows: br.branchStateRows,
    addBranch: br.addBranch,
    // What a version's question plays, checked for the film tool as for the door (film-parts.mjs).
    questionChecks: (project) => ({ playOf: (o, f) => answerPlay(project, o, f), aboutOf: (x, f) => br.aboutOf(project, x, f) }),
    branchDraft: br.branchDraft,
    getBranch: br.getBranch,
    listBranches: br.listBranches,
    practiceDraft(env, project, input) {
      needProject(project);
      const { guide, payload } = checkPractice(env, project, input);
      return { kind: 'practice', project, ref: guide, class: 'D', payload };
    },
    linkDraft(env, project, input) {
      if (project !== null && project !== undefined) needProject(project);
      const l = checkLink(env, project ?? null, input);
      return { kind: 'concept_link', project: l.project, ref_prefix: 'l', class: l.class, payload: l.payload };
    },
    // A new concept, or a new version of one: only its author (or the owner) changes a concept.
    // The same content again is not written twice.
    putConcept(env, input) {
      const c = checkConcept(env, input);
      const existing = conceptAny(c.id);
      if (existing && existing.digest === c.digest) return { id: c.id, changed: false };
      return tx(() => {
        const row = conceptAny(c.id);
        if (row && row.digest === c.digest) return { id: c.id, changed: false };
        if (row && row.author !== env.actor && env.type !== 'owner') {
          if (!conceptHeard(row)) throw new Refusal({ field: 'id', fix: `the id ${c.id} is taken: give the concept another one.` }, 409);
          throw new Refusal({ field: 'id', fix: `concept ${c.id} is ${row.author}'s; you change only your own concepts. Link to it, or add a new concept with "broader": ["${c.id}"].` }, 403);
        }
        append({ ...env, project: null, ref: c.id, class: 'D' }, 'concept', c);
        return { id: c.id, changed: true, created: !row };
      });
    },
    addLink(env, project, input) {
      if (project !== null) needProject(project);
      const l = checkLink(env, project, input);
      return tx(() => ({ id: append({ ...env, project: l.project, ref: (id) => `l${id}`, class: l.class }, 'concept_link', l.payload).ref }));
    },
    addStep(env, project, input) {
      needProject(project);
      const c = check();
      if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Refusal({ field: 'step', fix: 'a step is {"do", "why", "check"}.' });
      const strict = env.type !== 'owner';
      if (strict) {
        c.problems.push(...unknownFields(input, [
          'do', 'why', 'check', 'panel', 'control', 'value', 'at', 'who', 'technique', 'evidence',
          'result', 'decision', 'branch', 'film_range', 'app', 'class',
        ], { what: 'step' }));
      }
      const s = stepFields(input, 'step', c, { project, strict });
      const cls = c.cls(input.class);
      c.done();
      return tx(() => ({ id: append({ ...env, project, ref: (id) => `s${id}`, class: cls, derived: s.evidence ?? [] }, 'step', s).ref }));
    },
    // Steps an extractor saw between two versions of an edit, such as two backups of a Final Cut
    // library. Nobody said why they were taken, so they carry no why or check: who is "unknown",
    // and observed names the extractor's run and the two versions.
    addObservedSteps(env, project, list) {
      needProject(project);
      if (env.type !== 'extractor') throw new Refusal({ field: 'token', fix: 'observed steps come from an extractor.' }, 403);
      if (!Array.isArray(list)) throw new Refusal({ field: 'steps', fix: 'steps is a list.' });
      if (list.length > 20000) throw new Refusal({ field: 'steps', fix: `send at most 20000 observed steps at once; this had ${list.length}.` });
      const clean = list.map((s, i) => {
        const c = check();
        const f = `steps[${i}]`;
        const out = { do: c.text(s?.do, `${f}.do`, { required: true, max: 2000, fix: 'add do: what changed, in the tool\'s own words.' }) };
        for (const k of ['panel', 'control', 'value', 'at', 'action', 'change']) { const v = c.text(s?.[k], `${f}.${k}`, { max: 300 }); if (v) out[k] = v; }
        if (!s?.observed || typeof s.observed !== 'object' || !isStr(s.observed.run)) c.fail(`${f}.observed`, 'observed is {"run", "from", "to"}: the run that saw the step and the two versions it lies between.');
        else out.observed = { run: s.observed.run, from: s.observed.from ?? null, to: s.observed.to ?? null };
        if (s.app !== undefined) out.app = { name: String(s.app?.name ?? '').slice(0, 80), ...(s.app?.version ? { version: String(s.app.version).slice(0, 80) } : {}) };
        if (s.about !== undefined) {
          if (!s.about || typeof s.about !== 'object' || !ASSET_ID.test(String(s.about.asset))) c.fail(`${f}.about`, 'about is {"asset", "in", "out"} on one asset.');
          else out.about = { asset: s.about.asset, ...(s.about.in !== undefined ? { in: String(s.about.in), out: String(s.about.out) } : {}) };
        }
        if (s.detail !== undefined) {
          const size = Buffer.byteLength(JSON.stringify(s.detail) ?? '');
          if (size > 16 * 1024) c.fail(`${f}.detail`, `detail is ${size} bytes; the most is 16384.`);
          else out.detail = s.detail;
        }
        out.who = 'unknown';
        c.done();
        return out;
      });
      return tx(() => clean.map((s) => append({ ...env, project, ref: (id) => `s${id}`, class: 'D' }, 'step', s).ref));
    },
    // Actions come in bulk from a transcript or a hook; one already recorded (same run and seq) is skipped.
    addActions(env, project, list) {
      needProject(project);
      if (!Array.isArray(list) || !list.length) throw new Refusal({ field: 'actions', fix: 'actions is a list of one or more actions.' });
      if (list.length > 5000) throw new Refusal({ field: 'actions', fix: `send at most 5000 actions at once; this had ${list.length}.` });
      const clean = list.map((a, i) => checkAction(project, a, i));
      return tx(() => {
        const ids = [];
        let skipped = 0;
        for (const a of clean) {
          if (get('SELECT 1 FROM actions WHERE project = ? AND run = ? AND seq = ?', project, a.run, a.seq)) { skipped++; continue; }
          ids.push(append({ ...env, project, ref: (id) => `k${id}`, class: 'D' }, 'action', a).ref);
        }
        return { ids, skipped };
      });
    },
    addGuide(env, project, input) {
      needProject(project);
      const g = checkGuide(env, project, input);
      return tx(() => ({ id: append({ ...env, project, ref: (id) => `g${id}`, class: g.class }, 'guide', g.payload).ref }));
    },
    addPractice(env, project, input, request) {
      needProject(project);
      const { guide, payload: p } = checkPractice(env, project, input);
      const payload = { ...p, ...(env.type === 'owner' && request ? { request } : {}) };
      return tx(() => ({ event: append({ actor: env.actor, type: env.type, project, ref: guide }, 'practice', payload).id }));
    },

    listReveals: (project) => all('SELECT * FROM reveals WHERE project = ? ORDER BY event', project)
      .map((r) => ({ event: r.event, time: r.time, choice: r.choice, options: JSON.parse(r.options), branches: JSON.parse(r.branches) })),
    getConcept: (id) => conceptOut(conceptRow(id)),
    listConcepts: () => conceptRows().map(conceptOut),
    getStep: (id) => stepOut(get('SELECT * FROM steps WHERE id = ?', id)),
    listSteps({ project, decision, branch } = {}) {
      return all(`SELECT * FROM steps WHERE project = ? ${decision ? 'AND decision = ?' : ''} ${branch ? 'AND branch = ?' : ''} ORDER BY event`, project, ...(decision ? [decision] : []), ...(branch ? [branch] : [])).map(stepOut);
    },
    listActions({ project, run, limit = 1000 } = {}) {
      return all(`SELECT * FROM actions WHERE project = ? ${run ? 'AND run = ?' : ''} ORDER BY run, seq LIMIT ?`, project, ...(run ? [run] : []), limit)
        .map((r) => ({ id: r.id, time: r.time, author: r.author, ...JSON.parse(r.data) }));
    },
    getGuide: (id) => guideOut(get('SELECT * FROM guides WHERE id = ?', id)),
    listGuides({ project, live = true } = {}) {
      const learned = learnedNow();
      return all(`SELECT * FROM guides WHERE project = ? ${live ? 'AND superseded_by IS NULL' : ''} ORDER BY event`, project).map((r) => guideOut(r, learned));
    },
    // The id of the first guide an author wrote whose source runs end at `to`, without reading it.
    guideIdTo({ project, author, to }) {
      return get("SELECT g.id FROM guides g, json_each(g.data, '$.source_runs') r WHERE g.project = ? AND g.author = ? AND json_extract(r.value, '$.to') = ? ORDER BY g.event LIMIT 1", project, author, to)?.id ?? null;
    },
    // The words agents can borrow to phrase a search in the owner's terms: feeling words, topic
    // names, and the glossary's names and aliases. No record text.
    vocabulary({ projects } = {}) {
      const feeling = new Set();
      const topics = new Set();
      for (const r of all('SELECT project, class, topics, data FROM precedents')) {
        if (projects && !projects(r.project, r.class)) continue;
        JSON.parse(r.topics).forEach((t) => topics.add(t));
        (JSON.parse(r.data).feeling ?? []).forEach((w) => feeling.add(w));
      }
      for (const r of all('SELECT project, class, data FROM decisions')) if (!projects || projects(r.project, r.class)) (JSON.parse(r.data).topics ?? []).forEach((t) => topics.add(t));
      const concepts = conceptRows().map((r) => JSON.parse(r.data)).map((c) => {
        (c.feels_like ?? []).forEach((f) => feeling.add(f.word));
        return { id: c.id, label: c.prefLabel, aliases: c.altLabel, ...(c.feels_like?.length ? { feels_like: c.feels_like.map((f) => f.word) } : {}) };
      });
      return { feeling_words: [...feeling].sort(), topics: [...topics].sort(), concepts };
    },
  };
}
