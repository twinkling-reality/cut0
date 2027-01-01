// What is kept private is in nothing another agent gets, whatever kind of entry it is. The kinds are not
// listed here: they are read from the tools' own input schemas, from the acts of the person as the server
// names them, from the kinds of events and from the tables of the log. Every field of text beside a private
// mark gets a made-up word of its own, so a word that turns up says which field it came from. The person then
// looks at every page and at every reason that waits, and a second agent of the film and the chats connected to
// it and to another film write, read and are refused in every way there is.
//
// What is new is tried by itself. Where this test cannot make or ask for something, it fails and says what
// to add: how it is made (MADE, ACTS), or by name and with the reason why it holds nothing (OPEN_*).
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { everyRead, given } from './every-read.mjs';
import { bearer, board, boardGet, ownerPost, request, startTestDaemon, tool, ROOT } from './helpers.mjs';
import { cutOf, faceAt, facesFilm, fourCuts } from './faces-longer.mjs';
import { makePrivateFilm } from './private-made.mjs';
import { tempDir } from './temp-folder.mjs';
import { SCOPES } from '../src/door.mjs';
import { suggestionsIn } from '../src/learned.mjs';
import { PRECEDENT_KINDS } from '../src/graph/schema.mjs';
import { keepHeard } from '../src/claude-code/heard.mjs';
import { TOOLS, FULL_TOOLS } from '../src/mcp.mjs';
import { DAEMON, agentActor, extractorActor } from '../src/store.mjs';
import { happenings } from '../src/stories.mjs';
import { AGENT_KINDS, DAEMON_KINDS, EXTRACTOR_KINDS, OWNER_KINDS, RELAYED_KINDS } from '../src/store-schema.mjs';

const WORD = /quokka[a-z]+/gi;
const wordsOf = (text) => new Set((String(text).match(WORD) ?? []).map((w) => w.toLowerCase()));
const wordFor = (...at) => `quokka${at.join('').toLowerCase().replace(/[^a-z]/g, '')}`;

// ---------- the private marks in what the tools take ----------

const types = (s) => [].concat(s?.type ?? []);
const ways = (s) => [...(s?.oneOf ?? []), ...(s?.anyOf ?? [])];
const markOf = (s) => s?.properties?.class?.enum ?? null;

// The fields of text of one entry, by their way in it ("options[].note"), without those of an entry inside
// it that has a mark of its own.
function textsIn(s, at = '', out = new Set(), top = true) {
  if (!s || typeof s !== 'object' || (!top && markOf(s)?.includes('P'))) return out;
  for (const [k, v] of Object.entries(s.properties ?? {})) if (k !== 'class') textsIn(v, at ? `${at}.${k}` : k, out, false);
  if (s.items) textsIn(s.items, `${at}[]`, out, false);
  for (const x of ways(s)) textsIn(x, at, out, top);
  if (top || s.enum || s.const !== undefined) return out;
  const loose = (!s.type && !ways(s).length && !s.properties) || (types(s).includes('object') && !s.properties);
  if (types(s).includes('string') || loose) out.add(at);
  return out;
}
// Every entry with a private mark that a tool takes: [{ at, texts, never }]. never: it can also be kept from
// every agent, shared or not (class N).
function marksIn(s, at, out = []) {
  if (!s || typeof s !== 'object') return out;
  const mark = markOf(s);
  const name = s.properties?.op?.const ? `${at.replace(/\[\]$/, '')}[${s.properties.op.const}]` : at;
  if (mark?.includes('P')) out.push({ at: name, texts: [...textsIn(s)], never: mark.includes('N') });
  for (const [k, v] of Object.entries(s.properties ?? {})) marksIn(v, `${name}.${k}`, out);
  if (s.items) marksIn(s.items, `${name}[]`, out);
  for (const x of ways(s)) marksIn(x, name, out);
  return out;
}

// Fields that take an id, a time, a file or one of a few choices, and so hold no words of anybody's: by the
// last name of the field, or by its whole way where the same name holds words elsewhere.
const NO_WORDS = new Set([
  ...['asset', 'in', 'out', 'from_s', 'to_s', 'range', 'subject', 'scene', 'scenes', 'planned_after', 'after', 'parent', 'branch', 'branches', 'version', 'post', 'supersedes', 'evidence', 'cites', 'decision', 'run', 'from', 'to',
    'retracts', 'thread', 'sequence', 'song_in', 'film_in', 'media', 'about', 'held_about', 'date', 'dropped_at', 'as_of', 'answers_notes', 'reference', 'current', 'replaced_by', 'project', 'route', 'technique', 'heard', 'status', 'id', 'methods',
    'concepts', 'version_file', 'verdict', 'export', 'file', 'arc', 'setup', 'url', 'option', 'action', 'clip', 'pick', 'claims', 'range_facts', 'versions', 'ranges', 'said_at', 'chat_time', 'origin',
    'children', 'at_s', 'part', 'model', 'confidence', 'checked', 'verified', 'let_go', 'unlock', 'drop', 'take_back', 'skip', 'suggestion'],
  // A song starts at a time; a step is done at a place on the screen, in words.
  'options[].song.at', 'held_options[].song.at', 'propose_many.items[].topics[]', 'propose.guides[].made.clips[]', 'propose.claims[].predicate', 'propose_many.items[].predicate', 'propose.threads[].kind', 'propose.facts[].platform', 'range_fact.source',
  ...['kind', 'scope', 'words_kind', 'feeling', 'level', 'lock', 'options', 'from', 'topics'].map((k) => `relay.precedent.${k}`),
  ...['scope', 'words_kind', 'topics', 't', 'lets_go', 'place', 'film'].map((k) => `relay.verdicts[].${k}`),
  'keep', 'keep.moment',
]);
// The name of a file somebody worked in says what it is.
const FILE_NAMED = 'propose.guides[].made.file';
// The words a person gives with another act of the relay tool: each is an act of its own and takes no mark.
const OTHER_ACTS = /^relay\.(story|practice|identity|outlet|placement|override|arc|series|reference)\./;
const lastOf = (at) => at.replace(/\[\]$/, '').split('.').at(-1).replace(/\[\]$/, '');
const holdsWords = (at, text) => `${at}.${text}` === FILE_NAMED || !NO_WORDS.has(lastOf(text)) && !NO_WORDS.has(text) && !NO_WORDS.has(`${at}.${text}`) && !OTHER_ACTS.test(`${at}.${text}`);
// Fields that take one word, and a list of them.
const ONE_WORD = new Set(['choice', 'kind', 'analyzer', 'topics', 'tag']);
const words = (w, text) => (ONE_WORD.has(lastOf(text)) ? w : text === 'source' ? { note: `${w} said softly` } : `${w} said softly`);

// Puts a value where its way says, in the first of every list on it.
function put(body, at, value) {
  const steps = at.split('.');
  let x = body;
  for (const [i, step] of steps.entries()) {
    const last = i === steps.length - 1, k = step.replace(/\[\]$/, '');
    if (step.endsWith('[]')) {
      x[k] ??= [];
      if (last) { x[k][0] = value; return; }
      x[k][0] ??= {};
      x = x[k][0];
    } else if (last) { x[k] = value; } else { x[k] ??= {}; x = x[k]; }
  }
}

// ---------- how each is made ----------

