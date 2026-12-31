// What each record an agent or the owner writes looks like, and the refusals that say what to fix.
//
// Four kinds are kept apart. Observations are what local extractors measured. Claims are what
// agents and models propose, with a confidence and evidence; a claim only ever adds or supersedes
// its author's own earlier claim. Verdicts (accept, reject, pick, edit) and owner words are the
// owner's alone. A claim's status comes from the owner's verdicts and from nothing else.
import { Refusal, isStr, isNum, singleLine, unknownFields } from './refusal.mjs';
import { pointedRight } from './question-fields.mjs';
import { CLOUD_MODELS } from './stills-sent.mjs';
import { Q, seconds, nearestFrame, frameAtOrBefore, onGrid, readRangeUri } from './time.mjs';

// Events of schema 1 are chained with SHA-256; schema 2 with HMAC-SHA256 under the daemon's log key.
export const SCHEMA_VERSION = 1;
export const SCHEMA_KEYED = 2;
// Data classes. N never leaves the Mac through the door; P leaves only when the owner shares it;
// D (derived: measurements, labels, structure, decisions) may go to any agent.
export const CLASSES = ['N', 'P', 'D'];
export const VERDICTS = ['accept', 'reject', 'pick', 'edit'];
export const VERSION_VERDICT_STATUSES = ['keep', 'pick', 'accept', 'reject', 'cut', 'revise', 'hold', 'maybe'];
export const BASES = ['measured', 'judged'];
// share.speech lets what is said in the footage (class P transcript lines) reach a film's agents, and
// nothing else; share.private lets every other class P record reach them: the owner's words, claims and
// facts about the footage, names, decisions, precedents and the rest of the story records.
// A setting's type, the list of its values, or the whole numbers it may be. run.provider: whether a
// run may use a model provider other than Anthropic (any), or must not start when it would
// (anthropic). run.versions_max: the most versions one run may make, whatever its
// plan says. run.cost_max_usd: the most one run may cost, in dollars, its plan and its change together
// (run-cost.mjs). run.keep_awake: whether cut0 holds /usr/bin/caffeinate while runs are active.
// agent.film_parts: owner-signed delegation letting connected lanes call film_parts even when
// owner scenes exist. vlm.cloud: opt-in cloud vision keyframes for unheld clips only (default false).
// vlm.cloud_model: the model it asks, one of those cut0 knows the price of. vlm.cap_usd and
// vlm.stills_max: the dollars at which that pass stops for the project, and the most stills of a clip
// it may send; whoever asks for it may ask for less, never more (stills-sent.mjs).
// reasons.before_pick: whether the owner's board shows agents' reasons before he picks (on unless he
// turns it off; off, they wait for the pick: reasons.mjs).
// chat.pictures: whether what show_footage shows in a chat plays there, loaded from this Mac
// (chat-view.mjs; off unless the owner turns it on). share.frames: whether look_at_frames gives
// agents still pictures of unheld footage (frames.mjs; off unless the owner turns it on, and turned
// on by nothing else); share.frames_call and share.frames_day: the most in one call and in one day.
// presence.say: whether agents are told by themselves who and what is seen (presence.mjs): how much of
// everybody is in the film as it is now when they start, and what stands out in a version they save, in
// two lines at most. On unless the owner turns it off.
// look.here: whether the model on this Mac writes down what happens in the clips nobody looked at (happenings/by-mac.mjs),
// when nothing else is to be done; off unless the owner turns it on. No picture leaves this Mac for it.
// chat.yes: whether a yes the person typed in a chat is enough for what is free, stays on this Mac and can be undone
// (said-yes.mjs ALLOWS); off unless the owner turns it on.
// agent.moments: whether the chats connected to a film may have the model on this Mac look for its moments (ingest, layer
// "moments") and stop it; off unless the owner turns it on. It adds no footage, runs nothing else again and sends nothing.
// agent.songs: whether a chat may have cut0 listen to pages for the songs of a film without a yes for each (listen.mjs, SONG_PAGES);
// off unless the owner turns it on. Nothing but numbers is kept, and nothing else of the web opens with it.
// vlm.start_chat: the one chat that may start that pass where vlm.cloud is on, by its lane, or '' for none, as it is until the
// owner names one. It may start it as he does, for the clips no cloud model described, and stop it, and nothing else of it.
export const SETTINGS = { 'share.speech': 'boolean', 'share.private': 'boolean', 'agent.songs': 'boolean', 'run.provider': ['anthropic', 'any'], 'run.versions_max': { min: 1, max: 10 }, 'run.cost_max_usd': { min: 1, max: 100 }, 'run.start_after_s': { min: 0, max: 3600 }, 'run.keep_awake': 'boolean', 'run.critic': 'boolean', 'run.model_routing': ['same', 'tiered'], 'run.model_ask': 'string', 'run.model_plan': 'string', 'run.model_make': 'string', 'vision.faces': 'boolean', 'faces.me': 'string', 'agent.film_parts': 'boolean', 'agent.moments': 'boolean', 'chat.yes': 'boolean', 'look.here': 'boolean', 'vlm.cloud': 'boolean', 'vlm.cloud_model': Object.keys(CLOUD_MODELS), 'vlm.cap_usd': { min: 1, max: 1000 }, 'vlm.stills_max': { min: 1, max: 20 }, 'vlm.start_chat': 'string', 'reasons.before_pick': 'boolean', 'chat.pictures': 'boolean', 'share.frames': 'boolean', 'share.frames_call': { min: 1, max: 24 }, 'share.frames_day': { min: 1, max: 2000 }, 'presence.say': 'boolean', 'proxy.size': ['1080p', '720p'] };
// Decisions, precedents, branches, concepts, links, steps, actions, guides and practice: see graph.mjs.
// Fields every step must carry, refused with a fix line when missing.
export const STEP_REQUIRED = Object.freeze({
  why: 'add why: what this step is for, in one line, written when you take it (a log keeps what was done, never why).',
  check: 'add check: how to see the step worked, e.g. "the clip now ends on the downbeat at 5:19".',
});
export const ASSET_ID = /^a[0-9a-f]{16}$/;
const PREDICATE = /^[a-z][a-z0-9_]*(\.[a-z0-9_]+){0,4}$/;
const RECORD_ID = /^[cop]\d+$/;
const MAX_VALUE = 64 * 1024;
const TIME = /^(\d{1,15})(?:\/(\d{1,15}))?s?$/;
const DECIMAL = /^(\d{1,15}\.\d{1,20})s?$/;

