// Decisions and owner precedents: strict validation, output formatting, FTS search, standing resolution, and store ops.
import { Refusal, isStr, isBool, unknownFields } from '../refusal.mjs';
import { precedentLevel, precedentLevelOf, reaches } from '../levels.mjs';
import { backOf } from './withdraw.mjs';
import { subjectOf } from '../rulings.mjs';
import { FILM, THREAD_ID } from '../scenes.mjs';
import { saidWhen, sinceSaid } from '../version-shots.mjs';
import { pointedRight } from '../question-fields.mjs';
import { ORIGIN, ruleAsked } from '../learned-yes.mjs';
import { classFrom } from '../private-source.mjs';
import { checkHeardQuote } from '../claude-code/heard.mjs';
import { parseNoteOrigin } from '../note-origin.mjs';
import { countsOver, fitting } from '../word-fit.mjs';
import { levelRank, scoreSearchHit } from '../taste-rank.mjs';
import {
  PRECEDENT_KINDS, RULINGS, RULING_STATUS, MAX_COMPARED, REACH, WORDS_KINDS,
  OPTION_ID, CHOICE, terms, anyOf, check, branchLabels, onePick,
} from './schema.mjs';

// The rules of the owner's that no limit ever cuts: every no, and every rule he locked.
export const alwaysTold = (p) => p.kind === 'rejection' || p.lock === 'locked';

