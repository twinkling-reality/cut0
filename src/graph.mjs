// concepts (editing techniques) and the links between them and the footage, and the build log
// (steps, actions, guides and the owner's practice). Each is an event in the one log; the views
// here are rebuilt from the log like every other view.
//
// Who writes what:
// - Precedents (a pick, a no, a rule, a delegation, a reversal) and practice are in the owner's
//   voice only: the owner on the board, or the owner's words relayed by a lane with the relay scope.
//   A relayed precedent whose scope is wider than one item must quote the owner verbatim, and only
//   the owner on the board widens the scope of an earlier precedent.
// - Agents ask (decisions), offer versions (branches), name and link techniques (concepts, links)
//   and log their work (steps, actions, guides).
// - The daemon seeds concepts from a glossary.
import crypto from 'node:crypto';
import { Refusal, isStr, isNum, isBool, unknownFields } from './refusal.mjs';
import { STEP_REQUIRED, ASSET_ID, parseSubject, readTime, snap, gridOf, round6, checkDirection, checkVersionState, checkVersionDate, checkVersionVerdict, checkVersionExport, checkDurationSeconds, checkMethodRefs, checkAnswersNotes, checkReferenceLink, checkClipRole } from './records.mjs';
import { precedentLevel, precedentLevelOf, reaches } from './levels.mjs';
import { subjectOf } from './rulings.mjs';
import { FILM, THREAD_ID, placeScene, sceneGiven } from './scenes.mjs';

export const GRAPH_KINDS = Object.freeze({
  owner: ['precedent', 'practice', 'concept_link', 'reveal', 'branch', 'version_state', 'version_hold'],
  agent: ['decision', 'branch', 'version_state', 'concept', 'concept_link', 'step', 'action', 'guide', 'precedent', 'practice'],
  daemon: ['concept', 'guide', 'version_state'],
  relayed: ['precedent', 'practice'],
});
export const PRECEDENT_KINDS = ['pick', 'rejection', 'rule', 'delegation', 'reversal', 'ask', 'correction', 'note', 'question'];
// Kinds that settle a decision. A newer one on the same decision supersedes the older.
const RULINGS = new Set(['pick', 'rejection', 'delegation']);
// The status a standing ruling gives what it settles.
export const RULING_STATUS = Object.freeze({ pick: 'picked', rejection: 'rejected', delegation: 'delegated' });
// What an agent reads in place of a record or media the door withholds from it.
export const HELD = Object.freeze({ withheld: 'about media the owner holds' });
export const PRIVATE = Object.freeze({ withheld: 'class P: shared with agents only when the owner turns on share.private for this project' });
// The most versions of a scene one ruling compares.
export const MAX_COMPARED = 200;
// How far a no reaches: this one item, a kind of item, or a standing rule.
export const REACH = ['item', 'kind', 'rule'];
export const PRECEDENT_STATUS = ['standing', 'open', 'superseded', 'reversed'];
export const WORDS_KINDS = ['verbatim', 'paraphrase'];
export const LINK_RELATIONS = ['example', 'broader', 'narrower', 'related', 'uses'];
// explained: the owner put the technique in his own words.
export const PRACTICE_STATES = ['done', 'stuck', 'done-unaided', 'skipped', 'explained'];
export const FADES = ['full', 'hint', 'label', 'goal'];

export const GRAPH_TRIGGERS = `
CREATE TRIGGER IF NOT EXISTS events_precedent_voice BEFORE INSERT ON events
  WHEN NEW.kind IN ('precedent', 'practice') AND NEW.actor NOT IN ('owner', 'relayed')
  BEGIN SELECT RAISE(ABORT, 'precedents and practice are the owner''s, or relayed'); END;
CREATE TRIGGER IF NOT EXISTS events_precedent_reach BEFORE INSERT ON events
  WHEN NEW.kind = 'precedent' AND NEW.actor = 'relayed' AND json_extract(NEW.payload, '$.scope') <> 'item'
    AND json_extract(NEW.payload, '$.words_kind') <> 'verbatim'
  BEGIN SELECT RAISE(ABORT, 'a relayed precedent wider than one item quotes the owner verbatim'); END;
`;

export const GRAPH_VIEWS = `
CREATE TABLE IF NOT EXISTS decisions (id TEXT PRIMARY KEY, event INTEGER NOT NULL, time TEXT NOT NULL, project TEXT NOT NULL, author TEXT NOT NULL,
  choice TEXT NOT NULL, scene TEXT, class TEXT NOT NULL, superseded_by TEXT, src TEXT, data TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS decisions_choice ON decisions (project, choice, event);
CREATE TABLE IF NOT EXISTS options (decision TEXT NOT NULL, n INTEGER NOT NULL, id TEXT NOT NULL, choice TEXT NOT NULL, label TEXT NOT NULL,
  data TEXT NOT NULL, PRIMARY KEY (decision, id));
CREATE TABLE IF NOT EXISTS precedents (id TEXT PRIMARY KEY, event INTEGER NOT NULL, time TEXT NOT NULL, project TEXT NOT NULL, author TEXT NOT NULL,
  kind TEXT NOT NULL, decision TEXT, scene TEXT, topics TEXT NOT NULL, scope TEXT NOT NULL, status TEXT NOT NULL, superseded_by TEXT,
  class TEXT NOT NULL, src TEXT, data TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS precedents_scene ON precedents (project, scene, event);
CREATE VIRTUAL TABLE IF NOT EXISTS precedent_search USING fts5(words, question, options, pick, rejected, context, scene, topics, tokenize = 'porter unicode61');
CREATE TABLE IF NOT EXISTS branches (id TEXT PRIMARY KEY, event INTEGER NOT NULL, time TEXT NOT NULL, project TEXT NOT NULL, author TEXT NOT NULL,
  scene TEXT NOT NULL, label TEXT NOT NULL, parent TEXT, class TEXT NOT NULL, src TEXT, data TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS branches_author ON branches (author);
CREATE INDEX IF NOT EXISTS branches_scene ON branches (project, scene, event);
CREATE INDEX IF NOT EXISTS branches_parent ON branches (parent);
CREATE TABLE IF NOT EXISTS branch_states (branch TEXT PRIMARY KEY, project TEXT NOT NULL, state TEXT, built_s REAL, row TEXT, held TEXT,
  held_options TEXT, held_by TEXT, held_time TEXT, hold_response TEXT, declined_event INTEGER,
  row_class TEXT, held_class TEXT, state_class TEXT NOT NULL DEFAULT 'D', author TEXT NOT NULL, owner_event INTEGER, event INTEGER NOT NULL, time TEXT NOT NULL,
  version_date TEXT, verdict TEXT, verdict_class TEXT, verdict_owner_event INTEGER, export_ref TEXT, export_class TEXT);
CREATE INDEX IF NOT EXISTS branch_states_project ON branch_states (project, branch);
CREATE TABLE IF NOT EXISTS concepts (id TEXT PRIMARY KEY, event INTEGER NOT NULL, time TEXT NOT NULL, author TEXT NOT NULL, label TEXT NOT NULL,
  digest TEXT NOT NULL, data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS concept_links (id TEXT PRIMARY KEY, event INTEGER NOT NULL, time TEXT NOT NULL, project TEXT, author TEXT NOT NULL,
  actor_type TEXT NOT NULL, from_uri TEXT NOT NULL, concept TEXT NOT NULL, relation TEXT NOT NULL, retracted_by TEXT, class TEXT NOT NULL, data TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS concept_links_concept ON concept_links (concept, relation);
CREATE INDEX IF NOT EXISTS concept_links_from ON concept_links (from_uri);
CREATE TABLE IF NOT EXISTS steps (id TEXT PRIMARY KEY, event INTEGER NOT NULL, time TEXT NOT NULL, project TEXT NOT NULL, author TEXT NOT NULL,
  decision TEXT, branch TEXT, technique TEXT, class TEXT NOT NULL, data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS actions (id TEXT PRIMARY KEY, event INTEGER NOT NULL, time TEXT NOT NULL, project TEXT NOT NULL, author TEXT NOT NULL,
  run TEXT NOT NULL, seq INTEGER NOT NULL, step TEXT, data TEXT NOT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS actions_run_seq ON actions (project, run, seq);
CREATE TABLE IF NOT EXISTS guides (id TEXT PRIMARY KEY, event INTEGER NOT NULL, time TEXT NOT NULL, project TEXT NOT NULL, author TEXT NOT NULL,
  title TEXT NOT NULL, supersedes TEXT, superseded_by TEXT, class TEXT NOT NULL, data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS practice (event INTEGER PRIMARY KEY, time TEXT NOT NULL, project TEXT NOT NULL, author TEXT NOT NULL, guide TEXT NOT NULL,
  step INTEGER NOT NULL, state TEXT NOT NULL, fade TEXT, data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS reveals (event INTEGER PRIMARY KEY, time TEXT NOT NULL, project TEXT NOT NULL, choice TEXT NOT NULL, options TEXT NOT NULL, branches TEXT NOT NULL);
CREATE VIRTUAL TABLE IF NOT EXISTS reason_search USING fts5(text, ref UNINDEXED, type UNINDEXED, project UNINDEXED, class UNINDEXED, asset UNINDEXED);
`;
export const GRAPH_TABLES = ['decisions', 'options', 'precedents', 'precedent_search', 'branches', 'branch_states', 'concepts', 'concept_links', 'steps', 'actions', 'guides', 'practice', 'reveals', 'reason_search'];