export const round6 = (x) => Math.round(x * 1e6) / 1e6;
// The place of a file as an agent may give it: inside the film's folder, written from there ("3d/opening.blend"), or null.
export function insideFolder(file) {
  if (typeof file !== 'string' || !file.trim() || /^[/~\\]|^[A-Za-z]:|[\\\0]/.test(file)) return null;
  const parts = file.trim().split('/').filter((x) => x && x !== '.');
  return parts.length && !parts.includes('..') && !file.trim().endsWith('/') ? parts.join('/') : null;
}

// A short one-line direction on a version (1 to 8 words, at most 120 characters).
export function checkDirection(text, field = 'direction') {
  const fix = `${field} is one short line of 1 to 8 words (at most 120 characters) on what this version does differently.`;
  if (typeof text !== 'string' || /[\r\n]/.test(text)) throw new Refusal({ field, fix });
  const trimmed = text.trim();
  if (!trimmed || trimmed.length > 120) throw new Refusal({ field, fix });
  const words = trimmed.split(/\s+/).filter(Boolean);
  if (words.length < 1 || words.length > 8) throw new Refusal({ field, fix });
  return words.join(' ');
}

// A short scene role (1 to 3 words, at most 60 characters, single line; never a fixed list).
export function checkSceneRole(text, field = 'role') {
  const fix = `${field} is 1 to 3 words on one line (at most 60 characters) saying what the scene does in the story.`;
  if (typeof text !== 'string' || /[\r\n]/.test(text)) throw new Refusal({ field, fix });
  const trimmed = text.trim();
  if (!trimmed || trimmed.length > 60) throw new Refusal({ field, fix });
  const words = trimmed.split(/\s+/).filter(Boolean);
  if (words.length < 1 || words.length > 3) throw new Refusal({ field, fix });
  return words.join(' ');
}

// One short line per scene (1 to 300 characters, single line; control characters collapsed to spaces).
export function checkSceneLine(text, field = 'line') {
  const fix = `${field} is one short line of 1 to 300 characters saying why this scene is in the story.`;
  if (typeof text !== 'string' || text.length > 2000) throw new Refusal({ field, fix });
  const cleaned = singleLine(text);
  if (!cleaned || cleaned.length > 300) throw new Refusal({ field, fix });
  return cleaned;
}

// One-sentence film premise (1 to 400 characters, single line; owner may pass null to clear).
export function checkPremise(text, field = 'premise', { allowNull = false } = {}) {
  if (allowNull && text === null) return null;
  const fix = `${field} is one plain sentence of 1 to 400 characters stating what the film is about.`;
  if (typeof text !== 'string' || text.length > 2000) throw new Refusal({ field, fix });
  const cleaned = singleLine(text);
  if (!cleaned || cleaned.length > 400) throw new Refusal({ field, fix });
  return cleaned;
}

const CONCEPT_SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const NOTE_ID = /^t\d+$/;
const REF_ID = /^z\d+$/;

// Craft method/concept links on a version or clip: up to 30 concept ids or { concept, note? }.
export function checkMethodRefs(value, field = 'methods') {
  const fix = `${field} is a list of up to 30 concept ids (e.g. "j-cut") or {"concept": "j-cut", "note"?: "..."}.`;
  if (!Array.isArray(value) || value.length > 30) throw new Refusal({ field, fix });
  const problems = [];
  const seen = new Set();
  const out = [];
  value.forEach((entry, i) => {
    const f = `${field}[${i}]`;
    let concept = null;
    let note;
    if (typeof entry === 'string') {
      concept = entry.trim().toLowerCase();
    } else if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
      problems.push(...unknownFields(entry, ['concept', 'id', 'note'], { prefix: f, what: 'method link' }));
      const rawId = entry.concept ?? entry.id;
      concept = typeof rawId === 'string' ? rawId.trim().toLowerCase() : null;
      if (entry.note !== undefined && entry.note !== null && entry.note !== '') {
        if (typeof entry.note !== 'string' || entry.note.length > 2000) {
          problems.push({ field: `${f}.note`, fix: 'note is text of up to 500 characters.' });
        } else {
          const cleaned = singleLine(entry.note);
          if (!cleaned || cleaned.length > 500) problems.push({ field: `${f}.note`, fix: 'note is text of up to 500 characters.' });
          else note = cleaned;
        }
      }
    } else {
      problems.push({ field: f, fix });
      return;
    }
    if (!concept || concept.length > 64 || !CONCEPT_SLUG.test(concept)) {
      problems.push({ field: f, fix: 'concept is a concept slug like "j-cut" or "match-cut".' });
      return;
    }
    if (seen.has(concept)) return;
    seen.add(concept);
    out.push(note ? { concept, note } : { concept });
  });
  if (problems.length) throw new Refusal(problems);
  return out;
}