export function createPrecedentStore(ctx, h) {
  const { db, tx, append, needProject } = ctx;
  const { get, all, decisionRow, sceneField, plannedAfterField, mediaList, song, songsInside, aboutList, sourceKey, liveDecision } = h;

  function checkDecision(project, input) {
    const c = check();
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Refusal({ field: 'decision', fix: 'a decision is an object: {"choice", "scene", "question", "options": [{"id", "label"}]}.' });
    c.problems.push(...pointedRight(unknownFields(input, ['choice', 'question', 'scene', 'planned_after', 'topics', 'context', 'about', 'options', 'post', 'branch', 'source', 'class'], { what: 'decision', skip: ['part'] }), 'decision'));
    const choice = input.choice;
    if (!(typeof choice === 'string' && CHOICE.test(choice) && choice.length <= 120)) c.fail('choice', 'add choice: a stable key for this question across versions, dotted lowercase, e.g. "opening.song". A new decision with the same choice is its next version.');
    const question = c.text(input.question, 'question', { required: true, max: 1000, fix: 'add question: what the owner is asked, in one sentence.' });
    const scene = sceneField(project, input, c);
    const plannedAfter = plannedAfterField(project, input, scene, c);
    const topics = c.topics(input.topics);
    const context = c.text(input.context, 'context', { max: 4000 });
    const about = aboutList(project, input.about, 'about', c);
    const options = c.list(input.options, 'options', { max: 12 });
    if (options.length < 2) c.fail('options', 'give at least two options, each {"id": "A", "label": "short text"}. For a yes or no question use ids "yes" and "no".');
    const ids = new Set();
    let recommended = 0;
    const opts = options.map((o, i) => {
      const f = `options[${i}]`;
      if (!o || typeof o !== 'object' || Array.isArray(o)) return c.fail(f, 'each option is {"id", "label", "recommended", "media", "song", "branch", "version"}.');
      c.problems.push(...pointedRight(unknownFields(o, ['id', 'label', 'recommended', 'media', 'song', 'branch', 'version', 'note'], { prefix: f, what: 'decision option' }), 'option'));
      if (!(typeof o.id === 'string' && OPTION_ID.test(o.id))) c.fail(`${f}.id`, 'id is short: letters, digits, dots, dashes, e.g. "A" or "warm-blue".');
      else if (ids.has(o.id)) c.fail(`${f}.id`, `option id ${o.id} is used twice.`);
      ids.add(o.id);
      const label = c.text(o.label, `${f}.label`, { required: true, max: 300, fix: 'add label: the short text the owner reads for this option.' });
      if (o.recommended !== undefined && !isBool(o.recommended)) c.fail(`${f}.recommended`, 'recommended is true or false.');
      if (o.recommended === true) recommended++;
      const media = mediaList(project, o.media, `${f}.media`, c).map((s) => s.subject);
      const sg = song(project, o.song, `${f}.song`, c, { under: true });
      let branch;
      if (o.branch !== undefined) {
        const b = typeof o.branch === 'string' ? get('SELECT id, project FROM branches WHERE id = ?', o.branch) : null;
        if (!b || b.project !== project) c.fail(`${f}.branch`, `branch ${JSON.stringify(o.branch)} does not exist in project ${project}.`);
        else branch = b.id;
      }
      let version;
      if (o.version !== undefined && o.version !== null) {
        if (typeof o.version === 'string' && /^b\d+$/.test(o.version)) {
          const b = get('SELECT id, project FROM branches WHERE id = ?', o.version);
          if (!b || b.project !== project) c.fail(`${f}.version`, `branch ${JSON.stringify(o.version)} does not exist in project ${project}.`);
          else if (branch && branch !== b.id) c.fail(`${f}.version`, 'give branch or version, not conflicting ids.');
          else branch = b.id;
        } else if (typeof o.version === 'string' && /^x\d+$/.test(o.version)) {
          const ex = get('SELECT id, project FROM exports WHERE id = ?', o.version);
          if (!ex || ex.project !== project) c.fail(`${f}.version`, `export ${JSON.stringify(o.version)} does not exist in project ${project}.`);
          else if (branch) c.fail(`${f}.version`, 'give branch or version, not both.');
          else version = ex.id;
        } else {
          c.fail(`${f}.version`, `version is a branch id ("b12") or export id ("x12") of project ${project}.`);
        }
      }
      const note = c.text(o.note, `${f}.note`, { max: 2000 });
      return { choice, id: o.id, label, ...(o.recommended === true ? { recommended: true } : {}), ...(media.length ? { media } : {}), ...(sg ? { song: sg } : {}), ...(branch ? { branch } : {}), ...(version ? { version } : {}), ...(note ? { note } : {}) };
    });
    if (recommended > 1) c.fail('options', 'recommend at most one option.');
    let post;
    if (input.post !== undefined) {
      const p = typeof input.post === 'string' ? ctx.getPost(input.post) : null;
      if (!p || p.project !== project) c.fail('post', `post ${JSON.stringify(input.post)} is not on the board for project ${project}.`);
      else post = p.id;
    }
    let branch;
    if (input.branch !== undefined && input.branch !== null) {
      const b = typeof input.branch === 'string' ? get('SELECT id, project FROM branches WHERE id = ?', input.branch) : null;
      if (!b || b.project !== project) c.fail('branch', `branch ${JSON.stringify(input.branch)} does not exist in project ${project}.`);
      else branch = b.id;
    }
    songsInside(project, opts, { about, branch }, 'options', c);
    const { source, src } = sourceKey(input.source, c);
    const cls = c.cls(input.class);
    c.done();
    return { class: cls, payload: { choice, question, ...scene, ...plannedAfter, topics, options: opts, ...(about.length ? { about } : {}), ...(context ? { context } : {}), ...(post ? { post } : {}), ...(branch ? { branch } : {}), ...(source ? { source, src } : {}) } };
  }

  // one: a part's only version may be picked, a yes to it with nothing compared (the story's own pick).
  function checkPrecedent(env, project, input, { one = false } = {}) {
    const c = check();
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Refusal({ field: 'precedent', fix: 'a precedent is an object: {"kind", "decision" or "question", "pick", "rejected", "scope", "text", "words_kind"}.' });
    const relayed = env.actor === 'relayed';
    if (relayed) {
      c.problems.push(...unknownFields(input, [
        'kind', 'decision', 'branches', 'scene', 'thread', 'topics', 'question', 'options', 'pick', 'rejected',
        'scope', 'kind_of', 'text', 'words_kind', 'supersedes', 'cites', 'feeling', 'source', 'origin',
        'said_at', 'chat_time', 'context', 'from', 'class', 'level', 'lock', 'heard', 'as_is', 'frees', 'for_films',
      ], { what: 'precedent', skip: ['part'] }));
    }
    const kind = c.oneOf(input.kind, 'kind', PRECEDENT_KINDS, { required: true });
    let d = null;
    if (input.decision !== undefined && input.decision !== null) d = liveDecision(project, input.decision, 'decision', c);
    // Versions of one scene the owner compared without a decision: their branches.
    let versions = null;
    if (input.branches !== undefined && input.branches !== null) {
      if (d) c.fail('branches', 'give decision or branches, not both: branches are versions of a scene compared without a decision.');
      const list = c.list(input.branches, 'branches', { max: MAX_COMPARED });
      if (list.length < (one && kind === 'pick' ? 1 : 2)) c.fail('branches', 'branches lists at least two versions of one scene that the owner compared.');
      if (new Set(list).size !== list.length) c.fail('branches', 'a branch is listed twice.');
      versions = list.map((id, i) => {
        const row = typeof id === 'string' ? get('SELECT id, project, scene, label, class, data FROM branches WHERE id = ?', id) : null;
        return row && row.project === project ? row : c.fail(`branches[${i}]`, `${JSON.stringify(id)} is not a branch of project ${project}.`);
      }).filter(Boolean);
      if (new Set(versions.map((r) => r.scene)).size > 1) c.fail('branches', 'branches are versions of one scene; these are of several.');
    }
    const asked = d ?? (versions?.length ? { ids: versions.map((r) => r.id) } : null);
    // Its scene: the one named, else its decision's, else the versions'.
    const named = sceneField(project, input, c);
    if (versions?.length && named.scene && named.scene !== versions[0].scene) c.fail('scene', `the branches are versions of ${versions[0].scene}: leave scene out.`);
    const scene = input.scene !== undefined && input.scene !== null ? named : d?.scene ? { scene: d.scene } : versions?.length ? { scene: versions[0].scene } : {};
    // Or on a thread across scenes (threads.mjs), in place of a scene.
    let thread = null;
    if (input.thread !== undefined && input.thread !== null) {
      const t = isStr(input.thread) && THREAD_ID.test(input.thread) ? ctx.getThread(input.thread) : null;
      if (!t || t.project !== project) c.fail('thread', `thread is a thread of project ${project}, by its id ("th12"): read cut0://story/${project} for its threads.`);
      else if (t.status !== 'live') c.fail('thread', `${t.id} was ended.`);
      else thread = t.id;
      if (scene.scene || scene.scene_name) c.fail('thread', 'a precedent is on a scene or on a thread: give one of them.');
    }
    const topics = input.topics !== undefined ? c.topics(input.topics) : d?.data.topics ?? [];
    const question = d ? undefined : c.text(input.question, 'question', { max: 1000 });
    if (versions && input.options !== undefined) c.fail('options', 'the options are the branches compared: leave options out.');
    const options = d || versions ? undefined : c.list(input.options, 'options', { max: 20 }).map((o, i) => c.text(o, `options[${i}]`, { required: true, max: 300 })).filter(Boolean);
    const ids = d ? d.data.options.map((o) => o.id) : asked?.ids ?? null;
    const among = d ? `one of decision ${d.id}'s option ids: ${ids?.join(', ')}` : `one of ${ids?.join(', ')}, the versions compared`;
    let pick;
    if (input.pick !== undefined && input.pick !== null) {
      if (asked) {
        if (!ids.includes(input.pick)) c.fail('pick', `pick is ${among}.`);
        else pick = input.pick;
      } else pick = c.text(input.pick, 'pick', { max: 300 });
    }
    if (kind === 'pick' && !pick) c.fail('pick', asked ? `a pick names the ${d ? 'option' : 'version'} the owner chose: ${among}.` : 'a pick names what the owner chose.');
    const rejected = c.list(input.rejected, 'rejected', { max: 20 }).map((r, i) => {
      const f = `rejected[${i}]`;
      if (!r || typeof r !== 'object' || Array.isArray(r)) return c.fail(f, 'each turned-down option is {"option", "reason"}: the reason in the owner\'s words, or left out.');
      if (relayed) c.problems.push(...unknownFields(r, ['option', 'reason'], { prefix: f, what: 'rejected item' }));
      if (asked && !ids.includes(r.option)) return c.fail(`${f}.option`, `option is one of ${ids.join(', ')}.`);
      if (asked && r.option === pick) return c.fail(`${f}.option`, `${r.option} is the pick; it cannot also be turned down.`);
      const option = asked ? r.option : c.text(r.option, `${f}.option`, { required: true, max: 300 });
      const reason = c.text(r.reason, `${f}.reason`, { max: 2000 });
      return option ? { option, ...(reason ? { reason } : {}) } : null;
    }).filter(Boolean);
    const scope = c.oneOf(input.scope, 'scope', REACH, { dflt: kind === 'rule' ? 'rule' : 'item' });
    if (kind === 'rule' && scope !== 'rule') c.fail('scope', 'a rule has scope "rule". For a no to one thing use kind "rejection" with scope "item".');
    const kindOf = c.text(input.kind_of, 'kind_of', { max: 300 });
    if (scope === 'kind' && !kindOf) c.fail('kind_of', 'a no to a kind of item says which kind, in the owner\'s terms, e.g. "brass band songs".');
    let text = c.text(input.text, 'text', { max: 8000 });
    if (relayed && !text) c.fail('text', 'add text: the owner\'s words. A relayed precedent always carries them.');
    let wordsKind = c.oneOf(input.words_kind, 'words_kind', WORDS_KINDS);
    if (env.actor === 'owner') wordsKind = text ? 'verbatim' : undefined;
    else if (text && !wordsKind) c.fail('words_kind', 'add words_kind: "verbatim" when text is exactly what the owner said or wrote, "paraphrase" when it is not.');
    if (relayed && scope !== 'item' && wordsKind !== 'verbatim') {
      c.fail('scope', `a paraphrase cannot set scope "${scope}": quote the owner verbatim, or record scope "item" and ask the owner to confirm the wider rule on the board.`);
    }
    const supersedes = c.list(input.supersedes, 'supersedes', { max: 20 });
    supersedes.forEach((id, i) => {
      const row = typeof id === 'string' ? get('SELECT * FROM precedents WHERE id = ?', id) : null;
      const f = `supersedes[${i}]`;
      if (!row || row.project !== project) return c.fail(f, `precedent ${JSON.stringify(id)} does not exist in project ${project}.`);
      if (row.superseded_by) return c.fail(f, `precedent ${id} was already replaced by ${row.superseded_by}: supersede that one.`);
      // A relayed record never changes what the owner decided, and never loosens a standing no,
      // whoever recorded it: a relay only makes things stricter. Only the owner does, on the board.
      if (env.actor !== 'owner' && row.author === 'owner') return c.fail(f, `${id} is the owner's own: only the owner replaces or reverses it; the owner lifts it on the board. Relay the owner's words without supersedes, or post a decision asking the owner.`);
      // The very words this chat passed on before, sent again for another time: they were put on the wrong shot. Only of the newest
      // cut (env.newest_cut, relay-verdicts.mjs): once another was sent, that one was made by them, and moved they would hold no
      // cut to come. What they said not to touch is no such note: only a reversal lets go of it (below).
      const was = JSON.parse(row.data);
      const [first, now] = [was, input].map((x) => parseNoteOrigin(x.origin)?.film);
      if (env.actor === 'relayed' && row.author === 'relayed' && row.kind === kind && text && was.text === text && was.relayed_by === env.relayed_by && !was.as_is && input.as_is !== true && REACH.indexOf(scope) === REACH.indexOf(row.scope) && first && first === now && first === env.newest_cut) return null;
      // The very words this chat passed on as theirs, sent again as its own wording: whose they are is put right, and they hold as before.
      if (env.actor === 'relayed' && row.author === 'relayed' && row.kind === kind && text && was.text === text && was.relayed_by === env.relayed_by && wordsKind === 'paraphrase' && was.words_kind !== 'paraphrase' && scope === row.scope && (was.origin ?? null) === (input.origin ?? null) && (was.as_is === true) === (input.as_is === true)) return null;
      if (env.actor !== 'owner' && row.kind === 'rejection' && row.status === 'standing') return c.fail(f, `${id} is a standing no, and a relay only makes things stricter: the owner lifts it on the board. Relay the owner's words without supersedes, or post a decision asking the owner.`);
      // What they said not to touch is let go of in so many words, or a send that breaks it would go out unseen.
      if (env.actor !== 'owner' && kind !== 'reversal' && row.status === 'standing' && was.as_is) return c.fail(f, `${id} is what they said not to touch, and only a reversal lets go of it, once they say so. Relay these words without supersedes.`);
      if (REACH.indexOf(scope) > REACH.indexOf(row.scope) && env.actor !== 'owner') {
        return c.fail('scope', `${id} has scope "${row.scope}"; only the owner, on the board, widens a precedent to "${scope}". Record scope "${row.scope}" and post a decision asking the owner.`);
      }
      return null;
    });
    if (kind === 'reversal' && !supersedes.length) c.fail('supersedes', 'a reversal names the precedent it reverses: "supersedes": ["t12"].');
    // The precedents a rule rests on, as the owner confirms a suggestion (see learning.mjs).
    const cites = c.list(input.cites, 'cites', { max: 50 });
    cites.forEach((id, i) => {
      const row = typeof id === 'string' ? get('SELECT project FROM precedents WHERE id = ?', id) : null;
      if (!row || row.project !== project) c.fail(`cites[${i}]`, `precedent ${JSON.stringify(id)} does not exist in project ${project}.`);
    });
    const feeling = c.list(input.feeling, 'feeling', { max: 12 }).map((w, i) => c.text(w, `feeling[${i}]`, { required: true, max: 60 })).filter(Boolean);
    const source = c.source(input.source, 'source', { strict: relayed });
    const origin = c.text(input.origin, 'origin', { max: 300 });
    // What came of a suggestion of cut0's is said with the suggestion (relay, `suggestion`): written by hand it would hide it from the owner.
    if (origin?.startsWith(ORIGIN) && env.actor !== 'owner' && !env.of_suggestion) c.fail('origin', 'leave origin out: a yes or a no to a suggestion is passed on with relay, a verdict with its id in suggestion.');
    let saidAt = c.time(input.said_at ?? input.chat_time, input.said_at !== undefined ? 'said_at' : 'chat_time');
    // Words from a heard record (claude-code/heard.mjs): checked against its text, kept either way;
    // matched, said_at is the record's time.
    let heard = null;
    if (input.heard !== undefined) {
      if (!isStr(input.heard) || input.heard.length > 64) c.fail('heard', 'heard is the id of a heard record ("hd12"), as cut0://heard/<project> lists them.');
      else {
        heard = checkHeardQuote(db, project, input.heard, text ?? '');
        if (heard.quote_verified) saidAt = heard.said_at;
      }
    }
    // What it points at stays as it is there, whole (stretches.mjs).
    const asIs = input.as_is === true;
    if (asIs && (kind !== 'pick' || !parseNoteOrigin(origin))) c.fail('as_is', 'as_is goes with a pick of a time or a stretch of a cut that was sent.');
    // It stays, but for its sound at the place this note names.
    const frees = c.oneOf(input.frees, 'frees', ['sound']);
    if (frees && (kind !== 'note' || !parseNoteOrigin(origin))) c.fail('frees', 'frees goes with a note at a time or a stretch of a cut that was sent.');
    // How far a place they like goes: for all their films, or for this one alone (place-said.mjs).
    const forFilms = c.oneOf(input.for_films, 'for_films', ['all', 'this']);
    const context = c.text(input.context, 'context', { max: 4000 });
    const { source: from, src } = sourceKey(input.from, c, 'from');
    // A ruling relayed on a decision, or on versions compared, that the owner ruled on already, or
    // where a standing no holds, would replace that ruling: refused. The owner rules again on the board.
    if (env.actor !== 'owner' && RULINGS.has(kind)) {
      const held = `status IN ('standing', 'open') AND ((author = 'owner' AND kind IN ('pick', 'rejection', 'delegation')) OR (kind = 'rejection' AND status = 'standing'))`;
      const ruled = d ? get(`SELECT id, author FROM precedents WHERE decision = ? AND ${held} LIMIT 1`, d.id)
        : asked ? get(`SELECT id, author FROM precedents WHERE project = ? AND scene IS ? AND decision IS NULL AND ${held}
          AND json_extract(data, '$.branches') IS NOT NULL LIMIT 1`, project, versions[0].scene) : null;
      if (ruled) {
        c.fail(d ? 'decision' : 'branches', ruled.author === 'owner'
          ? `the owner ruled on this already (${ruled.id}): only the owner changes that ruling, on the board. Post a decision asking the owner, or relay the owner's words as a note.`
          : `a standing no holds here (${ruled.id}), and a relay only makes things stricter: the owner lifts it on the board. Post a decision asking the owner, or relay the owner's words as a note.`);
      }
    }
    // A no the owner lifted for good is given again by the owner alone: a relay of the same no (the
    // same decision or versions and options, kind of item, or words on the scene or thread) is refused.
    if (env.actor !== 'owner' && kind === 'rejection') {
      const key = subjectOf({ decision: d?.id, branches: asked && !d ? ids : undefined, rejected, kind_of: kindOf, text, origin, scene: scene.scene ?? scene.scene_name, thread: thread ?? undefined });
      const lifted = key ? all(`SELECT p.data, p.scene FROM precedents p JOIN precedents r ON r.id = p.superseded_by
        WHERE p.project = ? AND p.kind = 'rejection' AND p.status = 'reversed' AND r.author = 'owner'`, project).some((x) => subjectOf({ ...JSON.parse(x.data), scene: x.scene ?? undefined }) === key) : false;
      if (lifted) c.fail('text', 'the owner lifted this for good; only the owner can give it again. Post a decision asking the owner.');
    }
    // A ruling on a class P decision, or among versions one of which is class P, carries their words and
    // labels; one that supersedes, reverses, cites or comes from a class P ruling says it over again: it
    // is class P too, whatever class is asked for (private-source.mjs). Asked for class P, any ruling is.
    const cls = classFrom(db, { kind: 'precedent', project, class: c.cls(input.class), payload: { decision: d?.id, branches: versions?.map((r) => r.id), supersedes, cites, origin } });
    // Where it applies: this work unless the owner says otherwise (levels.mjs).
    const lv = precedentLevel(db, env, project, input);
    c.problems.push(...lv.problems);
    c.done();
    return {
      class: cls, decision: d,
      payload: {
        ...lv.fields, kind, ...(d ? { decision: d.id } : {}), ...(asked && !d ? { branches: ids } : {}), ...scene, ...(thread ? { thread } : {}), topics,
        ...(question ? { question } : {}), ...(options?.length ? { options } : {}), ...(pick ? { pick } : {}), ...(rejected.length ? { rejected } : {}),
        scope, ...(kindOf ? { kind_of: kindOf } : {}), ...(text ? { text, words_kind: wordsKind } : {}), ...(feeling.length ? { feeling } : {}),
        ...(source.length ? { source } : {}), ...(origin ? { origin } : {}), ...(asIs ? { as_is: true } : {}), ...(frees ? { frees } : {}), ...(forFilms ? { for_films: forFilms } : {}), ...(saidAt ? { said_at: saidAt } : {}), ...(heard ? { heard: heard.heard, quote_verified: heard.quote_verified } : {}), ...(supersedes.length ? { supersedes } : {}), ...(cites.length ? { cites: [...new Set(cites)] } : {}),
        ...(context ? { context } : {}), ...(from ? { from, src } : {}), ...(relayed && env.relayed_by ? { relayed_by: env.relayed_by } : {}), ...(relayed && env.relayed_model ? { model: env.relayed_model } : {}),
      },
    };
  }

  // rulingRows: the precedents on it, when a list read them all at once.
  function decisionOut(row, rulingRows = null) {
    if (!row) return null;
    const d = JSON.parse(row.data);
    const rulings = (rulingRows ?? all(`SELECT p.*, l.level AS l_level, l.identity AS l_identity, l.outlet AS l_outlet, l.lock AS l_lock
      FROM precedents p LEFT JOIN precedent_levels l ON l.precedent = p.id WHERE p.decision = ? ORDER BY p.event`, row.id)).map((r) => precedentOut(r, d));
    const live = rulings.filter((p) => p.status === 'standing' && RULINGS.has(p.kind)).at(-1) ?? null;
    // A ruling relayed from chat stays "relayed" until the owner confirms or corrects it on the board
    // (an owner ruling on the same decision then supersedes it).
    const status = live?.voice === 'relayed' ? 'relayed'
      : live ? RULING_STATUS[live.kind] : rulings.some((p) => p.status === 'standing') ? 'answered' : 'open';
    return {
      id: row.id, uri: `cut0://decision/${row.id}`, project: row.project, time: row.time, author: row.author, class: row.class,
      choice: d.choice, scene: row.scene, topics: d.topics, question: d.question, ...(d.about ? { about: d.about } : {}), options: d.options,
      context: d.context ?? null, post: d.post ?? null, branch: d.branch ?? null, source: d.source ?? null,
      ...backOf(row, d), status: d.withdrawn && status === 'open' ? 'withdrawn' : status, ruling: live ? live.id : null, ...(live ? { model: live.model ?? null } : {}), precedents: rulings.map((p) => p.id),
    };
  }
  function precedentOut(row, decisionData = undefined) {
    if (!row) return null;
    const p = JSON.parse(row.data);
    const d = decisionData !== undefined ? decisionData : (p.decision ? JSON.parse(decisionRow(p.decision)?.data ?? 'null') : null);
    const versions = branchLabels(db, p.branches);
    const label = (id) => d?.options.find((o) => o.id === id)?.label ?? versions?.get(id) ?? null;
    const named = d || versions;
    // What he picked or turned down is the version as it was then: said when it plays something else now.
    const shots = ctx.versionShots();
    const when = saidWhen(row.event, row.author === 'relayed' ? p.said_at : null);
    const since = (id) => {
      const b = versions ? id : d ? shots.branchOfOption(row.project, p.decision, d.scene ?? row.scene, d.options.find((o) => o.id === id)) : null;
      const x = b ? sinceSaid(shots.changedSince(b, when)) : null;
      return x ? { changed_since: x } : {};
    };
    const lv = 'l_level' in row
      ? (row.l_level ? { level: row.l_level, ...(row.l_identity ? { identity: row.l_identity } : {}), ...(row.l_outlet ? { outlet: row.l_outlet } : {}), ...(row.l_lock ? { lock: row.l_lock } : {}) } : { level: 'work' })
      : precedentLevelOf(db, row.id);
    return {
      id: row.id, uri: `cut0://precedent/${row.id}`, project: row.project, time: row.time, kind: p.kind, status: row.status, superseded_by: row.superseded_by,
      ...lv,
      voice: row.author, ...(p.relayed_by ? { relayed_by: p.relayed_by } : {}),
      model: p.model ?? (p.relayed_by ? ctx.laneModel?.(p.relayed_by) ?? null : null),
      class: row.class,
      decision: p.decision ?? null, scene: row.scene, thread: p.thread ?? null, topics: p.topics ?? [],
      question: d?.question ?? p.question ?? null,
      options: d ? d.options.map((o) => ({ id: o.id, label: o.label })) : versions ? [...versions].map(([id, l]) => ({ id, label: l })) : (p.options ?? []).map((o) => ({ label: o })),
      ...(versions ? { branches: p.branches } : {}),
      pick: p.pick ? (named ? { id: p.pick, label: label(p.pick), ...since(p.pick) } : { label: p.pick }) : null,
      rejected: (p.rejected ?? []).map((r) => (named ? { id: r.option, label: label(r.option), reason: r.reason ?? null, ...since(r.option) } : { label: r.option, reason: r.reason ?? null })),
      scope: p.scope, kind_of: p.kind_of ?? null,
      words: ruleAsked(p) ?? (p.text ? { text: p.text, kind: p.words_kind ?? 'verbatim' } : null), feeling: p.feeling ?? [],
      // Said at a time of a cut or a version (resolve.mjs, the act `note`).
      ...(p.sequence ? { sequence: p.sequence, t: p.t ?? null } : {}),
      source: p.source ?? [], origin: p.origin ?? null, ...(p.as_is ? { as_is: true } : {}), ...(p.frees ? { frees: p.frees } : {}), ...(p.for_films ? { for_films: p.for_films } : {}), said_at: p.said_at ?? null, ...(p.heard ? { heard: p.heard, quote_verified: p.quote_verified === true } : {}), supersedes: p.supersedes ?? [], context: p.context ?? null,
      ...(p.from ? { from: p.from } : {}),
    };
  }

  // Precedents ranked for the words given: an OR of their words, best first, with superseded and
  // reversed ones after what replaced them. Those this reader may not read are as if they were not there, also in
  // how much a word weighs (word-fit.mjs). Topics, when given, keep precedents that share one (or that carry none).
  function searchPrecedents({ phrasings = [], project, scene, topics = [], classes = ['D'], limit = 10, projects } = {}) {
    const ts = [...new Set(phrasings.flatMap(terms))];
    if (!ts.length) return [];
    const readable = new Map();
    for (const type of ['decision', 'precedent']) {
      for (const g of all(`SELECT DISTINCT project, class FROM ${type}s`)) {
        if (projects ? projects(g.project, g.class) : classes.includes(g.class)) for (const r of all(`SELECT event, id FROM ${type}s WHERE project = ? AND class = ?`, g.project, g.class)) readable.set(r.event, { type, id: r.id, project: g.project });
      }
    }
    const rows = fitting(db, {
      table: 'precedent_search', columns: ['words', 'question', 'options', 'pick', 'rejected', 'context', 'scene', 'topics'], stems: true, phrases: ts.map((t) => anyOf([t])), fields: [],
      may: (at) => readable.has(at), counts: () => countsOver(db, 'precedent_search', (at) => readable.has(at)),
    });
    const want = new Set(topics);
    const near = scene && project ? ctx.scenesAround(project, scene) : null;
    const out = [];
    for (const r of rows) {
      const { type, id, project: of } = readable.get(r.at);
      if (project && of !== project) continue;
      const rec = type === 'precedent'
        ? get('SELECT p.*, l.level AS l_level, l.lock AS l_lock FROM precedents p LEFT JOIN precedent_levels l ON l.precedent = p.id WHERE p.id = ?', id)
        : get('SELECT * FROM decisions WHERE id = ?', id);
      const data = JSON.parse(rec.data);
      if (near && rec.scene !== null && rec.scene !== FILM && !near.has(rec.scene)) continue;
      const tp = data.topics ?? [];
      if (want.size && tp.length && !tp.some((t) => want.has(t))) continue;
      const status = type === 'precedent' ? rec.status : 'open';
      const replaced = ['superseded', 'reversed'].includes(status);
      const sharedTopics = want.size ? tp.reduce((n, t) => n + (want.has(t) ? 1 : 0), 0) : 0;
      const exactScene = Boolean(scene && rec.scene === scene);
      const level = type === 'precedent' ? (rec.l_level ?? 'work') : 'work';
      const always = type === 'precedent' && !replaced && alwaysTold({ kind: rec.kind, lock: rec.l_lock });
      const adjusted = replaced ? r.score : scoreSearchHit({ bm25: r.score, exactScene, sharedTopics, alwaysTold: always, level });
      out.push({ type, id, project: of, status, score: adjusted, rank: replaced ? 1 : 0 });
    }
    out.sort((a, b) => a.rank - b.rank || a.score - b.score);
    return out.slice(0, limit);
  }

  // The precedents an agent must see for a scene and topics, without searching: every standing
  // precedent of that scene and of the scenes around it up to the film and inside it (scenes.mjs),
  // every one on the whole film, and every standing rule or kind-wide no that shares a topic.
  // What applies to the work in hand comes first: the owner's noes and locked rules, then those of
  // this part and these topics, then those of the film, then those lifted from other works (ordered
  // outlet > identity > person); in each, the rules before the single picks, the newest first.
  // Nothing is cut here: an answer that lists fewer says how many it leaves out (door-graph.mjs, told).
  // A work's own precedents by scene and topic, and those lifted to a level that reaches it (its
  // outlet, its identity, the person): a work-level precedent of another work never reaches it.
  // Whether a place they like is for all their films (place-said.mjs) is nothing to do in this one, and what makes it work is told with
  // the place (places.mjs): neither is among them.
  function standingFor({ project, scene, thread = null, topics = [], projects, otherOnly = false }) {
    const near = !otherOnly && scene ? ctx.scenesAround(project, scene) : null;
    // The threads that span the scene, or the one thread worked on (threads.mjs).
    const threads = new Set(otherOnly ? [] : thread ? [thread] : scene ? ctx.threadsOver(project, scene) : []);
    const rows = otherOnly
      ? all(`SELECT p.*, l.level AS l_level, l.identity AS l_identity, l.outlet AS l_outlet, l.lock AS l_lock
          FROM precedent_levels l JOIN precedents p ON p.id = l.precedent
          WHERE l.level <> 'work' AND p.project <> ? AND p.status IN ('standing', 'open')
          ORDER BY p.event DESC`, project)
      : all(`SELECT p.*, l.level AS l_level, l.identity AS l_identity, l.outlet AS l_outlet, l.lock AS l_lock
          FROM precedents p LEFT JOIN precedent_levels l ON l.precedent = p.id
          WHERE p.project = ? AND p.status IN ('standing', 'open') AND coalesce(json_extract(p.data, '$.origin'), '') NOT LIKE 'films:%' AND coalesce(json_extract(p.data, '$.origin'), '') NOT LIKE 'works:%'
          UNION ALL
          SELECT p.*, l.level AS l_level, l.identity AS l_identity, l.outlet AS l_outlet, l.lock AS l_lock
          FROM precedent_levels l JOIN precedents p ON p.id = l.precedent
          WHERE l.level <> 'work' AND p.project <> ? AND p.status IN ('standing', 'open')
          ORDER BY event DESC`, project, project);
    const want = new Set(topics);
    const hits = [];
    for (const r of rows) {
      if (projects && !projects(r.project, r.class)) continue;
      const here = r.project === project;
      const lv = r.l_level ?? 'work';
      const above = lv !== 'work';
      if (!here && !(above && reaches(db, project, { level: lv, project: r.project, identity: r.l_identity, outlet: r.l_outlet }))) continue;
      const wide = r.scope !== 'item' || ['rule', 'reversal', 'correction'].includes(r.kind);
      const exactScene = here && Boolean(scene) && r.scene === scene;
      const sameScene = here && Boolean(near) && near.has(r.scene);
      const nearScene = sameScene && !exactScene && r.scene !== FILM;
      const onThread = here && r.scene === null ? JSON.parse(r.data).thread ?? null : null;
      const whole = here && (r.scene === FILM || (r.scene === null && !onThread));
      const rowTopics = want.size > 0 ? JSON.parse(r.topics) : [];
      const sharedCount = want.size > 0 ? rowTopics.reduce((n, t) => n + (want.has(t) ? 1 : 0), 0) : 0;
      const shared = sharedCount > 0;
      const spanned = Boolean(onThread) && threads.has(onThread);
      if (!(sameScene || whole || shared || spanned || (above && !here))) continue;
      const lvl = levelRank(lv);
      const rank = alwaysTold({ kind: r.kind, lock: r.l_lock }) ? 0
        : (exactScene || nearScene || spanned || shared) ? 1
          : here ? 2 : 3;
      const score = (exactScene ? 6 : 0) + (spanned ? 5 : 0) + (sharedCount * 3) + (nearScene ? 2 : 0) + ((3 - lvl) * 0.5);
      hits.push({ row: r, wide: wide ? 1 : 0, rank, lvl, exactScene: exactScene ? 1 : 0, sharedCount, score });
    }
    hits.sort((a, b) => {
      if (a.rank !== b.rank) return a.rank - b.rank;
      if (a.rank === 0) return (b.exactScene - a.exactScene) || (b.sharedCount - a.sharedCount) || (a.lvl - b.lvl) || (b.wide - a.wide) || (b.row.event - a.row.event);
      if (a.rank === 1) return (b.score - a.score) || (b.wide - a.wide) || (b.row.event - a.row.event);
      if (a.rank === 2) return (b.wide - a.wide) || (b.row.event - a.row.event);
      return (a.lvl - b.lvl) || (b.sharedCount - a.sharedCount) || (b.wide - a.wide) || (b.row.event - a.row.event);
    });
    return hits.map((h) => precedentOut(h.row));
  }

  return {
    checkDecision,
    checkPrecedent,
    decisionOut,
    precedentOut,
    searchPrecedents,
    standingFor,
    addDecision(env, project, input) {
      needProject(project);
      const d = checkDecision(project, input);
      return tx(() => {
        if (d.payload.src) {
          const seen = get('SELECT id FROM decisions WHERE project = ? AND src = ?', project, d.payload.src);
          if (seen) return { id: seen.id, duplicate: true };
        }
        return { id: append({ ...env, project, ref: (id) => `d${id}`, class: d.class }, 'decision', d.payload).ref, duplicate: false };
      });
    },
    precedentDraft(env, project, input, opts) {
      needProject(project);
      const p = checkPrecedent(env, project, input, opts);
      return { kind: 'precedent', project, ref_prefix: 't', class: p.class, payload: p.payload, check: (earlier) => onePick(project, p.payload, earlier) };
    },
    addPrecedent(env, project, input, request) {
      needProject(project);
      const p = checkPrecedent(env, project, input);
      const payload = { ...p.payload, ...(env.type === 'owner' && request ? { request } : {}) };
      return tx(() => {
        if (payload.src) {
          const seen = get('SELECT id FROM precedents WHERE project = ? AND src = ?', project, payload.src);
          if (seen) return { id: seen.id, duplicate: true };
        }
        return { id: append({ actor: env.actor, type: env.type, project, ref: (id) => `t${id}`, class: p.class }, 'precedent', payload).ref, duplicate: false };
      });
    },
    getDecision: (id) => decisionOut(decisionRow(id)),
    listDecisions({ project, scene, live = true } = {}) {
      const inside = scene && project ? ctx.scenesUnder(project, scene) : null;
      const rulings = new Map();
      for (const r of all(`SELECT p.*, l.level AS l_level, l.identity AS l_identity, l.outlet AS l_outlet, l.lock AS l_lock
        FROM precedents p LEFT JOIN precedent_levels l ON l.precedent = p.id
        WHERE p.decision IS NOT NULL ${project ? 'AND p.project = ?' : ''} ORDER BY p.event`, ...(project ? [project] : []))) {
        let list = rulings.get(r.decision);
        if (!list) { list = []; rulings.set(r.decision, list); }
        list.push(r);
      }
      return all(`SELECT * FROM decisions WHERE 1 = 1 ${project ? 'AND project = ?' : ''} ${live ? 'AND superseded_by IS NULL' : ''} ORDER BY event`, ...(project ? [project] : []))
        .filter((r) => !inside || inside.has(r.scene)).map((r) => decisionOut(r, rulings.get(r.id) ?? []));
    },
    getPrecedent: (id) => precedentOut(get(`SELECT p.*, l.level AS l_level, l.identity AS l_identity, l.outlet AS l_outlet, l.lock AS l_lock
      FROM precedents p LEFT JOIN precedent_levels l ON l.precedent = p.id WHERE p.id = ?`, id)),
    listPrecedents({ project, scene, status, kind, classes, branchesOnly = false, wideOnly = false } = {}) {
      const near = scene && project ? ctx.scenesAround(project, scene) : null;
      const where = [];
      const args = [];
      if (project) { where.push('p.project = ?'); args.push(project); }
      if (status) {
        const list = [].concat(status);
        if (list.length === 1) { where.push('p.status = ?'); args.push(list[0]); }
        else if (list.length) { where.push(`p.status IN (${list.map(() => '?').join(', ')})`); args.push(...list); }
      }
      if (kind) {
        const list = [].concat(kind);
        if (list.length === 1) { where.push('p.kind = ?'); args.push(list[0]); }
        else if (list.length) { where.push(`p.kind IN (${list.map(() => '?').join(', ')})`); args.push(...list); }
      }
      if (classes) {
        const list = [].concat(classes);
        if (!list.length) return [];
        if (list.length === 1) { where.push('p.class = ?'); args.push(list[0]); }
        else { where.push(`p.class IN (${list.map(() => '?').join(', ')})`); args.push(...list); }
      }
      if (branchesOnly) where.push("json_extract(p.data, '$.branches') IS NOT NULL");
      if (wideOnly) where.push(`(p.scope <> 'item' OR p.kind IN ('rule', 'reversal', 'correction') OR p.scene IS NULL OR p.scene = '${FILM}')`);
      const sql = `SELECT p.*, l.level AS l_level, l.identity AS l_identity, l.outlet AS l_outlet, l.lock AS l_lock
        FROM precedents p LEFT JOIN precedent_levels l ON l.precedent = p.id
        ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY p.event`;
      const rows = all(sql, ...args);
      const out = [];
      for (const r of rows) {
        if (near && !near.has(r.scene) && r.scene !== FILM && r.scene !== null) continue;
        out.push(precedentOut(r));
      }
      return out;
    },
  };
}