// ---------- small helpers ----------

const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const json = (s) => (s === null || s === undefined ? null : JSON.parse(s));
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const OPTION_ID = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,31}$/;
const CHOICE = /^[a-z0-9][a-z0-9_-]*(\.[a-z0-9_-]+){0,5}$/;
// What a record may cite as evidence: ids and cut0 addresses, never file paths.
const REF = /^(?:[a-z]{1,2}\d+|a[0-9a-f]{16}|cut0:\/\/[a-z_]+(?:\/[^\s]{1,240})?)$/;
const ISO = /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;
const LINE_NO = /:\d+(?:-\d+)?$/;

// Words for full-text search: lowercase, no short words, no common words. Words like "no", "not",
// "never" and "slow" stay: they carry meaning in a precedent.
const STOP = new Set(`a an and are as at be been but by can could do does for from had has have he her his how i if in into is it its
just let like make me more most my of on or our out over so some such than that the their them then there these they this those to
too up us use was we were what when where which while who why will with would you your she him all any each every one`.split(/\s+/));
export function terms(text) {
  const raw = String(text ?? '').toLowerCase().normalize('NFKC').match(/[\p{L}\p{N}]+/gu) ?? [];
  return [...new Set(raw.filter((t) => t.length > 1 && !STOP.has(t)))];
}
const anyOf = (ts) => ts.map((t) => `"${t.replaceAll('"', '')}"`).join(' OR ');

function check() {
  const problems = [];
  const api = {
    problems,
    fail: (field, fix) => { problems.push({ field, fix }); return undefined; },
    // Optional or required text, trimmed of nothing (owner words stay verbatim).
    text(v, field, { required = false, max = 4000, fix } = {}) {
      if (v === undefined || v === null || v === '') return required ? api.fail(field, fix ?? `add ${field}.`) : undefined;
      if (!isStr(v)) return api.fail(field, fix ?? `${field} is text.`);
      if (v.length > max) return api.fail(field, `${field} is at most ${max} characters; this has ${v.length}.`);
      return v;
    },
    list(v, field, { max = 50, fix } = {}) {
      if (v === undefined || v === null) return [];
      if (!Array.isArray(v)) return api.fail(field, fix ?? `${field} is a list.`) ?? [];
      if (v.length > max) return api.fail(field, `${field} has at most ${max} items; this has ${v.length}.`) ?? [];
      return v;
    },
    oneOf(v, field, values, { required = false, dflt } = {}) {
      if (v === undefined || v === null) return required ? api.fail(field, `add ${field}: one of ${values.join(', ')}.`) : dflt;
      if (!values.includes(v)) return api.fail(field, `${field} is one of ${values.join(', ')}.`);
      return v;
    },
    refs(v, field) {
      const out = api.list(v, field, { max: 100 });
      out.forEach((r, i) => {
        if (typeof r !== 'string' || !REF.test(r)) api.fail(`${field}[${i}]`, 'evidence lists ids ("o12", "c40", "p3", "d7", "t9", "s4") or cut0:// addresses, never file paths: post or ingest a file first, then cite its id.');
      });
      return out.filter((r) => typeof r === 'string' && REF.test(r));
    },
    cls(v, field = 'class') { return api.oneOf(v, field, ['D', 'P'], { dflt: 'D' }); },
    time(v, field) {
      if (v === undefined || v === null) return undefined;
      if (typeof v !== 'string' || !ISO.test(v)) return api.fail(field, `${field} is a date and time like "2026-01-31T16:34:00Z".`);
      return v;
    },
    topics(v, field = 'topics') {
      const out = api.list(v, field, { max: 12 });
      const bad = out.filter((t) => typeof t !== 'string' || !SLUG.test(t) || t.length > 32);
      if (bad.length) api.fail(field, 'topics are short lowercase words or dashed words, e.g. ["song", "pace", "lettering"].');
      return [...new Set(out.filter((t) => typeof t === 'string' && SLUG.test(t)))];
    },
    source(v, field = 'source', { strict = false } = {}) {
      // Where the words were written down: the text and the file, never a line number (lines move).
      const out = [];
      api.list(v, field, { max: 20 }).forEach((s, i) => {
        const f = `${field}[${i}]`;
        if (!s || typeof s !== 'object' || Array.isArray(s)) return api.fail(f, 'each source is {"file": "notes/story.md", "quote": "the words as written"}.');
        if ('line' in s || 'lines' in s || LINE_NO.test(String(s.file ?? ''))) return api.fail(f, 'quote by text plus file, never by line number: lines move. Give {"file", "quote"}; the door finds the line when it shows the source.');
        if (strict) api.problems.push(...unknownFields(s, ['file', 'quote'], { prefix: f, what: 'source', skip: ['line', 'lines'] }));
        const file = api.text(s.file, `${f}.file`, { required: true, max: 300 });
        if (file && (file.startsWith('/') || file.startsWith('~') || /^[A-Za-z]:[\\/]/.test(file))) return api.fail(`${f}.file`, 'file is relative to the project\'s notes, e.g. "notes/story.md", never an absolute path.');
        const quote = api.text(s.quote, `${f}.quote`, { required: true, max: 2000, fix: 'add quote: the words as they are written in the file.' });
        if (file && quote) out.push({ file, quote });
      });
      return out;
    },
    done() { if (problems.length) throw new Refusal(problems); },
  };
  return api;
}

// A time on an asset's own grid, as exact text.
function timeOn(asset, v, field, c) {
  const t = readTime(v);
  if (!t) return c.fail(field, `${field} is seconds, as a number (12.5) or exactly ("25/2").`);
  const grid = gridOf(asset);
  const s = snap(t, grid);
  if (asset.duration && s.toNumber() > asset.duration + 0.001) return c.fail(field, `${field} ${round6(s.toNumber())} s is past the end of ${asset.id} (${asset.duration} s).`);
  return s.toString();
}

// ---------- the views: applying events ----------

// The labels of the branches a precedent compared, by id; null when it compared none.
function branchLabels(db, ids) {
  if (!Array.isArray(ids)) return null;
  return new Map(ids.map((id) => [id, db.prepare('SELECT label FROM branches WHERE id = ?').get(id)?.label ?? null]));
}