// Note precedent ids answered by a version, clip, or export: up to 100 note ids ("t12").
export function checkAnswersNotes(value, field = 'answers_notes', { noteExists = null } = {}) {
  const fix = `${field} is a list of up to 100 owner note ids (e.g. ["t12"]).`;
  if (!Array.isArray(value) || value.length > 100) throw new Refusal({ field, fix });
  const problems = [];
  const seen = new Set();
  const out = [];
  value.forEach((id, i) => {
    const f = `${field}[${i}]`;
    if (typeof id !== 'string' || !NOTE_ID.test(id)) {
      problems.push({ field: f, fix: 'each answered note is a note precedent id like "t12".' });
      return;
    }
    if (noteExists && !noteExists(id)) {
      problems.push({ field: f, fix: `note ${id} does not exist in this project.` });
      return;
    }
    if (!seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  });
  if (problems.length) throw new Refusal(problems);
  return out;
}

// Reference link on a version or placed clip: an asset id, level reference id, or { asset?, id?, metric?, note? }.
export function checkReferenceLink(value, field = 'reference', { assetExists = null, refExists = null } = {}) {
  const fix = `${field} is a reference asset id ("a..."), lookbook reference id ("z..."), or {"asset"?, "id"?, "metric"?, "note"?}.`;
  if (typeof value === 'string') {
    const s = value.trim();
    if (ASSET_ID.test(s)) {
      if (assetExists && !assetExists(s)) throw new Refusal({ field, fix: `reference asset ${s} is not in this project.` }, 404);
      return { asset: s };
    }
    if (REF_ID.test(s)) {
      if (refExists && !refExists(s)) throw new Refusal({ field, fix: `reference ${s} does not exist.` }, 404);
      return { id: s };
    }
    throw new Refusal({ field, fix });
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Refusal({ field, fix });
  const problems = [...unknownFields(value, ['asset', 'id', 'metric', 'note'], { prefix: field, what: 'reference link' })];
  const out = {};
  if (value.asset !== undefined && value.asset !== null) {
    if (typeof value.asset !== 'string' || !ASSET_ID.test(value.asset)) {
      problems.push({ field: `${field}.asset`, fix: 'asset is an asset id like a0123456789abcdef.' });
    } else if (assetExists && !assetExists(value.asset)) {
      throw new Refusal({ field: `${field}.asset`, fix: `reference asset ${value.asset} is not in this project.` }, 404);
    } else out.asset = value.asset;
  }
  if (value.id !== undefined && value.id !== null) {
    if (typeof value.id !== 'string' || !REF_ID.test(value.id)) {
      problems.push({ field: `${field}.id`, fix: 'id is a lookbook reference id like z12.' });
    } else if (refExists && !refExists(value.id)) {
      throw new Refusal({ field: `${field}.id`, fix: `reference ${value.id} does not exist.` }, 404);
    } else out.id = value.id;
  }
  if (value.metric !== undefined && value.metric !== null && value.metric !== '') {
    if (typeof value.metric !== 'string' || value.metric.length > 500) {
      problems.push({ field: `${field}.metric`, fix: 'metric is short text of up to 120 characters.' });
    } else {
      const cleaned = singleLine(value.metric);
      if (!cleaned || cleaned.length > 120) problems.push({ field: `${field}.metric`, fix: 'metric is short text of up to 120 characters.' });
      else out.metric = cleaned;
    }
  }
  if (value.note !== undefined && value.note !== null && value.note !== '') {
    if (typeof value.note !== 'string' || value.note.length > 2000) {
      problems.push({ field: `${field}.note`, fix: 'note is text of up to 500 characters.' });
    } else {
      const cleaned = singleLine(value.note);
      if (!cleaned || cleaned.length > 500) problems.push({ field: `${field}.note`, fix: 'note is text of up to 500 characters.' });
      else out.note = cleaned;
    }
  }
  if (!out.asset && !out.id && !out.metric && !out.note) {
    problems.push({ field, fix });
  }
  if (problems.length) throw new Refusal(problems);
  return out;
}

// Short open-vocabulary role label for a placed clip (1 to 200 characters, single line).
export function checkClipRole(text, field = 'role') {
  const fix = `${field} is one short line of 1 to 200 characters naming what this clip does in the cut.`;
  if (typeof text !== 'string' || text.length > 2000) throw new Refusal({ field, fix });
  const cleaned = singleLine(text);
  if (!cleaned || cleaned.length > 200) throw new Refusal({ field, fix });
  return cleaned;
}

export const VERSION_STATES = Object.freeze(['done', 'building', 'not built', 'superseded']);
export const MAX_VERSION_SECONDS = 86400 * 7;
const HELD_OPTION_ID = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,31}$/;

export function checkDurationSeconds(value, field = 'duration_s') {
  const fix = `${field} is a non-negative number of seconds up to ${MAX_VERSION_SECONDS}.`;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > MAX_VERSION_SECONDS) {
    throw new Refusal({ field, fix });
  }
  return round6(value);
}

// Structured answer options on a held version's reason: 2 to 12 { id, label, note?, recommended?, branch?,
// media?, song? }. playOf(option, field) checks what an answer plays against the project
// (graph/records.mjs); without it an answer plays nothing.
export function checkHeldOptions(value, field = 'held_options', { branchExists = null, playOf = null } = {}) {
  const problems = [];
  if (!Array.isArray(value) || value.length < 2 || value.length > 12) {
    throw new Refusal({ field, fix: `${field} is a list of 2 to 12 options, each {"id": "A", "label": "short text"}.` });
  }
  const ids = new Set();
  let recommended = 0;
  const out = value.map((o, i) => {
    const f = `${field}[${i}]`;
    if (!o || typeof o !== 'object' || Array.isArray(o)) {
      problems.push({ field: f, fix: 'each hold option is {"id", "label", "note"?, "recommended"?, "branch"?, "media"?, "song"?}.' });
      return null;
    }
    problems.push(...pointedRight(unknownFields(o, ['id', 'label', 'note', 'recommended', 'branch', ...(playOf ? ['media', 'song'] : [])], { prefix: f, what: 'hold option' }), 'option'));
    if (!(typeof o.id === 'string' && HELD_OPTION_ID.test(o.id))) {
      problems.push({ field: `${f}.id`, fix: 'id is short: letters, digits, dots, dashes, e.g. "A" or "acoustic".' });
    } else if (ids.has(o.id)) {
      problems.push({ field: `${f}.id`, fix: `option id ${o.id} is used twice.` });
    } else {
      ids.add(o.id);
    }
    let label = null;
    if (typeof o.label !== 'string' || o.label.length > 2000) {
      problems.push({ field: `${f}.label`, fix: 'add label: the short text the owner reads for this option (1 to 300 characters).' });
    } else {
      const cleaned = singleLine(o.label);
      if (!cleaned || cleaned.length > 300) {
        problems.push({ field: `${f}.label`, fix: 'add label: the short text the owner reads for this option (1 to 300 characters).' });
      } else {
        label = cleaned;
      }
    }
    let note;
    if (o.note !== undefined && o.note !== null && o.note !== '') {
      if (typeof o.note !== 'string' || o.note.length > 2000) {
        problems.push({ field: `${f}.note`, fix: 'note is text of up to 2000 characters.' });
      } else {
        note = o.note;
      }
    }
    if (o.recommended !== undefined && typeof o.recommended !== 'boolean') {
      problems.push({ field: `${f}.recommended`, fix: 'recommended is true or false.' });
    } else if (o.recommended === true) {
      recommended++;
    }
    let branch;
    if (o.branch !== undefined && o.branch !== null) {
      if (typeof o.branch !== 'string' || !/^b\d+$/.test(o.branch) || (branchExists && !branchExists(o.branch))) {
        problems.push({ field: `${f}.branch`, fix: `branch ${JSON.stringify(o.branch)} does not exist in this project.` });
      } else {
        branch = o.branch;
      }
    }
    let play = {};
    if (playOf && (o.media !== undefined || o.song !== undefined)) {
      try { play = playOf(o, f); } catch (e) { if (!(e instanceof Refusal)) throw e; problems.push(...e.problems); }
    }
    return label ? { id: o.id, label, ...(o.recommended === true ? { recommended: true } : {}), ...(note ? { note } : {}), ...(branch ? { branch } : {}), ...play } : null;
  }).filter(Boolean);
  if (recommended > 1) problems.push({ field, fix: 'recommend at most one option.' });
  if (problems.length) throw new Refusal(problems);
  return out;
}