const P = { class: 'P' };
// What an entry needs beside its words, by its mark: a function of the film that gives one body, or several
// where its fields do not go together. only, but: which of its texts a body takes. wrap(x) gives what the
// tool is sent, where an entry stands inside another. refusable: the mark may be refused, but not dropped.
const held = { held_options: [{ id: 'A' }, { id: 'B', label: 'the other' }] };
const MADE = {
  'propose.decisions[]': (f) => ({ scene: f.opening, options: [{ id: 'A' }, { id: 'B', label: 'b' }] }),
  'propose.branches[]': (f) => ({ scene: f.opening, ranges: [{ asset: f.b, in: 0, out: 2 }], ...held, verdict: { status: 'keep' }, export: {} }),
  // The reason of an open version is read with it: it is refused, or kept as private as it is said to be.
  'propose.version_states[]': async (f) => [{ branch: await f.unexplained(), only: /^why$/, refusable: true }, { branch: await f.unexplained(P), only: /^why$/ }, { branch: await f.unexplained(), ...held, verdict: { status: 'keep' }, export: {}, but: /^why$/ }],
  'propose.links[]': (f) => ({ from: f.range(f.a, 0, 1), to: 'j-cut', relation: 'uses' }),
  'propose.steps[]': (f) => ({ branch: f.v1 }),
  'propose.guides[]': (f) => ({ subgoals: [{ label: 'cut', steps: [{}] }], made: { clips: [f.a], ai_made: false } }),
  'propose.setups[]': (f) => ({ range: f.range(f.a, 0, 1) }),
  'propose.payoffs[]': async (f) => ({ range: f.range(f.b, 0, 1), setup: await f.promise() }),
  // A fact of a footage range, or of what a platform asks for: that one is for every film.
  'propose.facts[]': (f) => [{ asset: f.b, from_s: 0, to_s: 1, confidence: 0.5, but: /^(text|source)/ }, { platform: 'web', as_of: '2026-01-01', source: { url: 'https://example.com/' }, only: /^(text|source\.title)$/, refusable: true }],
  'propose.range_facts[]': (f) => ({ asset: f.b, from_s: 1, to_s: 2, confidence: 0.5 }),
  'propose.scenes[]': async (f) => [{ action: 'add', only: /^(reason|name|line)$/ }, { action: 'role', scene: f.opening, only: /^(reason|role)$/ }, { action: 'split', ...await f.played(), at_s: 1, names: [null, 'two'], only: /^(reason|names\[\])$/, refusable: true },
    { action: 'divide', ...await f.played(), at_s: [1], names: [null, 'two'], only: /^(reason|names\[\])$/, refusable: true }, { action: 'planned_after', ...await f.played(), only: /^reason$/, refusable: true }],
  'propose.threads[]': (f) => ({ action: 'add', kind: 'song', spans: [{ scene: f.opening }] }),
  'propose.prior_routes[]': () => ({ action: 'add', pieces: [{}] }),
  'propose.claims[]': (f) => ({ subject: { scene: f.opening }, predicate: 'mood', confidence: 0.5 }),
  'propose.story_plan': async (f) => ({ project: await f.partsFilm(), parts: [{}], songs: [{}], wrap: (x) => ({ story_plan: x }) }),
  'film_parts.parts[]': async (f) => ({ project: await f.partsFilm(), current: null }),
  'film_parts.parts[].versions[]': async (f) => ({ project: await f.partsFilm(), state: 'not built', planned_s: 4, ...held, verdict: { status: 'keep' }, export: {}, wrap: (x) => ({ parts: [{ name: 'Two', current: null, versions: [x] }] }) }),
  'film_parts.patch[upsert_part]': async (f) => ({ project: await f.partsFilm(), op: 'upsert_part', current: null }),
  'film_parts.patch[upsert_part].versions[]': async (f) => ({ project: await f.partsFilm(), state: 'not built', planned_s: 4, ...held, verdict: { status: 'keep' }, export: {}, wrap: (x) => ({ patch: [{ op: 'upsert_part', name: 'Four', current: null, versions: [x] }] }) }),
  'film_parts.patch[add_version]': async (f) => ({ ...await f.played(), op: 'add_version', state: 'not built', planned_s: 4, ...held, verdict: { status: 'keep' }, export: {} }),
  'film_parts.prior_routes[]': async (f) => ({ project: await f.partsFilm(), pieces: [{}], wrap: (x) => ({ parts: [{ name: 'Five', current: null }], prior_routes: [x] }) }),
  relay: (f) => ({ about: f.range(f.b, 0, 1), wrap: (x) => x }),
  'relay.precedent': () => ({ kind: 'rejection', scope: 'kind', rejected: [{ option: 'that one' }], words_kind: 'verbatim', source: [{ file: 'notes.md' }], wrap: (x) => ({ precedent: x }) }),
  'relay.verdicts[]': () => ({ verdict: 'no', scope: 'kind', words_kind: 'verbatim', source: [{ file: 'notes.md' }], wrap: (x) => ({ verdicts: [x] }) }),
  'propose_many.items[]': (f) => [{ asset: f.b, in: 0, out: 1, predicate: 'mood', confidence: 0.5, only: /^(value|how)$/ }, { asset: f.b, from_s: 0, to_s: 2, confidence: 0.5, only: /^(kind|label|note)$/ }],
};
// Marks of a tool that nothing can be made with here, by name and with the reason.
const OPEN_MARKS = {};