// Apply one story event to its views. `ctx` gives the database and the main search index.
export function applyGraph(ctx, ev, p) {
  const { db, index } = ctx;
  const run = (sql, ...a) => db.prepare(sql).run(...a);
  const get = (sql, ...a) => db.prepare(sql).get(...a);
  // A version or a step is found by what it shows in the main index, and with its reasons in its own
  // one, searched only where the reader may read them (door-graph.mjs).
  const indexReasons = (text, ref, type, asset) => run('INSERT INTO reason_search (text, ref, type, project, class, asset) VALUES (?, ?, ?, ?, ?, ?)',
    text.slice(0, 20000), ref, type, ev.project ?? '', ev.class, asset);
  // The scene a record names, made when it names a new one (scenes.mjs), and the words of its key.
  const scene = ['decision', 'precedent', 'branch'].includes(ev.kind) ? placeScene(db, ev.project, ev, sceneGiven(p)) : null;
  const sceneWords = scene ? (get('SELECT key FROM scenes WHERE project = ? AND id = ?', ev.project, scene)?.key ?? '').replace(/-/g, ' ') : '';
  const ftsPrecedent = (rowid, f) => run('INSERT INTO precedent_search (rowid, words, question, options, pick, rejected, context, scene, topics) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    rowid, f.words ?? '', f.question ?? '', f.options ?? '', f.pick ?? '', f.rejected ?? '', f.context ?? '', sceneWords, (f.topics ?? []).join(' '));
  switch (ev.kind) {
    case 'decision': {
      const old = get('SELECT id, event FROM decisions WHERE project = ? AND choice = ? AND superseded_by IS NULL', ev.project, p.choice);
      run('INSERT INTO decisions (id, event, time, project, author, choice, scene, class, superseded_by, src, data) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)',
        ev.ref, ev.id, ev.time, ev.project, ev.actor, p.choice, scene, ev.class, p.src ?? null, JSON.stringify(p));
      p.options.forEach((o, n) => run('INSERT INTO options (decision, n, id, choice, label, data) VALUES (?, ?, ?, ?, ?, ?)', ev.ref, n, o.id, p.choice, o.label, JSON.stringify(o)));
      if (old) {
        run('UPDATE decisions SET superseded_by = ? WHERE id = ?', ev.ref, old.id);
        run('DELETE FROM precedent_search WHERE rowid = ?', old.event);
      }
      // An open decision is searchable until the owner rules on it.
      ftsPrecedent(ev.id, { question: p.question, options: p.options.map((o) => o.label).join(' | '), context: p.context, topics: p.topics });
      index(`${p.question}\n${p.options.map((o) => o.label).join('\n')}\n${p.context ?? ''}`, ev.ref, 'decision', ev.project, ev.class, null);
      break;
    }
    case 'precedent': {
      const status = p.kind === 'question' ? 'open' : 'standing';
      run(`INSERT INTO precedents (id, event, time, project, author, kind, decision, scene, topics, scope, status, superseded_by, class, src, data)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)`, ev.ref, ev.id, ev.time, ev.project, ev.actor, p.kind, p.decision ?? null, scene,
      JSON.stringify(p.topics ?? []), p.scope, status, ev.class, p.src ?? null, JSON.stringify(p));
      for (const id of p.supersedes ?? []) {
        run('UPDATE precedents SET status = ?, superseded_by = ? WHERE id = ?', p.kind === 'reversal' ? 'reversed' : 'superseded', ev.ref, id);
      }
      let d = null;
      if (p.decision) {
        const row = get('SELECT * FROM decisions WHERE id = ?', p.decision);
        d = row ? JSON.parse(row.data) : null;
        if (RULINGS.has(p.kind)) {
          run(`UPDATE precedents SET status = 'superseded', superseded_by = ? WHERE decision = ? AND id <> ? AND status IN ('standing', 'open')
            AND kind IN ('pick', 'rejection', 'delegation')`, ev.ref, p.decision, ev.ref);
          if (row) run('DELETE FROM precedent_search WHERE rowid = ?', row.event);
        }
      }
      const versions = branchLabels(db, p.branches);
      if (versions && RULINGS.has(p.kind)) {
        run(`UPDATE precedents SET status = 'superseded', superseded_by = ? WHERE project = ? AND scene IS ? AND decision IS NULL AND id <> ? AND status IN ('standing', 'open')
          AND kind IN ('pick', 'rejection', 'delegation') AND json_extract(data, '$.branches') IS NOT NULL`, ev.ref, ev.project, scene, ev.ref);
      }
      const label = (id) => d?.options.find((o) => o.id === id)?.label ?? versions?.get(id) ?? id;
      ftsPrecedent(ev.id, {
        words: [p.text, ...(p.feeling ?? []), ...(p.source ?? []).map((s) => s.quote)].filter(Boolean).join('\n'),
        question: d?.question ?? p.question, options: (d ? d.options.map((o) => o.label) : versions ? [...versions.values()] : p.options ?? []).join(' | '),
        pick: p.pick ? label(p.pick) : '', rejected: (p.rejected ?? []).map((r) => `${label(r.option)} ${r.reason ?? ''}`).join(' | ') + (p.kind_of ? ` ${p.kind_of}` : ''),
        context: p.context, topics: p.topics,
      });
      index([p.text, d?.question ?? p.question, p.pick ? label(p.pick) : null, p.kind_of, p.context].filter(Boolean).join('\n'), ev.ref, 'precedent', ev.project, ev.class, null);
      break;
    }
    case 'branch':
      run('INSERT INTO branches (id, event, time, project, author, scene, label, parent, class, src, data) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        ev.ref, ev.id, ev.time, ev.project, ev.actor, scene ?? FILM, p.label, p.parent ?? null, ev.class, p.src ?? null, JSON.stringify(p));
      if (p.state !== undefined || p.built_s !== undefined || p.row !== undefined || p.held !== undefined || p.held_options !== undefined || p.date !== undefined || p.verdict !== undefined || p.export !== undefined) {
        const rowVal = p.row ?? null;
        const heldVal = p.held ?? null;
        const heldOpts = heldVal !== null && Array.isArray(p.held_options) ? JSON.stringify(p.held_options) : null;
        const verdictObj = p.verdict ? {
          status: p.verdict.status ?? null, text: p.verdict.text ?? null,
          by: ev.actor, verified: ev.actor_type === 'owner', at: ev.time, event: ev.id,
        } : null;
        const exportClass = p.export ? (p.export.file ? 'N' : ev.class) : null;
        run(`INSERT OR REPLACE INTO branch_states (branch, project, state, built_s, row, held, held_options, held_by, held_time, hold_response, declined_event, row_class, held_class, state_class, author, owner_event, event, time, version_date, verdict, verdict_class, verdict_owner_event, export_ref, export_class)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ev.ref, ev.project, p.state ?? null, p.built_s ?? null, rowVal, heldVal, heldOpts,
        heldVal !== null ? ev.actor : null, heldVal !== null ? ev.time : null,
        rowVal === null ? null : ev.class, heldVal === null ? null : ev.class, ev.class, ev.actor, ev.id, ev.time,
        p.date ?? null, verdictObj ? JSON.stringify(verdictObj) : null, verdictObj ? ev.class : null,
        verdictObj && ev.actor_type === 'owner' ? ev.id : null,
        p.export ? JSON.stringify(p.export) : null, exportClass);
      }
      index(`${p.label}\n${p.direction ?? ''}\n${sceneWords}`, ev.ref, 'branch', ev.project, ev.class, p.ranges[0]?.asset ?? null);
      indexReasons(`${p.label}\n${sceneWords}\n${p.rationale ?? ''}\n${p.why && p.why !== p.rationale ? p.why : ''}`, ev.ref, 'branch', p.ranges[0]?.asset ?? null);
      break;
    case 'version_state': {
      const cur = get('SELECT * FROM branch_states WHERE branch = ?', p.branch);
      const brow = cur ? null : get('SELECT data, class, author, time, event FROM branches WHERE id = ?', p.branch);
      const bdata = brow ? json(brow.data) ?? {} : {};
      const state = Object.hasOwn(p, 'state') ? p.state : (cur ? cur.state : (bdata.state ?? null));
      const built_s = Object.hasOwn(p, 'built_s') ? p.built_s : (cur ? cur.built_s : (bdata.built_s ?? null));
      const rowVal = Object.hasOwn(p, 'row') ? p.row : (cur ? cur.row : (bdata.row ?? null));
      const heldTouched = Object.hasOwn(p, 'held');
      const heldVal = heldTouched ? p.held : (cur ? cur.held : (bdata.held ?? null));
      let heldOpts = cur ? cur.held_options : (bdata.held !== undefined && Array.isArray(bdata.held_options) ? JSON.stringify(bdata.held_options) : null);
      let heldBy = cur ? cur.held_by : (bdata.held ? (brow?.author ?? null) : null);
      let heldTime = cur ? cur.held_time : (bdata.held ? (brow?.time ?? null) : null);
      let holdResponse = cur?.hold_response ?? null;
      if (heldTouched) {
        if (p.held === null) {
          heldOpts = null;
          heldBy = null;
          heldTime = null;
        } else {
          heldBy = ev.actor;
          heldTime = ev.time;
          holdResponse = null;
          heldOpts = Object.hasOwn(p, 'held_options')
            ? (p.held_options ? JSON.stringify(p.held_options) : null)
            : (cur?.held === p.held ? (cur?.held_options ?? null) : null);
        }
      } else if (Object.hasOwn(p, 'held_options')) {
        heldOpts = heldVal !== null && p.held_options ? JSON.stringify(p.held_options) : null;
      }
      const rowClass = Object.hasOwn(p, 'row') ? (p.row === null ? null : ev.class) : (cur?.row_class ?? null);
      const heldClass = heldTouched ? (p.held === null ? null : ev.class) : (cur?.held_class ?? null);
      const stateClass = ev.class === 'P' ? 'P' : (cur?.state_class ?? brow?.class ?? 'D');
      const ownerEvent = ev.actor === 'owner' ? ev.id : (cur?.owner_event ?? null);
      const versionDate = Object.hasOwn(p, 'date') ? p.date : (cur ? cur.version_date : (bdata.date ?? null));
      const verdictTouched = Object.hasOwn(p, 'verdict');
      const verdictVal = verdictTouched
        ? (p.verdict === null ? null : JSON.stringify({ status: p.verdict.status ?? null, text: p.verdict.text ?? null, by: ev.actor, verified: ev.actor_type === 'owner', at: ev.time, event: ev.id }))
        : (cur ? cur.verdict : (bdata.verdict ? JSON.stringify({ status: bdata.verdict.status ?? null, text: bdata.verdict.text ?? null, by: brow?.author ?? 'owner', verified: brow?.author === 'owner', at: brow?.time ?? ev.time, event: brow?.event ?? ev.id }) : null));
      const verdictClass = verdictTouched ? (p.verdict === null ? null : ev.class) : (cur?.verdict_class ?? (verdictVal ? (brow?.class ?? 'D') : null));
      const verdictOwnerEvent = verdictTouched
        ? (ev.actor_type === 'owner' ? (p.verdict === null ? null : ev.id) : (cur?.verdict_owner_event ?? null))
        : (cur?.verdict_owner_event ?? null);
      const exportTouched = Object.hasOwn(p, 'export');
      const exportRef = exportTouched
        ? (p.export === null ? null : JSON.stringify(p.export))
        : (cur ? cur.export_ref : (bdata.export ? JSON.stringify(bdata.export) : null));
      const exportClass = exportTouched
        ? (p.export === null ? null : (p.export.file ? 'N' : ev.class))
        : (cur?.export_class ?? (bdata.export ? (bdata.export.file ? 'N' : (brow?.class ?? 'D')) : null));
      run(`INSERT OR REPLACE INTO branch_states (branch, project, state, built_s, row, held, held_options, held_by, held_time, hold_response, declined_event, row_class, held_class, state_class, author, owner_event, event, time, version_date, verdict, verdict_class, verdict_owner_event, export_ref, export_class)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      p.branch, ev.project, state, built_s, rowVal, heldVal, heldOpts, heldBy, heldTime, holdResponse, cur?.declined_event ?? null,
      rowClass, heldClass, stateClass, ev.actor, ownerEvent, ev.id, ev.time,
      versionDate, verdictVal, verdictClass, verdictOwnerEvent, exportRef, exportClass);
      break;
    }
    case 'version_hold': {
      const cur = get('SELECT * FROM branch_states WHERE branch = ?', p.branch);
      const response = {
        action: p.action, event: ev.id, time: ev.time, class: ev.class,
        held_was: p.held_was ?? cur?.held ?? null,
        to: p.to ?? null,
        ...(p.option !== undefined ? { option: p.option, option_label: p.option_label ?? null } : {}),
        ...(p.text !== undefined ? { text: p.text } : {}),
      };
      const ownerEvent = p.action === 'decline' ? ev.id : (cur?.owner_event ?? null);
      const declinedEvent = p.action === 'decline' ? ev.id : (cur?.declined_event ?? null);
      const stateClass = ev.class === 'P' ? 'P' : (cur?.state_class ?? 'D');
      run(`INSERT OR REPLACE INTO branch_states (branch, project, state, built_s, row, held, held_options, held_by, held_time, hold_response, declined_event, row_class, held_class, state_class, author, owner_event, event, time, version_date, verdict, verdict_class, verdict_owner_event, export_ref, export_class)
        VALUES (?, ?, ?, ?, ?, NULL, NULL, NULL, NULL, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      p.branch, ev.project, cur?.state ?? null, cur?.built_s ?? null, cur?.row ?? null,
      JSON.stringify(response), declinedEvent, cur?.row_class ?? null, stateClass, ev.actor, ownerEvent, ev.id, ev.time,
      cur?.version_date ?? null, cur?.verdict ?? null, cur?.verdict_class ?? null, cur?.verdict_owner_event ?? null,
      cur?.export_ref ?? null, cur?.export_class ?? null);
      if (p.text || p.option_label) {
        index([p.text, p.option_label, p.held_was].filter(Boolean).join('\n'), p.branch, 'version_hold', ev.project, ev.class, null);
      }
      break;
    }
    case 'concept': {
      run('INSERT OR REPLACE INTO concepts (id, event, time, author, label, digest, data) VALUES (?, ?, ?, ?, ?, ?, ?)',
        p.id, ev.id, ev.time, ev.actor, p.prefLabel, p.digest, JSON.stringify(p));
      // One search row per concept: the newest version's words replace the older.
      db.prepare("DELETE FROM search WHERE type = 'concept' AND ref = ?").run(p.id);
      index([p.prefLabel, ...(p.altLabel ?? []), p.definition, p.scopeNote, ...(p.feels_like ?? []).map((f) => f.word)].filter(Boolean).join('\n'), p.id, 'concept', '', 'D', null);
      break;
    }
    case 'concept_link':
      if (p.retracts) run('UPDATE concept_links SET retracted_by = ? WHERE id = ?', ev.ref, p.retracts);
      else {
        run('INSERT INTO concept_links (id, event, time, project, author, actor_type, from_uri, concept, relation, retracted_by, class, data) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)',
          ev.ref, ev.id, ev.time, ev.project, ev.actor, ev.actor_type, p.from, p.to, p.relation, ev.class, JSON.stringify(p));
      }
      break;
    case 'step':
      run('INSERT INTO steps (id, event, time, project, author, decision, branch, technique, class, data) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        ev.ref, ev.id, ev.time, ev.project, ev.actor, p.decision ?? null, p.branch ?? null, p.technique ?? null, ev.class, JSON.stringify(p));
      index([p.do, p.check].filter(Boolean).join('\n'), ev.ref, 'step', ev.project, ev.class, null);
      indexReasons([p.do, p.why, p.check].filter(Boolean).join('\n'), ev.ref, 'step', null);
      break;
    case 'action':
      run('INSERT OR IGNORE INTO actions (id, event, time, project, author, run, seq, step, data) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        ev.ref, ev.id, ev.time, ev.project, ev.actor, p.run, p.seq, p.step ?? null, JSON.stringify(p));
      break;
    case 'guide':
      run('INSERT INTO guides (id, event, time, project, author, title, supersedes, superseded_by, class, data) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)',
        ev.ref, ev.id, ev.time, ev.project, ev.actor, p.title, p.supersedes ?? null, ev.class, JSON.stringify(p));
      if (p.supersedes) run('UPDATE guides SET superseded_by = ? WHERE id = ?', ev.ref, p.supersedes);
      index(`${p.title}\n${p.goal}\n${p.why}\n${p.subgoals.map((s) => `${s.label} ${s.steps.map((x) => x.do).join(' ')}`).join('\n')}`, ev.ref, 'guide', ev.project, ev.class, null);
      break;
    case 'practice':
      run('INSERT INTO practice (event, time, project, author, guide, step, state, fade, data) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        ev.id, ev.time, ev.project, ev.actor, p.guide, p.step, p.state, p.fade ?? null, JSON.stringify(p));
      break;
    // The owner looked at a choice's reasons before picking (reasons.mjs).
    case 'reveal':
      run('INSERT INTO reveals (event, time, project, choice, options, branches) VALUES (?, ?, ?, ?, ?, ?)', ev.id, ev.time, ev.project, p.choice, JSON.stringify(p.options), JSON.stringify(p.branches ?? []));
      break;
    default:
      return false;
  }
  return true;
}

// ---------- reading and writing ----------

// A batch of the owner's picks picks each choice once: a decision, or the versions of a scene.
const choiceOfPick = (p) => (p.kind !== 'pick' ? null : p.decision ?? (p.branches ? `versions:${p.scene}` : null));
function onePick(project, payload, earlier = []) {
  const key = choiceOfPick(payload);
  if (key && earlier.some((e) => e.kind === 'precedent' && e.project === project && choiceOfPick(e.payload) === key)) {
    throw new Refusal({ field: 'ops', fix: `this batch picks ${key} twice: keep one of the two picks.` }, 409);
  }
}

// The story-record half of the store. `ctx` comes from openStore: db, tx, append, needProject,
// assetIn (an asset of a project, or null), getPost and getClaim.
export function graphStore(ctx) {
  const { db, tx, append, needProject } = ctx;
  const get = (sql, ...a) => db.prepare(sql).get(...a);
  const all = (sql, ...a) => db.prepare(sql).all(...a);
  const assetOf = (project) => (id) => ctx.assetIn(project, id);
  const decisionRow = (id) => get('SELECT * FROM decisions WHERE id = ?', id);
  const conceptRow = (id) => get('SELECT * FROM concepts WHERE id = ?', id);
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
    return c.list(list, field, { max: 2000 }).map((m, i) => {
      try {
        const s = parseSubject(m, { project, getAsset: assetOf(project), extraFields }, `${field}[${i}]`);
        return s.about ? s : c.fail(`${field}[${i}]`, 'give an asset or a range, not the whole project.');
      } catch (e) { c.problems.push(...e.problems); return null; }
    }).filter(Boolean);
  }
  function song(project, s, field, c) {
    if (s === undefined || s === null) return undefined;
    if (typeof s !== 'object' || Array.isArray(s)) return c.fail(field, `${field} is {"asset": "<song asset id>", "song_in": seconds into the song, "film_in": seconds into the film}.`);
    c.problems.push(...unknownFields(s, ['asset', 'song_in', 'film_in'], { prefix: field, what: 'song' }));
    const a = typeof s.asset === 'string' && ASSET_ID.test(s.asset) ? assetOf(project)(s.asset) : null;
    if (!a || !['audio', 'video'].includes(a.type)) return c.fail(`${field}.asset`, `asset ${JSON.stringify(s.asset)} is not a sound or video asset of project ${project}.`);
    const songIn = timeOn(a, s.song_in ?? 0, `${field}.song_in`, c);
    const filmIn = readTime(s.film_in ?? 0);
    if (!filmIn) c.fail(`${field}.film_in`, `${field}.film_in is seconds into the film, e.g. 6 or "12/5".`);
    return songIn && filmIn ? { asset: a.id, song_in: songIn, film_in: filmIn.toString(), song_in_s: round6(readTime(songIn).toNumber()), film_in_s: round6(filmIn.toNumber()) } : undefined;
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
    if (row.superseded_by) return c.fail(field, `decision ${id} has a newer version, ${row.superseded_by}: answer that one.`);
    return { ...row, data: JSON.parse(row.data) };
  };

  function checkDecision(project, input) {
    const c = check();
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Refusal({ field: 'decision', fix: 'a decision is an object: {"choice", "scene", "question", "options": [{"id", "label"}]}.' });
    c.problems.push(...unknownFields(input, ['choice', 'question', 'scene', 'planned_after', 'topics', 'context', 'options', 'post', 'branch', 'source', 'class'], { what: 'decision', skip: ['part'] }));
    const choice = input.choice;
    if (!(typeof choice === 'string' && CHOICE.test(choice) && choice.length <= 120)) c.fail('choice', 'add choice: a stable key for this question across versions, dotted lowercase, e.g. "opening.song". A new decision with the same choice is its next version.');
    const question = c.text(input.question, 'question', { required: true, max: 1000, fix: 'add question: what the owner is asked, in one sentence.' });
    const scene = sceneField(project, input, c);
    const plannedAfter = plannedAfterField(project, input, scene, c);
    const topics = c.topics(input.topics);
    const context = c.text(input.context, 'context', { max: 4000 });
    const options = c.list(input.options, 'options', { max: 12 });
    if (options.length < 2) c.fail('options', 'give at least two options, each {"id": "A", "label": "short text"}. For a yes or no question use ids "yes" and "no".');
    const ids = new Set();
    let recommended = 0;
    const opts = options.map((o, i) => {
      const f = `options[${i}]`;
      if (!o || typeof o !== 'object' || Array.isArray(o)) return c.fail(f, 'each option is {"id", "label", "recommended", "media", "song", "branch", "version"}.');
      c.problems.push(...unknownFields(o, ['id', 'label', 'recommended', 'media', 'song', 'branch', 'version', 'note'], { prefix: f, what: 'decision option' }));
      if (!(typeof o.id === 'string' && OPTION_ID.test(o.id))) c.fail(`${f}.id`, 'id is short: letters, digits, dots, dashes, e.g. "A" or "warm-blue".');
      else if (ids.has(o.id)) c.fail(`${f}.id`, `option id ${o.id} is used twice.`);
      ids.add(o.id);
      const label = c.text(o.label, `${f}.label`, { required: true, max: 300, fix: 'add label: the short text the owner reads for this option.' });
      if (o.recommended !== undefined && !isBool(o.recommended)) c.fail(`${f}.recommended`, 'recommended is true or false.');
      if (o.recommended === true) recommended++;
      const media = mediaList(project, o.media, `${f}.media`, c).map((s) => s.subject);
      const sg = song(project, o.song, `${f}.song`, c);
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
    const { source, src } = sourceKey(input.source, c);
    const cls = c.cls(input.class);
    c.done();
    return { class: cls, payload: { choice, question, ...scene, ...plannedAfter, topics, options: opts, ...(context ? { context } : {}), ...(post ? { post } : {}), ...(branch ? { branch } : {}), ...(source ? { source, src } : {}) } };
  }

  function checkPrecedent(env, project, input) {
    const c = check();
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Refusal({ field: 'precedent', fix: 'a precedent is an object: {"kind", "decision" or "question", "pick", "rejected", "scope", "text", "words_kind"}.' });
    const relayed = env.actor === 'relayed';
    if (relayed) {
      c.problems.push(...unknownFields(input, [
        'kind', 'decision', 'branches', 'scene', 'thread', 'topics', 'question', 'options', 'pick', 'rejected',
        'scope', 'kind_of', 'text', 'words_kind', 'supersedes', 'cites', 'feeling', 'source', 'origin',
        'said_at', 'chat_time', 'context', 'from', 'class', 'level', 'lock',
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
      if (list.length < 2) c.fail('branches', 'branches lists at least two versions of one scene that the owner compared.');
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
    if (scope === 'kind' && !kindOf) c.fail('kind_of', 'a no to a kind of item says which kind, in the owner\'s terms, e.g. "drama soundtrack songs".');
    let text = c.text(input.text, 'text', { max: 8000 });
    if (relayed && !text) c.fail('text', 'add text: the owner\'s words. A relayed precedent always carries them.');
    let wordsKind = c.oneOf(input.words_kind, 'words_kind', WORDS_KINDS);
    if (env.actor === 'owner') wordsKind = text ? 'verbatim' : undefined;
    else if (text && !wordsKind) c.fail('words_kind', 'add words_kind: "verbatim" when text is exactly what the owner said or wrote, "paraphrase" when it is not.');
    if (relayed && scope !== 'item' && wordsKind !== 'verbatim') {
      c.fail('scope', `a paraphrase cannot set scope "${scope}": quote the owner verbatim, or record scope "item" and ask the owner to confirm the wider rule on the board.`);
    }
    const supersedes = c.list(input.supersedes, 'supersedes', { max: 20 });
    const replaced = [];
    supersedes.forEach((id, i) => {
      const row = typeof id === 'string' ? get('SELECT * FROM precedents WHERE id = ?', id) : null;
      const f = `supersedes[${i}]`;
      if (!row || row.project !== project) return c.fail(f, `precedent ${JSON.stringify(id)} does not exist in project ${project}.`);
      replaced.push(row.class);
      if (row.superseded_by) return c.fail(f, `precedent ${id} was already replaced by ${row.superseded_by}: supersede that one.`);
      // A relayed record never changes what the owner decided, and never loosens a standing no,
      // whoever recorded it: a relay only makes things stricter. Only the owner does, on the board.
      if (env.actor !== 'owner' && row.author === 'owner') return c.fail(f, `${id} is the owner's own: only the owner replaces or reverses it; the owner lifts it on the board. Relay the owner's words without supersedes, or post a decision asking the owner.`);
      if (env.actor !== 'owner' && row.kind === 'rejection' && row.status === 'standing') return c.fail(f, `${id} is a standing no, and a relay only makes things stricter: the owner lifts it on the board. Relay the owner's words without supersedes, or post a decision asking the owner.`);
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
    const saidAt = c.time(input.said_at ?? input.chat_time, input.said_at !== undefined ? 'said_at' : 'chat_time');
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
      const key = subjectOf({ decision: d?.id, branches: asked && !d ? ids : undefined, rejected, kind_of: kindOf, text, scene: scene.scene ?? scene.scene_name, thread: thread ?? undefined });
      const lifted = key ? all(`SELECT p.data, p.scene FROM precedents p JOIN precedents r ON r.id = p.superseded_by
        WHERE p.project = ? AND p.kind = 'rejection' AND p.status = 'reversed' AND r.author = 'owner'`, project).some((x) => subjectOf({ ...JSON.parse(x.data), scene: x.scene ?? undefined }) === key) : false;
      if (lifted) c.fail('text', 'the owner lifted this for good; only the owner can give it again. Post a decision asking the owner.');
    }
    const wanted = c.cls(input.class);
    const cls = [d?.class, ...(versions ?? []).map((r) => r.class), ...replaced].includes('P') ? 'P' : wanted;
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
        ...(source.length ? { source } : {}), ...(origin ? { origin } : {}), ...(saidAt ? { said_at: saidAt } : {}), ...(supersedes.length ? { supersedes } : {}), ...(cites.length ? { cites: [...new Set(cites)] } : {}),
        ...(context ? { context } : {}), ...(from ? { from, src } : {}), ...(relayed && env.relayed_by ? { relayed_by: env.relayed_by } : {}), ...(relayed && env.relayed_model ? { model: env.relayed_model } : {}),
      },
    };
  }

  function checkBranch(env, project, input) {
    const c = check();
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Refusal({ field: 'branch', fix: 'a branch is an object: {"scene", "label", "parent", "rationale", "ranges"}.' });
    c.problems.push(...unknownFields(input, [
      'scene', 'planned_after', 'label', 'direction', 'why', 'rationale', 'state', 'built_s', 'row', 'held', 'held_options', 'planned_s',
      'duration_s', 'parent', 'ranges', 'song', 'option', 'post', 'source', 'class',
      'methods', 'concepts', 'answers_notes', 'reference', 'date', 'verdict', 'export',
    ], { what: 'a branch', skip: ['part'] }));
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
    try { vState = checkVersionState(input, '', { branchExists }); } catch (e) {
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
      const row = o && typeof o === 'object' ? get('SELECT d.project FROM options o JOIN decisions d ON d.id = o.decision WHERE o.decision = ? AND o.id = ?', o.decision, o.option) : null;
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
      throw new Refusal({ field: 'version_state', fix: 'version_state is {"branch": "b12", "state"?, "built_s"?, "row"?, "held"?, "held_options"?, "date"?, "verdict"?, "export"?}.' });
    }
    if (env.type !== 'owner') {
      const bad = unknownFields(input, ['branch', 'state', 'built_s', 'row', 'held', 'held_options', 'date', 'verdict', 'export', 'class'], { what: 'version_state' });
      if (bad.length) throw new Refusal(bad);
    }
    if (!isStr(input.branch) || !/^b\d+$/.test(input.branch)) {
      throw new Refusal({ field: 'branch', fix: 'branch is a version id ("b12"): read the story for its versions.' });
    }
    const b = get('SELECT id, project, author FROM branches WHERE id = ?', input.branch);
    if (!b || b.project !== project) {
      throw new Refusal({ field: 'branch', fix: `version ${input.branch} does not exist in project ${project}.` }, 404);
    }
    const bs = get('SELECT * FROM branch_states WHERE branch = ?', b.id);
    if (env.type !== 'owner') {
      const isDaemonCritic = env.type === 'daemon';
      const isCriticAgent = !isDaemonCritic
        && Object.keys(input).every((k) => ['branch', 'held', 'held_options', 'class'].includes(k))
        && input.held !== null && input.held !== undefined
        && get('SELECT role FROM role_joins WHERE lane = ? ORDER BY event DESC LIMIT 1', env.actor)?.role === 'critic';
      if (!isDaemonCritic && !isCriticAgent && b.author !== env.actor) {
        throw new Refusal({ field: 'branch', fix: `version ${b.id} is ${b.author === 'owner' ? 'the owner\'s' : `${b.author}'s`}: a lane updates only versions it authored.` }, 403);
      }
      if (bs && bs.owner_event !== null) {
        throw new Refusal({ field: 'branch', fix: `the owner has set the state of version ${b.id}: a lane cannot overwrite or clear the owner's version state.` }, 409);
      }
      if (Object.hasOwn(input, 'verdict') && bs && bs.verdict_owner_event !== null) {
        throw new Refusal({ field: 'verdict', fix: `the owner has already given a verdict on version ${b.id}: a lane cannot overwrite or clear it.` }, 409);
      }
    }
    const c = check();
    const cls = c.cls(input.class);
    c.done();
    const branchExists = (id) => !!get('SELECT 1 FROM branches WHERE id = ? AND project = ?', id, project);
    const exportExists = (id) => !!get('SELECT 1 FROM exports WHERE id = ? AND project = ?', id, project);
    const assetExists = (id) => !!assetOf(project)(id);
    const hasMeta = Object.hasOwn(input, 'date') || Object.hasOwn(input, 'verdict') || Object.hasOwn(input, 'export');
    const fields = checkVersionState(input, '', { allowNull: true, requireOne: !hasMeta, branchExists, currentlyHeld: bs?.held != null });
    if (Object.hasOwn(input, 'date')) fields.date = checkVersionDate(input.date, 'date', { allowNull: true });
    if (Object.hasOwn(input, 'verdict')) fields.verdict = checkVersionVerdict(input.verdict, 'verdict', { allowNull: true });
    if (Object.hasOwn(input, 'export')) {
      fields.export = checkVersionExport(input.export, 'export', { allowNull: true, owner: env.type === 'owner', exportExists, assetExists });
    }
    if (!Object.keys(fields).length) {
      throw new Refusal({ field: 'version_state', fix: 'give at least one of state, built_s, row, held, held_options, date, verdict or export.' });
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
      c.problems.push(...unknownFields(input, ['title', 'goal', 'why', 'subgoals', 'supersedes', 'app', 'pitfalls', 'source_runs', 'outcome', 'class'], { what: 'guide' }));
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

  // ---------- outputs ----------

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
      choice: d.choice, scene: row.scene, topics: d.topics, question: d.question, options: d.options,
      context: d.context ?? null, post: d.post ?? null, branch: d.branch ?? null, source: d.source ?? null,
      superseded_by: row.superseded_by, status, ruling: live ? live.id : null, ...(live ? { model: live.model ?? null } : {}), precedents: rulings.map((p) => p.id),
    };
  }
  function precedentOut(row, decisionData = undefined) {
    if (!row) return null;
    const p = JSON.parse(row.data);
    const d = decisionData !== undefined ? decisionData : (p.decision ? JSON.parse(decisionRow(p.decision)?.data ?? 'null') : null);
    const versions = branchLabels(db, p.branches);
    const label = (id) => d?.options.find((o) => o.id === id)?.label ?? versions?.get(id) ?? null;
    const named = d || versions;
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
      pick: p.pick ? (named ? { id: p.pick, label: label(p.pick) } : { label: p.pick }) : null,
      rejected: (p.rejected ?? []).map((r) => (named ? { id: r.option, label: label(r.option), reason: r.reason ?? null } : { label: r.option, reason: r.reason ?? null })),
      scope: p.scope, kind_of: p.kind_of ?? null,
      words: p.text ? { text: p.text, kind: p.words_kind ?? 'verbatim' } : null, feeling: p.feeling ?? [],
      source: p.source ?? [], origin: p.origin ?? null, said_at: p.said_at ?? null, supersedes: p.supersedes ?? [], context: p.context ?? null,
      ...(p.from ? { from: p.from } : {}),
    };
  }
  function branchOut(row, kids = null, st = undefined) {
    if (!row) return null;
    // Its scene as the view resolved it, not as its payload named it (an id, a name, or a part).
    const { part: _p, part_label: _l, scene_name: _n, scene: _s, scene_ref: _sr, request: _req, owner: _own, ...b } = JSON.parse(row.data);
    const children = kids ?? all('SELECT id FROM branches WHERE parent = ? ORDER BY event', row.id).map((r) => r.id);
    const stateRow = st === undefined ? (get('SELECT * FROM branch_states WHERE branch = ?', row.id) ?? null) : st;
    const state = stateRow ? stateRow.state : (b.state ?? null);
    const built_s = stateRow ? stateRow.built_s : (b.built_s ?? null);
    const rowText = stateRow ? stateRow.row : (b.row ?? null);
    const held = stateRow ? stateRow.held : (b.held ?? null);
    const held_options = stateRow ? json(stateRow.held_options) : (b.held_options ?? null);
    const held_by = held !== null ? (stateRow?.held_by ?? stateRow?.author ?? row.author) : null;
    const held_time = held !== null ? (stateRow?.held_time ?? stateRow?.time ?? row.time) : null;
    const hold_response = stateRow ? json(stateRow.hold_response) : null;
    const declined = stateRow ? stateRow.declined_event !== null : false;
    const date = stateRow ? (stateRow.version_date ?? null) : (b.date ?? null);
    const verdict = stateRow
      ? json(stateRow.verdict)
      : (b.verdict ? { status: b.verdict.status ?? null, text: b.verdict.text ?? null, by: row.author, verified: row.author === 'owner', at: row.time, event: row.event } : null);
    const exportRef = stateRow ? json(stateRow.export_ref) : (b.export ?? null);
    return {
      id: row.id, uri: `cut0://branch/${row.id}`, project: row.project, time: row.time, author: row.author, class: row.class, scene: row.scene,
      ...b, state, built_s, row: rowText, held,
      date,
      verdict,
      export: exportRef,
      ...(held_options ? { held_options } : {}),
      ...(held_by ? { held_by, held_time } : {}),
      ...(hold_response ? { hold_response } : {}),
      ...(declined ? { declined: true } : {}),
      children,
    };
  }
  function conceptOut(row) {
    if (!row) return null;
    const c = JSON.parse(row.data);
    const links = all('SELECT * FROM concept_links WHERE (concept = ? OR from_uri = ?) AND retracted_by IS NULL ORDER BY event', row.id, `cut0://concept/${row.id}`).map(linkOut);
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
    for (const r of all('SELECT id, data FROM concepts')) if (JSON.parse(r.data).broader?.includes(row.id)) narrower.add(r.id);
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
  const learnedNow = () => new Set((ctx.skills?.() ?? []).filter((k) => k.learned).map((k) => k.concept));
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

  // Precedents ranked for the words given: an OR of their words, best first by bm25, with
  // superseded and reversed ones after what replaced them. Topics, when given, keep precedents that
  // share one (or that carry none).
  function searchPrecedents({ phrasings = [], project, scene, topics = [], classes = ['D'], limit = 10, projects } = {}) {
    const ts = [...new Set(phrasings.flatMap(terms))];
    if (!ts.length) return [];
    const rows = all('SELECT rowid, bm25(precedent_search) AS score FROM precedent_search WHERE precedent_search MATCH ? ORDER BY score LIMIT 400', anyOf(ts));
    const want = new Set(topics);
    const near = scene && project ? ctx.scenesAround(project, scene) : null;
    const out = [];
    for (const r of rows) {
      const p = get('SELECT * FROM precedents WHERE event = ?', r.rowid);
      const d = p ? null : get('SELECT * FROM decisions WHERE event = ?', r.rowid);
      const rec = p ?? d;
      if (!rec) continue;
      if (project && rec.project !== project) continue;
      if (projects && !projects(rec.project, rec.class)) continue;
      if (!projects && !classes.includes(rec.class)) continue;
      const data = JSON.parse(rec.data);
      if (near && rec.scene !== null && rec.scene !== FILM && !near.has(rec.scene)) continue;
      const tp = data.topics ?? [];
      if (want.size && tp.length && !tp.some((t) => want.has(t))) continue;
      const status = p ? p.status : 'open';
      out.push({ type: p ? 'precedent' : 'decision', id: rec.id, project: rec.project, status, score: r.score, rank: ['superseded', 'reversed'].includes(status) ? 1 : 0 });
    }
    out.sort((a, b) => a.rank - b.rank || a.score - b.score);
    return out.slice(0, limit);
  }

  // The precedents an agent must see for a scene and topics, without searching: every standing
  // precedent of that scene and of the scenes around it up to the film and inside it (scenes.mjs),
  // every one on the whole film, and every standing rule or kind-wide no that shares a topic.
  // A work's own precedents by scene and topic, and those lifted to a level that reaches it (its
  // outlet, its identity, the person): a work-level precedent of another work never reaches it.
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
          WHERE p.project = ? AND p.status IN ('standing', 'open')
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
      const above = (r.l_level ?? 'work') !== 'work';
      if (!here && !(above && reaches(db, project, { level: r.l_level, project: r.project, identity: r.l_identity, outlet: r.l_outlet }))) continue;
      const wide = r.scope !== 'item' || ['rule', 'reversal', 'correction'].includes(r.kind);
      const sameScene = here && near && near.has(r.scene);
      const onThread = here && r.scene === null ? JSON.parse(r.data).thread ?? null : null;
      const whole = here && (r.scene === FILM || (r.scene === null && !onThread));
      const shared = want.size > 0 && JSON.parse(r.topics).some((t) => want.has(t));
      if (sameScene || whole || shared || (onThread && threads.has(onThread)) || (above && !here)) hits.push({ row: r, wide });
    }
    hits.sort((a, b) => Number(b.wide) - Number(a.wide));
    return hits.slice(0, 40).map((h) => precedentOut(h.row));
  }

  return {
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
    // The event a precedent, practice or link of the owner will be, without writing it: the owner's
    // begin and finish (store.ownerBegin) build them this way.
    precedentDraft(env, project, input) {
      needProject(project);
      const p = checkPrecedent(env, project, input);
      return { kind: 'precedent', project, ref_prefix: 't', class: p.class, payload: p.payload, check: (earlier) => onePick(project, p.payload, earlier) };
    },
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
    versionStateDraft(env, project, input) {
      needProject(project);
      const v = checkVersionStateInput(env, project, input);
      return { kind: 'version_state', project, ref: v.branch, about: null, class: v.class, payload: v.payload };
    },
    versionHoldDraft(env, project, action, input) {
      needProject(project);
      const h = checkVersionHoldInput(project, action, input);
      return { kind: 'version_hold', project, ref: h.branch, about: null, class: h.class, payload: h.payload, check: h.check };
    },
    setVersionState(env, project, input) {
      needProject(project);
      const v = checkVersionStateInput(env, project, input);
      return tx(() => {
        const ev = append({ ...env, project, ref: v.branch, class: v.class }, 'version_state', v.payload);
        return { id: v.branch, event: ev.id };
      });
    },
    branchStateRow: (id) => get('SELECT * FROM branch_states WHERE branch = ?', id) ?? null,
    branchStateRows: (project) => all('SELECT * FROM branch_states WHERE project = ?', project),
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
    branchDraft(env, project, input) {
      needProject(project);
      if (!input || typeof input !== 'object' || Array.isArray(input)) {
        throw new Refusal({ field: 'version', fix: 'version is {"project", "scene", "label"?, "direction"?, "parent"?, "state"?, "planned_s"?, "ranges"?}.' });
      }
      if (input.scene === undefined || input.scene === null) {
        throw new Refusal({ field: 'scene', fix: 'add scene: a live scene id or key in this project.' });
      }
      const sc = ctx.sceneFor(project, input.scene, 'scene');
      if (!sc?.id) {
        throw new Refusal({ field: 'scene', fix: `no scene ${JSON.stringify(input.scene)} in project ${project}.` }, 404);
      }
      const sceneId = sc.id;
      const checkLeaf = () => {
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
        scene: sceneId,
        label: input.label !== undefined && input.label !== null ? input.label : defaultLabel,
        state: input.state !== undefined ? input.state : (hasRanges ? 'done' : 'not built'),
      };
      const b = checkBranch(env, project, normalized);
      const about = b.payload.ranges[0];
      return {
        kind: 'branch', project, ref_prefix: 'b',
        about: about ? { asset: about.asset, in: about.in, out: about.out } : null,
        derived: b.payload.parent ? [b.payload.parent] : [],
        class: b.class, payload: b.payload, check: checkLeaf,
      };
    },
    // A new concept, or a new version of one: only its author (or the owner) changes a concept.
    // The same content again is not written twice.
    putConcept(env, input) {
      const c = checkConcept(env, input);
      const existing = conceptRow(c.id);
      if (existing && existing.digest === c.digest) return { id: c.id, changed: false };
      return tx(() => {
        const row = conceptRow(c.id);
        if (row && row.digest === c.digest) return { id: c.id, changed: false };
        if (row && row.author !== env.actor && env.type !== 'owner') {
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
    searchPrecedents,
    standingFor,
    getBranch: (id) => branchOut(get('SELECT * FROM branches WHERE id = ?', id)),
    listReveals: (project) => all('SELECT * FROM reveals WHERE project = ? ORDER BY event', project)
      .map((r) => ({ event: r.event, time: r.time, choice: r.choice, options: JSON.parse(r.options), branches: JSON.parse(r.branches) })),
    listBranches({ project, scene } = {}) {
      const inside = scene && project ? ctx.scenesUnder(project, scene) : null;
      const rows = all(`SELECT * FROM branches WHERE 1 = 1 ${project ? 'AND project = ?' : ''} ORDER BY event`, ...(project ? [project] : []));
      const states = new Map(all(`SELECT * FROM branch_states WHERE 1 = 1 ${project ? 'AND project = ?' : ''}`, ...(project ? [project] : [])).map((r) => [r.branch, r]));
      const kids = new Map();
      for (const r of rows) if (r.parent) kids.set(r.parent, [...(kids.get(r.parent) ?? []), r.id]);
      return rows.filter((r) => !inside || inside.has(r.scene)).map((r) => branchOut(r, kids.get(r.id) ?? [], states.get(r.id) ?? null));
    },
    getConcept: (id) => conceptOut(conceptRow(id)),
    listConcepts: () => all('SELECT * FROM concepts ORDER BY id').map(conceptOut),
    conceptDigest: (id) => conceptRow(id)?.digest ?? null,
    linksFrom: (uri) => all('SELECT * FROM concept_links WHERE from_uri = ? AND retracted_by IS NULL ORDER BY event', uri).map(linkOut),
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
      const concepts = all('SELECT data FROM concepts ORDER BY id').map((r) => JSON.parse(r.data)).map((c) => {
        (c.feels_like ?? []).forEach((f) => feeling.add(f.word));
        return { id: c.id, label: c.prefLabel, aliases: c.altLabel, ...(c.feels_like?.length ? { feels_like: c.feels_like.map((f) => f.word) } : {}) };
      });
      return { feeling_words: [...feeling].sort(), topics: [...topics].sort(), concepts };
    },
    graphCounts(project) {
      const n = (t) => get(`SELECT count(*) AS n FROM ${t} WHERE project = ?`, project).n;
      return { decisions: n('decisions'), precedents: n('precedents'), branches: n('branches'), steps: n('steps'), actions: n('actions'), guides: n('guides') };
    },
  };
}

// Concepts from a glossary file: either cut0's own seed ({"concepts": [...]}) or a grammar glossary
// ({"techniques": [...]} with name, aliases, definition, job, fcp_steps, fcp_pages, sources and
// feels_like). Final Cut steps keep their app version; sources keep only their URLs.
export function conceptsFromGlossary(doc, { feelsLike = true } = {}) {
  if (Array.isArray(doc?.concepts)) return doc.concepts;
  if (!Array.isArray(doc?.techniques)) throw new Refusal({ field: 'glossary', fix: 'a glossary is {"concepts": [...]} or {"techniques": [...]}.' });
  return doc.techniques.map((t) => {
    const version = /(\d+(?:\.\d+)+)/.exec(t.fcp_pages?.[0]?.version_seen ?? '')?.[1];
    const urls = [...new Set([...(t.sources ?? []), ...(t.fcp_pages ?? [])].map((s) => s.url).filter((u) => typeof u === 'string' && u.startsWith('https://')))];
    return {
      id: t.id, prefLabel: t.name, altLabel: t.aliases ?? [], definition: t.definition, ...(t.job ? { scopeNote: t.job } : {}), broader: [], related: [],
      ...(t.fcp_steps?.length ? { app_steps: [{ app: 'Final Cut Pro', ...(version ? { version } : {}), steps: t.fcp_steps }] } : {}),
      ...(urls.length ? { sources: urls } : {}), ...(t.measurable ? { measurable: t.measurable } : {}),
      ...(feelsLike && t.feels_like?.length ? { feels_like: t.feels_like.map((f) => ({ word: f.word, status: f.status === 'confirmed' ? 'confirmed' : 'hypothesis' })) } : {}),
    };
  });
}