// Version build state fields (from agent or owner, never guessed): state, built_s, row, held, held_options.
export function checkVersionState(input, prefix = '', { allowNull = false, requireOne = false, branchExists = null, playOf = null, aboutOf = null, currentlyHeld = false } = {}) {
  const f = (k) => (prefix ? `${prefix}.${k}` : k);
  const problems = [];
  const out = {};
  if (input && typeof input === 'object' && !Array.isArray(input)) {
    if (input.state !== undefined) {
      if (input.state === null) {
        if (allowNull) out.state = null;
      } else if (typeof input.state === 'string' && VERSION_STATES.includes(input.state)) {
        out.state = input.state;
      } else {
        problems.push({ field: f('state'), fix: `state is one of ${VERSION_STATES.join(', ')}.` });
      }
    }
    if (input.built_s !== undefined) {
      if (input.built_s === null) {
        if (allowNull) out.built_s = null;
      } else if (typeof input.built_s === 'number' && Number.isFinite(input.built_s) && input.built_s >= 0 && input.built_s <= MAX_VERSION_SECONDS) {
        out.built_s = round6(input.built_s);
      } else {
        problems.push({ field: f('built_s'), fix: `built_s is a non-negative number of seconds up to ${MAX_VERSION_SECONDS}.` });
      }
    }
    if (input.row !== undefined) {
      if (input.row === null) {
        if (allowNull) out.row = null;
      } else if (typeof input.row === 'number') {
        if (Number.isSafeInteger(input.row) && input.row >= 0) out.row = String(input.row);
        else problems.push({ field: f('row'), fix: 'row is a non-negative whole number or short non-empty text (1 to 200 characters).' });
      } else if (typeof input.row === 'string' && input.row.length <= 2000) {
        const cleaned = singleLine(input.row);
        if (cleaned && cleaned.length <= 200) out.row = cleaned;
        else problems.push({ field: f('row'), fix: 'row is a non-negative whole number or short non-empty text (1 to 200 characters).' });
      } else {
        problems.push({ field: f('row'), fix: 'row is a non-negative whole number or short non-empty text (1 to 200 characters).' });
      }
    }
    if (input.held !== undefined) {
      if (input.held === null) {
        if (allowNull) out.held = null;
      } else if (typeof input.held === 'string' && input.held.length <= 2000) {
        const cleaned = singleLine(input.held);
        if (cleaned && cleaned.length <= 500) out.held = cleaned;
        else problems.push({ field: f('held'), fix: 'held is non-empty text (1 to 500 characters) naming what this version waits on, or null to clear.' });
      } else {
        problems.push({ field: f('held'), fix: 'held is non-empty text (1 to 500 characters) naming what this version waits on, or null to clear.' });
      }
    }
    if (input.held_options !== undefined) {
      if (input.held_options === null) {
        if (allowNull) out.held_options = null;
      } else {
        const willBeHeld = typeof out.held === 'string' || (out.held === undefined && currentlyHeld);
        if (!willBeHeld) {
          problems.push({ field: f('held_options'), fix: 'held_options goes with a held reason: set held too, or keep an existing hold.' });
        } else {
          try {
            out.held_options = checkHeldOptions(input.held_options, f('held_options'), { branchExists, playOf });
          } catch (e) {
            if (!(e instanceof Refusal)) throw e;
            problems.push(...e.problems);
          }
        }
      }
    }
  }
  if (aboutOf && input?.held_about !== undefined && typeof input === 'object') {
    if (input.held_about === null) { if (allowNull) out.held_about = null; }
    else if (!(typeof out.held === 'string' || (out.held === undefined && currentlyHeld))) problems.push({ field: f('held_about'), fix: 'held_about goes with a held reason: set held too, or keep an existing hold.' });
    else try { out.held_about = aboutOf(input.held_about, f('held_about')); } catch (e) { if (!(e instanceof Refusal)) throw e; problems.push(...e.problems); }
  }
  if (requireOne && !problems.length && !Object.keys(out).length) {
    problems.push({ field: prefix || 'version_state', fix: 'give at least one of state, built_s, row, held, held_options or held_about.' });
  }
  if (problems.length) throw new Refusal(problems);
  return out;
}

// A time given as seconds (a number), or exactly as "1001/30000" or "1001/30000s".
export function readTime(x) {
  // A number as large as an exact time may be (fifteen digits), no larger.
  if (typeof x === 'number') return Number.isFinite(x) && x >= 0 && x < 1e15 ? seconds(x) : null;
  if (typeof x === 'string') {
    const decimal = DECIMAL.exec(x.trim());
    // A decimal as text is the same time as the number itself.
    if (decimal) return readTime(Number(decimal[1]));
    const m = TIME.exec(x.trim());
    if (m && (m[2] === undefined || BigInt(m[2]) !== 0n)) return new Q(BigInt(m[1]), BigInt(m[2] ?? 1));
  }
  return null;
}