// The acts of the person that can be kept private, and what a private entry is said to be by another act:
// the body beside its words, and the fields that hold them. rests: it has no mark of its own, and is private
// because what it is said of is. refusable: as above.
const RULING_TEXTS = ['text', 'context'];
const RULING = {
  pick: [async (f) => { const [one, other] = [await f.version(), await f.version()]; return { branches: [one, other], pick: one, rejected: [{ option: other }] }; }, [...RULING_TEXTS, 'rejected[].reason']],
  rejection: [() => ({ scope: 'kind', rejected: [{ option: 'that one' }] }), [...RULING_TEXTS, 'kind_of', 'question', 'rejected[].reason']],
  delegation: [async (f) => ({ decision: await f.decision() }), RULING_TEXTS],
  reversal: [async (f) => ({ supersedes: [await f.rule()] }), RULING_TEXTS],
  rule: [() => ({}), RULING_TEXTS], ask: [() => ({}), RULING_TEXTS], correction: [() => ({}), RULING_TEXTS], question: [() => ({}), RULING_TEXTS],
  note: [(f) => ({ scene: f.opening }), RULING_TEXTS],
};
const ACTS = {
  verdict: [[async (f) => ({ target: await f.version(), verdict: 'keep' }), ['note']], [async (f) => ({ target: await f.claim(), verdict: 'edit' }), ['value', 'note'], 'rests']],
  words: [[(f) => ({ about: f.range(f.a, 0, 2) }), ['text', 'context']]],
  precedent: PRECEDENT_KINDS.map((kind) => [async (f) => ({ kind, ...await RULING[kind][0](f) }), RULING[kind][1]]),
  link: [[(f) => ({ from: `cut0://branch/${f.v1}`, to: 'j-cut', relation: 'uses' }), ['note']]],
  version_state: [[async (f) => ({ branch: await f.version(), held_options: [{ id: 'A' }, { id: 'B', label: 'b' }], verdict: { status: 'keep' } }), ['row', 'held', 'held_options[].label', 'held_options[].note', 'verdict.text']]],
  hold_answer: [[async (f) => ({ branch: await f.waiting(), option: 'A' }), ['text']]],
  hold_lift: [[async (f) => ({ branch: await f.waiting() }), ['text']]],
  hold_decline: [[async (f) => ({ branch: await f.waiting() }), ['text']]],
  version: [[(f) => ({ scene: f.opening }), ['label', 'direction', 'held', 'row']]],
  project_premise: [[() => ({}), ['premise']]],
  story_plan: [[() => ({ parts: [{}], songs: [{}] }), ['premise', 'parts[].name', 'parts[].role', 'parts[].feel', 'songs[].title', 'songs[].part', 'songs[].role', 'songs[].feel']]],
  setup: [[(f) => ({ range: f.range(f.a, 0, 1) }), ['promise']]],
  payoff: [[async (f) => ({ range: f.range(f.b, 0, 1), setup: await f.promise() }), ['text']]],
  range_fact: [[(f) => ({ asset: f.a, from_s: 0, to_s: 1 }), ['kind', 'label', 'value', 'raw', 'note', 'analyzer', 'analyzer_version']]],
  fact: [[(f) => ({ asset: f.a, from_s: 0, to_s: 2 }), ['kind', 'label', 'value', 'note']]],
  range_fact_check: [[async (f) => ({ fact: await f.fact(), checked: 'confirmed' }), ['note'], 'rests']],
  note_status: [[async (f) => ({ note: await f.note(), status: 'answered' }), ['reason'], 'rests']],
  note_verify: [[async (f) => ({ note: await f.note() }), ['reason'], 'rests']],
  note_reopen: [[async (f) => ({ note: await f.note() }), ['reason'], 'rests']],
  ask_agent: [[(f) => ({ scene: f.opening }), ['text']], [async (f) => { const from = await f.version(); return { shot_back: { version: await f.version(f.middle, { parent: from, ranges: [f.range(f.a, 0, 2)] }), from, shot: 1 } }; }, ['text', 'shot_back.why']]],
  clip_answer: [[async (f) => ({ question: await f.openQuestion() }), ['text']]],
  name_person: [[() => ({ person: 'person-1', same: false }), ['name']]],
  name_place: [[() => ({ cell: '37.8,-122.4' }), ['name']]],
  asset_label: [[(f) => ({ asset: f.b }), ['label']]],
  keep: [[async (f) => ({ version: await f.version(), shot: 1 }), ['text']]],
  lock: [[async (f) => ({ version: await f.version() }), ['text']]],
  thread: [[(f) => ({ action: 'add', kind: 'song', spans: [{ scene: f.opening }] }), ['name', 'purpose', 'spans[].line']]],
  prior_route: [[() => ({ action: 'add', pieces: [{}] }), ['name', 'why', 'pieces[].name', 'pieces[].why']]],
  scene: [[() => ({ action: 'add' }), ['name', 'line']], [async (f) => ({ action: 'split', ...await f.played(), at_s: 1, names: [null, 'two'] }), ['names[]'], 'refusable'], [async (f) => ({ action: 'rename', scene: await f.part() }), ['name']], [async (f) => ({ action: 'role', scene: await f.part() }), ['role']], [async (f) => ({ action: 'line', scene: await f.part() }), ['line']],
    [async (f) => ({ action: 'nest', scenes: [await f.part()] }), ['name']], [async (f) => ({ action: 'merge', scenes: [await f.part(), await f.part()] }), ['name']]],
  scene_answer: [[async (f) => ({ proposal: await f.proposal(), answer: 'accept' }), ['text'], 'rests'], [async (f) => ({ proposal: await f.proposal(), answer: 'decline' }), ['text'], 'rests']],
  story_pick: [[async (f) => ({ ...await f.choice() }), ['text']]],
  note: [[(f) => ({ version: f.v1, t: 1 }), ['text']]],
  check: [[async (f) => ({ measure: 'shot.length', max: 1.5, precedent: await f.rule() }), ['text'], 'rests']],
  override: [[async (f) => ({ rule: await f.rule({ level: 'identity' }) }), ['reason'], 'rests']],
  lift: [[async (f) => ({ precedent: await f.rule(), level: 'identity', project: undefined }), ['reason'], 'rests']],
  rule: [[async (f) => ({ rule: await f.rule(), level: 'work' }), ['text'], 'rests']],
  practice: [[async (f) => ({ guide: await f.guide(), step: 1, state: 'explained' }), ['text'], 'rests']],
  batch: [[() => ({ action: 'start', tasks: [{ key: 'a', mode: 'ask' }], policy: { auto_go: false } }), ['title', 'tasks[].text'], 'rests']],
};
// Acts that keep nothing private. With a body the server has to refuse the mark for itself; where it takes
// more than that to make one, the reason stands here.
const OPEN_ACTS = {
  setting: () => ({ name: 'presence.say', value: true }), project_title: () => ({ title: 'Film' }),
  identity: () => ({ project: undefined, id: 'second', title: 'Second' }), outlet: () => ({ project: undefined, id: 'web', identity: 'harbour', platform: 'web', title: 'Web' }), place: () => ({ identity: 'harbour' }),
  arc: () => ({ project: undefined, identity: 'harbour', destination: 'somewhere' }), series: () => ({ project: undefined, identity: 'harbour', title: 'A series' }),
  reference: () => ({ level: 'work', url: 'https://example.com/', reason: 'calm', ai_made: false }), tag: (f) => ({ asset: f.a, tag: 'calm' }), untag: (f) => ({ asset: f.a, tag: 'calm' }),
  assign_work: (f) => ({ lane: 'someone', scene: f.opening }), reveal: (f) => ({ choice: `versions:${f.opening}` }),
  answer: 'a post on the board is every agent\'s to read, and so is what is said on it', confirm: 'the same', comment: 'the same',
  hold: 'a clip that is held is told to nobody (held, below)', release: 'the same',
  role_merge: 'the name of a role of agents, which they give themselves', join_people: 'names nobody: two numbers are one person', part_person: 'the same',
  connector: 'a switch', heard: 'names a record by its id', passkey: 'a key of the person, in no words', disconnect: 'the name of a chat',
  listen_go: 'a yes to a listen, in no words', run_go: 'a yes to a run, in no words', run_decline: 'the same', run_pick: 'the same', run_again: 'the same', allow: 'lets a run go on past a no, in no words', film: 'names Final Cut projects by their ids', face_precision: 'local-only class N eye-check counts, never shared',
};

// Kinds of events that never hold anything private, and columns of tables that say so of something else.
const OPEN_KINDS = {
  ...Object.fromEntries(['post', 'post-media', 'answer', 'comment'].map((k) => [k, 'a post on the board and what is said on it: for every agent of the film'])),
  ...Object.fromEntries(['checkpoint', 'export', 'agent_ask_reply', 'concept', 'action'].map((k) => [k, 'an agent says it to all: no mark is taken'])),
  ...Object.fromEntries(['project', 'project_title', 'asset_tag', 'identity', 'outlet', 'placement', 'arc', 'series', 'reference', 'fact', 'practice'].map((k) => [k, 'the person says it to all: no mark is taken'])),
  ...Object.fromEntries(['setting', 'passkey', 'reveal', 'allow', 'scene_work', 'connect', 'disconnect', 'role_merge', 'clock'].map((k) => [k, 'a switch, a key, or a yes, in no words'])),
  ...Object.fromEntries(['run', 'asset', 'asset-media', 'asset-hash', 'chain', 'export_download', 'version_result'].map((k) => [k, 'what cut0 writes of its own work'])),
  ...Object.fromEntries(['person_link', 'listen_decision'].map((k) => [k, 'always private, in no words'])),
};
const OPEN_TABLES = { 'kept_private.class': 'what a log of an older cut0 holds in the open (kept-private.test.mjs)', 'search.class': 'the words of the open records alone: the private ones are in search_private (private-order.test.mjs)' };
// What an agent of the film is told where it asks for it, shared or not: the words of the person are said of
// the film and stay (clips-out.mjs), and what he typed in a chat has a list of its own (heard.mjs).
const ASKED_FOR = { quokkaoutclipwords: /"type":"owner_words"/, quokkaheard: /cut0:\/\/heard\/film/ };
// What no agent reads though it is shared, by where its word was put.
const NOT_READ = [
  [/verdict\.note$/, 'another name for the text of the same verdict'],
  [/^act (lift|scene_answer) /, 'stands in the log alone'],
  [/^act ask_agent : shot_back\.why$/, 'goes to the lane that made the version'],
  [/^act project_premise : premise$/, 'the plan they agree to after it says anew what the film is about, and their newest word is told'],
  [/^a role: team$|^a run: /, 'the person reads it: of a team, of a run and of its plan'],
];

// ---------- what an agent can do ----------

// Every tool the server offers is called, by what every-read.mjs asks or by askings(); one that is not stands
// here with the reason. Every field that names a thing is given the id of one of each kind that is private.
const NOT_CALLED = { read: 'every address is read, through read_many', read_many: 'the same', open_shown: 'opens what show_footage showed, in a chat that shows views' };
const given1 = (s) => {
  if (ways(s).length && !s.properties) return given1(ways(s)[0]);
  if (s.enum) return s.enum[0];
  if (s.const !== undefined) return s.const;
  const [type] = types(s);
  if (type === 'array') return Array.from({ length: s.minItems ?? 1 }, () => given1(s.items ?? {}));
  if (type === 'object') return Object.fromEntries((s.required ?? []).map((k) => [k, given1(s.properties?.[k] ?? {})]));
  return { string: 'mine', number: 1, integer: 1, boolean: true }[type] ?? 'mine';
};
const NAMES_NONE = /^(in|out|from_s|to_s|at|at_s|date|as_of|said_at|chat_time|dropped_at|song_in|film_in|url|file|version_file|status|verdict|kind|predicate|platform|level|lock|confidence|checked|model|action)$/;
function askings(t, ids) {
  const out = [{ ...given1({ ...t.inputSchema, type: 'object' }), project: 'film' }];
  const each = (s, wrap) => {
    for (const x of textsIn(s)) if (!holdsWords('', x) && !NAMES_NONE.test(lastOf(x))) for (const id of ids) { const at = {}; put(at, x, id); out.push(wrap({ ...given1({ ...s, type: 'object' }), ...at })); }
    for (const [k, v] of Object.entries(s.properties ?? {})) for (const item of v.items ? [v.items, ...ways(v.items)] : []) if (item.properties) each(item, (x) => wrap({ ...given1({ ...s, type: 'object' }), [k]: [x] }));
  };
  each(t.inputSchema, (x) => ({ ...x, project: 'film' }));
  return out;
}

