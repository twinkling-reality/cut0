// Story graph constants, SQLite views/triggers, validation primitives, and glossary loader.
import crypto from 'node:crypto';
import { Refusal, isStr, unknownFields } from '../refusal.mjs';
import { readTime, snap, gridOf, round6 } from '../records.mjs';

export const GRAPH_KINDS = Object.freeze({
  owner: ['precedent', 'practice', 'concept_link', 'reveal', 'branch', 'version_state', 'version_hold'],
  agent: ['decision', 'branch', 'version_state', 'concept', 'concept_link', 'step', 'action', 'guide', 'precedent', 'practice'],
  daemon: ['concept', 'guide', 'version_state'],
  relayed: ['precedent', 'practice'],
});
export const PRECEDENT_KINDS = ['pick', 'rejection', 'rule', 'delegation', 'reversal', 'ask', 'correction', 'note', 'question'];
// Kinds that settle a decision. A newer one on the same decision supersedes the older.
export const RULINGS = new Set(['pick', 'rejection', 'delegation']);
// The status a standing ruling gives what it settles.
export const RULING_STATUS = Object.freeze({ pick: 'picked', rejection: 'rejected', delegation: 'delegated' });
// What an agent reads in place of a record or media the door withholds from it.
export const HELD = Object.freeze({ withheld: 'about media the owner holds' });
export const PRIVATE = Object.freeze({ withheld: 'class P: shared with agents only when the owner turns on share.private for this project' });
// The most versions of a scene one ruling compares.
export const MAX_COMPARED = 200;
// How far a no reaches: this one item, a kind of item, or a standing rule.
export const REACH = ['item', 'kind', 'rule'];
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
  version_date TEXT, verdict TEXT, verdict_class TEXT, verdict_owner_event INTEGER, export_ref TEXT, export_class TEXT, held_about TEXT);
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

export const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
export const json = (s) => (s === null || s === undefined ? null : JSON.parse(s));
export const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
// A topic as it is kept: "Slow Motion" is slow-motion. What is no text stays as it is, and is refused.
export const topicOf = (t) => (typeof t === 'string' ? t.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[\s_-]+/g, '-').replace(/^-|-$/g, '') : t);
export const OPTION_ID = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,31}$/;
export const CHOICE = /^[a-z0-9][a-z0-9_-]*(\.[a-z0-9_-]+){0,5}$/;
// What a record may cite as evidence: ids and cut0 addresses, never file paths.
export const REF = /^(?:[a-z]{1,2}\d+|a[0-9a-f]{16}|cut0:\/\/[a-z_]+(?:\/[^\s]{1,240})?)$/;
export const ISO = /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;
export const LINE_NO = /:\d+(?:-\d+)?$/;

// Words for full-text search: lowercase, no short words, no common words. Words like "no", "not",
// "never" and "slow" stay: they carry meaning in a precedent.
export const STOP = new Set(`a an and are as at be been but by can could do does for from had has have he her his how i if in into is it its
just let like make me more most my of on or our out over so some such than that the their them then there these they this those to
too up us use was we were what when where which while who why will with would you your she him all any each every one`.split(/\s+/));
export function terms(text) {
  const raw = String(text ?? '').toLowerCase().normalize('NFKC').match(/[\p{L}\p{N}]+/gu) ?? [];
  return [...new Set(raw.filter((t) => t.length > 1 && !STOP.has(t)))];
}
export const anyOf = (ts) => ts.map((t) => `"${t.replaceAll('"', '')}"`).join(' OR ');

export function check() {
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
      const out = api.list(v, field, { max: 12 }).map(topicOf);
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
export function timeOn(asset, v, field, c) {
  const t = readTime(v);
  if (!t) return c.fail(field, `${field} is seconds, as a number (12.5) or exactly ("25/2").`);
  const grid = gridOf(asset);
  const s = snap(t, grid);
  if (asset.duration && s.toNumber() > asset.duration + 0.001) return c.fail(field, `${field} ${round6(s.toNumber())} s is past the end of ${asset.id} (${asset.duration} s).`);
  return s.toString();
}

// ---------- the views: applying events ----------

// The labels of the branches a precedent compared, by id; null when it compared none.
export function branchLabels(db, ids) {
  if (!Array.isArray(ids)) return null;
  return new Map(ids.map((id) => [id, db.prepare('SELECT label FROM branches WHERE id = ?').get(id)?.label ?? null]));
}

// Apply one story event to its views. `ctx` gives the database and the main search index.

// A batch of the owner's picks picks each choice once: a decision, or the versions of a scene.
export const choiceOfPick = (p) => (p.kind !== 'pick' ? null : p.decision ?? (p.branches ? `versions:${p.scene}` : null));

export function onePick(project, payload, earlier = []) {
  const key = choiceOfPick(payload);
  if (key && earlier.some((e) => e.kind === 'precedent' && e.project === project && choiceOfPick(e.payload) === key)) {
    throw new Refusal({ field: 'ops', fix: `this batch picks ${key} twice: keep one of the two picks.` }, 409);
  }
}

// The story-record half of the store. `ctx` comes from openStore: db, tx, append, needProject,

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

// The verdict words that turn a version down.
export const TURNED_DOWN = new Set(['reject', 'cut']);