// The grid an asset's times sit on: its frames for video, its samples for sound. Stills have none.
export function gridOf(asset) {
  if (!asset) return null;
  if ((asset.type === 'video' || asset.type === 'sequence') && asset.rate) return seconds(asset.rate);
  if ((asset.type === 'video' || asset.type === 'audio') && asset.sound?.rate) return new Q(BigInt(asset.sound.rate));
  return null;
}
export const snap = (t, grid) => (grid ? onGrid(nearestFrame(t, grid), grid) : t);
const floorTo = (t, grid) => (grid ? onGrid(frameAtOrBefore(t, grid), grid) : t);

export const rangeUri = (asset, tIn, tOut) => `cut0://range/${asset}/${tIn}-${tOut}`;

// A range on one asset, in exact seconds on the asset's own timebase (from 0 at its first frame),
// snapped to its frames (video) or samples (sound).
export function toRange(asset, tIn, tOut, field = 'subject') {
  const grid = gridOf(asset);
  if (!grid) throw new Refusal({ field, fix: `${asset.id} is a ${asset.type}: ranges apply to video, sound and sequences only. Use "cut0://asset/${asset.id}" as the subject.` });
  let a = readTime(tIn);
  let b = readTime(tOut);
  if (!a || !b) throw new Refusal({ field, fix: 'in and out are seconds from the start of the asset, as numbers (3.5) or exactly ("7007/2000"), with out after in.' });
  a = snap(a, grid);
  b = snap(b, grid);
  // A sequence (an edit) grows: its connector keeps its current length in media.
  const dur = seconds(asset.media?.duration_exact ?? asset.duration_exact ?? asset.duration ?? 0);
  const end = floorTo(dur, grid);
  if (b.cmp(end) > 0) {
    if (b.sub(dur).toNumber() > 2 / grid.toNumber() + 0.001) {
      throw new Refusal({ field, fix: `out ${round6(b.toNumber())} s is past the end of ${asset.id} (${asset.duration} s).` });
    }
    b = end;
  }
  if (b.cmp(a) <= 0) throw new Refusal({ field, fix: `the range is empty on ${asset.id}'s frame grid: out must be at least one frame after in.` });
  return { asset: asset.id, in: a, out: b };
}

// A subject: "project", "cut0://project/<id>", "cut0://asset/<id>", "cut0://range/<asset>/<in>-<out>",
// {"asset", "in", "out"}, or (when getScene is given) "cut0://scene/<project>/<scene>" or {"scene": "<id or key>"}.
// Returns the canonical URI and the range it is about, if any.
export function parseSubject(input, { project, getAsset, getScene = null, extraFields = [] }, field = 'subject') {
  const fix = 'subject is "project", an asset ("cut0://asset/<id>"), a range ("cut0://range/<asset>/<in>-<out>" or {"asset": "<id>", "in": 3.5, "out": 7.25}), or a scene ("cut0://scene/<project>/<scene>" or {"scene": "<id or key>"}).';
  const asset = (id) => {
    const a = typeof id === 'string' && ASSET_ID.test(id) ? getAsset(id) : null;
    if (!a) throw new Refusal({ field, fix: `asset ${JSON.stringify(id)} is not in project ${project}: find asset ids with find or read("cut0://project/${project}").` }, 404);
    return a;
  };
  const scene = (val) => {
    const s = getScene(val, field);
    if (!s?.id) throw new Refusal({ field, fix: `no scene ${JSON.stringify(val)} in project ${project}: read cut0://story/${project} for its scenes.` }, 404);
    return { subject: `cut0://scene/${project}/${s.id}`, about: null, scene: s.id };
  };
  if (input === 'project' || input === `cut0://project/${project}`) return { subject: `cut0://project/${project}`, about: null };
  if (typeof input === 'string') {
    let m = /^cut0:\/\/asset\/([^/]+)$/.exec(input);
    if (m) {
      const a = asset(m[1]);
      return { subject: `cut0://asset/${a.id}`, about: { asset: a.id, in: null, out: null } };
    }
    if (getScene) {
      m = /^cut0:\/\/scene\/([^/]+)\/([^/]+)$/.exec(input);
      if (m) {
        if (m[1] !== project) throw new Refusal({ field, fix: `scene ${input} is not in project ${project}.` }, 404);
        let decoded;
        try { decoded = decodeURIComponent(m[2]); } catch { throw new Refusal({ field, fix: 'the scene in cut0://scene/<project>/<scene> is a scene id or key.' }); }
        return scene(decoded);
      }
    }
    m = readRangeUri(input);
    if (m) input = m;
    else throw new Refusal({ field, fix });
  }
  if (input && typeof input === 'object' && !Array.isArray(input)) {
    if (getScene && input.scene !== undefined && input.asset === undefined) {
      const bad = unknownFields(input, ['scene'], { prefix: field, what: 'a scene subject' });
      if (bad.length) throw new Refusal(bad);
      return scene(input.scene);
    }
    const allowed = ['asset', 'in', 'out', ...extraFields];
    const bad = unknownFields(input, allowed, { prefix: field, what: extraFields.length ? 'a range' : 'a range subject' });
    if (bad.length) throw new Refusal(bad);
    const a = asset(input.asset);
    if (input.in === undefined && input.out === undefined) return { subject: `cut0://asset/${a.id}`, about: { asset: a.id, in: null, out: null } };
    const r = toRange(a, input.in, input.out, field);
    return { subject: rangeUri(a.id, r.in, r.out), about: { asset: a.id, in: r.in.toString(), out: r.out.toString() } };
  }
  throw new Refusal({ field, fix });
}

function checkValue(value, problems, field = 'value') {
  if (value === undefined) {
    problems.push({ field, fix: `add ${field}: a number, text, true or false, a list or an object.` });
    return;
  }
  const size = Buffer.byteLength(JSON.stringify(value) ?? '');
  if (size > MAX_VALUE) problems.push({ field, fix: `${field} is ${size} bytes; the most is ${MAX_VALUE}.` });
}