// The addresses of the source under this one, without those that never end.
const STREAMS = ['/api/board/events', '/api/owner/stream'];
function routesOf(under) {
  const out = new Set();
  for (const f of fs.readdirSync(path.join(ROOT, 'src'), { recursive: true })) {
    if (f.endsWith('.mjs')) for (const [route] of fs.readFileSync(path.join(ROOT, 'src', f), 'utf8').matchAll(/(?<=['"`])\/(?:api|mcp|media|chat)(?:\/[a-z-]+)*/g)) if (route.startsWith(under) && !STREAMS.includes(route)) out.add(route);
  }
  return [...out];
}

test('nothing kept private is in anything another agent gets', { timeout: 1500000 }, async () => {
  const dir = tempDir('private-everywhere'), scripts = path.join(dir, 'scripts');
  fs.mkdirSync(scripts);
  const d = await startTestDaemon('private-everywhere', { dataDir: path.join(dir, 'data'), keyDir: path.join(dir, 'keys'), claudeProjects: path.join(dir, 'none'), agent: { command: [process.execPath, path.join(ROOT, 'test', 'fixtures', 'stub-agent.mjs'), scripts], limits: { ask: 20, plan: 20, agent: 20 } } });
  const t0 = Date.now();
  const took = (what) => { if (process.env.TIMES) console.error(`${what}: ${Date.now() - t0} ms`); };
  try {
    const { store } = d;
    const missing = [];
    const f = await makePrivateFilm(d, dir, { faces: true });
    took('film');
    const share = async (project, on) => { for (const name of ['share.speech', 'share.private']) assert.equal((await ownerPost(d, 'setting', { project, name, value: on })).status, 201); };
    // Another film shares everything: that says nothing of this one.
    await share('other', true);

    const rpc = (token, method, params = {}) => request(`${d.api}/mcp`, { method: 'POST', body: { jsonrpc: '2.0', id: 1, method, params }, headers: { ...bearer(token), 'mcp-protocol-version': '2025-06-18' } });
    f.range = (asset, from, to) => `cut0://range/${asset}/${from}-${to}`;
    const key = (lane, scopes = ['read', 'propose', 'post', 'export']) => store.mintToken(DAEMON, { lane, scopes, classes: ['D', 'P'], budget: { calls_per_minute: 100000 } }).token;
    // A chat as the person connects one, with a key that may ask as often as this test does.
    const chat = async (lane, project) => { await f.own('connect', { project, lane }); return key(lane); };
    const all = key('writer', SCOPES.filter((s) => s !== 'tokens'));
    const add = async (args) => (await f.made('propose', { project: 'film', ...args }, all)).records;
    const sceneNamed = (name) => store.db.prepare('SELECT id FROM scenes WHERE project = ? AND name = ?').get('film', name).id;
    const planted = new Map(); // word -> { at, never, unread }
    let n = 0;
    f.part = async () => { const name = `Part ${++n}`; await f.own('scene', { action: 'add', name }); return sceneNamed(name); };
    f.middle = await f.part();
    f.version = async (scene = f.middle, more = {}) => (await add({ branches: [{ scene, label: `Cut ${++n}`, rationale: `it is calm for the ${n}. time`, ranges: [f.range(f.b, 0, 1)], ...more }] })).branches[0];
    // One from before a version had to say why.
    f.unexplained = (more = {}) => store.addBranch(agentActor('writer'), 'film', { scene: f.middle, label: `Cut ${++n}`, rationale: '<why this version: what it is for>', ranges: [f.range(f.b, 0, 1)], ...more }).id;
    // A film of its own with a Final Cut project in it, whose parts an agent says; and a part that plays it.
    f.projects = [];
    f.partsFilm = async () => {
      const id = `parts-${f.projects.length + 1}`, sequence = `a${'0'.repeat(14)}b${f.projects.length + 1}`, about = { asset: sequence, in: null, out: null };
      store.createProject(DAEMON, { id });
      store.recordAsset(extractorActor('probe', 'ffprobe', 'test'), id, { id: f.a, path: f.media['clip30.mp4'], type: 'video', probe: { duration: 4, rate: '30', width: 320, height: 180, sound: true } });
      const fcp = extractorActor('fcp-library', 'test', '1');
      store.recordAsset(fcp, id, { id: sequence, path: `fcp://library/test/project/${id}`, type: 'sequence', probe: { duration: 4, rate: '30' } });
      store.observe(store.startRun(fcp, id, { asset: sequence, params: { library: 'test' } }), [{ name: 'fcp.sequence', about, value: { project: id, frame_duration: '1/30', fps: 30, duration: 4 } },
        { name: 'fcp.placement', about: { asset: sequence, in: '0', out: '4' }, value: { item: 'i1', kind: 'clip', lane: 0, connected_to: null, files: [f.range(f.a, 0, 4)], sources: [f.range(f.a, 0, 4)] } }]);
      f.projects.push(id);
      return id;
    };
    f.played = async () => { const project = await f.partsFilm(), sequence = store.db.prepare("SELECT a.id FROM assets a JOIN asset_paths p ON p.asset = a.id WHERE p.project = ? AND a.type = 'sequence'").get(project).id; return { project, scene: (await f.made('film_parts', { project, patch: [{ op: 'upsert_part', name: 'Played', current: sequence }] }, all)).scenes[0].id }; };
    f.waiting = async () => { const branch = await f.version(); await f.own('version_state', { branch, held: 'Which?', held_options: [{ id: 'A', label: 'one' }, { id: 'B', label: 'two' }] }); return branch; };
    f.rule = async (more = {}) => (await f.own('precedent', { kind: 'rule', text: `Hold shot ${++n} a moment longer`, ...P, ...more })).ref;
    f.note = async () => (await f.own('precedent', { kind: 'note', scene: f.opening, text: `Look at ${++n} again`, ...P })).ref;
    f.promise = async () => (await f.own('setup', { range: f.range(f.a, 0, 1), promise: 'it pays off', ...P })).ref;
    f.openQuestion = async () => { const label = `Which boat is it, of the ${++n}?`; store.addRangeFact(agentActor('writer'), 'film', { asset: f.a, from_s: 0, to_s: 2, kind: 'question', label }); return (await boardGet(d, '/api/board/clip-questions?project=film')).json.questions.find((q) => q.question === label).key; };
    f.fact = async () => (await f.own('range_fact', { asset: f.a, from_s: 0, to_s: 1, kind: 'mood', label: `calm ${++n}`, ...P })).ref;
    f.claim = async () => (await f.made('propose', { project: 'film', claims: [{ subject: f.range(f.a, 0, 1), predicate: `mood.${'abcdefgh'[n++ % 8]}`, value: 'calm', confidence: 0.5, ...P }] }, all)).ids[0];
    f.decision = async () => (await add({ decisions: [{ choice: `choice-${++n}`, question: 'Which?', options: [{ id: 'A', label: 'one' }, { id: 'B', label: 'two' }] }] })).decisions[0];
    f.guide = async () => (await add({ guides: [{ title: `Guide ${++n}`, goal: 'g', why: 'w', subgoals: [{ label: 'cut', steps: [{ do: 'd', why: 'w', check: 'c' }] }], ...P }] })).guides[0];
    f.proposal = async () => { const scene = await f.part(); return (await add({ scenes: [{ action: 'rename', scene, name: `Kept ${++n}`, reason: 'why not', ...P }] })).scenes[0]; };
    f.choice = async () => { const scene = await f.part(); await f.version(scene); return { choice: `versions:${scene}`, option: await f.version(scene) }; };

    // Two clips that are gone for agents: one the person holds, one in a folder taken out of the film. All that
    // is said of them has a word, also what is not marked private. The person's own words alone stay said when
    // the folder goes (ASKED_FOR).
    const gone = { held: 'a00000000000000e1', out: 'a00000000000000e2' };
    for (const [how, asset] of Object.entries(gone)) {
      const w = (x) => { planted.set(`quokka${how}clip${x}`, { at: `the clip ${how}: ${x}`, never: true }); return `quokka${how}clip${x} said softly`; };
      const folder = path.join(dir, w('folder').split(' ')[0]);
      fs.mkdirSync(folder);
      store.addFolder(DAEMON, 'film', { path: folder });
      const probe = extractorActor('probe', 'ffprobe', 'test');
      store.recordAsset(probe, 'film', { id: asset, path: path.join(folder, `${w('file').split(' ')[0]}.mov`), type: 'video', probe: { duration: 4, rate: '30', width: 320, height: 180, sound: true } });
      const run = store.startRun(probe, 'film', { asset });
      // Said twice, so that it is a sentence with two takes, each with how clear it is.
      const twice = [0, 2].map((at) => ({ name: 'speech.text', about: { asset, in: String(at), out: String(at + 1) }, value: { text: `${w('speech')} by the boat`, times: 'sound', speaker: 'speaker-1', clear: { over_db: 12, alike: 1, full_ms: 0 }, words: `${w('speech')} by the boat`.split(' ').map((x, i) => [at + i / 10, at + i / 10 + 0.09, x]) }, text: w('speech') }));
      store.observe(run, [...twice, { name: 'speech.voice', value: { stretches: [[0, 0.7], [2, 2.7]], by: w('voice') }, class: 'P' }, { name: 'speech.also', value: { lines: [[0, 1, w('also')]], perhaps: [[0, 1, `Stop filming ${w('perhaps')}.`]] }, class: 'P' }, { name: 'vision.frames', value: { frames: [{ t: 1, people: 1, faces: 0, labels: [[w('seen').split(' ')[0], 0.9]] }] } },
        { name: 'vlm.shot', about: { asset, in: '0.5', out: '3' }, value: { pass: 'moment', from_s: 0.5, to_s: 3, at_s: 2, action: w('moment'), shot_description: w('moment') } }]);
      await f.own('asset_label', { asset, label: w('label') });
      await f.own('tag', { asset, tag: w('tag').split(' ')[0] });
      await f.own('range_fact', { asset, from_s: 0, to_s: 1, kind: 'mood', label: w('fact'), note: w('factnote') });
      await f.own('words', { text: w('words'), about: f.range(asset, 0, 1) });
      await f.own('payoff', { range: f.range(asset, 2, 3), setup: (await f.own('setup', { range: f.range(asset, 0, 1), promise: w('setup') })).ref, text: w('payoff') });
      await add({ claims: [{ subject: f.range(asset, 0, 1), predicate: 'mood', value: w('claim'), confidence: 0.5 }], links: [{ from: f.range(asset, 0, 1), to: 'j-cut', relation: 'uses', note: w('link') }] });
      await (how === 'held' ? f.own('hold', { asset, hold: true }) : f.own('take_out', { folder }));
    }
    f.more = Object.values(gone);
    // What the person typed in a followed chat: at one address, for the agents of no other film and of no run.
    keepHeard(store.db, { key: 'made-up:2', project: 'film', session: 'made-up', time: new Date().toISOString(), text: 'quokkaheard said softly' });
    // What they asked for again and again over the cuts of a film, in private, some of it in a part whose name they keep to themselves; the
    // rule they made of it in the chat, and what they said against it since (learned.mjs).
    {
      const film = facesFilm(null, { store, project: 'learnt', root: path.join(dir, 'learnt') }), say = (x) => { planted.set(`quokkalearnt${x}`, { at: `what they ask for again: ${x}` }); return `, quokkalearnt${x}`; };
      f.projects.push('learnt');
      await f.own('scene', { project: 'learnt', action: 'add', name: 'Quokkalearntpart', ...P });
      const relay = async (v) => (await f.made('relay', { project: 'learnt', verdicts: [v] }, all)).items[0];
      await fourCuts(film, async (v) => (await relay({ ...v, ...P })).id, { names: { Lake: 'Quokkalearntpart' }, words: (i) => say(['one', 'two', 'three', 'four', 'five'][i]) });
      await share('learnt', true);
      // A yes says nothing else, so no word can be put in it.
      f.learnt = await relay({ verdict: 'rule', suggestion: 'long:here:more:face', text: 'yes' });
      film.send('v5', Object.fromEntries(Object.entries(cutOf(5, { faces: 4 })).map(([part, x]) => [part === 'Lake' ? 'Quokkalearntpart' : part, x])));
      for (const [i, x] of ['against', 'again'].entries()) await relay({ verdict: 'note', text: `too long${say(x)}`, t: faceAt(i, 4), version: 'v5', ...P });
      await share('learnt', false);
      // And one that is about that very part, which they took in cut0: what cut0 worded for them names it.
      const one = facesFilm(null, { store, project: 'learntin', root: path.join(dir, 'learntin') });
      f.projects.push('learntin');
      await f.own('scene', { project: 'learntin', action: 'add', name: 'Quokkalearnthere two', ...P });
      const said = [['too short', null], ['longer please', 'too long'], ['hold this longer', 'shorter please'], ['a bit longer here', 'this drags'], ['longer', 'cut this shorter'], ['stay on this longer', 'far too long']];
      for (const [i, [more, less]] of said.entries()) {
        const k = i + 1;
        one.send(`v${k}`, Object.fromEntries(Object.entries(cutOf(k)).map(([part, x]) => [part === 'Car' ? 'Quokkalearnthere two' : part, x])));
        const verdicts = [{ text: more, verdict: 'note', t: [7.5, 10.5, 12.5][k % 3], version: `v${k}` }, ...(less ? [{ text: less, verdict: 'note', t: [0.5, 14.5, 19][k % 3], version: `v${k}` }] : [])];
        await f.made('relay', { project: 'learntin', verdicts }, all);
      }
      await f.own('rule', { project: 'learntin', suggestion: suggestionsIn(store, 'learntin').find((x) => x.way.sign?.key.startsWith('in ')).id, level: 'work' });
    }
    took('clips');

    // ---------- an agent and the person plant a word in every text beside a private mark ----------

    const plant = (body, at, texts, more = {}) => {
      for (const x of texts) {
        let w = wordFor(at, x, more.never ? 'never' : '');
        while (planted.has(w)) w += 'x';
        put(body, x, words(w, x));
        planted.set(w, { at: `${at}: ${x}`, ...more, body });
      }
      return body;
    };
    const unplant = (body) => { for (const [w, x] of planted) if (x.body === body) planted.delete(w); };
    for (const t of FULL_TOOLS) {
      for (const { at, texts, never } of marksIn(t.inputSchema, t.name)) {
        if (OPEN_MARKS[at]) continue;
        if (!MADE[at]) { missing.push(`${at} can be kept private: say in MADE how one is made`); continue; }
        const left = new Set(texts.filter((x) => holdsWords(at, x)));
        for (const cls of never ? ['P', 'N'] : ['P']) {
          for (const { only = /./, but = /^$/, project = 'film', refusable, wrap = (x) => ({ [/^\w+\.(\w+)/.exec(at)[1]]: [x] }), ...base } of [await MADE[at](f)].flat()) {
            const mine = texts.filter((x) => holdsWords(at, x) && only.test(x) && !but.test(x));
            const body = plant({ ...structuredClone(base), class: cls }, at, mine, { never: cls === 'N' });
            const r = await tool(d, all, t.name, { project, ...wrap(body) });
            if (refusable && r.status >= 400 && r.status < 500) { for (const x of mine) left.delete(x); unplant(body); continue; }
            if (r.status > 201) missing.push(`${at} (${cls}) was not taken: ${r.status} ${JSON.stringify(r.json?.problems ?? r.text).slice(0, 700)}`);
            else if (cls === 'P') for (const x of mine) left.delete(x);
          }
        }
        if (left.size) missing.push(`${at}: no word was put in ${[...left].join(', ')}`);
      }
    }
    took('agent');
    const acts = /one of (.*)\.$/.exec((await ownerPost(d, 'no_such_act', { project: 'film' })).json.problems[0].fix)[1].split(', ');
    const refusesMark = (r) => r.status >= 400 && (r.json.problems ?? []).some((p) => p.field === 'class' || /can be kept private|not class/.test(p.fix));
    for (const op of acts) {
      const bare = await ownerPost(d, op, { project: 'film', ...P, not_a_field: 1 });
      if (ACTS[op]) {
        for (const [make, texts, how] of ACTS[op]) {
          const base = await Promise.resolve(make(f)).catch((e) => { missing.push(`${op}: ${e.message.slice(0, 500)}`); });
          if (!base) continue;
          const body = plant({ project: 'film', ...base, ...(how === 'rests' ? {} : P) }, `act ${op} ${base.kind ?? base.action ?? ''}`, texts);
          for (const [k, v] of Object.entries(body)) if (v === undefined) delete body[k];
          // What it says it takes is either known to hold no words, or has one here.
          const takes = /Accepted fields: (.*)\.$/.exec((bare.json.problems ?? []).find((p) => p.field === 'not_a_field')?.fix ?? '')?.[1].split(', ') ?? [];
          const unsaid = takes.filter((k) => !['op', 'project', 'class'].includes(k) && !NO_WORDS.has(k) && !NO_WORDS.has(`${op}.${k}`) && !ACTS[op].some(([, t]) => t.some((x) => x.split(/[.[]/)[0] === k)) && !(k in base));
          if (unsaid.length) missing.push(`${op} takes ${unsaid.join(', ')}: give each a word in ACTS, or say in NO_WORDS that it holds none`);
          const r = await ownerPost(d, op, body);
          if (r.status !== 201 && how === 'refusable') unplant(body);
          else if (r.status !== 201) missing.push(`${op} ${base.kind ?? base.action ?? ''} was not taken: ${r.status} ${JSON.stringify(r.json?.problems ?? r.text).slice(0, 500)}`);
        }
      } else if (!refusesMark(bare) && typeof OPEN_ACTS[op] === 'function') {
        const r = await ownerPost(d, op, JSON.parse(JSON.stringify({ project: 'film', ...OPEN_ACTS[op](f), ...P })));
        if (!refusesMark(r)) missing.push(`${op} takes the private mark: ${r.status} ${r.text.slice(0, 300)}`);
      } else if (!refusesMark(bare) && !OPEN_ACTS[op]) missing.push(`${op} may keep something private: say in ACTS how, or in OPEN_ACTS why not`);
    }
    // A change an agent asked for in private stays so when the person says yes to it. Its reason is then in
    // the log alone.
    const asked = store.db.prepare("SELECT id, project, data FROM scene_proposals WHERE action = 'divide' AND status = 'open'").all();
    for (const { id, project, data } of asked) {
      await f.own('scene_answer', { project, proposal: id, answer: 'accept' });
      for (const w of wordsOf(data)) if (/reason$/.test(planted.get(w)?.at)) planted.get(w).unread = true;
    }
    if (!asked.length) missing.push('no part was asked to be divided');
    // A job of the chat's own, as the follower of Claude Code tells it, and runs the person starts: what they
    // are asked for, what they are sent, and the plan in the person's own words.
    const role = plant({}, 'a role', ['name', 'title', 'team']);
    store.joinRole({ role: role.name, title: role.title, team: { id: 'team-1', title: role.team }, lane: 'helper', source: 'claude-code', project: 'film', cls: 'P', nameCls: 'P', at: new Date().toISOString() });
    const line = (text) => [{ type: 'system', subtype: 'init', session_id: 's', tools: '$allowed', mcp_servers: '$mcp', model: 'stub', permissionMode: 'dontAsk' }, { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text }] }, session_id: 's' },
      { type: 'result', subtype: 'success', is_error: false, result: text, num_turns: 1, total_cost_usd: 0, permission_denials: '$denials' }].map((x) => JSON.stringify(x)).join('\n');
    fs.writeFileSync(path.join(scripts, 'one.jsonl'), line('It is calm.'));
    fs.writeFileSync(path.join(scripts, 'one.plan.jsonl'), line('Hold the first shot longer.'));
    const sent = new Map();
    const started = async (body) => {
      const r = await request(`${d.origin}/api/owner/run`, { method: 'POST', body: { project: 'film', ...body, text: `[script:one] ${body.text}` }, headers: board(d) });
      if (r.status !== 202) { missing.push(`a run was not started: ${r.status} ${r.text.slice(0, 400)}`); return null; }
      await d.runner.live.get(r.json.run)?.done;
      const { prompt } = JSON.parse(fs.readFileSync(path.join(scripts, `one${body.mode === 'agent' ? '.plan' : ''}.witness.json`), 'utf8'));
      sent.set(`the words a run about ${body.version ?? body.scene} is sent`, prompt.replaceAll(body.text, ''));
      return r.json.run;
    };
    const runWords = plant({}, 'a run', ['text', 'plan']);
    for (const version of [f.vp, f.v1, f.v2, f.inHidden]) await started({ mode: 'ask', version, text: runWords.text });
    const run = await started({ mode: 'agent', scene: f.hidden, text: 'Hold it longer.' });
    const go = await request(`${d.origin}/api/owner/run/go`, { method: 'POST', body: { run, plan: runWords.plan }, headers: board(d) });
    if (go.status !== 202) missing.push(`the plan was not taken: ${go.status} ${go.text.slice(0, 400)}`);
    await d.runner.live.get(run)?.done;
    took('runs');

    // What an agent says of private rules it may read for a while, as the person shares them.
    await share('film', true);
    const texts = [1, 2, 3].map((k) => `Nothing under ${k} seconds at the very end`), rules = [];
    for (const text of texts) rules.push(await f.rule({ text }));
    const says = async (list, body) => add({ [list]: [plant(body, `propose ${list}`, ['why'])] }).catch((e) => missing.push(`${list}: ${e.message.slice(0, 500)}`));
    await says('check_proposals', { measure: 'shot.length', min: 1, precedent: rules[0], quote: texts[0], said: 'in the chat' });
    await says('lifts', { precedent: rules[1], level: 'person', works: ['other'] });
    await says('conflicts', { between: [rules[0], rules[2]] });
    // So is a story it writes with one of them in it, what they make of that story and say at it, and what it wrote of the footage.
    const home = happenings(store, 'film').find((h) => h.clips.some((c) => c.asset === f.a));
    // What anybody may read of it stands under that: who is in it, by how they look.
    store.addHappeningAct(agentActor('writer'), 'film', { act: 'person', key: 'p1', looks: 'the one with the long oar' });
    store.addHappeningAct(agentActor('writer'), 'film', { act: 'look', happening: home.id, clips: [f.a], title: 'P1 looks up', what: 'P1 looks up from the oar.', who: ['p1'] });
    store.addHappeningAct(agentActor('writer'), 'film', plant({ act: 'look', happening: home.id, clips: [f.a], feels: texts[0], who: ['p1'] }, 'a look', ['title', 'what', 'good_for']));
    const told_ = plant({ action: 'offer', batch: 0, costs: texts[0], moments: [{ happening: home.id, feel: 0.2 }], against: [{ happenings: [home.id] }] }, 'a story', ['name', 'does', 'moments[].job', 'moments[].why', 'against[].why']);
    const way = store.storyWay(agentActor('writer'), 'film', null, told_).ref;
    const theirs = (await f.own('story_change', { story: way, change: plant({ do: 'set', happening: home.id }, 'a change to a story', ['why']) })).stories[0].id;
    await f.own('story_change', { story: theirs, change: plant({ do: 'name' }, 'a change to a story', ['text']) });
    await f.own('story_choose', { story: theirs });
    store.storyWay(agentActor('writer'), 'film', theirs, plant({ action: 'answer' }, 'an answer on a story', ['text']));
    // Who somebody is, which only they know: it is in no line and no story, also not where their own words in one had the name.
    const { name: who } = plant({ person: 'p1' }, 'who somebody is', ['name']); await f.own('happening_who', { person: 'p1', name: who });
    const open_ = store.storyWay(agentActor('writer'), 'film', null, { action: 'offer', batch: 0, name: 'Looking up', does: 'We wait for P1.', costs: 'The end is short.', moments: [{ happening: home.id, job: 'It is', feel: 0.1, why: 'P1 looks up, and nobody speaks.' }] }).ref;
    await f.own('story_change', { story: open_, change: { do: 'set', happening: home.id, why: `${who} looks up at last` } });
    await share('film', false);
    for (const op of [...Object.keys(ACTS), ...Object.keys(OPEN_ACTS)]) if (!acts.includes(op)) missing.push(`there is no act ${op} any more`);
    took('person');

    // Every kind of event is in the log with something private, or is named with the reason; so is every
    // table with a column that says how private a row is.
    const kinds = new Set([...OWNER_KINDS, ...AGENT_KINDS, ...EXTRACTOR_KINDS, ...DAEMON_KINDS, ...RELAYED_KINDS]);
    const kept = new Set(store.db.prepare("SELECT DISTINCT kind FROM events WHERE class <> 'D' OR id IN (SELECT event FROM kept_private WHERE class <> 'D')").all().map((r) => r.kind));
    const unseen = [...kinds].filter((k) => !kept.has(k) && !OPEN_KINDS[k]);
    if (unseen.length) missing.push(`kinds of events with nothing private in the log: ${unseen.join(', ')}. Say in OPEN_KINDS why, or make one`);
    const open = Object.keys(OPEN_KINDS).filter((k) => kept.has(k) || !kinds.has(k));
    if (open.length) missing.push(`OPEN_KINDS names what can be private, or is gone: ${open.join(', ')}`);
    for (const { name } of store.db.prepare("SELECT name FROM main.sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all()) {
      for (const { name: col } of store.db.prepare(`SELECT name FROM pragma_table_info('${name}') WHERE name = 'class' OR name LIKE '%\\_class' ESCAPE '\\'`).all()) {
        if (!OPEN_TABLES[`${name}.${col}`] && !store.db.prepare(`SELECT 1 FROM main."${name}" WHERE "${col}" IN ('P', 'N') LIMIT 1`).get()) missing.push(`the table ${name} has nothing private in ${col}: make one, or say in OPEN_TABLES why`);
      }
    }
    assert.deepEqual(missing, [], 'this test does not cover');

    // ---------- the person looks at everything, and at every reason that waits ----------

    const withColumns = (...names) => store.db.prepare("SELECT name FROM main.sqlite_master WHERE type = 'table'").all().map((r) => r.name).filter((t) => {
      const cols = store.db.prepare(`SELECT name FROM pragma_table_info('${t}')`).all().map((c) => c.name);
      return names.every((c) => cols.includes(c));
    });
    const idsOf = (table, project = 'film') => store.db.prepare(`SELECT id FROM ${table} WHERE project = ?`).all(project).map((r) => r.id);
    let revealed = 0, looked = 0;
    for (const project of ['film', ...f.projects]) for (const choice of [...idsOf('scenes', project).flatMap((s) => [`versions:${s}`, `order:${s}`]), 'order:film', ...idsOf('decisions', project), ...idsOf('scene_proposals', project)]) if ((await ownerPost(d, 'reveal', { project, choice })).status === 201) revealed++;
    for (const page of routesOf('/api/board/')) {
      for (const more of ['', `&scene=${f.opening}`, `&version=${f.v1}`, `&asset=${f.a}`, `&a=${f.v1}&b=${f.v2}`]) {
        const r = await boardGet(d, `${page}?project=film${more}`);
        if (r.status === 200) looked++;
      }
    }
    assert.equal((await request(`${d.origin}/api/board/seen`, { method: 'POST', body: { project: 'film' }, headers: board(d) })).status, 200);
    assert.ok(revealed > 10 && looked > 60, `the person looked at ${revealed} choices and ${looked} pages`);
    took('look');

    // ---------- what the agents get ----------

    // Left out, as the same is read elsewhere: a version compared with more than one other; what can be added
    // to an address with the record of another film in it; and a kind of record asked for with the ids of
    // another kind, past the first of each.
    f.against = [f.v1];
    const films = ['film', 'other', ...f.projects];
    const every = await everyRead(d, f, { films });
    const filmOf = new Map(), kindOf = new Map();
    for (const name of withColumns('id')) for (const r of store.db.prepare(`SELECT * FROM main."${name}" WHERE typeof(id) = 'text'`).all()) { kindOf.set(r.id, `${name} ${r.kind ?? ''}`); if (r.project) filmOf.set(r.id, r.project); }
    const once = new Map(), others = new Map();
    const uris = every.addresses().filter((u) => {
      const [at, more] = u.split('?'), [kind, ...parts] = at.split('/').slice(2), film = parts.find((x) => films.includes(x));
      if (film) return parts.every((x) => (filmOf.get(x) ?? film) === film) || (!more && !f.projects.includes(film));
      const pair = parts.length === 1 && kindOf.has(parts[0]) && `${kind} ${kindOf.get(parts[0])}`;
      if (pair && others.has(pair)) { others.get(pair).push(u); return false; }
      if (pair) { once.set(u, pair); others.set(pair, []); }
      return true;
    });
    for (const p of films) await share(p, true);
    const first = await given(d, all, [...once.keys()], []);
    for (const [u, pair] of once) if (!/"error":"refused"/.test(first.answers.get(u))) uris.push(...others.get(pair));
    for (const p of films) await share(p, p === 'other');
    const asks = every.calls();
    assert.deepEqual([...every.missing], [], 'say in VALUES (every-read.mjs) what these names take');
    const readers = { 'an agent of this film': key('inside'), 'a chat connected to this film': await chat('here', 'film'), 'a chat connected to another film': await chat('there', 'other') };
    const wrong = {};
    const told = (who, when, answers, ok = () => false) => {
      const got = new Map();
      for (const [asked, text] of answers) for (const w of wordsOf(text)) if (who === 'a chat connected to another film' || !ASKED_FOR[w]?.test(asked)) got.set(w, [...(got.get(w) ?? []), asked]);
      const list = [...got].filter(([w]) => !ok(w)).map(([w, at]) => {
        const text = answers.get(at[0]), i = text.toLowerCase().indexOf(w);
        return `${w} (${planted.get(w)?.at ?? 'private-made.mjs'}): ${at.length} answers: ${at.slice(0, 3).join('  ')}: ...${text.slice(Math.max(0, i - 90), i + w.length + 20)}...`;
      }).sort();
      if (list.length) wrong[`${who} was told, ${when}`] = list;
      return got;
    };
    // The reason of a version is told once the person has looked: it is open, and only waits.
    const reason = (w) => f.reasons.has(w);
    for (const [who, token] of Object.entries(readers)) {
      const { answers, broken } = await given(d, token, uris, asks);
      if (broken.length) wrong[`${who}: broken reads`] = broken;
      told(who, 'nothing shared', answers, who === 'a chat connected to another film' ? undefined : reason);
    }
    // `cut0 kit` reads the records by itself, for an agent too: the page a film begins with and that of its footage.
    const kit = async (words) => { const [name, ...more] = words; const { stdout } = await promisify(execFile)(process.execPath, [path.join(ROOT, 'bin', 'cut0.mjs'), 'kit', name, path.join(dir, 'media'), '--project', 'film', '--data', path.join(dir, 'data'), '--keys', path.join(dir, 'keys'), ...more], { env: { ...process.env, CUT0_CHOOSER: '0' } }); return [`cut0 kit ${words.join(' ')}`, stdout]; };
    const pages = async () => { const out = new Map(); for (const words of [['begin'], ['begin', '--json'], ['footage'], ['footage', '--json']]) { const [asked, text] = await kit(words); assert.match(text, /clip30/, asked); out.set(asked, text); } return out; };
    told('cut0 kit', 'nothing shared', await pages(), reason);
    took(`${uris.length + asks.length} reads, three times`);
    for (const p of ['film', ...f.projects]) await share(p, true);
    assert.ok(told('cut0 kit', 'all shared', await pages(), (w) => reason(w) || !planted.get(w)?.never).has('quokkaspeech'), 'what is said is on the page once it is shared');
    let after;
    for (const who of ['an agent of this film', 'a chat connected to another film']) {
      const { answers } = await given(d, readers[who], uris, asks);
      const mine = who === 'an agent of this film';
      const got = told(who, 'all shared', answers, (w) => mine && (reason(w) || !planted.get(w)?.never));
      if (!mine) continue;
      after = [...new Set([...got.values()].flat())];
      const never = [...planted].filter(([w, x]) => !x.never && !x.unread && !got.has(w) && !NOT_READ.some(([at]) => at.test(x.at))).map(([w, x]) => `${w} (${x.at})`);
      if (never.length) wrong['shared, and yet in nothing an agent of this film reads'] = never;
    }
    took('shared');
    for (const p of ['film', ...f.projects]) await share(p, false);
    const again = await given(d, readers['an agent of this film'], after.filter((x) => x.startsWith('cut0://')), asks.filter(([name, args]) => after.includes(`${name} ${JSON.stringify(args)}`)));
    told('an agent of this film', 'no longer shared', again.answers, reason);

    // They write, naming what they may not see, and ask every method and route there is.
    const answers = new Map(sent);
    const hidden = new Set([f.hidden, f.vp, ...f.more, f.range(f.more[0], 0, 1)]);
    for (const name of withColumns('id', 'class')) for (const { id } of store.db.prepare(`SELECT max(id) AS id FROM main."${name}" WHERE class = 'P' AND typeof(id) = 'text' GROUP BY substr(id, 1, 2)`).all()) if (/^[a-z]{1,3}\d+$/.test(id)) hidden.add(id);
    const writes = (ids) => TOOLS.flatMap((t) => askings(t, ids).map((args) => [t.name, args]));
    for (const [who, ids] of [['an agent of this film', [...hidden]], ['a chat connected to another film', [f.hidden, f.vp]]]) {
      const token = readers[who];
      const said = await given(d, token, [], [...writes(ids), ...idsOf('branches').map((version) => ['export_fcpxml', { project: 'film', name: `of-${version}`, version }])]);
      for (const [asked, text] of said.answers) answers.set(`${who}: ${asked}`, text);
      if (said.broken.length) wrong[`${who}: broken writes`] = said.broken.slice(0, 20);
      const say = async (asked, r) => answers.set(`${who}: ${asked}`, (await r).text);
      for (const method of ['initialize', 'server/discover', 'tools/list', 'resources/list', 'resources/templates/list']) await say(method, rpc(token, method));
      for (const uri of uris.filter((u) => /^cut0:\/\/[a-z-]+\/film$/.test(u))) await say(`resources/read ${uri}`, rpc(token, 'resources/read', { uri }));
      for (const route of routesOf('/')) await say(`GET ${route}`, request(`${d.api}${route}?project=film`, { headers: bearer(token) }));
    }
    const called = new Set([...asks, ...writes(['x'])].map(([name]) => name));
    const uncalled = TOOLS.map((t) => t.name).filter((name) => !called.has(name) && !NOT_CALLED[name]);
    assert.deepEqual(uncalled, [], 'say in NOT_CALLED why no agent calls these here');
    for (const file of fs.readdirSync(path.join(dir, 'data'), { recursive: true })) {
      const at = path.join(dir, 'data', file);
      if (fs.statSync(at).isFile() && !/^cut0\.db/.test(file)) answers.set(`the file ${file}`, `${file}\n${fs.readFileSync(at, 'utf8')}`);
    }
    told('an agent', 'as it writes, and in the files', answers, reason);
    took(`${answers.size} askings`);
    assert.deepEqual(wrong, {});
  } finally { await d.stop(); }
});

// What `cut0 kit` keeps beside a cut of what is as it was in the one before, and what the address of its problems tells of it (as-before-told.mjs).
test('of what is new in a cut since the one before, an agent is told no private name, no word of a list and no shot of what is held back', { timeout: 300000 }, async () => {
  const dir = tempDir('private-as-before'); const d = await startTestDaemon('private-as-before', { dataDir: path.join(dir, 'data'), keyDir: path.join(dir, 'keys'), claudeProjects: path.join(dir, 'none') });
  try {
    const f = await makePrivateFilm(d, dir, { faces: true, cuts: true }); const kept = path.join(dir, 'film-lists', 'film', 'sent', 'harbour-v2', 'AS-BEFORE.json'); const was = JSON.parse(fs.readFileSync(kept, 'utf8')); assert.ok(was.new.length + was.changed.length > 1 && was.wrong.length === 1, JSON.stringify(was)); assert.ok(!/quokka|clip30|clip25/i.test(JSON.stringify(was)), 'the file itself names no part and no clip');
    // Another program may have written more into it: it goes nowhere.
    const more = (x) => ({ ...x, says: 'quokkasays', how: ['quokkahow'], file: 'quokkafile.mp4', shot: 'quokkashot', note: 'quokkanote' }); fs.writeFileSync(kept, JSON.stringify({ ...was, line: 'quokkaline', ...Object.fromEntries(['new', 'changed', 'gone', 'sound', 'wrong'].map((k) => [k, was[k].map(more)])) }));
    const token = (lane) => d.store.mintToken(DAEMON, { lane, scopes: ['read'], classes: ['D', 'P'], budget: { calls_per_minute: 1000 } }).token; const read = async () => { const r = await tool(d, mine, 'read', { uri: 'cut0://problems/film/harbour-v2' }); assert.equal(r.status, 200, r.text); return r; }; const mine = token('inside');
    const open = await read(); assert.equal(open.json.as_before.against, 'harbour-v1'); assert.ok(open.json.problems.some((p) => p.source === 'as before'), open.text); assert.deepEqual([...wordsOf(open.text)], []); const told = (r) => [...r.json.as_before.new, ...r.json.as_before.changed]; const n = was.new.length + was.changed.length; assert.equal(told(open).length, n);
    // By its name it is a version at every address that asks for one (version-named.mjs), and tells no more there.
    const named = ['presence/film/harbour-v2', 'shots/film/harbour-v2', 'compare/film/harbour-v1/harbour-v2', 'faces/film?version=harbour-v2', 'explain/film/harbour-v2', 'edit-table/film/harbour-v2', 'continuity/film?version=harbour-v2', 'taste/film/harbour-v2', 'critic/film/harbour-v2', 'export-checks/film?version=harbour-v2', 'ledger/film?version=harbour-v2', 'resolve/film/harbour-v2?t=1', 'references/film?version=harbour-v2'];
    const byName = async (who, hidden = null) => { for (const at of named) { const r = await tool(d, who, 'read', { uri: `cut0://${at}` }); assert.equal(r.status, 200, `${at}: ${r.text.slice(0, 400)}`); assert.ok(!hidden || !r.text.includes(hidden), `${at} names what is held back`); assert.deepEqual([...wordsOf(r.text)], [], `${at}: ${r.text.slice(0, 400)}`); } }; await byName(mine);
    // A clip that is held back: how many there are is still told, and nothing of which or when.
    const mineOf = (id) => [...was.new, ...was.changed].filter((s) => s.asset === id).length; const held = mineOf(f.a) ? f.a : f.b; await ownerPost(d, 'hold', { asset: held, hold: true }); const closed = await read(); assert.equal(told(closed).length, n - mineOf(held)); assert.deepEqual([...wordsOf(closed.text)], []); await byName(mine, held);
    const other = await tool(d, d.store.mintToken(DAEMON, { lane: 'far', scopes: ['read'], classes: ['D'], budget: { calls_per_minute: 1000 } }).token, 'read', { uri: 'cut0://problems/film/harbour-v2' }); assert.deepEqual([...wordsOf(other.text)], []);
  } finally { await d.stop(); }
});