// One claim an agent proposes. `subject` is checked against the project's assets by the caller.
export function validateClaim(input, i = 0) {
  const f = (k) => `claims[${i}].${k}`;
  const problems = [];
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Refusal({ field: `claims[${i}]`, fix: 'each claim is an object: {"subject", "predicate", "value", "confidence", "basis", "evidence"}.' });
  }
  for (const k of ['author', 'status', 'verdict']) {
    if (k in input) problems.push({ field: f(k), fix: `remove ${k}: the daemon sets the author from your token, and only the owner's verdicts set a status.` });
  }
  problems.push(...unknownFields(input, ['subject', 'predicate', 'value', 'confidence', 'basis', 'how', 'evidence', 'supersedes', 'class'], { prefix: `claims[${i}]`, what: 'a claim', skip: ['author', 'status', 'verdict'] }));
  if (input.subject === undefined) problems.push({ field: f('subject'), fix: 'add subject: "project", "cut0://asset/<id>" or a range {"asset", "in", "out"}.' });
  if (!(typeof input.predicate === 'string' && PREDICATE.test(input.predicate))) {
    problems.push({ field: f('predicate'), fix: 'predicate is a dotted lowercase name for what is claimed, e.g. "pick", "story.role" or "shot.type".' });
  }
  checkValue(input.value, problems, f('value'));
  if (input.confidence !== undefined && !(isNum(input.confidence) && input.confidence >= 0 && input.confidence <= 1)) {
    problems.push({ field: f('confidence'), fix: 'confidence is a number from 0 (a guess) to 1 (certain).' });
  }
  if (input.basis !== undefined && !BASES.includes(input.basis)) {
    problems.push({ field: f('basis'), fix: 'basis is "measured" (computed from observations) or "judged" (your own judgment).' });
  }
  if (input.how !== undefined && typeof input.how !== 'string') problems.push({ field: f('how'), fix: 'how is a short text: how you got this, e.g. "read the loudness curve".' });
  const evidence = input.evidence ?? [];
  if (!(Array.isArray(evidence) && evidence.every((e) => typeof e === 'string' && (RECORD_ID.test(e) || e.startsWith('cut0://'))))) {
    problems.push({ field: f('evidence'), fix: 'evidence lists the ids this rests on: observations ("o12"), claims ("c40"), posts ("p3") or cut0:// URIs.' });
  }
  if (input.supersedes !== undefined && !(typeof input.supersedes === 'string' && /^c\d+$/.test(input.supersedes))) {
    problems.push({ field: f('supersedes'), fix: 'supersedes is the id of your own earlier claim, e.g. "c40".' });
  }
  if (input.class !== undefined && !['P', 'N', 'D'].includes(input.class)) {
    problems.push({ field: f('class'), fix: 'class is "D" (the default), or "P" or "N" for something more private.' });
  }
  if (problems.length) throw new Refusal(problems);
  return {
    subject: input.subject, predicate: input.predicate, value: input.value,
    confidence: input.confidence ?? null, basis: input.basis ?? 'judged', how: input.how ?? null,
    evidence, supersedes: input.supersedes ?? null, class: input.class ?? 'D',
  };
}

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,6})?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;

// Version date: ISO date ("2026-03-16") or ISO-8601 timestamp ("2026-03-16T14:30:00Z").
export function checkVersionDate(value, field = 'date', { allowNull = false } = {}) {
  if (value === null) {
    if (allowNull) return null;
    throw new Refusal({ field, fix: `${field} is an ISO date like "2026-03-16" or timestamp like "2026-03-16T14:30:00Z".` });
  }
  if (typeof value !== 'string' || value.length > 40) {
    throw new Refusal({ field, fix: `${field} is an ISO date like "2026-03-16" or timestamp like "2026-03-16T14:30:00Z".` });
  }
  const clean = value.trim();
  const m = ISO_DATE_RE.exec(clean);
  if (!m) {
    throw new Refusal({ field, fix: `${field} is an ISO date like "2026-03-16" or timestamp like "2026-03-16T14:30:00Z".` });
  }
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const check = new Date(Date.UTC(y, mo - 1, d));
  if (check.getUTCFullYear() !== y || check.getUTCMonth() + 1 !== mo || check.getUTCDate() !== d || Number.isNaN(Date.parse(clean))) {
    throw new Refusal({ field, fix: `${field} is not a valid calendar date or timestamp.` });
  }
  return clean;
}

// Version verdict: string ("keep", "cut", or owner's note) or { status?, text?, note? }.
// Provenance (by, verified, at) is always set by cut0 from the authenticated actor, never from input.
export function checkVersionVerdict(value, field = 'verdict', { allowNull = false } = {}) {
  if (value === null) {
    if (allowNull) return null;
    throw new Refusal({ field, fix: `${field} is text or {"status"?, "text"?} with status one of ${VERSION_VERDICT_STATUSES.join(', ')}.` });
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed || trimmed.length > 2000) {
      throw new Refusal({ field, fix: `${field} is non-empty text of up to 2000 characters.` });
    }
    const lower = trimmed.toLowerCase();
    if (VERSION_VERDICT_STATUSES.includes(lower)) {
      return { status: lower, text: null };
    }
    return { status: null, text: trimmed };
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Refusal({ field, fix: `${field} is text or {"status"?, "text"?} with status one of ${VERSION_VERDICT_STATUSES.join(', ')}.` });
  }
  const bad = unknownFields(value, ['status', 'text', 'note'], { prefix: field, what: 'version verdict' });
  if (bad.length) throw new Refusal(bad);
  const problems = [];
  let status = null;
  if (value.status !== undefined && value.status !== null && value.status !== '') {
    const s = typeof value.status === 'string' ? value.status.trim().toLowerCase() : null;
    if (!s || !VERSION_VERDICT_STATUSES.includes(s)) {
      problems.push({ field: `${field}.status`, fix: `status is one of ${VERSION_VERDICT_STATUSES.join(', ')}.` });
    } else status = s;
  }
  const rawText = value.text !== undefined ? value.text : value.note;
  let text = null;
  if (rawText !== undefined && rawText !== null && rawText !== '') {
    if (typeof rawText !== 'string' || !rawText.trim() || rawText.length > 2000) {
      problems.push({ field: `${field}.${value.text !== undefined ? 'text' : 'note'}`, fix: 'verdict text is 1 to 2000 characters.' });
    } else text = rawText.trim();
  }
  if (!problems.length && status === null && text === null) {
    problems.push({ field, fix: `${field} needs status (${VERSION_VERDICT_STATUSES.join(', ')}) or text.` });
  }
  if (problems.length) throw new Refusal(problems);
  return { status, text };
}

// Version export reference: cut0 export id ("x12"), ingested asset id ("a..."), plain label,
// or object { id?, asset?, name?, file? }. `file` (raw path or filename) is owner-only (class N)
// and never leaves through the agent door.
export function checkVersionExport(value, field = 'export', { allowNull = false, owner = false, exportExists = null, assetExists = null } = {}) {
  if (value === null) {
    if (allowNull) return null;
    throw new Refusal({ field, fix: `${field} is an export id ("x12"), an asset id, a short label, or {"id"?, "asset"?, "name"?${owner ? ', "file"?' : ''}}.` });
  }
  const problems = [];
  const checkId = (id, f) => {
    if (typeof id !== 'string' || !/^x\d+$/.test(id)) {
      problems.push({ field: f, fix: 'export id is an export record id like "x12".' });
      return null;
    }
    if (exportExists && !exportExists(id)) {
      problems.push({ field: f, fix: `export ${JSON.stringify(id)} does not exist in this project.` });
      return null;
    }
    return id;
  };
  const checkAsset = (id, f) => {
    if (typeof id !== 'string' || !ASSET_ID.test(id)) {
      problems.push({ field: f, fix: 'asset is an ingested asset id like "a0123456789abcdef".' });
      return null;
    }
    if (assetExists && !assetExists(id)) {
      problems.push({ field: f, fix: `asset ${JSON.stringify(id)} does not exist in this project.` });
      return null;
    }
    return id;
  };
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed || trimmed.length > 1000) {
      throw new Refusal({ field, fix: `${field} is an export id ("x12"), an asset id, or a short name.` });
    }
    if (/^x\d+$/.test(trimmed)) {
      const id = checkId(trimmed, field);
      if (problems.length) throw new Refusal(problems);
      return { id };
    }
    if (ASSET_ID.test(trimmed)) {
      const asset = checkAsset(trimmed, field);
      if (problems.length) throw new Refusal(problems);
      return { asset };
    }
    if (trimmed.includes('/') || trimmed.includes('\\') || /\.[a-z0-9]{2,6}$/i.test(trimmed)) {
      if (owner) return { file: trimmed };
      throw new Refusal({ field, fix: 'raw export file paths are owner-only (class N): pass an export id ("x12"), an asset id, or a plain label without paths or file extensions.' });
    }
    const cleaned = singleLine(trimmed, 200);
    if (!cleaned || trimmed.length > 200) {
      throw new Refusal({ field, fix: `${field} name is single-line text of 1 to 200 characters.` });
    }
    return { name: cleaned };
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Refusal({ field, fix: `${field} is an export id ("x12"), an asset id, a short label, or {"id"?, "asset"?, "name"?${owner ? ', "file"?' : ''}}.` });
  }
  const allowed = owner ? ['id', 'asset', 'name', 'file'] : ['id', 'asset', 'name'];
  const bad = unknownFields(value, allowed, { prefix: field, what: 'version export' });
  if (bad.length) throw new Refusal(bad);
  const out = {};
  if (value.id !== undefined && value.id !== null) {
    const id = checkId(value.id, `${field}.id`);
    if (id) out.id = id;
  }
  if (value.asset !== undefined && value.asset !== null) {
    const asset = checkAsset(value.asset, `${field}.asset`);
    if (asset) out.asset = asset;
  }
  if (value.name !== undefined && value.name !== null && value.name !== '') {
    if (typeof value.name !== 'string' || value.name.length > 200 || !singleLine(value.name)) {
      problems.push({ field: `${field}.name`, fix: 'export name is single-line text of 1 to 200 characters.' });
    } else if (!owner && (value.name.includes('/') || value.name.includes('\\') || /\.[a-z0-9]{2,6}$/i.test(value.name.trim()))) {
      problems.push({ field: `${field}.name`, fix: 'raw export file paths are owner-only (class N): use a plain label without paths or file extensions.' });
    } else out.name = singleLine(value.name, 200);
  }
  if (owner && value.file !== undefined && value.file !== null && value.file !== '') {
    if (typeof value.file !== 'string' || !value.file.trim() || value.file.length > 1000) {
      problems.push({ field: `${field}.file`, fix: 'export file is non-empty text of up to 1000 characters.' });
    } else out.file = value.file.trim();
  }
  if (!problems.length && !Object.keys(out).length) {
    problems.push({ field, fix: `${field} needs at least one of ${allowed.join(', ')}.` });
  }
  if (problems.length) throw new Refusal(problems);
  return out;
}

export function validateVerdict(input) {
  const problems = [];
  const isClaim = typeof input?.target === 'string' && /^c\d+$/.test(input.target);
  const isBranch = typeof input?.target === 'string' && /^b\d+$/.test(input.target);
  if (!isClaim && !isBranch) problems.push({ field: 'target', fix: 'target is the id of a claim ("c12") or version branch ("b12").' });
  if (isBranch) {
    const v = typeof input?.verdict === 'string' ? input.verdict.trim().toLowerCase() : null;
    if (!v || !VERSION_VERDICT_STATUSES.includes(v)) {
      problems.push({ field: 'verdict', fix: `verdict on a version is one of ${VERSION_VERDICT_STATUSES.join(', ')}.` });
    }
    if (input?.value !== undefined) problems.push({ field: 'value', fix: 'value goes only with an "edit" verdict on a claim.' });
  } else {
    if (!VERDICTS.includes(input?.verdict)) problems.push({ field: 'verdict', fix: `verdict is one of ${VERDICTS.join(', ')}.` });
    if (input?.verdict === 'edit') checkValue(input.value, problems);
    else if (input?.value !== undefined) problems.push({ field: 'value', fix: 'value goes only with an "edit" verdict.' });
  }
  if (input?.note !== undefined && typeof input.note !== 'string') problems.push({ field: 'note', fix: 'note is text.' });
  if (problems.length) throw new Refusal(problems);
  const out = { target: input.target, verdict: isBranch ? input.verdict.trim().toLowerCase() : input.verdict };
  if (input.verdict === 'edit' && !isBranch) out.value = input.value;
  if (input.note) out.note = input.note;
  return out;
}

// The owner's own words, verbatim: direction, a note on a range, the reason for a pick.
export function validateOwnerWords(input) {
  const problems = [];
  if (!isStr(input?.text)) problems.push({ field: 'text', fix: 'text is the owner\'s words, verbatim.' });
  if (input?.context !== undefined && typeof input.context !== 'string') problems.push({ field: 'context', fix: 'context is a short text: where these words were said.' });
  if (input?.class !== undefined && !['D', 'P', 'N'].includes(input.class)) problems.push({ field: 'class', fix: 'class is "D", "P" or "N".' });
  if (problems.length) throw new Refusal(problems);
  const out = { text: input.text, class: input.class ?? 'D' };
  if (input.context) out.context = input.context;
  if (input.post) out.post = String(input.post);
  return out;
}

export const ALL_FILMS = '*';

export function validateSetting(input) {
  const kind = SETTINGS[input?.name];
  if (!kind) throw new Refusal({ field: 'name', fix: `name is one of ${Object.keys(SETTINGS).join(', ')}.` });
  if (Array.isArray(kind)) {
    if (!kind.includes(input.value)) throw new Refusal({ field: 'value', fix: `${input.name} is ${kind.map((v) => JSON.stringify(v)).join(' or ')}.` });
  } else if (typeof kind === 'object') {
    if (!Number.isInteger(input.value) || input.value < kind.min || input.value > kind.max) throw new Refusal({ field: 'value', fix: `${input.name} is a whole number from ${kind.min} to ${kind.max}.` });
  } else if (input.name === 'vlm.start_chat' && input.value !== '' && !/^chat-\d{1,9}$/.test(input.value)) throw new Refusal({ field: 'value', fix: 'vlm.start_chat is a chat connected from the board, "chat-<n>", or "" for none.' });
  else if (typeof input.value !== kind) throw new Refusal({ field: 'value', fix: `${input.name} is ${kind === 'boolean' ? 'true or false' : kind}.` });
  return { name: input.name, value: input.value };
}

// Validates a setting owner op, including All Films defaults (scope: 'all') and resetting a film's
// own choice back to All Films (inherit: true).
export function validateSettingOp(input) {
  const scope = input?.scope;
  if (scope !== undefined && scope !== 'film' && scope !== 'all') {
    throw new Refusal({ field: 'scope', fix: 'scope is "film" or "all".' });
  }
  const kind = SETTINGS[input?.name];
  if (!kind) throw new Refusal({ field: 'name', fix: `name is one of ${Object.keys(SETTINGS).join(', ')}.` });
  if (input?.inherit === true) {
    if (input.value !== undefined) throw new Refusal({ field: 'value', fix: 'omit value when inherit is true.' });
    return { name: input.name, value: null, inherit: true, ...(scope === 'all' ? { scope: 'all' } : {}) };
  }
  const s = validateSetting(input);
  return { ...s, ...(scope === 'all' ? { scope: 'all' } : {}) };
}

// A hold on a file: true (never shown or served) or ranges in seconds that are blacked out and silenced.
// now: the file's hold now. An agent's hold that would give the file more than HOLD_RANGES ranges
// is refused (checkRanges); the owner's (owner: true) holds the whole file instead.
export function checkHold(hold, field = 'hold', { now = null, owner = false } = {}) {
  if (hold === true) return true;
  const ok = Array.isArray(hold) && hold.length > 0
    && hold.every((r) => Array.isArray(r) && r.length === 2 && isNum(r[0]) && isNum(r[1]) && r[0] >= 0 && r[1] > r[0]);
  if (!ok) throw new Refusal({ field, fix: 'hold is true (keep the whole file from being shown or served) or a list of [t, t_end] ranges in seconds, e.g. [[12.0, 15.5]].' });
  const ranges = hold.map(([a, b]) => [a, b]).sort((x, y) => x[0] - y[0]);
  if (owner) return now !== true && joined(now, ranges).length > HOLD_RANGES ? true : ranges;
  return checkRanges(now, ranges, field);
}

// A file holds at most HOLD_RANGES ranges (each is a term of the filters that black and silence
// its copy): two holds that would give it more make the whole file held.
export const HOLD_RANGES = 64;
const joined = (a, b) => {
  const out = [];
  for (const [s, e] of [...(a || []), ...(b || [])].sort((x, y) => x[0] - y[0])) {
    const last = out[out.length - 1];
    if (last && s <= last[1]) last[1] = Math.max(last[1], e);
    else out.push([s, e]);
  }
  return out;
};
// Two holds on the same file make one: the whole file if either is whole, else every range.
// With cap: false, ranges merge without collapsing past HOLD_RANGES so callers can enforce the
// cap once on the merged asset + path view instead of per key.
export const capHold = (h) => (Array.isArray(h) && h.length > HOLD_RANGES ? true : h);
export function mergeHolds(a, b, { cap = true } = {}) {
  if (a === true || b === true) return true;
  const out = joined(a, b);
  if (!out.length) return null;
  return cap && out.length > HOLD_RANGES ? true : out;
}
// A hold that, with the file's hold now, would give it more than HOLD_RANGES ranges is refused.
export function checkRanges(now, hold, field = 'hold') {
  if (now !== true && hold !== true && joined(now, hold).length > HOLD_RANGES) {
    throw new Refusal({ field, fix: `a file holds at most ${HOLD_RANGES} ranges, and this hold would give it more: join near ranges into one, or hold the whole file (hold: true).` });
  }
  return hold;
}
